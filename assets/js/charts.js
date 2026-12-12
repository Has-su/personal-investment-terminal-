/**
 * Financial Chart Rendering Engine
 * - Wraps TradingView Lightweight Charts™ (Apache 2.0) for interactive time-series & OHLC charts.
 * - Provides crisp inline SVG Donut charts for multi-dimension asset allocation.
 * Never fabricates historical data points when data is unavailable.
 */

import { formatMoneyPref } from './settings.js';

const activeCharts = new Map();

export const ALLOCATION_PALETTE = [
  '#F0B429', // Amber
  '#20C997', // Emerald
  '#5DA9E9', // Steel Blue
  '#A78BFA', // Muted Violet
  '#F59E0B', // Warm Gold
  '#38BDF8', // Cyan
  '#FB7185', // Coral
  '#94A3B8'  // Slate
];

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function destroyAllCharts() {
  for (const entry of activeCharts.values()) {
    try {
      entry.resizeObserver?.disconnect();
      entry.chart?.remove();
    } catch {
      // Ignore already detached nodes
    }
  }
  activeCharts.clear();
}

export function isLightweightChartsLoaded() {
  return typeof window !== 'undefined' && Boolean(window.LightweightCharts?.createChart);
}

/**
 * Mounts an interactive TradingView Lightweight Charts canvas inside containerEl.
 * Supports both Lightweight Charts v5 (addSeries(Type, opts)) and v4 (addAreaSeries, etc.).
 */
export function mountTimeSeriesChart(
  containerEl,
  {
    data = [],
    seriesType = 'area',
    volumeData = [],
    markers = [],
    currency = 'USD',
    height = 280
  }
) {
  if (!containerEl) return null;

  const existing = activeCharts.get(containerEl);
  if (existing) {
    existing.resizeObserver?.disconnect();
    existing.chart?.remove();
    activeCharts.delete(containerEl);
  }

  if (!isLightweightChartsLoaded()) {
    containerEl.innerHTML = `
      <div class="empty-state" style="padding:28px 16px;">
        <div class="empty-state-icon">TV</div>
        <div class="empty-state-title">TradingView Lightweight Charts Unavailable Offline</div>
        <div class="empty-state-desc">
          Unable to load the Lightweight Charts library. Check your internet connection or place a local standalone copy inside <code>vendor/lightweight-charts/</code>.
        </div>
      </div>
    `;
    return null;
  }

  if (!Array.isArray(data) || data.length === 0) {
    return null;
  }

  containerEl.innerHTML = '';
  const LWC = window.LightweightCharts;
  const decimals = currency === 'JPY' ? 0 : 2;

  const chart = LWC.createChart(containerEl, {
    width: containerEl.clientWidth || 640,
    height,
    autoSize: true,
    layout: {
      background: { color: '#11161B' },
      textColor: '#87919D',
      fontFamily: '"JetBrains Mono", Consolas, monospace',
      fontSize: 11,
      attributionLogo: false
    },
    grid: {
      vertLines: { color: '#1C232B' },
      horzLines: { color: '#1C232B' }
    },
    crosshair: {
      mode: LWC.CrosshairMode?.Normal ?? 0,
      vertLine: { color: '#F0B429', width: 1, style: 2, labelBackgroundColor: '#20272F' },
      horzLine: { color: '#F0B429', width: 1, style: 2, labelBackgroundColor: '#20272F' }
    },
    rightPriceScale: {
      borderColor: '#2A323C'
    },
    timeScale: {
      borderColor: '#2A323C',
      timeVisible: false
    },
    localization: {
      priceFormatter: (price) => `${Number(price).toFixed(decimals)} ${currency}`
    }
  });

  let mainSeries = null;
  const useV5 = typeof chart.addSeries === 'function';

  if (seriesType === 'candlestick') {
    const opts = {
      upColor: '#20C997',
      downColor: '#F05D5E',
      borderVisible: false,
      wickUpColor: '#20C997',
      wickDownColor: '#F05D5E'
    };
    mainSeries = useV5 && LWC.CandlestickSeries
      ? chart.addSeries(LWC.CandlestickSeries, opts)
      : chart.addCandlestickSeries(opts);
  } else if (seriesType === 'line') {
    const opts = {
      color: '#F0B429',
      lineWidth: 2,
      crosshairMarkerVisible: true,
      crosshairMarkerRadius: 4
    };
    mainSeries = useV5 && LWC.LineSeries
      ? chart.addSeries(LWC.LineSeries, opts)
      : chart.addLineSeries(opts);
  } else {
    const opts = {
      lineColor: '#F0B429',
      topColor: 'rgba(240, 180, 41, 0.32)',
      bottomColor: 'rgba(240, 180, 41, 0.02)',
      lineWidth: 2
    };
    mainSeries = useV5 && LWC.AreaSeries
      ? chart.addSeries(LWC.AreaSeries, opts)
      : chart.addAreaSeries(opts);
  }

  mainSeries.setData(data);

  if (Array.isArray(markers) && markers.length > 0 && typeof LWC.createSeriesMarkers === 'function') {
    LWC.createSeriesMarkers(mainSeries, markers);
  } else if (Array.isArray(markers) && markers.length > 0 && typeof mainSeries.setMarkers === 'function') {
    mainSeries.setMarkers(markers);
  }

  if (Array.isArray(volumeData) && volumeData.length > 0) {
    const volOpts = {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      scaleMargins: { top: 0.78, bottom: 0 }
    };
    const volSeries = useV5 && LWC.HistogramSeries
      ? chart.addSeries(LWC.HistogramSeries, volOpts)
      : chart.addHistogramSeries(volOpts);
    volSeries.setData(volumeData);
  }

  chart.timeScale().fitContent();

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      if (containerEl.clientWidth > 0) {
        chart.applyOptions({ width: containerEl.clientWidth });
      }
    });
    resizeObserver.observe(containerEl);
  }

  activeCharts.set(containerEl, { chart, mainSeries, resizeObserver });
  return chart;
}

