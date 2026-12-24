import { shallowReactive } from 'vue';

// What the script of the compare page and its search box (ComparePicker.vue) share. The script fills it.
export const picker = shallowReactive({
  funds: [],
  benchmarks: [],
  // The indices, metals, coins and rates to offer before anything is typed.
  quick: [],
  ids: [],
  add: () => {},
});
