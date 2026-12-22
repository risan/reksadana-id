import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { commitRelease } from '../src/lib/release.js';
import { uploadMaps } from '../src/lib/vendor/ooops/upload-maps.mjs';

async function uploadFromMain(directory, env, request) {
  if (env.WORKERS_CI_BRANCH !== 'main') {
    return;
  }

  if (!env.OOOPS_UPLOAD_TOKEN) {
    console.log('Source maps are not uploaded: OOOPS_UPLOAD_TOKEN is not set.');

    return;
  }

  try {
    const release = commitRelease(env);
    const stored = await uploadMaps(env.OOOPS_UPLOAD_TOKEN, release, directory, '/', request);

    console.log(`Uploaded ${stored} source maps for release ${release}.`);
  } catch (error) {
    // Readable stacks are not worth a missed deploy.
    console.warn(`Warning: source maps are missing for this release. ${error.message}`);
  }
}

// Maps hold the source code, so a failed deletion must stop the build. check-dist.js looks for any that are left.
async function deleteMaps(directory) {
  const names = (await readdir(directory, { recursive: true })).filter((name) => name.endsWith('.map'));

  for (const name of names) {
    await rm(path.join(directory, name));
  }

  console.log(`Deleted ${names.length} source maps from ${directory}/.`);
}

export async function publishSourceMaps(directory, env = process.env, request = fetch) {
  await uploadFromMain(directory, env, request);
  await deleteMaps(directory);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await publishSourceMaps('dist');
}
