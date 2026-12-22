import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('check-dist.js', import.meta.url));

test('a source map left in dist fails the build', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'check-dist-'));
  const checkDist = () => spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'dist/en'), { recursive: true });
  mkdirSync(path.join(root, 'dist/_astro'));

  for (const name of ['_redirects', '404.html', 'en/404.html', '_astro/app.js']) {
    writeFileSync(path.join(root, 'dist', name), '');
  }

  assert.equal(checkDist().status, 0);

  writeFileSync(path.join(root, 'dist/_astro/style.css.map'), '{}');
  const { status, stderr } = checkDist();

  assert.equal(status, 1);
  assert.match(stderr, /dist\/_astro\/style\.css\.map/);
});
