const tauri = globalThis.__TAURI__;
const IS_WINDOWS = /Windows/i.test(navigator.userAgent);

export function mediaUrl(path) {
  const encoded = encodeURIComponent(path || '');
  return IS_WINDOWS
    ? `http://media.localhost/${encoded}`
    : `media://localhost/${encoded}`;
}

export function gifUrl(path, mtime = 0) {
  const base = mediaUrl(path);
  return mtime ? `${base}?m=${mtime}` : base;
}

export function fontUrl(path, mtime = 0) {
  const encoded = encodeURIComponent(path || '');
  const base = IS_WINDOWS ? `http://font.localhost/${encoded}` : `font://localhost/${encoded}`;
  return mtime ? `${base}?m=${mtime}` : base;
}

export function pageUrl(path, mtime = 0) {
  const normalized = String(path || '').replace(/\\/g, '/');
  const encoded = normalized.split('/').map((part) => encodeURIComponent(part)).join('/');
  const base = IS_WINDOWS ? `http://page.localhost/${encoded}` : `page://localhost/${encoded}`;
  return mtime ? `${base}?m=${mtime}` : base;
}

function invoke(cmd, args) {
  if (!tauri?.core?.invoke) {
    return Promise.reject(new Error('Tauri bridge unavailable'));
  }
  return tauri.core.invoke(cmd, args);
}

export const api = {
  appInfo: () => invoke('app_info'),
  listPlaces: () => invoke('list_places'),
  recycleBinInfo: () => invoke('recycle_bin_info'),
  openRecycleBin: () => invoke('recycle_bin_open'),
  emptyRecycleBin: () => invoke('empty_recycle_bin'),
  networkPlaces: () => invoke('network_places'),
  networkComputers: () => invoke('network_computers'),
  crossDevicePlaces: () => invoke('cross_device_places'),
  listDir: (path, showHidden) => invoke('list_dir', { path, showHidden }),
  folderVcs: (path) => invoke('folder_vcs', { path }),
  folderCounts: (path, showHidden) => invoke('folder_counts', { path, showHidden }),
  folderSize: (path, showHidden) => invoke('folder_size', { path, showHidden }),
  folderMedia: (path, showHidden, sort, limit) =>
    invoke('folder_media', { path, showHidden, sort, limit }),
  openPath: (path) => invoke('open_path', { path }),
  openUrl: (url) => invoke('open_url', { url }),
  revealPath: (path) => invoke('reveal_path', { path }),
  shellMenuItems: (path) => invoke('shell_menu_items', { path }),
  shellMenuInvoke: (path, id) => invoke('shell_menu_invoke', { path, id }),
  copyText: (text) => invoke('copy_text', { text }),
  fileInfo: (path) => invoke('file_info', { path }),
  meshBounds: (path) => invoke('mesh_bounds', { path }),
  meshGeometry: (path) => invoke('mesh_geometry', { path }),
  archiveSummary: (path) => invoke('archive_summary', { path }),
  codeSummary: (path) => invoke('code_summary', { path }),
  extractArchive: (path, dest) => invoke('archive_extract', { path, dest }),
  isoInfo: (path) => invoke('iso_info', { path }),
  discSummary: (path) => invoke('disk_summary', { path }),
  textPreview: (path, maxBytes) => invoke('text_preview', { path, maxBytes }),
  copyPaths: (sources, destDir, cut) => invoke('copy_paths', { sources, destDir, cut }),
  deletePaths: (items) => invoke('delete_paths', { items }),
  createFolder: (parent, name) => invoke('create_folder', { parent, name }),
  renamePath: (path, newName) => invoke('rename_path', { path, newName }),
  concatAvailable: () => invoke('concat_available'),
  concatMedia: (paths, output, kind, quality) =>
    invoke('concat_media', { paths, output, kind, quality }),
  watchDirectory: (path) => invoke('watch_directory', { path }),
  thumbnail: (path, size, force = false) => invoke('thumbnail', { path, size, force }),
  cacheStats: () => invoke('thumbnail_cache_stats'),
  clearCache: () => invoke('clear_thumbnail_cache'),
  vizScan: (path, includeHidden, nestedShare = 1) =>
    invoke('viz_scan', { path, includeHidden, nestedShare }),
  vizCacheGet: (key) => invoke('viz_cache_get', { key }),
  vizCachePut: (key, savedAt, result) => invoke('viz_cache_put', { key, savedAt, result }),
  cancelScan: () => invoke('cancel_scan'),
  vizWatch: (path) => invoke('viz_watch', { path }),
  searchFiles: (path, query, limit, includeHidden, wildcards, regex) =>
    invoke('search_files', { path, query, limit, includeHidden, wildcards, regex }),
  filterNames: (names, query, wildcards, regex) =>
    invoke('filter_names', { names, query, wildcards, regex }),
  loadSettings: () => invoke('load_settings'),
  saveSettings: (settings) => invoke('save_settings', { settings }),
  saveFileDialog: (options) => invoke('plugin:dialog|save', { options }),
  savePng: (path, data) => invoke('save_png', { path, data }),
  saveBytes: (path, data) => invoke('save_bytes', { path, data }),
  takeLaunchPath: () => invoke('take_launch_path'),
  openWindowMenu: () => invoke('open_window_menu'),
  installExplorerMenu: () => invoke('install_explorer_menu'),
  uninstallExplorerMenu: () => invoke('uninstall_explorer_menu'),
  explorerMenuStatus: () => invoke('explorer_menu_status'),
  installUpdate: () => invoke('install_update'),
  terminalShells: () => invoke('terminal_shells'),
  terminalStart: (path, shell, cols, rows) => invoke('terminal_start', { path, shell, cols, rows }),
  terminalRead: (id) => invoke('terminal_read', { id }),
  terminalWrite: (id, data) => invoke('terminal_write', { id, data }),
  terminalResize: (id, cols, rows) => invoke('terminal_resize', { id, cols, rows }),
  terminalClose: (id) => invoke('terminal_close', { id }),
};

export function listen(event, handler) {
  if (!tauri?.event?.listen) {
    return Promise.resolve(() => {});
  }
  return tauri.event.listen(event, handler);
}
