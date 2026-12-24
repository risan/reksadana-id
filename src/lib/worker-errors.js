import { SNAG_ENDPOINT, SNAG_PROD_HOST, SNAG_PUBLIC_KEY } from './snag.js';
import { workerClient } from './vendor/ooops/worker.js';

// Errors of the Worker go to Ooops! too, and only from the live site.
export function workerErrors(request) {
  return workerClient({
    endpoint: new URL(request.url).hostname === SNAG_PROD_HOST ? SNAG_ENDPOINT : '',
    key: SNAG_PUBLIC_KEY,
    environment: 'production',
  });
}
