<script setup>
import { computed, onBeforeUnmount, reactive, ref } from 'vue';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';

const props = defineProps({
  // The state of the explorer; the limits are named like the parameters in the URL.
  state: { type: Object, required: true },
  managers: { type: Array, required: true },
  // The text for an empty list of managers.
  emptyText: { type: String, required: true },
  showLabel: { type: String, required: true },
});
const emit = defineEmits(['update']);

// A limit is applied a moment after the last key, so that the table does not follow every digit.
const TYPING_DELAY = 250;

const SECTIONS = [
  {
    title: m.filters_group_returns(),
    rows: [
      {
        label: m.filter_r1y(),
        unit: '%',
        inputs: [
          ['r1y_min', m.field_min()],
          ['r1y_max', m.field_max()],
        ],
      },
      { label: m.filter_cagr3(), unit: '%', inputs: [['r3y_min', m.field_min()]] },
    ],
  },
  {
    title: m.filters_group_risk(),
    rows: [
      {
        label: m.filter_dd1(),
        unit: '%',
        inputs: [
          ['dd_max', m.field_no_worse()],
          ['dd_min', m.field_worse()],
        ],
      },
    ],
  },
  {
    title: m.filters_group_size(),
    rows: [
      { label: m.filter_aum(), unit: m.unit_billion(), inputs: [['aum_min', m.field_min()]] },
      { label: m.filter_er(), unit: m.unit_percent_year(), inputs: [['er_max', m.field_max()]] },
      { label: m.filter_minbuy(), unit: 'Rp', inputs: [['minbuy_max', m.field_max()]] },
    ],
  },
  {
    title: m.filters_group_history(),
    rows: [
      {
        label: m.filter_launched(),
        unit: '',
        inputs: [
          ['since', m.field_since()],
          ['before', m.field_before()],
        ],
      },
      { label: m.filter_history(), unit: m.unit_years(), inputs: [['years', m.field_min()]] },
    ],
  },
];
const LIMITS = SECTIONS.flatMap((section) => section.rows.flatMap((row) => row.inputs.map(([name]) => name)));

const dialog = ref(null);
const managerQuery = ref('');
// The texts of the fields are filled when the panel opens: writing to a field that is being typed in would eat the keys.
const texts = reactive({});
const pinned = ref([]);
// The limits that were typed and not applied yet.
let pending = {};
let timer;

const shownManagers = computed(() => {
  const words = managerQuery.value.toLowerCase().split(/\s+/).filter(Boolean);
  const isPinned = ({ name }) => pinned.value.includes(name);

  // The managers that were chosen when the panel opened come first, so they are in view.
  return [...props.managers.filter(isPinned), ...props.managers.filter((manager) => !isPinned(manager))].filter(
    ({ name }) => words.every((word) => name.toLowerCase().includes(word)),
  );
});

function fill() {
  pinned.value = [...props.state.managers];

  for (const name of LIMITS) {
    texts[name] = props.state[name] ?? '';
  }
}

function open() {
  fill();
  dialog.value.showModal();
}

function discardPending() {
  clearTimeout(timer);
  pending = {};
}

function applyPending() {
  const changes = pending;

  discardPending();

  if (Object.keys(changes).length > 0) {
    emit('update', changes);
  }
}

function setLimit(name, event) {
  const text = event.target.value;

  texts[name] = text;
  pending[name] = text.trim() === '' || !Number.isFinite(Number(text)) ? null : Number(text);
  clearTimeout(timer);
  timer = setTimeout(applyPending, TYPING_DELAY);
}

function toggleManager(name) {
  const { managers } = props.state;

  emit('update', {
    managers: managers.includes(name) ? managers.filter((other) => other !== name) : [...managers, name],
  });
}

function reset() {
  discardPending();

  for (const name of LIMITS) {
    texts[name] = '';
  }

  emit('update', { managers: [], ...Object.fromEntries(LIMITS.map((name) => [name, null])) });
}

onBeforeUnmount(discardPending);
defineExpose({ open });
</script>

