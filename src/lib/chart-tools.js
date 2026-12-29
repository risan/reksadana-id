// What the charts of the three sites share. This file is the same in saham-id, reksadana-id and fx: change all three together.
import uPlot from 'uplot';

const DAY_SECONDS = 24 * 60 * 60;
// A label closer than this to an edge of the plot would be cut off.
const EDGE_PIXELS = 20;

// The points are at midnight UTC. In the time zone of the reader, they could show as the day before.
export const utcDate = (seconds) => uPlot.tzDate(new Date(seconds * 1000), 'UTC');

// The year alone over several years, else the month, or the day when the labels are closer than a month.
export function dateTicks(locale) {
  const monthName = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' });

  return (chart, ticks) => {
    const spanDays = (ticks.at(-1) - ticks[0]) / DAY_SECONDS;
    const stepDays = (ticks[1] - ticks[0]) / DAY_SECONDS;
    const plotWidth = chart.bbox.width / uPlot.pxRatio;

    return ticks.map((tick) => {
      const position = chart.valToPos(tick, 'x');

      // Between two days there is no point to name.
      if (tick % DAY_SECONDS !== 0 || position < EDGE_PIXELS || plotWidth - position < EDGE_PIXELS) {
        return null;
      }

      const date = new Date(tick * 1000);
      const isJanuary = date.getUTCMonth() === 0;

      if (spanDays > 2 * 365) {
        return isJanuary ? String(date.getUTCFullYear()) : null;
      }

      const month = monthName.format(date);

      if (stepDays >= 28) {
        return isJanuary ? `${month} ${date.getUTCFullYear()}` : month;
      }

      return `${date.getUTCDate()} ${month}`;
    });
  };
}

// For the cursor of a chart that zooms when the reader drags across it. A click that slips a little is not a drag.
export const ZOOM_DRAG = { x: true, y: false, dist: 8 };

// Shows the button after a zoom. The button, or a double click on the chart, calls `reset`, which draws the chosen range
// again. A chart that does more than scale gives its own `zoom`, which answers false when it cannot show the selection.
export function attachZoomReset(chart, button, reset, zoom = () => true) {
  button.hidden = true;
  button.onclick = () => {
    button.hidden = true;
    reset();
  };
  (chart.hooks.setSelect ??= []).push(({ select }) => {
    if (select.width > 0 && zoom(chart)) {
      button.hidden = false;
    }
  });
  chart.over.addEventListener('dblclick', () => button.onclick());
}
