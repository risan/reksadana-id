// The browser side of the compare page: picker, selection in the URL, chart, and table.
import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';
import * as m from '../paraglide/messages.js';
import { setLocale } from '../paraglide/runtime.js';
import {
  CHART_RANGES,
  MAX_FUNDS,
  MIN_FUNDS,
  analyzeFunds,
  bestIds,
  chartRange,
  convertHistoryToIdr,
  filterBenchmarks,
  indexedSeries,
  resolveSelection,
  selectionQuery,
  selectionText,
} from './compare.js';
import { describeCosts } from './costs-text.js';
import { readTrayText, writeTray } from './compare-tray.js';
import { DEFAULT_STATE, escapeHtml, filterFunds, prepareFunds, sortFunds } from './explorer.js';
import { fetchFundRecord, getJson } from './fetch-json.js';
import { attachTooltip, axes, chartHeight, cssColor, drawValueLabels, toSeconds } from './fund-charts.js';
import { changeClass, formatChange, formatDate, formatMoney, formatMonth, formatNav, formatNumber, formatPercent } from './format.js';
import { shariaText, typeLook, typeName } from './fund-types.js';
import { icon } from './icons.js';
import { anchor, localizeHref } from './i18n.js';
import { readIncludeDividends, showIncludeDividends, writeIncludeDividends } from './dividend-setting.js';
import { computeReturns, dividendEvents, indexAtOrBefore, pickNavHistory, withDividendsReinvested } from './series.js';

const PICKER_FUND_LIMIT = 8;
const PICKER_BENCHMARK_LIMIT = 6;
const QUICK_BENCHMARK_IDS = ['ihsg', 'idx30', 'gold-usd', 'btc-usd', 'eth-usd', 'usd-idr', 'sgd-idr', 'myr-idr'];
const TABLE_PERIODS = ['1m', 'ytd', '1y', '3y', '5y'];
const CAGR_PERIODS = ['3y', '5y'];
const DRAWDOWN_PERIODS = ['1y', '3y'];
const DEFAULT_RANGE = '1y';
const CHART_HEIGHT = 320;
const IDR_STORAGE_KEY = 'compare-in-idr';

const BENCHMARK_LOOK = {
  stock: { tone: 'equity', icon: 'chart-candlestick' },
  'fund-category': { tone: 'mixed', icon: 'scale' },
  commodity: { tone: 'money', icon: 'hand-coins' },
  crypto: { tone: 'global', icon: 'blocks' },
  fx: { tone: 'bond', icon: 'arrow-left-right' },
};

