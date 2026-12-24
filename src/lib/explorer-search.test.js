import assert from 'node:assert/strict';
import test from 'node:test';
import { createFundSearch, highlightParts } from './explorer-search.js';

const fund = (id, name, manager) => ({ id, names: [name], manager, search: `${name} ${id} ${manager}`.toLowerCase() });
const funds = [
  fund('RD13', 'Schroder Dana Prestasi', 'Schroder Investment'),
  fund('RD66', 'Sucorinvest Equity Fund', 'Sucorinvest Asset'),
  fund('RD67', 'Sucorinvest Money Market Fund', 'Sucorinvest Asset'),
];
const search = createFundSearch(funds);
const ids = (query) => search(query).map(({ id }) => id);

test('an empty search keeps every fund in its order', () => {
  assert.deepEqual(ids('  '), ['RD13', 'RD66', 'RD67']);
});

test('every word must match a name, an ID or a manager', () => {
  assert.deepEqual(ids('sucorinvest equity'), ['RD66']);
  assert.deepEqual(ids('rd13'), ['RD13']);
  assert.deepEqual(ids('asset money'), ['RD67']);
});

test('a word with a typing mistake still finds the fund, but only when nothing matches as typed', () => {
  assert.deepEqual(ids('sucorinvets equity'), ['RD66']);
  assert.deepEqual(ids('shroder'), ['RD13']);
  assert.deepEqual(ids('zzzzzz'), []);
});

test('a whole ID finds only that fund, also when its name or ID is part of another', () => {
  const twins = createFundSearch([fund('RD6', 'Dana Kembar', 'A'), fund('RD66', 'Dana Kembar', 'A')]);

  assert.deepEqual(
    twins('rd6').map(({ id }) => id),
    ['RD6'],
  );
  assert.deepEqual(
    twins('kembar').map(({ id }) => id),
    ['RD6', 'RD66'],
  );
});

test('an ID as typed goes together with a word that has a typing mistake', () => {
  assert.deepEqual(ids('RD66 sucorinvets'), ['RD66']);
  assert.deepEqual(ids('RD13 sucorinvets'), []);
});

test('the matching pieces are marked, and characters with a meaning in a pattern are plain text', () => {
  assert.deepEqual(highlightParts('Dana (A)', ['(a)']), [
    { text: 'Dana ', isMatch: false },
    { text: '(A)', isMatch: true },
  ]);
  assert.deepEqual(highlightParts('Dana', []), [{ text: 'Dana', isMatch: false }]);
});
