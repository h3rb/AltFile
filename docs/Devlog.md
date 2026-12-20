# Devlog

A chronological record of how Alt File Explorer was built, from an empty repository on 2026-11-03 to the
current tree. It is reconstructed from the session export kept in `untracked/` (214 requests), later session
transcripts, the git history and the published GitHub release notes; every milestone below corresponds to a real
commit or release.

**Shape of the project so far:** 239 user requests, 54 commits, 41 tags (`preview`, `v0.1.0`, `v0.2.0`–`v0.2.38`)
and 40 published releases (including the `preview` pre-release) in seven weeks. Development runs in request
batches: a feature request or a group of related refinements, then "commit, push, tag, release", which produces
one broad commit, one annotated tag and one release — carrying five platform assets since `v0.2.8`.

## Timeline

| Version | Tagged | Commit | Theme |
| --- | --- | --- | --- |
| `preview` | 2026-11-03 | `b1dbf2d` | Initial portable build, pre-release |
| `v0.1.0` | 2026-11-04 | `4d5a755` | First tagged release: explorer core, media, treemap, System Menu |
| `v0.2.0` | 2026-11-04 | `115fc99` | Archive previews, network shares, 3D thumbnails, playlists |
| `v0.2.1` | 2026-11-04 | `1759d9a` | 3D orientation patch (tag only, no release object) |
| `v0.2.2` | 2026-11-05 | `8e36f6c` | HTML thumbnails, drag-out, 3D controls, theme hue |
| `v0.2.3` | 2026-11-11 | `7724f85` | 7z, Explorer context menu, playlist sidebar |
| `v0.2.4` | 2026-11-11 | `ba47c12` | Move audio waveform to the list view |
| `v0.2.5` | 2026-11-11 | `8021aaa` | Brighter list-view waveforms |
| `v0.2.6` | 2026-11-11 | `c471da7` | Update check with a version pill |
| `v0.2.7` | 2026-11-14 | `8c652e8` | Colored 3MF, Markdown cards, padlocks, Menu key |
| `v0.2.8` | 2026-11-14 | `5f2053f` | In-place updates for portable and NSIS installs |
| `v0.2.9` | 2026-11-14 | `a02fe6e` | ISO autorun icons and labels |
| `v0.2.10` | 2026-11-15 | `4f22f6d` | MIDI/SoundFont playback, RAR listings, date column |
| `v0.2.11` | 2026-11-15 | `3e0db38` | MIDI endianness fix |
| `v0.2.12` | 2026-11-16 | `a724325` | Extract To, treemap rewrite with streaming scans |
| `v0.2.13` | 2026-11-16 | `93a07fe` | Live treemap refresh and nested contents |
| `v0.2.14` | 2026-11-16 | `88cc527` | Non-destructive treemap refresh, always-on navigation |
| `v0.2.15` | 2026-11-16 | `47efd71` | Depth-threshold slider, treemap cache, menu toggle |
| `v0.2.16` | 2026-11-20 | `f603624` | Terminal, rebindable shortcuts, search modes |
| `v0.2.17` | 2026-11-20 | `215c22c` | Folder mosaics, treemap actions, adaptive filter pills |
| `v0.2.18` | 2026-11-20 | `6234ecf` | Folder cards as outline frames |
| `v0.2.19` | 2026-11-21 | `7d5109a` | Rubber-band selection |
| `v0.2.20` | 2026-11-21 | `db19640` | Gradient selection and cursor-based grid navigation |
| `v0.2.21` | 2026-11-22 | `1875d58` | Windows Cross Device section |
| `v0.2.22` | 2026-11-23 | `e643917` | Disconnected devices flagged and hideable |
| `v0.2.23` | 2026-11-24 | `82a9a0b` | Legacy formats, disc contents, tracker playback, operation queue |
| `v0.2.24` | 2026-11-25 | `0ae8d5a` | Ctrl+right-click parity, README audit, internals doc split |
| `v0.2.25` | 2026-11-30 | `bacc60d` | Source-code tiles, git awareness, VCS labels, paint-brush loader |
| `v0.2.26` | 2026-11-30 | `f2bbd47` | Extension-suffixed kind labels and VCS tab tags |
| `v0.2.27` | 2026-12-01 | `2650a70` | Native shell menu icons at every level and resolved lazy flyouts |
| `v0.2.28` | 2026-12-02 | `8fe5f42` | Arc opacity and Shift emphasis, plain include callouts, related-files pane, treemap presets |
| `v0.2.29` | 2026-12-02 | `fd8fdfc` | Syntax-highlighted source previews |
| `v0.2.30` | 2026-12-03 | `5208ca0` | Middle ellipsis and a preview Play/Stop toggle |
| `v0.2.31` | 2026-12-03 | `23d8e96` | Window restore, tab drag reordering, playlist browser |
| `v0.2.32` | 2026-12-03 | `f5c7dbb` | What's New release-history dialog in Settings |
| `v0.2.33` | 2026-12-07 | `bd9424c` | Settings search |
| `v0.2.34` | 2026-12-07 | `e6b9b54` | Tabbed Settings, scoped counts, fixed height |
| `v0.2.35` | 2026-12-07 | `669e203` | Media concatenation and the completed-operations list |
| `v0.2.36` | 2026-12-20 | `c7475fa` | Recycle Bin/Trash row, search history, recursive untracked markers |
| `v0.2.37` | 2026-12-20 | `fc78cb1` | Instant tab switching, three-band audio-reactive grid |
| `v0.2.38` | 2026-12-20 | `100195b` | Audiovisuals settings, live band spectrum, What's New daily digest |

## 1. Genesis: an empty folder to v0.1.0 (Nov 3–4)

The project opened with a single brief: a Rust + Tauri 2 alternative file explorer with smarter options, media
thumbnails, portable builds for Windows and Linux, a dark UI and a FolderExplorer-style visualization of the
current folder. The first architectural calls shaped everything after it:

- **Tauri 2 with a plain ES-module frontend.** No bundler, no Node runtime, no dev server — `ui/` is embedded
  into the executable, which keeps the portable story simple.
- **Rust owns the filesystem and decoding.** Thumbnails were planned around the `image` crate, Windows shell
  image factories for formats the decoder cannot read, `ffmpeg` on Linux, and later software rendering for 3D.
- **Portable-first state.** Settings, session and thumbnails live in a `data` folder next to the executable when
  `portable.txt` is present, later extended to the WebView2 profile.
- **A treemap as the third view**, computed in Rust from a size scan rather than read from an external index.

