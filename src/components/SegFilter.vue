<script setup>
import { nextTick, onMounted, ref, watch } from 'vue';
import { showSelected } from '../lib/use-grid.js';

defineProps({
  // Each option has a value and a label.
  options: { type: Array, required: true },
  label: { type: String, required: true },
});
const value = defineModel({ type: String, required: true });
const list = ref(null);

// On a phone the buttons can scroll; a choice that comes from a shared link must not sit out of sight.
onMounted(() => showSelected(list.value));
watch(value, async () => {
  await nextTick();
  showSelected(list.value);
});
</script>

<template>
  <div ref="list" class="seg" role="group" :aria-label="label">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      :aria-pressed="value === option.value"
      @click="value = option.value"
    >
      {{ option.label }}
    </button>
  </div>
</template>
