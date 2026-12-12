/**
 * Portfolio & Holdings View Renderer
 * Presents transaction-derived holdings, weighted-average cost basis,
 * realized P/L, cash summary, and explicit incomplete-data warnings.
 */

import { formatDatePref, formatMoneyPref, formatNumberPref } from './settings.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function signClass(value) {
  if (value === null || value === undefined || Number(value) === 0) return 'text-muted';
  return Number(value) > 0 ? 'text-positive' : 'text-negative';
}

function formatPct(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  const num = Number(value);
  const prefix = num > 0 ? '+' : (num < 0 ? '-' : '');
  return `${prefix}${Math.abs(num).toFixed(2)}%`;
}

function renderCashBucketList(bucketObj, settings) {
  const entries = Object.entries(bucketObj || {}).filter(([, val]) => Number(val) !== 0);
  if (!entries.length) return '<span class="text-dim">None</span>';
  return entries
    .map(([ccy, val]) => `<span class="mono">${escapeHtml(formatMoneyPref(val, ccy, settings))}</span>`)
    .join(' &bull; ');
}

export function renderLivePortfolioView({
  portfolioState,
  fxState,
  settings,
  dbReady
}) {
  const { holdings, realizedEvents, cashFlows, validationErrors, totals } = portfolioState;
  const ccy = totals.reportingCurrency;

  if (holdings.length === 0 && realizedEvents.length === 0 && validationErrors.length === 0) {
    return `
      <div class="view-header">
        <h1 class="view-title">Portfolio Holdings</h1>
        <div class="view-actions">
          <button class="btn btn-outline btn-sm" type="button" id="open-fx-modal-btn">FX RATES</button>
          <button class="btn btn-primary btn-sm" type="button" data-nav="transactions" ${!dbReady ? 'disabled' : ''}>+ RECORD TRANSACTION</button>
        </div>
      </div>

      <div class="panel">
        <div class="panel-body">
          <div class="empty-state">
            <div class="empty-state-icon">03</div>
            <h3 class="empty-state-title">No Open Portfolio Holdings</h3>
            <p class="empty-state-desc">
              Your portfolio holdings are computed automatically from your recorded transactions using weighted-average cost accounting and exact decimal arithmetic. Record your first BUY transaction in Module 04 to populate holdings.
            </p>
            <div class="view-actions">
              <button class="btn btn-primary btn-sm" type="button" data-nav="transactions">GO TO TRANSACTIONS</button>
              <button class="btn btn-outline btn-sm" type="button" data-action="enable-demo">PREVIEW DEMO DATA</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div class="view-header">
      <h1 class="view-title">Portfolio Holdings</h1>
      <div class="view-actions">
        <span class="badge ${totals.isValuationComplete ? 'badge-positive' : 'badge-amber'}">
          ${totals.isValuationComplete ? `COMPLETE (${escapeHtml(ccy)})` : `INCOMPLETE VALUATION (${escapeHtml(ccy)})`}
        </span>
        <button class="btn btn-outline btn-sm" type="button" id="open-fx-modal-btn">
          FX RATES (${fxState?.updatedAt ? 'MANUAL' : 'NOT SET'})
        </button>
        <button class="btn btn-primary btn-sm" type="button" data-nav="transactions">+ ADD TRANSACTION</button>
      </div>
    </div>

    ${
      validationErrors.length > 0
        ? `<div class="import-preview is-error">
             <div class="panel-title text-negative">TRANSACTION LEDGER VALIDATION ERRORS</div>
             <ul class="validation-list">
               ${validationErrors.map((err) => `<li>${escapeHtml(err)}</li>`).join('')}
             </ul>
           </div>`
        : ''
    }

    ${
      totals.missingPriceSymbols.length > 0 || totals.missingFxCurrencies.length > 0
        ? `<div class="notice-box notice-amber">
             <div>
               <strong>Incomplete Portfolio Total (${escapeHtml(ccy)}):</strong>
               ${
                 totals.missingPriceSymbols.length > 0
                   ? `Missing quote(s) for <code>${escapeHtml(totals.missingPriceSymbols.join(', '))}</code>. `
                   : ''
               }
               ${
                 totals.missingFxCurrencies.length > 0
                   ? `Missing FX rate(s) to ${escapeHtml(ccy)} for <code>${escapeHtml(totals.missingFxCurrencies.join(', '))}</code>. `
                   : ''
               }
               Missing components are excluded rather than fabricated or mixed without conversion.
             </div>
             <div class="view-actions">
               ${
                 totals.missingFxCurrencies.length > 0
                   ? `<button class="btn btn-xs btn-primary" type="button" id="banner-set-fx-btn">SET FX RATES</button>`
                   : ''
               }
               ${
                 totals.missingPriceSymbols.length > 0
                   ? `<button class="btn btn-xs btn-outline" type="button" data-nav="watchlist">UPDATE PRICES IN WATCHLIST</button>`
                   : ''
               }
             </div>
           </div>`
        : ''
    }

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label"><span>MARKET VALUE</span><span class="badge badge-neutral">${escapeHtml(ccy)}</span></div>
        <div class="kpi-value">${holdings.length ? escapeHtml(formatMoneyPref(totals.totalMarketValue, ccy, settings)) : '—'}</div>
        <div class="kpi-sub">Cost Basis: ${escapeHtml(formatMoneyPref(totals.totalCostBasis, ccy, settings))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>UNREALIZED P/L</span><span>OPEN POSITIONS</span></div>
        <div class="kpi-value ${signClass(totals.totalUnrealized)}">${escapeHtml(formatMoneyPref(totals.totalUnrealized, ccy, settings, { showSign: true }))}</div>
        <div class="kpi-sub">${totals.isValuationComplete ? 'Excludes closed gains &amp; dividends' : 'Partial (missing price/FX)'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>REALIZED P/L</span><span>CLOSED / PARTIAL</span></div>
        <div class="kpi-value ${signClass(totals.totalRealized)}">${escapeHtml(formatMoneyPref(totals.totalRealized, ccy, settings, { showSign: true }))}</div>
        <div class="kpi-sub">${realizedEvents.length} realized sale event(s)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>TOTAL RETURN (INCL. DIVS)</span><span>${totals.holdingCount} OPEN HOLDING(S)</span></div>
        <div class="kpi-value ${signClass(totals.totalReturn)}">${escapeHtml(formatMoneyPref(totals.totalReturn, ccy, settings, { showSign: true }))}</div>
        <div class="kpi-sub">Paid Divs: <span class="text-positive">${escapeHtml(formatMoneyPref(totals.totalDividendsPaid, ccy, settings))}</span> (${escapeHtml(formatPct(totals.totalReturnPct))})</div>
      </div>
    </section>

    <div class="notice-box">
      <span>
        <strong>Accounting Assumption:</strong> Weighted average cost basis per instrument in native trading currency (including brokerage fees &amp; purchase taxes). All portfolio totals convert currencies explicitly via <code>${escapeHtml(fxState?.provider || 'None')}</code>.
      </span>
    </div>

    <!-- Open Holdings Table -->
    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">OPEN POSITIONS (${holdings.length})</span>
          <span class="panel-subtitle">Native currency positions and ${escapeHtml(ccy)} converted valuation</span>
        </div>
      </div>
      <div class="panel-body-flush table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Instrument</th>
              <th class="num">Qty Held</th>
              <th class="num">Avg Cost</th>
              <th class="num">Cost Basis</th>
              <th class="num">Current Price</th>
              <th class="num">Local Value</th>
              <th class="num">Value (${escapeHtml(ccy)})</th>
              <th class="num">Unrealized P/L</th>
              <th class="num">Weight</th>
              <th>CCY</th>
              <th class="num">Quick</th>
            </tr>
          </thead>
          <tbody>
            ${holdings
              .map(
                (h) => `
              <tr>
                <td>
                  <div class="ticker-cell">
                    <span class="ticker-symbol">${escapeHtml(h.instrument.symbol)}</span>
                    <span class="ticker-exchange">${escapeHtml(h.instrument.name)} &bull; ${escapeHtml(h.instrument.exchange)}</span>
                  </div>
                </td>
                <td class="num">${escapeHtml(formatNumberPref(h.quantity, 4, settings))}</td>
                <td class="num">${escapeHtml(formatMoneyPref(h.avgCost, h.currency, settings))}</td>
                <td class="num">${escapeHtml(formatMoneyPref(h.costBasis, h.currency, settings))}</td>
                <td class="num">
                  ${
                    h.priceMissing
                      ? `<span class="badge badge-amber">NO QUOTE</span>`
                      : escapeHtml(formatMoneyPref(h.currentPrice, h.currency, settings))
                  }
                </td>
                <td class="num">${h.marketValueLocal !== null ? escapeHtml(formatMoneyPref(h.marketValueLocal, h.currency, settings)) : '<span class="text-dim">—</span>'}</td>
                <td class="num">
                  ${
                    h.fxMissing
                      ? `<span class="badge badge-negative">NEED ${escapeHtml(h.currency)} FX</span>`
                      : h.marketValueBase !== null
                        ? escapeHtml(formatMoneyPref(h.marketValueBase, ccy, settings))
                        : '<span class="text-dim">—</span>'
                  }
                </td>
                <td class="num ${signClass(h.unrealizedLocal)}">
                  ${
                    h.unrealizedLocal !== null
                      ? `${escapeHtml(formatMoneyPref(h.unrealizedLocal, h.currency, settings, { showSign: true }))}
                         <div class="ticker-exchange ${signClass(h.unrealizedPct)}">${escapeHtml(formatPct(h.unrealizedPct))}</div>`
                      : '<span class="text-dim">—</span>'
                  }
                </td>
                <td class="num">${h.weightPct !== null ? `${h.weightPct.toFixed(1)}%` : '—'}</td>
                <td class="mono">${escapeHtml(h.currency)}</td>
                <td class="num">
                  <button class="btn btn-xs btn-outline" type="button" data-quote-id="${escapeHtml(h.instrumentId)}">PRICE</button>
                </td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="grid-2col">
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">REALIZED PROFIT / LOSS LOG (${realizedEvents.length})</span>
            <span class="panel-subtitle">Exact net proceeds minus proportional weighted-average cost</span>
          </div>
        </div>
        ${
          realizedEvents.length === 0
            ? `<div class="panel-body text-muted">No completed or partial sales recorded yet.</div>`
            : `<div class="panel-body-flush table-scroll">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Date</th>
                       <th>Symbol</th>
                       <th class="num">Qty Sold</th>
                       <th class="num">Net Proceeds</th>
                       <th class="num">Realized P/L</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${realizedEvents
                       .map(
                         (ev) => `
                       <tr>
                         <td class="mono">${escapeHtml(formatDatePref(ev.date, settings.dateFormat))}</td>
                         <td><span class="ticker-symbol">${escapeHtml(ev.symbol)}</span></td>
                         <td class="num">${escapeHtml(formatNumberPref(ev.quantitySold, 4, settings))}</td>
                         <td class="num">${escapeHtml(formatMoneyPref(ev.netProceedsLocal, ev.currency, settings))}</td>
                         <td class="num ${signClass(ev.realizedGainLocal)}">${escapeHtml(formatMoneyPref(ev.realizedGainLocal, ev.currency, settings, { showSign: true }))}</td>
                       </tr>
                     `
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">CASH FLOWS BY NATIVE CURRENCY</span>
            <span class="panel-subtitle">Preserves original currency without unrequested conversion</span>
          </div>
        </div>
        <div class="panel-body">
          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">Deposits</span>
              <span class="kv-val">${renderCashBucketList(cashFlows.depositsByCcy, settings)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Withdrawals</span>
              <span class="kv-val">${renderCashBucketList(cashFlows.withdrawalsByCcy, settings)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Standalone Fees</span>
              <span class="kv-val">${renderCashBucketList(cashFlows.feesByCcy, settings)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Ledger Dividend Entries</span>
              <span class="kv-val">${renderCashBucketList(cashFlows.dividendsTxByCcy, settings)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}
