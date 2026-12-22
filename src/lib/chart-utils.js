export function withAlpha(hexColor, alpha) {
  if (![4, 5, 7, 9].includes(hexColor.length) || !/^#[0-9a-f]+$/i.test(hexColor)) {
    return 'transparent';
  }

  const rgb = hexColor.length <= 5 ? hexColor.slice(1, 4).replace(/./g, '$&$&') : hexColor.slice(1, 7);
  const [red, green, blue] = [0, 2, 4].map((offset) => parseInt(rgb.slice(offset, offset + 2), 16));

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
