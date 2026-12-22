import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeChartSize, withAlpha } from './chart-utils.js';

test('chart fills preserve theme colors and use transparent for missing or malformed values', () => {
  assert.equal(withAlpha('#2e3a8c', 0.12), 'rgba(46, 58, 140, 0.12)');
  assert.equal(withAlpha('#A3ABF0', 0), 'rgba(163, 171, 240, 0)');
  assert.equal(withAlpha('#8e4e24', 0.7), 'rgba(142, 78, 36, 0.7)');

  for (const value of ['#abc', '#abcF', '#aabbcc', '#aabbccff', '#aabbcc00']) {
    assert.equal(withAlpha(value, 0.7), 'rgba(170, 187, 204, 0.7)');
  }

  for (const value of ['', '#', '#12', '#12345', '#12345z', '#abcdef0', 'rgb(1, 2, 3)']) {
    assert.equal(withAlpha(value, 0.12), 'transparent');
  }
});

test('resize notifications schedule one frame and use the latest chart and dimensions', (t) => {
  const container = { clientWidth: 600 };
  const frames = [];
  const sizes = [];
  let resize;
  let height = 280;
  let chart = { width: 600, height, setSize: () => assert.fail('stale chart') };

  globalThis.window = {
    ResizeObserver: class {
      constructor(callback) {
        resize = callback;
      }

      observe(target) {
        assert.equal(target, container);
      }
    },
    requestAnimationFrame(callback) {
      frames.push(callback);
    },
  };
  t.after(() => {
    delete globalThis.window;
  });

  observeChartSize(container, () => chart, () => height);
  container.clientWidth = 590;
  resize();
  resize();
  assert.equal(frames.length, 1);

  chart = { width: 600, height, setSize: (size) => sizes.push(size) };
  container.clientWidth = 580;
  height = 202;
  frames.shift()();
  assert.deepEqual(sizes, [{ width: 580, height: 202 }]);

  Object.assign(chart, sizes[0]);
  resize();
  frames.shift()();
  assert.equal(sizes.length, 1);

  height = 280;
  resize();
  frames.shift()();
  assert.deepEqual(sizes[1], { width: 580, height: 280 });

  Object.assign(chart, sizes[1]);
  container.clientWidth = 0;
  resize();
  frames.shift()();
  assert.equal(sizes.length, 2);

  container.clientWidth = 620;
  resize();
  frames.shift()();
  assert.deepEqual(sizes[2], { width: 620, height: 280 });

  resize();
  chart = null;
  frames.shift()();
  assert.equal(sizes.length, 3);
});
