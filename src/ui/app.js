import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps/app-with-deps';
import { DEFAULT_RANGE } from '../../lib/dashboard.mjs';
import { shouldAutoOpenUpdatePanel } from './update-panel.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const AUTO_POLL_INTERVAL_MS = 30000;
const AUTO_REFRESH_COOLDOWN_MS = 2000;
const POINTER_REFRESH_COOLDOWN_MS = 5000;
const STALE_TOOL_RESULT_MS = 3000;
const autoOpenedUpdateVersions = new Set();

const uiState = {
  payload: null,
  loading: true,
  receivedInitial: false,
  heatmapMetric: 'tokens',
  projectMetric: 'tokens',
  selectedProjectId: null,
  projectsExpanded: false,
  customStart: '',
  customEnd: '',
  update: null,
  updatePanelOpen: false,
  updateBusy: false,
  updateChecking: false,
  hotReloadNotice: null
};

const RANGE_OPTIONS = [
  { value: 'today', label: '今天' },
  { value: 'weeklyQuota', label: '本轮额度内' },
  { value: '24h', label: '最近 24 小时' },
  { value: 'yesterday', label: '昨天' },
  { value: 'week', label: '本周' },
  { value: '7d', label: '最近 7 天' },
  { value: 'month', label: '本月' },
  { value: '30d', label: '最近 30 天' },
  { value: 'all', label: '全部时间' },
  { sep: true },
  { value: 'custom', label: '自定义日期…' }
];
const RANGE_LABELS = Object.fromEntries(RANGE_OPTIONS.filter(o => o.value).map(o => [o.value, o.label]));

const contentEl = document.getElementById('us-content');
const errorEl = document.getElementById('us-error');
const titleHeadingEl = document.getElementById('us-title');
const versionBtnEl = document.getElementById('us-version-btn');
const subtitleEl = document.getElementById('us-subtitle');
const rangeDropdownEl = document.getElementById('us-range-dropdown');
const rangeTriggerEl = document.getElementById('us-range-trigger');
const rangeLabelEl = document.getElementById('us-range-label');
const rangeMenuEl = document.getElementById('us-range-menu');
const customDatesEl = document.getElementById('us-custom-dates');
const dateStartEl = document.getElementById('us-date-start');
const dateEndEl = document.getElementById('us-date-end');
const rangeSummaryEl = document.getElementById('us-range-summary');
const updatedAtEl = document.getElementById('us-updated-at');
const updateBtnEl = document.getElementById('us-update-btn');
const updateDotEl = document.getElementById('us-update-dot');
const updateBtnLabelEl = document.getElementById('us-update-btn-label');
const updateBannerEl = document.getElementById('us-update-banner');
const updatePanelEl = document.getElementById('us-update-panel');
const refreshBtn = document.getElementById('us-refresh');
const refreshIcon = document.getElementById('us-refresh-icon');
const tooltipEl = document.getElementById('us-tooltip');

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child === undefined || child === null || child === false) continue;
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  return node;
}

function svgEl(tag, attrs = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (!child) continue;
    node.appendChild(child);
  }
  return node;
}

function formatDateInput(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatClockTime(ms) {
  const d = new Date(ms);
  const now = new Date();
  const hms = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return hms;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hms}`;
}

function formatFullDateTime(ms) {
  const d = new Date(ms);
  return `${formatDateInput(ms)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

function prefs() {
  return uiState.payload?.prefs || { range: DEFAULT_RANGE, currency: 'USD', tokenUnit: 'compact', pricingMode: 'standard' };
}

function fxRate() {
  const r = uiState.payload?.fx?.rate;
  return typeof r === 'number' && Number.isFinite(r) && r >= 3 && r <= 15 ? r : 6.7;
}

function fmtToken(value) {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  const v = Number(value);
  if (prefs().tokenUnit === 'zh') {
    const strip = s => s.replace(/\.0+$|(\.\d*[1-9])0+$/, '$1');
    if (Math.abs(v) >= 1e8) return `${strip((v / 1e8).toFixed(2))}亿`;
    if (Math.abs(v) >= 1e4) return `${strip((v / 1e4).toFixed(Math.abs(v) >= 1e6 ? 1 : 2))}万`;
    return String(Math.round(v));
  }
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(v);
}

function fmtMoney(value) {
  if (value == null || !Number.isFinite(Number(value))) return '-';
  const isCny = prefs().currency === 'CNY';
  const amt = isCny ? Number(value) * fxRate() : Number(value);
  const abs = Math.abs(amt);
  return `${amt < 0 ? '-' : ''}${isCny ? '¥' : '$'}${abs.toFixed(abs !== 0 && abs < 0.01 ? 4 : 2)}`;
}

function fmtMetricValue(value, metric) {
  return metric === 'cost' ? fmtMoney(value) : fmtToken(value);
}

function cacheTone(pct) {
  if (pct == null) return 'neutral';
  if (pct >= 75) return 'high';
  if (pct > 0 && pct < 40) return 'low';
  return 'neutral';
}

function setError(message) {
  if (!message) {
    errorEl.hidden = true;
    errorEl.textContent = '';
  } else {
    errorEl.hidden = false;
    errorEl.textContent = message;
  }
}

function setLoading(loading) {
  uiState.loading = loading;
  refreshBtn.disabled = loading;
  refreshIcon.classList.toggle('us-spinning', loading);
}

function showTooltip(target, x, y) {
  const tip = target.getAttribute('data-tip');
  if (!tip) return;
  tooltipEl.textContent = tip;
  tooltipEl.hidden = false;
  const pad = 12;
  const rect = tooltipEl.getBoundingClientRect();
  let left = x + pad;
  let top = y + pad;
  if (left + rect.width > window.innerWidth - 8) left = Math.max(8, x - rect.width - pad);
  if (top + rect.height > window.innerHeight - 8) top = Math.max(8, y - rect.height - pad);
  tooltipEl.style.left = `${left}px`;
  tooltipEl.style.top = `${top}px`;
}

function hideTooltip() {
  tooltipEl.hidden = true;
}

document.addEventListener('pointerover', e => {
  const target = e.target?.closest?.('[data-tip]');
  if (target) showTooltip(target, e.clientX, e.clientY);
});
document.addEventListener('pointermove', e => {
  if (tooltipEl.hidden) return;
  const target = e.target?.closest?.('[data-tip]');
  if (target) showTooltip(target, e.clientX, e.clientY);
  else hideTooltip();
});
document.addEventListener('pointerout', e => {
  if (!e.relatedTarget?.closest?.('[data-tip]')) hideTooltip();
});
document.addEventListener('scroll', hideTooltip, { passive: true, capture: true });

function renderSegmentedTabs(items, currentValue, onChange, ariaLabel) {
  return el('div', { className: 'us-seg', role: 'group', 'aria-label': ariaLabel },
    items.map(([val, label]) => el('button', {
      type: 'button',
      className: 'us-tab',
      'aria-pressed': String(currentValue === val),
      onClick: () => {
        if (currentValue !== val) onChange(val);
      }
    }, label))
  );
}

function renderCard(title, body, right = null) {
  return el('section', { className: 'us-card' }, [
    el('div', { className: 'us-card-head' }, [
      el('h2', {}, title),
      right
    ]),
    body
  ]);
}

function renderSparkline(values = []) {
  const max = Math.max(1e-9, ...values);
  const w = 180;
  const h = 34;
  const step = values.length > 1 ? w / (values.length - 1) : w;
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 3 - (v / max) * (h - 7)).toFixed(1)}`);
  const d = pts.length ? `M ${pts.join(' L ')}` : `M 0,${h - 3} L ${w},${h - 3}`;
  const area = `${d} L ${w},${h} L 0,${h} Z`;
  return svgEl('svg', { class: 'us-spark', viewBox: `0 0 ${w} ${h}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' }, [
    svgEl('path', { d: area, fill: 'currentColor', opacity: '0.12' }),
    svgEl('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })
  ]);
}

