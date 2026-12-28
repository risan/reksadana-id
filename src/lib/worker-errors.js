import { PATROL_ENDPOINT, PATROL_PUBLIC_KEY, SNAG_ENDPOINT, SNAG_PROD_HOST, SNAG_PUBLIC_KEY } from './snag.js';
import { workerClient } from './vendor/ooops/worker.js';

const LIVE_ORIGIN = `https://${SNAG_PROD_HOST}`;

// Errors of the Worker go to Ooops! and PagePatrol too, and only from the live site. A local server answers on http://localhost.
export function workerErrors(request) {
  const isLive = new URL(request.url).origin === LIVE_ORIGIN;
  const clients = [
    [SNAG_ENDPOINT, SNAG_PUBLIC_KEY],
    [PATROL_ENDPOINT, PATROL_PUBLIC_KEY],
  ].map(([endpoint, key]) => workerClient({ endpoint: isLive ? endpoint : '', key, environment: 'production' }));

  return {
    captureException: (error, context) => clients.forEach((client) => client.captureException(error, context)),
    watch: (handler) => clients.reduce((watched, client) => client.watch(watched), handler),
  };
}
