# Internals

Alt File Explorer is a [Tauri 2](https://tauri.app/) application: one Rust process hosts a native window and a
WebView, and the entire interface is plain ES modules loaded from `ui/`. There is no bundler, no Node runtime and
no separate frontend dev server — Tauri embeds `ui/` into the executable at compile time
(`frontendDist: ../ui` in [tauri.conf.json](../src-tauri/tauri.conf.json)), so a UI change only reaches the binary
after `cargo build`. New files under `ui/` additionally need `touch src-tauri/build.rs` so Cargo re-embeds the
resource.

The split of responsibilities is strict:

- **Rust** ([src-tauri/src](../src-tauri/src)) owns the filesystem, decoders, processes, native shell integration
  and all persistence. It exposes Tauri commands and four custom protocols.
- **JavaScript** ([ui/js](../ui/js)) owns state, rendering, keyboard handling and media engines. It reaches the
  backend through `window.__TAURI__.core.invoke`, wrapped by [api.js](../ui/js/api.js).

## Process and startup

`src-tauri/src/main.rs` calls `lib::run()` in [lib.rs](../src-tauri/src/lib.rs), which:

1. Waits for a previous process left behind by an in-place update (`update::wait_for_previous`), then cleans up
   updater leftovers (`update::cleanup`).
2. Parses `--path <dir>` / `--path=<dir>` into a pending launch path.
3. In portable mode, points `WEBVIEW2_USER_DATA_FOLDER` at `<data>/webview` on Windows before the window exists.
4. Registers the single-instance plugin: a second launch forwards its `--path` through the `open-path` event and
   focuses the running window instead of opening a new one.
5. Registers the `thumb`, `media`, `font` and `page` protocols.
6. Resolves the data directories, creates `AppState`, and prunes the thumbnail cache on a background thread.
   The window is created hidden (`visible: false`); setup applies the saved bounds from `settings.json`
   through `settings::restore_window_bounds` (size, then position if it still overlaps a monitor, then
   maximize) and only then shows and focuses it.
7. On Windows, starts the drive watcher (`fsops::watch_drives`).

The frontend boots from [index.html](../ui/index.html) → [main.js](../ui/js/main.js), which loads settings/session
in [state.js](../ui/js/state.js), renders the sidebar, opens the last tabs, starts watchers and wires keyboard
dispatch. [winbounds.js](../ui/js/winbounds.js) subscribes to `onMoved`/`onResized` and writes the window's
physical position and inner size into the session (debounced; skipped while maximized or minimized) whenever
**Settings → Reopen at last position and size** is on.

`AppState` ([lib.rs](../src-tauri/src/lib.rs)) holds the data directory, the thumbnail directory, the portable
flag, the visualization generation counter, the directory watcher handles and the pending launch path.

## Command surface

Commands are declared in the `invoke_handler` in [lib.rs](../src-tauri/src/lib.rs) and mirrored one-to-one in
[api.js](../ui/js/api.js):

| Area | Commands |
| --- | --- |
| App and Windows integration | `app_info`, `take_launch_path`, `open_window_menu`, `install_explorer_menu`, `uninstall_explorer_menu`, `explorer_menu_status` |
| Browsing | `list_dir`, `list_places`, `file_info`, `folder_counts`, `folder_size`, `folder_media`, `watch_directory` |
| Search | `search_files`, `filter_names` |
| Previews | `text_preview`, `mesh_bounds`, `mesh_geometry`, `thumbnail`, `thumbnail_cache_stats`, `clear_thumbnail_cache` |
| Archives and discs | `archive_summary`, `disc_summary`, `archive_extract`, `iso_info` |
| Network | `network_places`, `network_computers`, `cross_device_places` |
| File operations | `open_path`, `open_url`, `reveal_path`, `copy_text`, `copy_paths`, `delete_paths`, `recycle_bin_info`, `recycle_bin_open`, `empty_recycle_bin`, `create_folder`, `rename_path`, `concat_available`, `concat_media` |
| Visualization | `viz_scan`, `cancel_scan`, `viz_watch`, `viz_cache_get`, `viz_cache_put` |
| Shell menu | `shell_menu_items`, `shell_menu_invoke` |
| Storage | `load_settings`, `save_settings`, `save_png`, `save_bytes` |
| Terminal | `terminal_shells`, `terminal_start`, `terminal_read`, `terminal_write`, `terminal_resize`, `terminal_close` |
| Updater | `install_update` |

Long or blocking work (recursive scans, search, archive decoding, shell thumbnails) runs inside
`spawn_blocking` or a dedicated thread, so the IPC thread never stalls. Scans and visualizations are
cancellable by generation number rather than by killing threads.

## Protocols and events

Tauri exposes the custom protocols as `scheme://localhost/<path>` on Linux and as
`http://scheme.localhost/<path>` on Windows, because WebView2 only routes HTTP-style origins. [api.js](../ui/js/api.js)
builds the URL for the current platform.

| Protocol | Serves | Notes |
| --- | --- | --- |
| `thumb` | Cached thumbnail files (`<64-hex>.jpg` / `.png`) | Names are validated as 64 hex digits before the file is read; responses carry `Cache-Control: immutable`. The backend constructs these URLs in `thumbs::url_for`. |
| `media` | Original image/video/audio bytes | Supports HTTP `Range` and CORS headers, so large media streams and GIF hover playback work without copying files into the app. |
| `font` | `.ttf`/`.otf`/`.woff`/`.woff2` bytes | Sets the matching `font/*` media type so the UI can register a live `FontFace`. |
| `page` | HTML files plus sibling assets, and Markdown rendered to HTML | Used by sandboxed card frames; assets resolve relative to the page's own folder. |

Backend-to-frontend events:

| Event | Payload | Purpose |
| --- | --- | --- |
| `fs:changed` | `{ kind, paths }` | Non-recursive folder watching ([fsops.rs](../src-tauri/src/fsops.rs)); the active tab refreshes. |
| `drives:changed` | — | A drive was added/removed; the sidebar reloads places. |
| `open-path` | path | A second instance forwarded its `--path` argument. |
| `viz:partial` | scan counters and a summary tree | Progressive treemap drawing during a scan. |
| `viz:changed` | path | The visualized subtree changed on disk; it re-scans. |
| `op:progress` | item counts | Long copy operations update the file-operation queue. |
| `update:progress` / `update:done` | phases and report | Update download/install feedback. |

## Kind classification and listings

[paths.rs](../src-tauri/src/paths.rs) owns path normalization, home/drive expansion, hidden/reparse detection and
the extension → kind table used everywhere (`classify`). [fsops.rs](../src-tauri/src/fsops.rs) renders a directory
entry with that classification, follows symlinks only for metadata, and caps a listing at 20,000 entries so a
runaway folder cannot freeze the UI.

Before classifying, listing asks [legacy.rs](../src-tauri/src/legacy.rs) `identify(path, ext, size)`. It reads at
most 13 KB and returns a label only when the format test passes; when it does, the entry's kind becomes `legacy`
and the label travels with it. Detection is always computed; the **Support Legacy File Formats** setting is applied
in the frontend, which strips legacy kinds and the Legacy filter when it is off.

Directories also get a `vcs` field: one existence check inside the child for `.git`, `.svn`, then `CVS`/`.cvs`
(in that order, `git` winning), which the grid renders as a faint `.git`/`.svn`/`.cvs` stamp and the list as a tiny
tag on the folder icon.

Inside a Git repository, [gitinfo.rs](../src-tauri/src/gitinfo.rs) runs `git status --porcelain -z
--untracked-files=all` scoped to the listed folder, so `.gitignore`, nested ignore files, `.git/info/exclude`, and
the user's global excludes decide what counts as untracked. Untracked file paths and every ancestor directory are
cached with the folder's Git metadata; file entries get `untracked: true` when they match the first set, and folder
entries get `untracked: true` when they appear in the second. Both render as a bare orange `U`, with a distinct
tooltip for files and containing folders.

Folder metadata is lazy and budgeted:

- `folder_counts` counts immediate children for the folder card.
- `folder_size` walks recursively with a 300,000-entry / 1.5-second budget and reports `truncated` when it stops
  early, so the card can show `+`.
- `folder_media` returns the image/video thumbnails for a mosaic only when media files are more than half of the
  folder's files.

## Thumbnail pipeline

[thumbs.rs](../src-tauri/src/thumbs.rs) is the only thumbnail producer.

**Cache key.** `blake3(revision | path | size | mtime | requested size)` produces the file name. The cache is
content-independent but path-specific; changing a file or asking for a new card size creates a new key, so
entries are immutable. The cache directory is pruned at startup and whenever it grows past 512 MB, removing the
oldest files until it is back to 80%. The card grid requests 192–512 px thumbnails.

**Candidates.** Images, video, audio, executables, shortcuts, documents (except `txt`/`md`/`markdown`/`log`/`csv`/
`tsv`/`rtf`) and the four renderable model formats.

**Sources, in order:**

1. **Native image decode** with EXIF orientation. If the decoder cannot read the format, Windows falls back to the
   shell image factory; Linux returns no thumbnail.
2. **Models** (`stl`, `obj`, `ply`, `3mf`) through [mesh.rs](../src-tauri/src/mesh.rs),
   [threemf.rs](../src-tauri/src/threemf.rs) and the software rasterizer in [render.rs](../src-tauri/src/render.rs):
   orthographic fit, 2× supersampled z-buffer, two-sided Lambert shading, depth fade. 3MF carries per-facet colors
   from materials, filaments and painted regions.
3. **PDF** first page: the Windows PDF engine, or `pdftoppm` on Linux. Encrypted PDFs are detected by scanning the
   trailer for `/Encrypt`; the thumbnail call returns `locked` instead of an image.
4. **Windows shell** for everything else (video/audio posters, Office documents, executable and shortcut icons).
   Linux has no shell equivalent, so those formats keep their kind icon.

Thumbnails are converted to RGB and encoded as JPEG at quality 84, except ISO autorun icons which are cached as PNG.

## Preview and playback

[preview.js](../ui/js/preview.js) composes the pane; it never does heavy parsing itself.

- **Text** comes from `fsops::text_preview`: up to 96 KB is read (clamped to 2 MB), UTF-16 LE/BE by BOM, UTF-8
  otherwise, with binary detection. The UI displays at most 14,000 characters and marks truncation and encoding.
  Recognized source extensions are tokenized by [highlight.js](../ui/js/highlight.js) — a single escaped pass over
  comments, strings, numbers, keywords, types, calls, `#` directives and CSS properties, plus a tag/attribute mode
  for markup; unknown text stays plain escaped.
- **Images** are shown at natural size with dimensions. GIFs switch between the still thumbnail and the animated
  original (through the `media` protocol) on hover.
- **Audio** is decoded by the WebView; [waveform.js](../ui/js/waveform.js) streams peaks and draws the waveform.
  Clicking it seeks. The same waveform module feeds the player bar. Files over the 48 MB waveform budget are
  flagged `note: 'large'`; [preview.js](../ui/js/preview.js) keeps the placeholder peaks when idle and, while
  that file is playing, draws a live spectrum from `readSoundSpectrum`/`readSoundWaveform` in the inline
  `.audio-wave` canvas, restoring the placeholder and its note when playback pauses or stops.
- **Video** uses a poster plus an inline `<video>`; preview and player bar stay in sync for the same file, and the
  timeline scrubs on hover. For audio and video previews the action row's **Play** button follows the same
  `onPlayback` snapshot: **Stop** while the file is the playing queue item (it calls the player's `stopPlayback`,
  which clears the engine and hides the bar), **Play** while that item is paused (resuming via `togglePlay`).
- **MIDI** is rendered by the generative synth in [midi.js](../ui/js/midi.js) or, when selected, by the parsed
  SoundFont in [sf2.js](../ui/js/sf2.js). Both feed the normal audio pipeline and produce a rendered waveform.
- **Tracker modules** are decoded in [tracker.js](../ui/js/tracker.js) and
  [tracker-formats.js](../ui/js/tracker-formats.js) (pattern data, samples, per-channel panning), mixed in the
  player, and rendered as a pattern grid. [tracker-export.js](../ui/js/tracker-export.js) encodes single samples
  to WAV, FLAC or OGG Vorbis (the Vorbis encoder is the vendored `wasm-media-encoders` build in `ui/vendor/`).
- **Audio-reactive grid**: while audio plays, [player.js](../ui/js/player.js) taps the engine through three
  configurable band chains that share a zero-gain sink. Each chain runs two cascaded high-pass and two
  cascaded low-pass biquads (Q 0.7) into its own time-domain analyser (fft sizes 2048, 1024 and 256 for bass,
  mids and treble). Defaults are bass 20–170 Hz, mids 240–2200 Hz and treble 3000–20000 Hz, stored as
  `state.soundBands` and retuned live by `applySoundBandSettings`. Bass RMS is smoothed against an adaptive
  baseline with a rising-edge gate and drives `--beat`; mid energy advances a hue phase that feeds `--beat-rgb`
  (the theme hue plus that phase, easing back when mids stop); treble transients drive `--treble` and advance
  `--spark-angle`, with `state.glintSpeed` (10–200%) scaling the travel rate. `state.playingScope` and
  `playingScopeOpacity` toggle and fade the playing card's scope (`--audio-scope-opacity`);
  `state.uiSoundReactions` and `uiSoundStrength` gate and scale the interface reactions
  (`--audio-ui-strength`). `state.suppressFilmReactions` clears the interface reaction loop while a video is
  the playing item without changing the CSS strengths, so audio reacts normally afterwards.
  `readSoundSpectrum` samples the full analyser across 20 Hz–20 kHz in log steps for the Settings band editor.
  [app.css](../ui/app.css) uses the variables for the grid thumbnail pulse, sliding pulse color and
  conic-gradient rim sparkle; all variables clear when playback stops, pauses or mutes, and reduced motion
  hides the effects.
- **Playing track location**: the playing filename in the player bar is a button (`locatePlayingTrack` in
  [player.js](../ui/js/player.js)) that calls `app.revealPath`, backed by `files.revealPath` through the bridge
  in [main.js](../ui/js/main.js). `state.trackLocationTab` opens the file's folder in a new tab by default
  (`'new'`) or reuses the active tab (`'active'`) before selecting the file; it is exposed under
  **Settings → Playback → Playing track opens in**.
- **Models** stream packed triangle corners from `mesh_geometry` into the WebGL viewer in
  [model.js](../ui/js/model.js), which rotates slowly unless **Rotate 3D models** is off.
- **HTML/Markdown** cards are not part of the preview pane: [pages.js](../ui/js/pages.js) mounts a sandboxed
  `page://` iframe per visible card and recycles a bounded pool (16 frames) with an IntersectionObserver.
- **Related files** for text entries: the file's own `code_summary` includes are resolved against the current
  listing ([codeview.js](../ui/js/codeview.js) `relatedIncludes`), and cached tile summaries are scanned for
  files that include it (`relatedSources`). [files.js](../ui/js/files.js) `relatedFilesFor` joins the two and the
  pane lists them below the metadata; each row calls `revealPath`, which navigates to the target's folder and
  selects it. The same resolution powers the include arcs and their `Alt`+click.
- **Playlists and queue** live in [player.js](../ui/js/player.js); loop, volume and queue state are part of the
  saved session. The playlist browser tab ([playlistbrowser.js](../ui/js/playlistbrowser.js)) renders every saved
  playlist as an accordion with inline rename, handle-drag reordering, per-track removal and M3U export. Its
  mutations go through the player helpers (`renamePlaylist`, `removePlaylistTrack`, `deletePlaylistById`) so the
  queue, sidebar and player bar stay in sync.

## Archives, extracts and discs

[archive.rs](../src-tauri/src/archive.rs) produces the summary shown on cards, in Details and in the preview:
format, best-guess content type, counts, total uncompressed bytes, the first six entries, lock state and
truncation. It parses headers only:

- ZIP central directory (including Zip64), TAR block headers, gzip/bzip2 streams with tar sniffing, plain
  gzip/bzip2, RAR 4/5 block walks, and 7Z headers (decoded through `sevenz-rust2` when encoded).
- Budgets: 256 MB scanned, 200,000 entries, 64 MB central directory; anything cut short is marked `truncated`.
- Encryption flags (ZIP bit 0, RAR encryption headers, 7Z AES coders) mark the summary `locked`; the UI replaces
  contents with a padlock.
- Content type is a vote over entry extensions, with `.exe` promoting the archive to **Application**.

[extract.rs](../src-tauri/src/extract.rs) unpacks through `zip`, `tar` + flate2/bzip2, `sevenz-rust2`, and external
`bsdtar`/`7z`/`unrar` for RAR. Entry paths are sanitized so nothing escapes the destination folder.

Disc images use dedicated readers:

- [iso.rs](../src-tauri/src/iso.rs) parses ISO 9660, Joliet and UDF, resolves paths and reads files, extracts the
  autorun label (`.disk/info` fallback) and decodes the autorun icon from ICO/PNG/BMP or PE resources into the
  thumbnail cache. It also builds the recursive contents summary.
- [disk.rs](../src-tauri/src/disk.rs) handles Atari ATR, DI, XFD and APE ProSystem images: sector mapping through
  the boot layout, DOS 2.x/MyDOS directory and VTOC walks.
- DCM/DC3/DSK and ATX are recognized as discs but have no readable directory; the UI says contents are
  unavailable instead of hiding the tile.

## Search

[search.rs](../src-tauri/src/search.rs) has two paths:

- `search_files` walks recursively with the `ignore` crate's gitignore rules (hidden optionally included),
  matching names with fuzzy subsequence scoring or with wildcard/regex patterns, and stops at a bounded result
  limit.
- `filter_names` scores an already-listed set of names for the instant, in-folder filter without touching disk.

Both refuse oversized queries, and the recursive walk runs on the blocking pool.

The toolbar search box also keeps `state.searchHistory` — up to eight recent queries, deduplicated
case-insensitively and saved in the session. `rememberSearch` records a query only on `Enter` with a non-path
query or when a suggestion is picked; `#search-suggest` filters that list as you type, applies an entry on click
or `Enter`, steps with wrapping `↑`/`↓`, and closes on the first `Escape` (a second `Escape` clears the query).

## Treemap

[viz.rs](../src-tauri/src/viz.rs) scans recursively with no entry cap, streams `viz:partial` snapshots and
supports cancellation through a generation counter. The returned tree is nested: root and its children are
complete, and deeper levels are expanded only into folders whose size exceeds the **depth threshold** percentage
of their parent, up to a depth and node budget. Settings offers the threshold as a preset combo box
(1–50%, default 1% "Deepest nesting"). Besides the tree it returns largest files and extension stats.

[vizcache.rs](../src-tauri/src/vizcache.rs) persists completed scans to `<data>/viz-cache` as gzipped JSON
(256 MB / 48-entry budget). [viz.js](../ui/js/viz.js) keeps an in-memory LRU, draws nested levels with decreasing
opacity, watches the visualized folder for changes, merges refreshed scans in place, and keeps up to six canvas
snapshots (`captureSnapshot`/`applySnapshot`) so switching back to a visualization tab restores its drawn view
without a scan or repaint. It treats a cache entry not opened for 15 minutes as stale: it renders immediately
and re-scans in the background.

## Sidebar discovery

[network.rs](../src-tauri/src/network.rs) runs two independent discovery paths on their own threads with time
budgets, because offline machines can stall either call for minutes: `WNetEnumResourceW` for the browse list, and
the Windows shell Network folder for machines the browse list misses. Results are merged and deduplicated.

Cross Device enumerates linked gadgets from `%USERPROFILE%\CrossDevice`. The sidebar checks portable devices once a
minute and on window focus and dims entries whose gadget is gone; hidden entries are stored in the session so
they stay hidden until the device reconnects.

The Recycle Bin / Trash row sits at the end of `#drive-list` on Windows and Linux. `recycle_bin_info` returns
`{ name, count, size }`: Windows calls `SHQueryRecycleBinW`; Linux counts top-level entries under
`$XDG_DATA_HOME/Trash/files` with recursive bytes and polls the desktop's own name through `gio info` on
`trash:///`, falling back to a locale map (`en_GB` → *Rubbish Bin*, otherwise *Trash*). The sidebar refreshes it at
boot, on focus, after in-app deletes, after emptying and on a 30-second interval that only runs while the window
has focus. **Open** launches `explorer.exe shell:RecycleBinFolder` on Windows or `xdg-open`/`gio open trash:///`
on Linux; **Empty** calls `SHEmptyRecycleBinW` (the shell's own dialogs) or `gio trash --empty` with a local
`files/` + `info/` purge fallback, after an app confirmation on Linux. `state.hideRecycleBin` removes the row and
skips polling.

## File operations and the queue

[ops.js](../ui/js/ops.js) implements the queue: operations are serialized, each emits progress, and the queue
view ([queue.js](../ui/js/queue.js)) renders it in a dedicated tab split into an active list and a Completed
list below a persisted draggable divider. Copy/move use `fsops::copy_paths` with the
`cut` flag (collision-safe target names via `unique_target`), delete uses the `trash` crate, extraction
delegates to `archive_extract`, and concatenation to [concat.rs](../src-tauri/src/concat.rs), which locates
`ffmpeg`/`ffprobe` (override env, exe dir, PATH and common install dirs), probes and normalizes the inputs,
runs the concat filter into a temp file and renames it over the target. Long operations report progress
through `op:progress`. Rename, new folder, properties, reveal and open stay synchronous commands.

Tabs carry a `kind` of `folder`, `queue` or `playlists`. Non-folder tabs have an empty path and history,
skip directory listing and status calculations in [files.js](../ui/js/files.js), and are dispatched by
`applyView` in [main.js](../ui/js/main.js) to their own pane; the session stores the kind so the tab restores.

Switching away from a folder tab stashes its rendered DOM (`stashActiveView` in [files.js](../ui/js/files.js))
and switching back restores it (`restoreView`) without the paint-brush loader; navigating within the tab
discards the stash. A 15-minute, 32-entry listing cache lets the return refresh run silently: the fresh listing
is diffed against the cached one with `listingEntryDiff`/`listingChanged` in [util.js](../ui/js/util.js), and
`patchFilesView` updates only added, removed or changed entries. Lazy card jobs (details, fonts, pages, SoundFont
previews) apply their results even when the card node is detached so stashed views finish enriching. Tests for
the diff helpers live in `scripts/test-listingdiff.mjs`.

## Windows-specific systems

- [shellmenu.rs](../src-tauri/src/shellmenu.rs) enumerates `IContextMenu` verbs (including submenus and shell
  extensions) for the System Menu and invokes the chosen verb with the original path. Icons come from the menu
  items' own `hbmpItem` bitmaps (32-bpp DIB sections are read directly) or from owner-drawn items, which are
  rendered off-screen by replaying `WM_MEASUREITEM`/`WM_DRAWITEM`. Each popup is initialized with
  `WM_INITMENUPOPUP` (carrying its index in the parent menu) before it is read, and the reader pumps window
  messages for up to a second so asynchronous flyouts such as **Include in library** finish enumerating before
  the snapshot is taken. `Alt+right-click` ([files.js](../ui/js/files.js)) opens the shell menu without the app
  menu.
- [lib.rs](../src-tauri/src/lib.rs) registers/unregisters **Explore in AltFile** under
  `HKCU\Software\Classes\Directory\shell\AltFileExplore` and `...\Directory\Background\shell\AltFileExplore` via
  `reg.exe`, and implements the title-bar menu with `GetSystemMenu`/`TrackPopupMenu`.
- [update.rs](../src-tauri/src/update.rs) asks the GitHub releases API, picks the NSIS setup or the raw portable
  executable, downloads it, and either runs the setup in silent update mode or replaces the executable and
  relaunches. A successor process waits for its predecessor's PID before claiming the single-instance lock.

## Terminal

[terminal.rs](../src-tauri/src/terminal.rs) hosts PTYs through `portable-pty`: it lists available shells
(cmd/PowerShell/Git Bash on Windows, the default shell elsewhere), starts sessions, and exposes read/write/resize/
close commands. [terminal.js](../ui/js/terminal.js) renders xterm.js. Sessions are shut down when the window is
destroyed.

## Storage

[settings.rs](../src-tauri/src/settings.rs) reads and writes `<data>/settings.json` with a temp-file + rename so a
crash cannot leave a half-written file. The single file holds the whole snapshot built by `captureSession` in
[state.js](../ui/js/state.js): keybindings, tabs, bookmarks, recent folders, hidden devices, playback and playlist
state, preview preferences, search history, the recycle-bin hide toggle, the legacy-format toggle, the
reopen-window toggle, the last window bounds, the playing-track tab preference, and the Audiovisuals settings
(scope toggle/opacity, interface reactions toggle/strength, film suppression, glint speed and `soundBands`).
Saving is debounced and best-effort; a failed save never interrupts browsing. `settings.rs` also contains the
startup restore: bounds outside 320–20000 px are ignored, a position that no longer overlaps any monitor is
replaced by centering, and maximize is applied last.

## Settings and What's New

[settings.js](../ui/js/settings.js) builds the tabbed Settings dialog (General and Keyboard shortcuts) with live
search filtering. The Settings and What's New modals share a fixed maximal `calc(100vh - 70px)` height with a
flexed scrolling body, so their footer buttons stay in place as content or pages change. The Audiovisuals band
editor draws bass, mids and treble on one 20 Hz–20 kHz log axis; each `.band-range` moves the whole band on a
center drag while `.band-handle` edges resize it, with keyboard support, a minimum width ratio of 1.5, snapped
frequencies and **Reset** to defaults. While audio plays, ~33 ms animation frames draw per-lane spectrum
canvases from `readSoundSpectrum` (brighter inside the selected range), smooth the in-range level into
`--band-level` and pulse the band fill; the loop stops when playback pauses, the dialog closes or reduced
motion is requested.

What's New groups `RELEASE_NOTES` by date into `RELEASE_DIGESTS`; each page is a daily digest containing every
version shipped on that date. **Newer** and **Older** step between days, and the modal's fixed height keeps
those buttons from moving between pages.

[export.rs](../src-tauri/src/export.rs) writes the two user-chosen outputs: validated PNG bytes for treemap
exports and arbitrary base64 bytes for tracker sample exports.

Data locations are documented in the README under **Transparent Footprint**.

## UI module map

| Module | Responsibility |
| --- | --- |
| [main.js](../ui/js/main.js) | Bootstrap, tab/navigation model (including pointer-drag tab reordering and per-tab view stashing), command dispatch, keyboard routing, overlays |
| [state.js](../ui/js/state.js) | Global state, settings/session load and debounced save |
| [settings.js](../ui/js/settings.js) | Settings dialog, Audiovisuals band editor, daily-digest What's New |
| [api.js](../ui/js/api.js) | Command wrappers, protocol URL builders, event listening |
| [files.js](../ui/js/files.js) | Grid/list rendering, incremental patching, view stash, selection, focus, drag out, thumbnail scheduling, card tiles |
| [preview.js](../ui/js/preview.js) | Preview pane, metadata, text/media panels |
| [player.js](../ui/js/player.js) | Playback queue, audio engines, audio-reactive analysis, playlists |
| [playlistbrowser.js](../ui/js/playlistbrowser.js) | Playlist browser tab: accordion, inline rename, reorder, track trimming, M3U export |
| [ops.js](../ui/js/ops.js) / [queue.js](../ui/js/queue.js) | File operations and the operations tab |
| [concat.js](../ui/js/concat.js) | Concatenate dialog: drag ordering, target format and quality, queue handoff |
| [dialogs.js](../ui/js/dialogs.js) | Toasts, prompts, confirms, properties and modal shell |
| [sidebar.js](../ui/js/sidebar.js) | Places, bookmarks, network and Cross Device groups, playlists |
| [palette.js](../ui/js/palette.js) | Command palette and quick paths |
| [keyboard.js](../ui/js/keyboard.js) | Keymap definitions, rebinding and chord capture |
| [details.js](../ui/js/details.js) | Lazy Details column (counts, pixels, durations, bounds, archive/disc info) |
| [codeview.js](../ui/js/codeview.js) | Symbol tags, include resolution, arc geometry, related-file helpers |
| [highlight.js](../ui/js/highlight.js) | Preview syntax highlighting tokenizer |
| [viz.js](../ui/js/viz.js) | Treemap rendering, caching, drill-down, live refresh |
| [chipfit.js](../ui/js/chipfit.js) / [mosaic.js](../ui/js/mosaic.js) / [marquee.js](../ui/js/marquee.js) | Filter pill fitting, folder mosaics, rubber-band geometry |
| [pathcomplete.js](../ui/js/pathcomplete.js) | Path-bar completion |
| [fonts.js](../ui/js/fonts.js) / [pages.js](../ui/js/pages.js) | Font specimens and sandboxed page cards |
| [model.js](../ui/js/model.js) | WebGL model viewer |
| [midi.js](../ui/js/midi.js) / [sf2.js](../ui/js/sf2.js) | General MIDI synth and SoundFont parsing |
| [tracker.js](../ui/js/tracker.js), [tracker-formats.js](../ui/js/tracker-formats.js), [tracker-export.js](../ui/js/tracker-export.js) | Module playback, decoders, sample export |
| [waveform.js](../ui/js/waveform.js) | Peak extraction and waveform drawing |
| [systemmenu.js](../ui/js/systemmenu.js) | System Menu bridge |
| [terminal.js](../ui/js/terminal.js) | xterm.js terminal pane |
| [updates.js](../ui/js/updates.js) | Update check, download progress, install |
| [midtrunc.js](../ui/js/midtrunc.js) | Middle-ellipsis fitting for names and paths marked with `data-mid` |
| [winbounds.js](../ui/js/winbounds.js) | Window geometry capture for the reopen-at-last-position setting |
| [icons.js](../ui/js/icons.js) / [util.js](../ui/js/util.js) | Inline SVG icons and formatting/path/listing-diff helpers |

Middle ellipsis ([midtrunc.js](../ui/js/midtrunc.js)): anything carrying `data-mid="name"` or `data-mid="path"`
is fitted by a `MutationObserver` on child/text changes plus one `ResizeObserver` per pane, coalesced into a
single animation frame. Widths come from a canvas `measureText` with the element's computed font; a binary
search picks the longest head/tail split that fits, keeping the extension for names and the last path segment
for paths. A `scrollWidth` check gates the split so text that already fits is left untouched, the original
markup (including `<mark>` search highlights) is stored for restore, and the full string is set as a tooltip.

## Platform differences

| Feature | Windows | Linux |
| --- | --- | --- |
| Image fallback | Shell image factory | Built-in decoder only |
| Video posters | Shell | `ffmpeg` |
| PDF pages | Windows PDF engine | `pdftoppm` (poppler-utils) |
| Office/document thumbnails | Shell, when a handler is installed | None |
| Executable icons | Shell icons | None |
| System Menu, window menu, Explorer registration | Yes | Hidden |
| Network / Cross Device sidebar groups | Yes | Hidden |
| Recycle Bin / Trash sidebar entry | Recycle Bin via shell APIs | Local Trash with desktop name |
| Terminal shells | cmd, PowerShell, Git Bash | Default shell from `$SHELL` |

## Tests

Rust unit tests live beside the code (`#[cfg(test)]` modules in the backend files, covering classification,
archive parsing, ISO/UDF, Atari disks, legacy sniffers, mesh bounds, source-code summaries, git metadata,
the rasterizer, extraction safety and merge rules). Frontend logic with no DOM dependency is tested from
`scripts/` with plain Node scripts (`test-chips.mjs`, `test-codeview.mjs`, `test-highlight.mjs`,
`test-keyboard.mjs`, `test-marquee.mjs`, `test-midtrunc.mjs`, `test-mosaic.mjs`, `test-tracker.mjs`).
