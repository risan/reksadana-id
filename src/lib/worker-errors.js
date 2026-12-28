import { ERROR_ENDPOINT, ERROR_PUBLIC_KEY, PROD_HOST } from './error-client.js';
import { workerClient } from './vendor/pagepatrol/worker.js';

const LIVE_ORIGIN = `https://${PROD_HOST}`;

// Errors of the Worker go to PagePatrol too, and only from the live site. A local server answers on http://localhost.
export function workerErrors(request) {
  const isLive = new URL(request.url).origin === LIVE_ORIGIN;

  return workerClient({ endpoint: isLive ? ERROR_ENDPOINT : '', key: ERROR_PUBLIC_KEY, environment: 'production' });
}
