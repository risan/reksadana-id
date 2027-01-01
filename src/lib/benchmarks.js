import { computeReturns, daysBetween, indexAtOrBefore } from './series.js';

// The terms of its source ask for a note with its date wherever it is shown.
export const GOLD_ID = 'gold-idr';
export const DEPOSIT_ID = 'deposito';

// The series a fund is usually compared with, by its type. A global or USD fund has no suitable series here:
// they are all in rupiah and track the Indonesian market.
export function suggestBenchmarkIds({ type, currency, sharia }) {
  if (currency === 'USD' || type === 'Reksadana Global') {
    return [];
  }

  switch (type) {
    case 'Pasar Uang':
      return ['bareksa-money-market', 'bi-rate'];
    case 'Obligasi':
    case 'Terproteksi':
      return ['bareksa-fixed-income', 'djppr-sun-10y'];
    case 'Saham':
      return sharia ? ['ihsg', 'jii', 'bareksa-equity'] : ['ihsg', 'bareksa-equity'];
    case 'Campuran':
      return ['bareksa-balanced', 'ihsg'];
    default:
      return [];
  }
}

// A series as of a date: the figures a fund page compares with the fund's own. An index gets its returns over
// the periods computeReturns knows, ending on the last day on or before `endDate`, so they line up with the
// fund's. A rate (the BI-Rate or a bond benchmark yield) has no return, only the value in force on that day.
export function benchmarkAt(series, endDate, startDate = '') {
  const endIndex = indexAtOrBefore(series.points, endDate);

  if (endIndex < 0) {
    return null;
  }

  const entry = { id: series.id, kind: series.kind, end_date: series.points[endIndex].date, value: series.points[endIndex].value };

  if (series.kind === 'rate') {
    return { ...entry, returns: null };
  }

  // The index is measured over the fund's own window: from the day the fund's history starts, "all" is the same stretch.
  const firstIndex = Math.max(0, indexAtOrBefore(series.points, startDate));

  return { ...entry, returns: computeReturns({ points: series.points.slice(firstIndex), primary: 'benchmark' }, endDate) };
}

// The latest DJPPR benchmark yields, grouped by bond type in the order shown on the compare page.
const BOND_CODES = ['sun', 'sbsn'];

export function bondYieldGroups(series) {
  const groups = [];

  for (const code of BOND_CODES) {
    const tenors = [];

    for (const item of series) {
      const match = item.id.match(new RegExp(`^djppr-${code}-(\\d+)y$`));

      if (item.kind !== 'rate' || match === null || item.points.length === 0) {
        continue;
      }

      const latest = item.points.at(-1);

      tenors.push({ tenor: Number(match[1]), value: latest.value, date: latest.date });
    }

    if (tenors.length > 0) {
      groups.push({ code, tenors: tenors.sort((a, b) => a.tenor - b.tenor) });
    }
  }

  return groups;
}

// A series that stops more than this many days before a date has nothing to say about that date.
const MAX_LEVEL_GAP_DAYS = 7;

// The level of a series on a date, or -1 when it has none close enough.
function levelIndexOn(levels, date) {
  const index = indexAtOrBefore(levels, date);

  return index >= 0 && daysBetween(levels[index].date, date) <= MAX_LEVEL_GAP_DAYS ? index : -1;
}

// An index drawn over a fund's NAV chart: for each fund point from `startIndex` on, the index's level on that day
// scaled to start at the fund's NAV at the start, so the two lines show the same growth from the same point.
// Null before the start, and wherever the index has no level.
export function rebaseBenchmark(fundPoints, levels, startIndex) {
  const start = fundPoints[startIndex];
  const startLevelIndex = levelIndexOn(levels, start.date);

  if (startLevelIndex < 0) {
    return fundPoints.map(() => null);
  }

  const scale = start.value / levels[startLevelIndex].value;

  return fundPoints.map((point, index) => {
    const levelIndex = index < startIndex ? -1 : levelIndexOn(levels, point.date);

    return levelIndex < 0 ? null : levels[levelIndex].value * scale;
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Since this day, banks keep 20% of the interest as tax (PP 131/2000). Before it, the tax was another one.
const DEPOSIT_FIRST_DATE = '2001-01-01';
const DEPOSIT_TAX = 0.2;
// The rates come about two months late. A rate that is older than this says too little about today.
const MAX_MONTHS_AFTER_NEWEST_RATE = 3;

// What 100 rupiah becomes in a 1-month deposit that is renewed every month, on each day until `endDate`.
// `rates` are { month: '2026-10', percent: 5.33 }, a year's interest before tax, oldest first. Only the newest one also
// counts for later months, so a month that is missing before it is an error.
export function depositPoints(rates, endDate) {
  const percents = new Map(rates.map(({ month, percent }) => [month, percent]));
  const newest = rates.at(-1).month;
  const [newestYear, newestMonth] = newest.split('-').map(Number);
  const lastTime = Math.min(Date.parse(endDate), Date.UTC(newestYear, newestMonth + MAX_MONTHS_AFTER_NEWEST_RATE, 0));
  const points = [];
  let level = 100;
  let deposited = level;
  let percent = 0;

  for (let time = Date.parse(DEPOSIT_FIRST_DATE); time <= lastTime; time += DAY_MS) {
    const date = new Date(time).toISOString().slice(0, 10);

    if (date.endsWith('-01')) {
      deposited = level;
      percent = percents.get(date.slice(0, 7) > newest ? newest : date.slice(0, 7));

      if (!(percent > 0)) {
        throw new Error(`No deposit rate for ${date.slice(0, 7)}`);
      }
    }

    points.push({ date, value: Number(level.toFixed(4)) });
    level += (deposited * (percent / 100) * (1 - DEPOSIT_TAX)) / 365;
  }

  return points;
}

const INFLATION_YEARS = { '1y': 1, '3y': 3, '5y': 5, '10y': 10 };

const monthNumber = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

// How much prices changed over the years before a date. `months` are { month: '2026-11', percent: 3.01 }, oldest first,
// and each percent compares with the same month a year earlier. So a chain of them, one per year, gives the change over
// whole years, and nothing gives a shorter period. It ends at the month before the one of the date. In the first days
// of a month that figure is not out yet, and only then the one before it counts.
export function inflationAt(months, endDate) {
  const percents = new Map(months.map(({ month, percent }) => [monthNumber(month), percent]));
  const wanted = monthNumber(endDate) - 1;
  const newest = monthNumber(months.at(-1).month);
  const last = newest === wanted - 1 ? newest : wanted;

  if (!percents.has(last)) {
    return null;
  }

  const changeOver = (years) => {
    const chain = Array.from({ length: years }, (_, year) => percents.get(last - 12 * year));

    return chain.includes(undefined) ? null : chain.reduce((level, percent) => level * (1 + percent / 100), 1) - 1;
  };

  return {
    month: months.find(({ month }) => monthNumber(month) === last).month,
    changes: Object.fromEntries(Object.entries(INFLATION_YEARS).map(([period, years]) => [period, changeOver(years)])),
  };
}
