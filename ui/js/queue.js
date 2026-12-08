import { queueItems, clearFinishedOps, onQueueChange } from './ops.js';
import { state, activeTab, scheduleSave } from './state.js';
import { icon } from './icons.js';
import { esc, humanCount, clamp } from './util.js';
import { confirmDialog } from './dialogs.js';

const KIND_META = {
  copy: { icon: 'copy', label: 'Copy' },
  move: { icon: 'cut', label: 'Move' },
  extract: { icon: 'archive', label: 'Extract' },
  delete: { icon: 'trash', label: 'Delete' },
  concat: { icon: 'layers', label: 'Concatenate' },
};

const STATUS_LABEL = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  error: 'Failed',
};

const SPLIT_MIN = 0.25;
const SPLIT_MAX = 0.85;
const SPLIT_DEFAULT = 0.66;

function timeLabel(ms) {
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function progressHtml(item) {
  if (item.status === 'queued') {
    return `<div class="op-progress"><span class="op-count">Waiting</span></div>`;
  }
  if (item.status === 'done' || item.status === 'error') return '';
  if (item.total > 0) {
    const percent = Math.max(0, Math.min(100, Math.round((item.done / item.total) * 100)));
    const count = item.kind === 'concat'
      ? `${percent}%`
      : `${humanCount(item.done)} / ${humanCount(item.total)}`;
    return `<div class="op-progress">
      <div class="op-bar"><i style="width:${percent}%"></i></div>
      <span class="op-count">${count}${item.kind !== 'concat' && item.current ? ` · ${esc(item.current)}` : ''}</span>
    </div>`;
  }
  return `<div class="op-progress"><div class="op-bar indeterminate"><i></i></div><span class="op-count">Working…</span></div>`;
}

function rowHtml(item) {
  const meta = KIND_META[item.kind] || KIND_META.copy;
  const status = STATUS_LABEL[item.status] || item.status;
  const when = item.startedAt ? timeLabel(item.startedAt) : '';
  return `
    <article class="op-row status-${item.status}">
      <span class="op-icon">${icon(meta.icon, 16)}</span>
      <div class="op-main">
        <div class="op-title"><span class="op-name" data-mid="name">${esc(item.title)}</span><span class="op-kind">${meta.label}</span></div>
        ${item.detail ? `<div class="op-detail" data-mid="path">${esc(item.detail)}</div>` : ''}
        ${progressHtml(item)}
        ${item.error ? `<div class="op-error">${esc(item.error)}</div>` : ''}
      </div>
      <div class="op-side">
        <span class="op-status">${esc(status)}</span>
        <span class="op-time">${when}</span>
      </div>
    </article>`;
}

function skeletonHtml() {
  return `
    <header class="queue-head">
      <div>
        <h2>File operations</h2>
        <p data-queue-summary></p>
      </div>
    </header>
    <div class="queue-body" data-queue-body>
      <section class="queue-section queue-section-active" data-queue-active>
        <div class="queue-list" data-queue-list="active"></div>
      </section>
      <div class="queue-divider" data-queue-divider role="separator" aria-orientation="horizontal" aria-label="Resize operation lists" tabindex="0" title="Drag to resize · double-click to reset"></div>
      <section class="queue-section queue-section-completed" data-queue-completed>
        <header class="queue-section-head">
          <h3>Completed</h3>
          <div class="queue-section-tools">
            <span class="queue-section-count" data-queue-finished-count></span>
            <button class="mini-btn" type="button" data-queue-clear>Clear List</button>
          </div>
        </header>
        <div class="queue-list" data-queue-list="finished"></div>
      </section>
    </div>`;
}

function applySplit(root) {
  const active = root.querySelector('[data-queue-active]');
  const finished = root.querySelector('[data-queue-completed]');
  if (!active || !finished) return;
  const split = clamp(state.queueSplit, SPLIT_MIN, SPLIT_MAX);
  active.style.flexGrow = String(split);
  finished.style.flexGrow = String(1 - split);
}

export function renderQueue() {
  const root = document.getElementById('queue-pane');
  if (!root) return;
  const items = queueItems();
  const activeItems = items.filter((item) => item.status === 'queued' || item.status === 'running');
  const finishedItems = items.filter((item) => item.status === 'done' || item.status === 'error');
  const running = activeItems.filter((item) => item.status === 'running').length;
  const queued = activeItems.length - running;

  if (activeTab()?.kind === 'queue') {
    const count = document.getElementById('status-count');
    const selection = document.getElementById('status-selection');
    const size = document.getElementById('status-size');
    if (count) count.textContent = `${items.length} ${items.length === 1 ? 'operation' : 'operations'}`;
    if (selection) selection.textContent = running ? `${running} running` : queued ? `${queued} queued` : '';
    if (size) size.textContent = '';
  }

  if (!root.querySelector('[data-queue-body]')) {
    root.innerHTML = skeletonHtml();
    applySplit(root);
  }

  const summary = [
    running ? `${running} running` : '',
    queued ? `${queued} queued` : '',
    finishedItems.length ? `${finishedItems.length} finished` : '',
  ].filter(Boolean).join(' · ') || 'Idle';
  const summaryEl = root.querySelector('[data-queue-summary]');
  if (summaryEl) summaryEl.textContent = summary;

  const activeList = root.querySelector('[data-queue-list="active"]');
  if (activeList) {
    if (!items.length) {
      activeList.innerHTML = `
        <div class="queue-empty">
          ${icon('clock', 26)}
          <h2>No file operations</h2>
          <p>Long copies, moves, deletes, archive extractions and media concatenations run here in the background. Queue one from any folder and it will show up in this tab.</p>
        </div>`;
    } else if (!activeItems.length) {
      activeList.innerHTML = `<div class="queue-section-empty">Nothing in progress. New operations appear here.</div>`;
    } else {
      activeList.innerHTML = activeItems.map(rowHtml).join('');
    }
  }

  const finishedList = root.querySelector('[data-queue-list="finished"]');
  if (finishedList) {
    finishedList.innerHTML = finishedItems.length
      ? finishedItems.map(rowHtml).join('')
      : `<div class="queue-section-empty">Finished operations collect here.</div>`;
  }
  const finishedCount = root.querySelector('[data-queue-finished-count]');
  if (finishedCount) {
    finishedCount.textContent = finishedItems.length
      ? `${finishedItems.length} ${finishedItems.length === 1 ? 'operation' : 'operations'}`
      : '';
  }
  const clearBtn = root.querySelector('[data-queue-clear]');
  if (clearBtn) clearBtn.disabled = finishedItems.length === 0;
}

function nudgeSplit(delta) {
  state.queueSplit = clamp(state.queueSplit + delta, SPLIT_MIN, SPLIT_MAX);
  applySplit(document.getElementById('queue-pane'));
  scheduleSave();
}

export function initQueue() {
  onQueueChange(renderQueue);
  const root = document.getElementById('queue-pane');
  if (root) {
    root.addEventListener('click', (event) => {
      const clear = event.target.closest('[data-queue-clear]');
      if (!clear) return;
      const finished = queueItems().filter((item) => item.status === 'done' || item.status === 'error');
      if (!finished.length) return;
      confirmDialog({
        title: 'Clear completed operations',
        message: 'Are you sure?',
        detail: `This removes ${finished.length} finished ${finished.length === 1 ? 'operation' : 'operations'} from the list.`,
        confirmLabel: 'Clear List',
        danger: true,
      }).then((confirmed) => {
        if (confirmed) clearFinishedOps();
      });
    });

    let drag = null;
    root.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      const divider = event.target.closest('[data-queue-divider]');
      if (!divider) return;
      const body = root.querySelector('[data-queue-body]');
      if (!body) return;
      event.preventDefault();
      drag = { body, pointerId: event.pointerId, divider };
      divider.classList.add('dragging');
      root.classList.add('queue-resizing');
      document.addEventListener('pointermove', onDragMove);
      document.addEventListener('pointerup', onDragEnd);
      document.addEventListener('pointercancel', onDragEnd);
    });

    const onDragMove = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const rect = drag.body.getBoundingClientRect();
      if (rect.height <= 0) return;
      state.queueSplit = clamp((event.clientY - rect.top) / rect.height, SPLIT_MIN, SPLIT_MAX);
      applySplit(root);
    };

    const onDragEnd = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      drag.divider.classList.remove('dragging');
      root.classList.remove('queue-resizing');
      drag = null;
      document.removeEventListener('pointermove', onDragMove);
      document.removeEventListener('pointerup', onDragEnd);
      document.removeEventListener('pointercancel', onDragEnd);
      scheduleSave();
    };

    root.addEventListener('dblclick', (event) => {
      if (!event.target.closest('[data-queue-divider]')) return;
      state.queueSplit = SPLIT_DEFAULT;
      applySplit(root);
      scheduleSave();
    });

    root.addEventListener('keydown', (event) => {
      if (!event.target.closest('[data-queue-divider]')) return;
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault();
        nudgeSplit(event.key === 'ArrowUp' ? -0.04 : 0.04);
      } else if (event.key === 'Home' || event.key === 'Enter') {
        event.preventDefault();
        state.queueSplit = SPLIT_DEFAULT;
        applySplit(root);
        scheduleSave();
      }
    });
  }
  renderQueue();
}
