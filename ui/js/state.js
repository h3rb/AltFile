import { api } from './api.js';
import { loadBindings, savedBindings } from './keyboard.js';
import { applyThemeHue, basename, clamp, DEFAULT_HUE, uid } from './util.js';

export const NESTED_SHARE_OPTIONS = [1, 2, 5, 10, 20, 35, 50];

export function snapNestedShare(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return NESTED_SHARE_OPTIONS[0];
  return NESTED_SHARE_OPTIONS.reduce((best, option) =>
    Math.abs(option - num) < Math.abs(best - num) ? option : best, NESTED_SHARE_OPTIONS[0]);
}

export const SOUND_BAND_MIN = 20;
export const SOUND_BAND_MAX = 20000;
export const SOUND_BAND_KEYS = ['bass', 'mid', 'treble'];
export const SOUND_BAND_MIN_RATIO = 1.5;
export const DEFAULT_SOUND_BANDS = {
  bass: { low: 20, high: 170 },
  mid: { low: 240, high: 2200 },
  treble: { low: 3000, high: 20000 },
};

export function snapSoundFrequency(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return SOUND_BAND_MIN;
  const clamped = clamp(num, SOUND_BAND_MIN, SOUND_BAND_MAX);
  if (clamped >= 1000) return Math.round(clamped / 10) * 10;
  return Math.round(clamped);
}

export function normalizeSoundBands(raw) {
  const out = {};
  for (const key of SOUND_BAND_KEYS) {
    const fallback = DEFAULT_SOUND_BANDS[key];
    const src = raw && typeof raw === 'object' ? raw[key] : null;
    const low = snapSoundFrequency(src?.low);
    const high = snapSoundFrequency(src?.high);
    if (
      !src ||
      !Number.isFinite(Number(src.low)) ||
      !Number.isFinite(Number(src.high)) ||
      low < SOUND_BAND_MIN ||
      high > SOUND_BAND_MAX ||
      high < low * SOUND_BAND_MIN_RATIO
    ) {
      out[key] = { ...fallback };
    } else {
      out[key] = { low, high };
    }
  }
  return out;
}


export const state = {
  app: null,
  places: [],
  recycleBin: null,
  hideRecycleBin: false,
  network: null,
  crossDevice: [],
  hiddenDevices: [],
  tabs: [],
  activeId: null,
  listing: null,
  error: null,
  loading: false,
  loadToken: 0,
  visibleEntries: [],
  selection: new Set(),
  anchorIndex: null,
  focusIndex: 0,
  searchResults: null,
  searching: false,
  searchToken: 0,
  bookmarks: [],
  recent: [],
  thumbSize: 176,
  folderMediaSort: 'modified',
  nestedShare: 1,
  includeArcOpacity: 10,
  searchRecursive: false,
  searchWildcards: false,
  searchRegex: false,
  searchHistory: [],
  searchError: null,
  filtering: false,
  defaultShell: 'default',
  modelSpin: true,
  playingScope: true,
  playingScopeOpacity: 100,
  uiSoundReactions: true,
  suppressFilmReactions: false,
  uiSoundStrength: 100,
  glintSpeed: 100,
  soundBands: normalizeSoundBands(),
  supportLegacy: true,
  soundFont: null,
  themeHue: DEFAULT_HUE,
  showPlaylists: false,
  trackLocationTab: 'new',
  reopenLastWindow: true,
  windowBounds: null,
  queueSplit: 0.66,
  selectedPlaylistId: null,
  clipboard: { paths: [], cut: false },
  preview: { open: true, token: 0 },
  media: {
    queue: [],
    index: -1,
    volume: 0.9,
    muted: false,
    playing: false,
    loop: true,
  },
  playlists: [],
  viz: {
    cache: new Map(),
    result: null,
    loading: false,
    error: null,
    partial: null,
    requestToken: 0,
    focusPath: null,
    selectedPath: null,
    key: null,
    tabKey: null,
    scanPath: null,
    watchPath: null,
  },
  renderLimit: 1500,
  booted: false,
};

export const app = {};

const TAB_KINDS = new Set(['queue', 'playlists']);

