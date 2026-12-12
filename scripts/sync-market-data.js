/**
 * Automated Public Market-Data Synchronization Script (Node.js 20+)
 * Executed by GitHub Actions (or locally via `node scripts/sync-market-data.js`).
 *
 * Security & Quota Rules:
 * - Reads API keys strictly from environment variables / GitHub Secrets.
 * - NEVER logs or writes API keys into data/market-data.json.
 * - Paces Twelve Data requests safely at <= 8 credits per 62 seconds to avoid HTTP 429.
 * - Preserves prior cached quotes/history for any symbol if a provider fails.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const UNIVERSE_PATH = path.join(ROOT_DIR, 'data', 'sync-universe.json');
const OUTPUT_PATH = path.join(ROOT_DIR, 'data', 'market-data.json');

const SUPPORTED_CURRENCIES = ['USD', 'EUR', 'GBP', 'MAD', 'JPY', 'CHF', 'CAD', 'KRW'];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJsonSafe(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

async function syncFxRates(previousFx) {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (!res.ok) throw new Error(`ExchangeRate-API HTTP ${res.status}`);
    const data = await res.json();
    if (data?.result !== 'success' || !data?.rates) {
      throw new Error('Unexpected ExchangeRate-API payload');
    }
    const ratesPerUSD = { USD: 1 };
    for (const ccy of SUPPORTED_CURRENCIES) {
      if (ccy !== 'USD' && typeof data.rates[ccy] === 'number' && data.rates[ccy] > 0) {
        ratesPerUSD[ccy] = data.rates[ccy];
      }
    }
    return {
      base: 'USD',
      provider: 'ExchangeRate-API (Open Free)',
      updatedAt: new Date().toISOString(),
      ratesPerUSD
    };
  } catch (primaryErr) {
    console.warn(`[FX] Primary failed (${primaryErr.message}); trying Frankfurter fallback...`);
    try {
      const symbols = SUPPORTED_CURRENCIES.filter((c) => c !== 'USD' && c !== 'MAD').join(',');
      const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=USD&symbols=${symbols}`);
      if (!res.ok) throw new Error(`Frankfurter HTTP ${res.status}`);
      const data = await res.json();
      if (!data?.rates) throw new Error('Unexpected Frankfurter payload');
      return {
        base: 'USD',
        provider: 'Frankfurter (ECB Fallback)',
        updatedAt: new Date().toISOString(),
        ratesPerUSD: { USD: 1, ...data.rates }
      };
    } catch (fallbackErr) {
      console.warn(`[FX] Fallback failed (${fallbackErr.message}); preserving previous FX snapshot.`);
      return previousFx || { base: 'USD', provider: null, updatedAt: null, ratesPerUSD: {} };
    }
  }
}

async function fetchTwelveDataQuoteAndHistory(symbol, apiKey, creditTracker) {
  async function waitIfNeededForCredit() {
    if (creditTracker.usedInWindow >= 7) {
      console.log('[Sync] Pausing 62s to respect Twelve Data 8 credits/min free-tier quota...');
      await sleep(62000);
      creditTracker.usedInWindow = 0;
    }
  }

  await waitIfNeededForCredit();
  const quoteUrl = `https://api.twelvedata.com/quote?symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const qRes = await fetch(quoteUrl);
  creditTracker.usedInWindow += 1;

  if (qRes.status === 429) {
    console.warn(`[Sync] 429 on ${symbol} quote; cooling down 65s and retrying once...`);
    await sleep(65000);
    creditTracker.usedInWindow = 0;
    return fetchTwelveDataQuoteAndHistory(symbol, apiKey, creditTracker);
  }
  if (!qRes.ok) throw new Error(`Twelve Data quote HTTP ${qRes.status}`);
  const qData = await qRes.json();
  if (qData.status === 'error') throw new Error(qData.message || 'Twelve Data quote error');

  const quote = {
    symbol: qData.symbol || symbol,
    price: Number(qData.close),
    previousClose: Number(qData.previous_close),
    change: Number(qData.change),
    changePercent: Number(qData.percent_change),
    timestamp: qData.datetime ? new Date(qData.datetime).toISOString() : new Date().toISOString(),
    provider: 'Twelve Data (GitHub Sync)'
  };

  await waitIfNeededForCredit();
  const histUrl = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(symbol)}&interval=1day&outputsize=180&apikey=${encodeURIComponent(apiKey)}`;
  const hRes = await fetch(histUrl);
  creditTracker.usedInWindow += 1;

  let history = null;
  if (hRes.ok) {
    const hData = await hRes.json();
    if (Array.isArray(hData.values)) {
      history = hData.values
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
  }

  return { quote, history };
}

async function fetchEodhdQuoteAndHistory(symbol, apiKey) {
  const quoteUrl = `https://eodhd.com/api/real-time/${encodeURIComponent(symbol)}?api_token=${encodeURIComponent(apiKey)}&fmt=json`;
  const qRes = await fetch(quoteUrl);
  if (!qRes.ok) throw new Error(`EODHD quote HTTP ${qRes.status}`);
  const qData = await qRes.json();
  if (!qData || qData.close === 'NA' || qData.close === undefined) {
    throw new Error('EODHD quote unavailable on current plan');
  }

  const quote = {
    symbol,
    price: Number(qData.close),
    previousClose: Number(qData.previousClose),
    change: Number(qData.change),
    changePercent: Number(qData.change_p),
    timestamp: qData.timestamp ? new Date(qData.timestamp * 1000).toISOString() : new Date().toISOString(),
    provider: 'EODHD (GitHub Sync)'
  };

  await sleep(1000);

  const fromDate = new Date();
  fromDate.setUTCFullYear(fromDate.getUTCFullYear() - 1);
  const from = fromDate.toISOString().slice(0, 10);
  const histUrl = `https://eodhd.com/api/eod/${encodeURIComponent(symbol)}?from=${from}&api_token=${encodeURIComponent(apiKey)}&fmt=json`;
  const hRes = await fetch(histUrl);
  let history = null;
  if (hRes.ok) {
    const hData = await hRes.json();
    if (Array.isArray(hData)) {
      history = hData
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
  }

  return { quote, history };
}

async function fetchAlphaVantageQuote(symbol, apiKey) {
  const url = `https://www.alphavantage.co/query?function=GLOBAL_QUOTE&symbol=${encodeURIComponent(symbol)}&apikey=${encodeURIComponent(apiKey)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Alpha Vantage HTTP ${res.status}`);
  const data = await res.json();
  if (data.Note || data.Information) throw new Error(data.Note || data.Information);
  const q = data['Global Quote'];
  if (!q || !q['05. price']) throw new Error('Alpha Vantage empty quote');

  return {
    quote: {
      symbol,
      price: Number(q['05. price']),
      previousClose: Number(q['08. previous close']),
      change: Number(q['09. change']),
      changePercent: Number(String(q['10. change percent'] || '0').replace('%', '')),
      timestamp: q['07. latest trading day'] ? `${q['07. latest trading day']}T21:00:00Z` : new Date().toISOString(),
      provider: 'Alpha Vantage (GitHub Sync)'
    },
    history: null
  };
}

async function main() {
  const keys = {
    twelvedata: process.env.TWELVEDATA_API_KEY || '',
    eodhd: process.env.EODHD_API_KEY || '',
    alphavantage: process.env.ALPHAVANTAGE_API_KEY || ''
  };

  const universe = await readJsonSafe(UNIVERSE_PATH, { symbols: [] });
  const existing = await readJsonSafe(OUTPUT_PATH, {
    schemaVersion: 1,
    generatedAt: null,
    fx: { base: 'USD', provider: null, updatedAt: null, ratesPerUSD: {} },
    quotes: {},
    history: {}
  });

  const nextQuotes = { ...(existing.quotes || {}) };
  const nextHistory = { ...(existing.history || {}) };

  console.log('[Sync] Updating free FX rates...');
  const nextFx = await syncFxRates(existing.fx);

  const tdCreditTracker = { usedInWindow: 0 };
  let updatedCount = 0;
  let skippedNoKey = 0;
  let errorCount = 0;

  for (const item of universe.symbols || []) {
    const provider = String(item.provider || '').toLowerCase();
    const key = keys[provider];
    const pSym = item.providerSymbol || item.symbol;

    if (!key) {
      skippedNoKey += 1;
      continue;
    }

    try {
      console.log(`[Sync] Fetching ${pSym} via ${provider}...`);
      let result = null;
      if (provider === 'twelvedata') {
        result = await fetchTwelveDataQuoteAndHistory(pSym, key, tdCreditTracker);
      } else if (provider === 'eodhd') {
        result = await fetchEodhdQuoteAndHistory(pSym, key);
      } else if (provider === 'alphavantage') {
        result = await fetchAlphaVantageQuote(pSym, key);
        await sleep(12500);
      }

      if (result?.quote && Number.isFinite(result.quote.price)) {
        nextQuotes[pSym] = result.quote;
        updatedCount += 1;
      }
      if (Array.isArray(result?.history) && result.history.length > 0) {
        nextHistory[pSym] = result.history;
      }
    } catch (err) {
      errorCount += 1;
      console.warn(`[Sync] Failed ${pSym} (${provider}): ${err.message}. Preserving prior cached entry if present.`);
    }
  }

  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    providerSummary: `FX synced (${Object.keys(nextFx.ratesPerUSD || {}).length} currencies); Quotes updated: ${updatedCount}, Skipped (no key): ${skippedNoKey}, Errors preserved: ${errorCount}.`,
    fx: nextFx,
    quotes: nextQuotes,
    history: nextHistory
  };

  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`[Sync] Complete -> ${OUTPUT_PATH}`);
  console.log(`[Sync] Summary: ${output.providerSummary}`);
}

main().catch((err) => {
  console.error(`[Sync] Fatal error: ${err.message}`);
  process.exitCode = 1;
});
