import * as m from '../paraglide/messages.js';

const KINDS = {
  stock: { name: () => m.compare_kind_stock(), tone: 'equity', icon: 'chart-candlestick' },
  'fund-category': { name: () => m.compare_kind_fund_category(), tone: 'mixed', icon: 'scale' },
  commodity: { name: () => m.compare_kind_commodity(), tone: 'money', icon: 'hand-coins' },
  crypto: { name: () => m.compare_kind_crypto(), tone: 'global', icon: 'blocks' },
  deposit: { name: () => m.compare_kind_deposit(), tone: 'money', icon: 'banknote' },
  fx: { name: () => m.compare_kind_fx(), tone: 'bond', icon: 'arrow-left-right' },
};

export const benchmarkKindName = (kind) => KINDS[kind]?.name() ?? kind;

export function benchmarkLook(kind) {
  const { tone, icon } = KINDS[kind] ?? { tone: 'other', icon: 'blocks' };

  return { tone, icon };
}
