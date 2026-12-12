/**
 * Global Instrument Registry & Structured Identity Model
 * Never assumes ticker symbols are globally unique.
 * Keyed deterministically by Country + Exchange/MIC + Ticker Symbol.
 * Reference catalog contains structural metadata ONLY (never fabricated prices).
 */

import { deleteRecord, getAll, getByKey, putRecord } from './storage.js';
import { SUPPORTED_CURRENCIES } from './settings.js';

export const ASSET_TYPES = ['Stock', 'ETF', 'REIT', 'Bond ETF', 'Other'];

export const PROVIDER_OPTIONS = [
  { id: 'manual', label: 'Manual / Unsupported by Free API' },
  { id: 'twelvedata', label: 'Twelve Data' },
  { id: 'eodhd', label: 'EODHD' },
  { id: 'alphavantage', label: 'Alpha Vantage' }
];

export const DATA_STATUS_LABELS = {
  untracked: 'NO QUOTE YET',
  manual: 'MANUAL QUOTE',
  unsupported: 'API UNSUPPORTED',
  cached: 'CACHED',
  live: 'LIVE / SYNCED'
};

export const GLOBAL_EXCHANGES = [
  { exchange: 'NASDAQ', mic: 'XNAS', country: 'United States', currency: 'USD', suffix: '' },
  { exchange: 'NYSE', mic: 'XNYS', country: 'United States', currency: 'USD', suffix: '' },
  { exchange: 'NYSE Arca', mic: 'ARCX', country: 'United States', currency: 'USD', suffix: '' },
  { exchange: 'XETRA', mic: 'XETR', country: 'Germany', currency: 'EUR', suffix: '.DE' },
  { exchange: 'Euronext Amsterdam', mic: 'XAMS', country: 'Netherlands', currency: 'EUR', suffix: '.AS' },
  { exchange: 'Euronext Paris', mic: 'XPAR', country: 'France', currency: 'EUR', suffix: '.PA' },
  { exchange: 'Borsa Italiana', mic: 'XMIL', country: 'Italy', currency: 'EUR', suffix: '.MI' },
  { exchange: 'London Stock Exchange', mic: 'XLON', country: 'United Kingdom', currency: 'GBP', suffix: '.L' },
  { exchange: 'SIX Swiss Exchange', mic: 'XSWX', country: 'Switzerland', currency: 'CHF', suffix: '.SW' },
  { exchange: 'Tokyo Stock Exchange', mic: 'XTKS', country: 'Japan', currency: 'JPY', suffix: '.T' },
  { exchange: 'Casablanca Stock Exchange', mic: 'XCAS', country: 'Morocco', currency: 'MAD', suffix: '' },
  { exchange: 'Toronto Stock Exchange', mic: 'XTSE', country: 'Canada', currency: 'CAD', suffix: '.TO' }
];

/**
 * Metadata-only Global Reference Directory for quick search & exchange selection.
 * Includes multiple listings for the same ETF/company to enforce exchange awareness.
 * ZERO prices or returns are stored here.
 */
