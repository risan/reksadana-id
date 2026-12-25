<script setup>
defineProps({
  // Each option has a value and a label.
  options: { type: Array, required: true },
  label: { type: String, required: true },
});
const value = defineModel({ type: String, required: true });
</script>

<template>
  <div class="seg" role="group" :aria-label="label">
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
