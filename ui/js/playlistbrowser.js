import { state, activeTab, scheduleSave, app } from './state.js';
import { api } from './api.js';
import { icon } from './icons.js';
import { esc, basename, dirname, fmtRelative } from './util.js';
import { toast, confirmDialog } from './dialogs.js';
import {
  newPlaylist,
  renamePlaylist,
  removePlaylistTrack,
  deletePlaylistById,
  playPlaylistTrack,
} from './player.js';

let expandedId = null;
let renamingId = null;
let dragState = null;
let renderPending = false;

function playlistById(id) {
  return state.playlists.find((playlist) => playlist.id === id) || null;
}

function countLabel(count) {
  return `${count} item${count === 1 ? '' : 's'}`;
}

function trackHtml(playlist, item, index) {
  return `
    <div class="pb-track" data-pb-track="${index}">
      <span class="pb-track-icon">${icon(item.kind === 'video' ? 'video' : 'music', 13)}</span>
      <button class="pb-track-main" type="button" data-pb-id="${esc(playlist.id)}" data-pb-play-track="${index}" title="${esc(item.path)}">
        <span class="pb-track-name" data-mid="name">${esc(item.name)}</span>
        <span class="pb-track-path" data-mid="path">${esc(dirname(item.path))}</span>
      </button>
      <button class="pb-track-remove" type="button" data-pb-id="${esc(playlist.id)}" data-pb-remove-track="${index}" title="Remove from playlist" aria-label="Remove from playlist">${icon('x', 11)}</button>
    </div>`;
}

function rowHtml(playlist) {
  const expanded = playlist.id === expandedId;
  const selected = playlist.id === state.selectedPlaylistId;
  const renaming = playlist.id === renamingId;
  const nameHtml = renaming
    ? `<input class="pb-name-input" type="text" data-pb-rename-input="${esc(playlist.id)}" value="${esc(playlist.name)}" spellcheck="false" aria-label="Playlist name">`
    : `<button class="pb-name" type="button" data-pb-rename="${esc(playlist.id)}" title="Click to rename">${esc(playlist.name)}</button>`;
  const updated = playlist.updatedAt ? ` · ${fmtRelative(playlist.updatedAt)}` : '';
  const empty = !playlist.items.length;
  return `
    <article class="pb-item${expanded ? ' open' : ''}${selected ? ' selected' : ''}" data-pb-id="${esc(playlist.id)}">
      <header class="pb-item-head">
        <button class="pb-toggle" type="button" data-pb-toggle="${esc(playlist.id)}" aria-expanded="${expanded}" title="${expanded ? 'Collapse' : 'Expand'}">${icon(expanded ? 'chevronDown' : 'chevronRight', 12)}</button>
        <span class="pb-grip" data-pb-grip title="Drag to reorder">${icon('grip', 14)}</span>
        <span class="pb-icon">${icon('playlist', 15)}</span>
        <span class="pb-main">
          ${nameHtml}
          <span class="pb-meta">${countLabel(playlist.items.length)}${updated}</span>
        </span>
        <span class="pb-actions">
          <button type="button" data-pb-play="${esc(playlist.id)}" title="Play playlist"${empty ? ' disabled' : ''}>${icon('play', 13)}</button>
          <button type="button" data-pb-export="${esc(playlist.id)}" title="Export as M3U"${empty ? ' disabled' : ''}>${icon('download', 13)}</button>
          <button type="button" data-pb-delete="${esc(playlist.id)}" title="Delete playlist">${icon('trash', 13)}</button>
        </span>
      </header>
      ${expanded ? `<div class="pb-tracks">${empty ? '<div class="pb-empty">No tracks yet. Add audio or video files to this playlist from any folder.</div>' : playlist.items.map((item, index) => trackHtml(playlist, item, index)).join('')}</div>` : ''}
    </article>`;
}