export const REFERENCE_INSTRUMENTS = [
  {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'Stock',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'AAPL',
    isin: 'US0378331005',
    sector: 'Information Technology',
    industry: 'Consumer Hardware & Ecosystem',
    description: 'Designs, manufactures, and markets smartphones, personal computers, tablets, wearables, and services.'
  },
  {
    symbol: 'MSFT',
    name: 'Microsoft Corporation',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'Stock',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'MSFT',
    isin: 'US5949181045',
    sector: 'Information Technology',
    industry: 'Enterprise Software & Cloud',
    description: 'Develops software, cloud infrastructure (Azure), productivity tools, and enterprise services.'
  },
  {
    symbol: 'NVDA',
    name: 'NVIDIA Corporation',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'Stock',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'NVDA',
    isin: 'US67066G1040',
    sector: 'Information Technology',
    industry: 'Semiconductors',
    description: 'Designs graphics processing units (GPUs) and accelerated computing platforms.'
  },
  {
    symbol: 'AMZN',
    name: 'Amazon.com, Inc.',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'Stock',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'AMZN',
    isin: 'US0231351067',
    sector: 'Consumer Discretionary',
    industry: 'E-Commerce & Cloud Computing',
    description: 'Global e-commerce marketplace, digital media, and Amazon Web Services (AWS) cloud provider.'
  },
  {
    symbol: 'GOOGL',
    name: 'Alphabet Inc. (Class A)',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'Stock',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'GOOGL',
    isin: 'US02079K3059',
    sector: 'Communication Services',
    industry: 'Interactive Media & Search',
    description: 'Parent company of Google Search, YouTube, Android, and Google Cloud.'
  },
  {
    symbol: 'VOO',
    name: 'Vanguard S&P 500 ETF',
    exchange: 'NYSE Arca',
    mic: 'ARCX',
    country: 'United States',
    assetType: 'ETF',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'VOO',
    isin: 'US9229083632',
    sector: 'Broad Equity Index',
    industry: 'US Large Cap ETF',
    description: 'Tracks the performance of the S&P 500 Index of large-capitalization US equities.'
  },
  {
    symbol: 'SPY',
    name: 'SPDR S&P 500 ETF Trust',
    exchange: 'NYSE Arca',
    mic: 'ARCX',
    country: 'United States',
    assetType: 'ETF',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'SPY',
    isin: 'US78462F1030',
    sector: 'Broad Equity Index',
    industry: 'US Large Cap ETF',
    description: 'Exchange-traded fund designed to track the S&P 500 Index.'
  },
  {
    symbol: 'QQQ',
    name: 'Invesco QQQ Trust',
    exchange: 'NASDAQ',
    mic: 'XNAS',
    country: 'United States',
    assetType: 'ETF',
    currency: 'USD',
    provider: 'twelvedata',
    providerSymbol: 'QQQ',
    isin: 'US46090E1038',
    sector: 'Broad Equity Index',
    industry: 'US Nasdaq-100 ETF',
    description: 'Tracks the Nasdaq-100 Index comprising the largest non-financial companies listed on Nasdaq.'
  },
  {
    symbol: 'VWCE',
    name: 'Vanguard FTSE All-World UCITS ETF (Acc)',
    exchange: 'XETRA',
    mic: 'XETR',
    country: 'Germany',
    assetType: 'ETF',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'VWCE.DE',
    isin: 'IE00BK5BQT80',
    sector: 'Global Equity Index',
    industry: 'UCITS Global All-Cap ETF',
    description: 'UCITS accumulating ETF providing global developed and emerging market equity exposure (EUR listing).'
  },
  {
    symbol: 'VWCE',
    name: 'Vanguard FTSE All-World UCITS ETF (Acc)',
    exchange: 'Borsa Italiana',
    mic: 'XMIL',
    country: 'Italy',
    assetType: 'ETF',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'VWCE.MI',
    isin: 'IE00BK5BQT80',
    sector: 'Global Equity Index',
    industry: 'UCITS Global All-Cap ETF',
    description: 'UCITS accumulating ETF providing global developed and emerging market equity exposure (Milan listing).'
  },
  {
    symbol: 'IWDA',
    name: 'iShares Core MSCI World UCITS ETF (Acc)',
    exchange: 'Euronext Amsterdam',
    mic: 'XAMS',
    country: 'Netherlands',
    assetType: 'ETF',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'IWDA.AS',
    isin: 'IE00B4L5Y983',
    sector: 'Global Developed Equity',
    industry: 'UCITS Developed World ETF',
    description: 'Tracks the MSCI World Index across developed market equities (Amsterdam EUR listing).'
  },
  {
    symbol: 'IWDA',
    name: 'iShares Core MSCI World UCITS ETF (Acc)',
    exchange: 'London Stock Exchange',
    mic: 'XLON',
    country: 'United Kingdom',
    assetType: 'ETF',
    currency: 'USD',
    provider: 'eodhd',
    providerSymbol: 'IWDA.L',
    isin: 'IE00B4L5Y983',
    sector: 'Global Developed Equity',
    industry: 'UCITS Developed World ETF',
    description: 'Tracks the MSCI World Index across developed market equities (London USD listing).'
  },
  {
    symbol: 'CSPX',
    name: 'iShares Core S&P 500 UCITS ETF (Acc)',
    exchange: 'London Stock Exchange',
    mic: 'XLON',
    country: 'United Kingdom',
    assetType: 'ETF',
    currency: 'USD',
    provider: 'eodhd',
    providerSymbol: 'CSPX.L',
    isin: 'IE00B5BMR087',
    sector: 'Broad Equity Index',
    industry: 'UCITS US Large Cap ETF',
    description: 'Accumulating UCITS ETF tracking the S&P 500 Index.'
  },
  {
    symbol: 'EUNL',
    name: 'iShares Core MSCI World UCITS ETF (Acc)',
    exchange: 'XETRA',
    mic: 'XETR',
    country: 'Germany',
    assetType: 'ETF',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'EUNL.DE',
    isin: 'IE00B4L5Y983',
    sector: 'Global Developed Equity',
    industry: 'UCITS Developed World ETF',
    description: 'German XETRA EUR-traded ticker for iShares Core MSCI World UCITS ETF.'
  },
  {
    symbol: 'SAP',
    name: 'SAP SE',
    exchange: 'XETRA',
    mic: 'XETR',
    country: 'Germany',
    assetType: 'Stock',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'SAP.DE',
    isin: 'DE0007164600',
    sector: 'Information Technology',
    industry: 'Enterprise Application Software',
    description: 'Global provider of enterprise resource planning (ERP) and business software.'
  },
  {
    symbol: 'ASML',
    name: 'ASML Holding N.V.',
    exchange: 'Euronext Amsterdam',
    mic: 'XAMS',
    country: 'Netherlands',
    assetType: 'Stock',
    currency: 'EUR',
    provider: 'eodhd',
    providerSymbol: 'ASML.AS',
    isin: 'NL0010273215',
    sector: 'Information Technology',
    industry: 'Semiconductor Equipment',
    description: 'Supplies photolithography systems essential for semiconductor manufacturing.'
  },
  {
    symbol: '7203',
    name: 'Toyota Motor Corporation',
    exchange: 'Tokyo Stock Exchange',
    mic: 'XTKS',
    country: 'Japan',
    assetType: 'Stock',
    currency: 'JPY',
    provider: 'eodhd',
    providerSymbol: '7203.T',
    isin: 'JP3633400001',
    sector: 'Consumer Discretionary',
    industry: 'Automobiles',
    description: 'Global automotive manufacturer headquartered in Toyota City, Japan.'
  },
  {
    symbol: '6758',
    name: 'Sony Group Corporation',
    exchange: 'Tokyo Stock Exchange',
    mic: 'XTKS',
    country: 'Japan',
    assetType: 'Stock',
    currency: 'JPY',
    provider: 'eodhd',
    providerSymbol: '6758.T',
    isin: 'JP3435000009',
    sector: 'Consumer Discretionary',
    industry: 'Consumer Electronics & Entertainment',
    description: 'Japanese multinational conglomerate spanning gaming, music, pictures, imaging sensors, and electronics.'
  }
];

