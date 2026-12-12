/**
 * Watchlist Groups, Filtering, Sorting & Interactive UI Renderer
 * Manages personal IndexedDB watchlists and global instrument metadata + Explorer OHLC view.
 */

import { deleteRecord, getAll, putRecord } from './storage.js';
import {
  ASSET_TYPES,
  DATA_STATUS_LABELS,
  GLOBAL_EXCHANGES,
  PROVIDER_OPTIONS,
  searchReferenceCatalog
} from './instruments.js';
import { formatDatePref, formatMoneyPref } from './settings.js';
import { getFreshnessStatus } from './market-data.js';
import { renderRangeButtons } from './analytics.js';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugGroupId(name) {
  return `WL:${String(name || 'CORE')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')}`;
}

export async function ensureDefaultWatchlistGroup(defaultName = 'Core Global') {
  const groups = await getAll('watchlists');
  if (groups.length > 0) {
    return groups.sort((a, b) => a.name.localeCompare(b.name));
  }
  const initial = {
    id: slugGroupId(defaultName),
    name: defaultName,
    createdAt: new Date().toISOString()
  };
  await putRecord('watchlists', initial);
  return [initial];
}

export async function getAllWatchlistGroups() {
  const groups = await getAll('watchlists');
  return groups.sort((a, b) => a.name.localeCompare(b.name));
}

export async function createWatchlistGroup(name) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Watchlist group name cannot be empty.');
  const record = {
    id: slugGroupId(cleanName),
    name: cleanName,
    createdAt: new Date().toISOString()
  };
  await putRecord('watchlists', record);
  return record;
}

export async function deleteWatchlistGroup(id) {
  return deleteRecord('watchlists', id);
}

