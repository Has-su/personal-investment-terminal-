/**
 * Performance, Historical Valuation Snapshots & Analytics Module
 * - Stores actual dated portfolio valuation snapshots in IndexedDB ('portfolioSnapshots').
 * - Distinguishes recorded snapshots from unavailable historical estimates.
 * - Supports 1D, 1W, 1M, 3M, 6M, YTD, 1Y, 5Y, ALL range filtering.
 */

import { deleteRecord, getAll, putRecord } from './storage.js';
import { CHART_PERIODS, formatDatePref, formatMoneyPref } from './settings.js';
import { convertWithFx } from './calculations.js';

export const ANALYTICS_RANGES = CHART_PERIODS;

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

export async function getAllPortfolioSnapshots() {
  const rows = await getAll('portfolioSnapshots');
  return rows.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export async function savePortfolioSnapshot({ portfolioState, force = false }) {
  if (!portfolioState || !portfolioState.totals) return null;
  const totals = portfolioState.totals;

  if (totals.holdingCount === 0 && !force) return null;
  if (!totals.isValuationComplete && !force) return null;

  const today = new Date().toISOString().slice(0, 10);
  const record = {
    id: today,
    date: today,
    reportingCurrency: totals.reportingCurrency,
    marketValue: totals.totalMarketValue,
    costBasis: totals.totalCostBasis,
    unrealizedPL: totals.totalUnrealized,
    realizedPL: totals.totalRealized,
    paidDividends: totals.totalDividendsPaid,
    totalReturn: totals.totalReturn,
    isComplete: Boolean(totals.isValuationComplete),
    source: 'ACTUAL_SNAPSHOT',
    updatedAt: new Date().toISOString()
  };

  await putRecord('portfolioSnapshots', record);
  return record;
}

export async function deletePortfolioSnapshot(id) {
  return deleteRecord('portfolioSnapshots', id);
}

/**
 * Filters sorted { time, value } chart points by selected range (1D..ALL).
 */
export function filterSeriesByRange(points, range = 'ALL') {
  if (!Array.isArray(points) || points.length === 0 || range === 'ALL') {
    return points;
  }

  const latestStr = points[points.length - 1].time;
  const latestDate = new Date(`${latestStr}T00:00:00Z`);
  if (Number.isNaN(latestDate.getTime())) return points;

  const cutoff = new Date(latestDate);
  switch (range) {
    case '1D':
      cutoff.setUTCDate(cutoff.getUTCDate() - 2);
      break;
    case '1W':
      cutoff.setUTCDate(cutoff.getUTCDate() - 7);
      break;
    case '1M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 1);
      break;
    case '3M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 3);
      break;
    case '6M':
      cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
      break;
    case 'YTD':
      cutoff.setUTCMonth(0, 1);
      break;
    case '1Y':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
      break;
    case '5Y':
      cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 5);
      break;
    default:
      return points;
  }

  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const filtered = points.filter((p) => p.time >= cutoffIso);
  return filtered.length > 0 ? filtered : points.slice(-2);
}

/**
 * Converts recorded snapshots into the active reporting currency when possible.
 */
export function buildSnapshotChartSeries(snapshots, targetCurrency, fxState) {
  const series = [];
  for (const snap of snapshots) {
    const converted = convertWithFx(snap.marketValue, snap.reportingCurrency, targetCurrency, fxState);
    if (converted !== null) {
      series.push({
        time: snap.date,
        value: Number(converted.toFixed(targetCurrency === 'JPY' ? 0 : 2))
      });
    }
  }
  return series;
}

export function renderRangeButtons(selectedRange, idPrefix = 'analytics') {
  return `
    <div class="range-pills" role="group" aria-label="Select chart date range">
      ${ANALYTICS_RANGES.map(
        (r) => `
        <button
          type="button"
          class="range-pill ${selectedRange === r ? 'is-active' : ''}"
          data-range-group="${escapeHtml(idPrefix)}"
          data-range="${r}"
        >
          ${r}
        </button>
      `
      ).join('')}
    </div>
  `;
}

