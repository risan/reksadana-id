import { workerErrors } from './lib/worker-errors.js';

// Does three jobs, and everything else is served as a static asset without running this Worker (see
// `runWorkerFirst` in scripts/package-worker.js).
// 1. Sends a first-time visitor of "/" to the English page when Cloudflare says they are outside Indonesia.
// 2. Sends a retired fund page to the fund that holds its record. Four static redirect lines per retired ID
//    would pass Cloudflare's 2,000-line limit for `_redirects`, so the lookup happens here instead.
// 3. Serves the per-fund CSV files. They are not built as files (that would be two more files per fund, and
//    Cloudflare's free plan allows 20,000 per deployment). Each one is made from the fund's JSON record,
//    whose `history` holds the series the site draws.

const CSV_PATH = /^\/csv\/(nav|aum)\/([A-Za-z0-9_-]+)\.csv$/;
const FUND_PAGE_PATH = /^\/(en\/)?funds\/([A-Za-z0-9_-]+)\/?$/;

// The same headers public/_headers gives the other CSV files, which static asset headers cannot add here.
const CSV_HEADERS = {
  'Content-Type': 'text/csv; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'public, max-age=3600',
};

const TEXT_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
};

const CRAWLER_USER_AGENT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|lighthouse/i;

// The language the visitor chose with the switcher, if any. Only the two languages of the site count.
function chosenLanguage(request) {
  const cookie = /(?:^|;\s*)lang=(id|en)(?:;|$)/.exec(request.headers.get('Cookie') ?? '');

  return cookie ? cookie[1] : null;
}

function prefersEnglish(request) {
  const language = chosenLanguage(request);

  if (language) {
    return language === 'en';
  }

  const country = request.cf?.country;

  return Boolean(country) && country !== 'ID';
}

async function serveHome(request, env) {
  const userAgent = request.headers.get('User-Agent') ?? '';

  if (!CRAWLER_USER_AGENT.test(userAgent) && prefersEnglish(request)) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/en/${new URL(request.url).search}`, 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
    });
  }

  const response = await env.ASSETS.fetch(request);
  const home = new Response(response.body, response);

  home.headers.append('Vary', 'Cookie');

  return home;
}

// The registry is a plain object, so "constructor" and "__proto__" must not read as retired IDs.
const currentIdOf = (retiredIds, id) => (retiredIds && Object.hasOwn(retiredIds, id) ? retiredIds[id] : undefined);

const textResponse = (message, status, method) => new Response(method === 'HEAD' ? null : `${message}\n`, { status, headers: TEXT_HEADERS });

const fetchAsset = (env, request, pathname) => env.ASSETS.fetch(new URL(pathname, request.url));

// An asset that is not there is a 404 for the caller. Anything else that is not JSON is a server problem.
async function readJsonAsset(env, request, pathname) {
  const response = await fetchAsset(env, request, pathname);

  if (response.status === 404) {
    return null;
  }

  if (!response.ok || !response.headers.get('Content-Type')?.includes('json')) {
    throw new Error(`${pathname} answered ${response.status}`);
  }

  return response.json();
}

// A retired ID gives the fund that holds its record now.
async function readFundRecord(env, request, id) {
  const record = await readJsonAsset(env, request, `/api/funds/${id}.json`);

  if (record) {
    return record;
  }

  const retiredIds = await readJsonAsset(env, request, '/fund-ids.json');
  const currentId = currentIdOf(retiredIds, id);

  return currentId ? readJsonAsset(env, request, `/api/funds/${currentId}.json`) : null;
}

// A live fund page is a static asset. Only when the asset is missing does the registry decide: a retired ID
// goes to the fund that holds its record, in the same language, and anything else keeps the 404 page.
async function serveFundPage(request, env, context) {
  const response = await env.ASSETS.fetch(request);

  if (response.status !== 404) {
    return response;
  }

  const [, language = '', id] = FUND_PAGE_PATH.exec(new URL(request.url).pathname);
  let retiredIds;

  try {
    retiredIds = await readJsonAsset(env, request, '/fund-ids.json');
  } catch (error) {
    workerErrors(request).captureException(error, context);

    return response;
  }

  const currentId = currentIdOf(retiredIds, id);

  return currentId && currentId !== id
    ? new Response(null, { status: 301, headers: { Location: `/${language}funds/${currentId}/` } })
    : response;
}

const toCsv = (kind, points) => `date,${kind},source\n${points.map((point) => `${point.date},${point.value},${point.source}`).join('\n')}\n`;

const site = {
  async fetch(request, env, context) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method not allowed\n', { status: 405, headers: { ...TEXT_HEADERS, Allow: 'GET, HEAD' } });
    }

    const { pathname } = new URL(request.url);

    if (pathname === '/') {
      return serveHome(request, env);
    }

    if (FUND_PAGE_PATH.test(pathname)) {
      return serveFundPage(request, env, context);
    }

    const match = CSV_PATH.exec(pathname);

    if (!match) {
      return textResponse('Not found', 404, request.method);
    }

    const [, kind, id] = match;
    let record;

    try {
      record = await readFundRecord(env, request, id);
    } catch (error) {
      workerErrors(request).captureException(error, context);

      return textResponse('The fund data is not available right now', 502, request.method);
    }

    const points = record?.history?.[kind] ?? [];

    if (points.length === 0) {
      return textResponse(record ? `No ${kind.toUpperCase()} history for ${id}` : `Unknown fund ${id}`, 404, request.method);
    }

    return new Response(request.method === 'HEAD' ? null : toCsv(kind, points), { headers: CSV_HEADERS });
  },
};

export default {
  fetch: (request, env, context) => workerErrors(request).watch(site).fetch(request, env, context),
};
