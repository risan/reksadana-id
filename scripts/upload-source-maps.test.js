import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import astroConfig from '../astro.config.mjs';
import { publishSourceMaps } from './upload-source-maps.js';

const SCRIPT = fileURLToPath(new URL('upload-source-maps.js', import.meta.url));
const TOKEN = `ooops_${'a1'.repeat(32)}`;
const MAIN_BUILD = {
  WORKERS_CI_BRANCH: 'main',
  WORKERS_CI_COMMIT_SHA: '0123456789abcdef0123456789abcdef01234567',
  OOOPS_UPLOAD_TOKEN: TOKEN,
};

// A build in a temporary directory, with the console output and the requests that the step makes.
function setUp(t, respond = () => new Response('{"ok":true}')) {
  const root = mkdtempSync(path.join(tmpdir(), 'source-maps-'));
  const dist = path.join(root, 'dist');
  const output = [];
  const requests = [];

  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(dist, '_astro'), { recursive: true });

  for (const name of ['app.js', 'chart.js']) {
    writeFileSync(path.join(dist, '_astro', name), 'run();');
    writeFileSync(path.join(dist, '_astro', `${name}.map`), JSON.stringify({
      version: 3, file: name, sources: ['../../src/app.js'], sourcesContent: ['secret source'], names: [], mappings: 'AAAA',
    }));
  }

  // Never uploaded, but deleted like the others.
  writeFileSync(path.join(dist, '_astro/style.css.map'), '{}');

  for (const method of ['log', 'warn', 'error']) {
    t.mock.method(console, method, (...args) => output.push(args.join(' ')));
  }

  const request = async (url, init) => {
    requests.push({ url, ...init });

    return respond();
  };

  return { root, dist, output, requests, request };
}

const filesIn = (dist) => readdirSync(path.join(dist, '_astro')).sort();

test('a main build uploads every map under the release of the page, then deletes the maps', async (t) => {
  const { dist, output, requests, request } = setUp(t);

  await publishSourceMaps(dist, MAIN_BUILD, request);

  assert.equal(requests.length, 2);

  for (const { url, method, redirect, headers } of requests) {
    assert.equal(url, 'https://errors.risanb.com/api/source-maps');
    assert.equal(method, 'PUT');
    assert.equal(redirect, 'manual');
    assert.equal(headers.Authorization, `Bearer ${TOKEN}`);
  }

  const bodies = requests.map(({ body }) => JSON.parse(body));

  assert.deepEqual(bodies.map(({ asset }) => asset), ['/_astro/app.js', '/_astro/chart.js']);
  assert.deepEqual(bodies.map(({ release }) => release), ['0123456', '0123456']);
  assert.ok(requests.every(({ body }) => !body.includes('secret source')));
  assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);
  assert.match(output.join('\n'), /Uploaded 2 source maps for release 0123456/);
  assert.ok(!output.join('\n').includes(TOKEN));
});

test('a failed upload prints a warning without the token, and the maps are still deleted', async (t) => {
  const { dist, output, requests, request } = setUp(t, () => new Response(`bad token ${TOKEN}`, { status: 401 }));

  await publishSourceMaps(dist, MAIN_BUILD, request);

  assert.equal(requests.length, 1);
  assert.match(output.join('\n'), /Warning: source maps are missing for this release\..*HTTP 401/);
  assert.ok(!output.join('\n').includes(TOKEN));
  assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);
});

test('a malformed token is not sent or printed, and the maps are still deleted', async (t) => {
  const { dist, output, requests, request } = setUp(t);

  await publishSourceMaps(dist, { ...MAIN_BUILD, OOOPS_UPLOAD_TOKEN: 'not-a-token' }, request);

  assert.equal(requests.length, 0);
  assert.match(output.join('\n'), /Warning: .*token is malformed/);
  assert.ok(!output.join('\n').includes('not-a-token'));
  assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);
});

test('a main build without the token says that maps are not uploaded, and deletes them', async (t) => {
  const { dist, output, requests, request } = setUp(t);

  await publishSourceMaps(dist, { ...MAIN_BUILD, OOOPS_UPLOAD_TOKEN: undefined }, request);

  assert.equal(requests.length, 0);
  assert.equal(output.filter((line) => line === 'Source maps are not uploaded: OOOPS_UPLOAD_TOKEN is not set.').length, 1);
  assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);
});

test('a build of another branch or on a laptop never uploads, even with the token, and deletes the maps', async (t) => {
  for (const branch of ['feat/chart', undefined]) {
    const { dist, requests, request } = setUp(t);

    await publishSourceMaps(dist, { ...MAIN_BUILD, WORKERS_CI_BRANCH: branch }, request);

    assert.equal(requests.length, 0);
    assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);
  }
});

test('the build step exits with an error when a map cannot be deleted', (t) => {
  const { root, dist } = setUp(t);
  // Without WORKERS_CI_BRANCH the step cannot upload.
  const run = () => spawnSync(process.execPath, [SCRIPT], { cwd: root, env: {}, encoding: 'utf8' });

  assert.equal(run().status, 0);
  assert.deepEqual(filesIn(dist), ['app.js', 'chart.js']);

  // rm() refuses a directory, for root too, unlike a read-only file.
  mkdirSync(path.join(dist, 'stuck.js.map'));

  assert.equal(run().status, 1);
  assert.ok(existsSync(path.join(dist, 'stuck.js.map')));
});

test('the build makes hidden browser maps and handles them before any other step', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  assert.equal(astroConfig.vite.environments.client.build.sourcemap, 'hidden');
  assert.match(scripts.build, /^astro build && node scripts\/upload-source-maps\.js && .*node scripts\/check-dist\.js/);
});