<template>
  <dialog
    ref="dialog"
    id="filters-dialog"
    class="filters-dialog"
    aria-labelledby="filters-title"
    @click.self="dialog.close()"
    @close="applyPending"
  >
    <form method="dialog" class="sheet">
      <header class="sheet-head">
        <h2 id="filters-title">{{ m.filters_button() }}</h2>
        <button
          type="submit"
          class="icon-btn"
          :aria-label="m.filters_close()"
          v-html="icon('x', { size: 16 })"
        ></button>
      </header>
      <div class="sheet-body">
        <fieldset class="filter-section">
          <legend>{{ m.filter_manager() }}</legend>
          <!-- Enter would submit the form, which closes the panel. -->
          <input
            v-model="managerQuery"
            id="manager-search"
            type="search"
            :placeholder="m.manager_search()"
            :aria-label="m.manager_search()"
            autocomplete="off"
            @keydown.enter.prevent
          />
          <ul class="manager-list">
            <li v-for="manager in shownManagers" :key="manager.name">
              <label>
                <input
                  type="checkbox"
                  name="manager"
                  :value="manager.name"
                  :checked="state.managers.includes(manager.name)"
                  @change="toggleManager(manager.name)"
                />
                <span>{{ manager.name }}</span>
                <span class="muted">{{ manager.count }}</span>
              </label>
            </li>
          </ul>
          <p v-if="!shownManagers.length" class="muted small">{{ emptyText }}</p>
        </fieldset>
        <fieldset v-for="section in SECTIONS" :key="section.title" class="filter-section">
          <legend>{{ section.title }}</legend>
          <div v-for="row in section.rows" :key="row.label">
            <p class="filter-label">{{ row.label }}<span v-if="row.unit" class="muted"> ({{ row.unit }})</span></p>
            <div class="filter-inputs">
              <label v-for="[name, hint] in row.inputs" :key="name" class="field">
                <span class="field-hint">{{ hint }}</span>
                <input
                  type="number"
                  :name="name"
                  inputmode="decimal"
                  step="any"
                  :value="texts[name]"
                  @input="setLimit(name, $event)"
                />
              </label>
            </div>
          </div>
        </fieldset>
        <p class="muted small">{{ m.filters_note() }}</p>
      </div>
      <footer class="sheet-foot">
        <button type="button" class="btn" id="filters-reset" @click="reset">{{ m.filters_reset() }}</button>
        <button type="submit" class="btn btn-primary" id="filters-show">{{ showLabel }}</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
/* A drawer on the right on wide screens, a sheet from the bottom on phones. */
.filters-dialog {
  width: min(400px, 100vw);
  max-width: none;
  height: 100dvh;
  max-height: none;
  margin: 0 0 0 auto;
  border-radius: 12px 0 0 12px;
}
.filters-dialog[open] {
  display: flex;
  animation: sheet-in var(--t-base) var(--ease);
}
@keyframes sheet-in {
  from {
    transform: translateX(24px);
    opacity: 0;
  }
}
.sheet {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}
.sheet-head,
.sheet-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s-4);
  padding: var(--s-3) var(--s-4);
}
.sheet-head {
  border-bottom: 1px solid var(--rule);
}
.sheet-head h2 {
  font-size: var(--fs-md);
}
.sheet-foot {
  padding-bottom: max(var(--s-3), env(safe-area-inset-bottom));
  border-top: 1px solid var(--rule);
}
.sheet-foot .btn-primary {
  flex: 1;
}
.sheet-body {
  display: grid;
  flex: 1;
  align-content: start;
  gap: var(--s-5);
  min-height: 0;
  padding: var(--s-4);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.filter-section {
  display: grid;
  gap: var(--s-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}
.filter-section legend {
  float: left;
  width: 100%;
  padding: 0;
  font-size: var(--fs-sm);
  font-weight: var(--fw-strong);
}
.filter-section legend + * {
  clear: both;
}
.filter-label {
  margin: 0 0 var(--s-2);
  color: var(--ink-2);
  font-size: var(--fs-sm);
  font-weight: var(--fw-label);
}
.filter-inputs {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s-3);
}
.field {
  display: grid;
  gap: var(--s-1);
}
.field-hint {
  color: var(--muted);
  font-size: var(--fs-xs);
}
.field input,
#manager-search {
  width: 100%;
}
.manager-list {
  max-height: 224px;
  margin: 0;
  padding: var(--s-2) var(--s-3);
  overflow-y: auto;
  border: 1px solid var(--rule-strong);
  border-radius: 7px;
  list-style: none;
  overscroll-behavior: contain;
}
.manager-list label {
  display: flex;
  align-items: center;
  gap: var(--s-3);
  min-height: 32px;
  font-size: var(--fs-sm);
  cursor: pointer;
}
.manager-list label span:nth-of-type(1) {
  flex: 1;
}
@media (max-width: 719px) {
  .filters-dialog {
    width: 100%;
    height: auto;
    max-height: 90dvh;
    margin: auto 0 0;
    border-radius: 12px 12px 0 0;
  }
  @keyframes sheet-in {
    from {
      transform: translateY(24px);
      opacity: 0;
    }
  }
}
</style>
