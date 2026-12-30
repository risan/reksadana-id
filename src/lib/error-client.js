import { captureException, init } from './vendor/pagepatrol/index.js';

export const ERROR_ENDPOINT = 'https://patrol.risanb.com/api/ingest';
export const ERROR_PUBLIC_KEY = '5167d72504769f02cbe1023652ae39b3';
export const PROD_HOST = 'reksadana.datatins.com';

export function initErrorClient({ hostname = globalThis.location?.hostname, release } = {}) {
  if (hostname !== PROD_HOST) {
    return null;
  }

  // Astro only prints the error of a component that cannot start.
  globalThis.addEventListener?.('astro:hydration-error', ({ detail }) => captureException(detail.error));

  return init({ endpoint: ERROR_ENDPOINT, key: ERROR_PUBLIC_KEY, release, environment: 'production' });
}
