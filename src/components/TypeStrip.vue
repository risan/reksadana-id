<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { TYPE_GROUPS, typeNames } from '../lib/explorer.js';
import { changeClass, formatChange, formatCount } from '../lib/format.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';

const props = defineProps({
  // One entry per type group: its key, how many funds match, and their median 1-year return.
  summary: { type: Array, required: true },
  locale: { type: String, required: true },
  // The figures of the view are not known yet.
  isUnknown: { type: Boolean, default: false },
});
const type = defineModel({ type: String, required: true });

const list = ref(null);
const atStart = ref(true);
const atEnd = ref(true);
const segments = computed(() =>
  props.summary.map((entry) => {
    const group = TYPE_GROUPS.find((candidate) => candidate.key === entry.key);
    const { name, note } = typeNames(group, props.locale);

    return {
      ...entry,
      group,
      name,
      title: [note && `${name} (${note})`, group.description()].filter(Boolean).join(': '),
      medianTitle: m.type_median_title({ count: formatCount(entry.returnCount, props.locale) }),
    };
  }),
);
const note = computed(() => TYPE_GROUPS.find((group) => group.key === type.value).description());

// The edge fades show only on the side that has more segments.
function syncFades() {
  const maxScroll = list.value.scrollWidth - list.value.clientWidth;

  atStart.value = list.value.scrollLeft <= 1;
  atEnd.value = list.value.scrollLeft >= maxScroll - 1;
}

// On a phone the strip scrolls; a type that comes from a shared link must not sit out of sight.
function showSelected() {
  const selected = list.value.querySelector('[aria-pressed="true"]');
  const left = selected.offsetLeft - list.value.scrollLeft;
  const right = left + selected.offsetWidth - list.value.clientWidth;

  if (left < 0) {
    list.value.scrollLeft += left;
  } else if (right > 0) {
    list.value.scrollLeft += right;
  }
}

let observer;

onMounted(() => {
  observer = new ResizeObserver(syncFades);
  observer.observe(list.value);
});
onBeforeUnmount(() => observer?.disconnect());
watch(type, async () => {
  await nextTick();
  showSelected();
});
</script>

<template>
  <div class="type-strip" :data-at-start="atStart" :data-at-end="atEnd">
    <div ref="list" class="type-strip-list" role="group" :aria-label="m.type_strip_label()" @scroll.passive="syncFades">
      <button
        v-for="segment in segments"
        :key="segment.key"
        type="button"
        :class="['type-seg', segment.group.tone && `type-${segment.group.tone}`]"
        :aria-pressed="type === segment.key"
        :title="segment.title"
        @click="type = segment.key"
      >
        <span class="type-seg-top">
          <span class="flex" v-html="icon(segment.group.icon, { size: 14 })"></span>
          <span class="type-name">{{ segment.name }}</span>
          <span class="type-count">{{ isUnknown ? '…' : formatCount(segment.count, locale) }}</span>
        </span>
        <span v-if="isUnknown" class="type-median">…<small>{{ m.type_median() }}</small></span>
        <span v-else :class="['type-median', changeClass(segment.median)]" :title="segment.medianTitle"
          >{{ segment.median === null ? '—' : formatChange(segment.median, locale, 1)
          }}<small>{{ m.type_median() }}</small></span
        >
      </button>
    </div>
  </div>
  <p class="type-note">{{ note }}</p>
</template>

<style scoped>
.type-strip {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--rule);
  border-radius: 7px;
  background: var(--surface);
}
.type-strip::before,
.type-strip::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  z-index: 1;
  width: 24px;
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--t-fast) var(--ease);
}
.type-strip::before {
  left: 0;
  background: linear-gradient(90deg, var(--surface), transparent);
}
.type-strip::after {
  right: 0;
  background: linear-gradient(270deg, var(--surface), transparent);
}
.type-strip[data-at-start='false']::before,
.type-strip[data-at-end='false']::after {
  opacity: 1;
}
.type-strip-list {
  position: relative;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(148px, 1fr);
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}
.type-seg {
  display: grid;
  align-content: center;
  gap: var(--s-1);
  min-width: 0;
  height: 52px;
  padding: 0 10px;
  border: 0;
  border-left: 1px solid var(--rule);
  background: none;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  scroll-snap-align: start;
  transition: background var(--t-fast) var(--ease);
}
.type-seg:first-child {
  border-left: 0;
}
.type-seg:hover {
  background: var(--panel);
}
.type-seg[aria-pressed='true'] {
  background: var(--accent-wash);
  box-shadow: inset 0 2px 0 var(--accent);
}
.type-seg-top {
  display: flex;
  align-items: center;
  gap: var(--s-3);
  min-width: 0;
}
.type-seg-top :deep(.icon) {
  color: var(--type-fg, var(--ink-2));
}
.type-name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-strong);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.type-seg[aria-pressed='true'] .type-name {
  color: var(--accent);
}
.type-count {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--fs-xs);
}
.type-median {
  font-size: var(--fs-xs);
  font-weight: var(--fw-strong);
  line-height: 1.25;
  white-space: nowrap;
}
.type-median small {
  margin-left: var(--s-3);
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: var(--fw-body);
}
.type-note {
  margin: var(--s-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
/* Eight segments only fit one row on a wide desktop; tablets get two rows of four instead of cut-off names. */
@media (min-width: 720px) and (max-width: 1359px) {
  .type-strip-list {
    grid-auto-flow: row;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    overflow-x: visible;
  }
  .type-seg:nth-child(4n + 1) {
    border-left: 0;
  }
  .type-seg:nth-child(n + 5) {
    border-top: 1px solid var(--rule);
  }
}
@media (max-width: 719px) {
  .type-strip-list {
    grid-auto-columns: 160px;
  }
  .type-note {
    display: none;
  }
}
</style>
