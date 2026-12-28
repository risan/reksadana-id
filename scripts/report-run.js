import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERROR_ENDPOINT, ERROR_PUBLIC_KEY } from '../src/lib/error-client.js';
import { Client } from '../src/lib/vendor/pagepatrol/index.js';

// GitHub starts a scheduled run up to several hours late, so "every 24 hours" would give false alarms. With 36 hours, one
// missed or failed day gives an email.
const PAUSE_MINUTES = 36 * 60;

// Tells PagePatrol that the daily scrape ended well. When the next report is late, PagePatrol sends an email. A run
// started by hand can fetch only one source, so it does not count.
export async function reportRun(env = process.env) {
  if (env.GITHUB_REPOSITORY !== 'risan/reksadana-id' || env.GITHUB_EVENT_NAME !== 'schedule') {
    console.log('Only a scheduled run on GitHub is reported to PagePatrol.');

    return;
  }

  const client = new Client({
    endpoint: ERROR_ENDPOINT,
    key: ERROR_PUBLIC_KEY,
    environment: 'production',
    captureUnhandled: false,
    breadcrumbs: false,
    captureDisplay: false,
  });

  await client.checkIn('daily scrape', PAUSE_MINUTES);
  client.close();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await reportRun();
}
