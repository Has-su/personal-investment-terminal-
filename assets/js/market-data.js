/**
 * Unified Market-Data & Foreign Exchange Normalization Layer
 * - Strictly decouples UI & portfolio logic from individual API providers.
 * - Normalizes quotes, OHLC historical bars, and FX rates into consistent schemas.
 * - Enforces rate-limit safety (e.g., Twelve Data 8 credits/min free cap) and TTL caching.
 * - Stores optional local browser API keys under 'secret_apiKey_*' (excluded from JSON backups,
 *   never displayed back in plaintext after saving).
 */

import { deleteRecord, getAll, getByKey, putRecord } from './storage.js';
import { saveInstrument } from './instruments.js';
import { SUPPORTED_CURRENCIES } from './settings.js';

const QUOTE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const HISTORY_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const FX_CACHE_ID = 'fx_rates_usd_base';
const META_CACHE_ID = 'provider_sync_meta';

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isRateLimitError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return err?.status === 429 || msg.includes('429') || msg.includes('credits') || msg.includes('rate limit') || msg.includes('too many');
}

function isPlanUnsupportedError(err) {
  const msg = String(err?.message || '').toLowerCase();
  return (
    err?.status === 403 ||
    msg.includes('grow') ||
    msg.includes('pro') ||
    msg.includes('ultra') ||
    msg.includes('exclusively') ||
    msg.includes('not available with your') ||
    msg.includes('upgrade your plan')
  );
}

/* ==========================================================================
   Local-Only Masked API Key Helpers (Never Exported, Never Displayed)
   ========================================================================== */

export async function saveLocalProviderKey(provider, rawKey) {
  const cleanKey = String(rawKey || '').trim();
  const storeKey = `secret_apiKey_${provider}`;
  if (!cleanKey) {
    await deleteRecord('settings', storeKey);
    return false;
  }
  await putRecord('settings', {
    key: storeKey,
    value: cleanKey,
    updatedAt: new Date().toISOString()
  });
  return true;
}

export async function hasLocalProviderKey(provider) {
  try {
    const row = await getByKey('settings', `secret_apiKey_${provider}`);
    return Boolean(row && row.value);
  } catch {
    return false;
  }
}

async function getLocalProviderKey(provider) {
  try {
    const row = await getByKey('settings', `secret_apiKey_${provider}`);
    return row?.value || null;
  } catch {
    return null;
  }
}

export async function getConfiguredKeyStatuses() {
  const providers = ['twelvedata', 'eodhd', 'alphavantage'];
  const status = {};
  for (const p of providers) {
    status[p] = await hasLocalProviderKey(p);
  }
  return status;
}

/* ==========================================================================
   Freshness & Provider Metadata
   ========================================================================== */

export function getFreshnessStatus(isoTimestamp) {
  if (!isoTimestamp) return { label: 'UNAVAILABLE', tone: 'neutral', ageHours: null };
  const ts = new Date(isoTimestamp).getTime();
  if (Number.isNaN(ts)) return { label: 'UNKNOWN', tone: 'neutral', ageHours: null };

  const ageHours = (Date.now() - ts) / (1000 * 60 * 60);
  if (ageHours <= 24) return { label: 'FRESH', tone: 'positive', ageHours };
  if (ageHours <= 72) return { label: 'DELAYED', tone: 'amber', ageHours };
  return { label: 'STALE', tone: 'negative', ageHours };
}

export async function getProviderMeta() {
  try {
    return (await getByKey('marketCache', META_CACHE_ID)) || {
      id: META_CACHE_ID,
      lastStaticSyncAt: null,
      lastLiveSyncAt: null,
      lastError: null,
      requestsToday: 0,
      requestsDate: new Date().toISOString().slice(0, 10)
    };
  } catch {
    return { id: META_CACHE_ID, requestsToday: 0 };
  }
}

async function bumpRequestCounter(extra = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const current = await getProviderMeta();
  const baseCount = current.requestsDate === today ? (current.requestsToday || 0) : 0;
  const updated = {
    ...current,
    ...extra,
    id: META_CACHE_ID,
    requestsDate: today,
    requestsToday: baseCount + 1,
    updatedAt: new Date().toISOString()
  };
  await putRecord('marketCache', updated);
  return updated;
}

/* ==========================================================================
   Zero-Key Free FX Sync (ExchangeRate-API Open + Frankfurter ECB Fallback)
   ========================================================================== */

