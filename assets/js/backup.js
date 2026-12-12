/**
 * JSON Backup, Validation, Duplicate Detection & Restore Module
 * Protects local IndexedDB data against browser cache wipes or device changes.
 * Strictly excludes transient marketCache and any sensitive secret keys.
 */

import {
  DB_VERSION,
  clearStore,
  getAll,
  putMany,
  putRecord
} from './storage.js';

export const BACKUP_SCHEMA_VERSION = 1;

export const EXPORTABLE_STORES = [
  'instruments',
  'transactions',
  'dividends',
  'watchlists',
  'settings',
  'portfolioSnapshots'
];

const STORE_KEY_FIELD = {
  instruments: 'id',
  transactions: 'id',
  dividends: 'id',
  watchlists: 'id',
  settings: 'key',
  portfolioSnapshots: 'id'
};

function sanitizeSettingsForExport(settingsRows) {
  // Never export any secret keys if stored locally in future phases
  return settingsRows.filter((row) => row && row.key && !String(row.key).startsWith('secret_'));
}

export async function createBackupPayload() {
  const storesData = {};
  const counts = {};

  for (const storeName of EXPORTABLE_STORES) {
    const rows = await getAll(storeName);
    const cleaned = storeName === 'settings' ? sanitizeSettingsForExport(rows) : rows;
    storesData[storeName] = cleaned;
    counts[storeName] = cleaned.length;
  }

  const exportedAt = new Date().toISOString();

  return {
    application: 'Personal Global Investment Terminal',
    schemaVersion: BACKUP_SCHEMA_VERSION,
    dbVersion: DB_VERSION,
    exportedAt,
    privacyNotice: 'Personal backup file. Do NOT commit or push this file to a public GitHub repository.',
    counts,
    stores: storesData
  };
}

export async function downloadBackupJson() {
  const payload = await createBackupPayload();
  const dateStamp = payload.exportedAt.slice(0, 10);
  const filename = `terminal-private-backup-${dateStamp}.json`;

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  // Record last backup timestamp locally
  await putRecord('settings', {
    key: 'lastBackupAt',
    value: payload.exportedAt,
    updatedAt: payload.exportedAt
  });

  const totalRecords = Object.values(payload.counts).reduce((sum, n) => sum + n, 0);
  return { filename, totalRecords, exportedAt: payload.exportedAt };
}

/**
 * Parses and validates an imported backup JSON string, checking schema integrity
 * and computing exact duplicate counts against existing IndexedDB records.
 */
export async function validateAndAnalyzeBackup(rawText) {
  const errors = [];
  const warnings = [];
  let parsed = null;

  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON syntax: ${err.message}`],
      warnings,
      summary: null,
      duplicateReport: null,
      payload: null
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    errors.push('Backup root must be a JSON object.');
  }

  if (parsed && typeof parsed.schemaVersion !== 'number') {
    errors.push('Missing numeric "schemaVersion" field.');
  } else if (parsed && parsed.schemaVersion > BACKUP_SCHEMA_VERSION) {
    errors.push(
      `Backup schemaVersion (${parsed.schemaVersion}) is newer than this app supports (${BACKUP_SCHEMA_VERSION}).`
    );
  }

  if (!parsed?.stores || typeof parsed.stores !== 'object' || Array.isArray(parsed.stores)) {
    errors.push('Missing "stores" object inside backup file.');
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings, summary: null, duplicateReport: null, payload: null };
  }

  const summary = {};
  const duplicateReport = {};

  for (const storeName of EXPORTABLE_STORES) {
    const incomingRows = parsed.stores[storeName];
    if (incomingRows === undefined) {
      warnings.push(`Store "${storeName}" not present in backup; treated as 0 records.`);
      summary[storeName] = 0;
      duplicateReport[storeName] = { incoming: 0, duplicates: 0, netNew: 0 };
      continue;
    }

    if (!Array.isArray(incomingRows)) {
      errors.push(`Store "${storeName}" must be an array.`);
      continue;
    }

    const keyField = STORE_KEY_FIELD[storeName];
    const seenInFile = new Set();
    let invalidRowCount = 0;

    incomingRows.forEach((row) => {
      if (!row || typeof row !== 'object' || !row[keyField]) {
        invalidRowCount += 1;
      } else {
        const keyStr = String(row[keyField]);
        if (seenInFile.has(keyStr)) {
          warnings.push(`Duplicate key "${keyStr}" found inside "${storeName}" within the backup file.`);
        }
        seenInFile.add(keyStr);
      }
    });

    if (invalidRowCount > 0) {
      errors.push(
        `Store "${storeName}" has ${invalidRowCount} record(s) missing required key "${keyField}".`
      );
      continue;
    }

    const existingRows = await getAll(storeName);
    const existingKeys = new Set(existingRows.map((r) => String(r[keyField])));

    let duplicates = 0;
    incomingRows.forEach((row) => {
      if (existingKeys.has(String(row[keyField]))) {
        duplicates += 1;
      }
    });

    summary[storeName] = incomingRows.length;
    duplicateReport[storeName] = {
      incoming: incomingRows.length,
      duplicates,
      netNew: incomingRows.length - duplicates
    };
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    summary,
    duplicateReport,
    payload: parsed
  };
}

/**
 * Applies a validated backup payload into IndexedDB.
 * mode = 'merge': skips duplicate keys for data stores, merges settings.
 * mode = 'replace': clears exportable stores first, then writes backup records.
 */
export async function restoreBackupPayload(payload, mode = 'merge') {
  if (!payload || !payload.stores) {
    throw new Error('Cannot restore an invalid backup payload.');
  }

  const stats = {
    mode,
    inserted: 0,
    updated: 0,
    skippedDuplicates: 0
  };

  for (const storeName of EXPORTABLE_STORES) {
    const rawRows = Array.isArray(payload.stores[storeName]) ? payload.stores[storeName] : [];
    const incomingRows = storeName === 'settings' ? sanitizeSettingsForExport(rawRows) : rawRows;
    const keyField = STORE_KEY_FIELD[storeName];

    if (mode === 'replace') {
      await clearStore(storeName);
      if (incomingRows.length > 0) {
        await putMany(storeName, incomingRows);
        stats.inserted += incomingRows.length;
      }
    } else {
      const existingRows = await getAll(storeName);
      const existingKeys = new Set(existingRows.map((r) => String(r[keyField])));
      const toInsert = [];

      incomingRows.forEach((row) => {
        const keyStr = String(row[keyField]);
        if (existingKeys.has(keyStr)) {
          if (storeName === 'settings') {
            toInsert.push(row);
            stats.updated += 1;
          } else {
            stats.skippedDuplicates += 1;
          }
        } else {
          toInsert.push(row);
          stats.inserted += 1;
        }
      });

      if (toInsert.length > 0) {
        await putMany(storeName, toInsert);
      }
    }
  }

  return stats;
}
