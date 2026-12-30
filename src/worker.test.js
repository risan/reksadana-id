import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRedirects } from '../scripts/write-redirects.js';
import worker from './worker.js';

const NAV_POINTS = [
  { date: '2026-09-30', value: 2587.2821, source: 'bareksa' },
  { date: '2026-10-01', value: 2587.7419, source: 'bibit' },
];

const ASSETS = {
  '/api/funds/RD1983.json': { history: { nav: NAV_POINTS, aum: [] } },
  '/api/funds/BRK9.json': { history: { nav: [], aum: [{ date: '2026-09-01', value: 5000, source: 'bareksa' }] } },
  '/fund-ids.json': { RD1352: 'RD1983', RD2000: 'RD1983', GONE: 'MISSING', KTN14438: '' },
  '/funds/RD1983/': '<html>live</html>',
  '/en/funds/RD1983/': '<html>live en</html>',
};

// What the build writes to dist/_redirects: the JSON redirects and the search redirects for IDs with no fund.
// For /api/* the platform applies them before any Worker; for /funds/* the Worker runs first, and its ASSETS
// fetch applies them too (verified with `wrangler dev`), so the fall-through keeps a no-fund ID's search.
const REDIRECTS = new Map(buildRedirects([{ id: 'RD1352', current_id: 'RD1983' }]).map((line) => line.split(' ')));

const fakeAssets = (files, status = 200) => ({
  fetch: async (url) => {
    const { pathname } = new URL(url.url ?? url);
    const file = files[REDIRECTS.get(pathname) ?? pathname];

    if (!file) {
      return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/html' } });
    }

    return typeof file === 'string'
      ? new Response(file, { status, headers: { 'Content-Type': 'text/html' } })
      : Response.json(file, { status });
  },
});

const call = (path, { method = 'GET', files = ASSETS, headers = {}, country } = {}) => {
  const request = new Request(`https://example.test${path}`, { method, headers });

  if (country) {
    Object.defineProperty(request, 'cf', { value: { country } });
  }

  return worker.fetch(request, { ASSETS: fakeAssets(files) });
};

const HOME_ASSETS = { ...ASSETS, '/': { home: 'id' } };

test('serves a fund NAV history as CSV with the source of each point', async () => {
  const response = await call('/csv/nav/RD1983.csv');

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'text/csv; charset=utf-8');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal(response.headers.get('Cache-Control'), 'public, max-age=3600');
  assert.equal(await response.text(), 'date,nav,source\n2026-09-30,2587.2821,bareksa\n2026-10-01,2587.7419,bibit\n');
});

test('serves an AUM history', async () => {
  const response = await call('/csv/aum/BRK9.csv');

  assert.equal(await response.text(), 'date,aum,source\n2026-09-01,5000,bareksa\n');
});

test('a retired fund page goes to the live fund page in the same language, with or without the slash', async () => {
  for (const [path, location] of [
    ['/funds/RD1352', '/funds/RD1983/'],
    ['/funds/RD1352/', '/funds/RD1983/'],
    ['/en/funds/RD1352', '/en/funds/RD1983/'],
    ['/en/funds/RD1352/', '/en/funds/RD1983/'],
  ]) {
    const response = await call(path);

    assert.equal(response.status, 301, path);
    assert.equal(response.headers.get('Location'), location, path);
  }
});

test('a live fund page is a static asset, and an unknown one keeps the 404 page', async () => {
  const live = await call('/funds/RD1983/');

  assert.equal(live.status, 200);
  assert.equal(await live.text(), '<html>live</html>');
  assert.equal((await call('/funds/NOPE/')).status, 404);
});

test('the name of a built-in object property is not a retired ID', async () => {
  const requests = [];
  const assets = {
    fetch: (url) => {
      requests.push(new URL(url.url ?? url).pathname);

      return fakeAssets(ASSETS).fetch(url);
    },
  };

  for (const id of ['constructor', '__proto__']) {
    assert.equal((await call(`/funds/${id}/`)).status, 404, id);

    // Nothing but the fund and the registry is asked for, so nothing was taken for the fund's new ID.
    for (const kind of ['nav', 'aum']) {
      requests.length = 0;

      assert.equal((await worker.fetch(new Request(`https://example.test/csv/${kind}/${id}.csv`), { ASSETS: assets })).status, 404, id);
      assert.deepEqual(requests, [`/api/funds/${id}.json`, '/fund-ids.json']);
    }
  }
});

test('the Worker returns the ASSETS answer unchanged, so a no-fund ID keeps its search redirect', async () => {
  const assets = {
    fetch: async (url) => (new URL(url.url ?? url).pathname === '/funds/KTN14438/'
      ? new Response(null, { status: 302, headers: { Location: '/?q=Syariah' } })
      : new Response('Not found', { status: 404 })),
  };
  const response = await worker.fetch(new Request('https://example.test/funds/KTN14438/'), { ASSETS: assets });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), '/?q=Syariah');
});

test('a retired ID serves the CSV of the fund that replaced it, through the redirect or the registry', async () => {
  for (const id of ['RD1352', 'RD2000']) {
    const response = await call(`/csv/nav/${id}.csv`);

    assert.equal(response.status, 200, id);
    assert.match(await response.text(), /^date,nav,source\n2026-09-30,/, id);
  }
});