export function createTab(path, extra = {}) {
  const view = ['grid', 'list', 'viz'].includes(extra.view) ? extra.view : 'grid';
  const kind = TAB_KINDS.has(extra.kind) ? extra.kind : 'folder';
  const basePath = kind === 'folder' ? path : '';
  return {
    id: uid(),
    kind,
    path: basePath,
    history: [basePath],
    index: 0,
    view,
    sort: extra.sort || { key: 'name', dir: 1 },
    filter: extra.filter || 'all',
    query: '',
    showHidden: Boolean(extra.showHidden),
    scrollTop: 0,
  };
}

export function activeTab() {
  return state.tabs.find((tab) => tab.id === state.activeId) || null;
}

export function addRecent(path) {
  if (!path) return;
  const lower = path.toLowerCase();
  state.recent = [path, ...state.recent.filter((p) => p.toLowerCase() !== lower)].slice(0, 14);
}

const AUDIO_EXTS = new Set([
  'mp3', 'wav', 'flac', 'ogg', 'oga', 'm4a', 'aac', 'wma', 'opus', 'mid', 'midi', 'aiff',
  'mod', 'stm', 's3m', 's3z', 's3t', 's3i', 'xm', 'xmz', 'it', 'itz', 'mptm', 'mptmz', 'mdz',
]);
const VIDEO_EXTS = new Set(['mp4', 'mkv', 'avi', 'mov', 'wmv', 'flv', 'webm', 'm4v', 'mpg', 'mpeg', '3gp', 'm2ts', 'ogv']);

export function mediaKindOf(path, kind) {
  if (kind === 'audio' || kind === 'video') return kind;
  const ext = basename(path).split('.').pop().toLowerCase();
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return null;
}

function normalizeMediaItem(item) {
  if (!item || typeof item.path !== 'string' || !item.path) return null;
  const kind = mediaKindOf(item.path, item.kind);
  if (!kind) return null;
  return {
    path: item.path,
    name: typeof item.name === 'string' && item.name ? item.name : basename(item.path),
    kind,
  };
}

function restoreMedia(saved) {
  if (Array.isArray(saved.mediaQueue)) {
    state.media.queue = saved.mediaQueue.slice(0, 500).map(normalizeMediaItem).filter(Boolean);
  }
  if (Number.isFinite(saved.mediaIndex)) {
    state.media.index = clamp(Math.round(saved.mediaIndex), -1, state.media.queue.length - 1);
  }
  if (Number.isFinite(saved.mediaVolume)) {
    state.media.volume = clamp(saved.mediaVolume, 0, 1);
  }
  state.media.muted = saved.mediaMuted === true;
  state.media.loop = saved.mediaLoop !== false;
}

function normalizeSort(sort) {
  const keys = new Set(['name', 'size', 'modified', 'kind']);
  if (!sort || typeof sort !== 'object') return { key: 'name', dir: 1 };
  return {
    key: keys.has(sort.key) ? sort.key : 'name',
    dir: Number(sort.dir) < 0 ? -1 : 1,
  };
}

function normalizeWindowBounds(bounds) {
  if (!bounds || typeof bounds !== 'object') return null;
  const width = Number(bounds.width);
  const height = Number(bounds.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return bounds.maximized === true ? { maximized: true } : null;
  }
  return {
    x: Number.isFinite(Number(bounds.x)) ? Math.round(Number(bounds.x)) : 0,
    y: Number.isFinite(Number(bounds.y)) ? Math.round(Number(bounds.y)) : 0,
    width: Math.round(width),
    height: Math.round(height),
    maximized: bounds.maximized === true,
  };
}

