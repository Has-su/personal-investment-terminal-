/**
 * Dividend Management, Income Analytics & Calendar Module
 * - Tracks per-share dividends, eligible shares, gross, withholding tax, fees, and net income.
 * - Strictly separates PAID cash income from ANNOUNCED and EXPECTED payouts.
 * - Uses exact 8-decimal BigInt arithmetic from calculations.js.
 */

import { deleteRecord, getAll, getByKey, putRecord } from './storage.js';
import { convertWithFx, fromScaled, toScaled } from './calculations.js';
import { SUPPORTED_CURRENCIES, formatDatePref, formatMoneyPref, formatNumberPref } from './settings.js';

export const DIVIDEND_STATUSES = ['PAID', 'ANNOUNCED', 'EXPECTED'];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateDividendId() {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `DIV-${Date.now()}-${rand}`;
}

export async function getAllDividends() {
  const list = await getAll('dividends');
  return list.sort((a, b) => {
    const dA = String(a.payDate || a.exDate || '');
    const dB = String(b.payDate || b.exDate || '');
    return dB.localeCompare(dA);
  });
}

export async function getDividendById(id) {
  return getByKey('dividends', id);
}

export async function saveDividendRecord(record) {
  return putRecord('dividends', record);
}

export async function removeDividendRecord(id) {
  return deleteRecord('dividends', id);
}

export async function markDividendPaid(id) {
  const existing = await getByKey('dividends', id);
  if (!existing) return null;
  const updated = {
    ...existing,
    status: 'PAID',
    updatedAt: new Date().toISOString()
  };
  await putRecord('dividends', updated);
  return updated;
}