export function renderLiveAnalyticsView({
  snapshots,
  portfolioState,
  fxState,
  selectedRange,
  settings,
  dbReady,
  statusMessage
}) {
  const { holdings, realizedEvents, totals } = portfolioState;
  const ccy = totals.reportingCurrency;
  const chartSeries = buildSnapshotChartSeries(snapshots, ccy, fxState);
  const filteredSeries = filterSeriesByRange(chartSeries, selectedRange);

  return `
    <div class="view-header">
      <h1 class="view-title">Performance &amp; Analytics (${escapeHtml(ccy)})</h1>
      <div class="view-actions">
        <button class="btn btn-primary btn-sm" type="button" id="record-snapshot-btn" ${!dbReady ? 'disabled' : ''}>
          RECORD SNAPSHOT TODAY
        </button>
      </div>
    </div>

    ${
      statusMessage
        ? `<div class="notice-box ${statusMessage.type === 'error' ? 'notice-amber' : ''}">
             <span>${escapeHtml(statusMessage.text)}</span>
           </div>`
        : ''
    }

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label"><span>UNREALIZED GAIN</span><span>OPEN POSITIONS</span></div>
        <div class="kpi-value ${holdings.length ? signClass(totals.totalUnrealized) : ''}">
          ${holdings.length ? escapeHtml(formatMoneyPref(totals.totalUnrealized, ccy, settings, { showSign: true })) : '—'}
        </div>
        <div class="kpi-sub">Open market value minus cost basis</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>REALIZED GAIN</span><span>CLOSED / PARTIAL</span></div>
        <div class="kpi-value ${realizedEvents.length ? signClass(totals.totalRealized) : ''}">
          ${realizedEvents.length ? escapeHtml(formatMoneyPref(totals.totalRealized, ccy, settings, { showSign: true })) : '—'}
        </div>
        <div class="kpi-sub">${realizedEvents.length} realized event(s)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>PAID DIVIDENDS</span><span>CASH INCOME</span></div>
        <div class="kpi-value text-positive">${escapeHtml(formatMoneyPref(totals.totalDividendsPaid, ccy, settings))}</div>
        <div class="kpi-sub">Excludes announced/expected payouts</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>TOTAL PORTFOLIO RETURN</span><span>ALL COMPONENTS</span></div>
        <div class="kpi-value ${holdings.length || realizedEvents.length ? signClass(totals.totalReturn) : ''}">
          ${holdings.length || realizedEvents.length ? escapeHtml(formatMoneyPref(totals.totalReturn, ccy, settings, { showSign: true })) : '—'}
        </div>
        <div class="kpi-sub ${signClass(totals.totalReturnPct)}">${escapeHtml(formatPct(totals.totalReturnPct))} on current cost basis</div>
      </div>
    </section>

    <div class="panel">
      <div class="panel-header">
        <div class="panel-title-group">
          <span class="panel-title">PORTFOLIO HISTORICAL VALUATION (${escapeHtml(ccy)})</span>
          <span class="panel-subtitle">Actual locally recorded snapshots only — missing dates are never fabricated</span>
        </div>
        <div class="panel-actions">
          <span class="badge badge-info">${snapshots.length} ACTUAL SNAPSHOT(S)</span>
          ${renderRangeButtons(selectedRange, 'analytics')}
        </div>
      </div>
      <div class="panel-body">
        ${
          filteredSeries.length >= 2
            ? `<div id="analytics-portfolio-chart" class="tv-chart-canvas"></div>`
            : `<div class="empty-state" style="padding:28px 16px;">
                 <div class="empty-state-icon">05</div>
                 <div class="empty-state-title">
                   ${filteredSeries.length === 1 ? '1 Valuation Snapshot Recorded So Far' : 'No Historical Valuation Snapshots Recorded Yet'}
                 </div>
                 <div class="empty-state-desc">
                   A time-series chart requires at least 2 dated valuation snapshots in IndexedDB. Whenever you open the terminal with a complete valuation (or click <strong>RECORD SNAPSHOT TODAY</strong>), today's actual portfolio value is stored locally.
                 </div>
               </div>`
        }
      </div>
    </div>

    <div class="grid-2col">
      <!-- Holding Attribution -->
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">INDIVIDUAL HOLDING PERFORMANCE</span>
            <span class="panel-subtitle">Native currency return &amp; ${escapeHtml(ccy)} market value</span>
          </div>
        </div>
        ${
          holdings.length === 0
            ? `<div class="panel-body text-muted">No open holdings yet. Record a BUY transaction in Module 04.</div>`
            : `<div class="panel-body-flush table-scroll">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Symbol</th>
                       <th class="num">Cost Basis</th>
                       <th class="num">Market Value (${escapeHtml(ccy)})</th>
                       <th class="num">Unrealized P/L</th>
                       <th class="num">Return %</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${holdings
                       .map(
                         (h) => `
                       <tr>
                         <td><span class="ticker-symbol">${escapeHtml(h.instrument.symbol)}</span></td>
                         <td class="num">${escapeHtml(formatMoneyPref(h.costBasis, h.currency, settings))}</td>
                         <td class="num">${h.marketValueBase !== null ? escapeHtml(formatMoneyPref(h.marketValueBase, ccy, settings)) : '—'}</td>
                         <td class="num ${signClass(h.unrealizedLocal)}">${h.unrealizedLocal !== null ? escapeHtml(formatMoneyPref(h.unrealizedLocal, h.currency, settings, { showSign: true })) : '—'}</td>
                         <td class="num ${signClass(h.unrealizedPct)}">${escapeHtml(formatPct(h.unrealizedPct))}</td>
                       </tr>
                     `
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
      </div>

      <!-- Recorded Snapshots Table -->
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">RECORDED VALUATION SNAPSHOTS</span>
            <span class="panel-subtitle">Stored in IndexedDB <code>portfolioSnapshots</code></span>
          </div>
        </div>
        ${
          snapshots.length === 0
            ? `<div class="panel-body text-muted">No snapshots stored yet.</div>`
            : `<div class="panel-body-flush table-scroll">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Date</th>
                       <th>Source</th>
                       <th class="num">Value</th>
                       <th class="num">Cost Basis</th>
                       <th class="num">Total Return</th>
                       <th class="num">Del</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${[...snapshots]
                       .reverse()
                       .slice(0, 15)
                       .map(
                         (s) => `
                       <tr>
                         <td class="mono">${escapeHtml(formatDatePref(s.date, settings.dateFormat))}</td>
                         <td><span class="badge ${s.isComplete ? 'badge-positive' : 'badge-amber'}">${s.isComplete ? 'COMPLETE' : 'PARTIAL'}</span></td>
                         <td class="num">${escapeHtml(formatMoneyPref(s.marketValue, s.reportingCurrency, settings))}</td>
                         <td class="num">${escapeHtml(formatMoneyPref(s.costBasis, s.reportingCurrency, settings))}</td>
                         <td class="num ${signClass(s.totalReturn)}">${escapeHtml(formatMoneyPref(s.totalReturn, s.reportingCurrency, settings, { showSign: true }))}</td>
                         <td class="num">
                           <button class="btn btn-xs btn-danger-outline" type="button" data-delete-snap-id="${escapeHtml(s.id)}">DEL</button>
                         </td>
                       </tr>
                     `
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
      </div>
    </div>
  `;
}
