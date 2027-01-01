import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const identity = { GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com', GIT_CONFIG_GLOBAL: '/dev/null' };

// A box with a clone of a repository in a folder, and a fetcher that writes the rate it gets from the test.
function makeBox(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'home-fetch-'));
  const [origin, box, other, bin] = ['origin', 'box', 'other', 'bin'].map((name) => path.join(root, name));
  const env = { ...identity, PATH: `${bin}:${process.env.PATH}` };
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(bin);
  git(root, 'init', '--quiet', '--bare', '-b', 'main', origin);
  git(root, 'clone', '--quiet', origin, other);

  for (const folder of ['scripts', 'data/kontan', 'data/ojk', 'data/macro']) {
    mkdirSync(path.join(other, folder), { recursive: true });
    writeFileSync(path.join(other, folder, 'a.csv'), 'old\n');
  }

  copyFileSync(new URL('./home-fetch.sh', import.meta.url), path.join(other, 'scripts/home-fetch.sh'));
  git(other, 'checkout', '--quiet', '-B', 'main');
  git(other, 'add', '.');
  git(other, 'commit', '--quiet', '-m', 'Start');
  git(other, 'push', '--quiet', 'origin', 'main');
  git(root, 'clone', '--quiet', origin, box);

  const run = (rate, exitCode = 0, sources = ['--bi']) => {
    writeFileSync(path.join(bin, 'reksadana-fetch'), `#!/bin/sh\necho "$*" >> "${root}/calls"\n[ "$1" = --bi ] || exit ${exitCode}\necho "${rate}" > data/macro/a.csv\nexit ${exitCode}\n`);
    chmodSync(path.join(bin, 'reksadana-fetch'), 0o755);

    return spawnSync('sh', ['scripts/home-fetch.sh', ...sources], { cwd: box, env }).status;
  };
  const published = (file) => git(origin, 'show', `main:${file}`).trim();

  const calls = () => readFileSync(path.join(root, 'calls'), 'utf8').trim().split('\n');

  return { box, other, git, run, published, calls };
}

test('new rates are pushed, and a source that failed ends the run as failed', (t) => {
  const { run, published } = makeBox(t);

  assert.equal(run('1'), 0);
  assert.equal(published('data/macro/a.csv'), '1');
  assert.equal(run('1'), 0);
  assert.equal(run('2', 1), 1);
  assert.equal(published('data/macro/a.csv'), '2');
});

test('files and commits of an interrupted run do not stop the next one, also after a push from GitHub', (t) => {
  const { box, other, git, run, published } = makeBox(t);

  writeFileSync(path.join(box, 'data/kontan/a.csv'), 'committed\n');
  git(box, 'commit', '--quiet', '-am', 'Not pushed');
  writeFileSync(path.join(box, 'data/macro/a.csv'), 'not committed\n');

  for (const file of ['data/kontan/a.csv', 'data/macro/a.csv', 'data/ojk/a.csv']) {
    writeFileSync(path.join(other, file), 'from GitHub\n');
  }

  git(other, 'commit', '--quiet', '-am', 'GitHub');
  git(other, 'push', '--quiet', 'origin', 'main');

  assert.equal(run('3'), 0);
  assert.deepEqual(['kontan', 'macro', 'ojk'].map((name) => published(`data/${name}/a.csv`)), ['committed', '3', 'from GitHub']);
});

test('every source runs in its own process, also after one that failed, and an unknown source runs nothing', (t) => {
  const { run, published, calls } = makeBox(t);

  assert.equal(run('1', 1, []), 1);
  assert.deepEqual(calls(), ['--kontan', '--ojk', '--bi', '--sbdk', '--phei']);
  assert.equal(published('data/macro/a.csv'), '1');
  assert.equal(run('2', 0, ['--bi', '--typo']), 2);
  assert.equal(calls().length, 5);
});