function renderSkeleton() {
  const bar = (width, height) => el('span', { className: 'us-skel', style: { width, height } });
  return el('div', { className: 'us-stack', 'aria-busy': 'true' }, [
    el('div', { className: 'us-metrics' }, [0, 1, 2].map(() =>
      el('div', { className: 'us-card us-metric' }, [
        el('div', { className: 'us-metric-head' }, [bar('72px', '12px'), bar('28px', '28px')]),
        bar('96px', '26px'),
        bar('140px', '12px'),
        bar('100%', '34px')
      ])
    )),
    el('div', { className: 'us-card', style: { padding: '16px' } }, [bar('100%', '112px')]),
    el('div', { className: 'us-card', style: { padding: '16px' } }, [bar('100%', '96px')])
  ]);
}

function metricIconSvg(kind) {
  if (kind === 'requests') {
    return svgEl('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polyline', { points: '17 1 21 5 17 9' }),
      svgEl('path', { d: 'M3 11V9a4 4 0 0 1 4-4h14' }),
      svgEl('polyline', { points: '7 23 3 19 7 15' }),
      svgEl('path', { d: 'M21 13v2a4 4 0 0 1-4 4H3' })
    ]);
  }
  if (kind === 'tokens') {
    return svgEl('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
      svgEl('polygon', { points: '12 2 2 7 12 12 22 7 12 2' }),
      svgEl('polyline', { points: '2 17 12 22 22 17' }),
      svgEl('polyline', { points: '2 12 12 17 22 12' })
    ]);
  }
  return svgEl('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, [
    svgEl('line', { x1: 12, y1: 1, x2: 12, y2: 23 }),
    svgEl('path', { d: 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6' })
  ]);
}

function renderMetrics(payload) {
  const { summary } = payload;
  const totalIn = (summary.inputTokens || 0) + (summary.cacheReadTokens || 0);

  const reqCard = el('div', { className: 'us-card us-metric' }, [
    el('div', { className: 'us-metric-head' }, [
      el('span', { className: 'us-muted' }, '请求次数'),
      el('span', { className: 'us-metric-icon' }, metricIconSvg('requests'))
    ]),
    el('div', { className: 'us-value' }, fmtToken(summary.totalRequests)),
    el('div', { className: 'us-metric-detail' }, [
      el('div', { className: 'us-status-row' }, [
        el('span', { className: 'us-status' }, [el('span', { className: 'us-dot us-dot-ok' }), `${summary.success} 成功`]),
        el('span', { className: 'us-status' }, [el('span', { className: 'us-dot us-dot-err' }), `${summary.errors} 错误`])
      ])
    ]),
    renderSparkline(summary.points.map(p => p.requests))
  ]);

  const tokenDetail = [
    el('span', {}, `${fmtToken(totalIn)} 输入 / ${fmtToken(summary.outputTokens)} 输出`)
  ];
  if (summary.cacheHitPercent != null) {
    tokenDetail.push(
      el('span', {
        'data-tip': `缓存读取 ${fmtToken(summary.cacheReadTokens)} / 总输入 ${fmtToken(totalIn)}`
      }, [
        '缓存命中 ',
        el('span', { className: 'us-cache-hit', 'data-tone': cacheTone(summary.cacheHitPercent) }, `${summary.cacheHitPercent.toFixed(1)}%`),
        ` (${fmtToken(summary.cacheReadTokens)})`
      ])
    );
  }
  const tokCard = el('div', { className: 'us-card us-metric' }, [
    el('div', { className: 'us-metric-head' }, [
      el('span', { className: 'us-muted' }, '累计 Token'),
      el('span', { className: 'us-metric-icon' }, metricIconSvg('tokens'))
    ]),
    el('div', { className: 'us-value' }, fmtToken(summary.tokens)),
    el('div', { className: 'us-metric-detail' }, tokenDetail),
    renderSparkline(summary.points.map(p => p.tokens))
  ]);

  const costCard = el('div', { className: 'us-card us-metric' }, [
    el('div', { className: 'us-metric-head' }, [
      el('span', { className: 'us-muted' }, '参考费用'),
      el('span', { className: 'us-metric-icon' }, metricIconSvg('cost'))
    ]),
    el('div', { className: 'us-value' }, fmtMoney(summary.cost)),
    el('div', { className: 'us-metric-detail' }, [
      el('span', {}, summary.avgCost != null ? `单次均价 ${fmtMoney(summary.avgCost)}` : '按公开 API 单价估算')
    ]),
    renderSparkline(summary.points.map(p => p.cost))
  ]);

  return el('div', { className: 'us-metrics' }, [reqCard, tokCard, costCard]);
}

function renderHeatmap(payload) {
  const { heatmap } = payload;
  const metric = uiState.heatmapMetric;
  const values = heatmap.series[metric] || [];
  const max = Math.max(1e-9, ...values);

  const cells = values.map((v, i) => {
    const tip = `${heatmap.labels[i]}: ${fmtMetricValue(v, metric)}`;
    const style = v > 0
      ? { background: 'var(--us-primary)', opacity: (0.2 + 0.8 * Math.ceil((v / max) * 4) / 4).toFixed(2) }
      : undefined;
    return el('span', { className: 'us-heat-cell', 'data-tip': tip, 'aria-label': tip, role: 'img', style });
  });

  const body = el('div', { className: 'us-heat' }, [
    el('div', { className: 'us-heat-grid' }, cells),
    el('div', { className: 'us-heat-axis' }, heatmap.ticks.map(t => el('span', {}, t)))
  ]);

  const tabs = renderSegmentedTabs(
    [['tokens', 'Token'], ['requests', '请求'], ['cost', '费用']],
    metric,
    next => { uiState.heatmapMetric = next; render(); },
    '热力图指标'
  );

  return renderCard('用量热力图', body, tabs);
}

function renderHealth(payload) {
  const { health } = payload;
  const right = el('span', { className: 'us-muted' }, health.overallSuccessRate != null ? `${health.overallSuccessRate}% 成功` : '-');
  if (!health.models.length) {
    return renderCard('模型健康时间线', el('div', { className: 'us-empty' }, '此时间范围内暂无请求'), right);
  }
  const rows = health.models.map(m => el('div', { className: 'us-health-row' }, [
    el('span', { className: 'us-label', 'data-tip': m.id }, m.id),
    el('div', { className: 'us-health-rail' }, m.buckets.map(b => {
      const bg = !b.total ? undefined : (b.errors ? 'var(--us-error)' : (b.good ? 'var(--us-success)' : 'var(--us-subtle)'));
      const tip = b.total ? `${b.good}/${b.total} 成功${b.errors ? ` (${b.errors} 错误)` : ''}` : '无请求';
      return el('span', {
        className: 'us-health-cell',
        'data-tip': tip,
        style: bg ? { background: bg, opacity: b.errors ? '1' : '0.78' } : undefined
      });
    })),
    el('span', { style: { textAlign: 'right', fontVariantNumeric: 'tabular-nums' } }, m.successRate != null ? `${m.successRate}%` : '-')
  ]));
  return renderCard('模型健康时间线', el('div', { className: 'us-health' }, rows), right);
}