The first day then added the conveniences that defined the feel of the app: the focused path in the title bar
with **Copy to Clipboard**, command-palette-style navigation, folder icons and recursion inside the visualizer,
playlist queueing with waveform and video previews, a Linux target built through WSL, and the MIT license.
Font specimens, recursive folder sizes and counts, and the real Windows **System Menu** (shell
`IContextMenu` verbs, including submenus) followed. The first tagged build, `v0.1.0`, shipped two archive assets
and already included grid, list and treemap views, tabs, breadcrumbs, bookmarks, a details pane, fuzzy
gitignore-aware search, a command palette and keyboard navigation.

Note: the visualizer originally exposed a recursive depth setting (default 64, up to 255). That idea was
abandoned in `v0.2.12` when the treemap was rebuilt around one level per scan plus drill-down.

## 2. Media depth and document previews (v0.2.0–v0.2.2, Nov 4–5)

`v0.2.0` was the first large breadth pass: a smart Details column that shows per-kind metadata (duration, pixel
dimensions, child counts, model bounds), `File: EXT` labels in the Kind column, a global search-scope setting,
the Windows **Network** group, software-rendered STL/PLY/OBJ/3MF thumbnails with a rotating preview, archive
summaries and entry lists, named playlists, GIF hover playback, muted video hover, video playback with a
hover-scrubbed timeline, a slow 3D rotation, `.lnk` shortcut badges, and a beat-reactive pulse on the card of
the playing track.

`v0.2.1` was a pure patch: the rotating 3D model rendered upside down compared with its thumbnail. It was
committed and tagged but never published as a GitHub release — the only tag in that state.

`v0.2.2` pushed previews further: sandboxed `.html`/`.htm` cards with sibling assets, drag files out to other
applications, a **Rotate 3D models** toggle, the theme hue slider, a full ASCII font sweep, a spectrum analyzer
on the playing card, and denser double-sided model rendering after a user-supplied STL exposed winding and
facet-budget problems.

## 3. Platform integration and playlist workflow (v0.2.3–v0.2.6, Nov 11)

`v0.2.3` moved the app into the operating system: `.7z` summaries (including encoded headers and solid
archives), the optional **Explore in AltFile** Explorer verb, single-instance behavior with `--path <folder>`,
restored focus and navigation from a second launch, playlists in the sidebar with drag-and-drop targets, folder
cards badged with audio/video/3D hints, and a tab context menu. It also introduced the audio waveform on details
— in the wrong place, which the next release corrected.

The next three releases were deliberate corrections rather than new scope: `v0.2.4` moved the waveform behind
filenames in the list view (not the preview pane), `v0.2.5` brightened it, and `v0.2.6` added the update check:
ask the GitHub releases API at most every six hours and show a version pill on the Settings button. **Get
update** at this point only opened the release page, which directly motivated the next chapter.

## 4. Models, documents and discs (v0.2.7–v0.2.9, Nov 14)

`v0.2.7` made 3MF a first-class format: core-spec materials, color groups, composites, Bambu/Orca/PrusaSlicer
filaments and painted regions, with vertex-clustering simplification for very large plates. The same release
added Markdown cards, padlocks for encrypted archives and PDFs, playlist expansion in the sidebar, list
drift/autoscroll gestures, breadcrumb folder menus, and the full Menu-key matrix (context, palette, window menu,
browser menu suppressed).

`v0.2.8` delivered real in-place updates: NSIS installs download `-setup.exe` and run it silently, portable
copies download the bare executable, swap it once the old process exits and relaunch. This is the point where
each release grew from two archives to five assets (Windows zip, setup, bare exe; Linux tarball and bare
binary), because the updater depends on them.

`v0.2.9` taught the app to read disc metadata: autorun labels and icons, root ICO files, `.disk/info` and
volume-label fallbacks, ICO/PNG/BMP and PE resource extraction, and read-only ISO 9660/Joliet/UDF parsing.

## 5. Audio breadth and the treemap rewrite (v0.2.10–v0.2.15, Nov 15–17)

`v0.2.10` added MIDI playback through a generative General MIDI synth, SF2 SoundFont cards and activation,
RAR 4/5 listings, type-to-filter focus, and a single Date column (the latest of modified or created) replacing
the platform-specific column set. MIDI shipped silent; `v0.2.11` was a targeted parser fix: Standard MIDI File
headers and track chunks are big-endian and had been parsed little-endian.

`v0.2.12` began the treemap rework with a clear diagnosis: drive-level maps were wrong because folder sizes were
capped at 600,000 entries, and one level of depth is enough if every folder carries its full recursive size.
The release removed the cap, returned one level per scan, re-scanned on drill-down with breadcrumb history, and
streamed partial layouts during the scan with navigation locked; the old scan-depth setting disappeared. It also
added **Extract To…** for archives and fixed date sorting to use the same touched date shown in the list.

The next three releases refined that foundation:

- `v0.2.13` sized top-level tiles by full contents, watched the displayed subtree and re-scanned on change, and
  nested contents inside folders that exceed 20% of their section — 75% opacity, fading 5% per level to a 25%
  floor, with node/depth/entry budgets and cancellation.
- `v0.2.14` stopped discarding the map when a background scan finished: deltas merge into the displayed tree and
  preserve hover, selection and ordering, and navigation stays live during streaming or stale scans. The user
  had to ask twice, which is recorded here as a signal that "do not blank the canvas" was the real requirement.
- `v0.2.15` exposed the depth threshold as a 1–50% slider (default 1%), added a gzipped on-disk scan cache
  (roughly 256 MB / 48 entries) with instant redraws, and re-scanned cached maps older than 15 minutes in the
  background. It also fixed the Windows 11 Explorer integration (background registration; classic menu via
  **Show more options**) and made the Settings button toggle installation and removal.

## 6. Input, terminal and search (v0.2.16–v0.2.18, Nov 20)

`v0.2.16` was the interaction release: fully rebindable keyboard shortcuts with scopes, conflict rejection, reset
and unbind; a portable-pty terminal rendered by xterm.js; DOS wildcard and regex search modes that can be
combined; live drive/share refresh (prompted by a VHDX that never appeared); and arrow-key folder navigation.

`v0.2.17` added folder mosaics (when more than half the files are images/videos, packed with a configurable pick
order), treemap right-click actions (new tab, one tab per first-level folder, PNG export), adaptive filter pills
that shed labels and then non-pinned pills, Tab path completion, and the rule that any archive containing an
`.exe` is **Application**.

`v0.2.18` replaced the folder glyph in grid cards with a thin folder-with-tab outline framing the content. It
took three passes: widen the rim for subpixel rendering, tint the interior and invert the glow to fade inward,
then fix cropped right and bottom edges by stroking inside the paint box.

## 7. Selection and navigation model (v0.2.19–v0.2.20, Nov 21)

