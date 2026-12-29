<script setup>
import { ref, watch } from 'vue';
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxPortal,
  ComboboxRoot,
  ComboboxVirtualizer,
} from 'reka-ui';
import { typeName } from '../lib/fund-types.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';

const props = defineProps({
  // The funds that match, in the order of the table.
  funds: { type: Array, required: true },
  locale: { type: String, required: true },
  // The text for an empty menu.
  emptyText: { type: String, required: true },
});
// The text in the field: the search, or the ID of the picked fund.
const query = defineModel({ type: String, required: true });
const emit = defineEmits(['pick', 'submit']);
const isOpen = ref(false);
// The menu marks its first fund by itself. Enter picks a fund only after the reader moved to it; else it keeps the text.
const hasMoved = ref(false);

function type(text) {
  hasMoved.value = false;
  query.value = text;
}

watch(isOpen, (open) => {
  if (!open) {
    hasMoved.value = false;
  }
});

// Runs before the menu sees the key. The clear button keeps its own meaning of Enter.
function onKey(event) {
  if (event.target.id !== 'q') {
    return;
  }

  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    hasMoved.value = props.funds.length > 0;
  } else if (event.key === 'Enter' && !hasMoved.value) {
    event.preventDefault();
    event.stopPropagation();
    isOpen.value = false;
    emit('submit');
  }
}

// The list draws only the rows in view, so it must know their height: --option-h in global.css.
const rowHeight = () => (matchMedia('(pointer: coarse)').matches ? 40 : 30);
</script>

<template>
  <ComboboxRoot
    class="fund-search"
    v-model:open="isOpen"
    :model-value="null"
    by="id"
    @update:model-value="$emit('pick', $event.id)"
    ignore-filter
    open-on-click
    :reset-search-term-on-blur="false"
    :reset-search-term-on-select="false"
    :reset-model-value-on-clear="false"
  >
    <ComboboxAnchor class="combo-anchor" @keydown.capture="onKey">
      <span class="lens" v-html="icon('search', { size: 16 })"></span>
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
        @click="type('')"
        v-html="icon('x', { size: 15 })"
      ></button>
      <kbd aria-hidden="true">/</kbd>
    </ComboboxAnchor>
    <ComboboxPortal>
      <ComboboxContent
        class="combo-menu fund-menu"
        :aria-label="m.search_label()"
        position="popper"
        :side-offset="5"
        :collision-padding="8"
      >
        <div v-if="!funds.length" class="combo-empty" role="status">{{ emptyText }}</div>
        <ComboboxVirtualizer
          v-else
          v-slot="{ option }"
          :options="funds"
          :estimate-size="rowHeight"
          :text-content="(fund) => fund.name"
        >
          <ComboboxItem class="combo-option fund-option" :value="option" :text-value="option.name">
            <span class="fund-option-name">{{ option.name }}</span>
            <span class="fund-option-type muted">{{ option.type && typeName(option.type, locale) }}</span>
            <span class="fund-option-id muted mono">{{ option.id }}</span>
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
  height: var(--option-h);
}
.fund-option-name,
.fund-option-type {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fund-option-type {
  flex: 0 1000 auto;
  margin-left: auto;
  font-size: var(--fs-xs);
}
/* Funds can have the same name, so the ID is never cut off. */
.fund-option-id {
  flex: none;
}
</style>