function renderDonutChart({ entries, total, valueOf, labelOf, centerValue, centerLabel, selectedId, onSelect }) {
  const r = 76;
  const c = 2 * Math.PI * r;
  const slices = total > 0
    ? entries.map((entry, idx) => ({ entry, idx, value: valueOf(entry) })).filter(s => s.value > 0)
    : [];
  let offset = 0;

  const svg = svgEl('svg', { viewBox: '0 0 200 200', role: 'img', 'aria-label': centerLabel }, [
    svgEl('circle', { cx: 100, cy: 100, r, fill: 'none', 'stroke-width': 13, class: 'us-donut-track' }),
    ...slices.map(({ entry, idx, value }) => {
      const share = value / total;
      const len = share * c;
      const gap = slices.length > 1 ? Math.min(3, len * 0.25) : 0;
      const dash = Math.max(0, len - gap);
      const start = offset + gap / 2;
      offset += len;
      const name = labelOf(entry);
      const clickable = Boolean(onSelect && entry.id !== '__other__');
      const dimmed = Boolean(selectedId && selectedId !== entry.id);
      const tip = `${name}: ${centerLabel.includes('费用') ? fmtMoney(value) : fmtToken(value)} (${(share * 100).toFixed(1)}%)`;
      return svgEl('circle', {
        cx: 100, cy: 100, r,
        fill: 'none',
        'stroke-width': 13,
        class: `us-donut-seg us-c-${Math.min(idx, 5)}`,
        'stroke-dasharray': `${dash} ${Math.max(0, c - dash)}`,
        'stroke-dashoffset': String(-start),
        transform: 'rotate(-90 100 100)',
        'data-tip': tip,
        'data-clickable': clickable ? 'true' : undefined,
        'data-dim': dimmed ? 'true' : undefined,
        onClick: clickable ? () => onSelect(entry.id) : undefined
      });
    })
  ]);

  return el('div', { className: 'us-donut' }, [
    svg,
    el('div', { className: 'us-donut-center' }, [
      el('strong', { 'data-tip': centerValue }, centerValue),
      el('span', { 'data-tip': centerLabel }, centerLabel)
    ])
  ]);
}

function renderDistribution(payload) {
  const { summary, distribution } = payload;
  const entries = distribution.models || [];
  const cur = prefs().currency;
  const labelOf = m => (m.id === '__other__' ? '其他' : m.id);

  const charts = el('div', { className: 'us-dist-charts' }, [
    el('div', { className: 'us-donut-wrap' }, [
      renderDonutChart({
        entries,
        total: summary.tokens || 0,
        valueOf: m => m.tokens || 0,
        labelOf,
        centerValue: fmtToken(summary.tokens),
        centerLabel: 'Token'
      })
    ]),
    el('div', { className: 'us-donut-wrap' }, [
      renderDonutChart({
        entries,
        total: summary.cost || 0,
        valueOf: m => Number.isFinite(m.cost) ? m.cost : 0,
        labelOf,
        centerValue: fmtMoney(summary.cost),
        centerLabel: `费用 (${cur})`
      })
    ])
  ]);

  if (!summary.totalRequests) {
    return renderCard('用量分布', el('div', { className: 'us-dist' }, [
      charts,
      el('div', { className: 'us-empty' }, '此时间范围内暂无请求')
    ]));
  }

  const legend = el('div', { className: 'us-legend' }, [
    el('div', { className: 'us-legend-row us-muted' }, [
      el('span', {}, '模型'),
      el('span', {}, 'Token'),
      el('span', {}, '费用')
    ]),
    ...entries.map((m, idx) => el('div', { className: `us-legend-row us-c-${Math.min(idx, 5)}` }, [
      el('span', { className: 'us-model-tag' }, [
        el('span', { className: 'us-swatch' }),
        el('span', { className: 'us-label', 'data-tip': labelOf(m) }, labelOf(m))
      ]),
      el('span', {}, fmtToken(m.tokens)),
      el('span', {}, fmtMoney(m.cost))
    ]))
  ]);

  return renderCard('用量分布', el('div', { className: 'us-dist' }, [charts, legend]));
}

function renderProjects(payload) {
  const { projects } = payload;
  const metric = uiState.projectMetric;
  const tabs = renderSegmentedTabs(
    [['tokens', 'Token'], ['requests', '请求'], ['cost', '费用']],
    metric,
    next => { uiState.projectMetric = next; render(); },
    '项目统计指标'
  );

  if (!projects.items.length) {
    return renderCard('项目用量统计', el('div', { className: 'us-empty' }, '此时间范围内暂无请求'), tabs);
  }

  const metricVal = p => metric === 'cost' ? (Number.isFinite(p.cost) ? p.cost : 0) : metric === 'requests' ? (p.requests || 0) : (p.tokens || 0);
  const labelOf = p => p.id === '__other__' ? '其他' : p.unassigned ? '未归属项目' : (p.displayName || p.name);
  const sorted = [...projects.items].sort((a, b) => metricVal(b) - metricVal(a) || b.tokens - a.tokens || b.requests - a.requests);
  const total = sorted.reduce((acc, p) => acc + metricVal(p), 0);

  if (uiState.selectedProjectId && !sorted.some(p => p.id === uiState.selectedProjectId)) {
    uiState.selectedProjectId = null;
  }
  const selected = uiState.selectedProjectId ? sorted.find(p => p.id === uiState.selectedProjectId) : null;

  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5);
  const donutEntries = rest.length
    ? [...top, { id: '__other__', name: '其他', value: rest.reduce((s, p) => s + metricVal(p), 0), tokens: rest.reduce((s, p) => s + p.tokens, 0), requests: rest.reduce((s, p) => s + p.requests, 0), cost: rest.reduce((s, p) => s + (Number.isFinite(p.cost) ? p.cost : 0), 0) }]
    : top;

  const cur = prefs().currency;
  const metricLabel = metric === 'cost' ? `费用 (${cur})` : metric === 'requests' ? '请求' : 'Token';
  const toggleProject = id => {
    uiState.selectedProjectId = uiState.selectedProjectId === id ? null : id;
    render();
  };

  const donutWrap = el('div', { className: 'us-donut-wrap' }, [
    renderDonutChart({
      entries: donutEntries,
      total,
      valueOf: p => p.id === '__other__' ? p.value : metricVal(p),
      labelOf,
      centerValue: selected ? fmtMetricValue(metricVal(selected), metric) : fmtMetricValue(total, metric),
      centerLabel: selected ? labelOf(selected) : metricLabel,
      selectedId: uiState.selectedProjectId,
      onSelect: toggleProject
    }),
    selected && el('div', { className: 'us-project-chip' }, [
      el('span', { className: 'us-label', 'data-tip': selected.path || labelOf(selected) }, labelOf(selected)),
      el('button', { type: 'button', className: 'us-project-clear', 'aria-label': '清除项目筛选', onClick: () => { uiState.selectedProjectId = null; render(); } }, '×')
    ])
  ]);

  const visible = uiState.projectsExpanded ? sorted : sorted.slice(0, 6);
  const listChildren = visible.map((p, idx) => {
    const val = metricVal(p);
    const share = total > 0 ? ((val / total) * 100).toFixed(1) : '0.0';
    const arr = p.heat[metric] || [];
    const pMax = Math.max(1e-9, ...arr);
    const tipParts = [
      p.path || labelOf(p),
      `请求 ${p.requests} / 会话 ${p.conversations}`
    ];
    if (p.cacheHitPercent != null) tipParts.push(`缓存命中 ${p.cacheHitPercent.toFixed(1)}%`);
    if (p.cost != null) tipParts.push(`费用 ${fmtMoney(p.cost)}`);
    const secondary = metric === 'requests' ? `${fmtToken(p.tokens)} Token` : `${p.requests} 次`;

    return el('button', {
      type: 'button',
      className: `us-project-row us-c-${Math.min(idx, 5)}`,
      'data-selected': selected?.id === p.id ? 'true' : undefined,
      onClick: () => toggleProject(p.id)
    }, [
      el('div', { className: 'us-project-head' }, [
        el('span', { className: 'us-model-tag', 'data-tip': tipParts.join('\n') }, [
          el('span', { className: 'us-swatch' }),
          el('span', { className: 'us-label' }, labelOf(p)),
          el('span', { className: 'us-muted' }, `${share}%`)
        ]),
        el('span', { className: 'us-project-stats' }, [
          el('span', {}, fmtMetricValue(val, metric)),
          el('span', { className: 'us-muted' }, secondary)
        ])
      ]),
      el('div', { className: 'us-project-heat' }, arr.map((v, bi) => el('span', {
        className: 'us-project-cell',
        'data-tip': `${labelOf(p)}\n${projects.bucketLabels[bi]}: ${fmtMetricValue(v, metric)}`,
        style: v > 0 ? { background: 'var(--us-primary)', opacity: (0.22 + 0.78 * Math.ceil((v / pMax) * 4) / 4).toFixed(2) } : undefined
      })))
    ]);
  });

  listChildren.push(el('div', { className: 'us-project-axis' }, projects.axisTicks.map(t => el('span', {}, t))));
  if (sorted.length > 6) {
    listChildren.push(el('button', {
      type: 'button',
      className: 'us-more-btn',
      onClick: () => { uiState.projectsExpanded = !uiState.projectsExpanded; render(); }
    }, uiState.projectsExpanded ? '收起' : `展开全部 ${sorted.length} 个项目`));
  }

  return renderCard('项目用量统计', el('div', { className: 'us-projects' }, [
    donutWrap,
    el('div', { className: 'us-project-list' }, listChildren)
  ]), tabs);
}

