import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reportRun } from './report-run.js';

const LIVE = { GITHUB_REPOSITORY: 'risan/reksadana-id', GITHUB_EVENT_NAME: 'schedule' };

function mockFetch(t, answer) {
  const requests = [];

  t.mock.method(console, 'log', () => {});
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: String(url), body: JSON.parse(init.body) });

    return answer();
  });

  return requests;
}

test('reports a scheduled run', async (t) => {
  const requests = mockFetch(t, () => new Response('{"accepted":1}', { status: 202 }));

  await reportRun(LIVE);

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://errors.risanb.com/api/ingest?key=5167d72504769f02cbe1023652ae39b3');
  assert.equal(requests[0].body.environment, 'production');
  assert.deepEqual(requests[0].body.job, { name: 'daily scrape', every: 2160 });
});

test('reports nothing from a computer, a copy of the repo, or a run started by hand', async (t) => {
  const requests = mockFetch(t, () => new Response('{}'));

  for (const env of [{}, { ...LIVE, GITHUB_REPOSITORY: 'somebody/reksadana-id' }, { ...LIVE, GITHUB_EVENT_NAME: 'workflow_dispatch' }]) {
    await reportRun(env);
  }

  assert.deepEqual(requests, []);
});

test('a refused report does not fail the job', async (t) => {
  t.mock.method(console, 'info', () => {});
  mockFetch(t, () => new Response('{}', { status: 400 }));

  await reportRun(LIVE);
});

test('the workflow reports last, and only after a good run', () => {
  const workflow = readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');
  const [, last] = workflow.split(/\n {6}- name: (?=[^\n]*Ooops)/);

  // Without an `if`, a step runs only when all steps before it succeeded.
  assert.match(last, /^Tell Ooops! that the run ended well\n {8}run: node scripts\/report-run\.js\n$/);
});
