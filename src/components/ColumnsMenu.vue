<script setup>
import { computed } from 'vue';
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui';
import { COLUMN_GROUPS, COLUMN_KEYS, COLUMN_PRESETS, COLUMNS } from '../lib/explorer-columns.js';
import { DENSITIES } from '../lib/explorer-preferences.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';

const columns = defineModel('columns', { type: Array, required: true });
const density = defineModel('density', { type: String, required: true });

const densityLabels = { comfortable: m.density_comfortable(), compact: m.density_compact() };
const groups = COLUMN_GROUPS.map((group) => ({
  key: group.key,
  label: group.label(),
  columns: group.columns.map((key) => COLUMNS.find((column) => column.key === key)),
}));
const presets = computed(() =>
  COLUMN_PRESETS.map((preset) => ({
    ...preset,
    isShowing:
      preset.columns.length === columns.value.length && preset.columns.every((key) => columns.value.includes(key)),
  })),
);

function toggle(key) {
  const isShowing = columns.value.includes(key);

  columns.value = COLUMN_KEYS.filter((other) => (other === key ? !isShowing : columns.value.includes(other)));
}
</script>

<template>
  <PopoverRoot>
    <PopoverTrigger id="columns-btn" class="btn btn-columns"
      ><span v-html="icon('columns-3', { size: 14 })"></span>{{ m.columns_button() }}</PopoverTrigger
    >
    <PopoverPortal>
      <PopoverContent
        class="columns-pop"
        align="end"
        :side-offset="6"
        :collision-padding="10"
        :aria-label="m.columns_button()"
      >
        <div class="columns-head">
          <section class="column-group">
            <h3>{{ m.columns_presets() }}</h3>
            <div class="flex flex-wrap items-center gap-1">
              <button
                v-for="preset in presets"
                :key="preset.key"
                type="button"
                class="chip"
                :aria-pressed="preset.isShowing"
                @click="columns = [...preset.columns]"
              >
                {{ preset.label() }}
              </button>
            </div>
          </section>
          <section class="column-group">
            <h3>{{ m.columns_density() }}</h3>
            <div class="seg" role="group" :aria-label="m.columns_density()">
              <button
                v-for="option in DENSITIES"
                :key="option"
                type="button"
                :aria-pressed="density === option"
                @click="density = option"
              >
                {{ densityLabels[option] }}
              </button>
            </div>
          </section>
        </div>
        <div class="columns-grid columns-grid-funds">
          <section v-for="group in groups" :key="group.key" class="column-group">
            <h3>{{ group.label }}</h3>
            <label v-for="column in group.columns" :key="column.key" class="flex items-center gap-2">
              <input type="checkbox" :checked="columns.includes(column.key)" @change="toggle(column.key)" />
              {{ column.label() }}
            </label>
          </section>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style>
.columns-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px;
  padding-inline: 4px;
}
@media (min-width: 561px) {
  .columns-grid-funds {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
</style>