export function renderPlaylistBrowser() {
  if (dragState?.active) {
    renderPending = true;
    return;
  }
  const root = document.getElementById('playlist-pane');
  if (!root) return;
  const playlists = state.playlists;
  const tracks = playlists.reduce((sum, playlist) => sum + playlist.items.length, 0);
  const summary = playlists.length
    ? `${playlists.length} playlist${playlists.length === 1 ? '' : 's'} · ${countLabel(tracks)}`
    : 'No playlists yet';
  if (expandedId && !playlistById(expandedId)) expandedId = null;
  root.innerHTML = `
    <header class="queue-head pb-head">
      <div>
        <h2>Playlist browser</h2>
        <p>${summary}</p>
      </div>
      <button class="mini-btn" type="button" data-pb-new>${icon('plus', 12)} New playlist</button>
    </header>
    ${playlists.length
      ? `<div class="pb-list">${playlists.map(rowHtml).join('')}</div>`
      : `<div class="queue-empty">
          ${icon('playlist', 26)}
          <h2>No playlists yet</h2>
          <p>Create a playlist here, then add audio and video from any folder with “Add to playlist”. Drag playlists by their handle to reorder them.</p>
        </div>`}`;
  mountRenameInput();
  renderPlaylistStatus();
}

export function renderPlaylistStatus() {
  if (activeTab()?.kind !== 'playlists') return;
  const playlists = state.playlists.length;
  const tracks = state.playlists.reduce((sum, playlist) => sum + playlist.items.length, 0);
  const count = document.getElementById('status-count');
  const selection = document.getElementById('status-selection');
  const size = document.getElementById('status-size');
  const hint = document.getElementById('status-hint');
  if (count) count.textContent = `${playlists} playlist${playlists === 1 ? '' : 's'}`;
  if (selection) selection.textContent = '';
  if (size) size.textContent = countLabel(tracks);
  if (hint) hint.textContent = 'Drag a playlist by its handle to reorder · click a name to rename';
}

function mountRenameInput() {
  const input = document.querySelector('#playlist-pane [data-pb-rename-input]');
  if (!input) return;
  input.focus();
  input.select();
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename(input);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      renamingId = null;
      renderPlaylistBrowser();
    }
  });
  input.addEventListener('blur', () => {
    if (renamingId === input.dataset.pbRenameInput) commitRename(input);
  });
}

function commitRename(input) {
  const id = input?.dataset.pbRenameInput;
  if (!id) return;
  renamingId = null;
  const error = renamePlaylist(id, input.value);
  if (error) toast(error, { type: 'warn', icon: 'playlist' });
  renderPlaylistBrowser();
}

function toBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function exportPlaylist(playlist) {
  if (!playlist.items.length) return;
  const lines = ['#EXTM3U'];
  for (const item of playlist.items) {
    lines.push(`#EXTINF:-1,${item.name}`);
    lines.push(item.path);
  }
  const folder = String(state.app?.home || '').replace(/[\\/]+$/, '');
  const sep = state.app?.sep || '\\';
  const safe = playlist.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').trim() || 'playlist';
  try {
    const target = await api.saveFileDialog({
      title: 'Export playlist as M3U',
      defaultPath: folder ? `${folder}${sep}${safe}.m3u` : `${safe}.m3u`,
      filters: [{ name: 'M3U playlist', extensions: ['m3u'] }],
    });
    if (!target) return;
    await api.saveBytes(target, toBase64(`${lines.join('\r\n')}\r\n`));
    toast(`Exported ${countLabel(playlist.items.length)} to ${basename(target) || target}`, {
      type: 'success',
      icon: 'download',
      action: { label: 'Show', onClick: () => api.revealPath(target) },
    });
  } catch (error) {
    toast(String(error), { type: 'error' });
  }
}