export function validateDividendInput(input, { instruments = [], editId = null } = {}) {
  const errors = [];
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const instrumentId = String(input.instrumentId || '').trim();
  const inst = instrumentId ? instMap.get(instrumentId) : null;

  if (!inst) {
    errors.push('Select an instrument from your Watchlist.');
  }

  const status = String(input.status || 'PAID').trim().toUpperCase();
  if (!DIVIDEND_STATUSES.includes(status)) {
    errors.push('Select a valid dividend status (PAID, ANNOUNCED, or EXPECTED).');
  }

  const currency = String(input.currency || inst?.currency || 'USD').trim().toUpperCase();
  if (!currency || currency.length < 3) {
    errors.push('Valid 3-letter payment currency is required.');
  }

  const exDate = String(input.exDate || '').trim();
  const recordDate = String(input.recordDate || '').trim();
  const payDate = String(input.payDate || '').trim();

  if (exDate && !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) {
    errors.push('Ex-dividend date must be in YYYY-MM-DD format.');
  }
  if (recordDate && !/^\d{4}-\d{2}-\d{2}$/.test(recordDate)) {
    errors.push('Record date must be in YYYY-MM-DD format.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate)) {
    errors.push('Payment date is required in YYYY-MM-DD format.');
  }

  const shares = Number(input.shares);
  const perShare = Number(input.perShare);
  const withholdingTax = input.withholdingTax === '' || input.withholdingTax === undefined ? 0 : Number(input.withholdingTax);
  const fee = input.fee === '' || input.fee === undefined ? 0 : Number(input.fee);

  if (!Number.isFinite(shares) || shares <= 0) {
    errors.push('Eligible shares must be greater than 0.');
  }
  if (!Number.isFinite(perShare) || perShare <= 0) {
    errors.push('Dividend per share must be greater than 0.');
  }
  if (!Number.isFinite(withholdingTax) || withholdingTax < 0) {
    errors.push('Withholding tax cannot be negative.');
  }
  if (!Number.isFinite(fee) || fee < 0) {
    errors.push('Fees cannot be negative.');
  }

  let grossAmount = 0;
  let netAmount = 0;

  if (errors.length === 0) {
    const grossScaled = (toScaled(shares) * toScaled(perShare)) / 100000000n;
    const taxScaled = toScaled(withholdingTax);
    const feeScaled = toScaled(fee);
    const netScaled = grossScaled - taxScaled - feeScaled;
    grossAmount = fromScaled(grossScaled);
    netAmount = fromScaled(netScaled);

    if (netScaled < 0n) {
      errors.push('Withholding tax + fees exceed the gross dividend.');
    }
  }

  const now = new Date().toISOString();
  const normalized = {
    id: editId || input.id || generateDividendId(),
    instrumentId: inst?.id || instrumentId,
    symbol: inst?.symbol || '',
    instrumentName: inst?.name || '',
    shares,
    perShare,
    grossAmount,
    withholdingTax,
    fee,
    netAmount,
    currency,
    exDate,
    recordDate,
    payDate,
    status,
    source: input.source || 'MANUAL',
    notes: String(input.notes || '').trim(),
    createdAt: input.createdAt || now,
    updatedAt: now
  };

  return {
    valid: errors.length === 0,
    errors,
    normalized
  };
}

export function computeDividendSummary({ dividends = [], instruments = [], fxState = null, reportingCurrency = 'USD' }) {
  const targetCcy = String(reportingCurrency || 'USD').toUpperCase();
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const currentYear = String(new Date().getUTCFullYear());

  let totalPaidBase = 0;
  let currentYearPaidBase = 0;
  let announcedBase = 0;
  let expectedBase = 0;
  const missingFxCurrencies = new Set();

  const byCurrency = new Map();
  const byInstrument = new Map();
  const byMonth = new Map();
  const byYear = new Map();

  for (const d of dividends) {
    const net = Number(d.netAmount ?? 0);
    const ccy = String(d.currency || 'USD').toUpperCase();
    const converted = convertWithFx(net, ccy, targetCcy, fxState);

    if (converted === null) {
      missingFxCurrencies.add(ccy);
    }

    if (d.status === 'PAID') {
      if (converted !== null) {
        totalPaidBase += converted;
        if (String(d.payDate || '').startsWith(currentYear)) {
          currentYearPaidBase += converted;
        }
      }

      // By Currency (always native currency, exact)
      byCurrency.set(ccy, (byCurrency.get(ccy) || 0) + net);

      // By Instrument (in targetCcy if available)
      const inst = instMap.get(d.instrumentId);
      const label = inst ? `${inst.symbol} (${inst.exchange})` : (d.symbol || d.instrumentId);
      const prevInst = byInstrument.get(d.instrumentId) || { label, amountBase: 0, count: 0, missingFx: false };
      prevInst.count += 1;
      if (converted !== null) prevInst.amountBase += converted;
      else prevInst.missingFx = true;
      byInstrument.set(d.instrumentId, prevInst);

      // By Month & Year (YYYY-MM / YYYY)
      const monthKey = String(d.payDate || d.exDate || '').slice(0, 7);
      const yearKey = monthKey.slice(0, 4);
      if (/^\d{4}-\d{2}$/.test(monthKey) && converted !== null) {
        byMonth.set(monthKey, (byMonth.get(monthKey) || 0) + converted);
      }
      if (/^\d{4}$/.test(yearKey) && converted !== null) {
        byYear.set(yearKey, (byYear.get(yearKey) || 0) + converted);
      }
    } else if (d.status === 'ANNOUNCED') {
      if (converted !== null) announcedBase += converted;
    } else if (d.status === 'EXPECTED') {
      if (converted !== null) expectedBase += converted;
    }
  }

  return {
    reportingCurrency: targetCcy,
    currentYear,
    totalPaidBase,
    currentYearPaidBase,
    announcedBase,
    expectedBase,
    missingFxCurrencies: Array.from(missingFxCurrencies),
    byCurrency: Array.from(byCurrency.entries()).map(([currency, amount]) => ({ currency, amount })),
    byInstrument: Array.from(byInstrument.values()).sort((a, b) => b.amountBase - a.amountBase),
    byMonth: Array.from(byMonth.entries())
      .map(([month, amountBase]) => ({ month, amountBase }))
      .sort((a, b) => b.month.localeCompare(a.month)),
    byYear: Array.from(byYear.entries())
      .map(([year, amountBase]) => ({ year, amountBase }))
      .sort((a, b) => b.year.localeCompare(a.year))
  };
}

function getStatusBadge(status) {
  if (status === 'PAID') return '<span class="badge badge-positive">PAID</span>';
  if (status === 'ANNOUNCED') return '<span class="badge badge-amber">ANNOUNCED</span>';
  return '<span class="badge badge-info">EXPECTED</span>';
}

/* ==========================================================================
   Live Dividends View Renderer
   ========================================================================== */

export function renderLiveDividendsView({
  dividends,
  instruments,
  fxState,
  filters,
  activeTab,
  settings,
  dbReady,
  statusMessage
}) {
  const ccy = settings.reportingCurrency;
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const summary = computeDividendSummary({
    dividends,
    instruments,
    fxState,
    reportingCurrency: ccy
  });

  const years = Array.from(
    new Set(dividends.map((d) => String(d.payDate || d.exDate || '').slice(0, 4)).filter((y) => /^\d{4}$/.test(y)))
  ).sort((a, b) => b.localeCompare(a));

  const visibleRows = dividends.filter((d) => {
    if (filters.status !== 'ALL' && d.status !== filters.status) return false;
    if (filters.year !== 'ALL' && !String(d.payDate || d.exDate || '').startsWith(filters.year)) return false;
    if (filters.instrumentId !== 'ALL' && d.instrumentId !== filters.instrumentId) return false;
    return true;
  });

  return `
    <div class="view-header">
      <h1 class="view-title">Dividends &amp; Cash Income (${escapeHtml(ccy)})</h1>
      <div class="view-actions">
        <button class="btn btn-outline btn-sm" type="button" id="open-fx-modal-btn">FX RATES</button>
        <button class="btn btn-primary btn-sm" type="button" id="open-add-dividend-btn" ${!dbReady ? 'disabled' : ''}>
          + RECORD DIVIDEND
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

    ${
      summary.missingFxCurrencies.length > 0
        ? `<div class="notice-box notice-amber">
             <span>
               <strong>Incomplete FX Conversion (${escapeHtml(ccy)}):</strong> Missing FX rate(s) for <code>${escapeHtml(summary.missingFxCurrencies.join(', '))}</code>. Native currency totals remain exact; converted totals exclude unrated currencies.
             </span>
             <button class="btn btn-xs btn-primary" type="button" id="banner-set-fx-btn">SET FX RATES</button>
           </div>`
        : ''
    }

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label"><span>TOTAL PAID DIVIDENDS</span><span class="badge badge-positive">RECEIVED CASH</span></div>
        <div class="kpi-value text-positive">${escapeHtml(formatMoneyPref(summary.totalPaidBase, ccy, settings))}</div>
        <div class="kpi-sub">Cumulative net cash received</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>${escapeHtml(summary.currentYear)} YTD PAID</span><span>ANNUAL</span></div>
        <div class="kpi-value text-positive">${escapeHtml(formatMoneyPref(summary.currentYearPaidBase, ccy, settings))}</div>
        <div class="kpi-sub">Paid in ${escapeHtml(summary.currentYear)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>ANNOUNCED PAYOUTS</span><span>EXCL. FROM CASH</span></div>
        <div class="kpi-value text-amber">${escapeHtml(formatMoneyPref(summary.announcedBase, ccy, settings))}</div>
        <div class="kpi-sub">${dividends.filter((d) => d.status === 'ANNOUNCED').length} announced record(s)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>EXPECTED / PROJECTED</span><span>EXCL. FROM CASH</span></div>
        <div class="kpi-value">${escapeHtml(formatMoneyPref(summary.expectedBase, ccy, settings))}</div>
        <div class="kpi-sub">${dividends.filter((d) => d.status === 'EXPECTED').length} expected record(s)</div>
      </div>
    </section>

    <div class="group-tabs" role="tablist" aria-label="Dividend Views">
      <button type="button" class="group-tab ${activeTab === 'log' ? 'is-active' : ''}" data-div-tab="log">
        DIVIDEND LOG (${dividends.length})
      </button>
      <button type="button" class="group-tab ${activeTab === 'calendar' ? 'is-active' : ''}" data-div-tab="calendar">
        DIVIDEND CALENDAR
      </button>
      <button type="button" class="group-tab ${activeTab === 'breakdown' ? 'is-active' : ''}" data-div-tab="breakdown">
        INCOME BREAKDOWNS (MONTHLY / ANNUAL / ASSET)
      </button>
    </div>

    ${
      activeTab === 'calendar'
        ? renderDividendCalendarPanel(dividends, instMap, settings)
        : activeTab === 'breakdown'
          ? renderDividendBreakdownsPanel(summary, ccy, settings)
          : renderDividendLogPanel({
              dividends,
              visibleRows,
              instruments,
              instMap,
              years,
              filters,
              settings
            })
    }
  `;
}

function renderDividendLogPanel({ dividends, visibleRows, instruments, instMap, years, filters, settings }) {
  return `
    <div class="panel">
      <div class="panel-header">
        <div class="filter-toolbar" style="width:100%;">
          <select id="div-filter-status" class="terminal-select" aria-label="Filter by dividend status">
            <option value="ALL" ${filters.status === 'ALL' ? 'selected' : ''}>STATUS: ALL</option>
            ${DIVIDEND_STATUSES.map((s) => `<option value="${s}" ${filters.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
          <select id="div-filter-year" class="terminal-select" aria-label="Filter by year">
            <option value="ALL" ${filters.year === 'ALL' ? 'selected' : ''}>YEAR: ALL</option>
            ${years.map((y) => `<option value="${y}" ${filters.year === y ? 'selected' : ''}>${y}</option>`).join('')}
          </select>
          <select id="div-filter-instrument" class="terminal-select" aria-label="Filter by instrument">
            <option value="ALL" ${filters.instrumentId === 'ALL' ? 'selected' : ''}>INSTRUMENT: ALL</option>
            ${instruments
              .map((i) => `<option value="${escapeHtml(i.id)}" ${filters.instrumentId === i.id ? 'selected' : ''}>${escapeHtml(i.symbol)} (${escapeHtml(i.exchange)})</option>`)
              .join('')}
          </select>
        </div>
      </div>

      ${
        dividends.length === 0
          ? `
        <div class="panel-body">
          <div class="empty-state">
            <div class="empty-state-icon">06</div>
            <h3 class="empty-state-title">No Dividend Records Entered Yet</h3>
            <p class="empty-state-desc">
              Manually record dividend payouts (gross, withholding tax, fees, net amount, ex-date, and payment date). Paid dividends automatically contribute to Total Return in your Dashboard and Portfolio while Announced/Expected dividends remain separated on your calendar.
            </p>
            <div class="view-actions">
              <button class="btn btn-primary btn-sm" type="button" id="empty-add-dividend-btn">+ RECORD FIRST DIVIDEND</button>
              <button class="btn btn-outline btn-sm" type="button" data-action="enable-demo">PREVIEW DEMO DATA</button>
            </div>
          </div>
        </div>
      `
          : `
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
                <th class="num">Tax + Fee</th>
                <th class="num">Net</th>
                <th>Status / Source</th>
                <th class="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                visibleRows.length === 0
                  ? `<tr><td colspan="10" class="text-muted" style="text-align:center;padding:24px;">No dividend records match the active filters.</td></tr>`
                  : visibleRows
                      .map((d) => {
                        const inst = instMap.get(d.instrumentId);
                        const taxFee = Number(d.withholdingTax || 0) + Number(d.fee || 0);
                        return `
                          <tr>
                            <td>
                              <div class="ticker-cell">
                                <span class="ticker-symbol">${escapeHtml(inst?.symbol || d.symbol || d.instrumentId)}</span>
                                <span class="ticker-exchange">${escapeHtml(inst?.name || d.instrumentName || '')} &bull; ${escapeHtml(d.currency)}</span>
                              </div>
                            </td>
                            <td class="mono">${d.exDate ? escapeHtml(formatDatePref(d.exDate, settings.dateFormat)) : '—'}</td>
                            <td class="mono">${escapeHtml(formatDatePref(d.payDate, settings.dateFormat))}</td>
                            <td class="num">${escapeHtml(formatNumberPref(d.shares, 4, settings))}</td>
                            <td class="num">${escapeHtml(formatMoneyPref(d.perShare, d.currency, settings))}</td>
                            <td class="num">${escapeHtml(formatMoneyPref(d.grossAmount, d.currency, settings))}</td>
                            <td class="num text-negative">${taxFee > 0 ? `-${escapeHtml(formatMoneyPref(taxFee, d.currency, settings))}` : '—'}</td>
                            <td class="num text-positive">${escapeHtml(formatMoneyPref(d.netAmount, d.currency, settings))}</td>
                            <td>
                              <div style="display:flex;flex-direction:column;gap:3px;align-items:flex-start;">
                                ${getStatusBadge(d.status)}
                                <span class="ticker-exchange">${escapeHtml(d.source || 'MANUAL')}</span>
                              </div>
                            </td>
                            <td class="num">
                              <div class="row-actions">
                                ${
                                  d.status !== 'PAID'
                                    ? `<button class="btn btn-xs btn-primary" type="button" data-mark-paid-id="${escapeHtml(d.id)}" title="Mark as Paid">PAID</button>`
                                    : ''
                                }
                                <button class="btn btn-xs btn-outline" type="button" data-edit-div-id="${escapeHtml(d.id)}">EDIT</button>
                                <button class="btn btn-xs btn-danger-outline" type="button" data-delete-div-id="${escapeHtml(d.id)}">DEL</button>
                              </div>
                            </td>
                          </tr>
                        `;
                      })
                      .join('')
              }
            </tbody>
          </table>
        </div>
      `
      }
    </div>
  `;
}

function renderDividendCalendarPanel(dividends, instMap, settings) {
  const upcoming = dividends
    .filter((d) => d.status !== 'PAID')
    .sort((a, b) => String(a.payDate || '').localeCompare(String(b.payDate || '')));

  const recentPaid = dividends
    .filter((d) => d.status === 'PAID')
    .sort((a, b) => String(b.payDate || '').localeCompare(String(a.payDate || '')))
    .slice(0, 12);

  return `
    <div class="grid-2col">
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">UPCOMING SCHEDULED PAYOUTS (${upcoming.length})</span>
            <span class="panel-subtitle">Announced &amp; Expected dividends (not counted as cash until Paid)</span>
          </div>
        </div>
        ${
          upcoming.length === 0
            ? `<div class="panel-body text-muted">No upcoming Announced or Expected dividends scheduled.</div>`
            : `<div class="panel-body-flush table-scroll">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Pay Date</th>
                       <th>Ex-Date</th>
                       <th>Instrument</th>
                       <th class="num">Est. Net</th>
                       <th>Status</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${upcoming
                       .map((d) => {
                         const inst = instMap.get(d.instrumentId);
                         return `
                         <tr>
                           <td class="mono">${escapeHtml(formatDatePref(d.payDate, settings.dateFormat))}</td>
                           <td class="mono text-muted">${d.exDate ? escapeHtml(formatDatePref(d.exDate, settings.dateFormat)) : '—'}</td>
                           <td><span class="ticker-symbol">${escapeHtml(inst?.symbol || d.symbol)}</span></td>
                           <td class="num text-amber">${escapeHtml(formatMoneyPref(d.netAmount, d.currency, settings))}</td>
                           <td>${getStatusBadge(d.status)}</td>
                         </tr>
                       `;
                       })
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
      </div>

      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">RECENTLY PAID DIVIDENDS</span>
            <span class="panel-subtitle">Confirmed cash distributions</span>
          </div>
        </div>
        ${
          recentPaid.length === 0
            ? `<div class="panel-body text-muted">No paid dividends recorded yet.</div>`
            : `<div class="panel-body-flush table-scroll">
                 <table class="data-table">
                   <thead>
                     <tr>
                       <th>Pay Date</th>
                       <th>Instrument</th>
                       <th class="num">Net Cash</th>
                       <th>Status</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${recentPaid
                       .map((d) => {
                         const inst = instMap.get(d.instrumentId);
                         return `
                         <tr>
                           <td class="mono">${escapeHtml(formatDatePref(d.payDate, settings.dateFormat))}</td>
                           <td><span class="ticker-symbol">${escapeHtml(inst?.symbol || d.symbol)}</span></td>
                           <td class="num text-positive">${escapeHtml(formatMoneyPref(d.netAmount, d.currency, settings))}</td>
                           <td>${getStatusBadge(d.status)}</td>
                         </tr>
                       `;
                       })
                       .join('')}
                   </tbody>
                 </table>
               </div>`
        }
      </div>
    </div>
  `;
}

function renderDividendBreakdownsPanel(summary, ccy, settings) {
  const maxMonth = Math.max(1, ...summary.byMonth.map((m) => m.amountBase));

  return `
    <div class="grid-2col">
      <div class="panel">
        <div class="panel-header">
          <span class="panel-title">MONTHLY PAID INCOME (${escapeHtml(ccy)})</span>
        </div>
        <div class="panel-body">
          ${
            summary.byMonth.length === 0
              ? '<div class="text-muted">No paid dividends recorded yet.</div>'
              : `<div class="allocation-bar-list">
                   ${summary.byMonth
                     .slice(0, 12)
                     .map(
                       (m) => `
                     <div class="allocation-bar-item">
                       <div class="allocation-bar-head">
                         <span class="mono">${escapeHtml(m.month)}</span>
                         <span class="mono text-positive">${escapeHtml(formatMoneyPref(m.amountBase, ccy, settings))}</span>
                       </div>
                       <div class="allocation-bar-track">
                         <div class="allocation-bar-fill" style="width:${((m.amountBase / maxMonth) * 100).toFixed(1)}%; background-color: var(--color-positive);"></div>
                       </div>
                     </div>
                   `
                     )
                     .join('')}
                 </div>`
          }
        </div>
      </div>

      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel">
          <div class="panel-header"><span class="panel-title">ANNUAL PAID INCOME (${escapeHtml(ccy)})</span></div>
          <div class="panel-body">
            ${
              summary.byYear.length === 0
                ? '<div class="text-muted">No annual totals yet.</div>'
                : `<div class="kv-list">
                     ${summary.byYear
                       .map(
                         (y) => `
                       <div class="kv-row">
                         <span class="kv-key mono">${escapeHtml(y.year)}</span>
                         <span class="kv-val text-positive">${escapeHtml(formatMoneyPref(y.amountBase, ccy, settings))}</span>
                       </div>
                     `
                       )
                       .join('')}
                   </div>`
            }
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><span class="panel-title">BY INSTRUMENT &amp; BY CURRENCY</span></div>
          <div class="panel-body">
            <div class="sidebar-section-label" style="padding:0 0 6px 0;">NATIVE CURRENCIES (PAID)</div>
            <div class="kv-list" style="margin-bottom:14px;">
              ${
                summary.byCurrency.length === 0
                  ? '<div class="text-muted">None</div>'
                  : summary.byCurrency
                      .map(
                        (c) => `
                      <div class="kv-row">
                        <span class="kv-key mono">${escapeHtml(c.currency)}</span>
                        <span class="kv-val text-positive">${escapeHtml(formatMoneyPref(c.amount, c.currency, settings))}</span>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>

            <div class="sidebar-section-label" style="padding:0 0 6px 0;">BY INSTRUMENT (${escapeHtml(ccy)})</div>
            <div class="kv-list">
              ${
                summary.byInstrument.length === 0
                  ? '<div class="text-muted">None</div>'
                  : summary.byInstrument
                      .map(
                        (item) => `
                      <div class="kv-row">
                        <span class="kv-key">${escapeHtml(item.label)} (${item.count})</span>
                        <span class="kv-val text-positive">${escapeHtml(formatMoneyPref(item.amountBase, ccy, settings))}</span>
                      </div>
                    `
                      )
                      .join('')
              }
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   Modal Renderer: Add / Edit Dividend
   ========================================================================== */

export function renderDividendModal(modalState, instruments, holdings = []) {
  if (!modalState || !modalState.open) return '';
  const draft = modalState.draft || {};
  const isEdit = modalState.mode === 'edit';
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const holdingMap = new Map(holdings.map((h) => [h.instrumentId, h.quantity]));

  const selectedInst = draft.instrumentId ? instMap.get(draft.instrumentId) : null;
  const activeCurrency = draft.currency || selectedInst?.currency || 'USD';
  const defaultShares =
    draft.shares !== undefined && draft.shares !== ''
      ? draft.shares
      : (selectedInst && holdingMap.get(selectedInst.id)) || '';

  const previewShares = Number(defaultShares) || 0;
  const previewPerShare = Number(draft.perShare) || 0;
  const previewGross = previewShares * previewPerShare;
  const previewTax = Number(draft.withholdingTax) || 0;
  const previewFee = Number(draft.fee) || 0;
  const previewNet = previewGross - previewTax - previewFee;

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-header">
          <div>
            <h2 class="panel-title" id="modal-title">${isEdit ? 'EDIT DIVIDEND RECORD' : 'RECORD DIVIDEND PAYMENT'}</h2>
            <span class="panel-subtitle">Net cash = (Eligible Shares &times; Per Share) &minus; Withholding Tax &minus; Fees</span>
          </div>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">&times;</button>
        </div>

        <div class="modal-body">
          ${
            instruments.length === 0
              ? `<div class="notice-box notice-amber" style="margin-bottom:12px;">
                   <span>Add the paying stock or ETF to <strong>02 Watchlist</strong> first before recording a dividend.</span>
                   <button type="button" class="btn btn-xs btn-outline" id="tx-goto-watchlist-btn">ADD INSTRUMENT</button>
                 </div>`
              : ''
          }

          ${
            modalState.errors?.length
              ? `<div class="import-preview is-error" style="margin-bottom:12px;">
                   <ul class="validation-list">${modalState.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
                 </div>`
              : ''
          }

          <form id="dividend-form" class="settings-form">
            <div class="form-grid">
              <div class="form-field form-field-full">
                <label class="form-label" for="div-instrument">Instrument *</label>
                <select id="div-instrument" name="instrumentId" class="terminal-select" required>
                  <option value="">-- Select Watchlist Instrument --</option>
                  ${instruments
                    .map(
                      (i) =>
                        `<option value="${escapeHtml(i.id)}" ${draft.instrumentId === i.id ? 'selected' : ''}>${escapeHtml(i.symbol)} — ${escapeHtml(i.name)} (${escapeHtml(i.exchange)} • ${escapeHtml(i.currency)})</option>`
                    )
                    .join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="div-status">Dividend Status *</label>
                <select id="div-status" name="status" class="terminal-select">
                  ${DIVIDEND_STATUSES.map((s) => `<option value="${s}" ${draft.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="div-currency">Payment Currency *</label>
                <select id="div-currency" name="currency" class="terminal-select">
                  ${SUPPORTED_CURRENCIES.map((c) => `<option value="${c}" ${activeCurrency === c ? 'selected' : ''}>${c}</option>`).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="div-shares">Eligible Shares *</label>
                <input id="div-shares" name="shares" type="number" step="any" min="0.00000001" class="terminal-input" required value="${escapeHtml(defaultShares)}" placeholder="e.g., 25" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-per-share">Dividend Per Share (${escapeHtml(activeCurrency)}) *</label>
                <input id="div-per-share" name="perShare" type="number" step="any" min="0.00000001" class="terminal-input" required value="${draft.perShare ?? ''}" placeholder="e.g., 0.25" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-tax">Withholding Tax (${escapeHtml(activeCurrency)})</label>
                <input id="div-tax" name="withholdingTax" type="number" step="any" min="0" class="terminal-input" value="${draft.withholdingTax ?? 0}" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-fee">Collection Fee (${escapeHtml(activeCurrency)})</label>
                <input id="div-fee" name="fee" type="number" step="any" min="0" class="terminal-input" value="${draft.fee ?? 0}" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-ex-date">Ex-Dividend Date</label>
                <input id="div-ex-date" name="exDate" type="date" class="terminal-input" value="${escapeHtml(draft.exDate || '')}" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-record-date">Record Date (Optional)</label>
                <input id="div-record-date" name="recordDate" type="date" class="terminal-input" value="${escapeHtml(draft.recordDate || '')}" />
              </div>

              <div class="form-field">
                <label class="form-label" for="div-pay-date">Payment Date *</label>
                <input id="div-pay-date" name="payDate" type="date" class="terminal-input" required value="${escapeHtml(draft.payDate || new Date().toISOString().slice(0, 10))}" />
              </div>

              <div class="form-field">
                <label class="form-label">Calculated Net Preview</label>
                <div class="terminal-input mono" id="div-net-preview" readonly>
                  Gross: ${previewGross.toFixed(2)} &rarr; Net: ${previewNet.toFixed(2)} ${escapeHtml(activeCurrency)}
                </div>
              </div>

              <div class="form-field form-field-full">
                <label class="form-label" for="div-notes">Notes (Optional)</label>
                <input id="div-notes" name="notes" type="text" maxlength="200" class="terminal-input" value="${escapeHtml(draft.notes || '')}" placeholder="Quarterly payout, DRIP, or tax treaty note" />
              </div>
            </div>

            <div class="form-actions">
              <button type="button" class="btn btn-outline" id="modal-cancel-btn">CANCEL</button>
              <button type="submit" class="btn btn-primary">${isEdit ? 'UPDATE DIVIDEND' : 'SAVE DIVIDEND'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
}
