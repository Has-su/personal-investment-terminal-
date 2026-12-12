/**
 * Transaction Ledger CRUD, Validation & UI Renderer
 * Supports BUY, SELL, DIVIDEND, DEPOSIT, WITHDRAWAL, FEE, STOCK_SPLIT, ADJUSTMENT.
 */

import { deleteRecord, getAll, getByKey, putRecord } from './storage.js';
import { computePortfolioState } from './calculations.js';
import { SUPPORTED_CURRENCIES, formatDatePref, formatMoneyPref, formatNumberPref } from './settings.js';

export const TRANSACTION_TYPES = [
  'BUY',
  'SELL',
  'DIVIDEND',
  'DEPOSIT',
  'WITHDRAWAL',
  'FEE',
  'STOCK_SPLIT',
  'ADJUSTMENT'
];

const INSTRUMENT_REQUIRED_TYPES = new Set(['BUY', 'SELL', 'STOCK_SPLIT', 'ADJUSTMENT']);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function generateTransactionId() {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `TX-${Date.now()}-${rand}`;
}

export async function getAllTransactions() {
  const list = await getAll('transactions');
  return list.sort((a, b) => {
    const cmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (cmp !== 0) return cmp;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export async function getTransactionById(id) {
  return getByKey('transactions', id);
}

export async function saveTransactionRecord(record) {
  return putRecord('transactions', record);
}

export async function removeTransactionRecord(id) {
  return deleteRecord('transactions', id);
}

/**
 * Validates a transaction input and runs a chronological ledger simulation
 * to prevent overselling or negative position balances.
 */
export function validateTransactionInput(input, { instruments = [], existingTransactions = [], editId = null } = {}) {
  const errors = [];
  const type = String(input.type || '').trim().toUpperCase();
  const date = String(input.date || '').trim();
  const instrumentId = String(input.instrumentId || '').trim();
  const notes = String(input.notes || '').trim();

  if (!TRANSACTION_TYPES.includes(type)) {
    errors.push('Select a valid transaction type.');
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    errors.push('Transaction date must be in YYYY-MM-DD format.');
  }

  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const selectedInst = instrumentId ? instMap.get(instrumentId) : null;

  if (INSTRUMENT_REQUIRED_TYPES.has(type) && !selectedInst) {
    errors.push(`An instrument from your Watchlist is required for ${type} transactions.`);
  }

  if (type === 'DIVIDEND' && instrumentId && !selectedInst) {
    errors.push('Selected instrument was not found.');
  }

  const currency = selectedInst
    ? selectedInst.currency
    : String(input.currency || 'USD').trim().toUpperCase();

  if (!currency || currency.length < 3) {
    errors.push('Valid 3-letter trading currency is required.');
  }

  const quantity = input.quantity !== '' && input.quantity !== null && input.quantity !== undefined
    ? Number(input.quantity)
    : 0;
  const unitPrice = input.unitPrice !== '' && input.unitPrice !== null && input.unitPrice !== undefined
    ? Number(input.unitPrice)
    : 0;
  const fee = input.fee !== '' && input.fee !== null && input.fee !== undefined
    ? Number(input.fee)
    : 0;
  const tax = input.tax !== '' && input.tax !== null && input.tax !== undefined
    ? Number(input.tax)
    : 0;
  const historicalFxRate =
    input.historicalFxRate !== '' && input.historicalFxRate !== null && input.historicalFxRate !== undefined
      ? Number(input.historicalFxRate)
      : null;

  if (type === 'BUY' || type === 'SELL') {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push(`${type} quantity must be greater than 0.`);
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      errors.push(`${type} unit price must be 0 or greater.`);
    }
  } else if (type === 'STOCK_SPLIT') {
    if (!Number.isFinite(quantity) || quantity <= 0) {
      errors.push('Stock split ratio must be greater than 0 (e.g., 4 for 4-for-1).');
    }
  } else if (type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'DIVIDEND') {
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
      errors.push(`${type} amount must be greater than 0.`);
    }
  } else if (type === 'FEE') {
    if (!Number.isFinite(fee) || fee <= 0) {
      errors.push('FEE amount must be greater than 0.');
    }
  } else if (type === 'ADJUSTMENT') {
    if (!Number.isFinite(quantity)) {
      errors.push('ADJUSTMENT quantity delta must be a valid number.');
    }
    if (!Number.isFinite(unitPrice)) {
      errors.push('ADJUSTMENT cost-basis delta must be a valid number.');
    }
  }

  if (!Number.isFinite(fee) || fee < 0) {
    errors.push('Brokerage fees cannot be negative.');
  }
  if (!Number.isFinite(tax) || tax < 0) {
    errors.push('Taxes cannot be negative.');
  }
  if (historicalFxRate !== null && (!Number.isFinite(historicalFxRate) || historicalFxRate <= 0)) {
    errors.push('Optional historical FX rate must be greater than 0.');
  }

  const now = new Date().toISOString();
  const normalized = {
    id: editId || input.id || generateTransactionId(),
    type,
    date,
    instrumentId: selectedInst ? selectedInst.id : '',
    quantity: type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE' || type === 'DIVIDEND' ? 0 : quantity,
    unitPrice: type === 'STOCK_SPLIT' || type === 'FEE' ? 0 : unitPrice,
    fee,
    tax,
    currency,
    historicalFxRate,
    notes,
    createdAt: input.createdAt || now,
    updatedAt: now
  };

  if (errors.length === 0) {
    const simulatedList = existingTransactions.filter((t) => t.id !== normalized.id);
    simulatedList.push(normalized);
    const sim = computePortfolioState({
      instruments,
      transactions: simulatedList,
      fxState: null,
      reportingCurrency: currency
    });
    if (sim.validationErrors.length > 0) {
      errors.push(...sim.validationErrors);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized
  };
}

function getTypeBadgeClass(type) {
  if (type === 'BUY') return 'badge-info';
  if (type === 'SELL') return 'badge-amber';
  if (type === 'DIVIDEND' || type === 'DEPOSIT') return 'badge-positive';
  if (type === 'WITHDRAWAL' || type === 'FEE') return 'badge-negative';
  return 'badge-neutral';
}

/* ==========================================================================
   Live Transactions View Renderer
   ========================================================================== */

export function renderLiveTransactionsView({
  transactions,
  instruments,
  filters,
  settings,
  dbReady,
  statusMessage
}) {
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const query = String(filters.search || '').trim().toLowerCase();
  const typeFilter = filters.type || 'ALL';
  const instFilter = filters.instrumentId || 'ALL';

  const visibleRows = transactions.filter((tx) => {
    if (typeFilter !== 'ALL' && tx.type !== typeFilter) return false;
    if (instFilter !== 'ALL' && tx.instrumentId !== instFilter) return false;
    if (query) {
      const inst = instMap.get(tx.instrumentId);
      const text = `${tx.type} ${tx.date} ${tx.currency} ${tx.notes} ${inst?.symbol || ''} ${inst?.name || ''}`.toLowerCase();
      if (!text.includes(query)) return false;
    }
    return true;
  });

  const buyCount = transactions.filter((t) => t.type === 'BUY').length;
  const sellCount = transactions.filter((t) => t.type === 'SELL').length;
  const cashCount = transactions.length - buyCount - sellCount;

  return `
    <div class="view-header">
      <h1 class="view-title">Transaction Ledger</h1>
      <div class="view-actions">
        <button class="btn btn-primary btn-sm" type="button" id="open-add-tx-btn" ${!dbReady ? 'disabled' : ''}>
          + RECORD TRANSACTION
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
        <div class="kpi-label"><span>TOTAL ENTRIES</span><span>LOCAL LEDGER</span></div>
        <div class="kpi-value">${transactions.length}</div>
        <div class="kpi-sub">Stored in browser IndexedDB</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>BUY ORDERS</span><span>ACCUMULATION</span></div>
        <div class="kpi-value text-positive">${buyCount}</div>
        <div class="kpi-sub">Increases weighted-avg cost basis</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>SELL ORDERS</span><span>REALIZATION</span></div>
        <div class="kpi-value text-amber">${sellCount}</div>
        <div class="kpi-sub">Computes exact realized gain/loss</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>CASH / SPLITS / OTHER</span><span>EVENTS</span></div>
        <div class="kpi-value">${cashCount}</div>
        <div class="kpi-sub">Dividends, deposits, withdrawals, splits</div>
      </div>
    </section>

    <div class="panel">
      <div class="panel-header">
        <div class="filter-toolbar" style="width:100%;">
          <input
            id="tx-search-input"
            class="terminal-input"
            type="search"
            placeholder="Search symbol, notes, date..."
            value="${escapeHtml(filters.search)}"
            style="min-width:200px; flex:1;"
          />
          <select id="tx-filter-type" class="terminal-select" aria-label="Filter by transaction type">
            <option value="ALL" ${typeFilter === 'ALL' ? 'selected' : ''}>TYPE: ALL</option>
            ${TRANSACTION_TYPES.map(
              (t) => `<option value="${t}" ${typeFilter === t ? 'selected' : ''}>${t}</option>`
            ).join('')}
          </select>
          <select id="tx-filter-instrument" class="terminal-select" aria-label="Filter by instrument">
            <option value="ALL" ${instFilter === 'ALL' ? 'selected' : ''}>INSTRUMENT: ALL</option>
            ${instruments.map(
              (inst) => `<option value="${escapeHtml(inst.id)}" ${instFilter === inst.id ? 'selected' : ''}>${escapeHtml(inst.symbol)} (${escapeHtml(inst.exchange)})</option>`
            ).join('')}
          </select>
        </div>
      </div>

      ${
        transactions.length === 0
          ? `
        <div class="panel-body">
          <div class="empty-state">
            <div class="empty-state-icon">04</div>
            <h3 class="empty-state-title">No Transactions Recorded Yet</h3>
            <p class="empty-state-desc">
              Record your manual Buy, Sell, Dividend, Deposit, Withdrawal, Fee, or Stock Split entries. Make sure you have added the stock or ETF to your Watchlist (Module 02) first so its exchange and trading currency are accurately locked.
            </p>
            <div class="view-actions">
              <button class="btn btn-primary btn-sm" type="button" id="empty-add-tx-btn">+ RECORD FIRST TRANSACTION</button>
              <button class="btn btn-outline btn-sm" type="button" data-nav="watchlist">GO TO WATCHLIST</button>
            </div>
          </div>
        </div>
      `
          : `
        <div class="panel-body-flush table-scroll">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Type</th>
                <th>Instrument</th>
                <th class="num">Qty / Ratio</th>
                <th class="num">Price / Amt</th>
                <th class="num">Fees + Tax</th>
                <th class="num">Total Cash Impact</th>
                <th>CCY</th>
                <th>Notes</th>
                <th class="num">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                visibleRows.length === 0
                  ? `<tr><td colspan="10" class="text-muted" style="text-align:center;padding:24px;">No transactions match your active filters.</td></tr>`
                  : visibleRows
                      .map((tx) => {
                        const inst = tx.instrumentId ? instMap.get(tx.instrumentId) : null;
                        const feesAndTax = Number(tx.fee || 0) + Number(tx.tax || 0);
                        let cashImpact = null;
                        if (tx.type === 'BUY') cashImpact = -(tx.quantity * tx.unitPrice + feesAndTax);
                        else if (tx.type === 'SELL') cashImpact = tx.quantity * tx.unitPrice - feesAndTax;
                        else if (tx.type === 'DEPOSIT' || tx.type === 'DIVIDEND') cashImpact = tx.unitPrice - feesAndTax;
                        else if (tx.type === 'WITHDRAWAL') cashImpact = -(tx.unitPrice + feesAndTax);
                        else if (tx.type === 'FEE') cashImpact = -feesAndTax;

                        return `
                          <tr>
                            <td class="mono">${escapeHtml(formatDatePref(tx.date, settings.dateFormat))}</td>
                            <td><span class="badge ${getTypeBadgeClass(tx.type)}">${escapeHtml(tx.type)}</span></td>
                            <td>
                              ${
                                inst
                                  ? `<div class="ticker-cell">
                                       <span class="ticker-symbol">${escapeHtml(inst.symbol)}</span>
                                       <span class="ticker-exchange">${escapeHtml(inst.exchange)}</span>
                                     </div>`
                                  : `<span class="text-muted">${tx.instrumentId ? escapeHtml(tx.instrumentId) : 'Cash Account'}</span>`
                              }
                            </td>
                            <td class="num">${tx.type === 'STOCK_SPLIT' ? `${formatNumberPref(tx.quantity, 4, settings)}:1` : (tx.quantity ? escapeHtml(formatNumberPref(tx.quantity, 4, settings)) : '—')}</td>
                            <td class="num">${tx.unitPrice ? escapeHtml(formatMoneyPref(tx.unitPrice, tx.currency, settings)) : '—'}</td>
                            <td class="num text-muted">${feesAndTax > 0 ? escapeHtml(formatMoneyPref(feesAndTax, tx.currency, settings)) : '—'}</td>
                            <td class="num ${cashImpact === null ? 'text-muted' : (cashImpact >= 0 ? 'text-positive' : 'text-negative')}">
                              ${cashImpact !== null ? escapeHtml(formatMoneyPref(cashImpact, tx.currency, settings, { showSign: true })) : '—'}
                            </td>
                            <td class="mono">${escapeHtml(tx.currency)}</td>
                            <td class="text-muted">${escapeHtml(tx.notes || '—')}</td>
                            <td class="num">
                              <div class="row-actions">
                                <button class="btn btn-xs btn-outline" type="button" data-edit-tx-id="${escapeHtml(tx.id)}">EDIT</button>
                                <button class="btn btn-xs btn-danger-outline" type="button" data-delete-tx-id="${escapeHtml(tx.id)}">DEL</button>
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

/* ==========================================================================
   Modal Renderer: Add / Edit Transaction
   ========================================================================== */

export function renderTransactionModal(modalState, instruments) {
  if (!modalState || !modalState.open) return '';
  const draft = modalState.draft || {};
  const isEdit = modalState.mode === 'edit';
  const type = String(draft.type || 'BUY').toUpperCase();
  const isSplit = type === 'STOCK_SPLIT';
  const isCashOnly = type === 'DEPOSIT' || type === 'WITHDRAWAL' || type === 'FEE';
  const isDividend = type === 'DIVIDEND';
  const instMap = new Map(instruments.map((i) => [i.id, i]));
  const selectedInst = draft.instrumentId ? instMap.get(draft.instrumentId) : null;
  const activeCurrency = selectedInst ? selectedInst.currency : (draft.currency || 'USD');

  const todayIso = new Date().toISOString().slice(0, 10);

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-header">
          <div>
            <h2 class="panel-title" id="modal-title">${isEdit ? 'EDIT TRANSACTION' : 'RECORD INVESTMENT TRANSACTION'}</h2>
            <span class="panel-subtitle">Weighted-average cost basis updates automatically in native currency</span>
          </div>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">&times;</button>
        </div>

        <div class="modal-body">
          ${
            instruments.length === 0 && !isCashOnly
              ? `<div class="notice-box notice-amber" style="margin-bottom:12px;">
                   <span>You have no instruments in your Watchlist yet. Add your stock or ETF in <strong>02 Watchlist</strong> first before recording BUY/SELL trades.</span>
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

          <form id="transaction-form" class="settings-form">
            <div class="form-grid">
              <div class="form-field">
                <label class="form-label" for="tx-type">Transaction Type *</label>
                <select id="tx-type" name="type" class="terminal-select">
                  ${TRANSACTION_TYPES.map((t) => `<option value="${t}" ${type === t ? 'selected' : ''}>${t}</option>`).join('')}
                </select>
              </div>

              <div class="form-field">
                <label class="form-label" for="tx-date">Transaction Date *</label>
                <input id="tx-date" name="date" type="date" class="terminal-input" required value="${escapeHtml(draft.date || todayIso)}" />
              </div>

              <div class="form-field form-field-full">
                <label class="form-label" for="tx-instrument">Instrument ${isCashOnly ? '(Optional for Cash)' : '*'}</label>
                <select id="tx-instrument" name="instrumentId" class="terminal-select" ${isCashOnly ? '' : 'required'}>
                  <option value="">${isCashOnly ? '-- Cash Account (No Instrument) --' : '-- Select Watchlist Instrument --'}</option>
                  ${instruments
                    .map(
                      (inst) =>
                        `<option value="${escapeHtml(inst.id)}" ${draft.instrumentId === inst.id ? 'selected' : ''}>${escapeHtml(inst.symbol)} — ${escapeHtml(inst.name)} (${escapeHtml(inst.exchange)} • ${escapeHtml(inst.currency)})</option>`
                    )
                    .join('')}
                </select>
              </div>

              ${
                !isCashOnly && !isDividend
                  ? `
                <div class="form-field">
                  <label class="form-label" for="tx-quantity">${isSplit ? 'Split Ratio * (e.g. 4 for 4-for-1)' : (type === 'ADJUSTMENT' ? 'Quantity Delta' : 'Quantity *')}</label>
                  <input id="tx-quantity" name="quantity" type="number" step="any" ${isSplit || type === 'ADJUSTMENT' ? '' : 'min="0.00000001"'} class="terminal-input" required value="${draft.quantity ?? ''}" placeholder="${isSplit ? '4' : '10'}" />
                </div>
              `
                  : ''
              }

              ${
                !isSplit && type !== 'FEE'
                  ? `
                <div class="form-field">
                  <label class="form-label" for="tx-price">${isCashOnly || isDividend ? `Gross Amount (${escapeHtml(activeCurrency)}) *` : (type === 'ADJUSTMENT' ? `Cost Basis Delta (${escapeHtml(activeCurrency)})` : `Unit Price (${escapeHtml(activeCurrency)}) *`)}</label>
                  <input id="tx-price" name="unitPrice" type="number" step="any" ${type === 'ADJUSTMENT' ? '' : 'min="0"'} class="terminal-input" required value="${draft.unitPrice ?? ''}" placeholder="0.00" />
                </div>
              `
                  : ''
              }

              <div class="form-field">
                <label class="form-label" for="tx-currency">Trading Currency *</label>
                ${
                  selectedInst
                    ? `<input id="tx-currency" name="currency" type="text" class="terminal-input" value="${escapeHtml(activeCurrency)}" readonly />`
                    : `<select id="tx-currency" name="currency" class="terminal-select">
                         ${SUPPORTED_CURRENCIES.map((c) => `<option value="${c}" ${activeCurrency === c ? 'selected' : ''}>${c}</option>`).join('')}
                       </select>`
                }
              </div>

              ${
                !isSplit
                  ? `
                <div class="form-field">
                  <label class="form-label" for="tx-fee">${type === 'FEE' ? 'Fee Amount *' : `Brokerage Fee (${escapeHtml(activeCurrency)})`}</label>
                  <input id="tx-fee" name="fee" type="number" step="any" min="0" class="terminal-input" value="${draft.fee ?? 0}" />
                </div>

                <div class="form-field">
                  <label class="form-label" for="tx-tax">Taxes / Stamp Duty (${escapeHtml(activeCurrency)})</label>
                  <input id="tx-tax" name="tax" type="number" step="any" min="0" class="terminal-input" value="${draft.tax ?? 0}" />
                </div>
              `
                  : ''
              }

              <div class="form-field">
                <label class="form-label" for="tx-fx">Historical FX Rate (Optional, 1 USD = ? ${escapeHtml(activeCurrency)})</label>
                <input id="tx-fx" name="historicalFxRate" type="number" step="any" min="0" class="terminal-input" value="${draft.historicalFxRate ?? ''}" placeholder="Preserved for reference" />
              </div>

              <div class="form-field form-field-full">
                <label class="form-label" for="tx-notes">Notes (Optional)</label>
                <input id="tx-notes" name="notes" type="text" class="terminal-input" maxlength="200" value="${escapeHtml(draft.notes || '')}" placeholder="Brokerage order ref, thesis, or tax note" />
              </div>
            </div>

            <div class="form-actions">
              <button type="button" class="btn btn-outline" id="modal-cancel-btn">CANCEL</button>
              <button type="submit" class="btn btn-primary">${isEdit ? 'UPDATE TRANSACTION' : 'SAVE TRANSACTION'}</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `;
}
