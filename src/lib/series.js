// Runs both at build time and in the browser, so it must not import Node modules.
// Every function takes a fund in the shape of /api/funds/<symbol>.json.
import { agreeAtPrecision, precisionOf } from './precision.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export const RETURN_PERIODS = ['1d', '1m', '3m', 'ytd', '1y', '3y', '5y', '10y', 'all'];

export const SOURCE_LABELS = {
  bibit: 'Bibit',
  bareksa: 'Bareksa',
  kontan: 'Kontan',
};

function toTime(date) {
  return Date.parse(`${date}T00:00:00Z`);
}

function toDate(time) {
  return new Date(time).toISOString().slice(0, 10);
}

function cleanPoints(rows, key, source, currency) {
  return rows
    .filter((row) => row[key] !== null && row[key] !== undefined && row[key] > 0)
    .map((row) => ({ date: row.date, value: row[key], source, ...(currency !== undefined && { currency }) }));
}

function monthlyNavFromBareksa(fund) {
  const unitsByDate = new Map(fund.bareksa.units.map((row) => [row.date, row.units]));
  // Bareksa reports a USD fund's AUM in both currencies; divide the one that matches the fund's NAV.
  const aumKey = fundCurrency(fund) === 'USD' ? 'aum_usd' : 'aum_idr';

  return fund.bareksa.aum
    .filter((row) => row[aumKey] > 0 && unitsByDate.get(row.date) > 0)
    .map((row) => ({ date: row.date, value: row[aumKey] / unitsByDate.get(row.date), source: 'bareksa-monthly' }));
}

// Which sources the history uses, each with its first and last date, from the points left after clean-up.
function sourceRuns(points) {
  const runs = new Map();

  for (const point of points) {
    const run = runs.get(point.source);

    if (run) {
      run.to = point.date;
    } else {
      runs.set(point.source, { source: point.source, from: point.date, to: point.date });
    }
  }

  return [...runs.values()];
}

export function daysBetween(fromDate, toDateText) {
  return (toTime(toDateText) - toTime(fromDate)) / DAY_MS;
}

// Consecutive NAVs further apart than this (a long weekend plus a holiday) are a gap in the history.
const NEXT_DAY_MAX_DAYS = 7;

function areNeighbours(earlier, later) {
  return daysBetween(earlier.date, later.date) <= NEXT_DAY_MAX_DAYS;
}

const SPIKE_MOVE = 0.15;
const SPIKE_RETURN = 0.05;
const MAX_EXCURSION_ROWS = 10;

// How many rows from `start` on are an excursion: every one of them far from the NAV before it, followed by a
// return to within a few percent of that NAV. Zero when they are not, or when a gap hides the days between.
function excursionLength(points, start, before) {
  if (!areNeighbours(before, points[start])) {
    return 0;
  }

  for (let length = 1; length <= MAX_EXCURSION_ROWS; length++) {
    const member = points[start + length - 1];
    const next = points[start + length];

    if (Math.abs(member.value / before.value - 1) <= SPIKE_MOVE || !next || !areNeighbours(member, next)) {
      return 0;
    }

    if (Math.abs(next.value / before.value - 1) < SPIKE_RETURN) {
      return length;
    }
  }

  return 0;
}

// A few rows far from both sides, while the NAV on either side agrees, are a source error and not a market move:
// one wrong day, or a stretch of days in which a source served another fund's NAV.
// Across a gap in the history nothing is known about the days between, so nothing is dropped there.
export function dropSpikes(points) {
  const kept = [];
  let index = 0;

  while (index < points.length) {
    const length = kept.length > 0 ? excursionLength(points, index, kept.at(-1)) : 0;

    if (length > 0) {
      index += length;
    } else {
      kept.push(points[index]);
      index++;
    }
  }

  return kept;
}

const FROZEN_AFTER_DAYS = 31;

// Two NAVs of one source are the same only when they are equal. From two sources they are the same when they agree
// at the coarser source's precision, which is the most decimals that source shows anywhere in the series: a Bibit
// NAV of 1.0500 is stored as 1.05 and is still a four-decimal NAV.
function isSameNav(a, b, precisions) {
  if (a.source === b.source) {
    return a.value === b.value;
  }

  return agreeAtPrecision(a.value, b.value, Math.min(precisions[a.source], precisions[b.source]));
}