export async function fetchFreeLiveFxRates() {
  const needed = SUPPORTED_CURRENCIES;

  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.result !== 'success' || !data?.rates) {
      throw new Error('Unexpected response from ExchangeRate-API');
    }

    const ratesPerUSD = { USD: 1 };
    needed.forEach((ccy) => {
      if (ccy !== 'USD' && typeof data.rates[ccy] === 'number' && data.rates[ccy] > 0) {
        ratesPerUSD[ccy] = data.rates[ccy];
      }
    });

    const fxRecord = {
      id: FX_CACHE_ID,
      base: 'USD',
      ratesPerUSD,
      provider: 'ExchangeRate-API (Open Free)',
      isManual: false,
      updatedAt: new Date().toISOString()
    };
    await putRecord('marketCache', fxRecord);
    return fxRecord;
  } catch (primaryErr) {
    try {
      const symbols = needed.filter((c) => c !== 'USD' && c !== 'MAD').join(',');
      const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=USD&symbols=${symbols}`, {
        cache: 'no-store'
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.rates) throw new Error('Unexpected response from Frankfurter');

      const ratesPerUSD = { USD: 1, ...data.rates };
      const fxRecord = {
        id: FX_CACHE_ID,
        base: 'USD',
        ratesPerUSD,
        provider: 'Frankfurter (ECB Fallback — MAD manual)',
        isManual: false,
        updatedAt: new Date().toISOString()
      };
      await putRecord('marketCache', fxRecord);
      return fxRecord;
    } catch (fallbackErr) {
      throw new Error(
        `Live FX sync failed (${primaryErr.message}; fallback: ${fallbackErr.message}). You can still enter FX rates manually.`
      );
    }
  }
}

/* ==========================================================================
   Normalized Quote & History Caching
   ========================================================================== */

export function normalizeQuote(inst, raw) {
  const price = raw?.price !== null && raw?.price !== undefined && Number.isFinite(Number(raw.price))
    ? Number(raw.price)
    : null;
  const previousClose =
    raw?.previousClose !== null && raw?.previousClose !== undefined && Number.isFinite(Number(raw.previousClose))
      ? Number(raw.previousClose)
      : null;

  let change =
    raw?.change !== null && raw?.change !== undefined && Number.isFinite(Number(raw.change))
      ? Number(raw.change)
      : null;
  let changePercent =
    raw?.changePercent !== null &&
    raw?.changePercent !== undefined &&
    Number.isFinite(Number(raw.changePercent))
      ? Number(raw.changePercent)
      : null;

  if (change === null && price !== null && previousClose !== null && previousClose > 0) {
    change = price - previousClose;
    changePercent = (change / previousClose) * 100;
  }

  return {
    symbol: inst.symbol,
    name: inst.name,
    exchange: inst.exchange,
    country: inst.country,
    currency: inst.currency,
    price,
    previousClose,
    change,
    changePercent,
    timestamp: raw?.timestamp || new Date().toISOString(),
    provider: raw?.provider || inst.provider || 'unknown',
    dataStatus: price !== null ? (raw?.dataStatus || 'live') : 'unavailable'
  };
}

export async function getCachedHistory(instrumentId) {
  try {
    const entry = await getByKey('marketCache', `hist:${instrumentId}`);
    return entry || null;
  } catch {
    return null;
  }
}

async function saveCachedHistory(instrumentId, { bars, provider, currency }) {
  const record = {
    id: `hist:${instrumentId}`,
    instrumentId,
    currency,
    provider,
    bars,
    updatedAt: new Date().toISOString()
  };
  await putRecord('marketCache', record);
  return record;
}

/* ==========================================================================
   Static Public Feed Sync (data/market-data.json)
   ========================================================================== */

export async function syncFromStaticMarketJson(instruments = []) {
  const res = await fetch('data/market-data.json', { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Unable to fetch data/market-data.json (HTTP ${res.status})`);
  }
  const payload = await res.json();
  let updatedInstruments = 0;
  let updatedFx = false;

  if (payload?.fx?.ratesPerUSD && Object.keys(payload.fx.ratesPerUSD).length > 0) {
    await putRecord('marketCache', {
      id: FX_CACHE_ID,
      base: 'USD',
      ratesPerUSD: { USD: 1, ...payload.fx.ratesPerUSD },
      provider: payload.fx.provider || 'Static Market Feed',
      isManual: false,
      updatedAt: payload.fx.updatedAt || payload.generatedAt || new Date().toISOString()
    });
    updatedFx = true;
  }

  const quotes = payload?.quotes || {};
  const historyMap = payload?.history || {};

  for (const inst of instruments) {
    const match = quotes[inst.id] || quotes[inst.providerSymbol] || quotes[inst.symbol];
    if (match && match.price !== null && match.price !== undefined) {
      const normalized = normalizeQuote(inst, { ...match, dataStatus: 'cached' });
      await saveInstrument({
        ...inst,
        price: normalized.price,
        previousClose: normalized.previousClose,
        change: normalized.change,
        changePercent: normalized.changePercent,
        lastUpdated: normalized.timestamp,
        dataStatus: 'cached',
        updatedAt: new Date().toISOString()
      });
      updatedInstruments += 1;
    }

    const hist = historyMap[inst.id] || historyMap[inst.providerSymbol];
    if (Array.isArray(hist) && hist.length > 0) {
      await saveCachedHistory(inst.id, {
        bars: hist,
        provider: match?.provider || 'Static Market Feed',
        currency: inst.currency
      });
    }
  }

  await putRecord('marketCache', {
    ...(await getProviderMeta()),
    id: META_CACHE_ID,
    lastStaticSyncAt: new Date().toISOString(),
    staticGeneratedAt: payload?.generatedAt || null
  });

  return {
    generatedAt: payload?.generatedAt || null,
    updatedInstruments,
    updatedFx
  };
}

