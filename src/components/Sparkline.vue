<script setup>
import { computed } from 'vue';
import { sparklineGeometry } from '../lib/sparkline-geometry.js';

const props = defineProps({
  series: {
    type: Array,
    default: () => [],
  },
  label: {
    type: String,
    required: true,
  },
  title: {
    type: String,
    default: undefined,
  },
});

const colors = {
  gain: 'var(--up)',
  loss: 'var(--down)',
  flat: 'var(--muted)',
};

const geometry = computed(() => sparklineGeometry(props.series));
</script>

<template>
  <span class="sparkline" role="img" :aria-label="label" :title="title">
    <svg
      v-if="geometry"
      class="sparkline-chart"
      width="96"
      height="24"
      viewBox="0 0 96 24"
      aria-hidden="true"
      :style="{ color: colors[geometry.tone] }"
    >
      <path
        :d="geometry.path"
        fill="none"
        stroke="currentColor"
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle :cx="geometry.end.x" :cy="geometry.end.y" r="2" fill="currentColor" />
    </svg>
    <span v-else class="sparkline-missing" aria-hidden="true">—</span>
  </span>
</template>

<style scoped>
.sparkline {
  display: inline-flex;
  width: 96px;
  height: 24px;
  align-items: center;
  justify-content: center;
  vertical-align: middle;
}

.sparkline-chart {
  display: block;
  overflow: visible;
}

.sparkline-missing {
  color: var(--muted);
  font-size: var(--fs-sm);
  line-height: 1;
}
</style>