// The date the series' final value first appeared, counting only the unbroken run at its end.
function startOfFinalRun(points, precisions) {
  let index = points.length - 1;

  while (index > 0 && isSameNav(points[index - 1], points.at(-1), precisions)) {
    index--;
  }

  return points[index].date;
}

// Some sources keep listing a closed fund's last NAV every day. A real fund's NAV changes within a month,
// so a NAV unchanged for longer means the fund stopped when that NAV first appeared. Another source can
// show it earlier, as long as the chosen history has no other value after that date.
// Returns the point the history ends on, or null.
function frozenEnd(points, sourceLists, precisions) {
  if (points.length < 2) {
    return null;
  }

  const finalPoint = points.at(-1);
  const lastChange = startOfFinalRun(points, precisions);

  if (daysBetween(lastChange, points.at(-1).date) <= FROZEN_AFTER_DAYS) {
    return null;
  }

  const candidates = [points.find((point) => point.date === lastChange)];

  for (const list of sourceLists) {
    if (list.length === 0 || !isSameNav(list.at(-1), finalPoint, precisions)) {
      continue;
    }

    const start = startOfFinalRun(list, precisions);

    if (points.every((point) => point.date < start || isSameNav(point, finalPoint, precisions))) {
      candidates.push(list.find((point) => point.date === start));
    }
  }

  return candidates.sort((a, b) => a.date.localeCompare(b.date))[0];
}

const LARGE_MOVE = 0.2;

// Moves from one trading day to the next big enough that a reader should know: a real event or a source
// error. A change across a gap in the history is not a one-day move, so it is not listed.
export function largeMoves(points) {
  const moves = [];

  for (let index = 1; index < points.length; index++) {
    const change = points[index].value / points[index - 1].value - 1;

    if (Math.abs(change) > LARGE_MOVE && areNeighbours(points[index - 1], points[index])) {
      moves.push({ from: points[index - 1].date, date: points[index].date, change });
    }
  }

  return moves;
}

const SCALE_MISMATCH = 3;
const NEXT_DAY_MISMATCH = 0.2;

// Newer rows from another source join only if they continue the history: the same scale (a match to the
// wrong fund or unit is off by far more), and no jump over 20% from a NAV a few days earlier.
function continues(lastPoint, firstNewPoint) {
  const ratio = firstNewPoint.value / lastPoint.value;

  if (ratio > SCALE_MISMATCH || ratio < 1 / SCALE_MISMATCH) {
    return false;
  }

  return !areNeighbours(lastPoint, firstNewPoint) || Math.abs(ratio - 1) <= NEXT_DAY_MISMATCH;
}

const OVERLAP_TOLERANCE = 0.005;
const OVERLAP_AGREEING_SHARE = 0.95;

// Two sources agree when they share days and almost all of them carry the same NAV. Sources that never
// overlap cannot show they are the same fund on the same scale, so they do not agree.
function agreeOnOverlap(base, other) {
  const baseByDate = new Map(base.map((point) => [point.date, point.value]));
  const shared = other.filter((point) => baseByDate.has(point.date));
  const agreeing = shared.filter((point) => Math.abs(point.value / baseByDate.get(point.date) - 1) <= OVERLAP_TOLERANCE);

  return shared.length > 0 && agreeing.length / shared.length >= OVERLAP_AGREEING_SHARE;
}

const LONG_GAP_DAYS = 365;

// After a gap of over a year a similar-looking value proves nothing (a source can carry another fund's NAV),
// so a newer source joins only if it also agrees with the history where the two overlap.
function isVouchedAcrossGap(base, other, firstNewPoint) {
  return daysBetween(base.at(-1).date, firstNewPoint.date) <= LONG_GAP_DAYS || agreeOnOverlap(base, other);
}

const LAG_MIN_CHANGES = 5;
const LAG_DOMINANCE = 3;

