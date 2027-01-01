import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';

const decide = (requestedSource, moment) => {
  const output = execFileSync(path.join(import.meta.dirname, 'decide-sources.sh'), [requestedSource, moment], { encoding: 'utf8' });

  return Object.entries(Object.fromEntries(output.trim().split('\n').map((line) => line.split('='))))
    .filter(([, isOn]) => isOn === 'true')
    .map(([name]) => name);
};

// 2026-10-17 is a Saturday and 2026-10-03 is the first Saturday of October.
test('the cron run on Saturday evening scrapes Makmur and the weekly Kontan', () => {
  assert.deepEqual(decide('', '2026-10-17T22:17:00Z'), ['bibit', 'kontan', 'makmur', 'bareksa_nav_all', 'bareksa_profiles', 'benchmarks', 'assets', 'macro']);
});

test('a run GitHub starts hours late still belongs to the evening it was scheduled for', () => {
  assert.deepEqual(decide('', '2026-10-18T02:45:00Z'), decide('', '2026-10-17T22:17:00Z'));
  assert.deepEqual(decide('', '2026-10-18T09:59:00Z'), decide('', '2026-10-17T22:17:00Z'));
});

test('the first Saturday of the month runs the full Kontan rescan instead', () => {
  assert.deepEqual(decide('', '2026-10-03T22:17:00Z'), ['bibit', 'kontan_full', 'makmur', 'bareksa_nav_all', 'bareksa_profiles', 'benchmarks', 'assets', 'macro']);
});

test('a weekday scrapes Bibit, the Bareksa NAV of recent funds, the Bareksa profiles, the benchmarks, the assets, and the macro data, plus OJK from the 8th to the 15th', () => {
  assert.deepEqual(decide('', '2026-10-14T22:17:00Z'), ['bibit', 'bareksa_nav', 'bareksa_profiles', 'benchmarks', 'assets', 'macro', 'ojk']);
});

test('the first of the month also scrapes Bareksa, even when the run starts after midnight UTC', () => {
  assert.deepEqual(decide('', '2026-12-01T22:17:00Z'), ['bibit', 'bareksa', 'bareksa_nav', 'bareksa_profiles', 'benchmarks', 'assets', 'macro']);
  assert.deepEqual(decide('', '2026-12-02T02:10:00Z'), ['bibit', 'bareksa', 'bareksa_nav', 'bareksa_profiles', 'benchmarks', 'assets', 'macro']);
});

test('a requested source runs alone', () => {
  assert.deepEqual(decide('kontan', '2026-10-14T22:17:00Z'), ['kontan']);
});

test('the NAV of all Bareksa funds runs on Saturday only, and either NAV run can be requested alone', () => {
  assert.equal(decide('', '2026-10-17T22:17:00Z').includes('bareksa_nav'), false);
  assert.equal(decide('', '2026-10-14T22:17:00Z').includes('bareksa_nav_all'), false);
  assert.deepEqual(decide('bareksa-nav', '2026-10-14T22:17:00Z'), ['bareksa_nav']);
  assert.deepEqual(decide('bareksa-nav-all', '2026-10-14T22:17:00Z'), ['bareksa_nav_all']);
});

// 2026-10-18 is the Sunday after 2026-10-17.
test('the prospectuses and the DJPPR quotes are read on Sunday evening only, and can be requested alone', () => {
  assert.deepEqual(decide('', '2026-10-18T22:17:00Z'), ['bibit', 'bareksa_nav', 'bareksa_profiles', 'prospectus', 'djppr', 'benchmarks', 'assets', 'macro']);
  assert.equal(decide('', '2026-10-17T22:17:00Z').includes('prospectus'), false);
  assert.equal(decide('', '2026-10-14T22:17:00Z').includes('prospectus'), false);
  assert.deepEqual(decide('prospectus', '2026-10-14T22:17:00Z'), ['prospectus']);
  assert.equal(decide('', '2026-10-17T22:17:00Z').includes('djppr'), false);
  assert.equal(decide('', '2026-10-14T22:17:00Z').includes('djppr'), false);
  assert.deepEqual(decide('djppr', '2026-10-14T22:17:00Z'), ['djppr']);
  assert.equal(decide('all', '2026-10-14T22:17:00Z').includes('prospectus'), true);
  assert.equal(decide('all', '2026-10-14T22:17:00Z').includes('djppr'), true);
});

test('assets can be requested alone and are part of all', () => {
  assert.deepEqual(decide('assets', '2026-10-14T22:17:00Z'), ['assets']);
  assert.equal(decide('all', '2026-10-14T22:17:00Z').includes('assets'), true);
});
