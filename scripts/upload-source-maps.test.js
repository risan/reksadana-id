import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import astroConfig from '../astro.config.mjs';

const SCRIPT = fileURLToPath(new URL('upload-source-maps.js', import.meta.url));
const TOKEN = `ooops_${'a1'.repeat(32)}`;
const MAIN_BUILD = {
  WORKERS_CI: '1',
  WORKERS_CI_BRANCH: 'main',
  WORKERS_CI_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567',
  PAGEPATROL_UPLOAD_TOKEN: TOKEN,
};
// Prints each request instead of sending it.
const STUB = `globalThis.fetch = async (url, { headers, body }) => {
  console.log('REQUEST ' + JSON.stringify({ url, authorization: headers.Authorization, body: JSON.parse(body) }));

  return new Response('{"ok":true}', { status: Number(process.env.ANSWER ?? 200) });
};`;

// Runs the build step in a temporary directory with two scripts and three maps.
function runStep(t, env, prepare = () => {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'source-maps-'));
  const assets = path.join(root, 'dist/_astro');

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(assets, { recursive: true });

  for (const name of ['app.js', 'chart.js']) {
    writeFileSync(path.join(assets, name), 'run();');
    writeFileSync(path.join(assets, `${name}.map`), JSON.stringify({ version: 3, sources: ['../../src/app.js'], sourcesContent: ['secret source'], names: [], mappings: 'AAAA' }));
  }

  // Never uploaded, but deleted like the others.
  writeFileSync(path.join(assets, 'style.css.map'), '{}');
  prepare(assets);

  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(STUB)}`, SCRIPT], { cwd: root, env, encoding: 'utf8' });
  const lines = stdout.split('\n');

  return {
    status,
    requests: lines.filter((line) => line.startsWith('REQUEST ')).map((line) => JSON.parse(line.slice('REQUEST '.length))),
    output: [...lines.filter((line) => !line.startsWith('REQUEST ')), stderr].join('\n'),
    files: readdirSync(assets).sort(),
  };
}

test('a main build uploads every map to PagePatrol under its commit, then deletes the maps', (t) => {
  const { status, requests, output, files } = runStep(t, MAIN_BUILD);

  assert.equal(status, 0, output);
  assert.deepEqual(requests.map(({ url, authorization, body }) => [url, authorization, body.release, body.asset]), [
    ['https://patrol.risanb.com/api/source-maps', `Bearer ${TOKEN}`, '0123456', '/_astro/app.js'],
    ['https://patrol.risanb.com/api/source-maps', `Bearer ${TOKEN}`, '0123456', '/_astro/chart.js'],
  ]);
  assert.ok(!JSON.stringify(requests).includes('secret source'));
  assert.ok(!output.includes(TOKEN));
  assert.deepEqual(files, ['app.js', 'chart.js']);
});

test('a refused upload or a missing token gives a warning, and the maps are still deleted', (t) => {
  for (const env of [{ ...MAIN_BUILD, ANSWER: '401' }, { ...MAIN_BUILD, PAGEPATROL_UPLOAD_TOKEN: '' }]) {
    const { status, output, files } = runStep(t, env);

    assert.equal(status, 0, output);
    assert.match(output, /Warning: source maps are missing for this release\./);
    assert.ok(!output.includes(TOKEN));
    assert.deepEqual(files, ['app.js', 'chart.js']);
  }
});

test('a build of another branch or on a laptop never uploads, even with the token, and deletes the maps', (t) => {
  for (const env of [{ ...MAIN_BUILD, WORKERS_CI_BRANCH: 'feat/chart' }, { PAGEPATROL_UPLOAD_TOKEN: TOKEN }]) {
    const { requests, files } = runStep(t, env);

    assert.deepEqual(requests, []);
    assert.deepEqual(files, ['app.js', 'chart.js']);
  }
});

test('a map that cannot be deleted stops the build', (t) => {
  // rm() refuses a directory, for root too, unlike a read-only file.
  const { status, files } = runStep(t, {}, (assets) => mkdirSync(path.join(assets, 'stuck.js.map')));

  assert.equal(status, 1);
  assert.ok(files.includes('stuck.js.map'));
});

test('the build makes hidden browser maps and handles them before any other step', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(astroConfig.vite.environments.client.build.sourcemap, 'hidden');
  assert.match(scripts.build, /^astro build && node scripts\/upload-source-maps\.js && .*node scripts\/check-dist\.js/);
});
