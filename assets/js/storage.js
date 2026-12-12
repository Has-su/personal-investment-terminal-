/**
 * Local IndexedDB Storage Engine
 * Provides versioned schema initialization, migrations, and safe CRUD operations.
 * All personal portfolio records remain strictly inside the user's browser.
 */

export const DB_NAME = 'GlobalInvestmentTerminalDB';
export const DB_VERSION = 1;

export const STORES = [
  'instruments',
  'transactions',
  'dividends',
  'watchlists',
  'settings',
  'portfolioSnapshots',
  'marketCache'
];

let dbInstance = null;
let dbInitPromise = null;

export function isStorageAvailable() {
  return typeof window !== 'undefined' && 'indexedDB' in window && window.indexedDB !== null;
}

/**
 * Schema definition and future version migrations.
 * Add version checks (e.g., if (oldVersion < 2) { ... }) for future upgrades.
 */
function applyMigrations(db, oldVersion) {
  if (oldVersion < 1) {
    if (!db.objectStoreNames.contains('instruments')) {
      const store = db.createObjectStore('instruments', { keyPath: 'id' });
      store.createIndex('symbol', 'symbol', { unique: false });
      store.createIndex('exchange', 'exchange', { unique: false });
      store.createIndex('assetType', 'assetType', { unique: false });
      store.createIndex('country', 'country', { unique: false });
    }

    if (!db.objectStoreNames.contains('transactions')) {
      const store = db.createObjectStore('transactions', { keyPath: 'id' });
      store.createIndex('instrumentId', 'instrumentId', { unique: false });
      store.createIndex('date', 'date', { unique: false });
      store.createIndex('type', 'type', { unique: false });
    }

    if (!db.objectStoreNames.contains('dividends')) {
      const store = db.createObjectStore('dividends', { keyPath: 'id' });
      store.createIndex('instrumentId', 'instrumentId', { unique: false });
      store.createIndex('payDate', 'payDate', { unique: false });
      store.createIndex('status', 'status', { unique: false });
    }

    if (!db.objectStoreNames.contains('watchlists')) {
      const store = db.createObjectStore('watchlists', { keyPath: 'id' });
      store.createIndex('name', 'name', { unique: false });
    }

    if (!db.objectStoreNames.contains('settings')) {
      db.createObjectStore('settings', { keyPath: 'key' });
    }

    if (!db.objectStoreNames.contains('portfolioSnapshots')) {
      const store = db.createObjectStore('portfolioSnapshots', { keyPath: 'id' });
      store.createIndex('date', 'date', { unique: true });
    }

    if (!db.objectStoreNames.contains('marketCache')) {
      const store = db.createObjectStore('marketCache', { keyPath: 'id' });
      store.createIndex('updatedAt', 'updatedAt', { unique: false });
    }
  }
}

export function initDB() {
  if (dbInstance) {
    return Promise.resolve(dbInstance);
  }
  if (dbInitPromise) {
    return dbInitPromise;
  }

  if (!isStorageAvailable()) {
    return Promise.reject(
      new Error('IndexedDB is unavailable in this browser or private-browsing context.')
    );
  }

  dbInitPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      applyMigrations(db, event.oldVersion);
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      dbInstance.onversionchange = () => {
        dbInstance.close();
        dbInstance = null;
        dbInitPromise = null;
      };
      resolve(dbInstance);
    };

    request.onerror = () => {
      dbInitPromise = null;
      reject(request.error || new Error('Failed to open local IndexedDB database.'));
    };

    request.onblocked = () => {
      dbInitPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another open tab. Please close other tabs and reload.'));
    };
  });

  return dbInitPromise;
}

function assertValidStore(storeName) {
  if (!STORES.includes(storeName)) {
    throw new Error(`Unknown IndexedDB store: ${storeName}`);
  }
}

export async function getAll(storeName) {
  assertValidStore(storeName);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error || new Error(`Failed reading ${storeName}`));
  });
}

export async function getByKey(storeName, key) {
  assertValidStore(storeName);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error || new Error(`Failed reading key from ${storeName}`));
  });
}

export async function putRecord(storeName, record) {
  assertValidStore(storeName);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(record);
    req.onsuccess = () => resolve(record);
    tx.onerror = () => reject(tx.error || new Error(`Failed writing to ${storeName}`));
  });
}

export async function putMany(storeName, records) {
  assertValidStore(storeName);
  if (!Array.isArray(records) || records.length === 0) return 0;
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    records.forEach((rec) => store.put(rec));
    tx.oncomplete = () => resolve(records.length);
    tx.onerror = () => reject(tx.error || new Error(`Failed bulk write to ${storeName}`));
  });
}

export async function deleteRecord(storeName, key) {
  assertValidStore(storeName);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`Failed deleting key from ${storeName}`));
  });
}

export async function clearStore(storeName) {
  assertValidStore(storeName);
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error(`Failed clearing ${storeName}`));
  });
}

export async function clearAllUserStores() {
  for (const storeName of STORES) {
    await clearStore(storeName);
  }
}

export async function getStoreCounts() {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORES, 'readonly');
    const counts = {};
    STORES.forEach((storeName) => {
      const req = tx.objectStore(storeName).count();
      req.onsuccess = () => {
        counts[storeName] = req.result || 0;
      };
    });
    tx.oncomplete = () => resolve(counts);
    tx.onerror = () => reject(tx.error || new Error('Failed counting IndexedDB stores'));
  });
}
