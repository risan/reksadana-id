import vue from '@astrojs/vue';
import tailwindcss from '@tailwindcss/vite';
import { rename, rmdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { defineConfig } from 'astro/config';
import { sitemap } from './scripts/sitemap.js';

// Astro only writes the root 404 page as 404.html. Cloudflare serves the nearest 404.html up the path, so /en/ needs its own.
const englishNotFoundPage = {
  name: 'english-not-found-page',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const englishDirectory = fileURLToPath(new URL('en/', dir));

      await rename(`${englishDirectory}404/index.html`, `${englishDirectory}404.html`);
      await rmdir(`${englishDirectory}404`);
    },
  },
};

// Astro does not translate newer JavaScript and CSS for browsers. Without this, every rule for a phone screen has a form
// that iPhones only read since iOS 16.4. The iPhone 7 and older ones stop at iOS 15.
const OLDER_PHONES = ['ios15.4', 'chrome100'];
const olderPhones = {
  name: 'older-phones',
  enforce: 'post',
  configEnvironment: (name) => ({
    build: { cssTarget: OLDER_PHONES, ...(name === 'client' ? { target: OLDER_PHONES } : {}) },
  }),
};

export default defineConfig({
  site: 'https://reksadana.datatins.com',
  output: 'static',
  build: { concurrency: 1 },
  integrations: [vue({ appEntrypoint: '/src/lib/vue-app.js' }), englishNotFoundPage, sitemap],
  i18n: {
    defaultLocale: 'id',
    locales: ['id', 'en'],
    routing: { prefixDefaultLocale: false },
  },
  vite: {
    // Browser code only. "hidden" leaves out the comment that points to a map; scripts/upload-source-maps.js deletes the maps.
    environments: { client: { build: { sourcemap: 'hidden' } } },
    plugins: [
      olderPhones,
      tailwindcss(),
      paraglideVitePlugin({
        project: './project.inlang',
        outdir: './src/paraglide',
        // The locale is set per page at build time (src/middleware.js) and from <html lang> in the browser.
        strategy: ['globalVariable', 'baseLocale'],
      }),
    ],
  },
});