function sanitizeSegment(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9._-]/g, '_');
}

export function buildInstrumentId({ country, mic, exchange, symbol }) {
  const region = sanitizeSegment(country || 'GLOBAL');
  const venue = sanitizeSegment(mic || exchange || 'OTC');
  const ticker = sanitizeSegment(symbol);
  return `${region}:${venue}:${ticker}`;
}

export function searchReferenceCatalog(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return REFERENCE_INSTRUMENTS.slice(0, 8);

  return REFERENCE_INSTRUMENTS.filter(
    (item) =>
      item.symbol.toLowerCase().includes(q) ||
      item.name.toLowerCase().includes(q) ||
      item.exchange.toLowerCase().includes(q) ||
      item.isin.toLowerCase().includes(q) ||
      item.country.toLowerCase().includes(q)
  );
}

export function validateInstrumentInput(input, existingId = null) {
  const errors = [];

  const symbol = String(input.symbol || '').trim().toUpperCase();
  const name = String(input.name || '').trim();
  const exchange = String(input.exchange || '').trim();
  const mic = String(input.mic || '').trim().toUpperCase();
  const country = String(input.country || '').trim();
  const assetType = String(input.assetType || 'Stock').trim();
  const currency = String(input.currency || 'USD').trim().toUpperCase();
  const provider = String(input.provider || 'manual').trim().toLowerCase();
  const providerSymbol = String(input.providerSymbol || symbol).trim();
  const isin = String(input.isin || '').trim().toUpperCase();
  const sector = String(input.sector || '').trim();
  const industry = String(input.industry || '').trim();
  const description = String(input.description || '').trim();
  const watchlistGroup = String(input.watchlistGroup || 'Core Global').trim() || 'Core Global';

  if (!symbol) errors.push('Ticker symbol is required.');
  if (!name) errors.push('Instrument name is required.');
  if (!exchange) errors.push('Exchange is required (tickers are not globally unique).');
  if (!country) errors.push('Country is required.');
  if (!currency || currency.length < 3) errors.push('Valid 3-letter trading currency (e.g., USD, EUR, MAD, JPY) is required.');

  if (isin && !/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) {
    errors.push('ISIN format must be 12 alphanumeric characters (e.g., IE00BK5BQT80), or leave blank.');
  }

  let price = input.price !== undefined && input.price !== '' && input.price !== null ? Number(input.price) : null;
  let previousClose =
    input.previousClose !== undefined && input.previousClose !== '' && input.previousClose !== null
      ? Number(input.previousClose)
      : null;

  if (price !== null && (Number.isNaN(price) || price < 0)) {
    errors.push('Manual price must be a non-negative number or blank.');
  }
  if (previousClose !== null && (Number.isNaN(previousClose) || previousClose < 0)) {
    errors.push('Previous close must be a non-negative number or blank.');
  }

  let change = null;
  let changePercent = null;
  if (price !== null && previousClose !== null && previousClose > 0) {
    change = price - previousClose;
    changePercent = (change / previousClose) * 100;
  }

  let dataStatus = String(input.dataStatus || 'untracked');
  if (price !== null) {
    dataStatus = input.dataStatus === 'cached' || input.dataStatus === 'live' ? input.dataStatus : 'manual';
  } else if (provider === 'manual') {
    dataStatus = 'unsupported';
  } else {
    dataStatus = 'untracked';
  }

  const now = new Date().toISOString();
  const id = existingId || buildInstrumentId({ country, mic, exchange, symbol });

  const normalized = {
    id,
    symbol,
    name,
    exchange,
    mic,
    country,
    assetType: ASSET_TYPES.includes(assetType) ? assetType : 'Other',
    currency: SUPPORTED_CURRENCIES.includes(currency) ? currency : currency,
    provider,
    providerSymbol,
    isin,
    sector,
    industry,
    description,
    watchlistGroup,
    favorite: Boolean(input.favorite),
    price,
    previousClose,
    change,
    changePercent,
    lastUpdated: price !== null ? (input.lastUpdated || now) : null,
    dataStatus,
    createdAt: input.createdAt || now,
    updatedAt: now
  };

  return {
    valid: errors.length === 0,
    errors,
    normalized
  };
}

