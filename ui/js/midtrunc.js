// Middle-ellipsis fitting for filenames and paths ("Document…draft.txt").

const ELL = '…';
const NAME_RATIO = 0.62;

const states = new WeakMap();
const dirty = new Set();
const restore = new WeakSet();
const ticked = new Set();
let canvas;
let observer;
let resizeObserver;
let frame = 0;

// Pure splitter: returns { head, tail } such that head + '…' + tail fits maxWidth,
// or null when the text already fits (or cannot be measured).
export function middleSplit(text, maxWidth, measure, mode = 'name') {
  if (!text || !(maxWidth > 0)) return null;
  if (measure(text) <= maxWidth) return null;
  const ellWidth = measure(ELL);
  if (maxWidth <= ellWidth * 1.5) return { head: '', tail: '' };

  let fixed = '';
  let movable = text;
  if (mode === 'path') {
    const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
    if (cut > 0) {
      const segment = text.slice(cut);
      if (measure(segment) + ellWidth <= maxWidth * 0.75) {
        fixed = segment;
        movable = text.slice(0, cut);
      }
    }
  } else {
    const match = /^(.+?)(\.[A-Za-z0-9]{1,9})$/.exec(text);
    if (match && measure(match[2]) + ellWidth <= maxWidth * 0.6) {
      fixed = match[2];
      movable = match[1];
    }
  }

  const chars = Array.from(movable);
  const fits = (kept) => {
    const headCount = Math.ceil(kept * NAME_RATIO);
    const tailCount = kept - headCount;
    const head = chars.slice(0, headCount).join('');
    const tail = tailCount ? chars.slice(chars.length - tailCount).join('') : '';
    return measure(head + ELL + tail + fixed) <= maxWidth;
  };
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }

  const headCount = Math.ceil(low * NAME_RATIO);
  let head = chars.slice(0, headCount).join('');
  const tailCount = low - headCount;
  const tail = (tailCount ? chars.slice(chars.length - tailCount).join('') : '') + fixed;
  if (mode === 'path' && head) {
    const cut = Math.max(head.lastIndexOf('/'), head.lastIndexOf('\\'));
    if (cut > 0) head = head.slice(0, cut + 1);
  }
  return { head, tail };
}

function measurer(style) {
  if (!canvas) canvas = document.createElement('canvas').getContext('2d');
  const spacing = parseFloat(style.letterSpacing);
  canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  return (text) => canvas.measureText(text).width + (Number.isFinite(spacing) ? spacing * text.length : 0);
}

function contentWidth(el, style) {
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  return el.clientWidth - pad - 1;
}

function textNodes(el) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  return nodes;
}

function applySplit(el, head, tail) {
  if (!el.querySelector('mark')) {
    el.textContent = head + ELL + tail;
    return;
  }
  if (!head && !tail) {
    el.textContent = ELL;
    return;
  }
  const nodes = textNodes(el).filter((node) => node.data.length);
  if (!nodes.length) return;
  const original = nodes.map((node) => Array.from(node.data));
  const headChars = Array.from(head);
  const tailChars = Array.from(tail);

  let headLeft = headChars.length;
  let headEnd = -1;
  let headCut = 0;
  for (let i = 0; i < original.length && headLeft > 0; i += 1) {
    const take = Math.min(headLeft, original[i].length);
    headLeft -= take;
    headEnd = i;
    headCut = take;
  }
  let tailLeft = tailChars.length;
  let tailStart = original.length;
  let tailCut = 0;
  for (let i = original.length - 1; i >= 0 && tailLeft > 0; i -= 1) {
    const take = Math.min(tailLeft, original[i].length);
    tailLeft -= take;
    tailStart = i;
    tailCut = take;
  }

  for (let i = 0; i < original.length; i += 1) {
    const start =
      i < headEnd ? original[i].join('') : i === headEnd ? original[i].slice(0, headCut).join('') : '';
    const end =
      i > tailStart
        ? original[i].join('')
        : i === tailStart
          ? original[i].slice(original[i].length - tailCut).join('')
          : '';
    let data;
    if (i === headEnd && i === tailStart) data = start + ELL + end;
    else if (i === headEnd) data = start;
    else if (i === tailStart) data = ELL + end;
    else data = i < headEnd || i > tailStart ? original[i].join('') : '';
    nodes[i].data = data;
    if (!data) {
      const mark = nodes[i].parentElement;
      if (mark && mark.tagName === 'MARK' && !mark.textContent) mark.remove();
    }
  }
}

