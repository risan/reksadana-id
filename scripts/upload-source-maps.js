import { publishMaps } from '../src/lib/vendor/pagepatrol/upload-maps.mjs';

// Uploads only in a Workers Builds run of `main`. Maps hold the source code, so every build deletes them, and a failed
// deletion must stop the build. check-dist.js looks for any that are left.
// The token was made in Ooops!, and PagePatrol took it over. The secret in Workers Builds keeps its old name.
await publishMaps('dist', { env: { ...process.env, PAGEPATROL_UPLOAD_TOKEN: process.env.OOOPS_UPLOAD_TOKEN } });