/**
 * Renders a crisp terminal-style SVG Donut Chart + Interactive Color Legend.
 */
export function renderDonutChartSvg(items, { centerLabel = 'TOTAL', centerValue = '—', currency = 'USD', settings }) {
  if (!items || items.length === 0) {
    return '<div class="text-muted" style="padding:24px;text-align:center;">No allocation slices to display.</div>';
  }

  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 66;
  const strokeWidth = 24;
  const circumference = 2 * Math.PI * radius;

  let cumulativePct = 0;
  const segments = items.map((item, idx) => {
    const pct = Math.max(0, Math.min(100, item.pct || 0));
    const dash = (pct / 100) * circumference;
    const offset = -((cumulativePct / 100) * circumference);
    cumulativePct += pct;
    const color = ALLOCATION_PALETTE[idx % ALLOCATION_PALETTE.length];
    return {
      ...item,
      color,
      dash,
      offset
    };
  });

  return `
    <div class="donut-layout">
      <div class="donut-svg-wrap">
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg" role="img" aria-label="Asset allocation donut chart">
          <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="#20272F" stroke-width="${strokeWidth}" />
          ${segments
            .map(
              (seg) => `
            <circle
              cx="${cx}"
              cy="${cy}"
              r="${radius}"
              fill="none"
              stroke="${seg.color}"
              stroke-width="${strokeWidth}"
              stroke-dasharray="${seg.dash.toFixed(2)} ${circumference.toFixed(2)}"
              stroke-dashoffset="${seg.offset.toFixed(2)}"
              transform="rotate(-90 ${cx} ${cy})"
            >
              <title>${escapeHtml(seg.label)}: ${escapeHtml(formatMoneyPref(seg.value, currency, settings))} (${seg.pct.toFixed(2)}%)</title>
            </circle>
          `
            )
            .join('')}
        </svg>
        <div class="donut-center">
          <span class="donut-center-label">${escapeHtml(centerLabel)}</span>
          <span class="donut-center-value">${escapeHtml(centerValue)}</span>
        </div>
      </div>

      <div class="donut-legend">
        ${segments
          .map(
            (seg) => `
          <div class="donut-legend-row">
            <span class="donut-legend-label">
              <span class="legend-swatch" style="background:${seg.color};"></span>
              <span>${escapeHtml(seg.label)}</span>
            </span>
            <span class="mono">${seg.pct.toFixed(1)}%</span>
          </div>
        `
          )
          .join('')}
      </div>
    </div>
  `;
}
