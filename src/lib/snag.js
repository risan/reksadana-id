import { Client, captureException, init } from './vendor/ooops/index.js';

export const SNAG_ENDPOINT = 'https://errors.risanb.com/api/ingest';
export const SNAG_PUBLIC_KEY = '5167d72504769f02cbe1023652ae39b3';
// PagePatrol will replace Ooops!. Until then every report goes to both, so that their numbers can be compared.
export const PATROL_ENDPOINT = 'https://patrol.risanb.com/api/ingest';
export const PATROL_PUBLIC_KEY = '8228f060a1469f775f0f1918dacd13cc';
export const SNAG_PROD_HOST = 'reksadana.risanb.com';

export let patrol;

export function initSnag({ hostname = globalThis.location?.hostname, release } = {}) {
  if (hostname !== SNAG_PROD_HOST) {
    return null;
  }

  // Astro only prints the error of a component that cannot start.
  globalThis.addEventListener?.('astro:hydration-error', ({ detail }) => {
    captureException(detail.error);
    patrol.captureException(detail.error);
  });

  const options = { release, environment: 'production' };

  // Ooops! starts first: when the page closes, the browser sends only 64 KB for both, first come, first served.
  const client = init({ ...options, endpoint: SNAG_ENDPOINT, key: SNAG_PUBLIC_KEY });

  patrol?.close();
  patrol = new Client({ ...options, endpoint: PATROL_ENDPOINT, key: PATROL_PUBLIC_KEY });

  return client;
}
