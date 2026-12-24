<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { getCoreRowModel, useVueTable } from '@tanstack/vue-table';
import { readTray, toggleInTray, writeTray } from '../lib/compare-tray.js';
import { MAX_FUNDS, selectionQuery } from '../lib/compare.js';
import { readIncludeDividends, writeIncludeDividends } from '../lib/dividend-setting.js';
import { COLUMN_KEYS, COLUMNS, DEFAULT_COLUMNS, WIDE_COLUMNS } from '../lib/explorer-columns.js';
import { buildCsv } from '../lib/explorer-csv.js';
import { DENSITIES, readColumns, readDensity, writeColumns, writeDensity } from '../lib/explorer-preferences.js';
import { createFundSearch } from '../lib/explorer-search.js';
import {
  DEFAULT_STATE,
  activeFilters,
  advancedFilterCount,
  clearedFilters,
  defaultDirection,
  filterFunds,
  fundCountLabel,
  hasActiveFilters,
  latestAumDate,
  managerOptions,
  parseState,
  prepareFunds,
  searchTerms,
  serializeState,
  sortFunds,
  summarizeTypes,
} from '../lib/explorer.js';
import { getJson } from '../lib/fetch-json.js';
import { formatCount, tightenSeparators } from '../lib/format.js';
import { localizeHref } from '../lib/i18n.js';
import { icon } from '../lib/icons.js';
import { mountInfoPopovers } from '../lib/info-popover.js';
import * as m from '../paraglide/messages.js';
import { setLocale } from '../paraglide/runtime.js';
import ColumnsMenu from './ColumnsMenu.vue';
import CompareBar from './CompareBar.vue';
import FilterPanel from './FilterPanel.vue';
import FundCell from './FundCell.vue';
import FundSearch from './FundSearch.vue';
import GridPager from './GridPager.vue';
import GridSelect from './GridSelect.vue';
import SortButton from './SortButton.vue';
import Sparkline from './Sparkline.vue';
import TypeStrip from './TypeStrip.vue';

const { locale, initial } = defineProps({
  locale: { type: String, required: true },
  // The first page of the default view, for the first HTML; the browser then loads every fund.
  initial: { type: Object, required: true },
});

setLocale(locale, { reload: false });

const QUICK_FILTERS = [
  { key: 'sharia', label: m.filter_sharia(), icon: 'moon-star' },
  { key: 'bibit', label: m.filter_bibit() },
  { key: 'makmur', label: m.filter_makmur() },
  { key: 'dividends', label: m.tag_pays_dividends(), icon: 'hand-coins' },
  {
    key: 'inactive',
    label: m.filter_inactive(),
    title: m.filter_inactive_title({ count: formatCount(initial.inactiveCount, locale) }),
    icon: 'archive',
  },
];
const CURRENCIES = [
  { value: 'all', label: m.currency_all() },
  { value: 'IDR', label: 'IDR' },
  { value: 'USD', label: 'USD' },
];
const PAGER_LABELS = {
  pageSize: m.page_size(),
  first: m.first_page(),
  prev: m.prev_page(),
  next: m.next_page(),
  last: m.last_page(),
};
const COLUMN_DEFS = [
  { id: 'name', accessorKey: 'name', header: m.col_fund(), enableHiding: false, sortDescFirst: false, meta: {} },
  ...COLUMNS.map((column) => ({
    id: column.key,
    accessorKey: column.key,
    header: column.label(),
    enableSorting: column.sortable !== false,
    sortDescFirst: defaultDirection(column.key) === -1,
    meta: column,
  })),
];

const root = ref(null);
const filterPanel = ref(null);
const state = reactive({ ...DEFAULT_STATE });
const isMounted = ref(false);
const hasFailed = ref(false);
const data = shallowRef(null);
const includeDividends = ref(false);
const compared = ref([]);
// The first HTML has the columns of a wide screen; the styles hide the extra ones on a narrower screen.
const columns = ref(WIDE_COLUMNS);
const density = ref(DENSITIES[0]);

