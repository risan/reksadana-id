// What the charts of the three sites share. This file is the same in saham-id, reksadana-id and fx: change all three together.
import uPlot from 'uplot';

const DAY_SECONDS = 24 * 60 * 60;
// A label closer than this to an edge of the plot would be cut off.
const EDGE_PIXELS = 20;

// The points are at midnight UTC. In the time zone of the reader, they could show as the day before.
export const utcDate = (seconds) => uPlot.tzDate(new Date(seconds * 1000), 'UTC');

// Over several years, one label per year. In a shorter span the months, one of them with its year, or the days when the
// labels are closer than a month.
export function dateTicks(locale) {
  const monthName = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });

  return (chart, ticks) => {
    const spanDays = (ticks.at(-1) - ticks[0]) / DAY_SECONDS;
    const stepDays = (ticks[1] - ticks[0]) / DAY_SECONDS;
    const plotWidth = chart.bbox.width / uPlot.pxRatio;
    const monthOf = (tick) => new Date(tick * 1000).getUTCMonth();
    // The ticks can miss January, for example with June and December. Then the first month of the year that they do have
    // carries the year.
    const yearMonth = Math.min(...ticks.map(monthOf));

    return ticks.map((tick) => {
      const position = chart.valToPos(tick, 'x');

      // Between two days there is no point to name.
      if (tick % DAY_SECONDS !== 0 || position < EDGE_PIXELS || plotWidth - position < EDGE_PIXELS) {
        return null;
      }

      const date = new Date(tick * 1000);
      const month = monthName.format(date);

      if (stepDays < 28) {
        return `${date.getUTCDate()} ${month}`;
      }

      const hasYear = monthOf(tick) === yearMonth;

      if (spanDays > 2 * 365) {
        if (!hasYear) {
          return null;
        }

        return yearMonth === 0 ? String(date.getUTCFullYear()) : `${month} ${date.getUTCFullYear()}`;
      }

      return hasYear ? `${month} ${date.getUTCFullYear()}` : month;
    });
  };
}

// For the cursor of a chart that zooms when the reader drags across it. A click that slips a little is not a drag. A
// finger moves the tooltip instead.
export const ZOOM_DRAG = { x: true, y: false, dist: 8, setScale: false };

// Zooms to the first and the last point in the selection. Two points are the least that make a line.
function zoomToPoints(chart, min, max) {
  const [times, ...series] = chart.data;
  const inside = times.filter(
    (time, index) => time >= min && time <= max && series.some((values) => (values[index] ?? null) !== null),
  );

  if (inside.length < 2) {
    return false;
  }

  chart.setScale('x', { min: inside[0], max: inside.at(-1) });

  return true;
}

// Shows the button after a zoom. The button, or a double click on the chart, calls `reset`, which draws the chosen range
// again. A chart that does more than scale gives its own `zoom`, which answers false when it cannot show the selection.
export function attachZoomReset(chart, button, reset, zoom = zoomToPoints) {
  button.hidden = true;
  button.onclick = () => {
    button.hidden = true;
    reset();
  };
  (chart.hooks.setSelect ??= []).push(() => {
    const { left, width } = chart.select;

    if (width === 0) {
      return;
    }

    chart.setSelect({ left: 0, top: 0, width: 0, height: 0 }, false);

    if (zoom(chart, chart.posToVal(left, 'x'), chart.posToVal(left + width, 'x'))) {
      button.hidden = false;
    }
  });
  chart.over.addEventListener('dblclick', () => button.onclick());
}