export async function loadSession() {
  let saved = null;
  try {
    saved = await api.loadSettings();
  } catch {
    saved = null;
  }
  loadBindings(saved?.keybindings);
  if (saved && typeof saved === 'object') {
    if (Array.isArray(saved.bookmarks)) {
      state.bookmarks = saved.bookmarks
        .filter((b) => b && typeof b.path === 'string' && b.path)
        .map((b) => ({ id: b.id || uid(), name: String(b.name || b.path), path: b.path }));
    }
    if (Array.isArray(saved.recent)) {
      state.recent = saved.recent.filter((p) => typeof p === 'string' && p).slice(0, 14);
    }
    if (Array.isArray(saved.hiddenDevices)) {
      state.hiddenDevices = saved.hiddenDevices.filter((p) => typeof p === 'string' && p).slice(0, 50);
    }
    if (Number.isFinite(saved.thumbSize)) {
      state.thumbSize = clamp(saved.thumbSize, 120, 260);
    }
    if (['modified', 'name', 'size'].includes(saved.folderMediaSort)) {
      state.folderMediaSort = saved.folderMediaSort;
    }
    if (Number.isFinite(saved.nestedShare)) {
      state.nestedShare = snapNestedShare(saved.nestedShare);
    }
    if (Number.isFinite(saved.includeArcOpacity)) {
      state.includeArcOpacity = clamp(Math.round(saved.includeArcOpacity), 1, 50);
    }
    state.preview.open = saved.previewOpen !== false;
    state.searchRecursive = saved.searchRecursive === true;
    state.searchWildcards = saved.searchWildcards === true;
    state.searchRegex = saved.searchRegex === true;
    if (Array.isArray(saved.searchHistory)) {
      const seen = new Set();
      state.searchHistory = saved.searchHistory
        .filter((item) => typeof item === 'string' && item.trim())
        .filter((item) => {
          const lower = item.trim().toLowerCase();
          if (seen.has(lower)) return false;
          seen.add(lower);
          return true;
        })
        .map((item) => item.trim().slice(0, 200))
        .slice(0, 8);
    }
    state.defaultShell = ['default', 'cmd', 'powershell', 'git-bash'].includes(saved.defaultShell)
      ? saved.defaultShell
      : 'default';
    state.modelSpin = saved.modelSpin !== false;
    state.playingScope = saved.playingScope !== false;
    if (Number.isFinite(saved.playingScopeOpacity)) {
      state.playingScopeOpacity = clamp(Math.round(saved.playingScopeOpacity), 10, 100);
    }
    state.uiSoundReactions = saved.uiSoundReactions !== false;
    state.suppressFilmReactions = saved.suppressFilmReactions === true;
    if (Number.isFinite(saved.uiSoundStrength)) {
      state.uiSoundStrength = clamp(Math.round(saved.uiSoundStrength), 10, 100);
    }
    if (Number.isFinite(saved.glintSpeed)) {
      state.glintSpeed = clamp(Math.round(saved.glintSpeed), 10, 200);
    }
    state.soundBands = normalizeSoundBands(saved.soundBands);
    state.supportLegacy = saved.supportLegacy !== false;
    state.soundFont = typeof saved.soundFont === 'string' && saved.soundFont ? saved.soundFont : null;
    state.showPlaylists = saved.showPlaylists === true;
    state.trackLocationTab = saved.trackLocationTab === 'active' ? 'active' : 'new';
    state.hideRecycleBin = saved.hideRecycleBin === true;
    state.reopenLastWindow = saved.reopenLastWindow !== false;
    state.windowBounds = normalizeWindowBounds(saved.windowBounds);
    if (Number.isFinite(saved.queueSplit)) {
      state.queueSplit = clamp(saved.queueSplit, 0.25, 0.85);
    }
    if (Number.isFinite(saved.themeHue)) {
      state.themeHue = ((saved.themeHue % 360) + 360) % 360;
    }
    restoreMedia(saved);

    if (Array.isArray(saved.playlists)) {
      const names = new Set();
      for (const savedPlaylist of saved.playlists.slice(0, 40)) {
        if (!savedPlaylist || typeof savedPlaylist.name !== 'string') continue;
        const name = savedPlaylist.name.trim().slice(0, 80);
        if (!name || names.has(name.toLowerCase())) continue;
        names.add(name.toLowerCase());
        state.playlists.push({
          id: typeof savedPlaylist.id === 'string' && savedPlaylist.id ? savedPlaylist.id : uid(),
          name,
          items: Array.isArray(savedPlaylist.items)
            ? savedPlaylist.items.slice(0, 500).map(normalizeMediaItem).filter(Boolean)
            : [],
          updatedAt: Number.isFinite(savedPlaylist.updatedAt) ? savedPlaylist.updatedAt : 0,
        });
      }
    }
    if (state.playlists.some((playlist) => playlist.id === saved.selectedPlaylistId)) {
      state.selectedPlaylistId = saved.selectedPlaylistId;
    }

    if (Array.isArray(saved.tabs)) {
      for (const savedTab of saved.tabs) {
        if (!savedTab || typeof savedTab.path !== 'string') continue;
        const kind = savedTab.kind === 'queue' || savedTab.kind === 'playlists' ? savedTab.kind : 'folder';
        if (!savedTab.path && kind === 'folder') continue;
        state.tabs.push(
          createTab(savedTab.path, {
            kind,
            view: savedTab.view,
            sort: normalizeSort(savedTab.sort),
            filter: typeof savedTab.filter === 'string' ? savedTab.filter : 'all',
            showHidden: Boolean(savedTab.showHidden),
          })
        );
      }
    }
    const index = clamp(Number(saved.activeIndex) || 0, 0, Math.max(0, state.tabs.length - 1));
    state.activeId = state.tabs[index]?.id || null;
  }

  if (!state.tabs.length) {
    const tab = createTab(state.app?.home || '/');
    state.tabs = [tab];
    state.activeId = tab.id;
  }

  applyThemeHue(state.themeHue);
}