export function filterAndSortInstruments(instruments, filters) {
  const query = String(filters.search || '').trim().toLowerCase();
  const group = filters.group || 'ALL';
  const assetType = filters.assetType || 'ALL';
  const country = filters.country || 'ALL';
  const exchange = filters.exchange || 'ALL';
  const favoritesOnly = Boolean(filters.favoritesOnly);
  const sortBy = filters.sortBy || 'favorite_symbol';

  const filtered = instruments.filter((inst) => {
    if (group !== 'ALL' && inst.watchlistGroup !== group) return false;
    if (assetType !== 'ALL' && inst.assetType !== assetType) return false;
    if (country !== 'ALL' && inst.country !== country) return false;
    if (exchange !== 'ALL' && inst.exchange !== exchange) return false;
    if (favoritesOnly && !inst.favorite) return false;

    if (query) {
      const haystack = [
        inst.symbol,
        inst.name,
        inst.exchange,
        inst.mic,
        inst.country,
        inst.isin,
        inst.providerSymbol
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return filtered.sort((a, b) => {
    switch (sortBy) {
      case 'symbol_asc':
        return a.symbol.localeCompare(b.symbol);
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'price_desc':
        return (b.price ?? -Infinity) - (a.price ?? -Infinity);
      case 'perf_desc':
        return (b.changePercent ?? -Infinity) - (a.changePercent ?? -Infinity);
      case 'perf_asc':
        return (a.changePercent ?? Infinity) - (b.changePercent ?? Infinity);
      case 'market_asc':
        return `${a.country}:${a.exchange}`.localeCompare(`${b.country}:${b.exchange}`);
      case 'favorite_symbol':
      default:
        if (Boolean(b.favorite) !== Boolean(a.favorite)) {
          return b.favorite ? 1 : -1;
        }
        return a.symbol.localeCompare(b.symbol);
    }
  });
}

function formatStatusBadge(inst) {
  const status = inst.dataStatus || 'untracked';
  const label = DATA_STATUS_LABELS[status] || status.toUpperCase();
  if (status === 'live' || status === 'cached') {
    const fresh = getFreshnessStatus(inst.lastUpdated);
    const toneClass =
      fresh.tone === 'positive'
        ? 'badge-positive'
        : fresh.tone === 'amber'
          ? 'badge-amber'
          : 'badge-negative';
    return `<span class="badge ${toneClass}">${escapeHtml(label)} • ${escapeHtml(fresh.label)}</span>`;
  }
  if (status === 'manual') {
    return `<span class="badge badge-amber">${escapeHtml(label)}</span>`;
  }
  if (status === 'unsupported') {
    return `<span class="badge badge-negative">${escapeHtml(label)}</span>`;
  }
  return `<span class="badge badge-neutral">${escapeHtml(label)}</span>`;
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

function formatTs(iso, settings) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${formatDatePref(iso, settings.dateFormat)} ${d.toISOString().slice(11, 16)}Z`;
}

/* ==========================================================================
   Live Watchlist View Renderer
   ========================================================================== */

export function renderLiveWatchlistView({
  instruments,
  watchlistGroups,
  filters,
  settings,
  dbReady,
  statusMessage
}) {
  const groupNames = Array.from(
    new Set([
      ...watchlistGroups.map((g) => g.name),
      ...instruments.map((i) => i.watchlistGroup).filter(Boolean)
    ])
  ).sort();

  const countries = Array.from(new Set(instruments.map((i) => i.country).filter(Boolean))).sort();
  const exchanges = Array.from(new Set(instruments.map((i) => i.exchange).filter(Boolean))).sort();
  const visibleRows = filterAndSortInstruments(instruments, filters);

  const syncLabel =
    filters.group !== 'ALL'
      ? `SYNC GROUP (${visibleRows.length})`
      : instruments.length > 8
        ? 'SYNC NEXT 8 QUOTES'
        : 'SYNC QUOTES';

  return `
    <div class="view-header">
      <h1 class="view-title">Global Instrument Watchlist</h1>
      <div class="view-actions">
        <button class="btn btn-outline btn-sm" type="button" id="sync-watchlist-quotes-btn" ${!dbReady || visibleRows.length === 0 ? 'disabled' : ''} title="Syncs up to 8 uncached quotes per click to stay within Twelve Data's 8/min free allowance">
          ${escapeHtml(syncLabel)}
        </button>
        <button class="btn btn-outline btn-sm" type="button" id="manage-groups-btn" ${!dbReady ? 'disabled' : ''}>
          + NEW GROUP
        </button>
        <button class="btn btn-primary btn-sm" type="button" id="open-add-instrument-btn" ${!dbReady ? 'disabled' : ''}>
          + ADD INSTRUMENT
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

    <!-- Watchlist Group Tabs -->
    <div class="group-tabs" role="tablist" aria-label="Watchlist Groups">
      <button
        type="button"
        class="group-tab ${filters.group === 'ALL' ? 'is-active' : ''}"
        data-wl-group="ALL"
      >
        ALL (${instruments.length})
      </button>
      ${groupNames
        .map((name) => {
          const count = instruments.filter((i) => i.watchlistGroup === name).length;
          return `
            <button
              type="button"
              class="group-tab ${filters.group === name ? 'is-active' : ''}"
              data-wl-group="${escapeHtml(name)}"
            >
              ${escapeHtml(name)} (${count})
            </button>
          `;
        })
        .join('')}
      <button
        type="button"
        class="group-tab ${filters.favoritesOnly ? 'is-active' : ''}"
        id="wl-favorites-toggle"
      >
        &#9733; FAVORITES (${instruments.filter((i) => i.favorite).length})
      </button>
    </div>

    <!-- Search, Filter & Sort Toolbar -->
    <div class="panel">
      <div class="panel-header">
        <div class="filter-toolbar" style="width:100%;">
          <input
            id="wl-search-input"
            class="terminal-input"
            type="search"
            placeholder="Search ticker, name, exchange, ISIN..."
            value="${escapeHtml(filters.search)}"
            style="min-width:220px; flex:1;"
          />
          <select id="wl-filter-type" class="terminal-select" aria-label="Filter by asset type">
            <option value="ALL" ${filters.assetType === 'ALL' ? 'selected' : ''}>TYPE: ALL</option>
            ${ASSET_TYPES.map(
              (t) => `<option value="${escapeHtml(t)}" ${filters.assetType === t ? 'selected' : ''}>${escapeHtml(t.toUpperCase())}</option>`
            ).join('')}
          </select>
          <select id="wl-filter-country" class="terminal-select" aria-label="Filter by country">
            <option value="ALL" ${filters.country === 'ALL' ? 'selected' : ''}>COUNTRY: ALL</option>
            ${countries.map(
              (c) => `<option value="${escapeHtml(c)}" ${filters.country === c ? 'selected' : ''}>${escapeHtml(c)}</option>`
            ).join('')}
          </select>
          <select id="wl-filter-exchange" class="terminal-select" aria-label="Filter by exchange">
            <option value="ALL" ${filters.exchange === 'ALL' ? 'selected' : ''}>EXCHANGE: ALL</option>
            ${exchanges.map(
              (ex) => `<option value="${escapeHtml(ex)}" ${filters.exchange === ex ? 'selected' : ''}>${escapeHtml(ex)}</option>`
            ).join('')}
          </select>
          <select id="wl-sort-select" class="terminal-select" aria-label="Sort watchlist">
            <option value="favorite_symbol" ${filters.sortBy === 'favorite_symbol' ? 'selected' : ''}>SORT: FAVORITES &amp; SYMBOL</option>
            <option value="symbol_asc" ${filters.sortBy === 'symbol_asc' ? 'selected' : ''}>SORT: SYMBOL (A-Z)</option>
            <option value="name_asc" ${filters.sortBy === 'name_asc' ? 'selected' : ''}>SORT: NAME (A-Z)</option>
            <option value="price_desc" ${filters.sortBy === 'price_desc' ? 'selected' : ''}>SORT: PRICE (HIGH-LOW)</option>
            <option value="perf_desc" ${filters.sortBy === 'perf_desc' ? 'selected' : ''}>SORT: 1D % (HIGH-LOW)</option>
            <option value="perf_asc" ${filters.sortBy === 'perf_asc' ? 'selected' : ''}>SORT: 1D % (LOW-HIGH)</option>
            <option value="market_asc" ${filters.sortBy === 'market_asc' ? 'selected' : ''}>SORT: MARKET / EXCHANGE</option>
          </select>
        </div>
      </div>

      ${
        instruments.length === 0
          ? `
        <div class="panel-body">
          <div class="empty-state">
            <div class="empty-state-icon">02</div>
            <h3 class="empty-state-title">Your Global Watchlist Is Empty</h3>
            <p class="empty-state-desc">
              Add stocks or ETFs from the built-in Global Reference Directory (AAPL, MSFT, VOO, VWCE, IWDA, ASML, 7203, etc.) or enter any custom ticker and exchange worldwide.
            </p>
            <div class="view-actions">
              <button class="btn btn-primary btn-sm" type="button" id="empty-add-instrument-btn">+ ADD FIRST INSTRUMENT</button>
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
                <th>Fav</th>
                <th>Symbol / Group</th>
                <th>Name</th>
                <th>Exchange (MIC)</th>
                <th>Country</th>
                <th>Type</th>
                <th class="num">Last Price</th>
                <th>CCY</th>
                <th class="num">1D Chg</th>
                <th class="num">1D %</th>
                <th>Updated</th>
                <th>Provider / Status</th>
                <th class="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                visibleRows.length === 0
                  ? `<tr><td colspan="13" class="text-muted" style="text-align:center;padding:24px;">No tracked instruments match the active filters.</td></tr>`
                  : visibleRows
                      .map(
                        (inst) => `
                    <tr>
                      <td>
                        <button
                          type="button"
                          class="star-btn ${inst.favorite ? 'is-fav' : ''}"
                          data-fav-id="${escapeHtml(inst.id)}"
                          title="Toggle favorite"
                          aria-label="Toggle favorite for ${escapeHtml(inst.symbol)}"
                        >
                          ${inst.favorite ? '&#9733;' : '&#9734;'}
                        </button>
                      </td>
                      <td>
                        <div class="ticker-cell">
                          <span class="ticker-symbol">${escapeHtml(inst.symbol)}</span>
                          <span class="ticker-exchange">${escapeHtml(inst.watchlistGroup || 'Core Global')}</span>
                        </div>
                      </td>
                      <td>
                        <div>${escapeHtml(inst.name)}</div>
                        ${inst.isin ? `<div class="ticker-exchange">${escapeHtml(inst.isin)}</div>` : ''}
                      </td>
                      <td class="mono">${escapeHtml(inst.exchange)}${inst.mic ? ` (${escapeHtml(inst.mic)})` : ''}</td>
                      <td>${escapeHtml(inst.country)}</td>
                      <td><span class="badge badge-neutral">${escapeHtml(inst.assetType)}</span></td>
                      <td class="num">${inst.price !== null && inst.price !== undefined ? escapeHtml(formatMoneyPref(inst.price, inst.currency, settings)) : '<span class="text-dim">—</span>'}</td>
                      <td class="mono">${escapeHtml(inst.currency)}</td>
                      <td class="num ${signClass(inst.change)}">${inst.change !== null && inst.change !== undefined ? escapeHtml(formatMoneyPref(inst.change, inst.currency, settings, { showSign: true })) : '—'}</td>
                      <td class="num ${signClass(inst.changePercent)}">${escapeHtml(formatPct(inst.changePercent))}</td>
                      <td class="mono text-muted">${escapeHtml(formatTs(inst.lastUpdated, settings))}</td>
                      <td>
                        <div style="display:flex; flex-direction:column; gap:3px; align-items:flex-start;">
                          ${formatStatusBadge(inst)}
                          <span class="ticker-exchange">${escapeHtml(inst.provider || 'manual')}</span>
                        </div>
                      </td>
                      <td class="num">
                        <div class="row-actions">
                          <button class="btn btn-xs btn-outline" type="button" data-quote-id="${escapeHtml(inst.id)}" title="Enter or update manual quote">PRICE</button>
                          <button class="btn btn-xs btn-outline" type="button" data-edit-id="${escapeHtml(inst.id)}">EDIT</button>
                          <button class="btn btn-xs btn-danger-outline" type="button" data-delete-id="${escapeHtml(inst.id)}">DEL</button>
                        </div>
                      </td>
                    </tr>
                  `
                      )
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

/* ==========================================================================
   Modal Renderer: Add / Edit Instrument & Manual Quote Update
   ========================================================================== */

export function renderInstrumentModal(modalState, watchlistGroups) {
  if (!modalState || !modalState.open) return '';

  if (modalState.mode === 'quote') {
    const inst = modalState.instrument;
    return `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-dialog modal-sm" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div class="modal-header">
            <div>
              <h2 class="panel-title" id="modal-title">MANUAL QUOTE ENTRY — ${escapeHtml(inst.symbol)}</h2>
              <span class="panel-subtitle">${escapeHtml(inst.name)} (${escapeHtml(inst.exchange)} &bull; ${escapeHtml(inst.currency)})</span>
            </div>
            <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">&times;</button>
          </div>
          <form id="manual-quote-form" class="modal-body">
            <input type="hidden" name="id" value="${escapeHtml(inst.id)}" />
            <div class="notice-box" style="margin-bottom:12px;">
              <span>Manual prices are explicitly tagged <strong>MANUAL QUOTE</strong> with the current timestamp. Leave blank to clear.</span>
            </div>
            <div class="form-grid">
              <div class="form-field">
                <label class="form-label" for="mq-price">Last Price (${escapeHtml(inst.currency)})</label>
                <input id="mq-price" name="price" type="number" step="any" min="0" class="terminal-input" value="${inst.price ?? ''}" placeholder="e.g., 228.50" />
              </div>
              <div class="form-field">
                <label class="form-label" for="mq-prev">Previous Close (${escapeHtml(inst.currency)})</label>
                <input id="mq-prev" name="previousClose" type="number" step="any" min="0" class="terminal-input" value="${inst.previousClose ?? ''}" placeholder="Optional for 1D %" />
              </div>
            </div>
            <div class="form-actions" style="margin-top:14px;">
              <button type="button" class="btn btn-outline" id="modal-cancel-btn">CANCEL</button>
              <button type="submit" class="btn btn-primary">SAVE MANUAL QUOTE</button>
            </div>
          </form>
        </div>
      </div>
    `;
  }

  const draft = modalState.draft || {};
  const isEdit = modalState.mode === 'edit';
  const catalogMatches = !isEdit ? searchReferenceCatalog(modalState.catalogQuery) : [];
  const groupNames = Array.from(new Set(watchlistGroups.map((g) => g.name))).sort();

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-header">
          <div>
            <h2 class="panel-title" id="modal-title">${isEdit ? `EDIT INSTRUMENT — ${escapeHtml(draft.symbol)}` : 'ADD GLOBAL INSTRUMENT (STOCK / ETF)'}</h2>
            <span class="panel-subtitle">Structured identity prevents ticker collisions across global exchanges</span>
          </div>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">&times;</button>
        </div>

        <div class="modal-body">
          ${
            !isEdit
              ? `
            <div class="catalog-box">
              <div class="form-field">
                <label class="form-label" for="catalog-search-input">Quick Search Global Reference Directory (Metadata Only)</label>
                <input
                  id="catalog-search-input"
                  type="search"
                  class="terminal-input"
                  placeholder="Type ticker, name, or ISIN (e.g., AAPL, VWCE, IWDA, ASML, 7203)..."
                  value="${escapeHtml(modalState.catalogQuery || '')}"
                />
              </div>
              <div class="catalog-results">
                ${catalogMatches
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
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          ${
            modalState.errors?.length
              ? `<div class="import-preview is-error" style="margin-bottom:12px;">
                   <ul class="validation-list">${modalState.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
                 </div>`
              : ''
          }

          <form id="instrument-form" class="settings-form">
            <div class="form-grid">
              <div class="form-field">
                <label class="form-label" for="inst-symbol">Ticker Symbol *</label>
                <input id="inst-symbol" name="symbol" type="text" class="terminal-input" required value="${escapeHtml(draft.symbol || '')}" placeholder="e.g., VWCE, AAPL, 7203" ${isEdit ? 'readonly' : ''} />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-name">Instrument Name *</label>
                <input id="inst-name" name="name" type="text" class="terminal-input" required value="${escapeHtml(draft.name || '')}" placeholder="e.g., Vanguard FTSE All-World UCITS ETF" />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-exchange-preset">Exchange Preset (Optional Auto-Fill)</label>
                <select id="inst-exchange-preset" class="terminal-select" ${isEdit ? 'disabled' : ''}>
                  <option value="">-- Select Common Exchange --</option>
                  ${GLOBAL_EXCHANGES.map(
                    (ex, i) => `<option value="${i}" ${draft.exchange === ex.exchange ? 'selected' : ''}>${escapeHtml(ex.exchange)} (${escapeHtml(ex.mic)} &bull; ${escapeHtml(ex.currency)})</option>`
                  ).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-exchange">Exchange Name *</label>
                <input id="inst-exchange" name="exchange" type="text" class="terminal-input" required value="${escapeHtml(draft.exchange || '')}" placeholder="e.g., NASDAQ, XETRA, XTKS" ${isEdit ? 'readonly' : ''} />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-mic">Exchange MIC</label>
                <input id="inst-mic" name="mic" type="text" class="terminal-input" value="${escapeHtml(draft.mic || '')}" placeholder="e.g., XNAS, XETR, XTKS" ${isEdit ? 'readonly' : ''} />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-country">Country *</label>
                <input id="inst-country" name="country" type="text" class="terminal-input" required value="${escapeHtml(draft.country || '')}" placeholder="e.g., United States, Germany, Japan" ${isEdit ? 'readonly' : ''} />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-type">Asset Type *</label>
                <select id="inst-type" name="assetType" class="terminal-select">
                  ${ASSET_TYPES.map((t) => `<option value="${escapeHtml(t)}" ${draft.assetType === t ? 'selected' : ''}>${escapeHtml(t)}</option>`).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-currency">Trading Currency *</label>
                <input id="inst-currency" name="currency" type="text" maxlength="5" class="terminal-input" required value="${escapeHtml(draft.currency || 'USD')}" placeholder="USD, EUR, GBP, JPY, MAD" />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-provider">Data Provider</label>
                <select id="inst-provider" name="provider" class="terminal-select">
                  ${PROVIDER_OPTIONS.map((p) => `<option value="${escapeHtml(p.id)}" ${draft.provider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-provider-symbol">Provider-Specific Symbol</label>
                <input id="inst-provider-symbol" name="providerSymbol" type="text" class="terminal-input" value="${escapeHtml(draft.providerSymbol || '')}" placeholder="e.g., VWCE.DE, 7203.T" />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-isin">ISIN (Optional)</label>
                <input id="inst-isin" name="isin" type="text" maxlength="12" class="terminal-input" value="${escapeHtml(draft.isin || '')}" placeholder="e.g., IE00BK5BQT80" />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-group">Watchlist Group</label>
                <input id="inst-group" name="watchlistGroup" list="watchlist-group-options" class="terminal-input" value="${escapeHtml(draft.watchlistGroup || 'Core Global')}" />
                <datalist id="watchlist-group-options">
                  ${groupNames.map((g) => `<option value="${escapeHtml(g)}"></option>`).join('')}
                </datalist>
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-sector">Sector (Optional)</label>
                <input id="inst-sector" name="sector" type="text" class="terminal-input" value="${escapeHtml(draft.sector || '')}" placeholder="e.g., Information Technology" />
              </div>

              <div class="form-field">
                <label class="form-label" for="inst-industry">Industry (Optional)</label>
                <input id="inst-industry" name="industry" type="text" class="terminal-input" value="${escapeHtml(draft.industry || '')}" placeholder="e.g., Semiconductors" />
              </div>

              <div class="form-field form-field-full">
                <label class="form-label" for="inst-description">Asset Description (Optional)</label>
                <input id="inst-description" name="description" type="text" class="terminal-input" value="${escapeHtml(draft.description || '')}" placeholder="Brief summary of company or ETF index objective" />
              </div>
            </div>

            <div class="form-actions">
              <label class="radio-option">
                <input type="checkbox" name="favorite" ${draft.favorite ? 'checked' : ''} />
                <span>Mark as Favorite (&#9733;)</span>
              </label>
              <div class="view-actions">
                <button type="button" class="btn btn-outline" id="modal-cancel-btn">CANCEL</button>
                <button type="submit" class="btn btn-primary">${isEdit ? 'UPDATE INSTRUMENT' : 'SAVE TO WATCHLIST'}</button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
}

export function renderLiveExplorerView({
  instruments,
  selectedId,
  cachedHistory,
  chartType,
  range,
  showVolume,
  settings,
  statusMessage
}) {
  if (!instruments.length) {
    return null;
  }

  const selected = instruments.find((i) => i.id === selectedId) || instruments[0];
  const hasBars = Array.isArray(cachedHistory?.bars) && cachedHistory.bars.length > 0;

  return `
    <div class="view-header">
      <h1 class="view-title">Market Data &amp; Instrument Explorer</h1>
      <div class="view-actions">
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
        <button class="btn btn-primary btn-sm" type="button" id="explorer-fetch-history-btn">
          FETCH OHLC &amp; QUOTE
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

    <div class="dashboard-grid">
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title-group">
            <span class="panel-title">${escapeHtml(selected.symbol)} — ${escapeHtml(selected.name)} (${escapeHtml(selected.currency)})</span>
            <span class="panel-subtitle">Source: ${escapeHtml(cachedHistory?.provider || selected.provider || 'Manual')} &bull; ${escapeHtml(selected.exchange)}</span>
          </div>
          <div class="panel-actions">
            <select id="explorer-chart-type" class="terminal-select" aria-label="Chart Type" style="width:auto;">
              <option value="candlestick" ${chartType === 'candlestick' ? 'selected' : ''}>CANDLES</option>
              <option value="area" ${chartType === 'area' ? 'selected' : ''}>AREA</option>
              <option value="line" ${chartType === 'line' ? 'selected' : ''}>LINE</option>
            </select>
            <label class="radio-option mono" style="font-size:11px;">
              <input type="checkbox" id="explorer-volume-toggle" ${showVolume ? 'checked' : ''} />
              <span>VOL</span>
            </label>
            ${renderRangeButtons(range, 'explorer')}
          </div>
        </div>
        <div class="panel-body">
          ${
            hasBars
              ? `<div id="explorer-price-chart" class="tv-chart-canvas" style="height:340px;"></div>`
              : `<div class="chart-box">
                   <div class="empty-state" style="padding: 32px 16px;">
                     <div class="empty-state-icon">OHLC</div>
                     <div class="empty-state-title">No Cached Historical Bars for ${escapeHtml(selected.symbol)} Yet</div>
                     <div class="empty-state-desc">
                       Click <strong>FETCH OHLC &amp; QUOTE</strong> (requires an API key saved locally in Settings for <code>${escapeHtml(selected.provider)}</code>), or run the Phase 8 GitHub Actions sync to populate <code>data/market-data.json</code>. Historical bars are never fabricated.
                     </div>
                     <div class="view-actions">
                       <button class="btn btn-outline btn-sm" type="button" data-quote-id="${escapeHtml(selected.id)}">UPDATE MANUAL QUOTE</button>
                       <button class="btn btn-outline btn-sm" type="button" data-nav="settings">CONFIGURE API KEY</button>
                     </div>
                   </div>
                 </div>`
          }
        </div>
      </div>

      <div class="panel">
        <div class="panel-header">
          <span class="panel-title">STRUCTURED INSTRUMENT IDENTITY</span>
          ${formatStatusBadge(selected)}
        </div>
        <div class="panel-body">
          <div class="kv-list">
            <div class="kv-row"><span class="kv-key">Canonical ID</span><span class="kv-val">${escapeHtml(selected.id)}</span></div>
            <div class="kv-row"><span class="kv-key">Ticker Symbol</span><span class="kv-val text-amber">${escapeHtml(selected.symbol)}</span></div>
            <div class="kv-row"><span class="kv-key">Provider / Symbol</span><span class="kv-val">${escapeHtml(selected.provider)} / ${escapeHtml(selected.providerSymbol || '—')}</span></div>
            <div class="kv-row"><span class="kv-key">Exchange / MIC</span><span class="kv-val">${escapeHtml(selected.exchange)} (${escapeHtml(selected.mic || '—')})</span></div>
            <div class="kv-row"><span class="kv-key">ISIN</span><span class="kv-val">${escapeHtml(selected.isin || '—')}</span></div>
            <div class="kv-row"><span class="kv-key">Asset Type</span><span class="kv-val">${escapeHtml(selected.assetType)}</span></div>
            <div class="kv-row"><span class="kv-key">Trading Currency</span><span class="kv-val">${escapeHtml(selected.currency)}</span></div>
            <div class="kv-row"><span class="kv-key">Sector / Industry</span><span class="kv-val">${escapeHtml(selected.sector || '—')} / ${escapeHtml(selected.industry || '—')}</span></div>
            <div class="kv-row"><span class="kv-key">Last Available Price</span><span class="kv-val">${selected.price !== null && selected.price !== undefined ? escapeHtml(formatMoneyPref(selected.price, selected.currency, settings)) : 'Unavailable'}</span></div>
            <div class="kv-row"><span class="kv-key">Last Updated</span><span class="kv-val">${escapeHtml(formatTs(selected.lastUpdated, settings))}</span></div>
          </div>
          ${selected.description ? `<p class="text-muted" style="margin-top:12px;font-size:12px;">${escapeHtml(selected.description)}</p>` : ''}
        </div>
      </div>
    </div>
  `;
}