function renderModelTable(payload) {
  const { models, distribution } = payload;
  if (!models.length) {
    return renderCard('模型数据', el('div', { className: 'us-empty' }, '此时间范围内暂无请求'));
  }
  const distIds = (distribution.models || []).map(e => e.id);
  const thead = el('thead', {}, el('tr', {}, [
    el('th', {}, '模型'),
    el('th', { className: 'num' }, '请求次数'),
    el('th', { className: 'num' }, 'Token'),
    el('th', { className: 'num' }, '缓存命中'),
    el('th', { className: 'num' }, '费用'),
    el('th', { className: 'num' }, '平均速度'),
    el('th', { className: 'num' }, '峰值速度')
  ]));

  const tbody = el('tbody', {}, models.map(m => {
    const colorIdx = distIds.indexOf(m.id);
    const totalIn = (m.inputTokens || 0) + (m.cacheReadTokens || 0);
    return el('tr', { className: `us-c-${colorIdx >= 0 ? Math.min(colorIdx, 5) : 5}` }, [
      el('td', {}, el('span', { className: 'us-model-tag' }, [
        el('span', { className: 'us-swatch' }),
        el('span', { className: 'us-label', 'data-tip': m.id }, m.id)
      ])),
      el('td', { className: 'num' }, fmtToken(m.requests)),
      el('td', { className: 'num' }, fmtToken(m.tokens)),
      el('td', {
        className: 'num',
        'data-tip': totalIn > 0 ? `缓存读取 ${fmtToken(m.cacheReadTokens)} / 总输入 ${fmtToken(totalIn)}` : undefined
      }, el('span', { className: 'us-cache-hit', 'data-tone': cacheTone(m.cacheHitPercent) }, m.cacheHitPercent == null ? '-' : `${m.cacheHitPercent.toFixed(1)}%`)),
      el('td', { className: 'num' }, fmtMoney(m.cost)),
      el('td', { className: 'num' }, m.avgTps == null ? '-' : `${m.avgTps.toFixed(1)} tok/s`),
      el('td', { className: 'num' }, m.peakTps == null ? '-' : `${m.peakTps.toFixed(1)} tok/s`)
    ]);
  }));

  return renderCard('模型数据', el('div', { className: 'us-table-wrap' }, el('table', { className: 'us-table' }, [thead, tbody])));
}

function getRangeMenuItems() {
  return [...rangeMenuEl.querySelectorAll('.us-dropdown-item')];
}

function setRangeMenuOpen(open, { focusSelected = false } = {}) {
  const isOpen = Boolean(open);
  rangeMenuEl.hidden = !isOpen;
  rangeTriggerEl.setAttribute('aria-expanded', String(isOpen));
  if (isOpen && focusSelected) {
    const items = getRangeMenuItems();
    const target = items.find(i => i.getAttribute('aria-selected') === 'true') || items[0];
    target?.focus();
  }
}

function selectRange(next) {
  setRangeMenuOpen(false);
  if (!next) return;
  if (next === 'custom') {
    uiState.customStart = uiState.customStart || uiState.payload?.range?.startDate || formatDateInput(Date.now() - 86400000);
    uiState.customEnd = uiState.customEnd || uiState.payload?.range?.endDate || formatDateInput(Date.now());
    dateStartEl.value = uiState.customStart;
    dateEndEl.value = uiState.customEnd;
    customDatesEl.hidden = false;
    void queryServer({ range: 'custom', start: uiState.customStart, end: uiState.customEnd, persist: false });
  } else if (next === 'weeklyQuota' || next !== prefs().range || !customDatesEl.hidden) {
    customDatesEl.hidden = true;
    void queryServer({ range: next, persist: true, ...(next === 'weeklyQuota' && { refreshQuota: true }) });
  }
}

function buildRangeMenu() {
  rangeMenuEl.innerHTML = '';
  for (const opt of RANGE_OPTIONS) {
    if (opt.sep) {
      rangeMenuEl.appendChild(el('div', { className: 'us-dropdown-sep', role: 'separator' }));
      continue;
    }
    const item = el('button', {
      type: 'button',
      className: 'us-dropdown-item',
      role: 'option',
      'data-value': opt.value,
      'aria-selected': String(prefs().range === opt.value),
      onClick: () => selectRange(opt.value)
    }, [
      el('span', {}, opt.label),
      svgEl('svg', {
        class: 'us-dropdown-check',
        width: 13,
        height: 13,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 2.4,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'aria-hidden': 'true'
      }, [svgEl('polyline', { points: '20 6 9 17 4 12' })])
    ]);
    rangeMenuEl.appendChild(item);
  }
}

buildRangeMenu();

