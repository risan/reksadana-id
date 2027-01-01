# Reksadana ID

Open dataset, static API, and web explorer for Indonesian mutual funds (*reksa dana*), built with Astro and updated daily via GitHub Actions.

**Live site:** [reksadana.datatins.com](https://reksadana.datatins.com) (Indonesian at `/`, English at `/en/`)

## Table of Contents

- [Get the Data](#get-the-data)
- [What's Included](#whats-included)
- [API Reference](#api-reference)
- [Run Locally](#run-locally)
- [Updating the Data](#updating-the-data)
- [Deployment](#deployment)
- [Error Reports](#error-reports)
- [Sources & Credits](#sources--credits)

## Get the Data

Everything is free to use with no API key or login:

1. **Read directly from this repo** — all raw files are CSV and JSON under `data/`. Start with `data/funds.csv` for the master list of funds.
2. **Download ZIP archives** — grab per-source archives at [reksadana.datatins.com/download/](https://reksadana.datatins.com/download/) (`/download/<name>.zip`).
3. **Call the read-only API** — static JSON and CSV endpoints with open CORS (`Access-Control-Allow-Origin: *`), documented at [reksadana.datatins.com/api/](https://reksadana.datatins.com/api/).

## What's Included

| Folder / File | Contents | Update Schedule |
|---|---|---|
| `data/funds.csv` | Master list linking all fund sources into one record per fund (`id`, name, manager, type, currency, sharia, launch date, source IDs) | Daily |
| `data/fund-ids.csv` | Registry of all published fund IDs, mapping retired IDs to their current ID | Daily |
| `data/bibit/` | Fund metadata, daily NAV, AUM, dividends, factsheets, prospectuses, and switchable funds | Daily |
| `data/bareksa/` | Fund profiles, fees, minimums, daily NAV, monthly AUM, units, asset allocation, and prospectus operating expenses | Daily / Weekly / Monthly |
| `data/managers/` | Audited operating expenses parsed from prospectuses published on investment managers' websites | Weekly |
| `data/kontan/` | Fund list and rolling 12-month daily NAV | Monthly (home network) |
| `data/makmur/` | Latest price, returns, asset allocation, top holdings, and document links | Weekly |
| `data/ojk/` | Official monthly AUM and units for registered funds from OJK | Monthly (8th–15th UTC, and the 20th from home) |
| `data/benchmarks/` | Daily levels for IDX stock indices (`ihsg`, `lq45`, `idx30`, `jii`, `issi`, `sri-kehati`), Bareksa category indices, COMEX gold (`gold-usd`), an estimated gold price in rupiah per gram (`gold-idr`), Bitcoin (`btc-usd`), and Ethereum (`eth-usd`), with metadata in `benchmarks.json` | Daily |
| `data/macro/` | Bank Indonesia JISDOR (`usd-idr.csv`), Kurs Transaksi BI (`sgd-idr.csv`, `gbp-idr.csv`, `eur-idr.csv`, `chf-idr.csv`, `myr-idr.csv`), BI-Rate (`bi-rate.csv`), monthly YoY inflation (`inflation.csv`), and the monthly average rates of bank deposits (`deposit-rates.csv`) | Working days (home network) |

## API Reference

All endpoints live under `https://reksadana.datatins.com`:

| Endpoint | Description |
|---|---|
| `GET /api/funds.json` | Summary list of all funds with latest NAV, AUM, and 1-year return |
| `GET /api/funds/<id>.json` | Full record for one fund (all sources, cleaned NAV/AUM history, costs, OJK status, suggested benchmarks) |
| `GET /csv/funds.csv` | Copy of `data/funds.csv` |
| `GET /csv/nav/<id>.csv` | Merged daily NAV history (`date,nav,source`) |
| `GET /csv/aum/<id>.csv` | Merged AUM history (`date,aum,source`) |
| `GET /api/types.json` | Fund type codes and labels |
| `GET /api/benchmarks.json` | Metadata, date range, and latest value for all comparison series (stock/fund indices, gold, BTC, ETH, BI-Rate, a bank deposit, and IDR FX rates) |
| `GET /api/benchmarks/<id>.json` | Full daily series (`{ date, value }`, oldest first) for one benchmark, asset, rate, or currency |
| `GET /fund-ids.json` | Map of retired fund IDs to their replacement IDs |

**Conventions:** returns and ratios are decimals (`0.05` = 5%), dates are ISO `YYYY-MM-DD`, missing values are `null` or `[]`, and retired fund IDs redirect (`301`) to the live fund.

## Run Locally

Requires **Node.js 22.23.4+** (`.node-version` pins Node 24 for CI and deployment). Scrapers have zero npm dependencies except `pdfjs-dist` for reading prospectus PDFs.

```bash
npm ci
npm run dev      # Local dev server at http://localhost:4321
npm run build    # Build static site to dist/ and run output checks
npm run preview  # Preview dist/ locally, without the Worker
npm test         # Compile i18n messages and run all unit tests
npm run test:e2e # Browser tests of dist/ (Playwright), after a build; once before: npx playwright install chromium
```

## Updating the Data

GitHub Actions ([`.github/workflows/scrape.yml`](.github/workflows/scrape.yml)) runs automatically every day at **22:17 UTC (05:17 WIB)**. `scripts/decide-sources.sh` picks which scrapers run on a given day, rebuilds `data/funds.csv` with `npm run link`, and commits any changes to `data/`.

A scheduled run in which every step succeeds reports to PagePatrol, the site owner's own app for errors and analytics ([`scripts/report-run.js`](scripts/report-run.js)). When no report comes for 37 hours, PagePatrol sends one email. So one missed or failed day gives an email, and a run that GitHub starts some hours late does not. A run started by hand does not count, but a scheduled run that you start again does.

Every pull request to `main`, and every merge, runs the lint, the format check, the tests, a full build and the browser tests ([`.github/workflows/check.yml`](.github/workflows/check.yml)).

You can also run any scraper locally:

```bash
npm run scrape:bibit               # Bibit funds, NAV, AUM, documents
npm run scrape:bareksa:nav         # Bareksa recent daily NAV (no login needed)
npm run scrape:bareksa:profiles    # Bareksa fund pages (fees, minimums, custodian)
npm run scrape:bareksa             # Bareksa full fund list, AUM, units, allocation
npm run scrape:makmur              # Makmur fund pages
npm run scrape:prospectus          # Operating expenses from Bareksa prospectus PDFs
npm run scrape:prospectus:managers # Operating expenses from managers' websites
npm run scrape:benchmarks          # IDX & Bareksa benchmark indices
npm run scrape:assets              # Gold (USD/oz and IDR/gram), Bitcoin (USD), Ethereum (USD)
npm run scrape:macro               # Bank Indonesia FX rates (USD, SGD, GBP, EUR, CHF, MYR), BI-Rate, inflation (deposit rates: only home-fetcher)
npm run scrape:ojk                 # OJK monthly fund statistics
npm run link                       # Rebuild data/funds.csv and data/fund-ids.csv
```

**Manual tasks:**
- **Kontan, OJK (fund statistics and SBDK), PHEI & Bank Indonesia** block GitHub runners. A small container at home runs `scripts/home-fetch.sh` (using the `home-fetcher` binary from the `datatins-scraper` repository) and pushes their data: Bank Indonesia on every working day, all of them once a month. The daily run on GitHub fails when the stored exchange rates are more than 14 days old, so it shows when the container stops.
- **Manulife's prospectuses** are blocked for GitHub runners too. `scripts/home-refresh.sh` refreshes them with Kontan and OJK, or run `npm run scrape:prospectus:managers -- --manager=manulife` from a home connection.
- **Full Bareksa NAV history** (beyond 1 year) requires a logged-in browser tab via `npm run sync:bareksa-nav`.

## Deployment

The site deploys automatically on **Cloudflare Workers Builds** from `main`:

- **Build command:** `npm run cf:package` (builds `dist/`, then prepares it and the Worker in `.cloudflare/output/v1/`)
- **Deploy command:** `npm run cf:deploy` (uploads that folder with the [`cf` CLI](https://developers.cloudflare.com/cf/))
- **Rollback:** a revert to a commit with `wrangler.toml` also needs the old commands in Workers Builds: `npm run build` and `npx wrangler deploy`
- **Config:** [`scripts/package-worker.js`](scripts/package-worker.js) (serves static assets from `dist/`, with a small Worker in `src/worker.js` for locale routing, retired fund redirects, and on-demand per-fund CSVs)
- **Build secret:** `OOOPS_UPLOAD_TOKEN`, for production builds only (see [Error Reports](#error-reports))

## Error Reports

Errors in the browser are sent to PagePatrol, the site owner's own app at `patrol.risanb.com`. This happens only on `reksadana.datatins.com`; the client stays off on localhost and preview sites. [`src/lib/error-client.js`](src/lib/error-client.js) starts it. PagePatrol also counts the visits, with the script in [`src/layouts/Base.astro`](src/layouts/Base.astro).

A report holds the error and its stack, the errors or simple values that caused it, the page address without the query or hash, the browser name, the screen and window size, and up to 15 recent steps on the page: paths visited, the kind of control clicked (such as `button`), failed requests, and that a console warning or error happened. The steps never hold typed text, page text, or the search and filters in the address.

Errors of the Worker go there too, from [`src/lib/worker-errors.js`](src/lib/worker-errors.js), and only when a visitor opened `reksadana.datatins.com`. That includes a failed read of the fund data, which a visitor sees as error 502.

**Source maps** turn the minified stack of a report back into file names and lines. `npm run build` makes them for the browser code, and [`scripts/upload-source-maps.js`](scripts/upload-source-maps.js) then:

1. Uploads them to PagePatrol, only in a Workers Builds run on `main` that has the secret `OOOPS_UPLOAD_TOKEN`. The secret keeps the name of the app that PagePatrol replaced. Create a new token under **Sites** in PagePatrol. Set it for the production build only: preview builds run code from any branch, so they must not have it. If the upload fails, the build prints a warning and goes on.
2. Deletes every `.map` file from `dist/`, in every build. The build fails if one is left, because maps are not public.

**Updating the PagePatrol files.** Do not edit `src/lib/vendor/pagepatrol`. Write the files again from a clean checkout of PagePatrol, in its folder `client`, then run `npm test` here:

```bash
npm run export -- https://patrol.risanb.com /path/to/reksadana-id/src/lib/vendor/pagepatrol
```

## Sources & Credits

This project is independent, not affiliated with any data provider, and **not financial advice**. Always read a fund's official prospectus before investing. Some buy links on the site display referral codes configured in `src/lib/referrals.js`.

| Source | Data |
|---|---|
| [Bibit](https://app.bibit.id/) | Public fund list, daily NAV, AUM, fees, dividends, and documents |
| [Bareksa](https://www.bareksa.com/) | Fund profiles, historical NAV, monthly AUM/units/allocation, IDX & category indices, prospectus links |
| [Kontan](https://pusatdata.kontan.co.id/reksadana) | Rolling 12-month daily NAV |
| [Makmur](https://www.makmur.id/) | Public fund pages (prices, returns, holdings, documents) |
| [Bank Indonesia](https://www.bi.go.id/) | JISDOR (USD/IDR), Kurs Transaksi BI (SGD, GBP, EUR, CHF, MYR), BI-Rate, CPI inflation, average deposit rates (SEKI table I.28). We calculate `deposito` from the 1-month rates, after 20% tax |
| [OJK](https://reksadana.ojk.go.id/) | Official monthly AUM and units (*Statistik NAB Reksa Dana*) |
| [Yahoo Finance](https://finance.yahoo.com/) | Daily COMEX gold futures (`GC=F`) |
| [nbp.pl](https://api.nbp.pl/en.html) | Daily gold price in zloty and its dollar rate. We calculate `gold-idr` from them and JISDOR: `gold-idr.txt` next to it has the source, the change and the date of the data. Its terms of use ask for all three, and do not allow the bank's full name or logo |
| [Coinbase](https://www.coinbase.com/) | Daily UTC closing prices for Bitcoin (`BTC-USD`) and Ethereum (`ETH-USD`) |

### Shared design

This site, [saham-id](https://github.com/risan/saham-id) and [fx](https://github.com/risan/fx) have one design. These files are the same in all three, so change them in all three:

- `src/styles/global.css`: colors, type, spacing and controls.
- `src/styles/grid.css`: the explorer, from its sticky toolbar and table head to the cards on a phone.
- `src/lib/use-grid.js`, `src/lib/sparkline-geometry.js` and `src/lib/chart-tools.js`, and `scripts/sitemap.js`.
- `playwright.config.js`, `e2e/fixtures.js` and `e2e/grid.spec.js`: the browser tests that the three have in common.
- `GridIntro.vue`, `StatStrip.vue`, `SegFilter.vue`, `SortPicker.vue`, `GridSelect.vue`, `GridPager.vue`, `SortButton.vue` and `Sparkline.vue` in `src/components`.

`CompareBar.vue` is the same here and in saham-id.

`npm run lint` runs Oxlint. `npm run format` runs Oxfmt on the components, `src/styles/grid.css`, and the newer files in `src/lib`.

Built with [Astro](https://astro.build/), [Vue](https://vuejs.org/), [TanStack Table](https://tanstack.com/table), [Reka UI](https://reka-ui.com/), [Tailwind CSS](https://tailwindcss.com/) (utilities only), [Fuse.js](https://www.fusejs.io/), [Paraglide JS](https://inlang.com/m/gerre34r/library-inlang-paraglideJs), [uPlot](https://github.com/leeoniya/uPlot), [fflate](https://github.com/101arrowz/fflate), [Lucide](https://lucide.dev/), and [Fontsource](https://fontsource.org/) (Schibsted Grotesk & Fragment Mono).
