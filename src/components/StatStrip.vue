<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { icon } from '../lib/icons.js';

// One framed row of choices, each with a count and a figure.
defineProps({
  // Each item: key, name, title, icon or image, tone, count or detail, figure, figureClass, figureNote and figureTitle.
  items: { type: Array, required: true },
  label: { type: String, required: true },
  note: { type: String, default: undefined },
});
const value = defineModel({ type: String, required: true });

const list = ref(null);
const atStart = ref(true);
const atEnd = ref(true);

// The edge fades show only on the side that has more segments.
function syncFades() {
  const maxScroll = list.value.scrollWidth - list.value.clientWidth;

  atStart.value = list.value.scrollLeft <= 1;
  atEnd.value = list.value.scrollLeft >= maxScroll - 1;
}

// On a phone the strip scrolls; a choice that comes from a shared link must not sit out of sight.
function showSelected() {
  const selected = list.value.querySelector('[aria-pressed="true"]');

  if (!selected) {
    return;
  }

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
  showSelected();
});
onBeforeUnmount(() => observer?.disconnect());
watch(value, async () => {
  await nextTick();
  showSelected();
});
</script>

<template>
  <div>
    <div class="stat-strip" :data-at-start="atStart" :data-at-end="atEnd">
      <div
        ref="list"
        :class="['strip-list', { 'has-many': items.length > 8 }]"
        role="group"
        :aria-label="label"
        @scroll.passive="syncFades"
      >
        <button
          v-for="item in items"
          :key="item.key"
          type="button"
          :class="['strip-item', item.tone && `type-${item.tone}`]"
          :aria-pressed="value === item.key"
          :title="item.title"
          @click="value = item.key"
        >
          <span class="strip-top">
            <img v-if="item.image" :src="item.image" alt="" width="16" height="16" />
            <span v-else class="flex" v-html="icon(item.icon, { size: 14 })"></span>
            <span class="strip-name">{{ item.name }}</span>
            <span v-if="item.detail" class="strip-detail">{{ item.detail }}</span
            ><span v-else class="strip-count">{{ item.count }}</span>
          </span>
          <span :class="['strip-figure', item.figureClass]" :title="item.figureTitle"
            >{{ item.figure }}<small>{{ item.figureNote }}</small></span
          >
        </button>
      </div>
    </div>
    <p v-if="note" class="strip-note">{{ note }}</p>
  </div>
</template>

<style scoped>
.stat-strip {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--rule);
  border-radius: var(--r-2);
  background: var(--surface);
}
.stat-strip::before,
.stat-strip::after {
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
.stat-strip::before {
  left: 0;
  background: linear-gradient(90deg, var(--surface), transparent);
}
.stat-strip::after {
  right: 0;
  background: linear-gradient(270deg, var(--surface), transparent);
}
.stat-strip[data-at-start='false']::before,
.stat-strip[data-at-end='false']::after {
  opacity: 1;
}
.strip-list {
  position: relative;
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(148px, 1fr);
  overflow-x: auto;
  scroll-snap-type: x proximity;
  scrollbar-width: none;
}
.strip-item {
  display: grid;
  align-content: center;
  gap: var(--s-1);
  min-width: 0;
  height: 52px;
  padding: 0 10px;
  border: 0;
  /* The lines to the right and below; the frame cuts off the ones at its edge. */
  box-shadow: 1px 1px 0 var(--rule);
  background: none;
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
  scroll-snap-align: start;
  transition: background var(--t-fast) var(--ease);
}
.strip-item:hover {
  background: var(--panel);
}
.strip-item[aria-pressed='true'] {
  background: var(--accent-wash);
  box-shadow:
    inset 0 2px 0 var(--accent),
    1px 1px 0 var(--rule);
}
.strip-top {
  display: flex;
  align-items: center;
  gap: var(--s-3);
  min-width: 0;
}
.strip-top img {
  flex: none;
  object-fit: contain;
}
.strip-top :deep(.icon) {
  color: var(--type-fg, var(--ink-2));
}
.strip-name {
  min-width: 0;
  overflow: hidden;
  font-size: var(--fs-sm);
  font-weight: var(--fw-strong);
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.strip-item[aria-pressed='true'] .strip-name {
  color: var(--accent);
}
.strip-count,
.strip-detail {
  margin-left: auto;
  color: var(--muted);
  font-size: var(--fs-xs);
}
/* A long detail is cut off before the name is. */
.strip-detail {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.strip-name:has(+ .strip-detail) {
  flex: none;
}
.strip-figure {
  font-size: var(--fs-xs);
  font-weight: var(--fw-strong);
  line-height: 1.25;
  white-space: nowrap;
}
.strip-figure small {
  margin-left: var(--s-3);
  color: var(--muted);
  font-size: var(--fs-2xs);
  font-weight: var(--fw-body);
}
.strip-note {
  margin: var(--s-2) 0 0;
  color: var(--muted);
  font-size: var(--fs-xs);
}
/* Four in a row on tablets, so that no name is cut off; wide desktops have room for eight, or for two rows of six. */
@media (min-width: 720px) {
  .strip-list {
    grid-auto-flow: row;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1px;
    overflow-x: visible;
  }
}
@media (min-width: 1100px) {
  .strip-list.has-many {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}
@media (min-width: 1360px) {
  .strip-list:not(.has-many) {
    grid-template-columns: repeat(8, minmax(0, 1fr));
  }
}
@media (max-width: 719px) {
  .strip-list {
    grid-auto-columns: 160px;
  }
  .strip-note {
    display: none;
  }
}
</style>
