import { api } from './api.js';
import { queueConcat } from './ops.js';
import { openModal, toast } from './dialogs.js';
import { icon } from './icons.js';
import { esc, basename, dirname, joinPath, humanSize, humanCount } from './util.js';

const AUDIO_TARGETS = ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'flac', 'wav'];
const VIDEO_TARGETS = ['mp4', 'mkv', 'webm'];

const QUALITY_OPTIONS = {
  mp3: [
    ['320k', 'High — 320 kbps'],
    ['192k', 'Standard — 192 kbps'],
    ['128k', 'Small — 128 kbps'],
  ],
  m4a: [
    ['256k', 'High — 256 kbps'],
    ['192k', 'Standard — 192 kbps'],
    ['128k', 'Small — 128 kbps'],
  ],
  aac: [
    ['256k', 'High — 256 kbps'],
    ['192k', 'Standard — 192 kbps'],
    ['128k', 'Small — 128 kbps'],
  ],
  opus: [
    ['160k', 'High — 160 kbps'],
    ['128k', 'Standard — 128 kbps'],
    ['96k', 'Small — 96 kbps'],
  ],
  ogg: [
    ['q7', 'High — Vorbis q7'],
    ['q5', 'Standard — Vorbis q5'],
    ['q3', 'Small — Vorbis q3'],
  ],
  flac: [],
  wav: [],
  mp4: [
    ['high', 'High — CRF 18'],
    ['medium', 'Balanced — CRF 23'],
    ['low', 'Small — CRF 28'],
  ],
  mkv: [
    ['high', 'High — CRF 18'],
    ['medium', 'Balanced — CRF 23'],
    ['low', 'Small — CRF 28'],
  ],
  webm: [
    ['high', 'High — VP9 CRF 30'],
    ['medium', 'Balanced — VP9 CRF 36'],
    ['low', 'Small — VP9 CRF 42'],
  ],
};

const DEFAULT_QUALITY = {
  mp3: '192k',
  m4a: '192k',
  aac: '192k',
  opus: '128k',
  ogg: 'q5',
  flac: '',
  wav: '',
  mp4: 'medium',
  mkv: 'medium',
  webm: 'medium',
};

function stemOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function extOf(name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function kindOf(entry) {
  if (entry.isDir) return '';
  if (entry.kind === 'audio' || entry.kind === 'video') return entry.kind;
  const ext = extOf(entry.name || entry.path);
  if (AUDIO_TARGETS.includes(ext)) return 'audio';
  if (VIDEO_TARGETS.includes(ext)) return 'video';
  return '';
}

async function collectMedia(entries) {
  const files = [];
  let expandedFolders = 0;
  for (const entry of entries) {
    if (entry.isDir) {
      try {
        const listing = await api.listDir(entry.path, false);
        expandedFolders += 1;
        const children = listing.entries
          .filter((child) => !child.isDir && kindOf(child))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
        files.push(...children);
      } catch (error) {
        toast(String(error), { type: 'error' });
      }
    } else if (kindOf(entry)) {
      files.push(entry);
    }
  }
  return { files, expandedFolders };
}

export async function openConcatDialog(entries) {
  const { files, expandedFolders } = await collectMedia(entries || []);
  if (files.length < 2) {
    toast('Select at least two audio or video files to concatenate', { type: 'info', icon: 'layers' });
    return;
  }
  const audioCount = files.filter((entry) => kindOf(entry) === 'audio').length;
  const videoCount = files.length - audioCount;
  const kind = videoCount > audioCount ? 'video' : audioCount > videoCount ? 'audio' : kindOf(files[0]);
  if (kind !== 'audio' && kind !== 'video') {
    toast('The selection mixes audio and video evenly; concatenate one kind at a time', { type: 'info' });
    return;
  }
  const includes = files.filter((entry) => kindOf(entry) === kind);
  const omitted = files.length - includes.length;
  if (includes.length < 2) {
    toast(`Not enough ${kind} files in the selection to concatenate`, { type: 'info' });
    return;
  }

  const tools = await api.concatAvailable().catch(() => ({ ffmpeg: null, ffprobe: null }));
  const ready = Boolean(tools.ffmpeg && tools.ffprobe);

  let seq = 0;
  const items = includes.map((entry) => ({ id: ++seq, entry }));
  const targets = kind === 'audio' ? AUDIO_TARGETS : VIDEO_TARGETS;
  const firstExt = extOf(items[0].entry.name);
  let type = targets.includes(firstExt) ? firstExt : targets[0];
  let quality = DEFAULT_QUALITY[type] || '';
  const destDir = dirname(items[0].entry.path);

  const body = document.createElement('div');
  body.className = 'concat-body';
  body.innerHTML = `
    <div class="concat-notice" data-concat-notice hidden></div>
    <div class="concat-head">
      <span>Order</span>
      <span data-concat-summary></span>
    </div>
    <ol class="concat-list" data-concat-list></ol>
    <p class="concat-hint">Drag the grip to change the order. Files are joined in the order shown.</p>
    <div class="concat-options">
      <label class="field">
        <span>Target format</span>
        <select class="text-input" data-concat-type>${targets.map((ext) => `<option value="${ext}">${ext.toUpperCase()}</option>`).join('')}</select>
      </label>
      <label class="field" data-concat-quality-field>
        <span>Quality</span>
        <select class="text-input" data-concat-quality></select>
      </label>
    </div>
    <label class="field">
      <span>File name</span>
      <input class="text-input" type="text" spellcheck="false" autocomplete="off" data-concat-name>
    </label>
    <p class="field-hint" data-concat-dest></p>
    <div class="concat-conflict" data-concat-conflict hidden>
      <span class="concat-conflict-text"></span>
      <button class="btn btn-danger btn-sm" type="button" data-concat-replace>Replace</button>
      <button class="btn btn-ghost btn-sm" type="button" data-concat-rename>Change name</button>
    </div>
  `;

  const notice = body.querySelector('[data-concat-notice]');
  if (!ready) {
    notice.hidden = false;
    notice.innerHTML = `${icon('alert', 14)}<span>ffmpeg and ffprobe were not found. Place <code>ffmpeg.exe</code> and <code>ffprobe.exe</code> next to AltFile, install ffmpeg, or set <code>ALTFE_FFMPEG</code> / <code>ALTFE_FFPROBE</code>.</span>`;
  } else if (omitted > 0) {
    notice.hidden = false;
    notice.className = 'concat-notice soft';
    notice.innerHTML = `${icon('info', 14)}<span>${humanCount(omitted)} ${videoCount > audioCount ? 'audio' : 'video'} ${omitted === 1 ? 'file was' : 'files were'} left out because ${kind} files are the majority.</span>`;
  } else if (expandedFolders > 0) {
    notice.hidden = false;
    notice.className = 'concat-notice soft';
    notice.innerHTML = `${icon('info', 14)}<span>Folder contents were added in name order.</span>`;
  }

  const list = body.querySelector('[data-concat-list]');
  const summary = body.querySelector('[data-concat-summary]');
  const typeSelect = body.querySelector('[data-concat-type]');
  const qualityField = body.querySelector('[data-concat-quality-field]');
  const qualitySelect = body.querySelector('[data-concat-quality]');
  const nameInput = body.querySelector('[data-concat-name]');
  const destHint = body.querySelector('[data-concat-dest]');
  const conflict = body.querySelector('[data-concat-conflict]');
  const conflictText = conflict.querySelector('.concat-conflict-text');

  let queueBtn = null;
  let confirmedPath = '';

  const updateSummary = () => {
    const total = items.reduce((sum, item) => sum + (item.entry.size || 0), 0);
    summary.textContent = `${humanCount(items.length)} files · ${humanSize(total)}`;
    destHint.textContent = `Saved in ${destDir}`;
    if (queueBtn) queueBtn.disabled = !ready || items.length < 2;
  };

  const hideConflict = () => {
    confirmedPath = '';
    conflict.hidden = true;
  };

  const syncExtension = () => {
    const base = nameInput.value.replace(/\.[^./\\]*$/, '') || stemOf(items[0].entry.name);
    nameInput.value = `${base}.${type}`;
  };

  const renderQuality = () => {
    const options = QUALITY_OPTIONS[type] || [];
    qualityField.hidden = options.length === 0;
    qualitySelect.innerHTML = options.map(([value, label]) => `<option value="${value}">${esc(label)}</option>`).join('');
    quality = DEFAULT_QUALITY[type] || '';
    if (options.length) qualitySelect.value = quality;
  };

  const renumber = () => {
    [...list.querySelectorAll('[data-concat-id]')].forEach((row, index) => {
      row.querySelector('.concat-index').textContent = String(index + 1);
    });
  };

  const renderList = () => {
    list.innerHTML = items
      .map(
        (item, index) => `
        <li class="concat-row" data-concat-id="${item.id}">
          <span class="concat-grip" data-concat-grip title="Drag to reorder">${icon('grip', 14)}</span>
          <span class="concat-index">${index + 1}</span>
          <span class="concat-name" title="${esc(item.entry.path)}">${esc(item.entry.name)}</span>
          <span class="concat-size">${item.entry.size ? humanSize(item.entry.size) : ''}</span>
          <button class="icon-btn concat-remove" type="button" data-concat-remove aria-label="Remove from concatenation">${icon('x', 13)}</button>
        </li>`
      )
      .join('');
  };

  renderQuality();
  renderList();
  nameInput.value = `${stemOf(items[0].entry.name)}.${type}`;
  typeSelect.value = type;
  updateSummary();

  const rowById = (id) => items.find((item) => item.id === Number(id));

  let drag = null;
  list.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const grip = event.target.closest('[data-concat-grip]');
    const row = grip?.closest('[data-concat-id]');
    if (!row) return;
    event.preventDefault();
    drag = { row, startY: event.clientY, pointerId: event.pointerId, active: false };
    try {
      grip.setPointerCapture(event.pointerId);
    } catch {
      /* synthetic pointers may not support capture */
    }
  });

  list.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.abs(event.clientY - drag.startY) < 5) return;
      drag.active = true;
      drag.row.classList.add('dragging');
      list.classList.add('reordering');
    }
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-concat-id]');
    if (!over || over === drag.row || over.parentElement !== list) return;
    const rect = over.getBoundingClientRect();
    const after = event.clientY > rect.top + rect.height / 2;
    if (after ? drag.row.previousElementSibling === over : drag.row.nextElementSibling === over) return;
    const rows = [...list.children];
    const before = new Map(rows.map((element) => [element, element.getBoundingClientRect()]));
    list.insertBefore(drag.row, after ? over.nextSibling : over);
    for (const [element, oldRect] of before) {
      const dy = oldRect.top - element.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      element.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
        { duration: 150, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }
      );
    }
  });

  const finishDrag = () => {
    if (!drag) return;
    const current = drag;
    drag = null;
    current.row.classList.remove('dragging');
    list.classList.remove('reordering');
    if (current.active) {
      const order = [...list.querySelectorAll('[data-concat-id]')].map((element) => Number(element.dataset.concatId));
      items.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      renumber();
    }
  };
  list.addEventListener('pointerup', finishDrag);
  list.addEventListener('pointercancel', finishDrag);

  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-concat-remove]');
    if (!button) return;
    if (items.length <= 2) {
      toast('A concatenation needs at least two files', { type: 'info' });
      return;
    }
    const row = button.closest('[data-concat-id]');
    const item = rowById(row.dataset.concatId);
    if (!item) return;
    hideConflict();
    row.animate(
      [
        { opacity: 1, transform: 'translateX(0)' },
        { opacity: 0, transform: 'translateX(24px)' },
      ],
      { duration: 140, easing: 'ease-in', fill: 'forwards' }
    ).onfinish = () => {
      items.splice(items.indexOf(item), 1);
      row.remove();
      renumber();
      updateSummary();
    };
  });

  typeSelect.addEventListener('change', () => {
    type = typeSelect.value;
    renderQuality();
    hideConflict();
    syncExtension();
  });
  qualitySelect.addEventListener('change', () => {
    quality = qualitySelect.value;
  });
  nameInput.addEventListener('input', () => {
    nameInput.classList.remove('invalid');
    hideConflict();
  });
  conflict.querySelector('[data-concat-replace]').addEventListener('click', () => {
    conflict.hidden = true;
    queueBtn.click();
  });
  conflict.querySelector('[data-concat-rename]').addEventListener('click', () => {
    hideConflict();
    nameInput.focus();
    const dot = nameInput.value.lastIndexOf('.');
    if (dot > 0) nameInput.setSelectionRange(0, dot);
  });

  const modal = openModal({
    title: 'Concatenate',
    subtitle: kind === 'audio' ? 'Audio files, joined in order' : 'Video files, joined in order',
    body,
    width: 620,
    className: 'concat-modal',
    actions: [
      { label: 'Cancel', kind: 'ghost' },
      {
        label: 'Queue concatenation',
        kind: 'primary',
        onClick: async () => {
          const name = nameInput.value.trim();
          if (!name || /[\\/]/.test(name) || name === '.' || name === '..') {
            nameInput.classList.add('invalid');
            nameInput.focus();
            return false;
          }
          const output = joinPath(destDir, name);
          if (confirmedPath !== output) {
            let exists = false;
            try {
              const info = await api.fileInfo(output);
              exists = !info.isDir;
            } catch {
              exists = false;
            }
            if (exists) {
              confirmedPath = output;
              conflictText.textContent = `“${basename(output)}” already exists.`;
              conflict.hidden = false;
              return false;
            }
          }
          queueConcat({
            paths: items.map((item) => item.entry.path),
            output,
            kind,
            quality: quality || DEFAULT_QUALITY[type] || '',
          });
          return true;
        },
      },
    ],
  });
  queueBtn = modal.el.querySelector('.modal-foot .btn-primary');
  updateSummary();

  nameInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      queueBtn.click();
    }
  });
  setTimeout(() => {
    nameInput.focus();
    const dot = nameInput.value.lastIndexOf('.');
    if (dot > 0) nameInput.setSelectionRange(0, dot);
  }, 40);
}
