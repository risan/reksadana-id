import { captureException, init } from './vendor/ooops/index.js';

export const SNAG_ENDPOINT = 'https://errors.risanb.com/api/ingest';
export const SNAG_PUBLIC_KEY = '5167d72504769f02cbe1023652ae39b3';
export const SNAG_PROD_HOST = 'reksadana.risanb.com';

export function initSnag({ hostname = globalThis.location?.hostname, release } = {}) {
  if (hostname !== SNAG_PROD_HOST) {
    return null;
  }

  // Astro only prints the error of a component that cannot start.
  globalThis.addEventListener?.('astro:hydration-error', ({ detail }) => captureException(detail.error));

  return init({
    endpoint: SNAG_ENDPOINT,
    key: SNAG_PUBLIC_KEY,
    release,
    environment: 'production',
  });
}
