/**
 * Application Settings, Preferences, Formatting & Settings UI Renderer
 * Persists user configuration inside IndexedDB 'settings' store.
 * Never displays API secrets back after saving.
 */

import { DB_NAME, DB_VERSION, getAll, putMany } from './storage.js';
import { BACKUP_SCHEMA_VERSION } from './backup.js';

export const APP_VERSION = '1.0.0';

export const SUPPORTED_CURRENCIES = ['USD', 'EUR', 'GBP', 'MAD', 'JPY', 'CHF'];

export const DATE_FORMATS = [
  { id: 'YYYY-MM-DD', label: 'YYYY-MM-DD (ISO 2026-12-12)' },
  { id: 'DD/MM/YYYY', label: 'DD/MM/YYYY (12/12/2026)' },
  { id: 'MM/DD/YYYY', label: 'MM/DD/YYYY (12/12/2026)' }
];

export const NUMBER_FORMATS = [
  { id: 'en-US', label: '1,234.56 (Comma thousands / Dot decimal)' },
  { id: 'fr-FR', label: '1 234,56 (Space thousands / Comma decimal)' },
  { id: 'de-DE', label: '1.234,56 (Dot thousands / Comma decimal)' }
];

export const CHART_PERIODS = ['1D', '1W', '1M', '3M', '6M', 'YTD', '1Y', '5Y', 'ALL'];

export const REFRESH_MODES = [
  { id: 'manual', label: 'Manual Refresh Only (Strict Free-Quota Conservation)' },
  { id: 'startup', label: 'Load Static Feed + Free FX on Startup' },
  { id: 'github-sync', label: 'Static data/market-data.json Only (GitHub Actions)' }
];

export const MARKET_PROVIDERS = [
  { id: 'twelvedata', label: 'Twelve Data (Primary US Stocks/ETFs — 800 req/day Free)' },
  { id: 'eodhd', label: 'EODHD Free Tier (Global Exchanges EOD/Delayed — 20 req/day)' },
  { id: 'alphavantage', label: 'Alpha Vantage Free (25 req/day fallback)' },
  { id: 'manual', label: 'Manual Price Entry Only' }
];

export const DEFAULT_SETTINGS = {
  reportingCurrency: 'USD',
  dateFormat: 'YYYY-MM-DD',
  numberFormat: 'en-US',
  theme: 'bloomberg-dark',
  defaultChartPeriod: '1Y',
  defaultWatchlist: 'Core Global',
  refreshMode: 'manual',
  marketProvider: 'twelvedata',
  backupReminderDays: 7,
  lastBackupAt: null
};

export async function loadSettings() {
  try {
    const rows = await getAll('settings');
    const merged = { ...DEFAULT_SETTINGS };
    rows.forEach((row) => {
      if (row && row.key && Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, row.key)) {
        merged[row.key] = row.value;
      }
    });
    if (!SUPPORTED_CURRENCIES.includes(merged.reportingCurrency)) {
      merged.reportingCurrency = DEFAULT_SETTINGS.reportingCurrency;
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(partial) {
  const current = await loadSettings();
  const next = { ...current };
  const timestamp = new Date().toISOString();
  const recordsToWrite = [];

  Object.entries(partial).forEach(([key, value]) => {
    if (Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key)) {
      next[key] = value;
      recordsToWrite.push({ key, value, updatedAt: timestamp });
    }
  });

  if (recordsToWrite.length > 0) {
    await putMany('settings', recordsToWrite);
  }
  return next;
}

export async function resetSettings() {
  return saveSettings({ ...DEFAULT_SETTINGS });
}

/* ==========================================================================
   Preference-Aware Formatters
   ========================================================================== */

export function formatNumberPref(value, decimals = 2, settings = DEFAULT_SETTINGS) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  const locale = settings?.numberFormat || 'en-US';
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  }).format(Number(value));
}

