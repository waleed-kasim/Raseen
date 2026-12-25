/**
 * Dynamically measures contiguous word runs inside every `.mushaf-line`
 * and renders ONE seamless `.span-highlight-ribbon` per run (no gaps, no overlap seams).
 * Works across all screen sizes, fonts, and flex `space-between` justification widths.
 */

const RIBBON_SELECTOR = '.span-highlight-ribbon';

const RIBBON_GROUPS = [
  {
    name: 'selected',
    wordSelector: '.word-selected',
    ribbonClass: 'span-highlight-ribbon span-highlight-ribbon--selected',
  },
  {
    name: 'skipped',
    wordSelector: '.interactive-word--voice-class-skipped_passage',
    ribbonClass: 'span-highlight-ribbon span-highlight-ribbon--skipped',
  },
];

function getDirectLineChild(lineEl, node) {
  let cur = node;
  while (cur && cur.parentElement && cur.parentElement !== lineEl) {
    cur = cur.parentElement;
  }
  return cur && cur.parentElement === lineEl ? cur : null;
}

export function syncMushafLineRibbons(rootEl = document) {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function') return;

  const lines = rootEl.querySelectorAll('.mushaf-line');
  for (const lineEl of lines) {
    // Clear previous ribbons
    const oldRibbons = lineEl.querySelectorAll(RIBBON_SELECTOR);
    for (const r of oldRibbons) r.remove();

    const children = Array.from(lineEl.children);
    if (children.length === 0) continue;

    let addedAny = false;
    for (const group of RIBBON_GROUPS) {
      const matchedChildren = new Set();
      const matchedNodes = lineEl.querySelectorAll(group.wordSelector);
      for (const node of matchedNodes) {
        const direct = getDirectLineChild(lineEl, node);
        if (direct) matchedChildren.add(direct);
      }
      if (matchedChildren.size === 0) continue;

      // Group contiguous direct children into single unbroken runs
      let run = [];
      const flushRun = () => {
        if (run.length === 0) return;
        let minLeft = Infinity;
        let maxRight = -Infinity;
        for (const el of run) {
          const l = el.offsetLeft;
          const r = l + el.offsetWidth;
          if (l < minLeft) minLeft = l;
          if (r > maxRight) maxRight = r;
        }
        if (Number.isFinite(minLeft) && maxRight > minLeft) {
          const ribbon = document.createElement('span');
          ribbon.className = group.ribbonClass;
          ribbon.setAttribute('aria-hidden', 'true');
          ribbon.style.left = `${minLeft}px`;
          ribbon.style.width = `${maxRight - minLeft}px`;
          lineEl.appendChild(ribbon);
          addedAny = true;
        }
        run = [];
      };

      for (const child of children) {
        if (matchedChildren.has(child)) {
          run.push(child);
        } else {
          flushRun();
        }
      }
      flushRun();
    }

    if (addedAny) {
      lineEl.classList.add('mushaf-line--has-ribbon');
    } else {
      lineEl.classList.remove('mushaf-line--has-ribbon');
    }
  }
}