function readConvertInIdr() {
  try {
    return localStorage.getItem(IDR_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

function writeConvertInIdr(enabled) {
  try {
    localStorage.setItem(IDR_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // The choice still applies to this page view; it just is not remembered.
  }
}

export async function mountComparePage() {
  const locale = document.documentElement.lang;

  setLocale(locale, { reload: false });

  const periodLabels = { '1m': m.period_1m(), '6m': m.period_6m(), ytd: m.period_ytd(), '1y': m.period_1y(), '3y': m.period_3y(), '5y': m.period_5y(), all: m.period_all() };
  const kindLabels = {
    stock: m.compare_kind_stock(),
    'fund-category': m.compare_kind_fund_category(),
    commodity: m.compare_kind_commodity(),
    crypto: m.compare_kind_crypto(),
    fx: m.compare_kind_fx(),
  };
  const pickerInput = document.getElementById('picker-input');
  const pickerResults = document.getElementById('picker-results');
  const pickerNote = document.getElementById('picker-note');
  const notices = document.getElementById('compare-notices');
  const emptyState = document.getElementById('compare-empty');
  const chartSection = document.getElementById('compare-chart-section');
  const chartContainer = document.getElementById('compare-chart');
  const chartMessage = document.getElementById('chart-message');
  const chartCaption = document.getElementById('chart-caption');
  const chartStart = document.getElementById('chart-start');
  const picker = document.getElementById('picker');
  const chips = document.getElementById('selected-chips');
  const rangeButtons = [...document.querySelectorAll('[data-range]')];
  const tableSection = document.getElementById('compare-table-section');
  const table = document.getElementById('compare-table');
  const tableEnd = document.getElementById('table-end');
  const includeDividends = document.getElementById('include-dividends');
  const convertIdr = document.getElementById('convert-idr');

  const [explorerData, retiredData, benchmarkData] = await Promise.all([
    getJson('/explorer.json'),
    getJson('/fund-ids.json'),
    getJson('/api/benchmarks.json'),
  ]);

  if (explorerData === null) {
    pickerNote.textContent = m.compare_picker_failed();
    emptyState.hidden = true;

    return;
  }

  const funds = prepareFunds(explorerData);
  const fundsById = new Map(funds.map((fund) => [fund.id, fund]));
  // Rates (BI-Rate) are interest percentages rather than price levels, so they cannot be indexed on the growth chart.
  const benchmarks = (benchmarkData ?? []).filter((item) => item.kind !== 'rate');
  const benchmarksById = new Map(benchmarks.map((item) => [item.id, item]));
  const quickBenchmarks = QUICK_BENCHMARK_IDS.map((id) => benchmarksById.get(id)).filter(Boolean);
  const retiredIds = retiredData ?? {};
  const knownIds = new Set([...fundsById.keys(), ...benchmarksById.keys()]);
  const { ids: initialIds, dropped } = resolveSelection(selectionText(location.search, readTrayText()), { knownIds, retiredIds });

  const loaded = new Map();
  let usdIdrState = { status: 'idle', points: null };
  let ids = initialIds;
  let chosenRange = DEFAULT_RANGE;
  let chart = null;

  const isBenchmark = (id) => benchmarksById.has(id);
  const itemName = (id) => (isBenchmark(id) ? benchmarksById.get(id).name[locale] : fundsById.get(id).name);
  const itemCurrency = (id) => (isBenchmark(id) ? benchmarksById.get(id).currency : fundsById.get(id).currency);
  const fundHref = (id) => localizeHref(`/funds/${encodeURIComponent(id)}/`, locale);
  const keyHtml = (slot) => `<i class="key-line" style="background: var(--series-${slot + 1})"></i>`;
  const missing = '<span class="nil">&mdash;</span>';
  const notInSources = `<span class="nil">${escapeHtml(m.compare_not_in_sources())}</span>`;
  const needsUsdIdr = () => convertIdr.checked && ids.some((id) => itemCurrency(id) === 'USD');

  async function ensureUsdIdr() {
    if (!needsUsdIdr() || usdIdrState.status !== 'idle') {
      return;
    }

    usdIdrState = { status: 'loading', points: null };

    const data = await getJson('/api/benchmarks/usd-idr.json');

    usdIdrState = Array.isArray(data?.points) && data.points.length > 0
      ? { status: 'ready', points: data.points }
      : { status: 'failed', points: null };

    render();
  }

  async function load(id) {
    if (loaded.has(id)) {
      return;
    }

    loaded.set(id, { status: 'loading' });

    if (isBenchmark(id)) {
      const data = await getJson(`/api/benchmarks/${encodeURIComponent(id)}.json`);

      loaded.set(
        id,
        Array.isArray(data?.points)
          ? { status: 'ready', kind: 'benchmark', benchmark: data, history: { points: data.points, primary: 'benchmark' }, totalHistory: null }
          : { status: 'failed', kind: 'benchmark' },
      );
    } else {
      const record = await fetchFundRecord(id);

      if (record !== null) {
        const history = pickNavHistory(record);
        const events = dividendEvents(record, history);

        loaded.set(id, { status: 'ready', kind: 'fund', record, history, totalHistory: events.length > 0 ? withDividendsReinvested(history, events) : null });
      } else {
        loaded.set(id, { status: 'failed', kind: 'fund' });
      }
    }

    render();
  }

  function commit() {
    writeTray(ids);
    history.replaceState(null, '', `${location.pathname}${selectionQuery(ids)}${location.hash}`);

    for (const id of ids) {
      load(id);
    }

    ensureUsdIdr();
    render();
    renderPicker();
  }

  function typeTile(fund) {
    const { tone, icon: iconName } = typeLook(fund.type);

    return `<span class="icon-tile type-${tone}">${icon(iconName, { size: 16 })}</span>`;
  }

  function benchmarkTile(item) {
    const { tone, icon: iconName } = BENCHMARK_LOOK[item.kind] ?? { tone: 'other', icon: 'blocks' };

    return `<span class="icon-tile type-${tone}">${icon(iconName, { size: 16 })}</span>`;
  }

  function renderChips() {
    chips.innerHTML = ids
      .map((id, slot) => {
        const name = escapeHtml(itemName(id));
        const label = isBenchmark(id) ? `<span>${name}</span>` : `<a href="${fundHref(id)}">${name}</a>`;

        return `<li class="selected-chip" style="--series: var(--series-${slot + 1})">${label}<button type="button" class="remove" data-remove="${escapeHtml(id)}" aria-label="${escapeHtml(m.compare_remove({ name: itemName(id) }))}">${icon('x', { size: 16 })}</button></li>`;
      })
      .join('');
  }

  function closePicker() {
    pickerResults.hidden = true;
    pickerInput.setAttribute('aria-expanded', 'false');
  }

  function renderBenchmarkPick(item, isFull) {
    const isSelected = ids.includes(item.id);
    const kindText = kindLabels[item.kind] ?? item.kind;

    return `<li><button type="button" class="pick" data-add="${escapeHtml(item.id)}"${isSelected || isFull ? ' disabled' : ''}>${benchmarkTile(item)}<span class="pick-text"><span class="pick-name">${escapeHtml(item.name[locale])}</span><span class="pick-sub">${escapeHtml(kindText)} · ${escapeHtml(item.currency)} · ${escapeHtml(item.id)}</span></span><span class="pick-state">${escapeHtml(isSelected ? m.compare_added() : m.compare_add())}</span></button></li>`;
  }

  function renderFundPick(fund, isFull) {
    const isSelected = ids.includes(fund.id);

    return `<li><button type="button" class="pick" data-add="${escapeHtml(fund.id)}"${isSelected || isFull ? ' disabled' : ''}>${typeTile(fund)}<span class="pick-text"><span class="pick-name">${escapeHtml(fund.name)}</span><span class="pick-sub">${escapeHtml(fund.manager ?? m.unknown_manager())} · ${escapeHtml(fund.id)}${fund.active ? '' : ` · ${escapeHtml(m.tag_inactive())}`}</span></span><span class="pick-state">${escapeHtml(isSelected ? m.compare_added() : m.compare_add())}</span></button></li>`;
  }

  function renderPicker({ openOnEmpty = false } = {}) {
    const query = pickerInput.value.trim();
    const isFull = ids.length >= MAX_FUNDS;

    pickerNote.textContent = isFull ? m.compare_full({ count: MAX_FUNDS }) : m.compare_count({ count: ids.length, max: MAX_FUNDS });

    if (query === '') {
      if (!openOnEmpty || quickBenchmarks.length === 0) {
        closePicker();
        pickerResults.innerHTML = '';

        return;
      }

      pickerResults.hidden = false;
      pickerInput.setAttribute('aria-expanded', 'true');
      pickerResults.innerHTML = `<li class="picker-section">${escapeHtml(m.compare_section_quick())}</li>${quickBenchmarks.map((item) => renderBenchmarkPick(item, isFull)).join('')}`;

      return;
    }

    const benchmarkMatches = filterBenchmarks(benchmarks, query).slice(0, PICKER_BENCHMARK_LIMIT);
    const fundMatches = sortFunds(filterFunds(funds, { ...DEFAULT_STATE, q: query, inactive: true }), 'aum', -1).slice(0, PICKER_FUND_LIMIT);

    pickerResults.hidden = false;
    pickerInput.setAttribute('aria-expanded', 'true');

    if (benchmarkMatches.length === 0 && fundMatches.length === 0) {
      pickerResults.innerHTML = `<li class="nil">${escapeHtml(m.compare_no_match())}</li>`;

      return;
    }

    const sections = [];

    if (benchmarkMatches.length > 0) {
      sections.push(`<li class="picker-section">${escapeHtml(m.compare_section_benchmarks())}</li>`, ...benchmarkMatches.map((item) => renderBenchmarkPick(item, isFull)));
    }

    if (fundMatches.length > 0) {
      if (benchmarkMatches.length > 0) {
        sections.push(`<li class="picker-section">${escapeHtml(m.compare_section_funds())}</li>`);
      }

      sections.push(...fundMatches.map((fund) => renderFundPick(fund, isFull)));
    }

    pickerResults.innerHTML = sections.join('');
  }

  function exclusionNotice({ id, reason, date }) {
    const name = itemName(id);

    if (reason === 'stale') {
      return m.compare_excluded_stale({ name, date: formatDate(date, locale) });
    }

    if (reason === 'gap') {
      return m.compare_excluded_gap({ name, date: formatDate(date, locale) });
    }

    return m.compare_excluded_no_history({ name });
  }

  function rangeFor(ranges) {
    return [chosenRange, DEFAULT_RANGE, ...CHART_RANGES].find((period) => ranges[period]) ?? null;
  }

  function drawChart(analysis, period, range) {
    chart?.destroy();

    const { dates, series } = indexedSeries(analysis, range);
    const data = [dates.map(toSeconds), ...series.map((one) => one.values)];
    const valueAt = (seriesIndex, dateIndex) => {
      const entry = analysis.eligible[seriesIndex];
      const startIndex = range.startIndexById[entry.id];
      const pointIndex = indexAtOrBefore(entry.history.points, dates[dateIndex]);

      if (pointIndex < startIndex) {
        return null;
      }

      const point = entry.history.points[pointIndex];

      return { index: (point.value / entry.history.points[startIndex].value) * 100, date: point.date };
    };

    chart = new uPlot(
      {
        width: chartContainer.clientWidth,
        height: chartHeight(CHART_HEIGHT),
        padding: [8, 0, 0, 16],
        legend: { show: false },
        cursor: { points: { size: 7, width: 2, fill: () => cssColor('--surface') }, drag: { x: false, y: false } },
        scales: {
          x: { time: true },
          y: {
            range: (_, low, high) => {
              const lower = Math.min(low, 100);
              const upper = Math.max(high, 100);
              const padding = (upper - lower) * 0.08 || 1;

              return [lower - padding, upper + padding];
            },
          },
        },
        series: [
          {},
          ...analysis.eligible.map((entry) => ({ label: entry.id, stroke: () => cssColor(`--series-${ids.indexOf(entry.id) + 1}`), width: 1.6, spanGaps: true, points: { show: false } })),
        ],
        axes: axes((value) => formatNumber(value, locale, 0), locale),
        tzDate: (seconds) => uPlot.tzDate(new Date(seconds * 1000), 'UTC'),
        hooks: {
          // The hairline at 100 shows which items are above or below where they all started.
          draw: [
            (plot) => {
              const y = Math.round(plot.valToPos(100, 'y', true)) + 0.5;
              const { ctx, bbox } = plot;

              ctx.save();
              ctx.strokeStyle = cssColor('--rule-strong');
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(bbox.left, y);
              ctx.lineTo(bbox.left + bbox.width, y);
              ctx.stroke();
              ctx.restore();
            },
            drawValueLabels,
          ],
          setCursor: [],
        },
      },
      data,
      chartContainer,
    );

    chart.setScale('x', { min: toSeconds(range.startDate), max: toSeconds(analysis.commonEnd) });

    const updateTooltip = attachTooltip(chart, chartContainer, (dateIndex) => {
      const rows = analysis.eligible
        .map((entry, seriesIndex) => {
          const value = valueAt(seriesIndex, dateIndex);

          return `<div class="tip-row">${keyHtml(ids.indexOf(entry.id))}<b>${escapeHtml(itemName(entry.id))}</b><span>${value === null ? '&mdash;' : formatNumber(value.index, locale, 1, 1)}</span></div>
            ${value === null ? '' : `<div class="tip-note">${escapeHtml(m.compare_tip_date({ date: formatDate(value.date, locale) }))}</div>`}`;
        })
        .join('');

      return `<div class="tip-date">${formatDate(dates[dateIndex], locale)}</div>${rows}`;
    });

    chart.hooks.setCursor.push(updateTooltip);
    chartStart.textContent = m.compare_chart_start({ start: formatDate(range.startDate, locale), end: formatDate(analysis.commonEnd, locale) });

    for (const button of rangeButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.range === period));
    }
  }

  function renderChart(analysis, hasConvertedUsd) {
    const ranges = Object.fromEntries(CHART_RANGES.map((period) => [period, analysis.eligible.length < MIN_FUNDS ? null : chartRange(period, analysis)]));
    const period = rangeFor(ranges);

    for (const button of rangeButtons) {
      button.disabled = ranges[button.dataset.range] === null;
      button.title = button.disabled ? m.compare_range_unavailable() : '';
    }

    if (hasConvertedUsd) {
      chartCaption.textContent = includeDividends.checked ? m.compare_chart_caption_idr_total() : m.compare_chart_caption_idr();
    } else {
      chartCaption.textContent = includeDividends.checked ? m.compare_chart_caption_total() : m.compare_chart_caption();
    }

    chart?.destroy();
    chart = null;
    chartStart.textContent = '';

    if (analysis.eligible.length < MIN_FUNDS || period === null) {
      chartMessage.textContent = analysis.eligible.length < MIN_FUNDS ? m.compare_chart_few() : m.compare_chart_none();
      chartMessage.hidden = false;
      chartContainer.hidden = true;

      return;
    }

    chartMessage.hidden = true;
    chartContainer.hidden = false;
    drawChart(analysis, period, ranges[period]);
  }

  function costRows(column) {
    if (column.isBenchmark || column.status !== 'ready') {
      return { operating: missing, expense: missing, minimum: missing, fees: missing, custodian: missing };
    }

    const costs = describeCosts(column.record.costs, locale);
    const line = (item) => `<div>${escapeHtml(item.label ?? '')} ${escapeHtml(item.text)} <span class="sub">${escapeHtml(item.source)}</span></div>`;
    const lines = (items) => (items.length === 0 ? notInSources : items.map(line).join(''));

    return {
      operating: costs.operatingExpense === null ? notInSources : `<div>${escapeHtml(costs.operatingExpense.text)} <span class="sub">${costs.operatingExpense.year}</span></div>`,
      expense: lines(costs.expenseRatios),
      minimum: lines(costs.minPurchases),
      fees: lines(costs.fees),
      custodian: lines(costs.custodian === null ? [] : [costs.custodian]),
    };
  }

  function renderTable(analysis, hasConvertedUsd) {
    const eligibleById = new Map(analysis?.eligible.map((entry) => [entry.id, entry]));
    const columns = ids.map((id, slot) => {
      const entry = loaded.get(id) ?? { status: 'loading' };
      const benchmarkItem = benchmarksById.get(id) ?? null;
      const fund = fundsById.get(id) ?? null;
      const returns = eligibleById.has(id) ? computeReturns(eligibleById.get(id).history, analysis.commonEnd) : null;
      const convertedToIdr = hasConvertedUsd && itemCurrency(id) === 'USD';

      return { id, slot, isBenchmark: benchmarkItem !== null, benchmarkItem, fund, returns, inChart: eligibleById.has(id), convertedToIdr, ...entry };
    });
    const hasFund = columns.some((column) => !column.isBenchmark);

    const headCell = (column) => {
      const name = itemName(column.id);
      const title = column.isBenchmark ? `<span class="col-title">${escapeHtml(name)}</span>` : `<a href="${fundHref(column.id)}">${escapeHtml(name)}</a>`;
      const state =
        column.status === 'loading'
          ? `<div class="sub">${escapeHtml(m.compare_loading())}</div>`
          : column.status === 'failed'
            ? `<div class="sub down">${escapeHtml(m.compare_load_failed())}</div>`
            : column.inChart
              ? ''
              : `<div class="sub"><span class="tag tag-quiet">${escapeHtml(m.compare_not_in_chart())}</span></div>`;

      return `<th scope="col" class="c-fund">
        <div class="col-head"><i class="key-box" style="background: var(--series-${column.slot + 1})"></i>${title}<button type="button" class="remove" data-remove="${escapeHtml(column.id)}" aria-label="${escapeHtml(m.compare_remove({ name }))}">${icon('x', { size: 14 })}</button></div>
        <div class="col-sub"><span class="sub mono">${escapeHtml(column.id)}</span>${state}</div>
      </th>`;
    };

    const group = (label) => `<tr class="group"><th colspan="${columns.length + 1}" scope="colgroup">${escapeHtml(label)}</th></tr>`;
    // One record that cannot be shown must not take the whole table with it.
    const safeCell = (cell, column) => {
      try {
        return cell(column);
      } catch {
        return missing;
      }
    };
    const bestMark = `<span class="best-dot" role="img" aria-label="${escapeHtml(m.compare_best())}" title="${escapeHtml(m.compare_best())}"></span>`;
    // `best` says how to read a number from a column and whether the highest or the lowest wins the row.
    const row = (label, cell, { title = '', className = '', best = null } = {}) => {
      const winners = best ? bestIds(columns.map((column) => ({ id: column.id, value: best.read(column) })), best.prefer) : new Set();

      return `<tr><th scope="row"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</th>${columns.map((column) => `<td class="${className}">${winners.has(column.id) ? bestMark : ''}${safeCell(cell, column)}</td>`).join('')}</tr>`;
    };
    // Values that read the same in the table are tied, so the best is judged on what is shown: a return to a tenth of a percent.
    const roundedTo = (value, decimals) => (value === null ? null : Number(value.toFixed(decimals)));
    const returnOf = (read) => (column) => roundedTo(column.returns ? (read(column.returns) ?? null) : null, 3);
    const returnCell = (read, format, colored) => (column) => {
      const value = returnOf(read)(column);

      return value === null ? missing : `<span class="${colored ? changeClass(value) : ''}">${format(value, locale, 1)}</span>`;
    };
    const expenseRatioOf = (column) => roundedTo(!column.isBenchmark && column.status === 'ready' ? (column.record.costs.expense_ratio?.value ?? null) : null, 4);
    const buyOn = (column) =>
      column.isBenchmark
        ? missing
        : [column.fund.bibit && '<span class="tag">Bibit</span>', column.fund.makmur && '<span class="tag">Makmur</span>'].filter(Boolean).join(' ') || missing;

    const currencyCell = (column) => {
      const currency = itemCurrency(column.id);
      const base = escapeHtml(currency ?? m.detail_not_stated());

      return column.convertedToIdr ? `${base}<div class="sub">→ IDR</div>` : base;
    };

    const latestPriceCell = (column) => {
      if (column.isBenchmark) {
        const item = column.benchmarkItem;

        return `${formatNav(item.latest_value, locale)}${item.currency === 'USD' ? ' USD' : ''}<div class="sub">${formatDate(item.end_date, locale)}</div>`;
      }

      return `${formatNav(column.fund.nav, locale)}${column.fund.currency === 'USD' ? ' USD' : ''}<div class="sub">${formatDate(column.fund.nav_date, locale)}</div>`;
    };

    const returnsGroupLabel = analysis?.commonEnd
      ? hasConvertedUsd
        ? m.compare_group_returns_idr({ date: formatDate(analysis.commonEnd, locale) })
        : m.compare_group_returns({ date: formatDate(analysis.commonEnd, locale) })
      : '';

    const costsSection = hasFund
      ? `${group(m.compare_group_costs())}
        ${row(m.detail_operating_expense(), (column) => costRows(column).operating)}
        ${row(m.detail_expense_ratio(), (column) => costRows(column).expense, { best: { read: expenseRatioOf, prefer: 'low' } })}
        ${row(m.compare_row_min_purchase(), (column) => costRows(column).minimum)}
        ${row(m.compare_row_max_fees(), (column) => costRows(column).fees)}
        ${row(m.detail_custodian(), (column) => costRows(column).custodian)}
        ${row(m.col_buy(), buyOn)}`
      : '';

    table.innerHTML = `<thead><tr><th scope="col"></th>${columns.map(headCell).join('')}</tr></thead>
      <tbody>
        ${group(m.compare_group_profile())}
        ${row(m.detail_type(), (column) => (column.isBenchmark ? escapeHtml(kindLabels[column.benchmarkItem.kind] ?? column.benchmarkItem.kind) : column.fund.type ? escapeHtml(typeName(column.fund.type, locale)) : missing))}
        ${row(m.detail_manager(), (column) => (column.isBenchmark ? escapeHtml(column.benchmarkItem.publisher ?? column.benchmarkItem.source) : column.fund.manager ? escapeHtml(column.fund.manager) : missing))}
        ${row(m.detail_currency(), currencyCell)}
        ${row(m.detail_launched(), (column) => (column.isBenchmark ? formatDate(column.benchmarkItem.start_date, locale) : column.status === 'ready' ? formatDate(column.record.fund.launch_date ?? column.record.released_date ?? null, locale) : missing))}
        ${hasFund ? row(m.compare_row_sharia(), (column) => (column.isBenchmark ? missing : escapeHtml(shariaText(column.fund.sharia)))) : ''}
        ${row(m.compare_row_nav(), latestPriceCell)}
        ${hasFund ? row(m.figure_aum(), (column) => (column.isBenchmark ? missing : `${formatMoney(column.fund.aum, locale, column.fund.aum_currency)}<div class="sub">${column.fund.aum_date ? formatMonth(column.fund.aum_date, locale) : ''}</div>`)) : ''}
        ${returnsGroupLabel ? group(returnsGroupLabel) : ''}
        ${analysis ? TABLE_PERIODS.map((period) => row(`${m.returns_row_return()} ${periodLabels[period]}`, returnCell((returns) => returns.simplereturn[period], formatChange, true), { className: 'num', best: { read: returnOf((returns) => returns.simplereturn[period]), prefer: 'high' } })).join('') : ''}
        ${analysis ? CAGR_PERIODS.map((period) => row(`${m.returns_row_per_year()} ${periodLabels[period]}`, returnCell((returns) => returns.cagr[period], formatChange, true), { title: m.returns_row_per_year_title(), className: 'num', best: { read: returnOf((returns) => returns.cagr[period]), prefer: 'high' } })).join('') : ''}
        ${analysis ? DRAWDOWN_PERIODS.map((period) => row(`${m.returns_row_worst_fall()} ${periodLabels[period]}`, returnCell((returns) => returns.maxdrawdown[period], formatPercent, false), { title: m.returns_row_worst_fall_title(), className: 'num', best: { read: returnOf((returns) => returns.maxdrawdown[period]), prefer: 'high' } })).join('') : ''}
        ${costsSection}
      </tbody>`;

    tableEnd.textContent = analysis?.commonEnd
      ? hasConvertedUsd
        ? m.compare_returns_note_idr({ date: formatDate(analysis.commonEnd, locale) })
        : m.compare_returns_note({ date: formatDate(analysis.commonEnd, locale) })
      : '';
  }

  function render() {
    const enough = ids.length >= MIN_FUNDS;
    const fxNeeded = needsUsdIdr();
    const fxLoading = fxNeeded && usdIdrState.status === 'loading';
    const fxReady = fxNeeded && usdIdrState.status === 'ready';
    const settled = !fxLoading && ids.every((id) => loaded.get(id)?.status !== 'loading');
    const noticeLines = [];

    if (dropped.length > 0) {
      noticeLines.push(m.compare_dropped({ ids: dropped.join(', ') }));
    }

    if (fxNeeded && usdIdrState.status === 'failed') {
      noticeLines.push(m.compare_fx_failed());
    }

    emptyState.hidden = enough;
    emptyState.innerHTML = enough ? '' : m.compare_empty({ link: anchor(localizeHref('/', locale), escapeHtml(m.compare_empty_link())) });
    chartSection.hidden = !enough;
    tableSection.hidden = !enough;
    renderChips();

    if (!enough) {
      chart?.destroy();
      chart = null;
      notices.innerHTML = noticeLines.map((line) => `<p class="notice">${escapeHtml(line)}</p>`).join('');

      return;
    }

    const analysis = settled
      ? analyzeFunds(
          ids
            .filter((id) => loaded.get(id).status === 'ready')
            .map((id) => {
              const entry = loaded.get(id);
              const baseHistory = (includeDividends.checked && entry.totalHistory) || entry.history;
              const history = fxReady && itemCurrency(id) === 'USD' ? convertHistoryToIdr(baseHistory, usdIdrState.points) : baseHistory;

              return { id, history };
            }),
        )
      : null;

    if (analysis) {
      noticeLines.push(...analysis.excluded.map(exclusionNotice));
      renderChart(analysis, fxReady);
    } else {
      chartMessage.textContent = m.compare_loading();
      chartMessage.hidden = false;
      chartContainer.hidden = true;
    }

    notices.innerHTML = noticeLines.map((line) => `<p class="notice">${escapeHtml(line)}</p>`).join('');
    renderTable(analysis, fxReady);
  }

  function addItem(id) {
    if (!ids.includes(id) && ids.length < MAX_FUNDS) {
      ids = [...ids, id];
      commit();
    }
  }

  function removeItem(id) {
    ids = ids.filter((selectedId) => selectedId !== id);
    commit();
  }

  function pickButtons() {
    return [...pickerResults.querySelectorAll('.pick:not(:disabled)')];
  }

  pickerInput.addEventListener('input', () => renderPicker({ openOnEmpty: true }));
  pickerInput.addEventListener('focus', () => renderPicker({ openOnEmpty: true }));
  pickerInput.addEventListener('click', () => renderPicker({ openOnEmpty: true }));
  pickerInput.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      pickButtons()[0]?.focus();
    } else if (event.key === 'Enter') {
      pickButtons()[0]?.click();
    } else if (event.key === 'Escape') {
      closePicker();
    }
  });
  pickerResults.addEventListener('keydown', (event) => {
    const buttons = pickButtons();
    const index = buttons.indexOf(document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      buttons[Math.min(index + 1, buttons.length - 1)]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      (index <= 0 ? pickerInput : buttons[index - 1]).focus();
    } else if (event.key === 'Escape') {
      closePicker();
      pickerInput.focus();
    }
  });
  pickerResults.addEventListener('click', (event) => {
    const button = event.target.closest('[data-add]');

    if (button) {
      addItem(button.dataset.add);
      pickerInput.value = '';
      pickerInput.focus();
      renderPicker({ openOnEmpty: ids.length < MAX_FUNDS });
    }
  });
  document.addEventListener('click', (event) => {
    if (!picker.contains(event.target)) {
      closePicker();
    }
  });

  for (const container of [chips, table]) {
    container.addEventListener('click', (event) => {
      const button = event.target.closest('[data-remove]');

      if (button) {
        removeItem(button.dataset.remove);
      }
    });
  }

  convertIdr.checked = readConvertInIdr();
  convertIdr.addEventListener('change', () => {
    writeConvertInIdr(convertIdr.checked);
    ensureUsdIdr();
    render();
  });

  includeDividends.checked = readIncludeDividends();
  showIncludeDividends(includeDividends.checked);
  includeDividends.addEventListener('change', () => {
    writeIncludeDividends(includeDividends.checked);
    showIncludeDividends(includeDividends.checked);
    render();
  });

  for (const button of rangeButtons) {
    button.addEventListener('click', () => {
      chosenRange = button.dataset.range;
      render();
    });
  }

  new ResizeObserver(() => {
    chart?.setSize({ width: chartContainer.clientWidth, height: chartHeight(CHART_HEIGHT) });
  }).observe(chartContainer);

  const redrawChart = () => chart?.redraw(false);

  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redrawChart);
  window.addEventListener('themechange', redrawChart);

  commit();
}
