<script setup>
import { ref } from 'vue';
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxTrigger,
  ComboboxVirtualizer,
} from 'reka-ui';
import { typeName } from '../lib/fund-types.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';

defineProps({
  // The funds that match, in the order of the table.
  funds: { type: Array, required: true },
  locale: { type: String, required: true },
  // The text for an empty menu.
  emptyText: { type: String, required: true },
});
const query = defineModel({ type: String, required: true });
const isOpen = ref(false);
// The menu marks its first fund by itself. Enter picks a fund only after the reader moved to it; else it keeps the text.
const hasMoved = ref(false);

function type(text) {
  hasMoved.value = false;
  query.value = text;
}

function onKey(event) {
  if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
    hasMoved.value = true;
  } else if (event.key === 'Enter' && !hasMoved.value) {
    event.preventDefault();
    event.stopPropagation();
    isOpen.value = false;
  }
}
</script>

<template>
  <ComboboxRoot
    class="fund-search"
    v-model:open="isOpen"
    :model-value="null"
    by="id"
    @update:model-value="type($event.id)"
    ignore-filter
    open-on-click
    :reset-search-term-on-blur="false"
    :reset-search-term-on-select="false"
    :reset-model-value-on-clear="false"
  >
    <ComboboxAnchor class="combo-anchor" @keydown.capture="onKey">
      <span class="lens" v-html="icon('search', { size: 15 })"></span>
      <ComboboxInput
        id="q"
        class="combo-search"
        type="text"
        :aria-label="m.search_label()"
        :placeholder="m.search_placeholder()"
        :model-value="query"
        @update:model-value="type($event)"
        autocomplete="off"
        spellcheck="false"
      />
      <button
        v-if="query"
        type="button"
        id="clear-search"
        class="combo-clear"
        :aria-label="m.search_clear()"
        @mousedown.prevent
        @click="query = ''"
        v-html="icon('x', { size: 15 })"
      ></button>
      <ComboboxTrigger :aria-label="m.search_label()">
        <span class="flex" v-html="icon('chevron-down', { size: 16 })"></span>
      </ComboboxTrigger>
    </ComboboxAnchor>
    <ComboboxPortal>
      <ComboboxContent class="combo-menu fund-menu" position="popper" :side-offset="5" :collision-padding="8">
        <div v-if="!funds.length" class="combo-empty" role="status">{{ emptyText }}</div>
        <ComboboxVirtualizer
          v-else
          v-slot="{ option }"
          :options="funds"
          :estimate-size="42"
          :text-content="(fund) => fund.name"
        >
          <ComboboxItem class="combo-option fund-option" :value="option" :text-value="option.name">
            <span class="fund-option-name">{{ option.name }}</span>
            <span class="fund-option-type muted"
              ><template v-if="option.type">{{ typeName(option.type, locale) }} · </template
              ><span class="mono">{{ option.id }}</span></span
            >
          </ComboboxItem>
        </ComboboxVirtualizer>
      </ComboboxContent>
    </ComboboxPortal>
  </ComboboxRoot>
</template>

<style>
.fund-search {
  min-width: 0;
}
.fund-menu {
  width: var(--reka-combobox-trigger-width);
}
.fund-menu [data-reka-virtualizer] {
  flex: none;
}
.fund-option {
  width: 100%;
  height: 42px;
}
.fund-option-name,
.fund-option-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fund-option-type {
  flex: none;
  max-width: 40%;
  margin-left: auto;
  font-size: var(--fs-xs);
}
</style>