const funds = computed(() => (data.value ? prepareFunds(data.value, includeDividends.value) : null));
const search = computed(() => createFundSearch(funds.value ?? []));
const found = computed(() => search.value(state.q));
// The search has its own step, so the filters after it must not match the words again.
const filters = computed(() => ({ ...state, q: '' }));
const matching = computed(() => sortFunds(filterFunds(found.value, filters.value), state.sort, state.dir));
// The rows and figures of the first HTML are the default view: they cannot stand in for another one.
const needsData = computed(
  () => !funds.value && isMounted.value && (serializeState(state) !== '' || includeDividends.value),
);
const total = computed(() => {
  if (funds.value) {
    return matching.value.length;
  }

  return needsData.value ? 0 : initial.total;
});
const page = computed(() => Math.min(state.page, Math.max(0, Math.ceil(total.value / state.size) - 1)));
const typeSummary = computed(() =>
  funds.value
    ? summarizeTypes(found.value, filters.value).map(({ group, ...figures }) => ({ key: group.key, ...figures }))
    : initial.types,
);
const newestAumDate = computed(() => (funds.value ? latestAumDate(funds.value) : initial.latestAumDate));
const managers = computed(() => managerOptions(funds.value ?? []));
const chips = computed(() => activeFilters(state, locale));
const advancedCount = computed(() => advancedFilterCount(state));
const terms = computed(() => searchTerms(state.q));
// A link can point past the last page; the address then follows the page that shows.
const query = computed(() => serializeState({ ...state, page: funds.value ? page.value : state.page }));
const isWaiting = computed(() => needsData.value && !hasFailed.value);
const pageRows = computed(() => {
  if (funds.value) {
    return matching.value.slice(page.value * state.size, (page.value + 1) * state.size);
  }

  return needsData.value ? [] : initial.funds;
});
const countLabel = computed(() => {
  if (needsData.value) {
    return hasFailed.value ? '' : m.compare_loading();
  }

  return fundCountLabel(total.value, locale);
});
// What an empty menu or list says: nothing matches, or the funds are not there.
const emptyText = (noMatch) => {
  if (funds.value) {
    return noMatch;
  }

  return hasFailed.value ? m.fund_list_failed() : m.compare_loading();
};
const cellContext = computed(() => ({ locale, dataDate: initial.date, latestAumDate: newestAumDate.value }));

const resolve = (updater, current) => (typeof updater === 'function' ? updater(current) : updater);

const table = useVueTable({
  get data() {
    return pageRows.value;
  },
  get rowCount() {
    return total.value;
  },
  columns: COLUMN_DEFS,
  getRowId: (fund) => fund.id,
  getCoreRowModel: getCoreRowModel(),
  manualSorting: true,
  manualPagination: true,
  enableMultiSort: false,
  enableSortingRemoval: false,
  state: {
    get sorting() {
      return [{ id: state.sort, desc: state.dir === -1 }];
    },
    get pagination() {
      return { pageIndex: page.value, pageSize: state.size };
    },
    get columnVisibility() {
      return Object.fromEntries(COLUMN_KEYS.map((key) => [key, columns.value.includes(key)]));
    },
  },
  onSortingChange(updater) {
    const [{ id, desc }] = resolve(updater, table.getState().sorting);

    update({ sort: id, dir: desc ? -1 : 1 });
  },
  onPaginationChange(updater) {
    const { pageIndex, pageSize } = resolve(updater, table.getState().pagination);

    update({ page: pageIndex, size: pageSize });
  },
});

const visible = computed(() => table.getVisibleLeafColumns());

const isWideOnly = (key) => !isMounted.value && key !== 'name' && !DEFAULT_COLUMNS.includes(key);

function update(changes) {
  Object.assign(state, { page: 0, ...changes });
}

function cellHtml(column, fund) {
  const html = column.cell(fund, cellContext.value);

  return column.numeric ? tightenSeparators(html) : html;
}

const fundHref = (fund) => localizeHref(`/funds/${encodeURIComponent(fund.id)}/`, locale);

function openFund(event, fund) {
  // A click on the link or the checkbox, or one that ends a text selection, keeps its normal behaviour.
  if (event.target.closest('a, label') || getSelection().toString()) {
    return;
  }

  if (event.metaKey || event.ctrlKey) {
    window.open(fundHref(fund), '_blank');
  } else {
    location.href = fundHref(fund);
  }
}