function syncControls() {
  const p = prefs();
  rangeLabelEl.textContent = RANGE_LABELS[p.range] || p.range;
  getRangeMenuItems().forEach(item => {
    item.setAttribute('aria-selected', String(item.getAttribute('data-value') === p.range));
  });
  const isCustom = p.range === 'custom';
  customDatesEl.hidden = !isCustom;
  if (isCustom) {
    if (!uiState.customStart) uiState.customStart = uiState.payload?.range?.startDate || formatDateInput(Date.now() - 86400000);
    if (!uiState.customEnd) uiState.customEnd = uiState.payload?.range?.endDate || formatDateInput(Date.now());
    dateStartEl.value = uiState.customStart;
    dateEndEl.value = uiState.customEnd;
  }

  document.querySelectorAll('.us-seg[data-group]').forEach(group => {
    const key = group.getAttribute('data-group');
    group.querySelectorAll('.us-seg-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.getAttribute('data-value') === p[key]));
    });
  });

  if (uiState.payload?.range) {
    const r = uiState.payload.range;
    const pr = uiState.payload.pricing;
    rangeSummaryEl.textContent = r.preset === 'weeklyQuota' ? '按 Gemini 周额度统计'
      : r.preset === 'all' ? '全部时间' : `${r.startDate} - ${r.endDate}`;
    const cnyNote = p.currency === 'CNY' ? ` · 汇率 ${fxRate().toFixed(2)}` : '';
    const priceNote = pr?.status === 'live'
      ? ` · 实时价表 (${pr.rateCount || 0} 模型)`
      : ' · 内置价表';
    subtitleEl.textContent = `本地桌面端会话 SQLite${priceNote}${cnyNote}`;
    const checkedDate = pr?.checkedAt ? String(pr.checkedAt).slice(0, 10) : '';
    subtitleEl.setAttribute('data-tip', pr?.status === 'live'
      ? `已同步官方最新定价（${checkedDate}）\n来源：aistudio.google.com & cloud.google.com`
      : `当前使用内置快照价表（${checkedDate || '未知日期'}），启动或点击刷新时会尝试同步官方定价`);
  }

  if (updatedAtEl) {
    const updatedAtMs = Number(uiState.payload?.updatedAtMs);
    if (Number.isFinite(updatedAtMs) && updatedAtMs > 0 && uiState.payload?.summary) {
      updatedAtEl.textContent = `统计于 ${formatClockTime(updatedAtMs)}`;
      updatedAtEl.setAttribute('data-tip', `数据统计时间：${formatFullDateTime(updatedAtMs)}\n页面可见时每 30 秒自动增量刷新，点击「刷新」可强制全量重扫并同步价表`);
    } else {
      updatedAtEl.textContent = uiState.payload?.quota?.status === 'unavailable' ? '' : '正在加载…';
      updatedAtEl.removeAttribute('data-tip');
    }
  }
}

function renderQuotaNote(quota) {
  if (quota.status !== 'ready') {
    return el('div', { className: 'us-quota-note us-card', role: 'status' }, quota.status === 'loading'
      ? '正在获取 Gemini 周额度周期…' : '暂无法获取 Gemini 周额度周期。页面会自动重试，也可以点击「刷新」。');
  }
  return el('div', { className: 'us-quota-note us-card' }, [
    el('div', { className: 'us-muted' }, quota.announcement
      ? '仅统计本机 Gemini 用量 · 起点按官方补额公告时间估算，非账号实际到账时间'
      : quota.announcementUnavailable
        ? '暂无法查询补额公告 · 起点按常规周周期推算'
        : '仅统计本机 Gemini 用量 · 起点按下次周重置时间推算'),
    el('div', {}, [
      el('strong', {}, 'Gemini'), `：${formatFullDateTime(quota.startMs)} 起 · 下次周重置 ${formatFullDateTime(quota.resetMs)}`
    ])
  ]);
}

function render() {
  syncControls();
  if (!uiState.payload) {
    contentEl.replaceChildren(renderSkeleton());
    return;
  }
  const p = uiState.payload;
  const quotaNote = p.quota ? [renderQuotaNote(p.quota)] : [];
  if (!p.summary) {
    contentEl.replaceChildren(...quotaNote);
    return;
  }
  contentEl.replaceChildren(
    ...quotaNote,
    renderMetrics(p),
    renderHeatmap(p),
    renderHealth(p),
    renderDistribution(p),
    renderProjects(p),
    renderModelTable(p)
  );
}

const PLUGIN_VERSION = typeof __AGY_PLUGIN_VERSION__ !== 'undefined' ? __AGY_PLUGIN_VERSION__ : '1.0.0';

function fmtBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function updateReasonText(reason) {
  if (reason === 'dev-repo') return '当前运行于源码开发目录，请使用 git pull 或手动更新。';
  if (reason === 'unmanaged-dir') return '当前插件目录缺少安装清单，请手动下载 Release 包更新。';
  if (reason === 'missing-asset') return '该 Release 缺少安装包或 SHA-256 校验文件，请前往 Release 页面手动下载。';
  if (reason === 'offline') return '当前处于离线模式，无法检测或下载更新。';
  return '';
}

