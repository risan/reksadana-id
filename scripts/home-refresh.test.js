import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

// Runs the script with a `git` and a `node` that only write down how they were called.
function refresh(t, failing) {
  const root = mkdtempSync(path.join(tmpdir(), 'home-refresh-'));
  const log = path.join(root, 'log');

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'scripts'));
  mkdirSync(path.join(root, 'bin'));
  copyFileSync(new URL('./home-refresh.sh', import.meta.url), path.join(root, 'scripts/home-refresh.sh'));
  writeFileSync(path.join(root, 'bin/node'), `#!/bin/sh\necho "$1" >> "${log}"\n[ "$1" != "${failing}" ]\n`);
  writeFileSync(path.join(root, 'bin/git'), `#!/bin/sh\necho "git $1" >> "${log}"\n[ "$1" != status ] || echo " M data/x.csv"\n`);
  chmodSync(path.join(root, 'bin/node'), 0o755);
  chmodSync(path.join(root, 'bin/git'), 0o755);

  const { status } = spawnSync('bash', [path.join(root, 'scripts/home-refresh.sh')], { env: { PATH: `${root}/bin:${process.env.PATH}` } });

  return { status, calls: readFileSync(log, 'utf8').trim().split('\n') };
}

test('a source that fails does not hold back the data of the others, but the run ends as failed', (t) => {
  for (const [failing, expectedStatus] of [['', 0], ['scrapers/kontan.js', 1], ['scrapers/prospectus-managers.js', 1]]) {
    const { status, calls } = refresh(t, failing);

    assert.equal(status, expectedStatus, failing);
    assert.deepEqual(calls, [
      'git pull', 'scrapers/kontan.js', 'scrapers/ojk.js', 'scrapers/macro.js', 'scripts/link-funds.js', 'scripts/check-funds.js', 'scrapers/prospectus-managers.js',
      'git status', 'git add', 'git commit', 'git pull', 'git push',
    ]);
  }
});

test('nothing is committed when the fund list cannot be built', (t) => {
  const { status, calls } = refresh(t, 'scripts/link-funds.js');

  assert.equal(status, 1);
  assert.ok(!calls.includes('git commit'));
});