test('an unknown fund, a retired ID without a record or a fund, and an empty history are 404 text', async () => {
  for (const path of ['/csv/nav/NOPE.csv', '/csv/nav/GONE.csv', '/csv/nav/KTN14438.csv', '/csv/aum/RD1983.csv', '/csv/nav/BRK9.csv']) {
    const response = await call(path);

    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8', path);
  }
});

test('paths that are not a fund CSV are 404', async () => {
  for (const path of ['/csv/nav/..%2Fsecret.csv', '/csv/nav/RD1983.txt', '/csv/nav/a/b.csv', '/csv/other/RD1983.csv']) {
    assert.equal((await call(path)).status, 404, path);
  }
});

test('HEAD sends the headers without a body, and other methods are refused', async () => {
  const head = await call('/csv/nav/RD1983.csv', { method: 'HEAD' });

  assert.equal(head.status, 200);
  assert.equal(head.headers.get('Content-Type'), 'text/csv; charset=utf-8');
  assert.equal(await head.text(), '');

  const post = await call('/csv/nav/RD1983.csv', { method: 'POST' });

  assert.equal(post.status, 405);
  assert.equal(post.headers.get('Allow'), 'GET, HEAD');
});

test('an unusable asset answer is a 502, not a 404', async () => {
  const response = await worker.fetch(new Request('https://example.test/csv/nav/RD1983.csv'), {
    ASSETS: { fetch: async () => new Response('boom', { status: 500 }) },
  });

  assert.equal(response.status, 502);
});

test('a visitor from outside Indonesia is sent to the English home page, keeping the query', async () => {
  const response = await call('/?type=Saham', { files: HOME_ASSETS, country: 'US' });

  assert.equal(response.status, 302);
  assert.equal(response.headers.get('Location'), '/en/?type=Saham');
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(response.headers.get('Vary'), 'Cookie');
});

test('a visitor from Indonesia, or from an unknown country, gets the Indonesian home page', async () => {
  for (const country of ['ID', undefined]) {
    const response = await call('/', { files: HOME_ASSETS, country });

    assert.equal(response.status, 200, String(country));
    assert.deepEqual(await response.json(), { home: 'id' });
    assert.equal(response.headers.get('Vary'), 'Cookie');
  }
});

test('the language cookie beats the country', async () => {
  const english = await call('/', { files: HOME_ASSETS, country: 'ID', headers: { Cookie: 'a=1; lang=en' } });
  const indonesian = await call('/', { files: HOME_ASSETS, country: 'US', headers: { Cookie: 'lang=id' } });

  assert.equal(english.status, 302);
  assert.equal(english.headers.get('Location'), '/en/');
  assert.equal(indonesian.status, 200);
});

test('a cookie with any other language is ignored', async () => {
  const response = await call('/', { files: HOME_ASSETS, country: 'US', headers: { Cookie: 'lang=fr' } });

  assert.equal(response.status, 302);
});

test('crawlers always get the Indonesian home page', async () => {
  for (const userAgent of ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Bingbot', 'facebookexternalhit/1.1', 'WhatsApp/2.23.20.0 A']) {
    const response = await call('/', { files: HOME_ASSETS, country: 'US', headers: { 'User-Agent': userAgent } });

    assert.equal(response.status, 200, userAgent);
  }
});

test('errors of the live Worker are reported, also those with an answer for the visitor', async (t) => {
  const requests = [];
  const waiting = [];

  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    requests.push({ url, body: JSON.parse(body) });

    return new Response('{}', { status: 202 });
  });

  const context = { waitUntil: (promise) => waiting.push(promise) };
  const down = { fetch: async () => new Response('down', { status: 503 }) };
  const missing = { fetch: async (url) => new Response('', { status: String(url.url ?? url).endsWith('.json') ? 503 : 404 }) };
  const broken = {
    fetch: async () => {
      throw new Error('no assets');
    },
  };
  const visit = (origin, path, assets) => worker.fetch(new Request(`${origin}${path}`), { ASSETS: assets }, context);

  for (const origin of ['http://localhost:8787', 'http://reksadana.datatins.com:8787', 'https://preview.reksadana-id.workers.dev', 'https://reksadana.datatins.com']) {
    assert.equal((await visit(origin, '/csv/nav/RD1983.csv', down)).status, 502);
    assert.equal((await visit(origin, '/funds/RD1/', missing)).status, 404);
    await assert.rejects(visit(origin, '/', broken), /no assets/);

    if (origin !== 'https://reksadana.datatins.com') {
      assert.deepEqual([requests, waiting], [[], []]);
    }
  }

  assert.equal(waiting.length, 3);
  await Promise.all(waiting);

  assert.ok(requests.every(({ url }) => url === 'https://patrol.risanb.com/api/ingest?key=5167d72504769f02cbe1023652ae39b3'));
  assert.deepEqual(requests.map(({ body }) => body.items[0].message), ['/api/funds/RD1983.json answered 503', '/fund-ids.json answered 503', 'no assets']);
  assert.equal(requests[2].body.environment, 'production');
});
