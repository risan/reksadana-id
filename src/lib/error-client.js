import { captureException, init } from './vendor/pagepatrol/index.js';

export const ERROR_ENDPOINT = 'https://patrol.risanb.com/api/ingest';
export const ERROR_PUBLIC_KEY = '8228f060a1469f775f0f1918dacd13cc';
export const PROD_HOST = 'reksadana.risanb.com';

export function initErrorClient({ hostname = globalThis.location?.hostname, release } = {}) {
  if (hostname !== PROD_HOST) {
    return null;
  }

  // Astro only prints the error of a component that cannot start.
  globalThis.addEventListener?.('astro:hydration-error', ({ detail }) => captureException(detail.error));

  return init({ endpoint: ERROR_ENDPOINT, key: ERROR_PUBLIC_KEY, release, environment: 'production' });
}
