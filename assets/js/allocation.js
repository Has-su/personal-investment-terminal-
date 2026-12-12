/**
 * Interactive Asset Allocation Module
 * Supports 7 dimensions: instrument, country, exchange, sector, industry, currency, assetType.
 * Explicitly separates ETF holdings from underlying constituents (never double-counts).
 * Supports market-value basis and cost-basis fallback when quotes are missing.
 */

import { ALLOCATION_PALETTE, renderDonutChartSvg } from './charts.js';
import { ASSET_TYPES } from './instruments.js';
import { formatMoneyPref } from './settings.js';

export const ALLOCATION_DIMENSIONS = [
  { id: 'instrument', label: 'Instrument' },
  { id: 'assetType', label: 'Asset Type' },
  { id: 'currency', label: 'Currency' },
  { id: 'country', label: 'Country' },
  { id: 'exchange', label: 'Exchange' },
  { id: 'sector', label: 'Sector' },
  { id: 'industry', label: 'Industry' }
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeAllocationBreakdown({
  holdings = [],
  dimension = 'assetType',
  valuationBasis = 'market',
  assetTypeFilter = 'ALL',
  sortBy = 'value_desc'
}) {
  const filteredHoldings =
    assetTypeFilter === 'ALL'
      ? holdings
      : holdings.filter((h) => h.instrument?.assetType === assetTypeFilter);

  const buckets = new Map();
  let totalIncludedValue = 0;
  let excludedCount = 0;

  for (const h of filteredHoldings) {
    const val = valuationBasis === 'cost' ? h.costBasisBase : h.marketValueBase;
    if (val === null || val === undefined || !Number.isFinite(Number(val))) {
      excludedCount += 1;
      continue;
    }

    let keyLabel = 'Unclassified';
    if (dimension === 'instrument') {
      keyLabel = `${h.instrument.symbol} (${h.instrument.exchange})`;
    } else {
      keyLabel = h.instrument?.[dimension] || 'Unclassified';
    }

    const prev = buckets.get(keyLabel) || { label: keyLabel, value: 0, count: 0 };
    prev.value += Number(val);
    prev.count += 1;
    buckets.set(keyLabel, prev);
    totalIncludedValue += Number(val);
  }

  const items = Array.from(buckets.values()).map((b) => ({
    ...b,
    pct: totalIncludedValue > 0 ? (b.value / totalIncludedValue) * 100 : 0
  }));

  items.sort((a, b) => {
    if (sortBy === 'label_asc') return a.label.localeCompare(b.label);
    if (sortBy === 'value_asc') return a.value - b.value;
    return b.value - a.value;
  });

  return {
    items,
    totalIncludedValue,
    excludedCount,
    filteredCount: filteredHoldings.length
  };
}

export function renderAllocationModuleView({
  holdings,
  reportingCurrency,
  controls,
  settings,
  isDemo = false
}) {
  if (!holdings || holdings.length === 0) {
    return `
      <div class="view-header">
        <h1 class="view-title">Asset Allocation</h1>
      </div>
      <div class="panel">
        <div class="panel-body">
          <div class="empty-state">
            <div class="empty-state-icon">07</div>
            <h3 class="empty-state-title">No Holdings Available for Allocation Analysis</h3>
            <p class="empty-state-desc">
              Record BUY transactions in Module 04 (or enable Demo Mode) to analyze portfolio exposure across instruments, countries, exchanges, sectors, industries, currencies, and asset types.
            </p>
            <div class="view-actions">
              <button class="btn btn-outline btn-sm" type="button" data-nav="transactions">RECORD TRANSACTIONS</button>
              <button class="btn btn-primary btn-sm" type="button" data-action="enable-demo">PREVIEW DEMO DATA</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  const breakdown = computeAllocationBreakdown({
    holdings,
    dimension: controls.dimension,
    valuationBasis: controls.basis,
    assetTypeFilter: controls.assetTypeFilter,
    sortBy: controls.sortBy
  });

  const activeDimLabel =
    ALLOCATION_DIMENSIONS.find((d) => d.id === controls.dimension)?.label || 'Asset Type';

  const hasEtf = holdings.some((h) => h.instrument?.assetType === 'ETF');

  return `
    <div class="view-header">
      <h1 class="view-title">Asset Allocation (${escapeHtml(reportingCurrency)})</h1>
      <div class="view-actions">
        ${isDemo ? '<span class="badge badge-amber">DEMO DATA</span>' : ''}
        <span class="badge badge-info">ETF LOOK-THROUGH: UNAVAILABLE (NO DOUBLE-COUNTING)</span>
      </div>
    </div>

    ${
      hasEtf
        ? `<div class="notice-box">
             <span>
               <strong>ETF Constituent Rule:</strong> ETFs are treated strictly as direct ETF holdings (e.g., <code>ETF</code> asset type). Underlying ETF constituent look-through is unavailable and never double-counted alongside direct stock holdings.
             </span>
           </div>`
        : ''
    }

    ${
      breakdown.excludedCount > 0
        ? `<div class="notice-box notice-amber">
             <span>
               <strong>Incomplete ${controls.basis === 'cost' ? 'Cost' : 'Market'} Valuation:</strong> ${breakdown.excludedCount} holding(s) lack a price or FX rate to ${escapeHtml(reportingCurrency)} and are excluded from this chart. Switch Basis to <strong>Cost Basis</strong> or update missing prices/FX.
             </span>
           </div>`
        : ''
    }

    <!-- Interactive Dimension Tabs & Filters -->
    <div class="panel">
      <div class="panel-header">
        <div class="group-tabs" role="tablist" aria-label="Allocation Dimension">
          ${ALLOCATION_DIMENSIONS.map(
            (d) => `
            <button
              type="button"
              class="group-tab ${controls.dimension === d.id ? 'is-active' : ''}"
              data-alloc-dim="${d.id}"
            >
              ${escapeHtml(d.label.toUpperCase())}
            </button>
          `
          ).join('')}
        </div>

        <div class="filter-toolbar">
          <select id="alloc-basis-select" class="terminal-select" aria-label="Allocation valuation basis">
            <option value="market" ${controls.basis === 'market' ? 'selected' : ''}>BASIS: MARKET VALUE</option>
            <option value="cost" ${controls.basis === 'cost' ? 'selected' : ''}>BASIS: COST BASIS</option>
          </select>
          <select id="alloc-type-filter" class="terminal-select" aria-label="Filter by asset type">
            <option value="ALL" ${controls.assetTypeFilter === 'ALL' ? 'selected' : ''}>TYPE: ALL</option>
            ${ASSET_TYPES.map(
              (t) => `<option value="${escapeHtml(t)}" ${controls.assetTypeFilter === t ? 'selected' : ''}>${escapeHtml(t.toUpperCase())}</option>`
            ).join('')}
          </select>
          <select id="alloc-sort-select" class="terminal-select" aria-label="Sort allocation table">
            <option value="value_desc" ${controls.sortBy === 'value_desc' ? 'selected' : ''}>SORT: WEIGHT (HIGH-LOW)</option>
            <option value="value_asc" ${controls.sortBy === 'value_asc' ? 'selected' : ''}>SORT: WEIGHT (LOW-HIGH)</option>
            <option value="label_asc" ${controls.sortBy === 'label_asc' ? 'selected' : ''}>SORT: NAME (A-Z)</option>
          </select>
        </div>
      </div>

      <div class="panel-body">
        <div class="grid-2col" style="align-items:center;">
          <div>
            ${renderDonutChartSvg(breakdown.items, {
              centerLabel: activeDimLabel.toUpperCase(),
              centerValue: formatMoneyPref(breakdown.totalIncludedValue, reportingCurrency, settings),
              currency: reportingCurrency,
              settings
            })}
          </div>

          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${escapeHtml(activeDimLabel)}</th>
                  <th class="num">Positions</th>
                  <th class="num">${controls.basis === 'cost' ? 'Cost' : 'Market Value'} (${escapeHtml(reportingCurrency)})</th>
                  <th class="num">Weight %</th>
                </tr>
              </thead>
              <tbody>
                ${
                  breakdown.items.length === 0
                    ? `<tr><td colspan="4" class="text-muted" style="text-align:center;padding:24px;">No valued positions available for this selection.</td></tr>`
                    : breakdown.items
                        .map(
                          (item, idx) => `
                      <tr>
                        <td>
                          <span class="legend-swatch" style="background:${ALLOCATION_PALETTE[idx % ALLOCATION_PALETTE.length]};"></span>
                          <span>${escapeHtml(item.label)}</span>
                        </td>
                        <td class="num">${item.count}</td>
                        <td class="num">${escapeHtml(formatMoneyPref(item.value, reportingCurrency, settings))}</td>
                        <td class="num text-amber">${item.pct.toFixed(2)}%</td>
                      </tr>
                    `
                        )
                        .join('')
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `;
}
