import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { build } from 'vite';

// `cf deploy --prebuilt` reads this folder: https://developers.cloudflare.com/cf/projects/
const OUTPUT_DIR = '.cloudflare/output/v1';
const WORKER_DIR = `${OUTPUT_DIR}/workers/default`;

const config = {
  name: 'reksadana-id',
  compatibilityDate: '2026-10-01',
  domains: ['reksadana.datatins.com'],
  workersDev: false,
  env: { ASSETS: { type: 'assets' } },
  assets: {
    notFoundHandling: '404-page',
    // The home page picks a language, the fund pages may be a retired ID, and the per-fund CSV files are made on
    // the fly; every other request is a free static asset.
    runWorkerFirst: ['/', '/funds/*', '/en/funds/*', '/csv/nav/*', '/csv/aum/*'],
  },
  manifest: { type: 'complete', mainModule: 'index.js', modules: { 'index.js': { type: 'esm' } } },
};

await rm(OUTPUT_DIR, { recursive: true, force: true });
await mkdir(WORKER_DIR, { recursive: true });
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { target: 'webworker', noExternal: true },
  build: {
    ssr: 'src/worker.js',
    outDir: `${WORKER_DIR}/bundle`,
    rollupOptions: { output: { entryFileNames: 'index.js', codeSplitting: false } },
  },
});
await cp('dist', `${WORKER_DIR}/assets`, { recursive: true });
await writeFile(`${OUTPUT_DIR}/config.json`, JSON.stringify({ buildContext: { isPreview: false } }));
await writeFile(`${WORKER_DIR}/worker.config.json`, JSON.stringify(config, null, 2));

console.log(`Prepared the Worker and its files in ${OUTPUT_DIR}/.`);
