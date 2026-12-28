export const manager = 'Sinarmas Asset Management, PT';

const FILES_URL = 'https://sam-prod.oss-ap-southeast-5.aliyuncs.com/document/prospectus';

// The site gives its fund list only to its own pages, by request ids that change with each new build of the site. Since
// December 2026 that list also fails for visitors. The files have a fixed address with the manager's number of the fund,
// so the numbers are kept here. To add a fund, take the number from the address of the prospectus on its page.
const FUNDS = [
  ['002', 'Simas Satu'],
  ['005', 'Danamas Pasti'],
  ['007', 'Danamas Dollar'],
  ['008', 'Danamas Stabil'],
  ['009', 'Danamas Fleksi'],
  ['014', 'Danamas Rupiah Plus'],
  ['020', 'Simas Danamas Saham'],
  ['021', 'Simas Danamas Instrumen Negara'],
  ['049', 'Simas Satu Prima'],
  ['050', 'Simas Saham Unggulan'],
  ['106', 'Simas Syariah Berkembang'],
  ['107', 'Simas Syariah Unggulan'],
  ['108', 'Simas Saham Bertumbuh'],
  ['132', 'Simas Saham Maksima'],
  ['150', 'Simas Syariah Pendapatan Tetap'],
  ['174', 'Simas Balance Syariah'],
  ['178', 'Simas Sri Kehati'],
  ['183', 'Simas ETF IDX30'],
  ['200', 'Simas ETF JII'],
  ['241', 'Simas Pendapatan Optima'],
];

export const listDocuments = async () => FUNDS.map(([number, name]) => ({ name, url: `${FILES_URL}/fund_${number}.pdf` }));
