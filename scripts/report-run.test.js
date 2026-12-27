import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PATROL_ENDPOINT, PATROL_PUBLIC_KEY } from '../src/lib/snag.js';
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

  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, `${PATROL_ENDPOINT}?key=${PATROL_PUBLIC_KEY}`);
  assert.deepEqual(requests[1].body, requests[0].body);
  assert.equal(requests[0].url, 'https://errors.risanb.com/api/ingest?key=5167d72504769f02cbe1023652ae39b3');
  assert.equal(requests[0].body.environment, 'production');
  assert.deepEqual(requests[0].body.job, { name: 'daily scrape', every: 2160 });
});

test('runs as a script, as in the workflow', () => {
  const stub = "globalThis.fetch = async (url, init) => (console.log(init.body), new Response('{}', { status: 202 }))";
  const script = new URL('./report-run.js', import.meta.url).pathname;
  const output = execFileSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`, script], {
    env: { ...process.env, ...LIVE },
    encoding: 'utf8',
  });

  const names = output.trim().split('\n').map((line) => JSON.parse(line).job.name);

  assert.deepEqual(names, ['daily scrape', 'daily scrape']);
});

test('reports nothing from a computer, a copy of the repo, or a run started by hand', async (t) => {
  const requests = mockFetch(t, () => new Response('{}'));

  for (const env of [{}, { ...LIVE, GITHUB_REPOSITORY: 'somebody/reksadana-id' }, { ...LIVE, GITHUB_EVENT_NAME: 'workflow_dispatch' }, { ...LIVE, GITHUB_EVENT_NAME: 'pull_request' }]) {
    await reportRun(env);
  }

  assert.deepEqual(requests, []);
});

test('a refused report does not fail the job', async (t) => {
  t.mock.method(console, 'info', () => {});
  const requests = mockFetch(t, () => new Response('{}', { status: 400 }));

  await reportRun(LIVE);

  assert.equal(requests.length, 2);
});

test('the workflow reports last, and only after a good run', () => {
  const workflow = readFileSync(new URL('../.github/workflows/scrape.yml', import.meta.url), 'utf8');
  const [before, last] = workflow.split(/\n {6}- name: (?=[^\n]*Ooops)/);

  // Without an `if`, a step runs only when all steps before it succeeded.
  assert.doesNotMatch(last, /\bif:/);
  assert.match(last, /continue-on-error: true\n {8}timeout-minutes: 2\n {8}run: node scripts\/report-run\.js\n$/);
  // A failed source must fail its step.
  assert.doesNotMatch(before, /continue-on-error|report-run/);
});
