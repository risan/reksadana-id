import { fetchJson } from './fetcher.js';

export const manager = 'Manulife Aset Manajemen Indonesia, PT';

const SITE = 'https://www.manulifeim.co.id';
const FUNDS_URL = `${SITE}/informasi/dokumen/_jcr_content/root/responsivegrid_641029165/funddocuments.resources-filters.html`;

// The files that are not named after the umbrella's code. The code of Manulife Dana Campuran II is "MDC".
const FILE_CODES = { MDC: 'MDC_II' };

// The site answers with every share class and the kinds of documents it has. The address of a prospectus is made of
// the umbrella's code, and one file covers all the classes of an umbrella. The site blocks some networks (Akamai).
// Its servers do not all give the same answer: some have every fund under `all`, others split them in `retail` and `insto`.
export const parseDocuments = (response) => (response.all ? [response.all] : [response.retail, response.insto])
  .flatMap((funds) => JSON.parse(funds))
  .filter((fund) => fund.documents?.latest?.some((document) => document.aemKey === 'prospectus'))
  .map((fund) => ({ name: fund.fundName, url: `${SITE}/content/dam/wam/id/id/funds/prospectus/${FILE_CODES[fund.fundUmbrellaCode] ?? fund.fundUmbrellaCode}-prospectus.pdf` }));

export const listDocuments = async () => parseDocuments(await fetchJson(FUNDS_URL));