function renderUpdateUi() {
  const upd = uiState.update;
  const notice = uiState.hotReloadNotice;
  const effectiveVersion = notice?.version || upd?.appliedVersion || upd?.currentVersion || PLUGIN_VERSION;
  const currentVersion = upd?.currentVersion || PLUGIN_VERSION;
  const hasVisibleUpdate = Boolean(upd?.hasUpdate && !upd.isDismissed && !upd.requiresRestart && !notice);
  if (versionBtnEl) {
    versionBtnEl.textContent = `v${effectiveVersion}`;
  }

  if (updateBannerEl) {
    if (notice?.requiresRestart) {
      updateBannerEl.hidden = false;
      updateBannerEl.replaceChildren(
        el('span', {}, [
          el('strong', {}, `已更新至 v${notice.version}`),
          '：检测到插件配置有变更，请在左侧「插件」页关闭并重新开启 ',
          el('strong', {}, 'Usage'),
          '，或重启 Antigravity 以加载新配置。'
        ])
      );
    } else if (notice?.hotReloaded) {
      updateBannerEl.hidden = false;
      updateBannerEl.replaceChildren(
        el('span', {}, [
          el('strong', {}, `已更新至 v${notice.version} 并即时生效`),
          '：核心与数据已热重载，重新打开「用量统计」即可加载最新界面，无需重启 Antigravity。'
        ])
      );
    } else if (upd?.requiresRestart && upd.appliedVersion) {
      updateBannerEl.hidden = false;
      updateBannerEl.replaceChildren(
        el('span', {}, [
          el('strong', {}, `已更新至 v${upd.appliedVersion}`),
          '：请在左侧「插件」页关闭并重新开启 ',
          el('strong', {}, 'Usage'),
          '，或重启 Antigravity 以加载新增插件能力。'
        ])
      );
    } else {
      updateBannerEl.hidden = true;
      updateBannerEl.replaceChildren();
    }
  }

  if (updateBtnEl && updateBtnLabelEl) {
    const showUpdated = Boolean(notice || upd?.requiresRestart);
    const showBadge = hasVisibleUpdate || showUpdated;
    updateBtnEl.hidden = !showBadge;
    updateBtnEl.classList.toggle('us-btn-update', hasVisibleUpdate);
    updateBtnEl.classList.toggle('us-btn-updated', showUpdated);
    updateBtnEl.disabled = false;
    if (updateDotEl) updateDotEl.hidden = !hasVisibleUpdate;

    if (showUpdated) {
      const doneVer = notice?.version || upd?.appliedVersion;
      updateBtnLabelEl.textContent = `已更新 v${doneVer}`;
      updateBtnEl.title = `已更新至 v${doneVer}，点击查看详情`;
    } else if (hasVisibleUpdate) {
      updateBtnLabelEl.textContent = `新版本 v${upd.latestVersion}`;
      updateBtnEl.title = `发现新版本 v${upd.latestVersion}，点击查看更新详情`;
    }
  }

  if (!updatePanelEl) return;
  if (!notice && !uiState.updateBusy && shouldAutoOpenUpdatePanel(upd, autoOpenedUpdateVersions)) {
    uiState.updatePanelOpen = true;
  }
  if (!uiState.updatePanelOpen) {
    updatePanelEl.hidden = true;
    updatePanelEl.replaceChildren();
    return;
  }
  updatePanelEl.hidden = false;

  const closeBtn = el('button', {
    type: 'button',
    className: 'us-btn',
    onClick: () => {
      uiState.updatePanelOpen = false;
      renderUpdateUi();
    }
  }, '收起');

  const metaParts = [];
  if (upd?.checkedAt) {
    const checkedMs = Date.parse(upd.checkedAt);
    if (Number.isFinite(checkedMs)) metaParts.push(`上次检查 ${formatClockTime(checkedMs)}`);
  }
  if (upd?.hasUpdate && upd.publishedAt) {
    const pubMs = Date.parse(upd.publishedAt);
    if (Number.isFinite(pubMs)) metaParts.push(`发布于 ${formatDateInput(pubMs)}`);
  }
  if (upd?.hasUpdate && upd.assetSize) {
    const sizeText = fmtBytes(upd.assetSize);
    if (sizeText) metaParts.push(sizeText);
  }

  const headTitle = notice?.requiresRestart
    ? `已更新至 v${notice.version}`
    : notice?.hotReloaded
      ? `已更新至 v${notice.version}（已即时生效）`
      : upd?.requiresRestart
        ? `已更新至 v${upd.appliedVersion}`
        : upd?.hasUpdate
          ? `发现新版本 v${currentVersion} → v${upd.latestVersion}`
          : uiState.updateChecking
            ? '正在检查更新…'
            : upd?.status === 'offline'
              ? '离线模式'
              : `当前版本 v${currentVersion}`;

  const bodyNodes = [
    el('div', { className: 'us-update-head' }, [
      el('div', { className: 'us-update-title' }, [
        el('span', {}, headTitle),
        metaParts.length ? el('span', { className: 'us-update-meta' }, metaParts.join(' · ')) : null
      ]),
      closeBtn
    ])
  ];

  if (upd?.hasUpdate && upd.releaseNotes) {
    bodyNodes.push(el('pre', { className: 'us-update-notes' }, upd.releaseNotes));
  }

  if (upd?.error) {
    bodyNodes.push(el('div', { className: 'us-update-hint', 'data-tone': 'error' }, upd.error));
  } else if (notice?.hotReloaded && !notice?.requiresRestart) {
    bodyNodes.push(el('div', { className: 'us-update-hint', 'data-tone': 'success' }, '磁盘文件已完成 SHA-256 校验更新，且后端核心已在当前进程内热重载完成。重新打开「用量统计」即可加载最新界面，无需重启 Antigravity。'));
  } else if (notice?.requiresRestart || upd?.requiresRestart) {
    bodyNodes.push(el('div', { className: 'us-update-hint', 'data-tone': 'success' }, '磁盘文件已完成 SHA-256 校验更新。请在左侧「插件」页关闭并重新开启 Usage，或重启 Antigravity 以加载新配置。'));
  } else if (upd?.hasUpdate) {
    const reasonMsg = (!upd.canSelfUpdate || !upd.hasAsset) ? updateReasonText(upd.cannotUpdateReason) : '';
    if (reasonMsg) {
      bodyNodes.push(el('div', { className: 'us-update-hint' }, reasonMsg));
    }
  } else if (upd?.status === 'offline') {
    bodyNodes.push(el('div', { className: 'us-update-hint' }, updateReasonText('offline')));
  } else if (!uiState.updateChecking && upd?.status === 'up-to-date') {
    bodyNodes.push(el('div', { className: 'us-update-hint' }, '当前已是最新版本。'));
  }

  const isApplied = Boolean(notice || upd?.requiresRestart);
  const actions = [];
  if (upd?.hasUpdate && !isApplied && upd.canSelfUpdate && upd.hasAsset) {
    actions.push(el('button', {
      type: 'button',
      className: 'us-btn us-btn-primary',
      disabled: uiState.updateBusy,
      onClick: () => { void applyPluginUpdate(); }
    }, uiState.updateBusy ? '正在下载并校验…' : '立即更新'));
  }
  if (upd?.releaseUrl && /^https:\/\//i.test(upd.releaseUrl)) {
    actions.push(el('button', {
      type: 'button',
      className: 'us-btn',
      onClick: () => {
        if (typeof app.openLink === 'function') {
          void app.openLink({ url: upd.releaseUrl }).catch(() => {});
        }
      }
    }, '查看 Release'));
  }
  if (upd?.hasUpdate && !isApplied && !upd.isDismissed) {
    actions.push(el('button', {
      type: 'button',
      className: 'us-btn',
      disabled: uiState.updateBusy,
      onClick: () => { void dismissPluginUpdate(upd.latestVersion); }
    }, '忽略此版本'));
  } else if (upd?.hasUpdate && upd.isDismissed && !isApplied) {
    actions.push(el('button', {
      type: 'button',
      className: 'us-btn',
      disabled: uiState.updateBusy,
      onClick: () => { void dismissPluginUpdate(null); }
    }, '恢复提醒'));
  }
  if (!isApplied) {
    actions.push(el('button', {
      type: 'button',
      className: 'us-btn',
      disabled: uiState.updateBusy || uiState.updateChecking,
      onClick: () => { void checkPluginUpdate({ force: true }); }
    }, uiState.updateChecking ? '检查中…' : '重新检查'));
  }

  if (actions.length) {
    bodyNodes.push(el('div', { className: 'us-update-actions' }, actions));
  }
  updatePanelEl.replaceChildren(...bodyNodes);
}

async function checkPluginUpdate({ force = false, maxAgeMs, silent = false } = {}) {
  if (!appConnected || uiState.updateChecking || uiState.updateBusy) return;
  if (!silent) {
    uiState.updateChecking = true;
    renderUpdateUi();
  }
  try {
    const args = { force };
    if (Number.isFinite(maxAgeMs) && maxAgeMs >= 0) args.maxAgeMs = maxAgeMs;
    const result = await app.callServerTool({
      name: 'check_plugin_update',
      arguments: args
    });
    const state = result?.structuredContent;
    if (state && typeof state === 'object') {
      if (silent && state.status === 'error') {
        // Keep silent background checks unobtrusive on transient network failures.
        return;
      }
      uiState.update = state;
      if (silent) renderUpdateUi();
    }
  } catch (err) {
    if (!silent && uiState.update) {
      uiState.update = { ...uiState.update, status: 'error', error: err?.message || '检查更新失败' };
    }
  } finally {
    if (!silent) {
      uiState.updateChecking = false;
      renderUpdateUi();
    }
  }
}

async function dismissPluginUpdate(version) {
  if (!appConnected || uiState.updateBusy) return;
  try {
    const result = await app.callServerTool({
      name: 'check_plugin_update',
      arguments: { dismissVersion: version }
    });
    const state = result?.structuredContent;
    if (state && typeof state === 'object') {
      uiState.update = state;
    }
    if (version) uiState.updatePanelOpen = false;
    renderUpdateUi();
  } catch {}
}