function observeContainer(el) {
  if (!resizeObserver) return;
  const container = el.closest('#sidebar, #files-pane, #queue-pane, #preview-pane, #player-bar, #tabs, #pathbar');
  if (!container || ticked.has(container)) return;
  ticked.add(container);
  resizeObserver.observe(container);
}

function markForRestore(el) {
  restore.add(el);
  dirty.add(el);
}

function fit(el) {
  if (!el.isConnected || el.hidden || !el.dataset.mid) {
    dirty.delete(el);
    return;
  }
  let state = states.get(el);
  const current = el.innerHTML;
  if (!state) {
    state = { html: current, output: current, truncated: false, autoTitle: false };
    states.set(el, state);
    observeContainer(el);
  } else if (current !== state.output) {
    state.html = current;
    state.truncated = false;
  }
  if (restore.has(el)) {
    restore.delete(el);
    if (state.truncated) {
      el.innerHTML = state.html;
      state.truncated = false;
      state.output = state.html;
    }
  }
  const style = getComputedStyle(el);
  if (style.display === 'none') return;
  const width = contentWidth(el, style);
  if (!(width > 10)) return;
  if (el.scrollWidth <= el.clientWidth + 1) {
    if (state.truncated) {
      el.innerHTML = state.html;
      state.truncated = false;
      state.output = el.innerHTML;
    }
    if (state.autoTitle) {
      el.removeAttribute('title');
      state.autoTitle = false;
    }
    return;
  }
  const fullText = el.textContent;
  const split = middleSplit(fullText, width, measurer(style), el.dataset.mid);
  if (!split) {
    if (state.truncated) {
      el.innerHTML = state.html;
      state.truncated = false;
      state.output = el.innerHTML;
    }
    return;
  }
  applySplit(el, split.head, split.tail);
  state.output = el.innerHTML;
  state.truncated = true;
  if (!el.title) {
    el.title = fullText;
    state.autoTitle = true;
  }
}

export function refitAll(root = document) {
  root.querySelectorAll?.('[data-mid]').forEach(markForRestore);
  schedule();
}

function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const batch = [...dirty];
    dirty.clear();
    for (const el of batch) {
      if (!el.isConnected) {
        states.delete(el);
        continue;
      }
      fit(el);
    }
  });
}

function onMutations(records) {
  for (const record of records) {
    if (record.type === 'childList') {
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.('[data-mid]')) dirty.add(node);
        node.querySelectorAll?.('[data-mid]').forEach((el) => dirty.add(el));
      }
    }
    const host = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    const el = host?.closest?.('[data-mid]');
    if (!el) continue;
    const state = states.get(el);
    if (state && el.innerHTML === state.output) continue;
    dirty.add(el);
  }
  if (dirty.size) schedule();
}

export function initMidTruncation() {
  if (observer) return;
  observer = new MutationObserver(onMutations);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        entry.target.querySelectorAll('[data-mid]').forEach(markForRestore);
        if (entry.target.matches('[data-mid]')) markForRestore(entry.target);
      }
      if (dirty.size) schedule();
    });
  }
  window.addEventListener('resize', () => refitAll(), { passive: true });
  document.querySelectorAll('[data-mid]').forEach((el) => dirty.add(el));
  if (dirty.size) schedule();
}