`v0.2.19` added rubber-band selection in grid and list view, including whole-row drags from the list margin and
Ctrl/Shift augmentation. One bug report in this batch was withdrawn by the user ("it was me playing with it"), a
reminder that not every observed anomaly is a defect.

`v0.2.20` separated "selected" from "focused": selection uses the teal-to-blue drive-meter gradient while the
cursor keeps the accent ring. It added `Ctrl+Space` toggling, `Ctrl+Arrow` add-and-move selection, `Ctrl+Shift+A`
invert, **Select all**/**Invert selection** in the context menu, row-wise Up/Down in the grid, and Left/Right as
cursor movement in the grid (list view keeps enter/leave semantics). The steering here was iterative: the user
refined list-only arrows and grid semantics over three consecutive prompts.

## 8. Devices, legacy formats and trackers (v0.2.21–v0.2.23, Nov 22–24)

`v0.2.21` listed Windows Cross Device gadgets in their own sidebar section, opening like folders. `v0.2.22`
sharpened the lifecycle: disconnected gadgets stay visible but dimmed, availability is re-checked once a minute
while visible (and on focus), and **Remove from view** hides one until it reconnects. The first request asked to
remove disconnected devices outright; the user changed the requirement to "indicate is disconnected" mid-batch.

`v0.2.23` was the largest single release and consolidated several long threads:

- **Tracker modules** (`.mod`, `.stm`, `.s3m`, `.s3i/.s3t`, `.xm`, `.it`, `.mptm` and compressed variants) with
  a built-in mixer, pattern-grid preview, click-to-seek rows, keyboard cursor movement, a sound bank with
  per-sample audition, and **Export as…** / **Quick Export** to OGG Vorbis, FLAC or WAV.
- **Legacy formats** behind **Support Legacy File Formats**: content-based tests for MS-DOS, Amiga, Commodore
  and Atari files so only files that pass the sniff join the Legacy group. The user corrected the semantics:
  Legacy is a group, not a label — cards show the real kind (ATR/XEX/CAS, DI/XFD/APE/ATX, CART, ARC/LZH/LZW,
  tokenized BASIC, MAC/65, fonts, GR8/GR9/G15 pictures, SAP/SID/NSF/RMT/CMC/ProTracker music, and more).
  Legacy ARC/LZH archives list their contents like ZIP/7Z.
- **Disc contents** for ISO and Atari disk images, with disc-style thumbnails, filesystem/volume metadata and
  counts; copy-protected DCM/ATX images report that contents cannot be listed.
- **A file-operation queue** in a dedicated tab for copies, moves, deletes and extractions, opened automatically
  when work is queued.
- **Ogg Vorbis** playback and export support.

A completeness audit against Jindroush's Atari format table was run twice: 77 of 97 extensions covered, 11
missing, 9 blocked by conflicts or missing samples. Work then continued on the remaining gaps, excluding the
blocked set.

## 9. Documentation (v0.2.24, Nov 24)

Ctrl+right-click was made equivalent to Ctrl+Menu. The README was then audited against the code and expanded
with a supported-file-types table: what is detected, how content sniffing works, what thumbnail and preview each
kind gets, and which actions apply. Finally the architecture description was moved out of the README into
[docs/Internals.md](Internals.md) and expanded (process model, command surface, protocols and events, thumbnail
pipeline, previews, archives, treemap, storage, platform differences), while portable-data details stayed in the
README under **Transparent Footprint**. That documentation work shipped in `v0.2.24`, whose release commit
carried only the version bump.

## 10. Source intelligence and the native right-click (v0.2.25–v0.2.27, Nov 30–Dec 1)

`v0.2.25` turned repo folders into a first-class view: source files render as tiles with symbol tiles, include
relationships drawn as faint arcs with hover labels, a branch chip, ahead/behind outlines and per-file churn;
repo folders carry `.git`/`.svn`/`.cvs` stamps in the grid and list; and the loading indicator became an
abstract paint-brush animation. `v0.2.26` appended the detected extension to kind labels (`Document MD`) and
moved the VCS tag onto the folder's tab icon, with the active branch on the second line of the tooltip.

`v0.2.27` closed the System Menu parity thread. `Alt+right-click` had already opened the shell menu directly;
then the app menu began mirroring the native menu item for item: item icons are captured from the menu's own
bitmaps (32-bit DIB sections read directly, handles masked from their sign-extended GDI form) or rendered
off-screen for owner-drawn entries, invented glyphs were removed, and popups are initialized with
`WM_INITMENUPOPUP` before reading. A final report — "Include in library says retrieving libraries but never
resolves" — exposed two bugs: the shell builds that flyout asynchronously and needs the menu host to pump
messages, and the reader captured the item count before initialization. The reader now pumps for up to a second
until the placeholder disappears and the item count settles, then counts.

## 11. Tuning the relationship layer (v0.2.28, Dec 2)

`v0.2.28` refined the include-relationship layer from v0.2.25 instead of adding formats. The arcs gained a
**Settings → Appearance → Include arc opacity** slider (placed under Thumbnail size, default 10%), and holding
`Shift` brightens every arc to 80% while held. The treemap depth threshold — a slider since v0.2.15 — became a
labeled preset combo box, from 1% **Deepest nesting** (the default) to 50% **Only the largest folders**. Arc
callouts stopped narrating ("includes folder …") in favor of the plain include path, `main.cpp → pgl/pglview.h`,
and `Alt`+click on an arc navigates to the target's folder and selects the file. The preview pane then grew a
**Related files** list at the bottom of source-file previews: what the file includes and which nearby files
include it, each row jumping to and selecting the target.

## 12. Syntax-aware text previews (v0.2.29, Dec 2)

`v0.2.29` gave the preview pane's text block syntax highlighting. A self-contained tokenizer
([highlight.js](../ui/js/highlight.js)) replaced the plain escaped `<pre>`: one pass marks comments, strings
(including triple-quoted and multiline forms), numbers, keywords, types, calls, `#` directives and CSS
properties, with a separate tag/attribute mode for markup. Configs cover the languages the module summaries
already recognize plus the common web and config formats, and every token is escaped before insertion. Preview
snippets stay plain for documentation and unknown text.

## 13. Middle ellipsis and the preview transport (v0.2.30, Dec 3)

`v0.2.30` changed how long names are cut. Every label that can overflow — grid card names, list rows, tabs,
breadcrumbs, sidebar entries, queue rows, preview lists and path subtitles — now truncates in the middle
(`an-extraordinar…nd-going.txt`) instead of at the end, keeping the start and, depending on the mode, the file
extension or the final path segment visible. A new [midtrunc.js](../ui/js/midtrunc.js) measures with a canvas
`measureText` in the element's computed font, binary-searches the longest head/tail split that fits, stores the
original markup (including `<mark>` search highlights) for restore, and mirrors the full text in a tooltip; a
pane-level `ResizeObserver` and a body `MutationObserver` coalesce re-fits into one animation frame, and a
`scrollWidth` gate leaves text that already fits untouched.

The preview pane's action row then gained a transport state: while the previewed file is playing, its **Play**
button turns into **Stop** (a filled square that clears the player and closes its bar, exactly like the bar's
close button); once the file is paused the button reads **Play** again and resumes from the same position. The
triangle was drawn a little larger than the square to read at the same optical size, and the button got a fixed
minimum width so the Loop button after it never shifts when the state flips.

## 14. Window continuity, movable tabs and the playlist browser (v0.2.31, Dec 3)

`v0.2.31` made restarts feel continuous. The window is now created hidden, and Rust applies the saved bounds from
`settings.json` before the first paint — size, then position only if it still overlaps a monitor, then maximize
— so the app never flashes at a default spot. A new **Settings → Reopen at last position and size** toggle (on by
default) keeps a debounced record of the window's physical position and inner size as it is moved and resized,
skipping maximized and minimized states; the session restore also brings back the previously active tab.

Tabs became movable: pressing a tab and dragging horizontally slides the other tabs aside with the same
throttled layout animation used elsewhere, and the resulting order persists with the session. Non-folder tabs
gained an explicit `kind` of `queue` or `playlists` so they restore as themselves, with an empty path and no
directory work behind them.

The new [Playlist browser](../ui/js/playlistbrowser.js) — **More actions → Playlist browser**, directly above
File operations — opens one tab that lists every saved playlist as an accordion. Expanding a row shows its
tracks with play and trim buttons; the name is renamed in place on click (Enter or blur commits, Escape
cancels, duplicates are refused); the six-dot handle reorders playlists vertically and saves the order; and the
download button exports a standard M3U through the native save dialog. **New playlist** creates one and starts
the inline rename immediately. The tab, its order and its names survive restarts, and on non-folder tabs the
More menu collapses to the pane-relevant entries with typing and folder shortcuts left inert.

## 15. What's New, back to the minor rollover (v0.2.32, Dec 3)

`v0.2.32` put the release history inside Settings. **Settings → About** gained a **What's New In This Version**
button directly below the version line; it opens a dialog whose footer walks the archive with **Newer** and
**Older** buttons, disabled and visibly dimmed at either end. The notes are ordered newest first and cover every
release since the last .1→.2 rollover — v0.2.31 back to v0.2.0, 32 entries — each condensed into a few themed
bullets drawn from the chapters above. Paging re-renders the title and body in place so the Settings modal stays
open behind it, and the whole archive is a hardcoded `RELEASE_NOTES` table in
[settings.js](../ui/js/settings.js), updated at cut time.

## 16. Scoped settings search (v0.2.33, Dec 7)

`v0.2.33` added a search box at the very top of the Settings modal. Typing filters the panels live: a query that
matches a group title keeps that whole group, while any other query narrows each group to the individual rows,
cache lines, shortcut rows and data-dir block whose text contains it, collapsing groups that end up empty. When
nothing matches, a centered message echoes the query. The filter is case-insensitive, runs on every keystroke,
and is reapplied whenever the shortcut list rebuilds itself, so a rebind never reveals rows the query had hidden.
The whole feature is a small `initSettingsSearch` helper in [settings.js](../ui/js/settings.js) plus a `.settings-search`
input and an empty-state line in [app.css](../ui/app.css).

## 17. A tabbed, counted Settings dialog (v0.2.34, Dec 7)

`v0.2.34` reshaped the modal the search had just landed in. The long **Keyboard shortcuts** group moved to its own
tab, leaving **General** (Appearance through About) as the default; a segmented `role=tablist` control switches by
click or Left/Right arrows. The search now spans both panels: matches are counted per tab and shown right-justified
in each tab label as `(x)` while a query is active, and a query that only matches shortcuts switches to that tab
automatically. Finally the dialog itself was pinned to a constant maximal height (`100vh − 70px`) with a flexed,
scrolling body, so paging and filtering never resize the window. Changes live in `settingsHtml`, `initSettingsTabs`
and `initSettingsSearch` in [settings.js](../ui/js/settings.js) and the `.settings-tabs` / `.settings-tab-count` /
`.settings-modal` rules in [app.css](../ui/app.css).

## 18. Media concatenation and the completed-operations list (v0.2.35, Dec 7)

`v0.2.35` turned the operation queue into a general job runner. Right-clicking a series of audio or video files —
or a single folder containing them — now offers **Concatenate**: a dialog lists the chosen files in natural order
with a drag handle per row, removes entries with an animated collapse, and decides by majority whether only audio
or only video targets are offered (the minority kind is noted and dropped). Format and quality pickers map to
codec presets in the new [concat.rs](../src-tauri/src/concat.rs), which probes inputs with `ffprobe`, normalizes
sample rates/layouts (or pads video with a silent audio track), runs ffmpeg's concat filter into a temp file, and
renames it over the target only on success; a name conflict is confirmed inline. The job is a normal queue entry
(`queueConcat` in [ops.js](../ui/js/ops.js)) that starts immediately when nothing else is running and reports
`out_time` progress as a percentage. The tab itself ([queue.js](../ui/js/queue.js)) gained a two-section layout:
the active queue above, finished entries in a **Completed** list below, separated by a draggable divider whose
fraction is persisted as `queueSplit` in the session, plus a **Clear List** button that empties the finished side
after an *Are you sure?* confirmation.

## 19. Recycle Bin, search history and recursive untracked markers (v0.2.36, Dec 20)

`v0.2.36` landed three feature batches that had accumulated uncommitted after `v0.2.35`. The first added a
**Recycle Bin** row at the bottom of *This PC* on Windows with its item count and size, refreshed at boot, on
focus, after in-app deletes and every 30 seconds while the window has focus; right-clicking offers **Open**
(Explorer's `shell:RecycleBinFolder`) and **Empty** (`SHEmptyRecycleBinW`, keeping the shell's own confirmation).
A follow-up mirrored it on Linux as the desktop's **Trash**: usage walks `$XDG_DATA_HOME/Trash/files`, the name is
polled through `gio info` with a locale fallback (*Rubbish Bin* on `en_GB`, otherwise *Trash*), Open uses
`xdg-open`/`gio open trash:///`, and Empty runs `gio trash --empty` with a local purge fallback after an app
confirmation. Both platforms gained a persisted **Hide** setting (`state.hideRecycleBin`) and the backend commands
in [fsops.rs](../src-tauri/src/fsops.rs) are `recycle_bin_info`, `recycle_bin_open` and `empty_recycle_bin`.

The second batch gave the toolbar search box a history: clicking or focusing `#search-input` opens
`#search-suggest` with up to eight recent queries from `state.searchHistory`, filtered as you type, applied by
click or `Enter`, stepped with wrapping `↑`/`↓`, and closed on the first `Escape` before a second clears the query.
Queries are recorded only when committed (`rememberSearch`), deduplicated case-insensitively and persisted in the
session.

The third batch extended git awareness to untracked files. Inside a repository, [gitinfo.rs](../src-tauri/src/gitinfo.rs)
now runs `git status --porcelain=v1 -z --untracked-files=all --ignored=no --no-renames` scoped to the listed
folder, so `.gitignore`, nested ignore files, `.git/info/exclude` and global excludes decide what is untracked.
The NUL-delimited parser collects untracked file paths plus every ancestor directory, cached with the folder's Git
metadata; `Entry.untracked` marks files in the first set and folders in the second. After the initial icon idea,
the user suggested a tiny orange `U`, which became the final rendering: a bare orange `U` on grid folder tiles,
card thumbnails and list rows, with distinct *Untracked* and *Contains untracked files* tooltips.

## 20. Instant tab switching and three-band audio reactions (v0.2.37, Dec 20)

`v0.2.37` landed two batches that had accumulated uncommitted after `v0.2.36`. The first answered a report that
switching tabs reopened folders and rebuilt their view. [main.js](../ui/js/main.js) now stashes a folder tab's
rendered DOM (`stashActiveView` in [files.js](../ui/js/files.js)) when leaving and restores it (`restoreView`)
without the paint-brush loader; navigating within a tab discards its stash. A 15-minute, 32-entry listing cache
lets the return refresh run silently: the fresh listing is diffed against the cached one with
`listingEntryDiff`/`listingChanged` in [util.js](../ui/js/util.js), and `patchFilesView` updates only added,
removed or changed entries. Lazy card jobs (details, fonts, pages and SoundFont previews) apply their results
even when the card node is detached, so stashed views finish enriching. Treemap tabs keep up to six canvas
snapshots (`captureSnapshot`/`applySnapshot` in [viz.js](../ui/js/viz.js)) and restore the drawn view without a
scan or repaint while refreshed scans still merge structurally in place. The diff helpers gained Node tests in
`scripts/test-listingdiff.mjs`. A question in the same batch pointed out that folder grid cards render the
recursive orange `U` twice; both were the folder's own recursive marker, and the duplicate rendering was noted
for a later pass.

The second batch made the grid audio reaction three-band. [player.js](../ui/js/player.js) routes the playing
engine through three filtered time-domain analysers sharing a zero-gain sink: a 170 Hz low-pass for bass,
cascaded 240–2200 Hz band passes for mids and a 3000 Hz high-pass for treble. Bass RMS is smoothed against an
adaptive baseline and requires a rising edge, so kicks pulse `--beat` once instead of retriggering on a slow
tail. Mid energy advances a continuous hue phase that feeds `--beat-rgb`, sliding the thumbnail pulse color
around the theme hue and easing back when mids stop. Treble transients set `--treble` and advance
`--spark-angle`, driving conic-gradient glints around grid card rims in [app.css](../ui/app.css). All audio
variables and derived state clear when playback stops, pauses or mutes, and reduced motion hides both effects.

## 21. Audiovisual settings, live band spectrum, and the What's New digest (v0.2.38, Dec 20)

`v0.2.38` gathered the refinements requested right after `v0.2.37`. **What's New** became a daily digest:
[settings.js](../ui/js/settings.js) groups `RELEASE_NOTES` by date into `RELEASE_DIGESTS`, so every version
shipped on the same day appears together in one page and **Newer**/**Older** step by day. The dialog adopted
the Settings modal's fixed maximal height (`calc(100vh - 70px)` with a flexed scrolling body in
[app.css](../ui/app.css)), keeping the footer buttons in one place on every page.