export function captureSession() {
  return {
    version: 1,
    keybindings: savedBindings(),
    tabs: state.tabs.map((tab) => ({
      path: tab.path,
      kind: tab.kind || 'folder',
      view: tab.view,
      sort: tab.sort,
      filter: tab.filter,
      showHidden: tab.showHidden,
    })),
    activeIndex: Math.max(0, state.tabs.findIndex((tab) => tab.id === state.activeId)),
    bookmarks: state.bookmarks,
    recent: state.recent,
    hiddenDevices: state.hiddenDevices,
    thumbSize: state.thumbSize,
    folderMediaSort: state.folderMediaSort,
    nestedShare: state.nestedShare,
    includeArcOpacity: state.includeArcOpacity,
    searchRecursive: state.searchRecursive,
    searchWildcards: state.searchWildcards,
    searchRegex: state.searchRegex,
    searchHistory: state.searchHistory,
    defaultShell: state.defaultShell,
    modelSpin: state.modelSpin,
    playingScope: state.playingScope,
    playingScopeOpacity: state.playingScopeOpacity,
    uiSoundReactions: state.uiSoundReactions,
    suppressFilmReactions: state.suppressFilmReactions,
    uiSoundStrength: state.uiSoundStrength,
    glintSpeed: state.glintSpeed,
    soundBands: normalizeSoundBands(state.soundBands),
    supportLegacy: state.supportLegacy,
    soundFont: state.soundFont,
    themeHue: state.themeHue,
    showPlaylists: state.showPlaylists,
    trackLocationTab: state.trackLocationTab,
    hideRecycleBin: state.hideRecycleBin,
    reopenLastWindow: state.reopenLastWindow,
    windowBounds: state.windowBounds,
    queueSplit: state.queueSplit,
    selectedPlaylistId: state.selectedPlaylistId,
    previewOpen: state.preview.open,
    mediaQueue: state.media.queue
      .slice(0, 200)
      .map((item) => ({ path: item.path, name: item.name, kind: item.kind })),
    mediaIndex: state.media.index,
    mediaVolume: state.media.volume,
    mediaMuted: state.media.muted,
    mediaLoop: state.media.loop,
    playlists: state.playlists.map((playlist) => ({
      id: playlist.id,
      name: playlist.name,
      updatedAt: playlist.updatedAt,
      items: playlist.items.map((item) => ({ path: item.path, name: item.name, kind: item.kind })),
    })),
  };
}

let saveTimer = 0;
let saving = false;
let saveAgain = false;

export async function saveSessionNow() {
  if (saving) {
    saveAgain = true;
    return;
  }
  saving = true;
  try {
    await api.saveSettings(captureSession());
  } catch {
    // Settings persistence is best-effort; never interrupt browsing.
  } finally {
    saving = false;
    if (saveAgain) {
      saveAgain = false;
      saveSessionNow();
    }
  }
}

export function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveSessionNow, 600);
}