const isCompareDisabled = (id) => !compared.value.includes(id) && compared.value.length >= MAX_FUNDS;

function clearCompare() {
  writeTray([]);
  compared.value = [];
}

function setDividends(event) {
  includeDividends.value = event.target.checked;
  writeIncludeDividends(includeDividends.value);
}

function exportCsv() {
  const file = new Blob([buildCsv(matching.value, columns.value)], { type: 'text/csv;charset=utf-8' });
  const link = document.createElement('a');

  link.href = URL.createObjectURL(file);
  link.download = `reksadana-id-${data.value.date}.csv`;
  link.click();
  URL.revokeObjectURL(link.href);
}

function focusSearch(event) {
  if (event.key === '/' && !event.target.closest('input, textarea, select')) {
    event.preventDefault();
    root.value.querySelector('#q').focus();
  }
}

onMounted(async () => {
  Object.assign(state, parseState(location.search));
  columns.value = readColumns();
  density.value = readDensity();
  includeDividends.value = readIncludeDividends();
  compared.value = readTray();
  isMounted.value = true;
  document.addEventListener('keydown', focusSearch);
  mountInfoPopovers();

  // These run on a change by the reader, not on the values that were just read.
  await nextTick();
  watch(columns, writeColumns);
  watch(density, writeDensity);
  watch(query, (text) => history.replaceState(history.state, '', text ? `?${text}` : location.pathname));
  document.documentElement.classList.remove('grid-pending');

  data.value = await getJson('/explorer.json');
  hasFailed.value = data.value === null;
});
onBeforeUnmount(() => document.removeEventListener('keydown', focusSearch));
</script>