The player bar's playing filename became a button. `locatePlayingTrack` in
[player.js](../ui/js/player.js) opens the item's folder and selects it through `app.revealPath`, mirrored to
`files.revealPath` in [main.js](../ui/js/main.js). A new **Settings → Playback → Playing track opens in**
choice stores `state.trackLocationTab`, defaulting to a new tab and optionally reusing the active tab.

The **Sound Visuals** group was renamed **Audiovisuals** and expanded. Settings in
[state.js](../ui/js/state.js) and handlers in [settings.js](../ui/js/settings.js) now independently control the
playing card scope (on/off and opacity) and interface sound reactions (on/off and strength), add **Suppress
reactions during films** (keep the interface still while a video plays, without affecting audio files), and a
**Glint speed** slider (10–200%) that scales the treble sparkle travel rate in the player tick. The band
analysers in [player.js](../ui/js/player.js) became three configurable chains of two cascaded high-pass and
two cascaded low-pass biquads feeding their own time-domain analysers; **Frequency bands** in Settings draws
all three on a shared 20 Hz–20 kHz log axis. Edges resize a band, dragging the middle moves it while keeping
its width, keyboard controls edit either, and **Reset** restores default ranges (bass 20–170 Hz, mids
240–2200 Hz, treble 3000–20000 Hz). While audio plays, `readSoundSpectrum` feeds per-lane canvases behind the
sliders: the captured range is highlighted, its average/peak level drives a pulsing fill (`--band-level`), and
the animation stops when playback pauses, the dialog closes or reduced motion is preferred. All of these
preferences persist in the session.

