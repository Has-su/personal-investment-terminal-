/**
 * Multi-Currency Foreign Exchange Service
 * Stores cached, synced, or user-supplied FX rates in IndexedDB 'marketCache' store.
 * Never invents missing FX rates and never mixes currencies silently.
 */

import { deleteRecord, getByKey, putRecord } from './storage.js';
import { SUPPORTED_CURRENCIES } from './settings.js';
import { convertWithFx } from './calculations.js';

const FX_CACHE_ID = 'fx_rates_usd_base';

export function createEmptyFxState() {
  return {
    id: FX_CACHE_ID,
    base: 'USD',
    ratesPerUSD: {
      USD: 1
    },
    provider: 'None',
    isManual: false,
    updatedAt: null
  };
}

export async function loadFxState() {
  try {
    const cached = await getByKey('marketCache', FX_CACHE_ID);
    if (!cached || !cached.ratesPerUSD) {
      return createEmptyFxState();
    }
    return {
      ...createEmptyFxState(),
      ...cached,
      ratesPerUSD: {
        USD: 1,
        ...cached.ratesPerUSD
      }
    };
  } catch {
    return createEmptyFxState();
  }
}

export async function saveManualFxRates(inputRates) {
  const cleanRates = { USD: 1 };
  Object.entries(inputRates || {}).forEach(([ccy, val]) => {
    const code = String(ccy || '').trim().toUpperCase();
    if (!code || code === 'USD') return;
    if (val === '' || val === null || val === undefined) return;
    const num = Number(val);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error(`FX rate for ${code} must be a positive number (units per 1 USD).`);
    }
    cleanRates[code] = num;
  });

  const record = {
    id: FX_CACHE_ID,
    base: 'USD',
    ratesPerUSD: cleanRates,
    provider: 'Manual Entry',
    isManual: true,
    updatedAt: new Date().toISOString()
  };

  await putRecord('marketCache', record);
  return record;
}

export async function clearFxRates() {
  await deleteRecord('marketCache', FX_CACHE_ID);
  return createEmptyFxState();
}

export function getExchangeRate(fromCurrency, toCurrency, fxState) {
  return convertWithFx(1, fromCurrency, toCurrency, fxState);
}

export function convertAmount(amount, fromCurrency, toCurrency, fxState) {
  return convertWithFx(amount, fromCurrency, toCurrency, fxState);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderFxModal(fxState, fxMessage = null) {
  const rates = fxState?.ratesPerUSD || { USD: 1 };
  const editableCurrencies = SUPPORTED_CURRENCIES.filter((c) => c !== 'USD');

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-dialog modal-sm" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div class="modal-header">
          <div>
            <h2 class="panel-title" id="modal-title">FOREIGN EXCHANGE RATES (USD BASE)</h2>
            <span class="panel-subtitle">Sync free daily FX rates or override manually</span>
          </div>
          <button type="button" class="icon-btn" id="modal-close-btn" aria-label="Close modal">&times;</button>
        </div>

        <form id="manual-fx-form" class="modal-body">
          <div class="notice-box" style="margin-bottom:12px;">
            <span>
              Click <strong>SYNC FREE LIVE FX</strong> to fetch USD, EUR, GBP, MAD, JPY &amp; CHF via zero-key <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">ExchangeRate-API</a> (Frankfurter fallback).
            </span>
            <button type="button" class="btn btn-primary btn-xs" id="sync-live-fx-btn">SYNC FREE LIVE FX</button>
          </div>

          ${
            fxMessage
              ? `<div class="notice-box notice-amber" style="margin-bottom:12px;"><span>${escapeHtml(fxMessage)}</span></div>`
              : ''
          }

          <div class="form-grid">
            ${editableCurrencies
              .map(
                (ccy) => `
              <div class="form-field">
                <label class="form-label" for="fx-rate-${ccy}">1 USD = ? ${ccy}</label>
                <input
                  id="fx-rate-${ccy}"
                  name="rate_${ccy}"
                  type="number"
                  step="any"
                  min="0"
                  class="terminal-input"
                  value="${rates[ccy] ? escapeHtml(rates[ccy]) : ''}"
                  placeholder="Enter ${ccy} rate"
                />
              </div>
            `
              )
              .join('')}
          </div>

          <div class="kv-list" style="margin-top:10px;">
            <div class="kv-row">
              <span class="kv-key">Active FX Provider</span>
              <span class="kv-val">${escapeHtml(fxState?.provider || 'None')}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Last FX Update</span>
              <span class="kv-val">${fxState?.updatedAt ? escapeHtml(fxState.updatedAt.slice(0, 16).replace('T', ' ') + ' UTC') : 'Not Set'}</span>
            </div>
          </div>

          <div class="form-actions" style="margin-top:12px;">
            <button type="button" class="btn btn-danger-outline btn-xs" id="clear-fx-btn">CLEAR FX</button>
            <div class="view-actions">
              <button type="button" class="btn btn-outline" id="modal-cancel-btn">CANCEL</button>
              <button type="submit" class="btn btn-primary">SAVE MANUAL FX</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  `;
}
