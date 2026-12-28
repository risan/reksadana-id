<script setup>
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue';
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
  TYPE_GROUPS,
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
  typeNames,
} from '../lib/explorer.js';
import { getJson } from '../lib/fetch-json.js';
import { changeClass, formatChange, formatCount, formatDate, tightenSeparators } from '../lib/format.js';
import { localizeHref } from '../lib/i18n.js';
import { icon } from '../lib/icons.js';
import { mountInfoPopovers } from '../lib/info-popover.js';
import { openRow, useGrid } from '../lib/use-grid.js';
import * as m from '../paraglide/messages.js';
import { setLocale } from '../paraglide/runtime.js';
import ColumnsMenu from './ColumnsMenu.vue';
import CompareBar from './CompareBar.vue';
import FilterPanel from './FilterPanel.vue';
import FundCell from './FundCell.vue';
import FundSearch from './FundSearch.vue';
import GridIntro from './GridIntro.vue';
import GridPager from './GridPager.vue';
import SegFilter from './SegFilter.vue';
import SortButton from './SortButton.vue';
import SortPicker from './SortPicker.vue';
import Sparkline from './Sparkline.vue';
import StatStrip from './StatStrip.vue';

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
const SOURCES = ['Bibit', 'Bareksa', 'Kontan', 'Makmur', 'OJK'];
const bold = (text) => `<b>${text}</b>`;
const FACTS = [
  m.stat_funds({ count: bold(formatCount(initial.fundCount, locale)) }),
  m.stat_active({ count: bold(formatCount(initial.fundCount - initial.inactiveCount, locale)) }),
  m.stat_updated({ date: bold(formatDate(initial.date, locale)) }),
  m.stat_sources({ count: bold(formatCount(SOURCES.length, locale)) }),
];
const CURRENCIES = [
  { value: '', label: m.currency_all() },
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
const SORT_LABELS = {
  sortBy: m.sort_by(),
  sortDirection: m.sort_direction(),
  sortAsc: m.sort_asc(),
  sortDesc: m.sort_desc(),
};
const SORT_OPTIONS = [
  { id: 'name', label: m.col_fund() },
  ...COLUMNS.filter((column) => column.sortable !== false).map((column) => ({
    id: column.key,
    label: column.label(),
  })),
];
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
// On a slow phone, a reader can type before Vue starts, which then empties the box.
const typed = import.meta.env.SSR ? '' : (document.querySelector('#q')?.value ?? '');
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
const strip = computed(() =>
  typeSummary.value.map(({ key, count, returnCount, median }) => {
    const group = TYPE_GROUPS.find((candidate) => candidate.key === key);
    const { name, note } = typeNames(group, locale);
    const isKnown = !needsData.value && median !== null;

    return {
      key,
      name,
      icon: group.icon,
      tone: group.tone,
      title: [note && `${name} (${note})`, group.description()].filter(Boolean).join(': '),
      count: needsData.value ? '…' : formatCount(count, locale),
      figure: needsData.value ? '…' : isKnown ? formatChange(median, locale, 1) : '—',
      figureClass: isKnown ? changeClass(median) : '',
      figureNote: m.type_median(),
      figureTitle: needsData.value ? undefined : m.type_median_title({ count: formatCount(returnCount, locale) }),
    };
  }),
);
const typeNote = computed(() => TYPE_GROUPS.find((group) => group.key === state.type).description());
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
  // Safari reads the file only after its own question to the reader.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

// Everything that decides the rows and their order, without the page.
const { showTop } = useGrid(root, () => [
  serializeState({ ...state, page: 0, size: DEFAULT_STATE.size }),
  includeDividends.value,
]);

function showResults() {
  root.value.querySelector('.grid-body').scrollIntoView({ block: 'start' });
}

onMounted(async () => {
  Object.assign(state, parseState(location.search));
  columns.value = readColumns();
  density.value = readDensity();
  includeDividends.value = readIncludeDividends();
  compared.value = readTray();
  isMounted.value = true;
  mountInfoPopovers();

  // These run on a change by the reader, not on the values that were just read.
  await nextTick();
  watch(columns, writeColumns);
  watch(density, writeDensity);
  watch(query, (text) => history.replaceState(history.state, '', text ? `?${text}` : location.pathname));
  document.documentElement.classList.remove('grid-pending');

  // A browser can restore the same words, or the ID of the picked fund, after a reload.
  if (typed && typed !== (state.fund || state.q)) {
    update({ q: typed, fund: '' });
  }

  data.value = await getJson('/explorer.json');
  hasFailed.value = data.value === null;
});
</script>

<template>
  <section ref="root" class="grid-explorer fund-grid" :aria-label="m.search_label()">
    <GridIntro
      :facts="FACTS"
      :download-href="localizeHref('/download/', locale)"
      :download-label="m.home_lede_download()"
    >
      <FundSearch
        :funds="matching"
        :locale="locale"
        :empty-text="emptyText(m.empty_text({ hint: '' }).trim())"
        :model-value="state.fund || state.q"
        @update:model-value="update({ q: $event, fund: '' })"
        @pick="update({ q: '', fund: $event })"
        @submit="showResults"
      />
    </GridIntro>
    <StatStrip
      data-needs-js
      :items="strip"
      :label="m.type_strip_label()"
      :note="typeNote"
      :model-value="state.type"
      @update:model-value="update({ type: $event })"
    />
    <div class="grid-body">
      <div class="toolbar" data-needs-js>
        <span id="count" class="result-count" aria-live="polite">{{ countLabel }}</span>
        <SegFilter
          :label="m.currency_label()"
          :options="CURRENCIES"
          :model-value="state.currency"
          @update:model-value="update({ currency: $event })"
        />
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
        <span class="toolbar-item dividends-switch">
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
        <SortPicker :table="table" :options="SORT_OPTIONS" :labels="SORT_LABELS" />
        <div class="toolbar-actions">
          <button
            type="button"
            class="btn"
            id="filters-open"
            aria-haspopup="dialog"
            :aria-label="m.filters_button()"
            @click="filterPanel.open()"
          >
            <span v-html="icon('sliders-horizontal', { size: 14 })"></span
            ><span class="btn-label">{{ m.filters_button() }}</span
            ><b v-if="advancedCount" class="badge">{{ advancedCount }}</b>
          </button>
          <ColumnsMenu v-model:columns="columns" v-model:density="density" />
          <button
            type="button"
            class="btn"
            id="export"
            data-pagepatrol-click="Download data"
            :title="m.csv_title()"
            :aria-label="m.csv_title()"
            :disabled="!matching.length"
            @click="exportCsv"
          >
            <span v-html="icon('download', { size: 14 })"></span><span class="btn-label">CSV</span>
          </button>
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
              <th class="c-compare" scope="col">
                <span class="visually-hidden">{{ m.compare_col_header() }}</span>
              </th>
              <th
                v-for="column in visible"
                :key="column.id"
                scope="col"
                :class="{
                  'c-main': column.id === 'name',
                  num: column.columnDef.meta.numeric,
                  'wide-only': isWideOnly(column.id),
                }"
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
            <tr
              v-for="{ id, original: fund } in table.getRowModel().rows"
              :key="id"
              :data-href="fundHref(fund)"
              @click="openRow($event, fundHref(fund))"
            >
              <td class="c-compare">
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
              </td>
              <template v-for="column in visible" :key="column.id">
                <td v-if="column.id === 'name'" class="c-main">
                  <FundCell :fund="fund" :href="fundHref(fund)" :locale="locale" :terms="terms" />
                </td>
                <td v-else-if="column.id === 'spark'" :class="{ 'wide-only': isWideOnly(column.id) }">
                  <Sparkline :series="fund.spark ?? []" :label="`${fund.name} · ${m.col_spark()}`" />
                </td>
                <td
                  v-else
                  :class="[
                    {
                      num: column.columnDef.meta.numeric,
                      'is-sorted': state.sort === column.id,
                      'wide-only': isWideOnly(column.id),
                    },
                    column.columnDef.meta.cellClass?.(fund),
                  ]"
                  v-html="cellHtml(column.columnDef.meta, fund)"
                ></td>
              </template>
            </tr>
            <template v-if="isWaiting">
              <tr v-for="row in state.size" :key="row" class="waiting" aria-hidden="true">
                <td class="c-compare"></td>
                <td v-for="column in visible" :key="column.id" :class="{ 'c-main': column.id === 'name' }">
                  <span class="waiting-bar"></span>
                </td>
              </tr>
            </template>
            <tr v-else-if="!pageRows.length">
              <td :colspan="visible.length + 1" class="empty">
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
    </div>
    <CompareBar
      :count="compared.length"
      :href="localizeHref(`/compare/${selectionQuery(compared)}`, locale)"
      :label="m.nav_compare()"
      :clear-label="m.compare_clear()"
      :status="m.compare_count({ count: compared.length, max: MAX_FUNDS })"
      @clear="clearCompare"
    />
    <!-- Only the first page is in the HTML, so there is no other page to show before the data. -->
    <GridPager v-if="funds" data-needs-js :table="table" :count="countLabel" :labels="PAGER_LABELS" @turn="showTop" />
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
  margin-left: auto;
}
.dividends-switch + .sort-picker + .toolbar-actions {
  margin-left: 0;
}
.active-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s-2) var(--s-3);
  margin-bottom: var(--s-3);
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
.load-failed {
  margin: 0 0 var(--s-3);
  color: var(--down);
}
.tbl td :deep(.sub) {
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: var(--fw-body);
}
.tbl.compact td {
  padding-block: var(--s-1);
}
.tbl.compact .compare-hit {
  min-height: 28px;
}
.tbl.compact td :deep(.sub) {
  display: none;
}
/* The same width as the wide columns in explorer-columns.js. */
@media (max-width: 1279px) {
  .wide-only {
    display: none;
  }
}
/* The toolbar needs two rows here; the buttons go to the end of the second. */
@media (max-width: 1199px) {
  .dividends-switch {
    margin-left: 0;
  }
  .dividends-switch + .sort-picker + .toolbar-actions {
    margin-left: auto;
  }
}
@media (max-width: 719px) {
  .dividends-switch {
    margin-left: auto;
  }
  .dividends-switch + .sort-picker + .toolbar-actions {
    margin-left: 0;
  }
  .tbl.compact .compare-hit {
    min-height: 44px;
  }
  .waiting {
    height: 98px;
  }
}
</style>

<style>
.dividends-switch .info-pop {
  white-space: normal;
}
/* The inline script of the page sets this when the reader's own view differs from the first HTML. */
.grid-pending .fund-grid :is(.table-scroll, .result-count, .strip-count, .strip-figure, .pager) {
  visibility: hidden;
  animation: grid-reveal 0s 3s forwards;
}
@keyframes grid-reveal {
  to {
    visibility: visible;
  }
}
</style>