<template>
  <section ref="root" class="grid-explorer fund-grid" :aria-label="m.search_label()">
    <div data-needs-js>
      <TypeStrip
        :summary="typeSummary"
        :is-unknown="needsData"
        :locale="locale"
        :model-value="state.type"
        @update:model-value="update({ type: $event })"
      />
    </div>
    <div class="toolbar flex flex-wrap items-center gap-2" data-needs-js>
      <div class="search">
        <FundSearch
          :funds="matching"
          :locale="locale"
          :empty-text="emptyText(m.empty_text({ hint: '' }).trim())"
          :model-value="state.q"
          @update:model-value="update({ q: $event })"
        />
      </div>
      <GridSelect
        id="currency"
        :label="m.currency_label()"
        :options="CURRENCIES"
        :model-value="state.currency || 'all'"
        @update:model-value="update({ currency: $event === 'all' ? '' : $event })"
      />
      <div class="actions flex items-center gap-2">
        <button type="button" class="btn" id="filters-open" aria-haspopup="dialog" @click="filterPanel.open()">
          <span v-html="icon('sliders-horizontal', { size: 15 })"></span>{{ m.filters_button()
          }}<b v-if="advancedCount" class="badge">{{ advancedCount }}</b>
        </button>
        <ColumnsMenu v-model:columns="columns" v-model:density="density" />
        <button
          type="button"
          class="btn"
          id="export"
          data-pagepulse-click="Download data"
          :title="m.csv_title()"
          :disabled="!matching.length"
          @click="exportCsv"
        >
          <span v-html="icon('download', { size: 15 })"></span>{{ m.export_csv() }}
        </button>
      </div>
      <div class="quick-row">
        <div class="quick-filters" role="group" :aria-label="m.quick_filters_label()">
          <button
            v-for="filter in QUICK_FILTERS"
            :key="filter.key"
            type="button"
            class="chip"
            :aria-pressed="state[filter.key]"
            :title="filter.title"
            @click="update({ [filter.key]: !state[filter.key] })"
          >
            <span
              v-if="state[filter.key] || filter.icon"
              class="flex"
              v-html="icon(state[filter.key] ? 'check' : filter.icon, { size: 14 })"
            ></span>
            {{ filter.label }}
          </button>
        </div>
        <span class="dividends-switch">
          <label class="switch">
            <input
              type="checkbox"
              id="include-dividends"
              role="switch"
              :checked="includeDividends"
              @change="setDividends"
            />
            {{ m.dividends_toggle() }}
          </label>
          <button
            type="button"
            class="info-btn"
            popovertarget="dividends-info"
            :aria-label="m.dividends_info_label()"
            v-html="icon('info', { size: 14 })"
          ></button>
          <span class="info-pop" id="dividends-info" popover="auto">{{
            m.dividends_toggle_help({ count: formatCount(initial.dividendFundCount, locale) })
          }}</span>
        </span>
      </div>
    </div>

    <div v-if="hasActiveFilters(state)" class="active-bar" role="group" :aria-label="m.filter_chips_label()">
      <button
        v-for="chip in chips"
        :key="chip.label"
        type="button"
        class="chip"
        aria-pressed="true"
        :aria-label="m.remove_filter({ label: chip.label })"
        @click="update(chip.clear)"
      >
        {{ chip.label }}<span class="flex" v-html="icon('x', { size: 12 })"></span>
      </button>
      <button type="button" class="link-button" id="clear-all" @click="update(clearedFilters(state))">
        {{ m.clear_all() }}
      </button>
    </div>

    <p v-if="hasFailed" class="load-failed" role="alert">{{ m.fund_list_failed() }}</p>
    <div class="table-scroll">
      <table :class="['tbl', density]" id="table" :aria-label="m.table_label()">
        <thead>
          <tr>
            <th
              v-for="column in visible"
              :key="column.id"
              scope="col"
              :class="{ num: column.columnDef.meta.numeric, 'wide-only': isWideOnly(column.id) }"
              :title="column.columnDef.meta.title?.()"
              :aria-sort="
                column.getIsSorted() ? (column.getIsSorted() === 'asc' ? 'ascending' : 'descending') : undefined
              "
            >
              <SortButton v-if="column.getCanSort()" :column="column">{{ column.columnDef.header }}</SortButton>
              <template v-else>{{ column.columnDef.header }}</template>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="{ id, original: fund } in table.getRowModel().rows" :key="id" @click="openFund($event, fund)">
            <template v-for="column in visible" :key="column.id">
              <td v-if="column.id === 'name'" class="fund">
                <div class="flex items-center">
                  <label class="compare-hit">
                    <input
                      class="compare-checkbox"
                      type="checkbox"
                      :checked="compared.includes(id)"
                      :disabled="isCompareDisabled(id)"
                      :title="isCompareDisabled(id) ? m.compare_full({ count: MAX_FUNDS }) : undefined"
                      :aria-label="m.compare_checkbox_label({ name: fund.name })"
                      @change="compared = toggleInTray(id)"
                    />
                  </label>
                  <FundCell :fund="fund" :href="fundHref(fund)" :terms="terms" />
                </div>
              </td>
              <td v-else-if="column.id === 'spark'" :class="{ 'wide-only': isWideOnly(column.id) }">
                <Sparkline :series="fund.spark ?? []" :label="`${fund.name} · ${m.col_spark()}`" />
              </td>
              <td
                v-else
                :class="[
                  { 'num mono': column.columnDef.meta.numeric, 'wide-only': isWideOnly(column.id) },
                  column.columnDef.meta.cellClass?.(fund),
                ]"
                v-html="cellHtml(column.columnDef.meta, fund)"
              ></td>
            </template>
          </tr>
          <template v-if="isWaiting">
            <tr v-for="row in state.size" :key="row" class="waiting" aria-hidden="true">
              <td v-for="column in visible" :key="column.id"><span class="waiting-bar"></span></td>
            </tr>
          </template>
          <tr v-else-if="!pageRows.length">
            <td :colspan="visible.length" class="empty">
              <template v-if="!hasFailed">
                {{ m.empty_text({ hint: state.inactive ? m.empty_hint() : m.empty_hint_inactive() }) }}
                <button type="button" class="btn" @click="update(clearedFilters(state))">
                  {{ m.reset_filters() }}
                </button>
              </template>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <CompareBar
      :count="compared.length"
      :href="localizeHref(`/compare/${selectionQuery(compared)}`, locale)"
      :label="m.nav_compare()"
      :clear-label="m.compare_clear()"
      :status="m.compare_count({ count: compared.length, max: MAX_FUNDS })"
      @clear="clearCompare"
    />
    <GridPager
      data-needs-js
      :table="table"
      :count="countLabel"
      :labels="PAGER_LABELS"
      @turn="root.scrollIntoView({ block: 'start' })"
    />
    <FilterPanel
      ref="filterPanel"
      :state="state"
      :managers="managers"
      :empty-text="emptyText(m.manager_none())"
      :show-label="needsData ? m.filters_close() : m.filters_show({ funds: fundCountLabel(total, locale) })"
      @update="update"
    />
  </section>
