/**
 * Navigation Controller
 * Manages route metadata, sidebar active states, URL hash routing,
 * keyboard shortcuts (1-9), and mobile/tablet drawer behavior.
 */

export const ROUTES = [
  {
    id: 'dashboard',
    code: '01',
    label: 'Dashboard / Overview',
    title: '01 DASHBOARD / OVERVIEW',
    subtitle: 'Command center for global holdings, performance, and market watchlists'
  },
  {
    id: 'watchlist',
    code: '02',
    label: 'Watchlist',
    title: '02 WATCHLIST',
    subtitle: 'Multi-exchange global stocks and ETFs monitoring'
  },
  {
    id: 'portfolio',
    code: '03',
    label: 'Portfolio / Holdings',
    title: '03 PORTFOLIO / HOLDINGS',
    subtitle: 'Transaction-derived holdings, weighted average cost basis, and multi-currency valuation'
  },
  {
    id: 'transactions',
    code: '04',
    label: 'Transactions',
    title: '04 TRANSACTIONS',
    subtitle: 'Immutable ledger for buys, sells, dividends, fees, splits, and cash movements'
  },
  {
    id: 'analytics',
    code: '05',
    label: 'Performance & Analytics',
    title: '05 PERFORMANCE & ANALYTICS',
    subtitle: 'Historical valuation snapshots, return decomposition, and holding attribution'
  },
  {
    id: 'dividends',
    code: '06',
    label: 'Dividends',
    title: '06 DIVIDENDS',
    subtitle: 'Dividend income tracking, withholding tax accounting, and payment schedule'
  },
  {
    id: 'allocation',
    code: '07',
    label: 'Asset Allocation',
    title: '07 ASSET ALLOCATION',
    subtitle: 'Portfolio exposure by instrument, country, exchange, sector, currency, and asset type'
  },
  {
    id: 'explorer',
    code: '08',
    label: 'Market Data Explorer',
    title: '08 MARKET DATA EXPLORER',
    subtitle: 'Instrument metadata inspection, normalized provider quotes, and OHLC chart workspace'
  },
  {
    id: 'settings',
    code: '09',
    label: 'Settings & Data',
    title: '09 SETTINGS & DATA MANAGEMENT',
    subtitle: 'Preferences, reporting currency, local IndexedDB status, backup export/import, and provider config'
  }
];

const ROUTE_MAP = new Map(ROUTES.map((route) => [route.id, route]));

export function getRouteMeta(viewId) {
  return ROUTE_MAP.get(viewId) || ROUTES[0];
}

export function initNavigation({ onRouteChange }) {
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const openBtn = document.getElementById('mobile-menu-btn');
  const closeBtn = document.getElementById('sidebar-close-btn');
  const navContainer = document.getElementById('sidebar-nav');
  const titleEl = document.getElementById('topbar-view-title');
  const subtitleEl = document.getElementById('topbar-view-subtitle');

  function openDrawer() {
    sidebar.classList.add('is-open');
    backdrop.hidden = false;
    if (openBtn) openBtn.setAttribute('aria-expanded', 'true');
  }

  function closeDrawer() {
    sidebar.classList.remove('is-open');
    backdrop.hidden = true;
    if (openBtn) openBtn.setAttribute('aria-expanded', 'false');
  }

  function syncActiveNav(viewId) {
    const meta = getRouteMeta(viewId);
    if (titleEl) titleEl.textContent = meta.title;
    if (subtitleEl) subtitleEl.textContent = meta.subtitle;

    const buttons = navContainer.querySelectorAll('.nav-item');
    buttons.forEach((btn) => {
      const isActive = btn.dataset.view === meta.id;
      btn.classList.toggle('is-active', isActive);
      if (isActive) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    });
  }

  function navigateTo(viewId, { updateHash = true } = {}) {
    const meta = getRouteMeta(viewId);
    syncActiveNav(meta.id);
    if (updateHash && window.location.hash !== `#${meta.id}`) {
      window.location.hash = `#${meta.id}`;
    }
    closeDrawer();
    onRouteChange(meta.id);
  }

  // Click delegation on sidebar buttons
  navContainer.addEventListener('click', (event) => {
    const btn = event.target.closest('.nav-item');
    if (!btn) return;
    navigateTo(btn.dataset.view);
  });

  // Mobile/Tablet drawer controls
  if (openBtn) openBtn.addEventListener('click', openDrawer);
  if (closeBtn) closeBtn.addEventListener('click', closeDrawer);
  if (backdrop) backdrop.addEventListener('click', closeDrawer);

  // Hash navigation support (browser back/forward)
  window.addEventListener('hashchange', () => {
    const hashId = window.location.hash.replace('#', '').trim();
    const meta = getRouteMeta(hashId);
    syncActiveNav(meta.id);
    onRouteChange(meta.id);
  });

  // Keyboard shortcuts: Escape closes drawer; keys 1-9 switch terminal modules
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeDrawer();
      return;
    }

    const activeTag = document.activeElement?.tagName;
    if (
      activeTag === 'INPUT' ||
      activeTag === 'TEXTAREA' ||
      activeTag === 'SELECT' ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }

    const index = Number.parseInt(event.key, 10) - 1;
    if (index >= 0 && index < ROUTES.length) {
      navigateTo(ROUTES[index].id);
    }
  });

  const initialHash = window.location.hash.replace('#', '').trim();
  const initialRoute = getRouteMeta(initialHash).id;
  syncActiveNav(initialRoute);

  return {
    initialRoute,
    navigateTo
  };
}