/* ==========================================================================
   Provider Adapters (Twelve Data, EODHD, Alpha Vantage)
   ========================================================================== */

function createProviderError(message, status = 0) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function fetchQuoteTwelveData(symbol, apiKey) {
  const url = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw createProviderError(data?.message || `Twelve Data HTTP ${res.status}`, res.status);
  }
  if (data?.status === 'error') {
    throw createProviderError(data.message || 'Twelve Data returned an error.', data.code || 0);
  }
  return {
    price: Number(data.close),
    previousClose: Number(data.previous_close),
    change: Number(data.change),
    changePercent: Number(data.percent_change),
    timestamp: data.datetime ? new Date(data.datetime).toISOString() : new Date().toISOString(),
    provider: 'Twelve Data',
    dataStatus: 'live'
  };
}

async function fetchHistoryTwelveData(symbol, apiKey) {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=260&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw createProviderError(data?.message || `Twelve Data HTTP ${res.status}`, res.status);
  }
  if (data?.status === 'error' || !Array.isArray(data?.values)) {
    throw createProviderError(data?.message || 'No historical bars returned by Twelve Data.', data?.code || 0);
  }
  return data.values
    .map((v) => ({
      time: v.datetime.slice(0, 10),
      open: Number(v.open),
      high: Number(v.high),
      low: Number(v.low),
      close: Number(v.close),
      volume: Number(v.volume || 0)
    }))
    .filter((b) => Number.isFinite(b.close))
    .sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchQuoteEodhd(symbol, apiKey) {
  const url = `https://eodhd.com/api/real-time/${encodeURIComponent(symbol)}?api_token=${encodeURIComponent(apiKey)}&fmt=json`;
  const res = await fetch(url);
  if (!res.ok) throw createProviderError(`EODHD HTTP ${res.status}`, res.status);
  const data = await res.json();
  if (!data || data.close === 'NA' || data.close === undefined) {
    throw createProviderError('EODHD quote unavailable or symbol unsupported on free tier.', 403);
  }
  return {
    price: Number(data.close),
    previousClose: Number(data.previousClose),
    change: Number(data.change),
    changePercent: Number(data.change_p),
    timestamp: data.timestamp ? new Date(data.timestamp * 1000).toISOString() : new Date().toISOString(),
    provider: 'EODHD',
    dataStatus: 'live'
  };
}

async function fetchHistoryEodhd(symbol, apiKey) {
  const oneYearAgo = new Date();
  oneYearAgo.setUTCFullYear(oneYearAgo.getUTCFullYear() - 1);
  const from = oneYearAgo.toISOString().slice(0, 10);
  const url = `https://eodhd.com/api/eod/${encodeURIComponent(symbol)}?from=${from}&api_token=${encodeURIComponent(apiKey)}&fmt=json`;
  const res = await fetch(url);
  if (!res.ok) throw createProviderError(`EODHD HTTP ${res.status}`, res.status);
  const data = await res.json();
  if (!Array.isArray(data)) {
    throw createProviderError('EODHD returned no historical array.', 0);
  }
  return data
    .map((d) => ({
      time: d.date,
      open: Number(d.open),
      high: Number(d.high),
      low: Number(d.low),
      close: Number(d.close),
      volume: Number(d.volume || 0)
    }))
    .filter((b) => Number.isFinite(b.close))
    .sort((a, b) => a.time.localeCompare(b.time));
}

