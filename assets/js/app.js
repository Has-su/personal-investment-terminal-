/**
 * Personal Global Stocks & ETFs Investment Terminal
 * Phase 7/10: Normalized Multi-Provider Market Data, Free Live FX & Rate-Limit-Safe Quote Sync
 */

import { initNavigation, ROUTES } from './navigation.js';
import {
  clearAllUserStores,
  getStoreCounts,
  initDB
} from './storage.js';
import {
  downloadBackupJson,
  restoreBackupPayload,
  validateAndAnalyzeBackup
} from './backup.js';
import {
  DEFAULT_SETTINGS,
  formatDatePref,
  formatMoneyPref,
  formatNumberPref,
  loadSettings,
  renderSettingsView,
  resetSettings,
  saveSettings
} from './settings.js';
import {
  GLOBAL_EXCHANGES,
  getAllInstruments,
  getInstrumentById,
  removeInstrument,
  saveInstrument,
  searchReferenceCatalog,
  toggleInstrumentFavorite,
  updateManualQuote,
  validateInstrumentInput
} from './instruments.js';
import {
  createWatchlistGroup,
  ensureDefaultWatchlistGroup,
  filterAndSortInstruments,
  renderInstrumentModal,
  renderLiveExplorerView,
  renderLiveWatchlistView
} from './watchlist.js';
import { computePortfolioState } from './calculations.js';
import {
  clearFxRates,
  createEmptyFxState,
  loadFxState,
  renderFxModal,
  saveManualFxRates
} from './currency.js';
import {
  getAllTransactions,
  getTransactionById,
  removeTransactionRecord,
  renderLiveTransactionsView,
  renderTransactionModal,
  saveTransactionRecord,
  validateTransactionInput
} from './transactions.js';
import { renderLivePortfolioView } from './portfolio.js';
import { destroyAllCharts, mountTimeSeriesChart } from './charts.js';
import {
  buildSnapshotChartSeries,
  deletePortfolioSnapshot,
  filterSeriesByRange,
  getAllPortfolioSnapshots,
  renderLiveAnalyticsView,
  renderRangeButtons,
  savePortfolioSnapshot
} from './analytics.js';
import { renderAllocationModuleView } from './allocation.js';
import {
  getAllDividends,
  getDividendById,
  markDividendPaid,
  removeDividendRecord,
  renderDividendModal,
  renderLiveDividendsView,
  saveDividendRecord,
  validateDividendInput
} from './dividends.js';
import {
  fetchFreeLiveFxRates,
  fetchInstrumentHistory,
  getCachedHistory,
  getConfiguredKeyStatuses,
  getProviderMeta,
  refreshInstrumentQuote,
  refreshWatchlistQuotes,
  saveLocalProviderKey,
  syncFromStaticMarketJson
} from './market-data.js';

const state = {
  currentView: 'dashboard',
  dbReady: false,
  dbError: null,
  settings: { ...DEFAULT_SETTINGS },
  storeCounts: {
    instruments: 0,
    transactions: 0,
    dividends: 0,
    watchlists: 0,
    settings: 0,
    portfolioSnapshots: 0,
    marketCache: 0
  },
  instruments: [],
  transactions: [],
  dividends: [],
  snapshots: [],
  fxState: createEmptyFxState(),
  keyStatuses: {},
  providerMeta: {},
  livePortfolio: null,
  analyticsRange: '1Y',
  analyticsStatus: null,
  allocationControls: {
    dimension: 'assetType',
    basis: 'market',
    assetTypeFilter: 'ALL',
    sortBy: 'value_desc'
  },
  dividendTab: 'log',
  dividendFilters: {
    status: 'ALL',
    year: 'ALL',
    instrumentId: 'ALL'
  },
  dividendStatus: null,
  watchlistGroups: [],
  watchlistFilters: {
    search: '',
    group: 'ALL',
    assetType: 'ALL',
    country: 'ALL',
    exchange: 'ALL',
    favoritesOnly: false,
    sortBy: 'favorite_symbol'
  },
  watchlistStatus: null,
  explorerChartType: 'candlestick',
  explorerRange: '1Y',
  explorerShowVolume: true,
  explorerCachedHistory: null,
  explorerStatus: null,
  txFilters: {
    search: '',
    type: 'ALL',
    instrumentId: 'ALL'
  },
  txStatus: null,
  instrumentModal: {
    open: false,
    mode: 'add',
    catalogQuery: '',
    draft: {},
    instrument: null,
    errors: []
  },
  txModal: {
    open: false,
    mode: 'add',
    draft: {},
    errors: []
  },
  dividendModal: {
    open: false,
    mode: 'add',
    draft: {},
    errors: []
  },
  fxModalOpen: false,
  fxModalMessage: null,
  demoMode: false,
  demoData: null,
  demoError: null,
  demoRange: 'ALL',
  demoWatchlistSearch: '',
  demoWatchlistAssetFilter: 'ALL',
  selectedExplorerInstrumentId: null,
  settingsStatus: null,
  importAnalysis: null,
  importMode: 'merge'
};

let navController = null;

/* ==========================================================================
   Safety, Formatting & Currency Helpers
   ========================================================================== */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount, currency = 'USD', opts = {}) {
  return formatMoneyPref(amount, currency, state.settings, opts);
}

function formatNumber(value, decimals = 2) {
  return formatNumberPref(value, decimals, state.settings);
}

function formatDate(dateInput) {
  return formatDatePref(dateInput, state.settings.dateFormat);
}

function formatPercent(value, { showSign = true } = {}) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const num = Number(value);
  const prefix = num < 0 ? '-' : (showSign && num > 0 ? '+' : '');
  return `${prefix}${Math.abs(num).toFixed(2)}%`;
}

function signClass(value) {
  if (value === null || value === undefined || Number(value) === 0) return 'text-muted';
  return Number(value) > 0 ? 'text-positive' : 'text-negative';
}

function convertDemoCurrency(amount, fromCurrency, toCurrency) {
  const rates = state.demoData?.fxMeta?.ratesPerUSD;
  if (!rates || !rates[fromCurrency] || !rates[toCurrency]) {
    return null;
  }
  const usdValue = Number(amount) / rates[fromCurrency];
  return usdValue * rates[toCurrency];
}

function formatTimestampUTC(isoString) {
  if (!isoString) return 'Unavailable';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return `${formatDatePref(isoString, state.settings.dateFormat)} ${date.toISOString().slice(11, 16)} UTC`;
}

/* ==========================================================================
   Market Trading Schedule Indicator (UTC Informational Clock Only)
   ========================================================================== */

function updateMarketScheduleStrip() {
  const container = document.getElementById('market-schedule-strip');
  if (!container) return;

  const now = new Date();
  const day = now.getUTCDay();
  const utcMinutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  const isWeekday = day >= 1 && day <= 5;

  const sessions = [
    { code: 'US', open: isWeekday && utcMinutes >= (14 * 60 + 30) && utcMinutes < (21 * 60) },
    { code: 'EU', open: isWeekday && utcMinutes >= (8 * 60) && utcMinutes < (16 * 60 + 30) },
    { code: 'JP', open: isWeekday && ((utcMinutes >= 0 && utcMinutes < 150) || (utcMinutes >= 210 && utcMinutes < 360)) }
  ];

  container.innerHTML = sessions
    .map(
      (s) => `
      <span class="schedule-pill ${s.open ? 'is-open' : ''}">
        <span class="schedule-dot" aria-hidden="true"></span>
        <span>${s.code}: ${s.open ? 'SESSION' : 'CLOSED'}</span>
      </span>
    `
    )
    .join('');
}

/* ==========================================================================
   Demo Mode Data Loading & Computations
   ========================================================================== */