export function formatMoneyPref(amount, currency = 'USD', settings = DEFAULT_SETTINGS, { showSign = false } = {}) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return '—';
  }
  const num = Number(amount);
  const decimals = currency === 'JPY' ? 0 : 2;
  const formattedAbs = formatNumberPref(Math.abs(num), decimals, settings);
  const prefix = num < 0 ? '-' : (showSign && num > 0 ? '+' : '');
  return `${prefix}${formattedAbs} ${currency}`;
}

export function formatDatePref(dateInput, dateFormat = 'YYYY-MM-DD') {
  if (!dateInput) return '—';
  const raw = String(dateInput).trim();

  const isoDateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  let yyyy, mm, dd;
  if (isoDateMatch) {
    [, yyyy, mm, dd] = isoDateMatch;
  } else {
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    yyyy = String(parsed.getUTCFullYear());
    mm = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    dd = String(parsed.getUTCDate()).padStart(2, '0');
  }

  if (dateFormat === 'DD/MM/YYYY') return `${dd}/${mm}/${yyyy}`;
  if (dateFormat === 'MM/DD/YYYY') return `${mm}/${dd}/${yyyy}`;
  return `${yyyy}-${mm}-${dd}`;
}

export function isBackupOverdue(settings, storeCounts) {
  const userRecordCount =
    (storeCounts?.instruments || 0) +
    (storeCounts?.transactions || 0) +
    (storeCounts?.dividends || 0) +
    (storeCounts?.watchlists || 0);

  if (userRecordCount === 0) return false;
  if (!settings?.lastBackupAt) return true;

  const last = new Date(settings.lastBackupAt).getTime();
  if (Number.isNaN(last)) return true;

  const reminderMs = (Number(settings.backupReminderDays) || 7) * 24 * 60 * 60 * 1000;
  return Date.now() - last > reminderMs;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* ==========================================================================
   Settings & Data Management View Renderer
   ========================================================================== */

export function renderSettingsView({
  settings,
  storeCounts,
  dbReady,
  dbError,
  statusMessage,
  importAnalysis,
  importMode,
  keyStatuses = {},
  providerMeta = {},
  fxState = null
}) {
  const totalUserRecords =
    (storeCounts?.instruments || 0) +
    (storeCounts?.transactions || 0) +
    (storeCounts?.dividends || 0) +
    (storeCounts?.watchlists || 0) +
    (storeCounts?.portfolioSnapshots || 0);

  const overdue = isBackupOverdue(settings, storeCounts);

  return `
    <div class="view-header">
      <h1 class="view-title">Settings, Market Providers &amp; Data Management</h1>
      <div class="view-actions">
        <span class="badge ${dbReady ? 'badge-positive' : 'badge-negative'}">
          ${dbReady ? `INDEXEDDB READY (v${DB_VERSION})` : 'INDEXEDDB UNAVAILABLE'}
        </span>
        <span class="badge badge-neutral">APP v${escapeHtml(APP_VERSION)}</span>
      </div>
    </div>

    ${
      dbError
        ? `<div class="notice-box notice-amber"><span><strong>Database Error:</strong> ${escapeHtml(dbError)}</span></div>`
        : ''
    }

    ${
      statusMessage
        ? `<div class="notice-box ${statusMessage.type === 'error' ? 'notice-amber' : ''}">
             <span>${escapeHtml(statusMessage.text)}</span>
           </div>`
        : ''
    }

    <div class="notice-box notice-amber">
      <span>
        <strong>Local Storage Safeguard:</strong> Your portfolio data lives exclusively in this browser's IndexedDB. Clearing browser site data or switching browsers will erase local records unless you download a JSON backup.
      </span>
      <button class="btn btn-primary btn-sm" type="button" id="quick-export-backup-btn" ${!dbReady ? 'disabled' : ''}>
        EXPORT JSON BACKUP NOW
      </button>
    </div>

    <div class="grid-2col">
      <!-- Left Column: Persistent Preferences + Market Provider Sync -->
      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">TERMINAL PREFERENCES</span>
              <span class="panel-subtitle">Automatically persisted to local IndexedDB</span>
            </div>
            <button class="btn btn-xs btn-outline" type="button" id="reset-settings-btn" ${!dbReady ? 'disabled' : ''}>
              RESET DEFAULTS
            </button>
          </div>
          <div class="panel-body">
            <form id="settings-form" class="settings-form">
              <div class="form-grid">
                <div class="form-field">
                  <label for="pref-reporting-currency" class="form-label">Base Reporting Currency</label>
                  <select id="pref-reporting-currency" name="reportingCurrency" class="terminal-select">
                    ${SUPPORTED_CURRENCIES.map(
                      (c) => `<option value="${c}" ${settings.reportingCurrency === c ? 'selected' : ''}>${c}</option>`
                    ).join('')}
                  </select>
                </div>

                <div class="form-field">
                  <label for="pref-date-format" class="form-label">Preferred Date Format</label>
                  <select id="pref-date-format" name="dateFormat" class="terminal-select">
                    ${DATE_FORMATS.map(
                      (f) => `<option value="${f.id}" ${settings.dateFormat === f.id ? 'selected' : ''}>${escapeHtml(f.label)}</option>`
                    ).join('')}
                  </select>
                </div>

                <div class="form-field">
                  <label for="pref-number-format" class="form-label">Preferred Number Format</label>
                  <select id="pref-number-format" name="numberFormat" class="terminal-select">
                    ${NUMBER_FORMATS.map(
                      (f) => `<option value="${f.id}" ${settings.numberFormat === f.id ? 'selected' : ''}>${escapeHtml(f.label)}</option>`
                    ).join('')}
                  </select>
                </div>

                <div class="form-field">
                  <label for="pref-chart-period" class="form-label">Default Chart Period</label>
                  <select id="pref-chart-period" name="defaultChartPeriod" class="terminal-select">
                    ${CHART_PERIODS.map(
                      (p) => `<option value="${p}" ${settings.defaultChartPeriod === p ? 'selected' : ''}>${p}</option>`
                    ).join('')}
                  </select>
                </div>

                <div class="form-field">
                  <label for="pref-default-watchlist" class="form-label">Default Watchlist Group</label>
                  <input
                    id="pref-default-watchlist"
                    name="defaultWatchlist"
                    type="text"
                    class="terminal-input"
                    value="${escapeHtml(settings.defaultWatchlist)}"
                    maxlength="40"
                  />
                </div>

                <div class="form-field">
                  <label for="pref-backup-days" class="form-label">Backup Reminder Interval (Days)</label>
                  <input
                    id="pref-backup-days"
                    name="backupReminderDays"
                    type="number"
                    min="1"
                    max="90"
                    class="terminal-input"
                    value="${escapeHtml(settings.backupReminderDays)}"
                  />
                </div>

                <div class="form-field form-field-full">
                  <label for="pref-refresh-mode" class="form-label">Data Refresh Policy</label>
                  <select id="pref-refresh-mode" name="refreshMode" class="terminal-select">
                    ${REFRESH_MODES.map(
                      (m) => `<option value="${m.id}" ${settings.refreshMode === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`
                    ).join('')}
                  </select>
                </div>

                <div class="form-field form-field-full">
                  <label for="pref-market-provider" class="form-label">Default Market-Data Provider</label>
                  <select id="pref-market-provider" name="marketProvider" class="terminal-select">
                    ${MARKET_PROVIDERS.map(
                      (p) => `<option value="${p.id}" ${settings.marketProvider === p.id ? 'selected' : ''}>${escapeHtml(p.label)}</option>`
                    ).join('')}
                  </select>
                </div>
              </div>

              <div class="form-actions">
                <button type="submit" class="btn btn-primary" ${!dbReady ? 'disabled' : ''}>
                  SAVE SETTINGS TO INDEXEDDB
                </button>
                <span class="text-muted mono" style="font-size:11px;">
                  Preview: ${escapeHtml(formatMoneyPref(12345.67, settings.reportingCurrency, settings))} &bull; ${escapeHtml(formatDatePref('2026-12-12', settings.dateFormat))}
                </span>
              </div>
            </form>
          </div>
        </div>

        <!-- Local API Key Configuration & Sync Actions -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">MARKET-DATA PROVIDERS &amp; FX SYNC</span>
              <span class="panel-subtitle">Local browser keys are masked, never re-displayed, and excluded from JSON exports</span>
            </div>
          </div>
          <div class="panel-body" style="display:flex; flex-direction:column; gap:14px;">
            <div class="backup-actions-row">
              <button class="btn btn-primary btn-sm" type="button" id="settings-sync-fx-btn" ${!dbReady ? 'disabled' : ''}>
                SYNC FREE FX (NO KEY)
              </button>
              <button class="btn btn-outline btn-sm" type="button" id="settings-sync-static-btn" ${!dbReady ? 'disabled' : ''}>
                LOAD STATIC FEED (market-data.json)
              </button>
              <button class="btn btn-outline btn-sm" type="button" id="settings-sync-quotes-btn" ${!dbReady ? 'disabled' : ''}>
                SYNC WATCHLIST QUOTES
              </button>
            </div>

            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Active FX Source</span>
                <span class="kv-val">${escapeHtml(fxState?.provider || 'Not Set')}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">API Requests Today (Local Browser)</span>
                <span class="kv-val">${providerMeta?.requestsToday || 0}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Last Static Feed Sync</span>
                <span class="kv-val">${providerMeta?.lastStaticSyncAt ? escapeHtml(providerMeta.lastStaticSyncAt.slice(0, 16).replace('T', ' ') + ' UTC') : 'Never'}</span>
              </div>
              ${
                providerMeta?.lastError
                  ? `<div class="kv-row"><span class="kv-key text-negative">Last Provider Notice</span><span class="kv-val text-negative">${escapeHtml(providerMeta.lastError)}</span></div>`
                  : ''
              }
            </div>

            <form id="api-keys-form" class="settings-form">
              <div class="form-field">
                <label class="form-label" for="key-twelvedata">
                  Twelve Data API Key
                  <span class="badge ${keyStatuses.twelvedata ? 'badge-positive' : 'badge-neutral'}">${keyStatuses.twelvedata ? 'CONFIGURED (MASKED)' : 'NOT SET'}</span>
                </label>
                <div class="backup-actions-row">
                  <input id="key-twelvedata" name="twelvedata" type="password" autocomplete="off" class="terminal-input" style="flex:1;" placeholder="${keyStatuses.twelvedata ? 'Saved locally (enter new value to replace)' : 'Paste free Twelve Data key (optional)'}" />
                  ${keyStatuses.twelvedata ? `<button type="button" class="btn btn-xs btn-danger-outline" data-clear-key="twelvedata">CLEAR</button>` : ''}
                </div>
              </div>

              <div class="form-field">
                <label class="form-label" for="key-eodhd">
                  EODHD API Token
                  <span class="badge ${keyStatuses.eodhd ? 'badge-positive' : 'badge-neutral'}">${keyStatuses.eodhd ? 'CONFIGURED (MASKED)' : 'NOT SET'}</span>
                </label>
                <div class="backup-actions-row">
                  <input id="key-eodhd" name="eodhd" type="password" autocomplete="off" class="terminal-input" style="flex:1;" placeholder="${keyStatuses.eodhd ? 'Saved locally (enter new value to replace)' : 'Paste free EODHD token (optional)'}" />
                  ${keyStatuses.eodhd ? `<button type="button" class="btn btn-xs btn-danger-outline" data-clear-key="eodhd">CLEAR</button>` : ''}
                </div>
              </div>

              <div class="form-field">
                <label class="form-label" for="key-alphavantage">
                  Alpha Vantage API Key
                  <span class="badge ${keyStatuses.alphavantage ? 'badge-positive' : 'badge-neutral'}">${keyStatuses.alphavantage ? 'CONFIGURED (MASKED)' : 'NOT SET'}</span>
                </label>
                <div class="backup-actions-row">
                  <input id="key-alphavantage" name="alphavantage" type="password" autocomplete="off" class="terminal-input" style="flex:1;" placeholder="${keyStatuses.alphavantage ? 'Saved locally (enter new value to replace)' : 'Paste free Alpha Vantage key (optional)'}" />
                  ${keyStatuses.alphavantage ? `<button type="button" class="btn btn-xs btn-danger-outline" data-clear-key="alphavantage">CLEAR</button>` : ''}
                </div>
              </div>

              <div class="form-actions">
                <button type="submit" class="btn btn-outline btn-sm" ${!dbReady ? 'disabled' : ''}>SAVE LOCAL API KEYS</button>
                <span class="text-muted" style="font-size:11px;">For zero browser exposure, use GitHub Secrets in Actions.</span>
              </div>
            </form>
          </div>
        </div>
      </div>

      <!-- Right Column: Backup, Restore & Store Inspector -->
      <div style="display:flex; flex-direction:column; gap:16px;">
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">BACKUP &amp; RESTORE (JSON)</span>
              <span class="panel-subtitle">Schema v${BACKUP_SCHEMA_VERSION} &bull; Duplicate detection &amp; validation</span>
            </div>
            <span class="badge ${overdue ? 'badge-amber' : 'badge-positive'}">
              ${overdue ? 'BACKUP RECOMMENDED' : 'BACKUP OK'}
            </span>
          </div>
          <div class="panel-body" style="display:flex; flex-direction:column; gap:14px;">
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Last Backup Timestamp</span>
                <span class="kv-val">${settings.lastBackupAt ? escapeHtml(settings.lastBackupAt.slice(0, 19).replace('T', ' ') + ' UTC') : 'Never'}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Exportable User Records</span>
                <span class="kv-val">${totalUserRecords}</span>
              </div>
            </div>

            <div class="backup-actions-row">
              <button class="btn btn-primary" type="button" id="export-backup-btn" ${!dbReady ? 'disabled' : ''}>
                DOWNLOAD BACKUP (.JSON)
              </button>
              <label class="btn btn-outline file-upload-btn" for="import-backup-file">
                SELECT BACKUP FILE TO IMPORT
              </label>
              <input id="import-backup-file" type="file" accept=".json,application/json" hidden />
            </div>

            ${
              importAnalysis
                ? renderImportPreviewBox(importAnalysis, importMode)
                : `<p class="text-muted" style="font-size:11.5px;">
                     Importing validates JSON syntax, schema version, and required keys before modifying your local database, and detects duplicate record IDs automatically.
                   </p>`
            }
          </div>
        </div>

        <!-- IndexedDB Store Inspector -->
        <div class="panel">
          <div class="panel-header">
            <div class="panel-title-group">
              <span class="panel-title">LOCAL DATABASE INSPECTOR</span>
              <span class="panel-subtitle">DB: ${escapeHtml(DB_NAME)} (Schema v${DB_VERSION})</span>
            </div>
            <button class="btn btn-xs btn-danger-outline" type="button" id="clear-all-db-btn" ${!dbReady ? 'disabled' : ''}>
              WIPE LOCAL DATA
            </button>
          </div>
          <div class="panel-body-flush table-scroll">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Object Store</th>
                  <th>Purpose</th>
                  <th class="num">Records</th>
                </tr>
              </thead>
              <tbody>
                <tr><td class="mono text-amber">instruments</td><td class="text-muted">Global stock/ETF registry</td><td class="num">${storeCounts?.instruments ?? 0}</td></tr>
                <tr><td class="mono text-amber">transactions</td><td class="text-muted">Buy/sell/split/fee ledger</td><td class="num">${storeCounts?.transactions ?? 0}</td></tr>
                <tr><td class="mono text-amber">dividends</td><td class="text-muted">Dividend payouts &amp; tax logs</td><td class="num">${storeCounts?.dividends ?? 0}</td></tr>
                <tr><td class="mono text-amber">watchlists</td><td class="text-muted">Custom watchlist groups</td><td class="num">${storeCounts?.watchlists ?? 0}</td></tr>
                <tr><td class="mono text-amber">settings</td><td class="text-muted">User preferences &amp; config</td><td class="num">${storeCounts?.settings ?? 0}</td></tr>
                <tr><td class="mono text-amber">portfolioSnapshots</td><td class="text-muted">Daily valuation history</td><td class="num">${storeCounts?.portfolioSnapshots ?? 0}</td></tr>
                <tr><td class="mono text-amber">marketCache</td><td class="text-muted">Cached quotes, history &amp; FX</td><td class="num">${storeCounts?.marketCache ?? 0}</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header"><span class="panel-title">DATA SOURCES, QA TESTS &amp; LICENSING</span></div>
          <div class="panel-body">
            <div class="kv-list">
              <div class="kv-row"><span class="kv-key">FX Data</span><span class="kv-val"><a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">Rates By Exchange Rate API</a> &amp; Frankfurter</span></div>
              <div class="kv-row"><span class="kv-key">Financial Charts</span><span class="kv-val"><a href="https://www.tradingview.com" target="_blank" rel="noopener noreferrer">TradingView Lightweight Charts&trade;</a> (Apache 2.0)</span></div>
              <div class="kv-row"><span class="kv-key">Financial Math &amp; Backup QA Suite</span><span class="kv-val"><a href="tests/calculations.test.html" target="_blank" rel="noopener">RUN BROWSER TEST SUITE &rarr;</a></span></div>
              <div class="kv-row"><span class="kv-key">Free Tier Coverage</span><span class="kv-val text-amber">Global exchanges may be delayed/EOD or require manual price</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderImportPreviewBox(analysis, importMode) {
  if (!analysis.valid) {
    return `
      <div class="import-preview is-error">
        <div class="panel-title text-negative">IMPORT VALIDATION FAILED</div>
        <ul class="validation-list">
          ${analysis.errors.map((e) => `<li>${escapeHtml(e)}</li>`).join('')}
        </ul>
        <button class="btn btn-xs btn-outline" type="button" id="cancel-import-btn">DISMISS</button>
      </div>
    `;
  }

  const rowsHtml = Object.entries(analysis.duplicateReport)
    .map(
      ([store, stats]) => `
      <tr>
        <td class="mono">${escapeHtml(store)}</td>
        <td class="num">${stats.incoming}</td>
        <td class="num ${stats.duplicates > 0 ? 'text-amber' : ''}">${stats.duplicates}</td>
        <td class="num text-positive">${stats.netNew}</td>
      </tr>
    `
    )
    .join('');

  return `
    <div class="import-preview">
      <div class="panel-header" style="padding:0 0 8px 0;">
        <span class="panel-title text-positive">BACKUP VALIDATED (SCHEMA v${escapeHtml(analysis.payload.schemaVersion)})</span>
        <span class="mono text-muted" style="font-size:10.5px;">Exported: ${escapeHtml(analysis.payload.exportedAt || 'Unknown')}</span>
      </div>

      ${
        analysis.warnings.length
          ? `<ul class="validation-list text-amber">
               ${analysis.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
             </ul>`
          : ''
      }

      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Store</th>
              <th class="num">In File</th>
              <th class="num">Duplicates</th>
              <th class="num">Net New</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>

      <div class="import-mode-group">
        <label class="radio-option">
          <input type="radio" name="import-mode" value="merge" ${importMode === 'merge' ? 'checked' : ''} />
          <span><strong>Safe Merge</strong> — Add new records and skip duplicate IDs</span>
        </label>
        <label class="radio-option">
          <input type="radio" name="import-mode" value="replace" ${importMode === 'replace' ? 'checked' : ''} />
          <span><strong>Replace All</strong> — Overwrite local stores with this backup</span>
        </label>
      </div>

      <div class="view-actions">
        <button class="btn btn-primary btn-sm" type="button" id="confirm-import-btn">CONFIRM RESTORE</button>
        <button class="btn btn-outline btn-sm" type="button" id="cancel-import-btn">CANCEL</button>
      </div>
    </div>
  `;
}
