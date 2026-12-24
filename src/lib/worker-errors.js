import { SNAG_ENDPOINT, SNAG_PROD_HOST, SNAG_PUBLIC_KEY } from './snag.js';
import { workerClient } from './vendor/ooops/worker.js';

const LIVE_ORIGIN = `https://${SNAG_PROD_HOST}`;

// Errors of the Worker go to Ooops! too, and only from the live site. `wrangler dev` answers on http://localhost.
export function workerErrors(request) {
  return workerClient({
    endpoint: new URL(request.url).origin === LIVE_ORIGIN ? SNAG_ENDPOINT : '',
    key: SNAG_PUBLIC_KEY,
    environment: 'production',
  });
}
