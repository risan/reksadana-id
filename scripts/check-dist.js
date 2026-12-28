import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

// Cloudflare's free plan allows 20,000 files per deployment and 25 MiB per file.
const MAX_FILES = 19000;
const MAX_FILE_BYTES = 24 * 1024 * 1024;
// Cloudflare allows 2,000 static redirects in _redirects.
const MAX_REDIRECTS = 2000;
const WARN_REDIRECTS = 1800;
const DIST_DIR = 'dist';

function listFiles(dir) {
  const files = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const entryPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      files.push(...listFiles(entryPath));
    } else {
      files.push(entryPath);
    }
  }

  return files;
}

const files = listFiles(DIST_DIR);
const oversized = files.filter((file) => statSync(file).size > MAX_FILE_BYTES);
const sourceMaps = files.filter((file) => file.endsWith('.map'));

console.log(`${DIST_DIR}/ has ${files.length} files (limit ${MAX_FILES}).`);

if (files.length > MAX_FILES) {
  console.error(`Too many files: ${files.length} > ${MAX_FILES}. Cloudflare's free plan allows 20,000 files per deployment.`);
  process.exit(1);
}

const redirectCount = readFileSync(path.join(DIST_DIR, '_redirects'), 'utf8').split('\n').filter((line) => line.trim() !== '').length;

console.log(`${DIST_DIR}/_redirects has ${redirectCount} redirects (limit ${MAX_REDIRECTS}).`);

if (redirectCount > MAX_REDIRECTS) {
  console.error(`Too many redirects: ${redirectCount} > ${MAX_REDIRECTS}.`);
  process.exit(1);
}

if (redirectCount > WARN_REDIRECTS) {
  console.warn(`Close to the redirect limit: ${redirectCount} of ${MAX_REDIRECTS}. Each retired ID costs one line (four for one with no current fund).`);
}

// Cloudflare serves the nearest 404.html up the path, one per language.
for (const notFoundPage of ['404.html', 'en/404.html']) {
  if (!existsSync(path.join(DIST_DIR, notFoundPage))) {
    console.error(`${DIST_DIR}/${notFoundPage} is missing.`);
    process.exit(1);
  }
}

// Only the 404 pages report a missing page to the analytics; every other page counts a view.
for (const [page, isNotFound] of [['404.html', true], ['en/404.html', true], ['index.html', false], ['en/index.html', false]]) {
  const html = readFileSync(path.join(DIST_DIR, page), 'utf8');
  const trackers = html.match(/<script[^>]*\bdata-site=[^>]*>/g) ?? [];
  const expected = ['stats', 'patrol']
    .map((name) => `<script async src="https://${name}.risanb.com/script.js" data-site="reksadana.risanb.com"${isNotFound ? ' data-auto="false" data-missing' : ''}>`)
    .join('\n');

  if (trackers.join('\n') !== expected) {
    console.error(`${DIST_DIR}/${page} has the wrong analytics scripts: ${trackers.join(' ') || 'none'}`);
    process.exit(1);
  }
}

if (sourceMaps.length > 0) {
  console.error(`Source maps must not be public:\n${sourceMaps.join('\n')}`);
  process.exit(1);
}

// See `older-phones` in astro.config.mjs.
// Pages have scripts and styles inside too.
const NEWER_CODE = /(?<![\w.-])static\s*\{|\(\?<[=!]|@media[^{]*[<>]/;
const untranslated = files.filter(
  (file) => /\.(js|css|html)$/.test(file) && NEWER_CODE.test(readFileSync(file, 'utf8')),
);

if (untranslated.length > 0) {
  console.error(`Older phones cannot read these files:\n${untranslated.join('\n')}`);
  process.exit(1);
}

if (oversized.length > 0) {
  console.error(`Files over 24 MiB (Cloudflare's limit is 25 MiB per file):\n${oversized.join('\n')}`);
  process.exit(1);
}