async function loadDemoData() {
  if (state.demoData) return state.demoData;
  try {
    const response = await fetch('data/sample-demo.json', { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json = await response.json();
    state.demoData = json;
    state.demoError = null;
    if (!state.selectedExplorerInstrumentId && json.instruments?.length) {
      state.selectedExplorerInstrumentId = json.instruments[0].id;
    }
    return json;
  } catch (error) {
    state.demoError = `Unable to load sample-demo.json (${error.message}). Make sure you are running via a local web server (e.g., python3 -m http.server 8000).`;
    return null;
  }
}

function computeDemoMetrics() {
  const demo = state.demoData;
  const targetCcy = state.settings.reportingCurrency;
  const instrumentMap = new Map(demo.instruments.map((inst) => [inst.id, inst]));

  let totalMarketValue = 0;
  let totalCostBasis = 0;
  let totalDailyChange = 0;
  let missingFxCount = 0;

  const enrichedHoldings = demo.holdings.map((holding) => {
    const inst = instrumentMap.get(holding.instrumentId);
    const marketValueLocal = holding.quantity * inst.price;
    const unrealizedLocal = marketValueLocal - holding.costBasis;
    const unrealizedPct = holding.costBasis > 0 ? (unrealizedLocal / holding.costBasis) * 100 : 0;
    const dailyChangeLocal = holding.quantity * inst.change;

    const marketValueBase = convertDemoCurrency(marketValueLocal, holding.currency, targetCcy);
    const costBasisBase = convertDemoCurrency(holding.costBasis, holding.currency, targetCcy);
    const dailyChangeBase = convertDemoCurrency(dailyChangeLocal, holding.currency, targetCcy);

    if (marketValueBase === null || costBasisBase === null || dailyChangeBase === null) {
      missingFxCount += 1;
    } else {
      totalMarketValue += marketValueBase;
      totalCostBasis += costBasisBase;
      totalDailyChange += dailyChangeBase;
    }

    return {
      ...holding,
      instrument: inst,
      currentPrice: inst.price,
      marketValueLocal,
      unrealizedLocal,
      unrealizedPct,
      marketValueBase,
      costBasisBase,
      dailyChangeBase
    };
  });

  enrichedHoldings.forEach((item) => {
    item.weightPct = totalMarketValue > 0 && item.marketValueBase !== null
      ? (item.marketValueBase / totalMarketValue) * 100
      : 0;
  });

  const realizedBase = demo.realizedGains.reduce((sum, item) => {
    const converted = convertDemoCurrency(item.amount, item.currency, targetCcy);
    return sum + (converted ?? 0);
  }, 0);

  const paidDividendsBase = demo.dividends
    .filter((d) => d.status === 'PAID')
    .reduce((sum, d) => {
      const converted = convertDemoCurrency(d.netAmount, d.currency, targetCcy);
      return sum + (converted ?? 0);
    }, 0);

  const announcedDividendsBase = demo.dividends
    .filter((d) => d.status !== 'PAID')
    .reduce((sum, d) => {
      const converted = convertDemoCurrency(d.netAmount, d.currency, targetCcy);
      return sum + (converted ?? 0);
    }, 0);

  const unrealizedBase = totalMarketValue - totalCostBasis;
  const totalReturnBase = unrealizedBase + realizedBase + paidDividendsBase;
  const totalReturnPct = totalCostBasis > 0 ? (totalReturnBase / totalCostBasis) * 100 : 0;
  const previousValueBase = totalMarketValue - totalDailyChange;
  const dailyChangePct = previousValueBase > 0 ? (totalDailyChange / previousValueBase) * 100 : 0;

  return {
    targetCcy,
    missingFxCount,
    totalMarketValue,
    totalCostBasis,
    unrealizedBase,
    realizedBase,
    paidDividendsBase,
    announcedDividendsBase,
    totalReturnBase,
    totalReturnPct,
    totalDailyChange,
    dailyChangePct,
    enrichedHoldings,
    instrumentMap
  };
}

function buildGroupAllocation(holdings, dimensionKey, totalMarketValue) {
  const buckets = new Map();
  holdings.forEach((h) => {
    const label = h.instrument[dimensionKey] || 'Unclassified';
    const current = buckets.get(label) || 0;
    buckets.set(label, current + (h.marketValueBase || 0));
  });

  return Array.from(buckets.entries())
    .map(([label, value]) => ({
      label,
      value,
      pct: totalMarketValue > 0 ? (value / totalMarketValue) * 100 : 0
    }))
    .sort((a, b) => b.value - a.value);
}

/* ==========================================================================
   Reusable UI Fragments
   ========================================================================== */

function renderEmptyPanel({ code, title, description, roadmapTag, actionHtml = '' }) {
  return `
    <div class="panel">
      <div class="panel-body">
        <div class="empty-state">
          <div class="empty-state-icon">${escapeHtml(code)}</div>
          <h3 class="empty-state-title">${escapeHtml(title)}</h3>
          <p class="empty-state-desc">${escapeHtml(description)}</p>
          <div class="empty-state-meta">
            <span class="badge badge-neutral">${escapeHtml(roadmapTag)}</span>
            <span class="badge badge-info">ZERO FABRICATED DATA</span>
          </div>
          <div class="view-actions">
            ${actionHtml}
            <button class="btn btn-primary btn-sm" type="button" data-action="enable-demo">
              PREVIEW WITH DEMO DATA
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderAllocationBars(items, currency) {
  return `
    <div class="allocation-bar-list">
      ${items
        .map(
          (item) => `
          <div class="allocation-bar-item">
            <div class="allocation-bar-head">
              <span>${escapeHtml(item.label)}</span>
              <span class="mono">
                ${escapeHtml(formatMoney(item.value, currency))}
                <span class="text-muted">(${item.pct.toFixed(1)}%)</span>
              </span>
            </div>
            <div class="allocation-bar-track">
              <div class="allocation-bar-fill" style="width: ${Math.min(100, item.pct).toFixed(2)}%"></div>
            </div>
          </div>
        `
        )
        .join('')}
    </div>
  `;
}

/* ==========================================================================
   View Renderers (Modules 01 - 09)
   ========================================================================== */

function renderDashboardView() {
  const ccy = state.settings.reportingCurrency;

  if (!state.demoMode) {
    const pf = state.livePortfolio;
    const totals = pf?.totals;
    const holdings = pf?.holdings || [];
    const previewInstruments = state.instruments.slice(0, 6);
    const hasPortfolioActivity =
      holdings.length > 0 || (pf?.realizedEvents?.length || 0) > 0 || (totals?.totalDividendsPaid || 0) > 0;
    const liveSeries = buildSnapshotChartSeries(state.snapshots, ccy, state.fxState);

    return `
      <div class="view-header">
        <h1 class="view-title">Portfolio &amp; Market Overview</h1>
        <div class="view-actions">
          <span class="badge ${state.dbReady ? 'badge-positive' : 'badge-negative'}">
            ${state.dbReady ? 'INDEXEDDB CONNECTED' : 'INDEXEDDB ERROR'}
          </span>
          <button class="btn btn-outline btn-sm" type="button" id="open-fx-modal-btn">FX RATES</button>
          <button class="btn btn-outline btn-sm" type="button" data-nav="transactions">+ RECORD TRADE</button>
          <button class="btn btn-primary btn-sm" type="button" data-action="enable-demo">DEMO MODE</button>
        </div>
      </div>

      ${
        hasPortfolioActivity && !totals.isValuationComplete
          ? `<div class="notice-box notice-amber">
               <span>
                 <strong>Incomplete Live Valuation (${escapeHtml(ccy)}):</strong>
                 ${totals.missingPriceSymbols.length ? `Missing quote(s) for <code>${escapeHtml(totals.missingPriceSymbols.join(', '))}</code>. ` : ''}
                 ${totals.missingFxCurrencies.length ? `Missing FX rate(s) for <code>${escapeHtml(totals.missingFxCurrencies.join(', '))}</code>. ` : ''}
               </span>
               <div class="view-actions">
                 ${totals.missingFxCurrencies.length ? `<button class="btn btn-xs btn-primary" type="button" id="banner-set-fx-btn">SYNC / SET FX RATES</button>` : ''}
                 ${totals.missingPriceSymbols.length ? `<button class="btn btn-xs btn-outline" type="button" data-nav="watchlist">UPDATE PRICES</button>` : ''}
               </div>
             </div>`
          : ''
      }

      <section class="kpi-grid" aria-label="Portfolio Summary Metrics">
        <div class="kpi-card">
          <div class="kpi-label"><span>PORTFOLIO MARKET VALUE</span><span class="badge badge-neutral">${escapeHtml(ccy)}</span></div>
          <div class="kpi-value">${hasPortfolioActivity ? escapeHtml(formatMoney(totals.totalMarketValue, ccy)) : '—'}</div>
          <div class="kpi-sub">Invested Cost Basis: ${hasPortfolioActivity ? escapeHtml(formatMoney(totals.totalCostBasis, ccy)) : '—'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>DAILY MARKET CHANGE</span><span>1D SNAPSHOT</span></div>
          <div class="kpi-value ${totals?.totalDailyChange !== null && totals?.totalDailyChange !== undefined ? signClass(totals.totalDailyChange) : ''}">
            ${totals?.totalDailyChange !== null && totals?.totalDailyChange !== undefined ? escapeHtml(formatMoney(totals.totalDailyChange, ccy, { showSign: true })) : '—'}
          </div>
          <div class="kpi-sub ${totals?.dailyChangePct !== null && totals?.dailyChangePct !== undefined ? signClass(totals.dailyChangePct) : ''}">
            ${totals?.dailyChangePct !== null && totals?.dailyChangePct !== undefined ? escapeHtml(formatPercent(totals.dailyChangePct)) : 'Requires current & prior close'}
          </div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>UNREALIZED / REALIZED P/L</span><span>EXCL. DIVIDENDS</span></div>
          <div class="kpi-value ${hasPortfolioActivity ? signClass(totals.totalUnrealized) : ''}">
            ${hasPortfolioActivity ? escapeHtml(formatMoney(totals.totalUnrealized, ccy, { showSign: true })) : '—'}
          </div>
          <div class="kpi-sub">Realized: ${hasPortfolioActivity ? `<span class="${signClass(totals.totalRealized)}">${escapeHtml(formatMoney(totals.totalRealized, ccy, { showSign: true }))}</span>` : '—'}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label"><span>DIVIDENDS / TOTAL RETURN</span><span>${holdings.length} HLD / ${state.instruments.length} TRK</span></div>
          <div class="kpi-value ${hasPortfolioActivity ? signClass(totals.totalReturn) : ''}">
            ${hasPortfolioActivity ? escapeHtml(formatMoney(totals.totalReturn, ccy, { showSign: true })) : '—'}
          </div>
          <div class="kpi-sub">Paid Divs: <span class="text-positive">${escapeHtml(formatMoney(totals?.totalDividendsPaid || 0, ccy))}</span></div>
        </div>
      </section>

      <div class="dashboard-grid">
        <div style="display:flex; flex-direction:column; gap:16px;">
          ${
            liveSeries.length >= 2
              ? `
            <div class="panel">
              <div class="panel-header">
                <div class="panel-title-group">
                  <span class="panel-title">PORTFOLIO VALUATION HISTORY (${escapeHtml(ccy)})</span>
                  <span class="panel-subtitle">Actual recorded IndexedDB snapshots</span>
                </div>
                <button class="btn btn-xs btn-outline" type="button" data-nav="analytics">ANALYTICS &rarr;</button>
              </div>
              <div class="panel-body">
                <div id="dashboard-portfolio-chart" class="tv-chart-canvas"></div>
              </div>
            </div>
          `
              : ''
          }

          ${
            holdings.length > 0
              ? `
            <div class="panel">
              <div class="panel-header">
                <div class="panel-title-group">
                  <span class="panel-title">LIVE HOLDINGS SNAPSHOT (${escapeHtml(ccy)})</span>
                  <span class="panel-subtitle">Computed from local IndexedDB transactions</span>
                </div>
                <button class="btn btn-xs btn-outline" type="button" data-nav="portfolio">FULL PORTFOLIO &rarr;</button>
              </div>
              <div class="panel-body-flush table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Instrument</th>
                      <th class="num">Qty</th>
                      <th class="num">Price</th>
                      <th class="num">Value (${escapeHtml(ccy)})</th>
                      <th class="num">Unrealized P/L</th>
                      <th class="num">Weight</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${holdings
                      .slice(0, 8)
                      .map(
                        (h) => `
                      <tr>
                        <td>
                          <div class="ticker-cell">
                            <span class="ticker-symbol">${escapeHtml(h.instrument.symbol)}</span>
                            <span class="ticker-exchange">${escapeHtml(h.instrument.exchange)} &bull; ${escapeHtml(h.currency)}</span>
                          </div>
                        </td>
                        <td class="num">${escapeHtml(formatNumber(h.quantity, 4))}</td>
                        <td class="num">${h.priceMissing ? '<span class="badge badge-amber">NO QUOTE</span>' : escapeHtml(formatMoney(h.currentPrice, h.currency))}</td>
                        <td class="num">${h.fxMissing ? `<span class="badge badge-negative">NEED FX</span>` : (h.marketValueBase !== null ? escapeHtml(formatMoney(h.marketValueBase, ccy)) : '—')}</td>
                        <td class="num ${signClass(h.unrealizedLocal)}">
                          ${h.unrealizedLocal !== null ? escapeHtml(formatMoney(h.unrealizedLocal, h.currency, { showSign: true })) : '—'}
                        </td>
                        <td class="num">${h.weightPct !== null ? `${h.weightPct.toFixed(1)}%` : '—'}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `
              : renderEmptyPanel({
                  code: '01',
                  title: state.instruments.length ? 'Watchlist Active — Record Your First Trade' : 'Local Terminal Ready for Your Portfolio',
                  description: state.instruments.length
                    ? `You are tracking ${state.instruments.length} global instrument(s). Record a BUY transaction in Module 04 to compute live holdings, weighted-average cost basis, and profit/loss.`
                    : 'Add global stocks and ETFs in Watchlist (Module 02), then record Buy/Sell transactions in Module 04—or toggle Demo Mode to preview sample figures.',
                  roadmapTag: 'TERMINAL READY',
                  actionHtml: `<button class="btn btn-outline btn-sm" type="button" data-nav="${state.instruments.length ? 'transactions' : 'watchlist'}">${state.instruments.length ? 'RECORD TRANSACTION' : 'ADD INSTRUMENTS'}</button>`
                })
          }
        </div>

        <div style="display:flex; flex-direction:column; gap:16px;">
          ${
            previewInstruments.length > 0
              ? `
            <div class="panel">
              <div class="panel-header">
                <div class="panel-title-group">
                  <span class="panel-title">LIVE WATCHLIST PREVIEW</span>
                  <span class="panel-subtitle">From your local IndexedDB</span>
                </div>
                <button class="btn btn-xs btn-outline" type="button" data-nav="watchlist">ALL (${state.instruments.length})</button>
              </div>
              <div class="panel-body-flush table-scroll">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th class="num">Last Price</th>
                      <th class="num">1D %</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${previewInstruments
                      .map(
                        (inst) => `
                      <tr>
                        <td>
                          <div class="ticker-cell">
                            <span class="ticker-symbol">${inst.favorite ? '&#9733; ' : ''}${escapeHtml(inst.symbol)}</span>
                            <span class="ticker-exchange">${escapeHtml(inst.exchange)} &bull; ${escapeHtml(inst.currency)}</span>
                          </div>
                        </td>
                        <td class="num">${inst.price !== null && inst.price !== undefined ? escapeHtml(formatMoney(inst.price, inst.currency)) : '<span class="text-dim">No Quote</span>'}</td>
                        <td class="num ${signClass(inst.changePercent)}">${escapeHtml(formatPercent(inst.changePercent))}</td>
                      </tr>
                    `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>
            </div>
          `
              : ''
          }

          <div class="panel">
            <div class="panel-header">
              <div class="panel-title-group">
                <span class="panel-title">TERMINAL SYSTEM STATUS</span>
                <span class="panel-subtitle">All 10 architectural modules online</span>
              </div>
            </div>
            <div class="panel-body">
              <div class="kv-list">
                <div class="kv-row"><span class="kv-key">01–04. UI, DB, Watchlist &amp; Portfolio</span><span class="badge badge-positive">ACTIVE</span></div>
                <div class="kv-row"><span class="kv-key">05. Lightweight Charts &amp; Allocation</span><span class="badge badge-positive">ACTIVE</span></div>
                <div class="kv-row"><span class="kv-key">06. Dividends Ledger &amp; Calendar</span><span class="badge badge-positive">ACTIVE</span></div>
                <div class="kv-row"><span class="kv-key">07–08. Market APIs &amp; GitHub Sync</span><span class="badge badge-positive">ACTIVE</span></div>
                <div class="kv-row">
                  <span class="kv-key">Financial &amp; Integrity QA Tests</span>
                  <a href="tests/calculations.test.html" target="_blank" rel="noopener">OPEN TEST SUITE &rarr;</a>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const m = computeDemoMetrics();
  const currencyAlloc = buildGroupAllocation(m.enrichedHoldings, 'currency', m.totalMarketValue);
  const countryAlloc = buildGroupAllocation(m.enrichedHoldings, 'country', m.totalMarketValue);

  return `
    <div class="view-header">
      <h1 class="view-title">Portfolio &amp; Market Overview</h1>
      <div class="view-actions">
        <span class="badge badge-amber">DEMO SNAPSHOT: ${escapeHtml(formatTimestampUTC(state.demoData.snapshotTimestamp))}</span>
        <button class="btn btn-outline btn-sm" type="button" data-nav="portfolio">VIEW FULL HOLDINGS</button>
      </div>
    </div>

    <section class="kpi-grid" aria-label="Portfolio Summary Metrics">
      <div class="kpi-card">
        <div class="kpi-label"><span>PORTFOLIO MARKET VALUE</span><span class="badge badge-amber">${escapeHtml(m.targetCcy)}</span></div>
        <div class="kpi-value">${escapeHtml(formatMoney(m.totalMarketValue, m.targetCcy))}</div>
        <div class="kpi-sub">Invested Cost Basis: ${escapeHtml(formatMoney(m.totalCostBasis, m.targetCcy))}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>DAILY MARKET CHANGE</span><span>1D SNAPSHOT</span></div>
        <div class="kpi-value ${signClass(m.totalDailyChange)}">${escapeHtml(formatMoney(m.totalDailyChange, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub ${signClass(m.dailyChangePct)}">${escapeHtml(formatPercent(m.dailyChangePct))} vs prior close</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>UNREALIZED / REALIZED P/L</span><span>EXCL. DIVIDENDS</span></div>
        <div class="kpi-value ${signClass(m.unrealizedBase)}">${escapeHtml(formatMoney(m.unrealizedBase, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub">Realized P/L: <span class="${signClass(m.realizedBase)}">${escapeHtml(formatMoney(m.realizedBase, m.targetCcy, { showSign: true }))}</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>TOTAL RETURN (INCL. DIVS)</span><span>${m.enrichedHoldings.length} HOLDINGS / ${state.demoData.instruments.length} TRACKED</span></div>
        <div class="kpi-value ${signClass(m.totalReturnBase)}">${escapeHtml(formatMoney(m.totalReturnBase, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub">Net Dividends Paid: <span class="text-positive">${escapeHtml(formatMoney(m.paidDividendsBase, m.targetCcy))}</span> (${escapeHtml(formatPercent(m.totalReturnPct))})</div>
      </div>
    </section>

    <div class="dashboard-grid">
      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">DEMO PORTFOLIO VALUATION (${escapeHtml(m.targetCcy)})</span>
              <span class="panel-subtitle">Interactive TradingView Lightweight Charts&trade; (Sample Series)</span>
            </div>
            <span class="badge badge-amber">SAMPLE SERIES</span>
          </div>
          <div class="panel-body">
            <div id="dashboard-portfolio-chart" class="tv-chart-canvas"></div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">HOLDINGS SNAPSHOT (${escapeHtml(m.targetCcy)} CONVERTED)</span>
              <span class="panel-subtitle">Native trading currencies preserved alongside converted portfolio totals</span>
            </div>
            <button class="btn btn-xs btn-outline" type="button" data-nav="portfolio">OPEN PORTFOLIO &rarr;</button>
          </div>
          <div class="panel-body-flush table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Instrument</th>
                  <th class="num">Qty</th>
                  <th class="num">Last Price</th>
                  <th class="num">Market Value (${escapeHtml(m.targetCcy)})</th>
                  <th class="num">Unrealized P/L</th>
                  <th class="num">Weight</th>
                </tr>
              </thead>
              <tbody>
                ${m.enrichedHoldings
                  .map(
                    (h) => `
                  <tr>
                    <td>
                      <div class="ticker-cell">
                        <span class="ticker-symbol">${escapeHtml(h.instrument.symbol)}</span>
                        <span class="ticker-exchange">${escapeHtml(h.instrument.exchange)} &bull; ${escapeHtml(h.currency)}</span>
                      </div>
                    </td>
                    <td class="num">${escapeHtml(formatNumber(h.quantity, 0))}</td>
                    <td class="num">${escapeHtml(formatMoney(h.instrument.price, h.currency))}</td>
                    <td class="num">${escapeHtml(formatMoney(h.marketValueBase, m.targetCcy))}</td>
                    <td class="num ${signClass(h.unrealizedLocal)}">
                      ${escapeHtml(formatMoney(h.unrealizedLocal, h.currency, { showSign: true }))}
                      <div class="ticker-exchange ${signClass(h.unrealizedPct)}">${escapeHtml(formatPercent(h.unrealizedPct))}</div>
                    </td>
                    <td class="num">${h.weightPct.toFixed(1)}%</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">WATCHLIST PREVIEW</span>
              <span class="panel-subtitle">Selected global instruments (Sample)</span>
            </div>
            <button class="btn btn-xs btn-outline" type="button" data-nav="watchlist">ALL (${state.demoData.instruments.length})</button>
          </div>
          <div class="panel-body-flush table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th class="num">Price</th>
                  <th class="num">1D Chg</th>
                </tr>
              </thead>
              <tbody>
                ${state.demoData.instruments
                  .map(
                    (inst) => `
                  <tr>
                    <td>
                      <div class="ticker-cell">
                        <span class="ticker-symbol">${escapeHtml(inst.symbol)}</span>
                        <span class="ticker-exchange">${escapeHtml(inst.exchange)}</span>
                      </div>
                    </td>
                    <td class="num">${escapeHtml(formatMoney(inst.price, inst.currency))}</td>
                    <td class="num ${signClass(inst.changePercent)}">${escapeHtml(formatPercent(inst.changePercent))}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">CURRENCY &amp; COUNTRY EXPOSURE</span>
              <span class="panel-subtitle">By direct holding currency &amp; domicile</span>
            </div>
            <button class="btn btn-xs btn-outline" type="button" data-nav="allocation">DONUT &rarr;</button>
          </div>
          <div class="panel-body" style="display:flex; flex-direction:column; gap:18px;">
            <div>
              <div class="sidebar-section-label" style="padding:0 0 8px 0;">CURRENCY ALLOCATION</div>
              ${renderAllocationBars(currencyAlloc, m.targetCcy)}
            </div>
            <div>
              <div class="sidebar-section-label" style="padding:0 0 8px 0;">COUNTRY ALLOCATION</div>
              ${renderAllocationBars(countryAlloc, m.targetCcy)}
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderDemoWatchlistView() {
  const query = state.demoWatchlistSearch.trim().toLowerCase();
  const typeFilter = state.demoWatchlistAssetFilter;
  const rows = state.demoData.instruments.filter((inst) => {
    const matchesType = typeFilter === 'ALL' || inst.assetType === typeFilter;
    const matchesQuery =
      !query ||
      inst.symbol.toLowerCase().includes(query) ||
      inst.name.toLowerCase().includes(query) ||
      inst.exchange.toLowerCase().includes(query) ||
      inst.country.toLowerCase().includes(query);
    return matchesType && matchesQuery;
  });

  return `
    <div class="view-header">
      <h1 class="view-title">Global Watchlist (Demo Mode)</h1>
      <div class="filter-toolbar">
        <input
          id="demo-watchlist-search-input"
          class="terminal-input"
          type="search"
          placeholder="Filter ticker, name, exchange..."
          value="${escapeHtml(state.demoWatchlistSearch)}"
        />
        <select id="demo-watchlist-type-filter" class="terminal-select">
          <option value="ALL" ${typeFilter === 'ALL' ? 'selected' : ''}>ALL TYPES</option>
          <option value="Stock" ${typeFilter === 'Stock' ? 'selected' : ''}>STOCKS</option>
          <option value="ETF" ${typeFilter === 'ETF' ? 'selected' : ''}>ETFS</option>
        </select>
      </div>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">TRACKED GLOBAL INSTRUMENTS (${rows.length})</span>
          <span class="panel-subtitle">Demo watchlist spanning US, Germany, Netherlands, and Japan</span>
        </div>
        <span class="badge badge-amber">SAMPLE DATA</span>
      </div>
      <div class="panel-body-flush table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Symbol</th>
              <th>Name</th>
              <th>Exchange (MIC)</th>
              <th>Country</th>
              <th>Type</th>
              <th class="num">Last Price</th>
              <th class="num">1D Change</th>
              <th class="num">1D %</th>
              <th>Updated</th>
              <th>Provider</th>
            </tr>
          </thead>
          <tbody>
            ${
              rows.length
                ? rows
                    .map(
                      (inst) => `
                  <tr>
                    <td>
                      <span class="ticker-symbol">${escapeHtml(inst.symbol)}</span>
                      <div class="ticker-exchange">${escapeHtml(inst.watchlistGroup)}</div>
                    </td>
                    <td>${escapeHtml(inst.name)}</td>
                    <td class="mono">${escapeHtml(inst.exchange)} (${escapeHtml(inst.mic)})</td>
                    <td>${escapeHtml(inst.country)}</td>
                    <td><span class="badge badge-neutral">${escapeHtml(inst.assetType)}</span></td>
                    <td class="num">${escapeHtml(formatMoney(inst.price, inst.currency))}</td>
                    <td class="num ${signClass(inst.change)}">${escapeHtml(formatMoney(inst.change, inst.currency, { showSign: true }))}</td>
                    <td class="num ${signClass(inst.changePercent)}">${escapeHtml(formatPercent(inst.changePercent))}</td>
                    <td class="mono text-muted">${escapeHtml(formatTimestampUTC(inst.lastUpdated))}</td>
                    <td><span class="badge badge-amber">${escapeHtml(inst.provider)}</span></td>
                  </tr>
                `
                    )
                    .join('')
                : `<tr><td colspan="10" class="text-muted" style="text-align:center;padding:24px;">No instruments match "${escapeHtml(state.demoWatchlistSearch)}".</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDemoPortfolioView() {
  const m = computeDemoMetrics();
  return `
    <div class="view-header">
      <h1 class="view-title">Portfolio Holdings (Demo Mode)</h1>
      <span class="badge badge-amber">REPORTING CURRENCY: ${escapeHtml(m.targetCcy)}</span>
    </div>

    <div class="notice-box">
      <span>
        <strong>Accounting Method:</strong> Weighted average cost basis in original trading currency. Converted portfolio totals use static Demo FX rates against <code>USD</code>.
      </span>
      <span class="mono">Total Value: ${escapeHtml(formatMoney(m.totalMarketValue, m.targetCcy))}</span>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">OPEN POSITIONS (${m.enrichedHoldings.length})</span>
          <span class="panel-subtitle">Native currency cost &amp; P/L displayed alongside ${escapeHtml(m.targetCcy)} market value</span>
        </div>
      </div>
      <div class="panel-body-flush table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Symbol / Exchange</th>
              <th>Instrument</th>
              <th class="num">Qty</th>
              <th class="num">Avg Cost</th>
              <th class="num">Total Cost</th>
              <th class="num">Current Price</th>
              <th class="num">Local Value</th>
              <th class="num">Value (${escapeHtml(m.targetCcy)})</th>
              <th class="num">Unrealized P/L</th>
              <th class="num">Weight</th>
            </tr>
          </thead>
          <tbody>
            ${m.enrichedHoldings
              .map(
                (h) => `
              <tr>
                <td>
                  <div class="ticker-cell">
                    <span class="ticker-symbol">${escapeHtml(h.instrument.symbol)}</span>
                    <span class="ticker-exchange">${escapeHtml(h.instrument.exchange)}</span>
                  </div>
                </td>
                <td>${escapeHtml(h.instrument.name)}</td>
                <td class="num">${escapeHtml(formatNumber(h.quantity, 0))}</td>
                <td class="num">${escapeHtml(formatMoney(h.avgCost, h.currency))}</td>
                <td class="num">${escapeHtml(formatMoney(h.costBasis, h.currency))}</td>
                <td class="num">${escapeHtml(formatMoney(h.instrument.price, h.currency))}</td>
                <td class="num">${escapeHtml(formatMoney(h.marketValueLocal, h.currency))}</td>
                <td class="num">${escapeHtml(formatMoney(h.marketValueBase, m.targetCcy))}</td>
                <td class="num ${signClass(h.unrealizedLocal)}">
                  ${escapeHtml(formatMoney(h.unrealizedLocal, h.currency, { showSign: true }))}
                  <div class="ticker-exchange ${signClass(h.unrealizedPct)}">${escapeHtml(formatPercent(h.unrealizedPct))}</div>
                </td>
                <td class="num">${h.weightPct.toFixed(1)}%</td>
              </tr>
            `
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDemoTransactionsView() {
  const instMap = new Map(state.demoData.instruments.map((i) => [i.id, i]));
  const txs = [...state.demoData.transactions].sort((a, b) => b.date.localeCompare(a.date));

  return `
    <div class="view-header">
      <h1 class="view-title">Transaction Ledger (Demo Mode)</h1>
      <span class="badge badge-amber">SAMPLE LEDGER (${txs.length} ENTRIES)</span>
    </div>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">INVESTMENT TRANSACTIONS</span>
          <span class="panel-subtitle">Original trading currency, fees, and realized gain notes preserved</span>
        </div>
      </div>
      <div class="panel-body-flush table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Type</th>
              <th>Instrument</th>
              <th class="num">Qty</th>
              <th class="num">Unit Price</th>
              <th class="num">Fees</th>
              <th class="num">Gross / Net</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            ${txs
              .map((tx) => {
                const inst = instMap.get(tx.instrumentId);
                const gross = tx.quantity * tx.unitPrice;
                const badgeClass = tx.type === 'BUY' ? 'badge-info' : 'badge-amber';
                return `
                  <tr>
                    <td class="mono">${escapeHtml(formatDate(tx.date))}</td>
                    <td><span class="badge ${badgeClass}">${escapeHtml(tx.type)}</span></td>
                    <td>
                      <div class="ticker-cell">
                        <span class="ticker-symbol">${escapeHtml(inst?.symbol || tx.instrumentId)}</span>
                        <span class="ticker-exchange">${escapeHtml(inst?.exchange || '')}</span>
                      </div>
                    </td>
                    <td class="num">${escapeHtml(formatNumber(tx.quantity, 0))}</td>
                    <td class="num">${escapeHtml(formatMoney(tx.unitPrice, tx.currency))}</td>
                    <td class="num">${escapeHtml(formatMoney(tx.fee, tx.currency))}</td>
                    <td class="num">${escapeHtml(formatMoney(gross, tx.currency))}</td>
                    <td class="text-muted">${escapeHtml(tx.notes)}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderDemoAnalyticsView() {
  const m = computeDemoMetrics();
  return `
    <div class="view-header">
      <h1 class="view-title">Performance &amp; Return Attribution (Demo Mode)</h1>
      <span class="badge badge-amber">REPORTING CURRENCY: ${escapeHtml(m.targetCcy)}</span>
    </div>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label"><span>UNREALIZED CAPITAL GAIN</span><span>OPEN POSITIONS</span></div>
        <div class="kpi-value ${signClass(m.unrealizedBase)}">${escapeHtml(formatMoney(m.unrealizedBase, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub">Market value minus open cost basis</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>REALIZED CAPITAL GAIN</span><span>CLOSED LOTS</span></div>
        <div class="kpi-value ${signClass(m.realizedBase)}">${escapeHtml(formatMoney(m.realizedBase, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub">Sample closed MSFT position</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>NET DIVIDEND CONTRIBUTION</span><span>PAID CASH</span></div>
        <div class="kpi-value text-positive">${escapeHtml(formatMoney(m.paidDividendsBase, m.targetCcy))}</div>
        <div class="kpi-sub">Excludes ${escapeHtml(formatMoney(m.announcedDividendsBase, m.targetCcy))} announced</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>TOTAL PORTFOLIO RETURN</span><span>ALL COMPONENTS</span></div>
        <div class="kpi-value ${signClass(m.totalReturnBase)}">${escapeHtml(formatMoney(m.totalReturnBase, m.targetCcy, { showSign: true }))}</div>
        <div class="kpi-sub ${signClass(m.totalReturnPct)}">${escapeHtml(formatPercent(m.totalReturnPct))} on current cost basis</div>
      </div>
    </section>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">DEMO PORTFOLIO VALUATION (${escapeHtml(m.targetCcy)})</span>
          <span class="panel-subtitle">TradingView Lightweight Charts&trade; interactive canvas (Sample Series)</span>
        </div>
        <div class="panel-actions">
          <span class="badge badge-amber">SAMPLE SERIES</span>
          ${renderRangeButtons(state.demoRange, 'demo')}
        </div>
      </div>
      <div class="panel-body">
        <div id="analytics-portfolio-chart" class="tv-chart-canvas"></div>
      </div>
    </div>
  `;
}

function renderDemoDividendsView() {
  const m = computeDemoMetrics();
  const instMap = m.instrumentMap;

  return `
    <div class="view-header">
      <h1 class="view-title">Dividends &amp; Income (Demo Mode)</h1>
      <span class="badge badge-amber">REPORTING CURRENCY: ${escapeHtml(m.targetCcy)}</span>
    </div>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label"><span>PAID NET DIVIDENDS</span><span>RECEIVED CASH</span></div>
        <div class="kpi-value text-positive">${escapeHtml(formatMoney(m.paidDividendsBase, m.targetCcy))}</div>
        <div class="kpi-sub">Net of withholding taxes &amp; fees</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>ANNOUNCED / EXPECTED</span><span>NOT YET PAID</span></div>
        <div class="kpi-value text-amber">${escapeHtml(formatMoney(m.announcedDividendsBase, m.targetCcy))}</div>
        <div class="kpi-sub">Excluded from received cash totals</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>PAID RECORDS</span><span>COUNT</span></div>
        <div class="kpi-value">${state.demoData.dividends.filter((d) => d.status === 'PAID').length}</div>
        <div class="kpi-sub">Across USD &amp; EUR payouts</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>UPCOMING SCHEDULED</span><span>COUNT</span></div>
        <div class="kpi-value">${state.demoData.dividends.filter((d) => d.status !== 'PAID').length}</div>
        <div class="kpi-sub">Tracked separately from paid income</div>
      </div>
    </section>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">DIVIDEND LOG</span>
          <span class="panel-subtitle">Clearly distinguishes PAID cash income from ANNOUNCED payouts</span>
        </div>
      </div>
      <div class="panel-body-flush table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Instrument</th>
              <th>Ex-Date</th>
              <th>Pay Date</th>
              <th class="num">Shares</th>
              <th class="num">Per Share</th>
              <th class="num">Gross</th>
              <th class="num">Tax</th>
              <th class="num">Net</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${state.demoData.dividends
              .map((d) => {
                const inst = instMap.get(d.instrumentId);
                const statusBadge = d.status === 'PAID' ? 'badge-positive' : 'badge-amber';
                return `
                  <tr>
                    <td>
                      <div class="ticker-cell">
                        <span class="ticker-symbol">${escapeHtml(inst?.symbol || d.instrumentId)}</span>
                        <span class="ticker-exchange">${escapeHtml(d.currency)}</span>
                      </div>
                    </td>
                    <td class="mono">${escapeHtml(formatDate(d.exDate))}</td>
                    <td class="mono">${escapeHtml(formatDate(d.payDate))}</td>
                    <td class="num">${escapeHtml(formatNumber(d.shares, 0))}</td>
                    <td class="num">${escapeHtml(formatMoney(d.perShare, d.currency))}</td>
                    <td class="num">${escapeHtml(formatMoney(d.grossAmount, d.currency))}</td>
                    <td class="num text-negative">-${escapeHtml(formatMoney(d.withholdingTax, d.currency))}</td>
                    <td class="num text-positive">${escapeHtml(formatMoney(d.netAmount, d.currency))}</td>
                    <td><span class="badge ${statusBadge}">${escapeHtml(d.status)}</span></td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function renderAllocationView() {
  if (state.demoMode) {
    const m = computeDemoMetrics();
    return renderAllocationModuleView({
      holdings: m.enrichedHoldings,
      reportingCurrency: m.targetCcy,
      controls: state.allocationControls,
      settings: state.settings,
      isDemo: true
    });
  }

  return renderAllocationModuleView({
    holdings: state.livePortfolio?.holdings || [],
    reportingCurrency: state.settings.reportingCurrency,
    controls: state.allocationControls,
    settings: state.settings,
    isDemo: false
  });
}

function renderExplorerView() {
  if (!state.demoMode) {
    const liveHtml = renderLiveExplorerView({
      instruments: state.instruments,
      selectedId: state.selectedExplorerInstrumentId,
      cachedHistory: state.explorerCachedHistory,
      chartType: state.explorerChartType,
      range: state.explorerRange,
      showVolume: state.explorerShowVolume,
      settings: state.settings,
      statusMessage: state.explorerStatus
    });
    if (liveHtml) return liveHtml;

    return renderEmptyPanel({
      code: '08',
      title: 'No Saved Instruments to Explore Yet',
      description:
        'Add stocks or ETFs to your Watchlist (Module 02) to inspect their structured exchange identity and OHLC price charts here, or enable Demo Mode.',
      roadmapTag: 'MARKET DATA LAYER READY',
      actionHtml: `<button class="btn btn-outline btn-sm" type="button" data-nav="watchlist">GO TO WATCHLIST</button>`
    });
  }

  const instruments = state.demoData.instruments;
  const selected =
    instruments.find((i) => i.id === state.selectedExplorerInstrumentId) || instruments[0];

  return `
    <div class="view-header">
      <h1 class="view-title">Market Data &amp; Instrument Explorer</h1>
      <div class="control-group">
        <label for="explorer-instrument-select" class="control-label">INSTRUMENT</label>
        <select id="explorer-instrument-select" class="terminal-select">
          ${instruments
            .map(
              (inst) =>
                `<option value="${escapeHtml(inst.id)}" ${inst.id === selected.id ? 'selected' : ''}>${escapeHtml(inst.symbol)} (${escapeHtml(inst.exchange)} &bull; ${escapeHtml(inst.currency)})</option>`
            )
            .join('')}
        </select>
      </div>
    </div>

    <div class="dashboard-grid">
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">${escapeHtml(selected.symbol)} — ${escapeHtml(selected.name)}</span>
            <span class="panel-subtitle">${escapeHtml(selected.exchange)} (${escapeHtml(selected.mic)}) &bull; ${escapeHtml(selected.country)}</span>
          </div>
          <span class="badge badge-amber">DEMO SNAPSHOT</span>
        </div>
        <div class="panel-body">
          <div class="chart-box">
            <div class="empty-state" style="padding: 32px 16px;">
              <div class="empty-state-icon">OHLC</div>
              <div class="empty-state-title">Demo Mode Does Not Fabricate Historical Candles</div>
              <div class="empty-state-desc">
                Exit Demo Mode and add real instruments in Watchlist to fetch genuine historical OHLC &amp; Volume bars for ${escapeHtml(selected.providerSymbol)} via Twelve Data, EODHD, Alpha Vantage, or GitHub Actions static sync.
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="panel-header"><span class="panel-title">STRUCTURED INSTRUMENT IDENTITY</span></div>
        <div class="panel-body">
          <div class="kv-list">
            <div class="kv-row"><span class="kv-key">Internal ID</span><span class="kv-val">${escapeHtml(selected.id)}</span></div>
            <div class="kv-row"><span class="kv-key">Ticker Symbol</span><span class="kv-val text-amber">${escapeHtml(selected.symbol)}</span></div>
            <div class="kv-row"><span class="kv-key">Provider Symbol</span><span class="kv-val">${escapeHtml(selected.providerSymbol)}</span></div>
            <div class="kv-row"><span class="kv-key">Exchange / MIC</span><span class="kv-val">${escapeHtml(selected.exchange)} (${escapeHtml(selected.mic)})</span></div>
            <div class="kv-row"><span class="kv-key">ISIN</span><span class="kv-val">${escapeHtml(selected.isin)}</span></div>
            <div class="kv-row"><span class="kv-key">Asset Type</span><span class="kv-val">${escapeHtml(selected.assetType)}</span></div>
            <div class="kv-row"><span class="kv-key">Trading Currency</span><span class="kv-val">${escapeHtml(selected.currency)}</span></div>
            <div class="kv-row"><span class="kv-key">Sector</span><span class="kv-val">${escapeHtml(selected.sector)}</span></div>
            <div class="kv-row"><span class="kv-key">Industry</span><span class="kv-val">${escapeHtml(selected.industry)}</span></div>
            <div class="kv-row"><span class="kv-key">Sample Price</span><span class="kv-val">${escapeHtml(formatMoney(selected.price, selected.currency))}</span></div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   Post-Render Chart Mounting
   ========================================================================== */

function getDemoPortfolioSeries(targetCcy, range) {
  const raw = state.demoData?.demoPortfolioSeriesUSD || [];
  const converted = raw.map((p) => ({
    time: p.date,
    value: Number((convertDemoCurrency(p.valueUSD, 'USD', targetCcy) ?? 0).toFixed(targetCcy === 'JPY' ? 0 : 2))
  }));
  return filterSeriesByRange(converted, range);
}

function mountChartsAfterRender() {
  const ccy = state.settings.reportingCurrency;

  if (state.currentView === 'dashboard') {
    const dashContainer = document.getElementById('dashboard-portfolio-chart');
    if (dashContainer) {
      const seriesData = state.demoMode
        ? getDemoPortfolioSeries(ccy, 'ALL')
        : buildSnapshotChartSeries(state.snapshots, ccy, state.fxState);

      if (seriesData.length >= 2) {
        mountTimeSeriesChart(dashContainer, {
          data: seriesData,
          seriesType: 'area',
          currency: ccy,
          height: 260
        });
      }
    }
  }

  if (state.currentView === 'analytics') {
    const analyticsContainer = document.getElementById('analytics-portfolio-chart');
    if (analyticsContainer) {
      const seriesData = state.demoMode
        ? getDemoPortfolioSeries(ccy, state.demoRange)
        : filterSeriesByRange(
            buildSnapshotChartSeries(state.snapshots, ccy, state.fxState),
            state.analyticsRange
          );

      if (seriesData.length >= 2) {
        mountTimeSeriesChart(analyticsContainer, {
          data: seriesData,
          seriesType: 'area',
          currency: ccy,
          height: 290
        });
      }
    }
  }

  if (state.currentView === 'explorer' && !state.demoMode) {
    const explorerContainer = document.getElementById('explorer-price-chart');
    const cached = state.explorerCachedHistory;
    if (explorerContainer && cached?.bars?.length > 0) {
      const filteredBars = filterSeriesByRange(cached.bars, state.explorerRange);
      const seriesType = state.explorerChartType;
      const chartData =
        seriesType === 'candlestick'
          ? filteredBars.map((b) => ({
              time: b.time,
              open: b.open,
              high: b.high,
              low: b.low,
              close: b.close
            }))
          : filteredBars.map((b) => ({ time: b.time, value: b.close }));

      const volumeData = state.explorerShowVolume
        ? filteredBars
            .filter((b) => Number.isFinite(b.volume) && b.volume > 0)
            .map((b) => ({
              time: b.time,
              value: b.volume,
              color: b.close >= b.open ? 'rgba(32, 201, 151, 0.35)' : 'rgba(240, 93, 94, 0.35)'
            }))
        : [];

      const selectedId = state.selectedExplorerInstrumentId;
      const minDate = filteredBars[0]?.time;
      const maxDate = filteredBars[filteredBars.length - 1]?.time;
      const divMarkers = state.dividends
        .filter((d) => d.instrumentId === selectedId && d.exDate && d.exDate >= minDate && d.exDate <= maxDate)
        .map((d) => ({
          time: d.exDate,
          position: 'aboveBar',
          color: '#F0B429',
          shape: 'circle',
          text: `DIV ${d.perShare}`
        }));

      mountTimeSeriesChart(explorerContainer, {
        data: chartData,
        seriesType,
        volumeData,
        markers: divMarkers,
        currency: cached.currency || 'USD',
        height: 340
      });
    }
  }
}

/* ==========================================================================
   Modal Management (Instrument, Transaction, Dividend, Manual FX)
   ========================================================================== */

function renderModal() {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;

  if (state.fxModalOpen) {
    modalRoot.innerHTML = renderFxModal(state.fxState, state.fxModalMessage);
    return;
  }
  if (state.dividendModal.open) {
    modalRoot.innerHTML = renderDividendModal(
      state.dividendModal,
      state.instruments,
      state.livePortfolio?.holdings || []
    );
    return;
  }
  if (state.txModal.open) {
    modalRoot.innerHTML = renderTransactionModal(state.txModal, state.instruments);
    return;
  }
  if (state.instrumentModal.open) {
    modalRoot.innerHTML = renderInstrumentModal(state.instrumentModal, state.watchlistGroups);
    return;
  }
  modalRoot.innerHTML = '';
}

function closeModal() {
  state.instrumentModal = {
    open: false,
    mode: 'add',
    catalogQuery: '',
    draft: {},
    instrument: null,
    errors: []
  };
  state.txModal = {
    open: false,
    mode: 'add',
    draft: {},
    errors: []
  };
  state.dividendModal = {
    open: false,
    mode: 'add',
    draft: {},
    errors: []
  };
  state.fxModalOpen = false;
  state.fxModalMessage = null;
  renderModal();
}

function openAddInstrumentModal() {
  closeModal();
  state.instrumentModal = {
    open: true,
    mode: 'add',
    catalogQuery: '',
    draft: {
      currency: 'USD',
      assetType: 'Stock',
      provider: state.settings.marketProvider || 'twelvedata',
      watchlistGroup: state.settings.defaultWatchlist || 'Core Global',
      favorite: false
    },
    instrument: null,
    errors: []
  };
  renderModal();
}

async function openEditInstrumentModal(id) {
  const inst = await getInstrumentById(id);
  if (!inst) return;
  closeModal();
  state.instrumentModal = {
    open: true,
    mode: 'edit',
    catalogQuery: '',
    draft: { ...inst },
    instrument: inst,
    errors: []
  };
  renderModal();
}

async function openManualQuoteModal(id) {
  const inst = await getInstrumentById(id);
  if (!inst) return;
  closeModal();
  state.instrumentModal = {
    open: true,
    mode: 'quote',
    catalogQuery: '',
    draft: {},
    instrument: inst,
    errors: []
  };
  renderModal();
}

function openAddTransactionModal(defaultInstrumentId = '') {
  closeModal();
  state.txModal = {
    open: true,
    mode: 'add',
    draft: {
      type: 'BUY',
      date: new Date().toISOString().slice(0, 10),
      instrumentId: defaultInstrumentId || state.instruments[0]?.id || '',
      fee: 0,
      tax: 0,
      currency: state.settings.reportingCurrency
    },
    errors: []
  };
  renderModal();
}

async function openEditTransactionModal(id) {
  const tx = await getTransactionById(id);
  if (!tx) return;
  closeModal();
  state.txModal = {
    open: true,
    mode: 'edit',
    draft: { ...tx },
    errors: []
  };
  renderModal();
}

function openAddDividendModal() {
  closeModal();
  const firstInst = state.instruments[0];
  state.dividendModal = {
    open: true,
    mode: 'add',
    draft: {
      instrumentId: firstInst?.id || '',
      status: 'PAID',
      currency: firstInst?.currency || state.settings.reportingCurrency,
      withholdingTax: 0,
      fee: 0,
      payDate: new Date().toISOString().slice(0, 10),
      source: 'MANUAL'
    },
    errors: []
  };
  renderModal();
}

async function openEditDividendModal(id) {
  const div = await getDividendById(id);
  if (!div) return;
  closeModal();
  state.dividendModal = {
    open: true,
    mode: 'edit',
    draft: { ...div },
    errors: []
  };
  renderModal();
}

function openFxModal() {
  closeModal();
  state.fxModalOpen = true;
  state.fxModalMessage = null;
  renderModal();
}

/* ==========================================================================
   Main Render Cycle & Chrome Synchronization
   ========================================================================== */

async function loadExplorerCachedHistory() {
  if (!state.dbReady || state.demoMode || !state.selectedExplorerInstrumentId) {
    state.explorerCachedHistory = null;
    return;
  }
  state.explorerCachedHistory = await getCachedHistory(state.selectedExplorerInstrumentId);
}

function renderCurrentView() {
  const mainEl = document.getElementById('main-content');
  if (!mainEl) return;

  destroyAllCharts();

  if (state.demoMode && state.demoError && state.currentView !== 'settings') {
    mainEl.innerHTML = `
      <div class="notice-box notice-amber">
        <span><strong>Demo Data Error:</strong> ${escapeHtml(state.demoError)}</span>
        <button class="btn btn-xs btn-outline" type="button" data-action="disable-demo">EXIT DEMO MODE</button>
      </div>
    `;
    return;
  }

  let html = '';
  switch (state.currentView) {
    case 'dashboard':
      html = renderDashboardView();
      break;
    case 'watchlist':
      html = state.demoMode
        ? renderDemoWatchlistView()
        : renderLiveWatchlistView({
            instruments: state.instruments,
            watchlistGroups: state.watchlistGroups,
            filters: state.watchlistFilters,
            settings: state.settings,
            dbReady: state.dbReady,
            statusMessage: state.watchlistStatus
          });
      break;
    case 'portfolio':
      html = state.demoMode
        ? renderDemoPortfolioView()
        : renderLivePortfolioView({
            portfolioState: state.livePortfolio,
            fxState: state.fxState,
            settings: state.settings,
            dbReady: state.dbReady
          });
      break;
    case 'transactions':
      html = state.demoMode
        ? renderDemoTransactionsView()
        : renderLiveTransactionsView({
            transactions: state.transactions,
            instruments: state.instruments,
            filters: state.txFilters,
            settings: state.settings,
            dbReady: state.dbReady,
            statusMessage: state.txStatus
          });
      break;
    case 'analytics':
      html = state.demoMode
        ? renderDemoAnalyticsView()
        : renderLiveAnalyticsView({
            snapshots: state.snapshots,
            portfolioState: state.livePortfolio,
            fxState: state.fxState,
            selectedRange: state.analyticsRange,
            settings: state.settings,
            dbReady: state.dbReady,
            statusMessage: state.analyticsStatus
          });
      break;
    case 'dividends':
      html = state.demoMode
        ? renderDemoDividendsView()
        : renderLiveDividendsView({
            dividends: state.dividends,
            instruments: state.instruments,
            fxState: state.fxState,
            filters: state.dividendFilters,
            activeTab: state.dividendTab,
            settings: state.settings,
            dbReady: state.dbReady,
            statusMessage: state.dividendStatus
          });
      break;
    case 'allocation':
      html = renderAllocationView();
      break;
    case 'explorer':
      html = renderExplorerView();
      break;
    case 'settings':
      html = renderSettingsView({
        settings: state.settings,
        storeCounts: state.storeCounts,
        dbReady: state.dbReady,
        dbError: state.dbError,
        statusMessage: state.settingsStatus,
        importAnalysis: state.importAnalysis,
        importMode: state.importMode,
        keyStatuses: state.keyStatuses,
        providerMeta: state.providerMeta,
        fxState: state.fxState
      });
      break;
    default:
      html = renderDashboardView();
      break;
  }

  mainEl.innerHTML = html;
  mountChartsAfterRender();
}

function syncChromeIndicators() {
  const demoBtn = document.getElementById('demo-mode-toggle');
  const demoLabel = document.getElementById('demo-mode-label');
  const demoBanner = document.getElementById('demo-banner');
  const dbStatus = document.getElementById('sidebar-db-status');
  const footerTs = document.getElementById('footer-data-timestamp');
  const currencySelect = document.getElementById('reporting-currency-select');

  if (currencySelect) {
    currencySelect.value = state.settings.reportingCurrency;
  }
  if (demoBtn) {
    demoBtn.classList.toggle('is-active', state.demoMode);
    demoBtn.setAttribute('aria-pressed', state.demoMode ? 'true' : 'false');
  }
  if (demoLabel) {
    demoLabel.textContent = state.demoMode ? 'DEMO MODE: ON' : 'DEMO MODE: OFF';
  }
  if (demoBanner) {
    demoBanner.hidden = !state.demoMode;
  }
  if (dbStatus) {
    dbStatus.classList.remove('text-positive', 'text-negative', 'text-amber');
    if (state.demoMode) {
      dbStatus.textContent = 'DEMO SNAPSHOT';
      dbStatus.classList.add('text-amber');
    } else if (state.dbReady) {
      dbStatus.textContent = `INDEXEDDB (${state.instruments.length} AST / ${state.transactions.length} TX)`;
      dbStatus.classList.add('text-positive');
    } else {
      dbStatus.textContent = 'DB UNAVAILABLE';
      dbStatus.classList.add('text-negative');
    }
  }
  if (footerTs) {
    footerTs.textContent = state.demoMode && state.demoData
      ? `DEMO SNAPSHOT: ${formatTimestampUTC(state.demoData.snapshotTimestamp)}`
      : `FX: ${state.fxState?.updatedAt ? formatTimestampUTC(state.fxState.updatedAt) : 'NOT SET'} • HOLDINGS: ${state.livePortfolio?.holdings?.length ?? 0}`;
  }
}

function recomputeLivePortfolio() {
  state.livePortfolio = computePortfolioState({
    instruments: state.instruments,
    transactions: state.transactions,
    dividends: state.dividends,
    fxState: state.fxState,
    reportingCurrency: state.settings.reportingCurrency
  });
}

async function refreshDatabaseSnapshot({ autoSnapshot = false } = {}) {
  if (!state.dbReady) {
    recomputeLivePortfolio();
    return;
  }
  state.settings = await loadSettings();
  state.analyticsRange = state.settings.defaultChartPeriod || '1Y';
  state.watchlistGroups = await ensureDefaultWatchlistGroup(state.settings.defaultWatchlist);
  state.instruments = await getAllInstruments();
  state.transactions = await getAllTransactions();
  state.dividends = await getAllDividends();
  state.fxState = await loadFxState();
  state.keyStatuses = await getConfiguredKeyStatuses();
  state.providerMeta = await getProviderMeta();
  recomputeLivePortfolio();

  if (autoSnapshot && state.livePortfolio?.totals?.holdingCount > 0 && state.livePortfolio.totals.isValuationComplete) {
    await savePortfolioSnapshot({ portfolioState: state.livePortfolio });
  }

  state.snapshots = await getAllPortfolioSnapshots();
  state.storeCounts = await getStoreCounts();

  if (!state.demoMode && state.instruments.length > 0 && !state.selectedExplorerInstrumentId) {
    state.selectedExplorerInstrumentId = state.instruments[0].id;
  }
  await loadExplorerCachedHistory();
  syncChromeIndicators();
}

async function setDemoMode(enabled) {
  state.demoMode = enabled;
  if (enabled) {
    await loadDemoData();
  } else {
    state.selectedExplorerInstrumentId = state.instruments[0]?.id || null;
    await loadExplorerCachedHistory();
  }
  syncChromeIndicators();
  renderCurrentView();
}

/* ==========================================================================
   Market-Data & FX Sync Orchestrators
   ========================================================================== */

async function handleSyncFreeFx({ fromModal = false } = {}) {
  try {
    const fxRecord = await fetchFreeLiveFxRates();
    await refreshDatabaseSnapshot({ autoSnapshot: true });
    const msg = `Synced FX rates (${Object.keys(fxRecord.ratesPerUSD).length} currencies) via ${fxRecord.provider}.`;
    if (fromModal) {
      state.fxModalMessage = msg;
      renderModal();
    } else {
      state.settingsStatus = { type: 'info', text: msg };
    }
    renderCurrentView();
  } catch (error) {
    if (fromModal) {
      state.fxModalMessage = error.message;
      renderModal();
    } else {
      state.settingsStatus = { type: 'error', text: error.message };
      renderCurrentView();
    }
  }
}

async function handleSyncWatchlistQuotes({ scopeToVisible = false } = {}) {
  const targets = scopeToVisible
    ? filterAndSortInstruments(state.instruments, state.watchlistFilters)
    : state.instruments;

  state.watchlistStatus = {
    type: 'info',
    text: `Syncing up to 8 uncached quotes from ${targets.length} instrument(s) (respecting 8/min free API cap)...`
  };
  state.settingsStatus = { type: 'info', text: 'Syncing up to 8 uncached quotes...' };
  renderCurrentView();

  const report = await refreshWatchlistQuotes(targets, { force: false, maxRequestsPerBatch: 8 });
  await refreshDatabaseSnapshot({ autoSnapshot: true });

  const parts = [
    `${report.updated} updated`,
    `${report.cached} fresh cached`,
    `${report.skippedManual} manual/unsupported`
  ];
  if (report.planUnsupported.length > 0) {
    parts.push(`flagged API-unsupported (${report.planUnsupported.join(', ')})`);
  }
  if (report.deferred > 0) {
    parts.push(`${report.deferred} queued (wait 60s & click Sync again for next 8)`);
  }
  if (report.missingKeys.length > 0) {
    parts.push(`missing local API key for: ${report.missingKeys.join(', ')}`);
  }
  if (report.errors.length > 0) {
    parts.push(report.errors[0]);
  }

  const summaryMsg = {
    type: report.rateLimited || report.errors.length || report.missingKeys.length ? 'error' : 'info',
    text: `Quote sync summary: ${parts.join(' • ')}.`
  };
  state.watchlistStatus = summaryMsg;
  state.settingsStatus = summaryMsg;
  renderCurrentView();
}

async function handleSyncStaticFeed() {
  try {
    const res = await syncFromStaticMarketJson(state.instruments);
    await refreshDatabaseSnapshot({ autoSnapshot: true });
    state.settingsStatus = {
      type: 'info',
      text: res.generatedAt
        ? `Loaded static market-data.json (${res.generatedAt}): ${res.updatedInstruments} instrument(s) updated, FX ${res.updatedFx ? 'updated' : 'unchanged'}.`
        : 'data/market-data.json loaded (currently unpopulated — GitHub Actions sync populates it).'
    };
  } catch (error) {
    state.settingsStatus = { type: 'error', text: error.message };
  }
  renderCurrentView();
}

/* ==========================================================================
   Workspace, Modal & Database Event Handlers
   ========================================================================== */

async function handleExportBackup() {
  try {
    const result = await downloadBackupJson();
    await refreshDatabaseSnapshot();
    state.settingsStatus = {
      type: 'info',
      text: `Backup downloaded: ${result.filename} (${result.totalRecords} record(s) exported). Keep this file private on your local drive.`
    };
  } catch (error) {
    state.settingsStatus = {
      type: 'error',
      text: `Backup export failed: ${error.message}`
    };
  }
  renderCurrentView();
}

function updateDividendPreviewInDom() {
  const form = document.getElementById('dividend-form');
  const preview = document.getElementById('div-net-preview');
  if (!form || !preview) return;
  const shares = Number(form.elements.shares?.value) || 0;
  const perShare = Number(form.elements.perShare?.value) || 0;
  const tax = Number(form.elements.withholdingTax?.value) || 0;
  const fee = Number(form.elements.fee?.value) || 0;
  const ccy = form.elements.currency?.value || 'USD';
  const gross = shares * perShare;
  const net = gross - tax - fee;
  preview.textContent = `Gross: ${gross.toFixed(2)} -> Net: ${net.toFixed(2)} ${ccy}`;
}

function attachModalEvents() {
  const modalRoot = document.getElementById('modal-root');
  if (!modalRoot) return;

  window.addEventListener('keydown', (event) => {
    if (
      event.key === 'Escape' &&
      (state.instrumentModal.open || state.txModal.open || state.dividendModal.open || state.fxModalOpen)
    ) {
      closeModal();
    }
  });

  modalRoot.addEventListener('click', async (event) => {
    if (
      event.target.id === 'modal-backdrop' ||
      event.target.id === 'modal-close-btn' ||
      event.target.id === 'modal-cancel-btn'
    ) {
      closeModal();
      return;
    }

    if (event.target.id === 'sync-live-fx-btn') {
      await handleSyncFreeFx({ fromModal: true });
      return;
    }

    if (event.target.id === 'tx-goto-watchlist-btn') {
      closeModal();
      navController?.navigateTo('watchlist');
      return;
    }

    if (event.target.id === 'clear-fx-btn') {
      state.fxState = await clearFxRates();
      await refreshDatabaseSnapshot();
      closeModal();
      renderCurrentView();
      return;
    }

    const pickBtn = event.target.closest('[data-catalog-pick]');
    if (pickBtn) {
      const idx = Number.parseInt(pickBtn.dataset.catalogPick, 10);
      const matches = searchReferenceCatalog(state.instrumentModal.catalogQuery);
      const picked = matches[idx];
      if (picked) {
        state.instrumentModal.draft = {
          ...picked,
          watchlistGroup:
            state.watchlistFilters.group !== 'ALL'
              ? state.watchlistFilters.group
              : state.settings.defaultWatchlist || 'Core Global',
          favorite: false
        };
        state.instrumentModal.errors = [];
        renderModal();
      }
    }
  });

  modalRoot.addEventListener('input', (event) => {
    if (event.target.id === 'catalog-search-input') {
      state.instrumentModal.catalogQuery = event.target.value;
      const resultsEl = modalRoot.querySelector('.catalog-results');
      if (resultsEl) {
        const matches = searchReferenceCatalog(state.instrumentModal.catalogQuery);
        resultsEl.innerHTML = matches
          .map(
            (item, idx) => `
          <button
            type="button"
            class="catalog-chip"
            data-catalog-pick="${idx}"
            title="Auto-fill form with ${escapeHtml(item.name)} on ${escapeHtml(item.exchange)}"
          >
            <span class="text-amber mono">${escapeHtml(item.symbol)}</span>
            <span>${escapeHtml(item.exchange)} (${escapeHtml(item.currency)})</span>
            <span class="text-muted">${escapeHtml(item.assetType)}</span>
          </button>
        `
          )
          .join('');
      }
      return;
    }

    if (event.target.closest('#dividend-form')) {
      updateDividendPreviewInDom();
    }
  });

  modalRoot.addEventListener('change', (event) => {
    if (event.target.id === 'inst-exchange-preset') {
      const idx = Number.parseInt(event.target.value, 10);
      const preset = GLOBAL_EXCHANGES[idx];
      if (!preset) return;
      const form = document.getElementById('instrument-form');
      if (!form) return;
      form.elements.exchange.value = preset.exchange;
      form.elements.mic.value = preset.mic;
      form.elements.country.value = preset.country;
      form.elements.currency.value = preset.currency;
      const currentSym = form.elements.symbol.value.trim().toUpperCase();
      if (currentSym && !form.elements.providerSymbol.value.trim()) {
        form.elements.providerSymbol.value = `${currentSym}${preset.suffix}`;
      }
      return;
    }

    if (event.target.id === 'tx-type' || event.target.id === 'tx-instrument') {
      const form = document.getElementById('transaction-form');
      if (!form) return;
      const fd = new FormData(form);
      state.txModal.draft = {
        ...state.txModal.draft,
        type: String(fd.get('type') || 'BUY'),
        date: String(fd.get('date') || ''),
        instrumentId: String(fd.get('instrumentId') || ''),
        quantity: fd.get('quantity') ?? '',
        unitPrice: fd.get('unitPrice') ?? '',
        fee: fd.get('fee') ?? 0,
        tax: fd.get('tax') ?? 0,
        currency: String(fd.get('currency') || 'USD'),
        historicalFxRate: fd.get('historicalFxRate') ?? '',
        notes: String(fd.get('notes') || '')
      };
      state.txModal.errors = [];
      renderModal();
      return;
    }

    if (event.target.id === 'div-instrument') {
      const form = document.getElementById('dividend-form');
      if (!form) return;
      const inst = state.instruments.find((i) => i.id === event.target.value);
      const held = (state.livePortfolio?.holdings || []).find((h) => h.instrumentId === event.target.value);
      if (inst) {
        form.elements.currency.value = inst.currency;
      }
      if (held && !form.elements.shares.value) {
        form.elements.shares.value = held.quantity;
      }
      updateDividendPreviewInDom();
    } else if (event.target.id === 'div-currency') {
      updateDividendPreviewInDom();
    }
  });

  modalRoot.addEventListener('submit', async (event) => {
    if (event.target.id === 'instrument-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      const isEdit = state.instrumentModal.mode === 'edit';
      const existing = isEdit ? state.instrumentModal.instrument : null;

      const rawInput = {
        ...existing,
        symbol: fd.get('symbol'),
        name: fd.get('name'),
        exchange: fd.get('exchange'),
        mic: fd.get('mic'),
        country: fd.get('country'),
        assetType: fd.get('assetType'),
        currency: fd.get('currency'),
        provider: fd.get('provider'),
        providerSymbol: fd.get('providerSymbol'),
        isin: fd.get('isin'),
        watchlistGroup: fd.get('watchlistGroup'),
        sector: fd.get('sector'),
        industry: fd.get('industry'),
        description: fd.get('description'),
        favorite: fd.get('favorite') === 'on'
      };

      const validation = validateInstrumentInput(rawInput, existing?.id || null);
      if (!validation.valid) {
        state.instrumentModal.draft = rawInput;
        state.instrumentModal.errors = validation.errors;
        renderModal();
        return;
      }

      if (!isEdit) {
        const duplicate = await getInstrumentById(validation.normalized.id);
        if (duplicate) {
          state.instrumentModal.draft = rawInput;
          state.instrumentModal.errors = [
            `Instrument "${duplicate.symbol}" on ${duplicate.exchange} (${duplicate.id}) already exists in your watchlist.`
          ];
          renderModal();
          return;
        }
      }

      const groupExists = state.watchlistGroups.some(
        (g) => g.name.toLowerCase() === validation.normalized.watchlistGroup.toLowerCase()
      );
      if (!groupExists) {
        await createWatchlistGroup(validation.normalized.watchlistGroup);
      }

      await saveInstrument(validation.normalized);
      await refreshDatabaseSnapshot({ autoSnapshot: true });
      state.watchlistStatus = {
        type: 'info',
        text: `${isEdit ? 'Updated' : 'Added'} ${validation.normalized.symbol} (${validation.normalized.exchange}) in local IndexedDB.`
      };
      closeModal();
      renderCurrentView();
      return;
    }

    if (event.target.id === 'manual-quote-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      const id = String(fd.get('id'));
      try {
        const updated = await updateManualQuote(id, {
          price: fd.get('price'),
          previousClose: fd.get('previousClose')
        });
        await refreshDatabaseSnapshot({ autoSnapshot: true });
        state.watchlistStatus = {
          type: 'info',
          text:
            updated.price !== null
              ? `Saved manual quote for ${updated.symbol}: ${formatMoney(updated.price, updated.currency)}.`
              : `Cleared quote for ${updated.symbol}.`
        };
        closeModal();
        renderCurrentView();
      } catch (error) {
        window.alert(error.message);
      }
      return;
    }

    if (event.target.id === 'transaction-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      const isEdit = state.txModal.mode === 'edit';
      const existingDraft = state.txModal.draft;

      const rawInput = {
        ...existingDraft,
        type: fd.get('type'),
        date: fd.get('date'),
        instrumentId: fd.get('instrumentId'),
        quantity: fd.get('quantity'),
        unitPrice: fd.get('unitPrice'),
        fee: fd.get('fee'),
        tax: fd.get('tax'),
        currency: fd.get('currency'),
        historicalFxRate: fd.get('historicalFxRate'),
        notes: fd.get('notes')
      };

      const validation = validateTransactionInput(rawInput, {
        instruments: state.instruments,
        existingTransactions: state.transactions,
        editId: isEdit ? existingDraft.id : null
      });

      if (!validation.valid) {
        state.txModal.draft = rawInput;
        state.txModal.errors = validation.errors;
        renderModal();
        return;
      }

      await saveTransactionRecord(validation.normalized);
      await refreshDatabaseSnapshot({ autoSnapshot: true });
      state.txStatus = {
        type: 'info',
        text: `${isEdit ? 'Updated' : 'Recorded'} ${validation.normalized.type} transaction (${formatDate(validation.normalized.date)}).`
      };
      closeModal();
      renderCurrentView();
      return;
    }

    if (event.target.id === 'dividend-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      const isEdit = state.dividendModal.mode === 'edit';
      const existingDraft = state.dividendModal.draft;

      const rawInput = {
        ...existingDraft,
        instrumentId: fd.get('instrumentId'),
        status: fd.get('status'),
        currency: fd.get('currency'),
        shares: fd.get('shares'),
        perShare: fd.get('perShare'),
        withholdingTax: fd.get('withholdingTax'),
        fee: fd.get('fee'),
        exDate: fd.get('exDate'),
        recordDate: fd.get('recordDate'),
        payDate: fd.get('payDate'),
        notes: fd.get('notes')
      };

      const validation = validateDividendInput(rawInput, {
        instruments: state.instruments,
        editId: isEdit ? existingDraft.id : null
      });

      if (!validation.valid) {
        state.dividendModal.draft = rawInput;
        state.dividendModal.errors = validation.errors;
        renderModal();
        return;
      }

      await saveDividendRecord(validation.normalized);
      await refreshDatabaseSnapshot({ autoSnapshot: true });
      state.dividendStatus = {
        type: 'info',
        text: `${isEdit ? 'Updated' : 'Recorded'} ${validation.normalized.status} dividend for ${validation.normalized.symbol}: ${formatMoney(validation.normalized.netAmount, validation.normalized.currency)} net.`
      };
      closeModal();
      renderCurrentView();
      return;
    }

    if (event.target.id === 'manual-fx-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      const rates = {};
      for (const [key, val] of fd.entries()) {
        if (key.startsWith('rate_')) {
          rates[key.slice(5)] = val;
        }
      }
      try {
        await saveManualFxRates(rates);
        await refreshDatabaseSnapshot({ autoSnapshot: true });
        closeModal();
        renderCurrentView();
      } catch (error) {
        window.alert(error.message);
      }
    }
  });
}

function attachWorkspaceEvents() {
  const mainEl = document.getElementById('main-content');
  const currencySelect = document.getElementById('reporting-currency-select');
  const demoToggleBtn = document.getElementById('demo-mode-toggle');
  const exitDemoBtn = document.getElementById('exit-demo-btn');

  if (currencySelect) {
    currencySelect.addEventListener('change', async (event) => {
      const nextCcy = event.target.value;
      state.settings.reportingCurrency = nextCcy;
      if (state.dbReady) {
        state.settings = await saveSettings({ reportingCurrency: nextCcy });
        await refreshDatabaseSnapshot();
      } else {
        recomputeLivePortfolio();
      }
      renderCurrentView();
    });
  }

  if (demoToggleBtn) {
    demoToggleBtn.addEventListener('click', () => {
      setDemoMode(!state.demoMode);
    });
  }

  if (exitDemoBtn) {
    exitDemoBtn.addEventListener('click', () => {
      setDemoMode(false);
    });
  }

  mainEl.addEventListener('click', async (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (actionEl) {
      const action = actionEl.dataset.action;
      if (action === 'enable-demo') {
        setDemoMode(true);
        return;
      }
      if (action === 'disable-demo') {
        setDemoMode(false);
        return;
      }
    }

    const navEl = event.target.closest('[data-nav]');
    if (navEl && navController) {
      navController.navigateTo(navEl.dataset.nav);
      return;
    }

    // Market-Data & FX Sync Buttons
    if (event.target.id === 'sync-watchlist-quotes-btn') {
      await handleSyncWatchlistQuotes({ scopeToVisible: true });
      return;
    }

    if (event.target.id === 'settings-sync-quotes-btn') {
      await handleSyncWatchlistQuotes({ scopeToVisible: false });
      return;
    }

    if (event.target.id === 'settings-sync-fx-btn') {
      await handleSyncFreeFx({ fromModal: false });
      return;
    }

    if (event.target.id === 'settings-sync-static-btn') {
      await handleSyncStaticFeed();
      return;
    }

    if (event.target.id === 'explorer-fetch-history-btn') {
      const selected = state.instruments.find((i) => i.id === state.selectedExplorerInstrumentId);
      if (!selected) return;
      state.explorerStatus = { type: 'info', text: `Fetching OHLC & quote for ${selected.symbol}...` };
      renderCurrentView();
      try {
        const hist = await fetchInstrumentHistory(selected, { force: true });
        await refreshInstrumentQuote(selected, { force: true });
        await refreshDatabaseSnapshot({ autoSnapshot: true });
        state.explorerStatus = {
          type: 'info',
          text: `Loaded ${hist.bars.length} historical bars for ${selected.symbol} (${hist.provider}).`
        };
      } catch (error) {
        state.explorerStatus = { type: 'error', text: error.message };
      }
      renderCurrentView();
      return;
    }

    const clearKeyBtn = event.target.closest('[data-clear-key]');
    if (clearKeyBtn) {
      const provider = clearKeyBtn.dataset.clearKey;
      await saveLocalProviderKey(provider, '');
      await refreshDatabaseSnapshot();
      state.settingsStatus = { type: 'info', text: `Cleared saved local key for ${provider}.` };
      renderCurrentView();
      return;
    }

    // Dividend Tabs & Row Actions
    const divTab = event.target.closest('[data-div-tab]');
    if (divTab) {
      state.dividendTab = divTab.dataset.divTab;
      renderCurrentView();
      return;
    }

    if (event.target.id === 'open-add-dividend-btn' || event.target.id === 'empty-add-dividend-btn') {
      openAddDividendModal();
      return;
    }

    const markPaidBtn = event.target.closest('[data-mark-paid-id]');
    if (markPaidBtn) {
      const updated = await markDividendPaid(markPaidBtn.dataset.markPaidId);
      if (updated) {
        await refreshDatabaseSnapshot({ autoSnapshot: true });
        state.dividendStatus = {
          type: 'info',
          text: `Marked dividend for ${updated.symbol} (${formatMoney(updated.netAmount, updated.currency)}) as PAID.`
        };
        renderCurrentView();
      }
      return;
    }

    const editDivBtn = event.target.closest('[data-edit-div-id]');
    if (editDivBtn) {
      await openEditDividendModal(editDivBtn.dataset.editDivId);
      return;
    }

    const delDivBtn = event.target.closest('[data-delete-div-id]');
    if (delDivBtn) {
      const ok = window.confirm('Delete this dividend record from your local database?');
      if (!ok) return;
      await removeDividendRecord(delDivBtn.dataset.deleteDivId);
      await refreshDatabaseSnapshot({ autoSnapshot: true });
      state.dividendStatus = { type: 'info', text: 'Dividend record deleted.' };
      renderCurrentView();
      return;
    }

    // Analytics & Explorer Range Buttons
    const rangeBtn = event.target.closest('[data-range-group]');
    if (rangeBtn) {
      const grp = rangeBtn.dataset.rangeGroup;
      if (grp === 'demo') state.demoRange = rangeBtn.dataset.range;
      else if (grp === 'explorer') state.explorerRange = rangeBtn.dataset.range;
      else state.analyticsRange = rangeBtn.dataset.range;
      renderCurrentView();
      return;
    }

    if (event.target.id === 'record-snapshot-btn') {
      const snap = await savePortfolioSnapshot({ portfolioState: state.livePortfolio, force: true });
      await refreshDatabaseSnapshot();
      state.analyticsStatus = snap
        ? {
            type: 'info',
            text: `Saved valuation snapshot for ${formatDate(snap.date)}: ${formatMoney(snap.marketValue, snap.reportingCurrency)} (${snap.isComplete ? 'COMPLETE' : 'PARTIAL'}).`
          }
        : { type: 'error', text: 'Unable to save snapshot.' };
      renderCurrentView();
      return;
    }

    const delSnapBtn = event.target.closest('[data-delete-snap-id]');
    if (delSnapBtn) {
      await deletePortfolioSnapshot(delSnapBtn.dataset.deleteSnapId);
      await refreshDatabaseSnapshot();
      renderCurrentView();
      return;
    }

    // Allocation Dimension Tabs
    const dimBtn = event.target.closest('[data-alloc-dim]');
    if (dimBtn) {
      state.allocationControls.dimension = dimBtn.dataset.allocDim;
      renderCurrentView();
      return;
    }

    // FX Modal Triggers
    if (event.target.id === 'open-fx-modal-btn' || event.target.id === 'banner-set-fx-btn') {
      openFxModal();
      return;
    }

    // Watchlist Group Tabs & Actions
    const groupTab = event.target.closest('[data-wl-group]');
    if (groupTab) {
      state.watchlistFilters.group = groupTab.dataset.wlGroup;
      renderCurrentView();
      return;
    }

    if (event.target.id === 'wl-favorites-toggle') {
      state.watchlistFilters.favoritesOnly = !state.watchlistFilters.favoritesOnly;
      renderCurrentView();
      return;
    }

    if (event.target.id === 'open-add-instrument-btn' || event.target.id === 'empty-add-instrument-btn') {
      openAddInstrumentModal();
      return;
    }

    if (event.target.id === 'manage-groups-btn') {
      const name = window.prompt('Enter new Watchlist Group name (e.g., Europe ETFs, Japan Value):');
      if (name && name.trim()) {
        const created = await createWatchlistGroup(name.trim());
        await refreshDatabaseSnapshot();
        state.watchlistFilters.group = created.name;
        state.watchlistStatus = { type: 'info', text: `Created watchlist group "${created.name}".` };
        renderCurrentView();
      }
      return;
    }

    // Watchlist Row Actions
    const favBtn = event.target.closest('[data-fav-id]');
    if (favBtn) {
      await toggleInstrumentFavorite(favBtn.dataset.favId);
      await refreshDatabaseSnapshot();
      renderCurrentView();
      return;
    }

    const editBtn = event.target.closest('[data-edit-id]');
    if (editBtn) {
      await openEditInstrumentModal(editBtn.dataset.editId);
      return;
    }

    const quoteBtn = event.target.closest('[data-quote-id]');
    if (quoteBtn) {
      await openManualQuoteModal(quoteBtn.dataset.quoteId);
      return;
    }

    const deleteBtn = event.target.closest('[data-delete-id]');
    if (deleteBtn) {
      const inst = await getInstrumentById(deleteBtn.dataset.deleteId);
      if (!inst) return;
      const linkedTxCount = state.transactions.filter((t) => t.instrumentId === inst.id).length;
      const linkedDivCount = state.dividends.filter((d) => d.instrumentId === inst.id).length;
      if (linkedTxCount > 0 || linkedDivCount > 0) {
        window.alert(
          `Cannot delete ${inst.symbol} (${inst.exchange}) because ${linkedTxCount} transaction(s) and ${linkedDivCount} dividend record(s) reference it.`
        );
        return;
      }
      const ok = window.confirm(`Remove ${inst.symbol} (${inst.exchange}) from your watchlist?`);
      if (!ok) return;
      await removeInstrument(inst.id);
      await refreshDatabaseSnapshot();
      state.watchlistStatus = {
        type: 'info',
        text: `Removed ${inst.symbol} (${inst.exchange}) from local IndexedDB.`
      };
      renderCurrentView();
      return;
    }

    // Transaction Actions
    if (event.target.id === 'open-add-tx-btn' || event.target.id === 'empty-add-tx-btn') {
      openAddTransactionModal();
      return;
    }

    const editTxBtn = event.target.closest('[data-edit-tx-id]');
    if (editTxBtn) {
      await openEditTransactionModal(editTxBtn.dataset.editTxId);
      return;
    }

    const deleteTxBtn = event.target.closest('[data-delete-tx-id]');
    if (deleteTxBtn) {
      const txId = deleteTxBtn.dataset.deleteTxId;
      const ok = window.confirm('Delete this transaction from your local ledger? Holdings and cost basis will be recalculated.');
      if (!ok) return;
      await removeTransactionRecord(txId);
      await refreshDatabaseSnapshot({ autoSnapshot: true });
      state.txStatus = {
        type: 'info',
        text: 'Transaction removed and portfolio recalculated.'
      };
      renderCurrentView();
      return;
    }

    // Settings & Backup Actions
    if (event.target.id === 'quick-export-backup-btn' || event.target.id === 'export-backup-btn') {
      await handleExportBackup();
      return;
    }

    if (event.target.id === 'reset-settings-btn') {
      state.settings = await resetSettings();
      await refreshDatabaseSnapshot();
      state.settingsStatus = {
        type: 'info',
        text: 'Settings reset to factory defaults and saved to IndexedDB.'
      };
      renderCurrentView();
      return;
    }

    if (event.target.id === 'cancel-import-btn') {
      state.importAnalysis = null;
      renderCurrentView();
      return;
    }

    if (event.target.id === 'confirm-import-btn' && state.importAnalysis?.valid) {
      try {
        const stats = await restoreBackupPayload(state.importAnalysis.payload, state.importMode);
        state.importAnalysis = null;
        await refreshDatabaseSnapshot();
        state.settingsStatus = {
          type: 'info',
          text: `Restore complete (${stats.mode.toUpperCase()}): ${stats.inserted} inserted, ${stats.updated} updated, ${stats.skippedDuplicates} duplicate(s) skipped.`
        };
      } catch (error) {
        state.settingsStatus = {
          type: 'error',
          text: `Restore failed: ${error.message}`
        };
      }
      renderCurrentView();
      return;
    }

    if (event.target.id === 'clear-all-db-btn') {
      const confirmed = window.confirm(
        'Are you sure you want to wipe ALL local IndexedDB data? This removes all instruments, transactions, dividends, watchlists, and saved preferences unless you have a JSON backup.'
      );
      if (!confirmed) return;

      await clearAllUserStores();
      state.importAnalysis = null;
      state.settings = { ...DEFAULT_SETTINGS };
      state.instruments = [];
      state.transactions = [];
      state.dividends = [];
      state.snapshots = [];
      state.fxState = createEmptyFxState();
      state.watchlistGroups = await ensureDefaultWatchlistGroup(state.settings.defaultWatchlist);
      state.storeCounts = await getStoreCounts();
      recomputeLivePortfolio();
      syncChromeIndicators();
      state.settingsStatus = {
        type: 'info',
        text: 'All local IndexedDB stores cleared.'
      };
      renderCurrentView();
    }
  });

  mainEl.addEventListener('submit', async (event) => {
    if (event.target.id === 'settings-form') {
      event.preventDefault();
      const formData = new FormData(event.target);
      const updates = {
        reportingCurrency: String(formData.get('reportingCurrency') || 'USD'),
        dateFormat: String(formData.get('dateFormat') || 'YYYY-MM-DD'),
        numberFormat: String(formData.get('numberFormat') || 'en-US'),
        defaultChartPeriod: String(formData.get('defaultChartPeriod') || '1Y'),
        defaultWatchlist: String(formData.get('defaultWatchlist') || 'Core Global').trim() || 'Core Global',
        backupReminderDays: Math.max(1, Math.min(90, Number(formData.get('backupReminderDays')) || 7)),
        refreshMode: String(formData.get('refreshMode') || 'manual'),
        marketProvider: String(formData.get('marketProvider') || 'twelvedata')
      };

      state.settings = await saveSettings(updates);
      await refreshDatabaseSnapshot();
      state.settingsStatus = {
        type: 'info',
        text: 'Preferences saved to local IndexedDB and applied across the terminal.'
      };
      renderCurrentView();
      return;
    }

    if (event.target.id === 'api-keys-form') {
      event.preventDefault();
      const fd = new FormData(event.target);
      let savedCount = 0;
      for (const provider of ['twelvedata', 'eodhd', 'alphavantage']) {
        const val = String(fd.get(provider) || '').trim();
        if (val) {
          await saveLocalProviderKey(provider, val);
          savedCount += 1;
        }
      }
      await refreshDatabaseSnapshot();
      state.settingsStatus = {
        type: 'info',
        text:
          savedCount > 0
            ? `Saved ${savedCount} API key(s) locally in masked IndexedDB storage.`
            : 'No new API key values entered (existing keys unchanged).'
      };
      renderCurrentView();
    }
  });

  mainEl.addEventListener('input', (event) => {
    if (event.target.id === 'wl-search-input') {
      state.watchlistFilters.search = event.target.value;
      const cursorPos = event.target.selectionStart;
      renderCurrentView();
      const refreshed = document.getElementById('wl-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(cursorPos, cursorPos);
      }
      return;
    }

    if (event.target.id === 'tx-search-input') {
      state.txFilters.search = event.target.value;
      const cursorPos = event.target.selectionStart;
      renderCurrentView();
      const refreshed = document.getElementById('tx-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(cursorPos, cursorPos);
      }
      return;
    }

    if (event.target.id === 'demo-watchlist-search-input') {
      state.demoWatchlistSearch = event.target.value;
      const cursorPos = event.target.selectionStart;
      renderCurrentView();
      const refreshed = document.getElementById('demo-watchlist-search-input');
      if (refreshed) {
        refreshed.focus();
        refreshed.setSelectionRange(cursorPos, cursorPos);
      }
    }
  });

  mainEl.addEventListener('change', async (event) => {
    if (event.target.id === 'wl-filter-type') {
      state.watchlistFilters.assetType = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'wl-filter-country') {
      state.watchlistFilters.country = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'wl-filter-exchange') {
      state.watchlistFilters.exchange = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'wl-sort-select') {
      state.watchlistFilters.sortBy = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'tx-filter-type') {
      state.txFilters.type = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'tx-filter-instrument') {
      state.txFilters.instrumentId = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'div-filter-status') {
      state.dividendFilters.status = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'div-filter-year') {
      state.dividendFilters.year = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'div-filter-instrument') {
      state.dividendFilters.instrumentId = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'alloc-basis-select') {
      state.allocationControls.basis = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'alloc-type-filter') {
      state.allocationControls.assetTypeFilter = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'alloc-sort-select') {
      state.allocationControls.sortBy = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'explorer-chart-type') {
      state.explorerChartType = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'explorer-volume-toggle') {
      state.explorerShowVolume = event.target.checked;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'demo-watchlist-type-filter') {
      state.demoWatchlistAssetFilter = event.target.value;
      renderCurrentView();
      return;
    }
    if (event.target.id === 'explorer-instrument-select') {
      state.selectedExplorerInstrumentId = event.target.value;
      await loadExplorerCachedHistory();
      renderCurrentView();
      return;
    }
    if (event.target.name === 'import-mode') {
      state.importMode = event.target.value === 'replace' ? 'replace' : 'merge';
      return;
    }
    if (event.target.id === 'import-backup-file') {
      const file = event.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        state.importAnalysis = await validateAndAnalyzeBackup(text);
        state.settingsStatus = null;
      } catch (error) {
        state.settingsStatus = {
          type: 'error',
          text: `Could not read selected file: ${error.message}`
        };
      }
      renderCurrentView();
    }
  });
}

async function bootstrap() {
  navController = initNavigation({
    onRouteChange(viewId) {
      state.currentView = viewId;
      state.settingsStatus = null;
      state.watchlistStatus = null;
      state.txStatus = null;
      state.analyticsStatus = null;
      state.dividendStatus = null;
      state.explorerStatus = null;
      renderCurrentView();
    }
  });

  state.currentView = navController.initialRoute || ROUTES[0].id;
  updateMarketScheduleStrip();
  window.setInterval(updateMarketScheduleStrip, 60 * 1000);

  try {
    await initDB();
    state.dbReady = true;
    state.dbError = null;
    await refreshDatabaseSnapshot({ autoSnapshot: true });

    if (state.settings.refreshMode === 'github-sync' || state.settings.refreshMode === 'startup') {
      try {
        await syncFromStaticMarketJson(state.instruments);
        if (state.settings.refreshMode === 'startup') {
          await fetchFreeLiveFxRates();
        }
        await refreshDatabaseSnapshot({ autoSnapshot: true });
      } catch {
        // Offline or unpopulated static feed — continue seamlessly with cached data
      }
    }
  } catch (error) {
    state.dbReady = false;
    state.dbError = error.message;
    recomputeLivePortfolio();
  }

  attachWorkspaceEvents();
  attachModalEvents();
  syncChromeIndicators();
  renderCurrentView();
}

document.addEventListener('DOMContentLoaded', bootstrap);
