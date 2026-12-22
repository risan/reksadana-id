import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('check-dist.js', import.meta.url));

const VIEW = '<script defer src="https://stats.example/script.js" data-site="example.com"></script>';
const MISSING = VIEW.replace('></script>', ' data-auto="false" data-missing></script>');

function validDist(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'check-dist-'));

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'dist/en'), { recursive: true });
  mkdirSync(path.join(root, 'dist/_astro'));

  const files = {
    _redirects: '',
    '_astro/app.js': '',
    'index.html': VIEW,
    'en/index.html': VIEW,
    '404.html': MISSING,
    'en/404.html': MISSING,
  };

  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(root, 'dist', name), content);
  }

  return { root, checkDist: () => spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' }) };
}

test('a source map left in dist fails the build', (t) => {
  const { root, checkDist } = validDist(t);

  assert.equal(checkDist().status, 0);

  writeFileSync(path.join(root, 'dist/_astro/style.css.map'), '{}');
  const { status, stderr } = checkDist();

  assert.equal(status, 1);
  assert.match(stderr, /dist\/_astro\/style\.css\.map/);
});

test('only the 404 pages may report a missing page', (t) => {
  for (const [name, content] of [['en/404.html', VIEW], ['404.html', MISSING.replace(' data-auto="false"', '')], ['index.html', MISSING]]) {
    const { root, checkDist } = validDist(t);

    writeFileSync(path.join(root, 'dist', name), content);

    const { status, stderr } = checkDist();

    assert.equal(status, 1, name);
    assert.ok(stderr.includes(`dist/${name} has the wrong analytics script`), stderr);
  }
});