async function requestDelete(playlist) {
  const ok = await confirmDialog({
    title: 'Delete playlist',
    message: `Delete “${playlist.name}” from your saved playlists?`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  deletePlaylistById(playlist.id);
  if (expandedId === playlist.id) expandedId = null;
  if (renamingId === playlist.id) renamingId = null;
  renderPlaylistBrowser();
  toast(`Deleted “${playlist.name}”`, { type: 'info', icon: 'playlist' });
}

function onClick(event) {
  const target = event.target;
  if (target.closest('[data-pb-new]')) {
    const playlist = newPlaylist();
    expandedId = playlist.id;
    renamingId = playlist.id;
    renderPlaylistBrowser();
    return;
  }
  const toggle = target.closest('[data-pb-toggle]');
  if (toggle) {
    const id = toggle.dataset.pbToggle;
    expandedId = expandedId === id ? null : id;
    renderPlaylistBrowser();
    return;
  }
  const rename = target.closest('[data-pb-rename]');
  if (rename) {
    renamingId = rename.dataset.pbRename;
    renderPlaylistBrowser();
    return;
  }
  const playTrack = target.closest('[data-pb-play-track]');
  if (playTrack) {
    playPlaylistTrack(playTrack.dataset.pbId, Number(playTrack.dataset.pbPlayTrack));
    return;
  }
  const remove = target.closest('[data-pb-remove-track]');
  if (remove) {
    removePlaylistTrack(remove.dataset.pbId, Number(remove.dataset.pbRemoveTrack));
    renderPlaylistBrowser();
    return;
  }
  const play = target.closest('[data-pb-play]');
  if (play) {
    const playlist = playlistById(play.dataset.pbPlay);
    if (playlist?.items.length) playPlaylistTrack(playlist.id, 0);
    return;
  }
  const exportBtn = target.closest('[data-pb-export]');
  if (exportBtn) {
    const playlist = playlistById(exportBtn.dataset.pbExport);
    if (playlist) exportPlaylist(playlist);
    return;
  }
  const removePlaylist = target.closest('[data-pb-delete]');
  if (removePlaylist) {
    const playlist = playlistById(removePlaylist.dataset.pbDelete);
    if (playlist) requestDelete(playlist);
  }
}

function onPointerDown(event) {
  if (event.button !== 0) return;
  const grip = event.target.closest('[data-pb-grip]');
  if (!grip) return;
  const item = grip.closest('[data-pb-id]');
  if (!item) return;
  event.preventDefault();
  dragState = {
    item,
    startY: event.clientY,
    pointerId: event.pointerId,
    active: false,
  };
  renderPending = false;
  try {
    grip.setPointerCapture(event.pointerId);
  } catch {
    /* synthetic pointers may not support capture */
  }
}

function onPointerMove(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;
  const item = dragState.item;
  if (!dragState.active) {
    if (Math.abs(event.clientY - dragState.startY) < 5) return;
    dragState.active = true;
    item.classList.add('dragging');
    item.parentElement?.classList.add('reordering');
  }
  const list = item.parentElement;
  const over = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-pb-id]');
  if (!over || over === item || over.parentElement !== list) return;
  const rect = over.getBoundingClientRect();
  const after = event.clientY > rect.top + rect.height / 2;
  if (after ? item.previousElementSibling === over : item.nextElementSibling === over) return;
  const rows = [...list.children];
  const before = new Map(rows.map((element) => [element, element.getBoundingClientRect()]));
  list.insertBefore(item, after ? over.nextSibling : over);
  for (const [element, oldRect] of before) {
    const dy = oldRect.top - element.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    element.animate(
      [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
      { duration: 150, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' }
    );
  }
}

function finishDrag() {
  if (!dragState) return;
  const drag = dragState;
  dragState = null;
  drag.item.classList.remove('dragging');
  const list = drag.item.parentElement;
  list?.classList.remove('reordering');
  if (drag.active && list) {
    const order = [...list.querySelectorAll('[data-pb-id]')].map((element) => element.dataset.pbId);
    const byId = new Map(state.playlists.map((playlist) => [playlist.id, playlist]));
    const reordered = order.map((id) => byId.get(id)).filter(Boolean);
    if (reordered.length === state.playlists.length) {
      state.playlists = reordered;
      scheduleSave();
      app.renderSidebar?.();
    }
  }
  if (renderPending) {
    renderPending = false;
    for (const element of list?.querySelectorAll('.pb-item') || []) {
      element.getAnimations().forEach((animation) => animation.cancel());
    }
    renderPlaylistBrowser();
  }
}

export function initPlaylistBrowser() {
  const root = document.getElementById('playlist-pane');
  if (!root) return;
  root.addEventListener('click', onClick);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', finishDrag);
  root.addEventListener('pointercancel', finishDrag);
}
