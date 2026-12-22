export function withAlpha(hexColor, alpha) {
  if (!/^#[0-9a-f]{6}$/i.test(hexColor)) {
    return 'transparent';
  }

  const [red, green, blue] = [1, 3, 5].map((offset) => parseInt(hexColor.slice(offset, offset + 2), 16));

  return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
}

export function observeChartSize(container, getChart, getHeight) {
  let pending = false;

  // Changing the chart height during observer delivery can resize the observed container again.
  new window.ResizeObserver(() => {
    if (pending) {
      return;
    }

    pending = true;
    window.requestAnimationFrame(() => {
      pending = false;
      const chart = getChart();
      const width = container.clientWidth;

      if (!chart || !width) {
        return;
      }

      const height = getHeight();

      if (chart.width !== width || chart.height !== height) {
        chart.setSize({ width, height });
      }
    });
  }).observe(container);
}