async function applyPluginUpdate() {
  if (!appConnected || uiState.updateBusy || !uiState.update?.latestVersion) return;
  uiState.updateBusy = true;
  renderUpdateUi();
  try {
    const result = await app.callServerTool({
      name: 'apply_plugin_update',
      arguments: { version: uiState.update.latestVersion }
    }, { timeout: 120000 });
    const state = result?.structuredContent;
    if (state && typeof state === 'object') {
      uiState.update = state;
    }
    if (result?.isError) {
      const errText = result.content?.[0]?.text || '更新失败';
      uiState.update = { ...(uiState.update || {}), status: 'error', error: errText };
    } else if (state?.appliedVersion) {
      uiState.hotReloadNotice = {
        version: state.appliedVersion,
        hotReloaded: Boolean(state.hotReloaded),
        requiresRestart: Boolean(state.requiresRestart)
      };
      if (state.hotReloaded) {
        void queryServer(buildCurrentQueryArgs(), { silent: true });
      }
    }
  } catch (err) {
    uiState.update = { ...(uiState.update || {}), status: 'error', error: err?.message || '更新失败' };
  } finally {
    uiState.updateBusy = false;
    renderUpdateUi();
  }
}

function isOverviewPayload(data) {
  return Boolean(data?.summary || (data?.prefs?.range === 'weeklyQuota' && data.quota));
}

function applyPayload(result) {
  const data = result?.structuredContent || result;
  if (isOverviewPayload(data)) {
    uiState.payload = data;
    uiState.receivedInitial = true;
    if (data.update && typeof data.update === 'object' && !uiState.updateBusy) {
      uiState.update = data.update;
    }
    setError('');
    render();
    renderUpdateUi();
    return data;
  }
  return null;
}

const app = new App({ name: 'Usage', version: PLUGIN_VERSION }, {});

let appConnected = false;
let pendingHostLocale = null;
let lastSyncedLang = null;
let requestSeq = 0;
let interactiveInFlightCount = 0;
let silentInFlightCount = 0;
let lastRefreshedAt = 0;
let pendingAutoRefresh = false;
let pollTimer = null;
let isIntersecting = true;
let wasVisible = false;

function buildCurrentQueryArgs(overrides = {}) {
  if (!uiState.payload) {
    return { ...overrides };
  }
  const p = prefs();
  const base = {
    range: p.range,
    ...(p.range === 'custom' && uiState.customStart && uiState.customEnd
      ? { start: uiState.customStart, end: uiState.customEnd }
      : {})
  };
  return { ...base, ...overrides };
}

function hasVisibleViewport() {
  const w = window.innerWidth || document.documentElement?.getBoundingClientRect?.().width || 0;
  const h = window.innerHeight || document.documentElement?.getBoundingClientRect?.().height || 0;
  return w > 0 && h > 0;
}

function isPageVisible() {
  return document.visibilityState !== 'hidden' && isIntersecting && hasVisibleViewport();
}

function stopPolling() {
  if (pollTimer != null) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling() {
  if (!appConnected || !isPageVisible() || pollTimer != null) return;
  pollTimer = setInterval(() => {
    if (!isPageVisible()) {
      stopPolling();
      return;
    }
    const active = document.activeElement;
    if (!rangeMenuEl.hidden || active === dateStartEl || active === dateEndEl) {
      return;
    }
    void triggerAutoRefresh({ cooldownMs: AUTO_REFRESH_COOLDOWN_MS });
  }, AUTO_POLL_INTERVAL_MS);
}

function syncVisibility() {
  const prevVisible = wasVisible;
  const nowVisible = isPageVisible();
  wasVisible = nowVisible;
  if (nowVisible) {
    startPolling();
    if (!prevVisible) {
      void triggerAutoRefresh({ cooldownMs: AUTO_REFRESH_COOLDOWN_MS, refreshQuota: true });
      if (uiState.update?.status !== 'offline' && !uiState.update?.requiresRestart && !uiState.hotReloadNotice) {
        void checkPluginUpdate({ force: false, maxAgeMs: 300000, silent: true });
      }
    }
  } else {
    stopPolling();
  }
}

function triggerAutoRefresh({ ignoreCooldown = false, cooldownMs = AUTO_REFRESH_COOLDOWN_MS, refreshQuota = false } = {}) {
  if (!uiState.receivedInitial) return;
  if (!appConnected) {
    pendingAutoRefresh = true;
    return;
  }
  if (interactiveInFlightCount > 0 || silentInFlightCount > 0) return;
  const forceQuota = refreshQuota && prefs().range === 'weeklyQuota';
  if (!forceQuota && !ignoreCooldown && Date.now() - lastRefreshedAt < cooldownMs) return;
  return queryServer(buildCurrentQueryArgs(forceQuota ? { refreshQuota: true } : {}), { silent: true });
}

function resolveHostLang(locale) {
  if (typeof locale !== 'string') return null;
  const trimmed = locale.trim();
  if (!trimmed) return null;
  return /^zh(?:[-_]|$)/i.test(trimmed) ? 'zh' : 'en';
}

function titleForLang(lang) {
  return lang === 'zh' ? '用量统计' : 'Usage';
}

function syncHostLocale(rawLocale) {
  const lang = resolveHostLang(rawLocale);
  if (!lang) return;
  const title = titleForLang(lang);
  document.title = title;
  if (titleHeadingEl) titleHeadingEl.textContent = title;
  if (!appConnected) {
    pendingHostLocale = rawLocale;
    return;
  }
  if (lang === lastSyncedLang) return;
  lastSyncedLang = lang;
  app.callServerTool({
    name: 'sync_usage_locale',
    arguments: { locale: rawLocale }
  }).catch(() => {
    if (lastSyncedLang === lang) lastSyncedLang = null;
  });
}

async function queryServer(args = {}, { silent = false } = {}) {
  const seq = ++requestSeq;
  if (silent) {
    silentInFlightCount++;
  } else {
    interactiveInFlightCount++;
    setLoading(true);
  }
  try {
    const result = await app.callServerTool({
      name: 'query_usage_overview',
      arguments: args
    });
    if (seq !== requestSeq) return;
    if (result?.isError) {
      if (!silent || !uiState.payload) {
        const msg = result.content?.[0]?.text || '加载用量数据失败';
        setError(msg);
      }
      return;
    }
    if (applyPayload(result)) {
      lastRefreshedAt = Date.now();
    }
  } catch (err) {
    if (seq !== requestSeq) return;
    if (!silent || !uiState.payload) {
      setError(err?.message || '无法连接用量统计服务');
    }
  } finally {
    if (silent) {
      silentInFlightCount = Math.max(0, silentInFlightCount - 1);
    } else {
      interactiveInFlightCount = Math.max(0, interactiveInFlightCount - 1);
      if (interactiveInFlightCount === 0) {
        setLoading(false);
      }
    }
  }
}

// Register handlers before connect() so no initial notification is missed.
app.ontoolinput = () => {
  if (!uiState.payload) {
    setLoading(true);
    render();
  }
};

function isSameViewPayload(a, b) {
  if (!a || !b) return false;
  const pa = a.prefs || {};
  const pb = b.prefs || {};
  if (pa.range !== pb.range || pa.currency !== pb.currency || pa.tokenUnit !== pb.tokenUnit || pa.pricingMode !== pb.pricingMode) {
    return false;
  }
  if (pa.range === 'custom') {
    return a.range?.startDate === b.range?.startDate && a.range?.endDate === b.range?.endDate;
  }
  return true;
}

app.ontoolresult = result => {
  const data = result?.structuredContent || result;
  if (!isOverviewPayload(data)) return;
  const incomingUpdatedAt = Number(data.updatedAtMs);
  const currentUpdatedAt = Number(uiState.payload?.updatedAtMs);
  const isStaleReplay = uiState.payload &&
    isSameViewPayload(uiState.payload, data) &&
    (data.quota
      ? Number(data.quota.checkedAtMs) < Number(uiState.payload.quota?.checkedAtMs)
      : Number.isFinite(incomingUpdatedAt) && Number.isFinite(currentUpdatedAt) && incomingUpdatedAt < currentUpdatedAt);

  if (!isStaleReplay) {
    requestSeq++;
    applyPayload(data);
  }
  if (interactiveInFlightCount === 0) {
    setLoading(false);
  }
  const effectiveUpdatedAt = isStaleReplay ? currentUpdatedAt : incomingUpdatedAt;
  if (!Number.isFinite(effectiveUpdatedAt) || Date.now() - effectiveUpdatedAt >= STALE_TOOL_RESULT_MS) {
    lastRefreshedAt = 0;
    void triggerAutoRefresh({ ignoreCooldown: true });
  } else {
    lastRefreshedAt = Date.now();
  }
};

app.onhostcontextchanged = ctx => {
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  if (ctx?.locale) syncHostLocale(ctx.locale);
};

rangeTriggerEl.addEventListener('click', () => {
  setRangeMenuOpen(rangeMenuEl.hidden, { focusSelected: false });
});

rangeTriggerEl.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    setRangeMenuOpen(true, { focusSelected: true });
  } else if (e.key === 'Escape') {
    setRangeMenuOpen(false);
  }
});

