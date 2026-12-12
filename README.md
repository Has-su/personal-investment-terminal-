# Personal Global Stocks & ETFs Investment Terminal

A **local-first, zero-cost ($0/month), Bloomberg-inspired personal investment workstation** built with Vanilla HTML5, CSS3, and ES6+ JavaScript modules, using browser `IndexedDB` for private portfolio storage and GitHub Pages + GitHub Actions for free static hosting and optional scheduled public market-data updates.

> **Disclaimer:** This application is strictly an informational and personal record-keeping tool. It does not execute trades, connect to brokerage accounts, or provide investment advice. Market quotes may be delayed, incomplete, or unavailable depending on free data-provider allowances.

---

## Key Capabilities

- **01 Dashboard / Overview:** Multi-currency KPIs distinguishing daily market change, unrealized P/L, realized P/L, paid dividends, and total return, with interactive valuation chart and watchlist preview.
- **02 Global Watchlist:** Exchange-aware instrument registry (`Country:MIC:Symbol`), built-in metadata reference directory (US, Europe, Japan), custom global exchanges (including Casablanca `XCAS` / `MAD`), watchlist groups, favorites, filtering, sorting, and manual quote entry.
- **03 Portfolio & Holdings:** Transaction-derived weighted-average cost accounting using exact 8-decimal `BigInt` math (`calculations.js`), multi-currency FX conversion, and explicit incomplete-data warnings when a price or FX rate is missing.
- **04 Transactions:** Full ledger for `BUY`, `SELL`, `DIVIDEND`, `DEPOSIT`, `WITHDRAWAL`, `FEE`, `STOCK_SPLIT`, and `ADJUSTMENT` with overselling prevention.
- **05 Performance & Analytics:** Interactive TradingView Lightweight Charts™ (Apache 2.0) historical valuation chart (`1D`–`ALL`) backed by actual dated local snapshots (`portfolioSnapshots`).
- **06 Dividends:** Gross/tax/fee/net dividend ledger, strict separation of `PAID` cash from `ANNOUNCED`/`EXPECTED` payouts, monthly/annual/asset breakdowns, and Dividend Calendar.
- **07 Asset Allocation:** Interactive SVG Donut & table breakdowns across 7 dimensions (`Instrument`, `Asset Type`, `Currency`, `Country`, `Exchange`, `Sector`, `Industry`) with explicit non-double-counting ETF treatment.
- **08 Market Data Explorer:** Structured metadata inspection, normalized quote/OHLC fetch, Candlestick/Area/Line + Volume + Dividend Marker charts.
- **09 Settings & Data Management:** Persistent preferences, local-only masked API keys, zero-key live FX sync (`ExchangeRate-API` + `Frankfurter`), JSON backup export/import with duplicate detection, and IndexedDB store inspector.

---

## Local Development (Windows + Ubuntu WSL)

1. Open your **Ubuntu (WSL)** terminal inside the project directory:
   ```bash
   cd ~/personal-investment-terminal
```
Start a lightweight local static server (required for ES6 modules):

```bash
python3 -m http.server 8000
```
Open Chrome
 or Edge
 on Windows and visit:
Main Terminal: http://localhost:8000
Financial & Backup QA Test Suite: http://localhost:8000/tests/calculations.test.html
Optional local sync test (updates FX rates inside data/market-data.json without needing API keys):

```bash
node scripts/sync-market-data.js
```

Deploying to GitHub Pages ($0/Month)
Privacy Check Before Pushing:
 Free GitHub Pages uses a public
 repository. Your personal holdings, transactions, and dividends live inside your browser's IndexedDB and are never
 stored in project files. Always keep downloaded JSON backups outside the repository (protected by .gitignore).
Step 1: Initialize Git & Push from Ubuntu (WSL)

```bash
git init
git add .
git status
```
Verify git status shows ONLY application files (and NO personal backup .json files or .env files!). Then commit and push:

```bash
git branch -M main
git commit -m "feat: Personal Global Investment Terminal v1.0.0"
git remote add origin https://github.com/YOUR_USERNAME/personal-investment-terminal.git
git push -u origin main
```
Step 2: Enable GitHub Pages
Open your repository on GitHub → Settings
 → Pages
.
Under Build and deployment
, set Source
 to Deploy from a branch
.
Select branch main
 and folder / (root)
, then click Save
.
Wait ~1 minute and visit https://YOUR_USERNAME.github.io/personal-investment-terminal/.
Step 3: Optional Automated Market-Data Sync (GitHub Actions)
Go to Settings
 → Actions
 → General
 → Workflow permissions
 and enable Read and write permissions
 (so the bot can commit updated data/market-data.json).
(Optional)
 Go to Settings
 → Secrets and variables
 → Actions
 and add free API secrets:
TWELVEDATA_API_KEY
EODHD_API_KEY
ALPHAVANTAGE_API_KEY
Go to Actions
 → Scheduled Public Market Data Sync
 → Run workflow
 to test immediately (works even with zero secrets for free FX rates!).

Phase 10 Final Quality Assurance Checklist
Open tests/calculations.test.html and verify all 12/12
 assertions show green PASS.
Verify all 9 sidebar routes (01–09) load cleanly with zero console errors (F12 DevTools).
Verify Demo Mode
 toggles ON/OFF cleanly without polluting local IndexedDB data.
Verify mobile/tablet drawer navigation and horizontal table scrolling work smoothly.
Verify Settings
 (BASE CCY, Date Format, Number Format) persist across browser reload (F5).
Download a JSON backup in 09 Settings & Data and verify import validation + duplicate detection.
Verify deployed GitHub Pages URL (https://.../personal-investment-terminal/) loads all relative assets, data/sample-demo.json, and data/market-data.json with zero 404s.

Attributions
Charts powered by TradingView Lightweight Charts™
 (Apache License 2.0).
Foreign exchange rates powered by Rates By Exchange Rate API
 and Frankfurter
.

