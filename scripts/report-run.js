import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PATROL_ENDPOINT, PATROL_PUBLIC_KEY, SNAG_ENDPOINT, SNAG_PUBLIC_KEY } from '../src/lib/snag.js';
import { Client } from '../src/lib/vendor/ooops/index.js';

// GitHub starts a scheduled run up to several hours late, so "every 24 hours" would give false alarms. With 36 hours, one
// missed or failed day gives an email.
const PAUSE_MINUTES = 36 * 60;

// Tells Ooops! and PagePatrol that the daily scrape ended well. When the next report is late, Ooops! sends an email. A run
// started by hand can fetch only one source, so it does not count.
export async function reportRun(env = process.env) {
  if (env.GITHUB_REPOSITORY !== 'risan/reksadana-id' || env.GITHUB_EVENT_NAME !== 'schedule') {
    console.log('Only a scheduled run on GitHub is reported to Ooops! and PagePatrol.');

    return;
  }

  const report = async ([endpoint, key]) => {
    const client = new Client({
      endpoint,
      key,
      environment: 'production',
      captureUnhandled: false,
      breadcrumbs: false,
      captureDisplay: false,
    });

    await client.checkIn('daily scrape', PAUSE_MINUTES);
    client.close();
  };

  await Promise.all(
    [
      [SNAG_ENDPOINT, SNAG_PUBLIC_KEY],
      [PATROL_ENDPOINT, PATROL_PUBLIC_KEY],
    ].map(report),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await reportRun();
}