A follow-up asked that files too large for an inline preview waveform show a spectrum analyzer there while
playing. `readSoundWaveform` joined `readSoundSpectrum` in [player.js](../ui/js/player.js); when
`loadWave` returns `note: 'large'`, [preview.js](../ui/js/preview.js) now hides the placeholder message during
playback and animates the inline `.audio-wave` canvas with log-spaced bars and an oscilloscope trace, restoring
the placeholder peaks and note when paused or stopped.

## Recurring patterns



**Thumbnails are the product.** Nearly every chapter adds a format: shell images and posters, 3D, archives,
fonts, HTML, PDF, Markdown, SoundFonts, ISO autorun art, tracker modules, legacy formats. Previews and Details
follow the same format coverage, so a new decoder usually lands in three places at once.

**Portability is maintained through updates.** Portable mode governs state, caches and WebView2 data; the
updater had to learn both NSIS and replace-in-place before it could be called complete.

**Budgets everywhere.** 13 KB legacy sniffs, 256 MB/200k-entry archive scans, 20,000 listing entries, 512 MB
thumbnail cache, 20,000-node treemap enrichment, 96 KB text previews, 2 MB regex limits. The treemap chapters
show the pattern clearly: remove an arbitrary cap, replace it with recursive accounting plus explicit budgets.

