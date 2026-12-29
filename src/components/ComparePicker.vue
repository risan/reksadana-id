<script setup>
import { computed, ref } from 'vue';
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxTrigger,
} from 'reka-ui';
import { benchmarkKindName, benchmarkLook } from '../lib/benchmark-kinds.js';
import { picker } from '../lib/compare-picker.js';
import { MAX_FUNDS, filterBenchmarks } from '../lib/compare.js';
import { createFundSearch, exactIdFirst } from '../lib/explorer-search.js';
import { sortFunds } from '../lib/explorer.js';
import { typeLook } from '../lib/fund-types.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';
import { setLocale } from '../paraglide/runtime.js';

const FUND_LIMIT = 8;
const BENCHMARK_LIMIT = 6;

const locale = document.documentElement.lang;

setLocale(locale, { reload: false });

const query = ref('');
const search = computed(() => createFundSearch(picker.funds));
const isFull = computed(() => picker.ids.length >= MAX_FUNDS);

const benchmarkOption = (item) => ({
  id: item.id,
  name: item.name[locale],
  note: `${benchmarkKindName(item.kind)} · ${item.currency}`,
  look: benchmarkLook(item.kind),
});
const fundOption = (fund) => ({
  id: fund.id,
  name: fund.name,
  note: [!fund.active && m.tag_inactive(), fund.manager ?? m.unknown_manager()].filter(Boolean).join(' · '),
  look: typeLook(fund.type),
});

const groups = computed(() => {
  const text = query.value.trim();

  if (text === '') {
    return [{ label: m.compare_section_quick(), options: picker.quick.map(benchmarkOption) }];
  }

  return [
    {
      label: m.compare_section_benchmarks(),
      options: filterBenchmarks(picker.benchmarks, text).slice(0, BENCHMARK_LIMIT).map(benchmarkOption),
    },
    {
      label: m.compare_section_funds(),
      options: exactIdFirst(sortFunds(search.value(text), 'aum', -1), text)
        .slice(0, FUND_LIMIT)
        .map(fundOption),
    },
  ].filter((group) => group.options.length > 0);
});

function choose(option) {
  if (option) {
    picker.add(option.id);
    query.value = '';
  }
}
</script>

<template>
  <ComboboxRoot
    class="compare-search"
    :model-value="null"
    by="id"
    @update:model-value="choose"
    ignore-filter
    open-on-click
    :reset-search-term-on-blur="false"
    :reset-search-term-on-select="false"
    :reset-model-value-on-clear="false"
  >
    <ComboboxAnchor class="combo-anchor">
      <span class="lens" v-html="icon('search', { size: 15 })"></span>
      <ComboboxInput
        id="picker-input"
        class="combo-search"
        type="text"
        :aria-label="m.compare_picker_label()"
        :placeholder="m.compare_picker_placeholder()"
        :model-value="query"
        @update:model-value="query = $event"
        autocomplete="off"
        spellcheck="false"
      />
      <button
        v-if="query"
        type="button"
        class="combo-clear"
        :aria-label="m.search_clear()"
        @mousedown.prevent
        @click="query = ''"
        v-html="icon('x', { size: 15 })"
      ></button>
      <ComboboxTrigger :aria-label="m.compare_picker_label()">
        <span class="flex" v-html="icon('chevron-down', { size: 16 })"></span>
      </ComboboxTrigger>
    </ComboboxAnchor>
    <ComboboxPortal>
      <ComboboxContent
        class="combo-menu compare-menu"
        :aria-label="m.compare_picker_label()"
        position="popper"
        :side-offset="5"
        :collision-padding="8"
      >
        <div v-if="!groups.length" class="combo-empty" role="status">{{ m.compare_no_match() }}</div>
        <ComboboxGroup v-for="group in groups" :key="group.label">
          <ComboboxLabel class="compare-group">{{ group.label }}</ComboboxLabel>
          <ComboboxItem
            v-for="option in group.options"
            :key="option.id"
            class="combo-option"
            :value="option"
            :text-value="option.name"
            :disabled="isFull || picker.ids.includes(option.id)"
          >
            <span
              :class="['icon-tile', `type-${option.look.tone}`]"
              v-html="icon(option.look.icon, { size: 14 })"
            ></span>
            <span class="compare-option">
              <span>{{ option.name }}</span>
              <span class="compare-note muted"
                ><span>{{ option.note }}</span><span class="compare-id">{{ option.id }}</span></span
              >
            </span>
            <span v-if="picker.ids.includes(option.id)" class="muted">{{ m.compare_added() }}</span>
          </ComboboxItem>
        </ComboboxGroup>
      </ComboboxContent>
    </ComboboxPortal>
  </ComboboxRoot>
</template>

<style>
.compare-search {
  min-width: 0;
}
.compare-menu {
  width: var(--reka-combobox-trigger-width);
}
.compare-group {
  padding: 6px 9px 5px;
  color: var(--muted);
  font-size: var(--fs-xs);
  font-weight: var(--fw-label);
}
.compare-option {
  display: grid;
  flex: 1;
  min-width: 0;
  line-height: 1.3;
}
.compare-option span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.compare-option .compare-note {
  display: flex;
  font-size: var(--fs-xs);
}
/* Funds can have the same name, so the ID is never cut off. */
.compare-option .compare-id {
  flex: none;
}
.compare-id::before {
  content: '·';
  margin: 0 var(--s-2);
}
.compare-menu .combo-option[data-disabled] {
  color: var(--muted);
  cursor: default;
}
</style>