// Kontan stamps some funds' NAV with the next trading day's date. The tell is a NAV that equals the
// reference's NAV of the previous Kontan row's date, far more often than the NAV of its own date.
function lagsBehind(kontan, reference, precisions) {
  const referenceByDate = new Map(reference.map((point) => [point.date, point]));
  let sameDay = 0;
  let nextDay = 0;

  for (let index = 1; index < kontan.length; index++) {
    if (kontan[index].value === kontan[index - 1].value) {
      continue;
    }

    const sameDayPoint = referenceByDate.get(kontan[index].date);
    const previousDayPoint = referenceByDate.get(kontan[index - 1].date);

    if (sameDayPoint && isSameNav(sameDayPoint, kontan[index], precisions)) {
      sameDay++;
    }

    if (previousDayPoint && isSameNav(previousDayPoint, kontan[index], precisions)) {
      nextDay++;
    }
  }

  return sameDay + nextDay >= LAG_MIN_CHANGES && nextDay > sameDay * LAG_DOMINANCE;
}

// Every NAV moves back to the date of the row before it. The first row is dropped: its own day is unknown.
function alignKontan(kontan, reference, precisions) {
  if (!lagsBehind(kontan, reference, precisions)) {
    return kontan;
  }

  return kontan.slice(1).map((point, index) => ({ ...point, date: kontan[index].date }));
}

// The canonical currency of data/funds.csv: 'IDR', 'USD', or null when no source says.
export function fundCurrency(fund) {
  return fund.fund?.currency || null;
}

