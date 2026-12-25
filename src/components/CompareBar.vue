<script setup>
import { icon } from '../lib/icons.js';

// Other attributes go on the link, such as the name that the analytics count its clicks under.
defineOptions({ inheritAttrs: false });
defineProps({
  count: { type: Number, required: true },
  href: { type: String, required: true },
  label: { type: String, required: true },
  clearLabel: { type: String, required: true },
  status: { type: String, required: true },
});
defineEmits(['clear']);
</script>

<template>
  <Transition name="compare-bar">
    <div v-if="count" class="compare-actions flex items-center gap-2" role="group" :aria-label="label">
      <span class="visually-hidden" aria-live="polite">{{ status }}</span>
      <a class="btn btn-primary" :href="href" v-bind="$attrs">
        <span v-html="icon('arrow-left-right', { size: 15 })"></span>
        {{ label }} ({{ count }})
      </a>
      <button class="btn" type="button" @click="$emit('clear')">
        <span v-html="icon('x', { size: 15 })"></span>
        {{ clearLabel }}
      </button>
    </div>
  </Transition>
</template>