</template>

<style scoped>
.fund-grid {
  scroll-margin-top: calc(var(--header-h) + var(--s-3));
}
.quick-row {
  display: flex;
  flex: 1 1 100%;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.quick-filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s-2);
}
.chip :deep(.icon) {
  color: var(--muted);
}
.chip[aria-pressed='true'] :deep(.icon) {
  color: inherit;
}
.badge {
  display: inline-grid;
  place-items: center;
  min-width: 16px;
  height: 16px;
  padding: 0 var(--s-2);
  border-radius: var(--r-1);
  background: var(--accent);
  color: var(--on-accent);
  font-size: var(--fs-2xs);
  font-weight: var(--fw-strong);
}
.dividends-switch {
  display: inline-flex;
  align-items: center;
  gap: var(--s-2);
}
.active-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s-2) var(--s-3);
  margin: 12px 0;
}
.active-bar .chip {
  min-height: 24px;
  gap: var(--s-2);
}
.link-button {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent);
  font: inherit;
  font-weight: var(--fw-label);
  cursor: pointer;
}
.link-button:hover {
  color: var(--accent-strong);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.tbl tbody tr:not(.waiting) {
  cursor: pointer;
}
.tbl td {
  line-height: 1.25;
}
.tbl.comfortable tbody td:not(.empty) {
  height: 42px;
}
.tbl td :deep(.sub) {
  color: var(--muted);
  font-family: var(--sans);
  font-size: var(--fs-2xs);
  font-weight: var(--fw-body);
}
.tbl.compact td :deep(.sub) {
  display: none;
}
.tbl td.fund,
.tbl th:first-child {
  position: sticky;
  left: 0;
  z-index: 1;
  border-right: 1px solid var(--rule);
}
.tbl td.fund {
  background: var(--surface);
}
.tbl tr:hover td.fund {
  background: var(--panel);
}
/* A tap beside the box still means the box, because a tap on the row opens the fund. The cell is the sticky parent. */
.compare-hit {
  display: flex;
  flex: none;
  margin-right: 7px;
}
.compare-hit::before {
  position: absolute;
  inset: 0 auto 0 0;
  width: 27px;
  content: '';
}
.compare-checkbox {
  position: relative;
}
.load-failed {
  margin: 0 0 var(--s-3);
  color: var(--down);
}
.tbl th:first-child :deep(.sort) {
  padding-left: 21px;
}
.waiting-bar {
  display: block;
  width: 60%;
  min-width: 48px;
  height: 12px;
  border-radius: var(--r-1);
  background: var(--panel);
  animation: waiting 1.4s ease-in-out infinite;
}
@keyframes waiting {
  50% {
    opacity: 0.5;
  }
}
@media (prefers-reduced-motion: reduce) {
  .waiting-bar {
    animation: none;
  }
}
/* The same width as the wide columns in explorer-columns.js. */
@media (max-width: 1279px) {
  .wide-only {
    display: none;
  }
}
@media (max-width: 719px) {
  .toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .search,
  .actions,
  .quick-row {
    grid-column: 1 / -1;
  }
  .quick-row {
    min-width: 0;
  }
  .toolbar :deep(.actions .btn) {
    flex: 1;
    padding-inline: var(--s-3);
  }
  .quick-filters {
    max-width: calc(100% + 2 * var(--gutter));
    margin-inline: calc(var(--gutter) * -1);
    padding-inline: var(--gutter);
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
  }
}
</style>

<style>
.dividends-switch .info-pop {
  white-space: normal;
}
/* The inline script of the page sets this when the reader's own view differs from the first HTML. */
.grid-pending .fund-grid .table-scroll {
  visibility: hidden;
  animation: grid-reveal 0s 3s forwards;
}
@keyframes grid-reveal {
  to {
    visibility: visible;
  }
}
</style>
