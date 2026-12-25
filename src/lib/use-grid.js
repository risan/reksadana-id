// The behaviour that every grid shares. This file is the same in saham-id, reksadana-id and fx: change all three together.
import { onBeforeUnmount, onMounted } from 'vue';

const FIELDS = 'input, textarea, select';

// Keeps the head of the table under the toolbar, whose height changes with the width of the page.
function followToolbar(root) {
  const toolbar = root.querySelector('.toolbar');
  const frame = root.querySelector('.table-scroll');
  const table = frame.querySelector('table');
  const header = document.querySelector('.site-header');

  const measure = () => {
    root.style.setProperty('--toolbar-h', `${toolbar.offsetHeight}px`);
    frame.dataset.wide = String(table.offsetWidth > frame.clientWidth);
  };
  const markStuck = () => {
    toolbar.dataset.stuck = String(toolbar.getBoundingClientRect().top <= header.offsetHeight + 1);
  };
  const observer = new ResizeObserver(measure);

  for (const element of [toolbar, frame, table]) {
    observer.observe(element);
  }

  measure();
  addEventListener('scroll', markStuck, { passive: true });

  return () => {
    observer.disconnect();
    removeEventListener('scroll', markStuck);
  };
}

export function useGrid(root) {
  let stopFollowing;

  function focusSearch(event) {
    if (event.key === '/' && !event.target.closest(FIELDS)) {
      event.preventDefault();
      root.value.querySelector('#q').focus();
    }
  }

  onMounted(() => {
    stopFollowing = followToolbar(root.value);
    document.addEventListener('keydown', focusSearch);
  });
  onBeforeUnmount(() => {
    stopFollowing();
    document.removeEventListener('keydown', focusSearch);
  });

  // After a page turn, the first row of the new page is in view.
  function showTop() {
    root.value.querySelector('.table-scroll').scrollTop = 0;
    root.value.querySelector('.grid-body').scrollIntoView({ block: 'start' });
  }

  return { showTop };
}

// A click on a row opens its item. A link, a field, or the end of a text selection keeps its own meaning.
export function openRow(event, href) {
  if (event.target.closest('a, button, label, input') || getSelection().toString()) {
    return;
  }

  if (event.metaKey || event.ctrlKey) {
    window.open(href, '_blank');
  } else {
    location.href = href;
  }
}
