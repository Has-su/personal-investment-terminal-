/**
 * Financial Calculation Engine
 * Uses deterministic scaled integer (BigInt, 8-decimal precision) arithmetic
 * to avoid IEEE-754 floating-point drift in quantities, prices, fees, and cost basis.
 *
 * Accounting Policy (Documented):
 * - Method: Weighted Average Cost Basis per Instrument in its native trading currency.
 * - BUY: Cost basis increases by (Quantity * Unit Price + Fee + Tax).
 * - SELL: Cost basis decreases proportionally to shares sold; Realized P/L =
 *         (Quantity * Unit Price - Fee - Tax) - CostOfSoldShares.
 * - STOCK_SPLIT: Quantity multiplies by splitRatio; total cost basis stays constant.
 * - Multi-currency totals: NEVER sums different currencies without explicit FX conversion.
 *   If a market price or FX rate is unavailable, totals are explicitly flagged incomplete.
 */

const SCALE_DECIMALS = 8;
const SCALE_FACTOR = 100000000n; // 10^8

/**
 * Parses a number or numeric string into an exact 8-decimal BigInt.
 */
export function toScaled(value) {
  if (value === null || value === undefined || value === '') return 0n;
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value: ${value}`);
  }
  const fixed = num.toFixed(SCALE_DECIMALS);
  const negative = fixed.startsWith('-');
  const clean = negative ? fixed.slice(1) : fixed;
  const [wholePart, fracPart = ''] = clean.split('.');
  const paddedFrac = fracPart.padEnd(SCALE_DECIMALS, '0').slice(0, SCALE_DECIMALS);
  const raw = BigInt(wholePart) * SCALE_FACTOR + BigInt(paddedFrac);
  return negative ? -raw : raw;
}

/**
 * Converts an 8-decimal BigInt back to a standard JS number rounded cleanly.
 */
export function fromScaled(scaled) {
  if (typeof scaled !== 'bigint') return 0;
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const whole = abs / SCALE_FACTOR;
  const frac = abs % SCALE_FACTOR;
  const num = Number(`${whole}.${frac.toString().padStart(SCALE_DECIMALS, '0')}`);
  return negative ? -num : num;
}

export function roundTo(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return null;
  const factor = 10 ** decimals;
  return Math.round((Number(value) + Number.EPSILON) * factor) / factor;
}

function mulScaled(a, b) {
  return (a * b) / SCALE_FACTOR;
}

function divScaled(a, b) {
  if (b === 0n) return 0n;
  return (a * SCALE_FACTOR) / b;
}

/**
 * Deterministic chronological sort for transactions.
 * Same-day transactions apply BUY / SPLIT before SELL to avoid false short-sell errors.
 */
const TYPE_PRIORITY = {
  DEPOSIT: 1,
  BUY: 2,
  STOCK_SPLIT: 3,
  ADJUSTMENT: 4,
  DIVIDEND: 5,
  SELL: 6,
  FEE: 7,
  WITHDRAWAL: 8
};

export function sortTransactionsChronologically(transactions) {
  return [...transactions].sort((a, b) => {
    const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
    if (dateCmp !== 0) return dateCmp;
    const pA = TYPE_PRIORITY[a.type] || 99;
    const pB = TYPE_PRIORITY[b.type] || 99;
    if (pA !== pB) return pA - pB;
    return String(a.createdAt || a.id || '').localeCompare(String(b.createdAt || b.id || ''));
  });
}

/**
 * Converts an amount between two currencies using fxState.
 * Returns null if conversion is impossible (never fabricates a rate).
 */
export function convertWithFx(amount, fromCurrency, toCurrency, fxState) {
  if (amount === null || amount === undefined || !Number.isFinite(Number(amount))) {
    return null;
  }
  const from = String(fromCurrency || '').toUpperCase();
  const to = String(toCurrency || '').toUpperCase();
  if (!from || !to) return null;
  if (from === to) return Number(amount);

  const rates = fxState?.ratesPerUSD;
  if (!rates || !rates[from] || !rates[to]) {
    return null;
  }
  const fromRate = Number(rates[from]);
  const toRate = Number(rates[to]);
  if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || fromRate <= 0 || toRate <= 0) {
    return null;
  }
  return (Number(amount) / fromRate) * toRate;
}

/**
 * Main Portfolio Calculation Engine
 * Derives open holdings, weighted-average cost basis, realized P/L, cash flows,
 * and multi-currency portfolio totals from raw transactions + instruments.
 */
export function computePortfolioState({
  instruments = [],
  transactions = [],
  dividends = [],
  fxState = null,
  reportingCurrency = 'USD'
}) {
  const targetCcy = String(reportingCurrency || 'USD').toUpperCase();
  const instrumentMap = new Map(instruments.map((inst) => [inst.id, inst]));
  const orderedTx = sortTransactionsChronologically(transactions);

  const positions = new Map(); // instrumentId -> { qtyScaled, costScaled, currency, realizedScaled }
  const realizedEvents = [];
  const validationErrors = [];

  const cashFlows = {
    depositsByCcy: {},
    withdrawalsByCcy: {},
    feesByCcy: {},
    dividendsTxByCcy: {}
  };

  function addCashBucket(bucket, ccy, amount) {
    const code = String(ccy || 'USD').toUpperCase();
    const prev = toScaled(bucket[code] || 0);
    bucket[code] = fromScaled(prev + toScaled(amount));
  }

  for (const tx of orderedTx) {
    const type = String(tx.type || '').toUpperCase();
    const ccy = String(tx.currency || 'USD').toUpperCase();

    if (type === 'DEPOSIT') {
      addCashBucket(cashFlows.depositsByCcy, ccy, tx.unitPrice || tx.amount || 0);
      continue;
    }
    if (type === 'WITHDRAWAL') {
      addCashBucket(cashFlows.withdrawalsByCcy, ccy, tx.unitPrice || tx.amount || 0);
      continue;
    }
    if (type === 'FEE') {
      addCashBucket(cashFlows.feesByCcy, ccy, tx.fee || tx.unitPrice || tx.amount || 0);
      continue;
    }
    if (type === 'DIVIDEND') {
      const net = Number(tx.unitPrice || tx.amount || 0) - Number(tx.fee || 0) - Number(tx.tax || 0);
      addCashBucket(cashFlows.dividendsTxByCcy, ccy, net);
      continue;
    }

    if (!tx.instrumentId) {
      validationErrors.push(`Transaction ${tx.id} (${type}) is missing an instrument reference.`);
      continue;
    }

    const inst = instrumentMap.get(tx.instrumentId);
    const posCurrency = inst?.currency || ccy;

    if (!positions.has(tx.instrumentId)) {
      positions.set(tx.instrumentId, {
        instrumentId: tx.instrumentId,
        currency: posCurrency,
        qtyScaled: 0n,
        costScaled: 0n,
        realizedScaled: 0n
      });
    }

    const pos = positions.get(tx.instrumentId);

    if (ccy && pos.currency && ccy !== pos.currency) {
      validationErrors.push(
        `Transaction ${tx.id} currency (${ccy}) does not match instrument currency (${pos.currency}).`
      );
      continue;
    }

    if (type === 'BUY') {
      const qtyScaled = toScaled(tx.quantity);
      const priceScaled = toScaled(tx.unitPrice);
      const feeScaled = toScaled(tx.fee || 0);
      const taxScaled = toScaled(tx.tax || 0);

      if (qtyScaled <= 0n || priceScaled < 0n) {
        validationErrors.push(`BUY transaction ${tx.id} has invalid quantity or price.`);
        continue;
      }

      const grossScaled = mulScaled(qtyScaled, priceScaled);
      const totalCostScaled = grossScaled + feeScaled + taxScaled;

      pos.qtyScaled += qtyScaled;
      pos.costScaled += totalCostScaled;
    } else if (type === 'SELL') {
      const qtyScaled = toScaled(tx.quantity);
      const priceScaled = toScaled(tx.unitPrice);
      const feeScaled = toScaled(tx.fee || 0);
      const taxScaled = toScaled(tx.tax || 0);

      if (qtyScaled <= 0n || priceScaled < 0n) {
        validationErrors.push(`SELL transaction ${tx.id} has invalid quantity or price.`);
        continue;
      }

      if (qtyScaled > pos.qtyScaled) {
        validationErrors.push(
          `SELL on ${tx.date} for ${inst?.symbol || tx.instrumentId} (${fromScaled(qtyScaled)}) exceeds held quantity (${fromScaled(pos.qtyScaled)}).`
        );
        continue;
      }

      const costRemovedScaled =
        qtyScaled === pos.qtyScaled
          ? pos.costScaled
          : mulScaled(divScaled(pos.costScaled, pos.qtyScaled), qtyScaled);

      const grossProceedsScaled = mulScaled(qtyScaled, priceScaled);
      const netProceedsScaled = grossProceedsScaled - feeScaled - taxScaled;
      const realizedGainScaled = netProceedsScaled - costRemovedScaled;

      pos.qtyScaled -= qtyScaled;
      pos.costScaled = pos.qtyScaled === 0n ? 0n : pos.costScaled - costRemovedScaled;
      pos.realizedScaled += realizedGainScaled;

      const realizedGainLocal = fromScaled(realizedGainScaled);
      const realizedGainBase = convertWithFx(realizedGainLocal, pos.currency, targetCcy, fxState);

      realizedEvents.push({
        transactionId: tx.id,
        date: tx.date,
        instrumentId: tx.instrumentId,
        symbol: inst?.symbol || tx.instrumentId,
        exchange: inst?.exchange || '',
        quantitySold: fromScaled(qtyScaled),
        salePrice: fromScaled(priceScaled),
        netProceedsLocal: fromScaled(netProceedsScaled),
        costBasisRemovedLocal: fromScaled(costRemovedScaled),
        realizedGainLocal,
        realizedGainBase,
        currency: pos.currency,
        fxMissing: realizedGainBase === null
      });
    } else if (type === 'STOCK_SPLIT') {
      const ratioScaled = toScaled(tx.quantity); // e.g., 4 for 4-for-1, 0.5 for 1-for-2
      if (ratioScaled <= 0n) {
        validationErrors.push(`STOCK_SPLIT ${tx.id} must have a positive split ratio.`);
        continue;
      }
      if (pos.qtyScaled > 0n) {
        pos.qtyScaled = mulScaled(pos.qtyScaled, ratioScaled);
      }
    } else if (type === 'ADJUSTMENT') {
      const qtyDelta = toScaled(tx.quantity || 0);
      const costDelta = toScaled(tx.unitPrice || 0);
      if (pos.qtyScaled + qtyDelta < 0n) {
        validationErrors.push(`ADJUSTMENT ${tx.id} would result in negative share quantity.`);
        continue;
      }
      pos.qtyScaled += qtyDelta;
      pos.costScaled = pos.costScaled + costDelta < 0n ? 0n : pos.costScaled + costDelta;
    }
  }

  // Build open holdings list
  const missingPriceSymbols = new Set();
  const missingFxCurrencies = new Set();

  let totalMarketValueScaled = 0n;
  let totalCostBasisScaled = 0n;
  let totalDailyChangeScaled = 0n;
  let hasAnyDailyChange = false;

  const holdings = [];

  for (const pos of positions.values()) {
    if (pos.qtyScaled <= 0n) continue;

    const inst = instrumentMap.get(pos.instrumentId) || {
      id: pos.instrumentId,
      symbol: pos.instrumentId,
      name: 'Removed / Missing Instrument',
      exchange: 'UNKNOWN',
      country: 'Unknown',
      assetType: 'Other',
      currency: pos.currency,
      price: null,
      change: null,
      dataStatus: 'untracked'
    };

    const quantity = fromScaled(pos.qtyScaled);
    const costBasis = fromScaled(pos.costScaled);
    const avgCost = fromScaled(divScaled(pos.costScaled, pos.qtyScaled));

    const hasPrice = inst.price !== null && inst.price !== undefined && Number.isFinite(Number(inst.price));
    let marketValueLocal = null;
    let unrealizedLocal = null;
    let unrealizedPct = null;
    let dailyChangeLocal = null;

    if (hasPrice) {
      const priceScaled = toScaled(inst.price);
      const mvScaled = mulScaled(pos.qtyScaled, priceScaled);
      marketValueLocal = fromScaled(mvScaled);
      unrealizedLocal = fromScaled(mvScaled - pos.costScaled);
      unrealizedPct = costBasis > 0 ? (unrealizedLocal / costBasis) * 100 : 0;

      if (inst.change !== null && inst.change !== undefined && Number.isFinite(Number(inst.change))) {
        dailyChangeLocal = fromScaled(mulScaled(pos.qtyScaled, toScaled(inst.change)));
      }
    } else {
      missingPriceSymbols.add(inst.symbol);
    }

    const costBasisBase = convertWithFx(costBasis, pos.currency, targetCcy, fxState);
    const marketValueBase = hasPrice ? convertWithFx(marketValueLocal, pos.currency, targetCcy, fxState) : null;
    const unrealizedBase = hasPrice ? convertWithFx(unrealizedLocal, pos.currency, targetCcy, fxState) : null;
    const dailyChangeBase =
      dailyChangeLocal !== null ? convertWithFx(dailyChangeLocal, pos.currency, targetCcy, fxState) : null;

    const fxMissing = pos.currency !== targetCcy && costBasisBase === null;
    if (fxMissing) {
      missingFxCurrencies.add(pos.currency);
    }

    if (costBasisBase !== null) {
      totalCostBasisScaled += toScaled(costBasisBase);
    }
    if (marketValueBase !== null) {
      totalMarketValueScaled += toScaled(marketValueBase);
    }
    if (dailyChangeBase !== null) {
      totalDailyChangeScaled += toScaled(dailyChangeBase);
      hasAnyDailyChange = true;
    }

    holdings.push({
      instrumentId: pos.instrumentId,
      instrument: inst,
      currency: pos.currency,
      quantity,
      avgCost,
      costBasis,
      currentPrice: hasPrice ? Number(inst.price) : null,
      marketValueLocal,
      unrealizedLocal,
      unrealizedPct,
      dailyChangeLocal,
      costBasisBase,
      marketValueBase,
      unrealizedBase,
      dailyChangeBase,
      priceMissing: !hasPrice,
      fxMissing,
      weightPct: null
    });
  }

  const totalMarketValue = fromScaled(totalMarketValueScaled);
  const totalCostBasis = fromScaled(totalCostBasisScaled);
  const totalDailyChange = hasAnyDailyChange ? fromScaled(totalDailyChangeScaled) : null;

  // Compute portfolio weights ONLY when market value in base currency is known
  holdings.forEach((h) => {
    if (h.marketValueBase !== null && totalMarketValue > 0) {
      h.weightPct = (h.marketValueBase / totalMarketValue) * 100;
    }
  });

  holdings.sort((a, b) => (b.marketValueBase ?? b.costBasisBase ?? 0) - (a.marketValueBase ?? a.costBasisBase ?? 0));

  // Total Realized Gains across all positions (open + closed)
  let totalRealizedScaled = 0n;
  for (const ev of realizedEvents) {
    if (ev.realizedGainBase !== null) {
      totalRealizedScaled += toScaled(ev.realizedGainBase);
    } else if (ev.fxMissing) {
      missingFxCurrencies.add(ev.currency);
    }
  }
  const totalRealized = fromScaled(totalRealizedScaled);

  // Paid Dividends (from dividends store + DIVIDEND ledger entries)
  let totalPaidDividendsScaled = 0n;
  for (const d of dividends.filter((item) => item.status === 'PAID')) {
    const net = Number(d.netAmount ?? 0);
    const converted = convertWithFx(net, d.currency, targetCcy, fxState);
    if (converted !== null) {
      totalPaidDividendsScaled += toScaled(converted);
    } else {
      missingFxCurrencies.add(String(d.currency || 'USD').toUpperCase());
    }
  }
  for (const [ccy, amt] of Object.entries(cashFlows.dividendsTxByCcy)) {
    const converted = convertWithFx(amt, ccy, targetCcy, fxState);
    if (converted !== null) {
      totalPaidDividendsScaled += toScaled(converted);
    } else {
      missingFxCurrencies.add(ccy);
    }
  }
  const totalDividendsPaid = fromScaled(totalPaidDividendsScaled);

  const isValuationComplete =
    holdings.length === 0 ||
    (missingPriceSymbols.size === 0 && missingFxCurrencies.size === 0 && validationErrors.length === 0);

  const totalUnrealized =
    missingPriceSymbols.size === 0 && missingFxCurrencies.size === 0
      ? fromScaled(totalMarketValueScaled - totalCostBasisScaled)
      : holdings.reduce((acc, h) => acc + (h.unrealizedBase ?? 0), 0);

  const totalReturn = totalUnrealized + totalRealized + totalDividendsPaid;
  const totalReturnPct = totalCostBasis > 0 ? (totalReturn / totalCostBasis) * 100 : null;
  const prevMarketValue = totalDailyChange !== null ? totalMarketValue - totalDailyChange : null;
  const dailyChangePct =
    totalDailyChange !== null && prevMarketValue > 0 ? (totalDailyChange / prevMarketValue) * 100 : null;

  return {
    reportingCurrency: targetCcy,
    holdings,
    realizedEvents: realizedEvents.sort((a, b) => String(b.date).localeCompare(String(a.date))),
    cashFlows,
    validationErrors,
    totals: {
      reportingCurrency: targetCcy,
      holdingCount: holdings.length,
      totalMarketValue,
      totalCostBasis,
      totalUnrealized,
      totalRealized,
      totalDividendsPaid,
      totalDailyChange,
      dailyChangePct,
      totalReturn,
      totalReturnPct,
      isValuationComplete,
      missingPriceSymbols: Array.from(missingPriceSymbols),
      missingFxCurrencies: Array.from(missingFxCurrencies)
    }
  };
}
