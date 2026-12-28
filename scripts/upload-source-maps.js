import { publishMaps } from '../src/lib/vendor/pagepatrol/upload-maps.mjs';

// Uploads only in a Workers Builds run of `main`. Maps hold the source code, so every build deletes them, and a failed
// deletion must stop the build. check-dist.js looks for any that are left.
await publishMaps('dist');
