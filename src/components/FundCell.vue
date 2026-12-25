<script setup>
import { computed } from 'vue';
import { highlightParts } from '../lib/explorer-search.js';
import { changeClass, formatChange, formatMoney } from '../lib/format.js';
import { typeLook } from '../lib/fund-types.js';
import { icon } from '../lib/icons.js';
import * as m from '../paraglide/messages.js';
import Sparkline from './Sparkline.vue';

const props = defineProps({
  fund: { type: Object, required: true },
  href: { type: String, required: true },
  locale: { type: String, required: true },
  // The words of the search, to mark in the text.
  terms: { type: Array, required: true },
});

const look = computed(() => typeLook(props.fund.type));
const manager = computed(() => props.fund.manager ?? m.unknown_manager());
const tags = computed(() =>
  [
    props.fund.sharia && { label: m.tag_sharia(), title: m.tag_sharia_title() },
    props.fund.etf && { label: 'ETF' },
    props.fund.index && { label: m.tag_index() },
    props.fund.dividends && { label: m.tag_dividend(), title: m.tag_dividend_title() },
    !props.fund.active && { label: m.tag_inactive(), title: m.tag_inactive_title(), isStale: true },
    props.fund.ojk_status === 'zero_aum' && {
      label: m.tag_zero_aum(),
      title: m.tag_zero_aum_title(),
      isStale: true,
    },
  ].filter(Boolean),
);
const change = (value) => ({
  text: value === null ? '—' : formatChange(value, props.locale, 1),
  tone: changeClass(value),
});
// The same figures as the columns, for a phone: each row is a card there.
const yearReturn = computed(() => change(props.fund.return_1y));
const cardFigures = computed(() => [
  { label: m.period_ytd(), ...change(props.fund.return_ytd) },
  { label: m.col_cagr_3y(), ...change(props.fund.cagr_3y) },
]);
</script>

<template>
  <div class="item-cell">
    <span :class="['icon-tile', `type-${look.tone}`]" v-html="icon(look.icon, { size: 14 })"></span>
    <div class="item-text">
      <div class="item-line">
        <a :href="href" :title="fund.name"
          ><template v-for="(part, index) in highlightParts(fund.name, terms)" :key="index"
            ><mark v-if="part.isMatch">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template
          ></a
        >
        <span v-if="tags.length" class="item-tags">
          <span
            v-for="tag in tags"
            :key="tag.label"
            :class="['tag', { 'tag-stale': tag.isStale }]"
            :title="tag.title"
            >{{ tag.label }}</span
          >
        </span>
      </div>
      <div class="item-sub fund-sub">
        <span class="fund-manager"
          ><template v-for="(part, index) in highlightParts(manager, terms)" :key="index"
            ><mark v-if="part.isMatch">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template
          ></span
        >
        <span class="mono fund-id"
          ><template v-for="(part, index) in highlightParts(fund.id, terms)" :key="index"
            ><mark v-if="part.isMatch">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template
          ></span
        >
      </div>
    </div>
  </div>
  <div class="card-main">
    <b :class="yearReturn.tone">{{ yearReturn.text }}</b>
    <Sparkline v-if="fund.spark" :series="fund.spark" :label="m.col_spark()" :width="64" :height="18" />
    <span v-if="fund.bibit || fund.makmur" class="card-tags">
      <span v-if="fund.bibit" class="tag">Bibit</span>
      <span v-if="fund.makmur" class="tag">Makmur</span>
    </span>
  </div>
  <div class="card-line">
    <span v-for="figure in cardFigures" :key="figure.label"
      >{{ figure.label }} <b :class="figure.tone">{{ figure.text }}</b></span
    >
    <span v-html="formatMoney(fund.aum, locale, fund.aum_currency)"></span>
  </div>
</template>

<style scoped>
.fund-sub {
  display: flex;
}
.fund-manager {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fund-id {
  flex: none;
}
.fund-id::before {
  content: '·';
  margin: 0 var(--s-2);
  font-family: var(--sans);
}
.compact .item-text {
  display: flex;
  align-items: center;
  gap: var(--s-3);
}
/* The manager gives way before the name does. */
.compact .item-line {
  flex: 0 1 auto;
}
.compact .fund-sub {
  flex: 0 1000 auto;
  min-width: 80px;
}
@media (max-width: 719px) {
  .compact .item-text {
    align-items: stretch;
    gap: 0;
  }
  /* The ID goes first, so a long manager name is what gets cut. */
  .fund-id {
    order: -1;
  }
  .fund-id::before {
    content: none;
  }
  .fund-id::after {
    content: '·';
    margin: 0 var(--s-2);
    font-family: var(--sans);
  }
}
</style>