**Windows integration grows by request.** System Menu, Explorer verb, drives/network discovery, Cross Device,
classic-menu registration and the updater all came from concrete user scenarios (a VHDX mount, a Windows 11
right-click, an offline NAS).

**Verification and release discipline.** Batches are verified in the running UI (source build and packaged
build via CDP), both platform packages are rebuilt, the version is bumped in the three version files, one broad
commit is made, and the five release assets are published. Two packaging pitfalls recur in the log: bundling
fails with `os error 32` if any app or test instance is still running, and Linux packages built with
`-SkipBuild` silently embed a stale UI because the frontend is compiled into the binary.

**The user drives precision.** Many releases are single-purpose corrections (waveform placement, 3% of a glow,
one edge line, a label rename, a key binding). Two requirements changed after being stated: disconnected
devices stay visible, and Legacy is a group rather than a label.

## Appendix: request index

Each row is one user request in the session export; `#` is its position.

| # | Shipped | Request |
| --- | --- | --- |
| 1 | preview | Init repo; Rust/Tauri 2 explorer with thumbnails, portable builds, dark mode, treemap |
| 2 | v0.1.0 | Show focused path in the title bar; add Copy to Clipboard |
| 3 | v0.1.0 | Folder icons in the visualizer; recursive depth setting (default 64) |
| 4 | v0.1.0 | Remove the background from the Windows app icon |
| 5 | v0.1.0 | Playlists; audio waveform/metadata; video preview and hover timeline |
| 6 | v0.1.0 | Add a Linux target |
| 7 | v0.1.0 | Commit all changes |
| 8 | v0.1.0 | Click a waveform to start playback at that position |
| 9 | v0.1.0 | Show first-level contents inside visualizer folders |
| 10 | v0.1.0 | Full-size folder icon with folder/file counts in grid |
| 11 | v0.1.0 | Enlarge folder icon and count text by 25% |
| 12 | v0.1.0 | Hover text: "of &lt;total&gt;" instead of "of view" |
| 13 | v0.1.0 | Move app identity and Portable pill into the Settings header |
| 14 | v0.1.0 | System Menu submenu with real shell verbs for drives/files/folders |
| 15 | v0.1.0 | Font thumbnails render AaBbCc…Zz0123 |
| 16 | v0.1.0 | Folder content size in grid and list |
| 17 | v0.1.0 | Add MIT license |
| 18 | v0.1.0 | Resume interrupted work |
| 19 | v0.1.0 | Do font thumbnails first |
| 20 | v0.1.0 | Add MIT LICENSE at repo root |
| 21 | v0.1.0 | Rebuild, commit, tag, push, attach dist to a release |
| 22 | v0.2.0 | Per-kind details column (duration, W×H, counts, bounds) |
| 23 | v0.2.0 | Kind column shows "File: EXT" |
| 24 | v0.2.0 | Folder-vs-subfolder search scope becomes a setting |
| 25 | v0.2.0 | Network section under This PC with shared folders |
| 26 | v0.2.0 | 3D thumbnails for STL/PLY/OBJ/3MF |
| 27 | v0.2.0 | Archive thumbnails with counts and content guess |
| 28 | v0.2.0 | Animate GIFs on hover in grid and preview |
| 29 | v0.2.0 | Advance video in the preview when Play is pressed |
| 30 | v0.2.0 | Muted video playback on grid hover |
| 31 | v0.2.0 | Slowly rotate 3D models in the preview |
| 32 | v0.2.0 | Play icon only for audio/video; open icon otherwise |
| 33 | v0.2.0 | Label `.lnk` as Shortcut and overlay a link icon |
| 34 | v0.2.0 | Widen Clear filters so it does not wrap |
| 35 | v0.2.0 | Save queue to an existing or newly named playlist |
| 36 | v0.2.0 | Pulse grid thumbnail shading to the beat |
| 37 | v0.2.0 | Commit everything and push |
| 38 | v0.2.0 | Build and publish a release |
| 39 | v0.2.1 | Fix upside-down rotating model |
| 40 | v0.2.1 | Patch, rebuild, tag, push |
| 41 | v0.2.2 | Spectrum/oscilloscope overlay on the playing audio card |
| 42 | v0.2.2 | Display model polygons double-sided |
| 43 | v0.2.2 | Repro STL: BT Assembled Space Base |
| 44 | v0.2.2 | Render HTML/HTM in grid thumbnails |
| 45 | v0.2.2 | Full letter/number/punctuation font sweep |
| 46 | v0.2.2 | Drag files out to other applications |
| 47 | v0.2.2 | Setting to disable 3D auto-rotation |
| 48 | v0.2.2 | Theme hue slider under Settings → Appearance |
| 49 | v0.2.2 | Commit, tag, push, release |
| 50 | v0.2.3 | Rename tab copy action to Copy path to clipboard |
| 51 | v0.2.3 | Bookmark command in the tab menu |
| 52 | v0.2.3 | Playlist picker; sidebar playlists setting |
| 53 | v0.2.3 | Waveform behind the audio filename in Details |
| 54 | v0.2.3 | Folder cards hint at contained audio/video/3D |
| 55 | v0.2.3 | Loop toggle next to Play; loop on by default |
| 56 | v0.2.3 | Loop toggle on the bottom player |
| 57 | v0.2.3 | Settings button adds Explore in AltFile to Explorer |
| 58 | v0.2.3 | 7z support |
| 59 | v0.2.3 | Rebuild, commit, tag, push, release |
| 60 | v0.2.4 | Waveform belongs behind filenames in list view, not preview |
| 61 | v0.2.4 | Commit, push, release |
| 62 | v0.2.5 | Brighten list-view waveforms |
| 63 | v0.2.5 | Commit, push, release |
| 64 | v0.2.6 | Update check with a version pill on Settings |
| 65 | v0.2.6 | Commit, push, release |
| 66 | v0.2.7 | Drag files onto sidebar playlists |
| 67 | v0.2.7 | "+" button next to Playlists |
| 68 | v0.2.7 | PDF page thumbnails; padlock when encrypted |
| 69 | v0.2.7 | Markdown thumbnails |
| 70 | v0.2.7 | Padlock for encrypted archives |
| 71 | v0.2.7 | Ctrl+wheel zooms grid cards |
| 72 | v0.2.7 | List Ctrl+wheel drift and Ctrl+middle autoscroll |
| 73 | v0.2.7 | Playlist right-click lists tracks; click to play |
| 74 | v0.2.7 | Breadcrumb right-click equals folder right-click |
| 75 | v0.2.7 | Remove "Quick Access" heading |
| 76 | v0.2.7 | Menu key opens context, defaults to palette |
| 77 | v0.2.7 | Ctrl+Menu always opens the palette |
| 78 | v0.2.7 | Alt+Menu opens the window menu |
| 79 | v0.2.7 | Menu key: suppress the browser context menu |
| 80 | v0.2.7 | 3MF previews with materials and colors |
| 81 | v0.2.7 | Document, commit, push, release |
| 82 | v0.2.7 | Resume |
| 83 | v0.2.8 | Get update downloads and installs in place (NSIS or portable) |
| 84 | v0.2.8 | Document, commit, push, release |
| 85 | v0.2.9 | ISO thumbnails use autorun icon and label |
| 86 | v0.2.9 | Resume |
| 87 | v0.2.9 | Commit, push, release |
| 88 | v0.2.10 | Remove the Modified column on Windows |
| 89 | v0.2.10 | RAR content listings |
| 90 | v0.2.10 | Sort labels include extensions ("Archive ZIP") |
| 91 | v0.2.10 | Typing with no text box focuses the filter |
| 92 | v0.2.10 | One date column with the latest touched date |
| 93 | v0.2.10 | Clarification: in list view |
| 94 | v0.2.10 | Resume interrupted work |
| 95 | v0.2.10 | SF2 sound fonts; default generative synth for MIDI |
| 96 | v0.2.10 | Tag, commit, push, release |
| 97 | v0.2.11 | MIDI files still not playing |
| 98 | v0.2.11 | Commit, push, tag, release |
| 99 | v0.2.12 | Extract To… for archives |
| 100 | v0.2.12 | Fix date sort; show date and time |
| 101 | v0.2.12 | Remove treemap entry cap; recursive sizes, one level |
| 102 | v0.2.12 | Populate treemap while scanning; lock navigation |
| 103 | v0.2.12 | Keep one-level content hints |
| 104 | v0.2.12 | Commit, push, tag, release |
| 105 | v0.2.13 | Size level-1 treemap folders by contents |
| 106 | v0.2.13 | Update the treemap when subfolders change |
| 107 | v0.2.13 | Nest >20% folders at 75% opacity, fading to 25% |
| 108 | v0.2.13 | Commit, push, tag, release |
| 109 | v0.2.14 | Merge scan deltas instead of discarding the map |
| 110 | v0.2.14 | Allow navigation on a stale map |
| 111 | v0.2.14 | Repeat: incomplete or stale maps must stay navigable |
| 112 | v0.2.15 | Change the nesting threshold from 20% to 1% |
| 113 | v0.2.15 | Slider for the threshold (1–50%) |
| 114 | v0.2.15 | Cache visualizations; refresh stale entries on access |
| 115 | v0.2.15 | Explorer verb not visible on Windows 11 |
| 116 | v0.2.15 | Toggle button to remove the Explorer verbs |
| 117 | v0.2.15 | Commit, push, tag, release |
| 118 | v0.2.16 | Detect newly mounted drives (VHDX) |
| 119 | v0.2.16 | "." or ":" opens a terminal; backslash cycles shells |
| 120 | v0.2.16 | Right enters, Left goes up, Right on file opens preview/menu |
| 121 | v0.2.16 | DOS wildcards and regex, each toggleable, combinable |
| 122 | v0.2.16 | Rebind keyboard commands in Settings |
| 123 | v0.2.16 | Resume, commit, push, tag, release |
| 124 | v0.2.17 | Default shell setting |
| 125 | v0.2.17 | Tab completion in search and path editing |
| 126 | v0.2.17 | Pipe/backtick/F4 opens the terminal (not tilde) |
| 127 | v0.2.17 | "Pipe" means Shift+Backslash on US keyboards |
| 128 | v0.2.17 | Archive with any EXE is Application |
| 129 | v0.2.17 | Unbind "/" from terminal hotkeys |
| 130 | v0.2.17 | Folder mosaics over 50% media with bin packing |
| 131 | v0.2.17 | Visualize in new tab; one tab per first-level folder |
| 132 | v0.2.17 | Also export the visualization as PNG |
| 133 | v0.2.17 | Filter pills only for present kinds; adapt to width |
| 134 | v0.2.17 | Commit, push, tag, release |
| 135 | v0.2.18 | Folder outline frames instead of the folder glyph |
| 136 | v0.2.18 | Slightly wider rim; subtle interior tint |
| 137 | v0.2.18 | Invert the folder glow to fade inward |
| 138 | v0.2.18 | Right edge line is cropped (screenshot) |
| 139 | v0.2.18 | Bottom edge line is also cropped |
| 140 | v0.2.18 | Commit, push, tag, release |
| 141 | v0.2.19 | Rubber-band selection in grid and list margin |
| 142 | v0.2.19 | Withdrawn report: "it was me playing with it" |
| 143 | v0.2.19 | Shift augment for rubber band; update docs |
| 144 | v0.2.20 | Distinct selection gradient; Ctrl+Arrow/Space; invert/select all |
| 145 | v0.2.20 | List view: only Ctrl+Up/Down move selection |
| 146 | v0.2.20 | Grid Up/Down move one full row |
| 147 | v0.2.20 | Grid Left/Right only move the cursor |
| 148 | v0.2.20 | Commit, push, tag, release |
| 149 | v0.2.21 | Windows Cross Device section under Network |
| 150 | v0.2.21 | Commit, push, tag, release |
| 151 | v0.2.22 | Remove Cross Device entries when disconnected |
| 152 | v0.2.22 | Change of mind: indicate disconnected instead |
| 153 | v0.2.22 | Remove from view for disconnected devices |
| 154 | v0.2.22 | Commit, push, tag, release |
| 155 | v0.2.23 | Tracker formats, preview tracker, WAV/MIDI conventions |
| 156 | v0.2.23 | Preview action buttons right after the path |
| 157 | v0.2.23 | Sound bank audition; samples in tracker previews |
| 158 | v0.2.23 | Queue tab, sample export, tracker cursor, legacy setting, Atari formats |
| 159 | v0.2.23 | Legacy is a group, not a label |
| 160 | v0.2.23 | Ogg Vorbis support |
| 161 | v0.2.23 | Completeness report vs Jindroush's Atari table |
| 162 | v0.2.23 | Continue implementing legacy extensions |
| 163 | v0.2.23 | Legacy archives show internal files |
| 164 | v0.2.23 | Revise the legacy coverage report |
| 165 | v0.2.23 | Disc thumbnails and contents for all disc images |
| 166 | v0.2.23 | Finish remaining gaps except the 9 blocked |
| 167 | v0.2.23 | Commit, push, tag, release |
| 168 | v0.2.24 | Ctrl+right-click equals Ctrl+Menu |
| 169 | v0.2.24 | Audit README; add supported-file-types table |
| 170 | v0.2.25 | Source-code tiles with symbols, includes and line counts |
| 171 | v0.2.25 | Git branch chip, sync outlines and recent addition/removal counts |
| 172 | v0.2.25 | Include relationship arcs with hover labels |
| 173 | v0.2.25 | VCS folder labels (`.git`, `.svn`, `.cvs`) in grid and list |
| 174 | v0.2.25 | Abstract paint-brush loading animation with accumulating strokes |
| 175 | v0.2.26 | Kind labels show the detected extension (Document MD, Image PNG) |
| 176 | v0.2.26 | Repo folders carry a VCS tag on their tab icon; the tab tooltip names the active branch |
| 177 | v0.2.27 | Alt+right-click on a file or folder opens the Windows shell menu directly |
| 178 | v0.2.27 | System Menu mirrors the native shell menu: its own item icons at every level and lazily built submenus (Open with, Send to) |
| 179 | v0.2.27 | Include in library says "Retrieving libraries" and never resolves |
| 180 | v0.2.27 | Audit the documentation; commit, tag, push and release |
| 181 | v0.2.28 | Include-relationship arc opacity slider, default 10% |
| 182 | v0.2.28 | Move Include arc opacity under Thumbnail size |
| 183 | v0.2.28 | Treemap depth threshold becomes a labeled preset combo box |
| 184 | v0.2.28 | Hold Shift to brighten include arcs to 80% |
| 185 | v0.2.28 | Arc callouts show `source → include path`; Alt+click reveals the target |
| 186 | v0.2.28 | Related files list at the bottom of source-file previews |
| 187 | v0.2.28 | Commit, push, tag, release |
| 188 | v0.2.29 | Syntax highlighting for source code in the preview pane |
| 189 | v0.2.29 | Commit, push, tag, release |
| 190 | v0.2.30 | Long filenames and paths truncate in the middle |
| 191 | v0.2.30 | Preview Play button switches to Pause while playing |
| 192 | v0.2.30 | The transport button says Stop instead of Pause |
| 193 | v0.2.30 | Play glyph sized to match the Stop square |
| 194 | v0.2.30 | Stop/Play flip must not shift the Loop button |
| 195 | v0.2.30 | Commit, push, tag, release |
| 196 | v0.2.31 | Reopen at last position and size, on by default |
| 197 | v0.2.31 | Load the last loaded tabs |
| 198 | v0.2.31 | Allow tab reordering by dragging |
| 199 | v0.2.31 | Animate the dragging tabs |
| 200 | v0.2.31 | Playlist browser tab above File operations: accordion, add, trim, rename, reorder, export |
| 201 | v0.2.31 | Commit, push, tag, release |
| 202 | v0.2.32 | “What's New In This Version” button under About opens the latest release notes |
| 203 | v0.2.32 | Add previous/next buttons to browse older releases |
| 204 | v0.2.32 | Relabel as Newer/Older and cover every release since the .1→.2 rollover |
| 205 | v0.2.32 | Commit, push, tag, release |
| 206 | v0.2.33 | Textbox in Settings that scopes the visible settings |
| 207 | v0.2.33 | Commit, push, tag, release |
| 208 | v0.2.34 | Move Keyboard shortcuts to its own tab in the Settings dialog |
| 209 | v0.2.34 | Right-justified (x) result counts per tab while scoped |
| 210 | v0.2.34 | Keep the Settings dialog a constant maximal height |
| 211 | v0.2.34 | Commit, push, tag, release |
| 212 | v0.2.35 | Right-click a series of audio or video files (or a folder of them) and concatenate them in a drag-ordered dialog with format and quality options |
| 213 | v0.2.35 | Show completed operations in a bottom list with a remembered draggable divider and a confirmed Clear List button |
| 214 | v0.2.35 | Commit, push, tag, release |
| 215 | v0.2.36 | Show the Recycle Bin under This PC with its contents size and Open/Empty context menu |
| 216 | v0.2.36 | Poll the Recycle Bin size every 30 seconds while the window is focused |
| 217 | v0.2.36 | Add a Hide Recycling Bin setting on Windows |
| 218 | v0.2.36 | Poll the Linux Trash name (Trash/Rubbish Bin/Wastebasket) and mirror the Recycle Bin features |
| 219 | v0.2.36 | Search box shows an autocomplete of recent searches on click, or lets you type a new query |
| 220 | v0.2.36 | Mark folders containing untracked files and untracked files themselves recursively using Git ignore rules |
| 221 | v0.2.36 | Use a tiny orange U for untracked markers |
| 222 | v0.2.36 | Commit, push, tag, release |
| 223 | v0.2.37 | Explain why a folder card shows two orange U markers |
| 224 | v0.2.37 | Switching back to a tab should not show "Opening folder" or rebuild unchanged folders; patch only differences and reuse recent folder/treemap views |
| 225 | v0.2.37 | Make the audio pulse respond more strongly to bass drums |
| 226 | v0.2.37 | Slide the pulse color with mid tones and sparkle grid icon rims on treble |
| 227 | v0.2.37 | Commit, push, tag, release |
| 228 | v0.2.38 | Clicking the playing track's filename should navigate to its folder; choose active tab or new tab (default) |
| 229 | v0.2.38 | What's New should be a daily digest showing every version from the same day |
| 230 | v0.2.38 | Add settings to adjust and disable sound playing visuals on the played item and the general UI |
| 231 | v0.2.38 | Select and change the range of the frequency bands the sound visuals react to in one Settings widget |
| 232 | v0.2.38 | Drag a band's center to move it; show a live waveform behind the slider while music plays |
| 233 | v0.2.38 | Pulse the fill of the frequency bands in tune to the waveform |
| 234 | v0.2.38 | Rename "Sound Visuals" to "Audiovisuals" |
| 235 | v0.2.38 | Add an option to Settings > Audiovisuals that suppresses UI reactivity during films |
| 236 | v0.2.38 | Keep What's New the same vertical size so the Newer/Older buttons stay in one spot |
| 237 | v0.2.38 | Add a "Glint speed" setting to the audiovisual settings |
| 238 | v0.2.38 | Commit, push, tag, release |
| 239 | v0.2.38 | When a file is too large for the inline waveform, show the spectrum analyzer there while it is playing |

## See also

- [README.md](../README.md) — user-facing features, formats and footprint.
- [docs/Internals.md](Internals.md) — how the code works today.
