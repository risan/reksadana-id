import assert from 'node:assert/strict';
import test from 'node:test';
import { ERROR_ENDPOINT, ERROR_PUBLIC_KEY, PROD_HOST, initErrorClient } from './error-client.js';

test('initErrorClient stays off outside the production host', () => {
  assert.equal(initErrorClient({ hostname: 'localhost' }), null);
  assert.equal(initErrorClient({ hostname: '127.0.0.1' }), null);
  assert.equal(initErrorClient({ hostname: 'preview.reksadana-id.workers.dev' }), null);
  assert.equal(initErrorClient({ hostname: undefined }), null);
});

test('initErrorClient sends events to PagePatrol on the production host', async (t) => {
  const requests = [];

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url, init });

    return new Response(JSON.stringify({ accepted: 1 }), { status: 202 });
  });

  const client = initErrorClient({ hostname: PROD_HOST, release: '2026-12-20' });

  try {
    assert.ok(client);
    client.captureMessage('smoke error', 'warning');
    await client.flush();
  } finally {
    client?.close();
  }

  assert.equal(requests.length, 1);
  assert.equal(ERROR_ENDPOINT, 'https://patrol.risanb.com/api/ingest');
  assert.equal(requests[0].url, `${ERROR_ENDPOINT}?key=${ERROR_PUBLIC_KEY}`);
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.headers['Content-Type'], 'text/plain');

  const body = JSON.parse(requests[0].init.body);

  assert.equal(body.environment, 'production');
  assert.equal(body.release, '2026-12-20');
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].message, 'smoke error');
  assert.equal(body.items[0].level, 'warning');
});

test('an error of an Astro component goes to PagePatrol', async (t) => {
  const urls = [];
  const listeners = {};

  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    urls.push(`${url} ${JSON.parse(body).items[0].message}`);

    return new Response(JSON.stringify({ accepted: 1 }), { status: 202 });
  });
  globalThis.addEventListener = (type, listener) => {
    listeners[type] = listener;
  };
  t.after(() => delete globalThis.addEventListener);

  const client = initErrorClient({ hostname: PROD_HOST });

  try {
    listeners['astro:hydration-error']({ detail: { error: new Error('no start') } });
    await client.flush();
  } finally {
    client.close();
  }

  assert.deepEqual(urls, [`${ERROR_ENDPOINT}?key=${ERROR_PUBLIC_KEY} no start`]);
});

test('initErrorClient groups Astro errors across builds while preserving distinct sources and samples', async (t) => {
  const batches = [];

  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    batches.push(JSON.parse(request.body));

    return new Response(JSON.stringify({ accepted: 1 }), { status: 202 });
  });

  const client = initErrorClient({ hostname: PROD_HOST });
  const originalStack = 'TypeError: x is undefined\n    at renderChart (https://reksadana.id/_astro/dividend-setting.zgMZs48Q.js:10:5)';
  const stacks = [
    originalStack,
    originalStack.replace('zgMZs48Q.js:10:5', 'C2sunxAC.js:27:9'),
    originalStack.replace('renderChart', 'updateChart'),
    originalStack.replace('dividend-setting', 'fund-chart'),
  ];

  try {
    assert.ok(client);

    for (const stack of stacks) {
      const error = new TypeError('x is undefined');
      error.stack = stack;
      client.captureException(error);
    }

    await client.flush();
  } finally {
    client?.close();
  }

  assert.equal(batches.length, 1);
  const items = batches[0].items;

  assert.equal(items.length, 3);
  assert.deepEqual(items.map((item) => item.count), [2, 1, 1]);
  assert.equal(new Set(items.map((item) => item.fp)).size, 3);
  assert.equal(items[0].sample.stack, originalStack);
});