rangeMenuEl.addEventListener('keydown', e => {
  const items = getRangeMenuItems();
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    items[(idx + 1) % items.length]?.focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    items[(idx - 1 + items.length) % items.length]?.focus();
  } else if (e.key === 'Home') {
    e.preventDefault();
    items[0]?.focus();
  } else if (e.key === 'End') {
    e.preventDefault();
    items[items.length - 1]?.focus();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    setRangeMenuOpen(false);
    rangeTriggerEl.focus();
  }
});

document.addEventListener('pointerdown', e => {
  if (!rangeMenuEl.hidden && !rangeDropdownEl.contains(e.target)) {
    setRangeMenuOpen(false);
  }
});

const onCustomDateChange = () => {
  if (!dateStartEl.value || !dateEndEl.value) return;
  uiState.customStart = dateStartEl.value;
  uiState.customEnd = dateEndEl.value;
  void queryServer({ range: 'custom', start: uiState.customStart, end: uiState.customEnd, persist: false });
};
dateStartEl.addEventListener('change', onCustomDateChange);
dateEndEl.addEventListener('change', onCustomDateChange);

document.querySelectorAll('.us-seg[data-group]').forEach(group => {
  const key = group.getAttribute('data-group');
  group.addEventListener('click', e => {
    const btn = e.target?.closest?.('.us-seg-btn');
    if (!btn) return;
    const val = btn.getAttribute('data-value');
    if (!val || val === prefs()[key]) return;
    void queryServer({ [key]: val, persist: true, refreshFx: key === 'currency' && val === 'CNY' ? false : undefined });
  });
});

refreshBtn.addEventListener('click', () => {
  const p = prefs();
  void queryServer(buildCurrentQueryArgs({
    force: true,
    refreshFx: p.currency === 'CNY'
  }));
  if (uiState.update?.status !== 'offline' && !uiState.update?.requiresRestart && !uiState.hotReloadNotice) {
    void checkPluginUpdate({ force: false, maxAgeMs: 30000, silent: true });
  }
});

if (updateBtnEl) {
  updateBtnEl.addEventListener('click', () => {
    const hasKnownUpdate = Boolean(uiState.update?.hasUpdate && !uiState.update.requiresRestart && !uiState.hotReloadNotice);
    if (uiState.updatePanelOpen) {
      uiState.updatePanelOpen = false;
      renderUpdateUi();
      return;
    }
    uiState.updatePanelOpen = true;
    renderUpdateUi();
    if (!hasKnownUpdate && !uiState.update?.requiresRestart && !uiState.hotReloadNotice && !uiState.updateBusy) {
      void checkPluginUpdate({ force: true });
    }
  });
}

if (versionBtnEl) {
  versionBtnEl.addEventListener('click', () => {
    if (uiState.updatePanelOpen) {
      uiState.updatePanelOpen = false;
      renderUpdateUi();
    } else {
      uiState.updatePanelOpen = true;
      renderUpdateUi();
      if (!uiState.update?.requiresRestart && !uiState.hotReloadNotice && !uiState.updateBusy) {
        void checkPluginUpdate({ force: true });
      }
    }
  });
}

document.addEventListener('visibilitychange', syncVisibility);
window.addEventListener('resize', syncVisibility);
window.addEventListener('focus', () => {
  syncVisibility();
  if (isPageVisible()) {
    void triggerAutoRefresh({ cooldownMs: AUTO_REFRESH_COOLDOWN_MS });
  }
});
window.addEventListener('pageshow', () => {
  syncVisibility();
  if (isPageVisible()) {
    void triggerAutoRefresh({ cooldownMs: AUTO_REFRESH_COOLDOWN_MS });
  }
});
window.addEventListener('pagehide', stopPolling);
window.addEventListener('beforeunload', stopPolling);
document.documentElement.addEventListener('pointerenter', () => {
  syncVisibility();
  if (isPageVisible()) {
    void triggerAutoRefresh({ cooldownMs: POINTER_REFRESH_COOLDOWN_MS });
  }
});

if (typeof ResizeObserver === 'function') {
  const resizeObserver = new ResizeObserver(() => syncVisibility());
  resizeObserver.observe(document.documentElement);
}

if (typeof IntersectionObserver === 'function') {
  const appRootEl = document.getElementById('app');
  if (appRootEl) {
    const intersectionObserver = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      isIntersecting = Boolean(entry.isIntersecting);
      syncVisibility();
    }, { threshold: 0 });
    intersectionObserver.observe(appRootEl);
  }
}

const bootstrap = window.__US_BOOTSTRAP__;
if (isOverviewPayload(bootstrap)) {
  uiState.payload = bootstrap;
  uiState.receivedInitial = true;
  if (bootstrap.update && typeof bootstrap.update === 'object') {
    uiState.update = bootstrap.update;
  }
  setLoading(false);
  const bootstrapUpdatedAt = Number(bootstrap.updatedAtMs);
  lastRefreshedAt = Number.isFinite(bootstrapUpdatedAt) ? bootstrapUpdatedAt : Date.now();
  try { delete window.__US_BOOTSTRAP__; } catch {}
}

render();
renderUpdateUi();

(async () => {
  try {
    await app.connect();
    appConnected = true;
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    const initialLocale = ctx?.locale || pendingHostLocale || (typeof navigator !== 'undefined' ? navigator.language : '');
    pendingHostLocale = null;
    if (initialLocale) syncHostLocale(initialLocale);
    wasVisible = isPageVisible();
    startPolling();
    if (pendingAutoRefresh) {
      pendingAutoRefresh = false;
      void triggerAutoRefresh({ ignoreCooldown: true, refreshQuota: true });
    } else if (uiState.receivedInitial && prefs().range === 'weeklyQuota') {
      void triggerAutoRefresh({ refreshQuota: true });
    } else if (uiState.receivedInitial && Date.now() - lastRefreshedAt >= STALE_TOOL_RESULT_MS) {
      void triggerAutoRefresh({ ignoreCooldown: true });
    }
    if (uiState.update?.status !== 'offline' && !uiState.update?.requiresRestart && !uiState.hotReloadNotice) {
      void checkPluginUpdate({ force: false, maxAgeMs: 60000, silent: true });
    }
    setTimeout(() => {
      if (!uiState.receivedInitial) {
        void queryServer({});
      }
    }, 350);
  } catch (err) {
    setError(err?.message || '初始化 MCP App 连接失败');
    setLoading(false);
  }
})();