// Older days from the other sources, which join the primary history only where the two agree and the join continues.
function olderPoints(base, primary, sources) {
  const olderByDate = new Map();

  for (const name of ['bibit', 'bareksa', 'kontan']) {
    const older = sources[name].filter((point) => point.date < base[0].date);

    if (name === primary || older.length === 0 || !agreeOnOverlap(base, sources[name]) || !continues(older.at(-1), base[0])) {
      continue;
    }

    for (const point of older) {
      if (!olderByDate.has(point.date)) {
        olderByDate.set(point.date, point);
      }
    }
  }

  return [...olderByDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const SHARE_CLASS = /\bkelas\b/i;

// Sources fill a share class launched later with another class's figures from before the launch.
function classLaunchDate(fund) {
  return SHARE_CLASS.test(fund.fund?.name ?? '') ? fund.fund.launch_date ?? '' : '';
}

const since = (points, date) => points.filter((point) => point.date >= date);

// Bibit only gives a daily history (with nav_adjusted) for funds you can buy in its app. For the others it
// has one row per scrape, so a longer daily source wins, and the other sources extend it on both ends:
// newer rows always, older rows when they agree with the primary history where they overlap.
export function pickNavHistory(fund) {
  const launchDate = classLaunchDate(fund);
  const bibitRows = since(fund.nav ?? [], launchDate);
  // Only Bibit's chart fills nav_adjusted, so it tells a daily history from one row per scrape.
  const chartEnd = bibitRows.findLast((row) => row.nav_adjusted !== null)?.date;
  const sources = {
    bibit: cleanPoints(bibitRows, 'nav', 'bibit'),
    bareksa: since(cleanPoints(fund.bareksa?.nav ?? [], 'nav', 'bareksa'), launchDate),
  };

  const rawKontan = cleanPoints(fund.kontan?.nav ?? [], 'nav', 'kontan');
  const precisions = Object.fromEntries(Object.entries({ ...sources, kontan: rawKontan }).map(([name, points]) => [name, precisionOf(points.map((point) => point.value))]));

  sources.kontan = since(alignKontan(rawKontan, [...sources.bibit, ...sources.bareksa], precisions), launchDate);

  // A monthly row is dated at the start of its month, so it counts from the launch month.
  const monthly = fund.bareksa ? since(monthlyNavFromBareksa(fund), launchDate.slice(0, 7)) : [];
  let primary = null;

  if (chartEnd !== undefined && sources.bibit.length > 1) {
    primary = 'bibit';
  } else if (sources.bareksa.length > 1) {
    primary = 'bareksa';
  } else if (sources.kontan.length > 1) {
    primary = 'kontan';
  } else if (monthly.length > 1) {
    primary = 'bareksa-monthly';
    sources['bareksa-monthly'] = monthly;
    precisions['bareksa-monthly'] = precisionOf(monthly.map((point) => point.value));
  } else if (sources.bibit.length > 0) {
    primary = 'bibit';
  }

  if (primary === null) {
    return { points: [], primary: null, primaryFrom: null, used: [], droppedSpikes: 0, frozenSince: null };
  }

  // The rows Bibit's chart does not reach (NAVs saved from its fund list) are single days, so the other sources
  // fill the days between the end of the chart and them.
  const isAfterChart = (point) => primary === 'bibit' && chartEnd !== undefined && point.date > chartEnd;
  const base = sources[primary].filter((point) => !isAfterChart(point));
  const baseEnd = base.at(-1);
  const newerByDate = new Map(sources[primary].filter(isAfterChart).map((point) => [point.date, point]));

  // Every source may fill days after the primary history ends; on a date two sources share, the first wins, so the
  // sources with four decimals come before Kontan's two.
  for (const name of ['bibit', 'bareksa', 'kontan']) {
    const newer = sources[name].filter((point) => point.date > baseEnd.date);

    if (name === primary || newer.length === 0 || !continues(baseEnd, newer[0]) || !isVouchedAcrossGap(base, sources[name], newer[0])) {
      continue;
    }

    for (const point of newer) {
      if (!newerByDate.has(point.date)) {
        newerByDate.set(point.date, point);
      }
    }
  }

  const points = [
    ...olderPoints(base, primary, sources),
    ...base,
    ...[...newerByDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
  ];
  const cleaned = dropSpikes(points);
  const end = frozenEnd(cleaned, Object.values(sources), precisions);
  const final = end ? [...cleaned.filter((point) => point.date < end.date), end] : cleaned;

  return {
    points: final,
    primary,
    primaryFrom: base[0].date,
    used: sourceRuns(final),
    droppedSpikes: points.length - cleaned.length,
    frozenSince: end?.date ?? null,
  };
}

const UNIT_ERROR_RATIO = 10;

function isFarOff(value, reference) {
  const ratio = value / reference;

  return ratio > UNIT_ERROR_RATIO || ratio < 1 / UNIT_ERROR_RATIO;
}

const AUM_SPIKE_RATIO = 8;
const AUM_NEIGHBOURS_AGREE_RATIO = 3;
const ABSURD_AUM = 1e6;
const ABSURD_AUM_RATIO = 1000;

const isOffBy = (value, reference, factor) => value / reference > factor || value / reference < 1 / factor;

// A month that jumps far from both neighbours while the neighbours agree is a unit or class error (Bareksa has
// hundreds), and so is a figure under a million in a series that otherwise runs a thousand times higher.
function dropAumErrors(points) {
  const sortedValues = points.map((point) => point.value).sort((a, b) => a - b);
  const median = sortedValues[sortedValues.length >> 1];

  return points.filter((point, index) => {
    const previous = points[index - 1];
    const next = points[index + 1];

    if (point.value < ABSURD_AUM && median >= point.value * ABSURD_AUM_RATIO) {
      return false;
    }

    return !(previous && next
      && isOffBy(point.value, previous.value, AUM_SPIKE_RATIO)
      && isOffBy(point.value, next.value, AUM_SPIKE_RATIO)
      && !isOffBy(next.value, previous.value, AUM_NEIGHBOURS_AGREE_RATIO));
  });
}

// Some Bibit AUM figures are in the wrong unit: a USD fund in rupiah, a figure 1,000 times too big, or the
// NAV in place of the AUM. Bareksa's figure for the same month catches those; smaller differences are real.
function hasUnitError(bibitPoint, bareksaByMonth) {
  const sameMonth = bareksaByMonth.get(bibitPoint.date.slice(0, 7));

  return sameMonth !== undefined && isFarOff(bibitPoint.value, sameMonth);
}

// How far Bibit's figure may be from OJK's and still be the class's own: Bibit rounds some to three digits.
const OWN_CLASS_TOLERANCE = 0.005;

// A share class's size is OJK's own figure for it in every month OJK covers, one figure a month. Bibit often
// gives a class the AUM of the whole fund, so outside those months Bareksa gives the figure, and Bibit's counts
// only where it matched OJK's in the nearest month that both have.
function classAumPoints(ojk, bibit, bareksa) {
  const byMonth = (points) => new Map(points.map((point) => [point.date.slice(0, 7), point]));
  const ojkByMonth = byMonth(ojk);
  const bibitByMonth = byMonth(bibit);
  const shared = [...bibitByMonth.values()].filter((point) => ojkByMonth.has(point.date.slice(0, 7)));
  const isOwn = (point) => point === undefined || Math.abs(point.value - ojkByMonth.get(point.date.slice(0, 7)).value) <= point.value * OWN_CLASS_TOLERANCE;
  const isOwnBefore = isOwn(shared[0]);
  const isOwnAfter = isOwn(shared.at(-1));
  const trusted = [...bibitByMonth].filter(([month]) => (month < ojk[0]?.date.slice(0, 7) ? isOwnBefore : isOwnAfter));
  const merged = new Map([...trusted, ...byMonth(bareksa), ...ojkByMonth]);

  return [...merged.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Bibit sometimes stops updating a fund's AUM before Bareksa does. The Bibit history stays the better series, so
// the Bareksa months after its last one are appended; a first month more than tenfold off that last figure is a
// unit error and is not trusted for the gap, unless it is a rise that the month after confirms. A fall is never
// accepted: a tiny figure after a closed fund's last one is a leftover.
function extendAumWithBareksa(bibit, bareksa) {
  if (bibit.length === 0 || bareksa.length === 0) {
    return bibit;
  }

  const last = bibit.at(-1);
  const newer = bareksa.filter((point) => point.date > last.date);

  if (newer.length === 0) {
    return bibit;
  }

  const [first, second] = newer;
  const isConfirmedRise = first.value > Math.max(last.value, ABSURD_AUM) && second !== undefined && !isOffBy(second.value, first.value, AUM_NEIGHBOURS_AGREE_RATIO);

  return !isFarOff(first.value, last.value) || isConfirmedRise ? [...bibit, ...newer] : bibit;
}

// Bareksa can take a dollar fund for a rupiah fund. Then its rupiah column holds the dollars that Bibit has, as the
// newest month of both shows.
function hasDollarsAsRupiah(fund) {
  const bibitByMonth = new Map((fund.aum ?? []).map((row) => [row.date.slice(0, 7), row.aum]));
  const newest = fund.bareksa?.aum?.findLast((row) => row.aum_idr > 0 && bibitByMonth.get(row.date.slice(0, 7)) > 0);

  return newest !== undefined && Math.abs(bibitByMonth.get(newest.date.slice(0, 7)) / newest.aum_idr - 1) < 0.01;
}

// Every point knows its currency: Bareksa's column names it, and Bibit's figure is in the currency of the fund
// (null when no source states it, which the pages then show without a currency).
export function pickAumHistory(fund) {
  const isUsd = fundCurrency(fund) === 'USD';
  const currency = isUsd ? 'USD' : 'IDR';
  const launchMonth = classLaunchDate(fund).slice(0, 7);
  const bareksa = since(dropAumErrors(cleanPoints(fund.bareksa?.aum ?? [], isUsd && !hasDollarsAsRupiah(fund) ? 'aum_usd' : 'aum_idr', 'bareksa', currency)), launchMonth);
  const bibitAll = since(dropAumErrors(cleanPoints(fund.aum ?? [], 'aum', 'bibit', fundCurrency(fund))), launchMonth);

  if (fund.ojk && SHARE_CLASS.test(`${fund.fund?.name} ${fund.ojk.name}`)) {
    // A month without an exchange rate has no dollar figure. A zero is a real one.
    const ojk = since(fund.ojk.months
      .map((month) => ({ date: `${month.month}-01`, value: isUsd ? month.aum_usd : month.aum, source: 'ojk', currency }))
      .filter((point) => point.value !== undefined), launchMonth);
    const points = classAumPoints(ojk, bibitAll, bareksa);

    return { points, source: points.at(-1)?.source ?? null };
  }

  const bareksaByMonth = new Map(bareksa.map((point) => [point.date.slice(0, 7), point.value]));
  const bibit = bibitAll.filter((point) => !hasUnitError(point, bareksaByMonth));
  const latestIsWrong = bibitAll.length > 0 && hasUnitError(bibitAll.at(-1), bareksaByMonth);

  if ((bibit.length > 1 && !latestIsWrong) || bareksa.length === 0) {
    const points = latestIsWrong ? bibit : extendAumWithBareksa(bibit, bareksa);

    return { points, source: points.length > 0 ? 'bibit' : null };
  }

  return { points: bareksa, source: 'bareksa' };
}

function shiftDate(date, { years = 0, months = 0, days = 0 }) {
  const [year, month, day] = date.split('-').map(Number);

  if (days) {
    return toDate(toTime(date) - days * DAY_MS);
  }

  const target = new Date(Date.UTC(year - years, month - 1 - months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();

  target.setUTCDate(Math.min(day, lastDay));

  return toDate(target.getTime());
}

export function periodStartDate(period, endDate) {
  switch (period) {
    case '1m':
      return shiftDate(endDate, { months: 1 });
    case '3m':
      return shiftDate(endDate, { months: 3 });
    case '6m':
      return shiftDate(endDate, { months: 6 });
    case 'ytd':
      return `${Number(endDate.slice(0, 4)) - 1}-12-31`;
    case '1y':
      return shiftDate(endDate, { years: 1 });
    case '3y':
      return shiftDate(endDate, { years: 3 });
    case '5y':
      return shiftDate(endDate, { years: 5 });
    case '10y':
      return shiftDate(endDate, { years: 10 });
    default:
      return null;
  }
}

// Index of the last point on or before the date, or -1.
export function indexAtOrBefore(points, date) {
  let low = 0;
  let high = points.length - 1;
  let found = -1;

  while (low <= high) {
    const middle = (low + high) >> 1;

    if (points[middle].date <= date) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  return found;
}

function maxDrawdown(points, fromIndex) {
  let peak = points[fromIndex].value;
  let worst = 0;

  for (let index = fromIndex; index < points.length; index++) {
    peak = Math.max(peak, points[index].value);
    worst = Math.min(worst, points[index].value / peak - 1);
  }

  return worst;
}

// A start point further than this from the period's start date means the history has a gap there.
export function maxStartGapDays(primary) {
  return primary === 'bareksa-monthly' ? 40 : 10;
}

// Index of the NAV a period is measured from, or -1 when the history does not cover the period's start.
// The returns table and the chart's range buttons both use it, so they never disagree.
// `endDate` measures the period back from that date instead of the history's last NAV; the caller cuts the history there.
export function periodStartIndex(history, period, endDate) {
  const { points, primary } = history;
  const end = points.at(-1);

  if (points.length < 2) {
    return -1;
  }

  if (period === 'all') {
    return 0;
  }

  if (period === '1d') {
    return areNeighbours(points.at(-2), end) ? points.length - 2 : -1;
  }

  const targetDate = periodStartDate(period, endDate ?? end.date);
  const index = indexAtOrBefore(points, targetDate);

  if (index < 0 || index >= points.length - 1 || daysBetween(points[index].date, targetDate) > maxStartGapDays(primary)) {
    return -1;
  }

  return index;
}

// Dividend dates are midnight in Jakarta (UTC+7), stored as UTC.
export function jakartaDate(isoTimestamp) {
  return new Date(new Date(isoTimestamp).getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// nav_adjusted over nav is constant within one Bibit download and steps up at an ex-date, by the payout
// as a share of the previous NAV. A later download re-anchors it, which always steps down, so only a
// small step up counts.
const STEP_MIN = 1 + 1e-6;
const DIVIDEND_FACTOR_MAX = 1.2;
const LISTED_MATCH_DAYS = 3;

// A payout reinvested on the ex-date buys payout / ex-date NAV more units per unit held.
function reinvestmentFactor(payout, exDateNav) {
  return 1 + payout / exDateNav;
}

function adjustmentSteps(rows) {
  const steps = [];

  for (let index = 1; index < rows.length; index++) {
    const previous = rows[index - 1];
    const row = rows[index];

    if (previous.nav_adjusted === null || row.nav_adjusted === null) {
      continue;
    }

    const step = row.nav_adjusted / row.nav / (previous.nav_adjusted / previous.nav);

    if (step > STEP_MIN && step < DIVIDEND_FACTOR_MAX) {
      steps.push({ date: row.date, factor: reinvestmentFactor(previous.nav * (step - 1), row.nav) });
    }
  }

  return steps;
}

// The dividends of a fund as { date, factor }, the date being the ex-date and the factor what one unit
// held before it is worth after it, once the payout is reinvested. Bibit lists only the latest five payouts,
// so older ones come from the nav_adjusted steps, and a listed payout fills in what the steps miss.
export function dividendEvents(fund, history) {
  const events = adjustmentSteps(since(fund.nav ?? [], classLaunchDate(fund)));

  for (const payout of fund.dividends ?? []) {
    const date = jakartaDate(payout.date);
    const isCovered = events.some((event) => Math.abs(daysBetween(event.date, date)) <= LISTED_MATCH_DAYS);
    const exDatePoint = history.points[indexAtOrBefore(history.points, date)];

    // A NAV from another day would reinvest at the wrong price, so a payout without its ex-date NAV is left out.
    if (isCovered || exDatePoint?.date !== date) {
      continue;
    }

    const factor = reinvestmentFactor(payout.value, exDatePoint.value);

    if (factor < DIVIDEND_FACTOR_MAX) {
      events.push({ date, factor });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date));
}

// The same history with every dividend reinvested on its ex-date, scaled like an adjusted close: it ends at
// the latest NAV and every earlier point is lowered by the dividends paid after it. Returns are ratios,
// so the scale does not change them. Dividends are known only from the primary history on, so older days
// from another source are left out: with them, a payout before that date would count as a loss.
export function withDividendsReinvested(history, events) {
  const growthAt = (date) => events.filter((event) => event.date <= date).reduce((growth, event) => growth * event.factor, 1);
  const latestGrowth = growthAt(history.points.at(-1)?.date);
  const points = history.points
    .filter((point) => point.date >= history.primaryFrom)
    .map((point) => ({ ...point, value: (point.value * growthAt(point.date)) / latestGrowth }));

  return { ...history, points };
}

const PERIOD_YEARS = { '1y': 1, '3y': 3, '5y': 5, '10y': 10 };

// Simple return, annualised return (CAGR), and max drawdown for each period, ending at the latest NAV,
// or at the last NAV on or before `endDate` when one is given.
export function computeReturns(fullHistory, endDate) {
  const history = endDate ? { ...fullHistory, points: fullHistory.points.slice(0, indexAtOrBefore(fullHistory.points, endDate) + 1) } : fullHistory;
  const { points } = history;
  const result = { simplereturn: {}, cagr: {}, maxdrawdown: {} };

  for (const period of RETURN_PERIODS) {
    const startIndex = periodStartIndex(history, period, endDate);

    if (startIndex < 0) {
      continue;
    }

    const start = points[startIndex];
    const end = points.at(-1);
    const simple = end.value / start.value - 1;
    const years = PERIOD_YEARS[period] ?? daysBetween(start.date, end.date) / 365.25;

    result.simplereturn[period] = simple;
    result.maxdrawdown[period] = maxDrawdown(points, startIndex);

    if (years >= 1) {
      result.cagr[period] = (1 + simple) ** (1 / years) - 1;
    }
  }

  return result;
}

// Evenly spaced samples of the last year, scaled to 0..100, for a sparkline.
export function sparkline(points, sampleCount = 40) {
  if (points.length < 2) {
    return null;
  }

  const endTime = toTime(points.at(-1).date);
  const startTime = toTime(shiftDate(points.at(-1).date, { years: 1 }));

  if (toTime(points[0].date) > startTime + 14 * DAY_MS) {
    return null;
  }

  const samples = [];

  for (let step = 0; step < sampleCount; step++) {
    const time = startTime + ((endTime - startTime) * step) / (sampleCount - 1);
    const index = indexAtOrBefore(points, toDate(time));

    samples.push(points[Math.max(index, 0)].value);
  }

  const low = Math.min(...samples);
  const high = Math.max(...samples);
  const span = high - low || 1;

  return samples.map((value) => Math.round(((value - low) / span) * 100));
}