async function fetchQuoteAlphaVantage(symbol, apiKey) {
  const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) throw createProviderError(`Alpha Vantage HTTP ${res.status}`, res.status);
  const data = await res.json();
  if (data.Note || data.Information) {
    throw createProviderError(data.Note || data.Information, 429);
  }
  const q = data['Global Quote'];
  if (!q || !q['05. price']) {
    throw createProviderError('Alpha Vantage returned empty quote.', 0);
  }
  return {
    price: Number(q['05. price']),
    previousClose: Number(q['08. previous close']),
    change: Number(q['09. change']),
    changePercent: Number(String(q['10. change percent'] || '0').replace('%', '')),
    timestamp: q['07. latest trading day'] ? `${q['07. latest trading day']}T21:00:00Z` : new Date().toISOString(),
    provider: 'Alpha Vantage',
    dataStatus: 'live'
  };
}

async function fetchHistoryAlphaVantage(symbol, apiKey) {
  const url = `https://www.alphavantage.co/query?function=TIME_SERIES_DAILY&symbol=${encodeURIComponent(symbol)}&outputsize=compact&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) throw createProviderError(`Alpha Vantage HTTP ${res.status}`, res.status);
  const data = await res.json();
  if (data.Note || data.Information) {
    throw createProviderError(data.Note || data.Information, 429);
  }
  const series = data['Time Series (Daily)'];
  if (!series) {
    throw createProviderError('Alpha Vantage returned no daily time series.', 0);
  }
  return Object.entries(series)
    .map(([date, v]) => ({
      time: date,
      open: Number(v['1. open']),
      high: Number(v['2. high']),
      low: Number(v['3. low']),
      close: Number(v['4. close']),
      volume: Number(v['5. volume'] || 0)
    }))
    .filter((b) => Number.isFinite(b.close))
    .sort((a, b) => a.time.localeCompare(b.time));
}

/* ==========================================================================
   Throttled, Rate-Limit-Safe Instrument Quote & History Refresh
   ========================================================================== */

export async function refreshInstrumentQuote(inst, { force = false } = {}) {
  const provider = String(inst.provider || 'manual').toLowerCase();
  if (provider === 'manual' || inst.dataStatus === 'unsupported') {
    return { status: 'skipped', reason: 'Manual / API-unsupported instrument' };
  }

  if (!force && inst.lastUpdated && (inst.dataStatus === 'live' || inst.dataStatus === 'cached')) {
    const age = Date.now() - new Date(inst.lastUpdated).getTime();
    if (age < QUOTE_TTL_MS) {
      return { status: 'cached', instrument: inst };
    }
  }

  const apiKey = await getLocalProviderKey(provider);
  if (!apiKey) {
    return {
      status: 'no_key',
      reason: `No local API key configured for ${provider}.`
    };
  }

  const querySym = inst.providerSymbol || inst.symbol;
  let raw = null;

  try {
    if (provider === 'twelvedata') {
      raw = await fetchQuoteTwelveData(querySym, apiKey);
    } else if (provider === 'eodhd') {
      raw = await fetchQuoteEodhd(querySym, apiKey);
    } else if (provider === 'alphavantage') {
      raw = await fetchQuoteAlphaVantage(querySym, apiKey);
    } else {
      return { status: 'unsupported', reason: `Unknown provider: ${provider}` };
    }
  } catch (err) {
    if (isPlanUnsupportedError(err)) {
      await saveInstrument({
        ...inst,
        dataStatus: 'unsupported',
        updatedAt: new Date().toISOString()
      });
      return { status: 'plan_unsupported', reason: err.message };
    }
    throw err;
  }

  await bumpRequestCounter({ lastLiveSyncAt: new Date().toISOString(), lastError: null });

  const normalized = normalizeQuote(inst, raw);
  const updated = {
    ...inst,
    price: normalized.price,
    previousClose: normalized.previousClose,
    change: normalized.change,
    changePercent: normalized.changePercent,
    lastUpdated: normalized.timestamp,
    dataStatus: normalized.dataStatus,
    updatedAt: new Date().toISOString()
  };

  await saveInstrument(updated);
  return { status: 'updated', instrument: updated };
}

/**
 * Refreshes quotes safely within free-tier per-minute limits:
 * - Skips fresh quotes (< 15 min) unless force=true.
 * - Caps each browser click at `maxRequestsPerBatch` (default 8) so Twelve Data's
 *   8 req/min free limit is never breached.
 * - Prioritizes instruments with missing or oldest quotes first.
 * - Immediately stops if HTTP 429 occurs so the key isn't hammered further.
 */
export async function refreshWatchlistQuotes(
  instruments = [],
  { force = false, maxRequestsPerBatch = 8 } = {}
) {
  const report = {
    updated: 0,
    cached: 0,
    skippedManual: 0,
    planUnsupported: [],
    deferred: 0,
    rateLimited: false,
    missingKeys: new Set(),
    errors: []
  };

  // Prioritize unquoted instruments first, then oldest quotes
  const prioritized = [...instruments].sort((a, b) => {
    const tA = a.lastUpdated ? new Date(a.lastUpdated).getTime() : 0;
    const tB = b.lastUpdated ? new Date(b.lastUpdated).getTime() : 0;
    return tA - tB;
  });

  let apiCallsMade = 0;

  for (let idx = 0; idx < prioritized.length; idx += 1) {
    const inst = prioritized[idx];

    if (inst.provider === 'manual' || inst.dataStatus === 'unsupported') {
      report.skippedManual += 1;
      continue;
    }

    if (!force && inst.lastUpdated && (inst.dataStatus === 'live' || inst.dataStatus === 'cached')) {
      const age = Date.now() - new Date(inst.lastUpdated).getTime();
      if (age < QUOTE_TTL_MS) {
        report.cached += 1;
        continue;
      }
    }

    if (apiCallsMade >= maxRequestsPerBatch) {
      report.deferred += 1;
      continue;
    }

    try {
      const res = await refreshInstrumentQuote(inst, { force });
      if (res.status === 'updated') {
        report.updated += 1;
        apiCallsMade += 1;
        await sleep(450);
      } else if (res.status === 'cached') {
        report.cached += 1;
      } else if (res.status === 'plan_unsupported') {
        report.planUnsupported.push(inst.symbol);
        apiCallsMade += 1;
      } else if (res.status === 'no_key') {
        report.missingKeys.add(inst.provider);
      } else {
        report.skippedManual += 1;
      }
    } catch (err) {
      apiCallsMade += 1;
      if (isRateLimitError(err)) {
        report.rateLimited = true;
        report.errors.push(`${inst.symbol}: Rate limit reached (HTTP 429). Wait 60s before next batch.`);
        await bumpRequestCounter({ lastError: 'Rate limit reached (HTTP 429) — paused cleanly.' });
        break;
      }
      report.errors.push(`${inst.symbol}: ${err.message}`);
      await bumpRequestCounter({ lastError: `${inst.symbol}: ${err.message}` });
    }
  }

  return {
    ...report,
    missingKeys: Array.from(report.missingKeys)
  };
}

export async function fetchInstrumentHistory(inst, { force = false } = {}) {
  const cached = await getCachedHistory(inst.id);
  if (!force && cached && cached.updatedAt) {
    const age = Date.now() - new Date(cached.updatedAt).getTime();
    if (age < HISTORY_TTL_MS && Array.isArray(cached.bars) && cached.bars.length > 0) {
      return cached;
    }
  }

  const provider = String(inst.provider || 'manual').toLowerCase();
  if (provider === 'manual' || inst.dataStatus === 'unsupported') {
    throw new Error(`${inst.symbol} is marked as Manual/Unsupported. Historical API fetch is disabled.`);
  }

  const apiKey = await getLocalProviderKey(provider);
  if (!apiKey) {
    throw new Error(
      `No local API key saved for "${provider}". Enter your free key in Settings (09) or rely on Phase 8 GitHub Actions static sync.`
    );
  }

  const querySym = inst.providerSymbol || inst.symbol;
  let bars = [];

  if (provider === 'twelvedata') {
    bars = await fetchHistoryTwelveData(querySym, apiKey);
  } else if (provider === 'eodhd') {
    bars = await fetchHistoryEodhd(querySym, apiKey);
  } else if (provider === 'alphavantage') {
    bars = await fetchHistoryAlphaVantage(querySym, apiKey);
  } else {
    throw new Error(`Provider "${provider}" is not supported.`);
  }

  await bumpRequestCounter({ lastLiveSyncAt: new Date().toISOString(), lastError: null });
  return saveCachedHistory(inst.id, {
    bars,
    provider,
    currency: inst.currency
  });
}

export async function getAllCachedMarketEntries() {
  return getAll('marketCache');
}