export async function getAllInstruments() {
  const list = await getAll('instruments');
  return list.sort((a, b) => {
    if (Boolean(b.favorite) !== Boolean(a.favorite)) {
      return b.favorite ? 1 : -1;
    }
    return a.symbol.localeCompare(b.symbol);
  });
}

export async function getInstrumentById(id) {
  return getByKey('instruments', id);
}

export async function saveInstrument(record) {
  return putRecord('instruments', record);
}

export async function removeInstrument(id) {
  return deleteRecord('instruments', id);
}

export async function toggleInstrumentFavorite(id) {
  const existing = await getByKey('instruments', id);
  if (!existing) return null;
  const updated = {
    ...existing,
    favorite: !existing.favorite,
    updatedAt: new Date().toISOString()
  };
  await putRecord('instruments', updated);
  return updated;
}

export async function updateManualQuote(id, { price, previousClose, dataStatus }) {
  const existing = await getByKey('instruments', id);
  if (!existing) throw new Error('Instrument not found in local database.');

  const parsedPrice = price === '' || price === null || price === undefined ? null : Number(price);
  const parsedPrev =
    previousClose === '' || previousClose === null || previousClose === undefined
      ? null
      : Number(previousClose);

  if (parsedPrice !== null && (Number.isNaN(parsedPrice) || parsedPrice < 0)) {
    throw new Error('Price must be a valid non-negative number.');
  }
  if (parsedPrev !== null && (Number.isNaN(parsedPrev) || parsedPrev < 0)) {
    throw new Error('Previous close must be a valid non-negative number.');
  }

  let change = null;
  let changePercent = null;
  if (parsedPrice !== null && parsedPrev !== null && parsedPrev > 0) {
    change = parsedPrice - parsedPrev;
    changePercent = (change / parsedPrev) * 100;
  }

  const now = new Date().toISOString();
  const nextStatus =
    parsedPrice !== null
      ? 'manual'
      : dataStatus === 'unsupported'
        ? 'unsupported'
        : 'untracked';

  const updated = {
    ...existing,
    price: parsedPrice,
    previousClose: parsedPrev,
    change,
    changePercent,
    lastUpdated: parsedPrice !== null ? now : null,
    dataStatus: nextStatus,
    updatedAt: now
  };

  await putRecord('instruments', updated);
  return updated;
}
