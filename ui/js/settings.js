import { api } from './api.js';
import { state, activeTab, app, scheduleSave, snapNestedShare, NESTED_SHARE_OPTIONS, SOUND_BAND_MIN, SOUND_BAND_MAX, SOUND_BAND_KEYS, SOUND_BAND_MIN_RATIO, DEFAULT_SOUND_BANDS, snapSoundFrequency, normalizeSoundBands } from './state.js';
import { openModal, confirmDialog, toast } from './dialogs.js';
import { icon } from './icons.js';
import { applyThemeHue, esc, humanSize, humanCount, clamp, debounce } from './util.js';
import { refreshFiles, renderFiles, setFilter } from './files.js';
import { setModelSpin } from './model.js';
import { setLoop, setActiveSoundFont, soundfontLabel, applySoundVisualSettings, applySoundBandSettings, readSoundSpectrum, onPlayback } from './player.js';
import { renderViz, refreshViz } from './viz.js';
import { checkForUpdates, installUpdate, onUpdate, updateInfo } from './updates.js';
import { captureWindowBounds } from './winbounds.js';

import { COMMANDS, eventBinding, getBindings, bindingLabel, isCustomized, setBinding, resetBinding, resetBindings } from './keyboard.js';

const NESTED_SHARE_LABELS = {
  1: 'Deepest nesting (default)',
  2: 'Very deep',
  5: 'Detailed',
  10: 'Balanced',
  20: 'Calm',
  35: 'Sparse',
  50: 'Only the largest folders',
};

const SOUND_BAND_META = {
  bass: { label: 'Bass' },
  mid: { label: 'Mids' },
  treble: { label: 'Treble' },
};
const SOUND_BAND_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];

function bandPercent(freq) {
  return (Math.log(freq / SOUND_BAND_MIN) / Math.log(SOUND_BAND_MAX / SOUND_BAND_MIN)) * 100;
}

function trimBandNumber(value) {
  return value.toFixed(2).replace(/\.?0+$/, '');
}

function formatBandFreq(freq) {
  if (freq >= 1000) return `${trimBandNumber(freq / 1000)} kHz`;
  return `${Math.round(freq)} Hz`;
}

function formatBandRange(range) {
  if (range.high < 1000) return `${range.low}–${range.high} Hz`;
  if (range.low >= 1000) return `${trimBandNumber(range.low / 1000)}–${trimBandNumber(range.high / 1000)} kHz`;
  return `${range.low} Hz – ${trimBandNumber(range.high / 1000)} kHz`;
}

function soundBandsAreDefault() {
  return SOUND_BAND_KEYS.every((key) => {
    const range = state.soundBands[key];
    const fallback = DEFAULT_SOUND_BANDS[key];
    return range.low === fallback.low && range.high === fallback.high;
  });
}

const SOUND_BAND_COLORS = {
  mid: '124, 156, 255',
  treble: '251, 191, 36',
};
const SOUND_BAND_SPECTRUM_BARS = 96;

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function bandEditorHtml() {
  const disabled = state.uiSoundReactions ? '' : ' disabled';
  const lanes = SOUND_BAND_KEYS.map((key) => {
    const range = state.soundBands[key];
    const meta = SOUND_BAND_META[key];
    const lowPct = bandPercent(range.low);
    const highPct = bandPercent(range.high);
    const handle = (edge, freq, pct) => `<button type="button" class="band-handle ${edge}" data-band="${key}" data-edge="${edge}" role="slider" aria-orientation="horizontal" aria-label="${meta.label} ${edge} frequency" aria-valuemin="${SOUND_BAND_MIN}" aria-valuemax="${SOUND_BAND_MAX}" aria-valuenow="${freq}" aria-valuetext="${formatBandFreq(freq)}" style="left:${pct.toFixed(2)}%"${disabled}></button>`;
    return `
      <div class="band-lane" data-band="${key}">
        <span class="band-name">${meta.label}</span>
        <div class="band-track">
          <canvas class="band-spectrum" aria-hidden="true"></canvas>
          <button type="button" class="band-range" data-band="${key}" aria-label="Move ${meta.label} band" title="Drag to move the band" style="left:${lowPct.toFixed(2)}%;width:${(highPct - lowPct).toFixed(2)}%"${disabled}></button>
          ${handle('low', range.low, lowPct)}
          ${handle('high', range.high, highPct)}
        </div>
        <span class="band-readout">${formatBandRange(range)}</span>
      </div>`;
  }).join('');
  const ticks = SOUND_BAND_TICKS.map((freq) => {
    const label = freq >= 1000 ? `${freq / 1000}k` : String(freq);
    return `<span class="band-tick" style="left:${bandPercent(freq).toFixed(2)}%">${label}</span>`;
  }).join('');
  return `<div class="band-editor${state.uiSoundReactions ? '' : ' disabled'}" id="settings-band-editor" aria-label="Reaction frequency bands">
      <div class="band-lanes">${lanes}</div>
      <div class="band-axis" aria-hidden="true"><span class="band-axis-line"></span>${ticks}</div>
    </div>`;
}

function initBandEditor(body) {
  const editor = body.querySelector('#settings-band-editor');
  if (!editor) return null;
  const reset = body.querySelector('#settings-band-reset');
  const lanes = new Map([...editor.querySelectorAll('.band-lane')].map((lane) => [lane.dataset.band, lane]));

  const paint = () => {
    for (const [band, lane] of lanes) {
      const range = state.soundBands[band];
      const lowPct = bandPercent(range.low);
      const highPct = bandPercent(range.high);
      const rangeEl = lane.querySelector('.band-range');
      if (rangeEl) {
        rangeEl.style.left = `${lowPct.toFixed(2)}%`;
        rangeEl.style.width = `${(highPct - lowPct).toFixed(2)}%`;
      }
      const lowHandle = lane.querySelector('.band-handle.low');
      const highHandle = lane.querySelector('.band-handle.high');
      if (lowHandle) {
        lowHandle.style.left = `${lowPct.toFixed(2)}%`;
        lowHandle.setAttribute('aria-valuenow', String(range.low));
        lowHandle.setAttribute('aria-valuetext', formatBandFreq(range.low));
      }
      if (highHandle) {
        highHandle.style.left = `${highPct.toFixed(2)}%`;
        highHandle.setAttribute('aria-valuenow', String(range.high));
        highHandle.setAttribute('aria-valuetext', formatBandFreq(range.high));
      }
      const readout = lane.querySelector('.band-readout');
      if (readout) readout.textContent = formatBandRange(range);
    }
    if (reset) reset.hidden = soundBandsAreDefault();
  };

  const applyRange = (band, low, high) => {
    const range = state.soundBands[band];
    let nextLow = clamp(snapSoundFrequency(low), SOUND_BAND_MIN, SOUND_BAND_MAX);
    let nextHigh = clamp(snapSoundFrequency(high), SOUND_BAND_MIN, SOUND_BAND_MAX);
    if (nextHigh < nextLow * SOUND_BAND_MIN_RATIO) {
      nextHigh = Math.min(SOUND_BAND_MAX, Math.ceil(nextLow * SOUND_BAND_MIN_RATIO));
      if (nextHigh < nextLow * SOUND_BAND_MIN_RATIO) {
        nextLow = Math.max(SOUND_BAND_MIN, Math.floor(nextHigh / SOUND_BAND_MIN_RATIO));
      }
    }
    if (nextLow === range.low && nextHigh === range.high) return false;
    range.low = nextLow;
    range.high = nextHigh;
    return true;
  };

  const setEdge = (band, edge, freq) => {
    const range = state.soundBands[band];
    let next = snapSoundFrequency(freq);
    if (edge === 'low') {
      next = Math.min(next, Math.floor(range.high / SOUND_BAND_MIN_RATIO));
    } else {
      next = Math.max(next, Math.ceil(range.low * SOUND_BAND_MIN_RATIO));
    }
    next = clamp(next, SOUND_BAND_MIN, SOUND_BAND_MAX);
    if (next === range[edge]) return false;
    range[edge] = next;
    return true;
  };

  const shiftBand = (band, low, ratio) => {
    let nextLow = low;
    if (nextLow < SOUND_BAND_MIN) nextLow = SOUND_BAND_MIN;
    if (nextLow * ratio > SOUND_BAND_MAX) nextLow = SOUND_BAND_MAX / ratio;
    return applyRange(band, nextLow, nextLow * ratio);
  };

  const commit = () => {
    paint();
    applySoundBandSettings();
    scheduleSave();
  };

  let drag = null;
  const freqFromX = (track, clientX) => {
    const rect = track.getBoundingClientRect();
    const t = clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1);
    return SOUND_BAND_MIN * Math.pow(SOUND_BAND_MAX / SOUND_BAND_MIN, t);
  };
  const onMove = (event) => {
    if (!drag) return;
    const track = lanes.get(drag.band)?.querySelector('.band-track');
    if (!track) return;
    let changed = false;
    if (drag.kind === 'move') {
      const rect = track.getBoundingClientRect();
      const t = (event.clientX - drag.startX) / Math.max(1, rect.width);
      const factor = Math.pow(SOUND_BAND_MAX / SOUND_BAND_MIN, t);
      changed = shiftBand(drag.band, drag.startLow * factor, drag.ratio);
    } else {
      changed = setEdge(drag.band, drag.edge, freqFromX(track, event.clientX - drag.offset));
    }
    if (changed) commit();
  };
  const onUp = () => {
    if (!drag) return;
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    lanes.get(drag.band)?.classList.remove('active');
    drag.control.classList.remove('dragging');
    drag = null;
    editor.classList.remove('dragging');
  };

  editor.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.band-handle');
    const rangeEl = handle ? null : event.target.closest('.band-range');
    const control = handle || rangeEl;
    if (!control || control.disabled) return;
    event.preventDefault();
    const band = control.dataset.band;
    const lane = lanes.get(band);
    const track = lane?.querySelector('.band-track');
    if (!lane || !track) return;
    const rect = track.getBoundingClientRect();
    if (handle) {
      const edge = handle.dataset.edge;
      const handleX = rect.left + (bandPercent(state.soundBands[band][edge]) / 100) * rect.width;
      drag = { kind: 'edge', band, edge, control, offset: event.clientX - handleX };
    } else {
      const range = state.soundBands[band];
      drag = {
        kind: 'move',
        band,
        control,
        startX: event.clientX,
        startLow: range.low,
        ratio: range.high / range.low,
      };
    }
    lane.classList.add('active');
    control.classList.add('dragging');
    editor.classList.add('dragging');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  });

  editor.addEventListener('keydown', (event) => {
    const handle = event.target.closest('.band-handle');
    const rangeEl = handle ? null : event.target.closest('.band-range');
    const control = handle || rangeEl;
    if (!control || control.disabled) return;
    const band = control.dataset.band;
    const step = event.shiftKey ? 1.3 : 1.1;
    let changed = false;
    if (handle) {
      const edge = handle.dataset.edge;
      const current = state.soundBands[band][edge];
      let next = null;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = current / step;
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = current * step;
      else if (event.key === 'PageDown') next = current / 1.5;
      else if (event.key === 'PageUp') next = current * 1.5;
      else if (event.key === 'Home') next = SOUND_BAND_MIN;
      else if (event.key === 'End') next = SOUND_BAND_MAX;
      if (next === null) return;
      event.preventDefault();
      changed = setEdge(band, edge, next);
    } else {
      let factor = null;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') factor = 1 / step;
      else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') factor = step;
      else if (event.key === 'PageDown') factor = 1 / 1.5;
      else if (event.key === 'PageUp') factor = 1.5;
      if (factor === null) return;
      event.preventDefault();
      const range = state.soundBands[band];
      changed = shiftBand(band, range.low * factor, range.high / range.low);
    }
    if (changed) commit();
  });

  reset?.addEventListener('click', () => {
    state.soundBands = normalizeSoundBands(DEFAULT_SOUND_BANDS);
    commit();
  });

  const clearSpectra = () => {
    for (const [, lane] of lanes) {
      lane.dataset.level = '0';
      lane.style.setProperty('--band-level', '0');
      const canvas = lane.querySelector('.band-spectrum');
      if (!canvas) continue;
      canvas.classList.remove('live');
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  };

  let vizFrame = 0;
  let lastDrawAt = 0;
  let playing = false;

  const drawSpectra = (now) => {
    vizFrame = 0;
    if (!playing || !editor.isConnected) return;
    vizFrame = requestAnimationFrame(drawSpectra);
    if (!editor.offsetParent) return;
    if (now - lastDrawAt < 33) return;
    lastDrawAt = now;
    const data = readSoundSpectrum(SOUND_BAND_SPECTRUM_BARS);
    if (!data) {
      clearSpectra();
      return;
    }
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent-rgb').trim() || '94, 234, 212';
    for (const [band, lane] of lanes) {
      const range = state.soundBands[band];
      const lowPct = bandPercent(range.low) / 100;
      const highPct = bandPercent(range.high) / 100;
      const canvas = lane.querySelector('.band-spectrum');
      let peak = 0;
      let sum = 0;
      let count = 0;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
        const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        ctx.clearRect(0, 0, width, height);
        const rgb = band === 'bass' ? accent : SOUND_BAND_COLORS[band];
        const bars = data.length;
        const slot = width / bars;
        const barWidth = Math.max(1, slot * 0.64);
        for (let i = 0; i < bars; i += 1) {
          const t = (i + 0.5) / bars;
          const value = data[i] / 255;
          const inside = t >= lowPct && t <= highPct;
          if (inside) {
            if (value > peak) peak = value;
            sum += value;
            count += 1;
          }
          const barHeight = Math.max(1, value * height * 0.88);
          ctx.fillStyle = `rgba(${rgb}, ${inside ? 0.62 : 0.16})`;
          ctx.fillRect(i * slot + (slot - barWidth) / 2, height - barHeight, barWidth, barHeight);
        }
        canvas.classList.add('live');
      }
      const raw = clamp(peak * 0.72 + (count ? sum / count : 0) * 0.55, 0, 1);
      const previous = Number(lane.dataset.level) || 0;
      const smoothed = raw > previous ? previous + (raw - previous) * 0.5 : previous + (raw - previous) * 0.12;
      lane.dataset.level = smoothed.toFixed(3);
      lane.style.setProperty('--band-level', smoothed.toFixed(3));
    }
  };

  const stopViz = () => {
    if (vizFrame) cancelAnimationFrame(vizFrame);
    vizFrame = 0;
    clearSpectra();
  };
  const startViz = () => {
    if (!playing || prefersReducedMotion()) {
      stopViz();
      return;
    }
    if (!vizFrame) vizFrame = requestAnimationFrame(drawSpectra);
  };
  const stopPlaybackWatch = onPlayback((snapshot) => {
    playing = Boolean(snapshot.playing);
    if (playing) startViz();
    else stopViz();
  });

  const setDisabled = (disabled) => {
    editor.classList.toggle('disabled', disabled);
    for (const control of editor.querySelectorAll('.band-handle, .band-range')) control.disabled = disabled;
  };

  paint();
  return {
    setDisabled,
    destroy: () => {
      stopPlaybackWatch?.();
      stopViz();
    },
  };
}

const RELEASE_NOTES = [
  {
    version: '0.2.38',
    date: '2026-12-20',
    sections: [
      {
        title: 'Audiovisuals settings',
        items: [
          'Settings → Audiovisuals now controls the playing card scope (toggle and opacity) and the interface sound reactions (toggle and reaction strength) independently.',
          'Suppress reactions during films keeps the interface still while video plays; Glint speed scales how fast treble sparkles travel around card rims.',
          'Frequency bands draws all three bands on one 20 Hz–20 kHz log axis: drag an edge to resize, drag the middle to move a band while keeping its width, or use the keyboard. A live spectrum behind each slider shows the captured range and pulses with it.',
          'Audio files too large for the preview waveform show a live spectrum analyzer in that space while they play, restoring the placeholder waveform when paused or stopped.',
        ],
      },
      {
        title: 'Playing track navigation',
        items: [
          'Click the playing track’s filename in the player bar to open its folder and select the file.',
          'A new Playback setting chooses whether that opens in a new tab (default) or the active tab.',
        ],
      },
      {
        title: 'What’s New daily digest',
        items: [
          'Releases are grouped into one digest per day, so every version shipped on the same day stays visible together.',
          'Newer and Older step by day, and the dialog keeps a constant maximal height so the buttons stay in the same spot.',
        ],
      },
    ],
  },
  {
    version: '0.2.37',
    date: '2026-12-20',
    sections: [
      {
        title: 'Instant tab switching',
        items: [
          'Switching back to a tab restores its view immediately — no "Opening folder" loader — and refreshes the folder quietly in the background.',
          'Only entries that were added, removed or changed are patched in place; recently opened listings and treemap snapshots stay cached in memory.',
        ],
      },
      {
        title: 'Audio-reactive grid',
        items: [
          'Bass pulses grid thumbnails cleanly on each kick, filtered and gated by a rising edge so slow tails do not retrigger.',
          'Mid tones slide the pulse color around your theme hue and ease back when they fade; treble adds bright sparkles around grid card rims.',
          'All reactions still stop when playback ends, is muted or the system asks for reduced motion.',
        ],
      },
    ],
  },
  {
    version: '0.2.36',
    date: '2026-12-20',
    sections: [
      {
        title: 'Recycle Bin and Trash',
        items: [
          'This PC lists the Recycle Bin on Windows or Trash on Linux at the bottom with its item count and size, refreshed at startup, on focus, after in-app deletes, and every 30 seconds while the window is focused.',
          'Right-click it for Open and Empty: Windows uses the shell’s own confirmation and progress dialogs, while Linux asks first and follows the desktop’s own name for the bin.',
          'Windows integration and Linux integration settings add a Hide Recycle Bin / Hide Trash toggle that removes the row without touching the bin.',
        ],
      },
      {
        title: 'Search history',
        items: [
          'Click the toolbar search box to see up to eight recent searches; keep typing to filter them, then press Enter or click one to apply it.',
          'Arrow keys move through the list, Escape closes the list before clearing the query, and the history persists across restarts.',
        ],
      },
      {
        title: 'Untracked markers',
        items: [
          'Untracked files carry a tiny orange U on their grid card or list row; folders containing any untracked file below them carry the same U with a distinct tooltip.',
          'Detection follows the repository’s Git ignore rules, including nested .gitignore files and exclude files, through arbitrarily deep subfolders.',
        ],
      },
    ],
  },
  {
    version: '0.2.35',
    date: '2026-12-07',
    sections: [
      {
        title: 'Media concatenation',
        items: [
          'Right-click two or more audio or video files, or a folder containing them, and choose Concatenate to open an order dialog that joins them into one file.',
          'Drag the rows to reorder, remove entries, pick the target format and quality, and name the result; the majority kind decides whether audio or video is offered.',
          'The job queues as a single File operation — clicking Queue when it is alone starts it immediately — and reports live progress in the tab.',
        ],
      },
      {
        title: 'Completed operations',
        items: [
          'The File operations tab now splits into the active queue on top and a Completed list along the bottom.',
          'Drag the divider between them to resize; the split is remembered across restarts, and double-clicking the divider resets it.',
          'Clear List beside the Completed title empties the finished entries after an "Are you sure?" confirmation.',
        ],
      },
    ],
  },
  {
    version: '0.2.34',
    date: '2026-12-07',
    sections: [
      {
        title: 'Tabbed Settings',
        items: [
          'Settings is split into General and Keyboard shortcuts tabs, so the long shortcut list no longer trails the main column.',
          'Tabs switch by click or Left/Right arrow keys.',
        ],
      },
      {
        title: 'Scoped counts and a stable size',
        items: [
          'While a search is active, each tab shows its result count right-justified, e.g. General (0) · Keyboard shortcuts (2), and searches that only match shortcuts switch to that tab automatically.',
          'The Settings dialog now keeps a constant maximal height and scrolls its body, so switching tabs or filtering never resizes it.',
        ],
      },
    ],
  },
  {
    version: '0.2.33',
    date: '2026-12-07',
    sections: [
      {
        title: 'Settings search',
        items: [
          'A search box at the top of Settings filters the list live as you type.',
          'Matching a group title shows the whole group; otherwise only settings whose text matches stay visible, and empty groups collapse.',
          'A clear message appears when nothing matches, and the filter survives shortcut-list updates.',
        ],
      },
    ],
  },
  {
    version: '0.2.32',
    date: '2026-12-03',
    sections: [
      {
        title: "What's New in Settings",
        items: [
          'Settings → About has a What’s New In This Version button directly below the version line.',
          'Its dialog pages through every release since v0.2.0 with Newer and Older buttons that disable and dim at either end.',
        ],
      },
    ],
  },
  {
    version: '0.2.31',
    date: '2026-12-03',
    sections: [
      {
        title: 'Window continuity',
        items: [
          'New “Reopen at last position and size” setting, on by default: the window reopens where it was last moved, resized or maximized.',
          'Saved bounds are applied before the first paint, so the window never flashes at a default spot.',
          'The session also restores the previously active tab.',
        ],
      },
      {
        title: 'Movable tabs',
        items: [
          'Drag any tab to reorder it; the neighboring tabs slide aside with an animated transition.',
          'The new order is saved with the session and restored on the next launch.',
        ],
      },
      {
        title: 'Playlist browser',
        items: [
          'More actions → Playlist browser opens a tab that lists every saved playlist as an accordion.',
          'Expand a playlist to play or trim its tracks, click its name to rename it in place, and drag it by the handle to reorder the list.',
          'Export any playlist as a standard M3U file; New playlist creates one and starts the inline rename.',
        ],
      },
    ],
  },
  {
    version: '0.2.30',
    date: '2026-12-03',
    sections: [
      {
        title: 'Middle ellipsis',
        items: [
          'Filenames and paths that do not fit truncate in the middle, keeping both the start and the distinguishing tail visible.',
          'Names keep the file extension; paths keep the final segment. The full text is shown as a tooltip.',
        ],
      },
      {
        title: 'Preview transport',
        items: [
          'While a previewed file plays, the Play button turns into Stop, which clears the player and closes its bar.',
          'Paused playback returns the button to Play and resumes from the same position.',
        ],
      },
    ],
  },
  {
    version: '0.2.29',
    date: '2026-12-02',
    sections: [
      {
        title: 'Syntax highlighting',
        items: [
          'Source files in the preview pane are highlighted: comments, strings, numbers, keywords, types, calls, directives, CSS properties and markup.',
          'Preview snippets stay plain for documentation and unknown text.',
        ],
      },
    ],
  },
  {
    version: '0.2.28',
    date: '2026-12-02',
    sections: [
      {
        title: 'Relationship layer',
        items: [
          'Include-arc opacity slider (default 10%) under Thumbnail size; hold Shift to brighten arcs to 80%.',
          'Arc callouts show `source → include path`; Alt+click reveals the target file.',
          'Source previews list their related files at the bottom.',
        ],
      },
      {
        title: 'Treemap presets',
        items: [
          'The depth threshold is a labeled preset combo box, defaulting to Deepest nesting.',
        ],
      },
    ],
  },
  {
    version: '0.2.27',
    date: '2026-12-01',
    sections: [
      {
        title: 'Native shell menu',
        items: [
          'Alt+right-click on a file or folder opens the real Windows shell menu.',
          'The System Menu captures native item icons at every level and resolves lazy flyouts such as Open with, Send to and Include in library.',
        ],
      },
    ],
  },
  {
    version: '0.2.26',
    date: '2026-11-30',
    sections: [
      {
        title: 'Labels and tabs',
        items: [
          'Kind labels append the detected extension, such as Document MD or Image PNG.',
          'Folders under version control carry a VCS tag on their tab; the tooltip names the active branch.',
        ],
      },
    ],
  },
  {
    version: '0.2.25',
    date: '2026-11-30',
    sections: [
      {
        title: 'Source intelligence',
        items: [
          'Source-code tiles show symbols, includes and line counts; the branch chip, sync outlines and recent change counts summarize git state.',
          'VCS folder labels (.git, .svn, .cvs) appear in the grid and list, and an abstract paint-brush animation marks long folder loads.',
        ],
      },
    ],
  },
  {
    version: '0.2.24',
    date: '2026-11-25',
    sections: [
      {
        title: 'Menus and docs',
        items: [
          'Ctrl+right-click behaves exactly like Ctrl+Menu.',
          'The README gained a supported-file-types table, and the internals documentation split into the user README, Internals and Devlog.',
        ],
      },
    ],
  },
  {
    version: '0.2.23',
    date: '2026-11-24',
    sections: [
      {
        title: 'Trackers and media',
        items: [
          'MOD/STM/S3M/S3Z/XM/IT/MPTM modules get offline rendering, a pattern-grid preview, sound-bank audition and OGG Vorbis/FLAC/WAV sample export; Ogg Vorbis files play.',
        ],
      },
      {
        title: 'File operations',
        items: [
          'A dedicated queue tab runs operations one at a time with a live progress bar and per-item results.',
          'Preview action buttons now sit directly after the path.',
        ],
      },
      {
        title: 'Legacy formats and discs',
        items: [
          'Classic Atari formats, SID, NSF and ARC/LZH/LZW archives are identified from their contents and grouped as Legacy.',
          'Every disc image gains a thumbnail and a contents listing.',
        ],
      },
    ],
  },
  {
    version: '0.2.22',
    date: '2026-11-23',
    sections: [
      {
        title: 'Cross Device',
        items: [
          'Disconnected gadgets stay visible but dimmed, are checked once a minute while the section is shown, and can be removed from view until they reconnect.',
        ],
      },
    ],
  },
  {
    version: '0.2.21',
    date: '2026-11-22',
    sections: [
      {
        title: 'Cross Device',
        items: [
          'Windows lists Cross Device gadgets in a section under Network.',
        ],
      },
    ],
  },
  {
    version: '0.2.20',
    date: '2026-11-21',
    sections: [
      {
        title: 'Selection and navigation',
        items: [
          'Distinct selection gradient, Ctrl+Arrow and Ctrl+Space, plus Invert and Select all.',
          'Grid Up/Down move a full row and Left/Right move only the cursor; list view moves the selection with Ctrl+Up/Down.',
        ],
      },
    ],
  },
  {
    version: '0.2.19',
    date: '2026-11-21',
    sections: [
      {
        title: 'Rubber-band selection',
        items: [
          'Dragging in empty grid space or the list margin draws a selection band; hold Shift to add to the existing selection.',
        ],
      },
    ],
  },
  {
    version: '0.2.18',
    date: '2026-11-20',
    sections: [
      {
        title: 'Folder frames',
        items: [
          'Folder cards are drawn as thin folder-outline frames with a subtle interior tint and an inward glow, instead of the folder glyph.',
        ],
      },
    ],
  },
  {
    version: '0.2.17',
    date: '2026-11-20',
    sections: [
      {
        title: 'Terminal and search',
        items: [
          'A default shell can be chosen, and search and path editing accept Tab completion.',
        ],
      },
      {
        title: 'Visualization',
        items: [
          'Media-heavy folders become mosaics; Visualize opens in a new tab, one tab per first-level folder, and exports as PNG.',
          'Filter pills appear only for kinds present in the folder and adapt their labels to the available width.',
        ],
      },
    ],
  },
  {
    version: '0.2.16',
    date: '2026-11-20',
    sections: [
      {
        title: 'Navigation and terminal',
        items: [
          'Newly mounted drives (such as VHDX) appear automatically; “.” or “:” opens a terminal and backslash cycles shells.',
          'Right enters, Left goes up, and Right on a file opens the preview or menu.',
        ],
      },
      {
        title: 'Search and keys',
        items: [
          'DOS wildcard and regex search modes are each toggleable and combinable, and every keyboard command can be rebound in Settings.',
        ],
      },
    ],
  },
  {
    version: '0.2.15',
    date: '2026-11-16',
    sections: [
      {
        title: 'Treemap and Explorer',
        items: [
          'Nesting threshold lowered to 1% with a 1–50% slider, and visualizations are cached with stale entries refreshed on access.',
          'The Explorer verb now shows on Windows 11, with a toggle to remove the verbs.',
        ],
      },
    ],
  },
  {
    version: '0.2.14',
    date: '2026-11-16',
    sections: [
      {
        title: 'Treemap',
        items: [
          'Scans merge deltas instead of discarding the map, and a stale or incomplete map stays navigable.',
        ],
      },
    ],
  },
  {
    version: '0.2.13',
    date: '2026-11-16',
    sections: [
      {
        title: 'Treemap',
        items: [
          'Level-1 folders are sized by their contents, the map updates when subfolders change, and folders above 20% nest at 75% opacity fading to 25%.',
        ],
      },
    ],
  },
  {
    version: '0.2.12',
    date: '2026-11-16',
    sections: [
      {
        title: 'Archives and treemap',
        items: [
          'Extract To… extracts an archive to a chosen folder.',
          'The treemap entry cap was removed in favor of recursive sizes, populated while scanning with navigation locked, keeping one-level content hints.',
          'One date column shows the latest touched date and time.',
        ],
      },
    ],
  },
  {
    version: '0.2.11',
    date: '2026-11-15',
    sections: [
      {
        title: 'Fix',
        items: [
          'MIDI playback endianness corrected.',
        ],
      },
    ],
  },
  {
    version: '0.2.10',
    date: '2026-11-15',
    sections: [
      {
        title: 'Media and lists',
        items: [
          'MIDI plays through SF2 sound fonts with a default generative synth; RAR archives list their contents.',
          'A single date column shows the latest touched date and time; typing with no text box focuses the filter.',
          'Sort labels include extensions, such as Archive ZIP.',
        ],
      },
    ],
  },
  {
    version: '0.2.9',
    date: '2026-11-14',
    sections: [
      {
        title: 'Discs',
        items: [
          'ISO thumbnails use the disc’s autorun icon and volume label.',
        ],
      },
    ],
  },
  {
    version: '0.2.8',
    date: '2026-11-14',
    sections: [
      {
        title: 'Updates',
        items: [
          'Get update downloads and installs in place for both NSIS installs and portable builds.',
        ],
      },
    ],
  },
  {
    version: '0.2.7',
    date: '2026-11-14',
    sections: [
      {
        title: 'Playlists and files',
        items: [
          'Drag files onto sidebar playlists, use the “+” button to create one, and right-click a playlist to see its tracks.',
          'PDF page thumbnails (with a padlock when encrypted), Markdown thumbnails, encrypted-archive padlocks and 3MF previews with materials.',
        ],
      },
      {
        title: 'Navigation and menus',
        items: [
          'Ctrl+wheel zooms grid cards; list view drifts vertically and Ctrl+middle toggles autoscroll.',
          'The Menu key opens the context menu or palette, Ctrl+Menu always opens the palette, and Alt+Menu opens the window menu.',
          'Breadcrumb right-click matches folder right-click.',
        ],
      },
    ],
  },
  {
    version: '0.2.6',
    date: '2026-11-11',
    sections: [
      {
        title: 'Updates',
        items: [
          'Update check with a version pill in Settings.',
        ],
      },
    ],
  },
  {
    version: '0.2.5',
    date: '2026-11-11',
    sections: [
      {
        title: 'List view',
        items: [
          'Brighter list-view waveforms.',
        ],
      },
    ],
  },
  {
    version: '0.2.4',
    date: '2026-11-11',
    sections: [
      {
        title: 'List view',
        items: [
          'The waveform now sits behind the filename in list view.',
        ],
      },
    ],
  },
  {
    version: '0.2.3',
    date: '2026-11-11',
    sections: [
      {
        title: 'Formats and playback',
        items: [
          '7z support; a loop toggle next to Play and on the player bar, on by default.',
          'Waveforms behind audio filenames in Details; folder cards hint at contained audio, video and 3D files.',
        ],
      },
      {
        title: 'Menus and playlists',
        items: [
          'A playlist picker and a sidebar playlists setting, plus a Bookmark command in the tab menu.',
          'Settings can add Explore in AltFile to the Explorer context menu.',
        ],
      },
    ],
  },
  {
    version: '0.2.2',
    date: '2026-11-05',
    sections: [
      {
        title: 'Media',
        items: [
          'Spectrum/oscilloscope overlay on the playing audio card, double-sided model polygons, and an option to disable 3D auto-rotation.',
          'HTML files render as grid thumbnails; font thumbnails sweep letters, numbers and punctuation.',
        ],
      },
      {
        title: 'Shell and appearance',
        items: [
          'Drag files out to other applications, and adjust the accent hue under Settings → Appearance.',
        ],
      },
    ],
  },
  {
    version: '0.2.1',
    date: '2026-11-04',
    sections: [
      {
        title: 'Fix',
        items: [
          'The rotating 3D model is no longer upside down.',
        ],
      },
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-04',
    sections: [
      {
        title: 'Details and search',
        items: [
          'A per-kind details column shows duration, dimensions, counts and file bounds; search scope (folder vs subfolders) became a setting.',
        ],
      },
      {
        title: 'Media and 3D',
        items: [
          '3D thumbnails for STL/PLY/OBJ/3MF, archive thumbnails with counts, animated GIF hover, video preview controls, muted hover playback and a slowly rotating 3D preview.',
        ],
      },
      {
        title: 'Folders and playlists',
        items: [
          'A Network section under This PC, shortcut labels with link icons, saving the queue to a playlist, and beat-pulsing grid thumbnails.',
        ],
      },
    ],
  },
];

const RELEASE_DIGESTS = [...new Set(RELEASE_NOTES.map((notes) => notes.date))].map((date) => ({
  date,
  releases: RELEASE_NOTES.filter((notes) => notes.date === date),
}));

function formatReleaseDate(date) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function whatsNewReleaseHtml(notes) {
  return `<article class="whats-new-release">
    <h3 class="whats-new-version">v${esc(notes.version)}</h3>
    <div class="whats-new-sections">
      ${notes.sections.map(section => `
        <section class="whats-new-section">
          <h3>${esc(section.title)}</h3>
          <ul>${section.items.map(item => `<li>${esc(item)}</li>`).join('')}</ul>
        </section>`).join('')}
    </div>
  </article>`;
}

function whatsNewDigestHtml(digest) {
  return `<div class="whats-new">
    ${digest.releases.map(whatsNewReleaseHtml).join('')}
  </div>`;
}

function openWhatsNew() {
  let index = 0;
  let prevButton;
  let nextButton;
  const modal = openModal({
    title: `What's New · ${formatReleaseDate(RELEASE_DIGESTS[0].date)}`,
    subtitle: 'Newest first',
    body: '',
    width: 520,
    className: 'whats-new-modal',
    actions: [
      { label: 'Newer', kind: 'ghost', onClick: () => { show(index - 1); return false; } },
      { label: 'Older', kind: 'ghost', onClick: () => { show(index + 1); return false; } },
      { label: 'Close', kind: 'primary' },
    ],
  });
  const buttons = [...modal.el.querySelectorAll('.modal-foot button')];
  prevButton = buttons[0];
  nextButton = buttons[1];

  function show(target) {
    index = Math.min(RELEASE_DIGESTS.length - 1, Math.max(0, target));
    const digest = RELEASE_DIGESTS[index];
    modal.body.innerHTML = whatsNewDigestHtml(digest);
    modal.el.querySelector('.modal-titles h2').textContent = `What's New · ${formatReleaseDate(digest.date)}`;
    const versions = digest.releases.map((notes) => `v${notes.version}`).join(', ');
    modal.el.querySelector('.modal-titles p').textContent = `${versions} · ${index + 1} of ${RELEASE_DIGESTS.length} · newest first`;
    prevButton.disabled = index === 0;
    nextButton.disabled = index === RELEASE_DIGESTS.length - 1;
  }

  show(0);
}

function shortcutKeys(id) {
  const keys = getBindings(id).map(bindingLabel);
  return keys.length ? keys.map(key => `<span class="shortcut-key">${esc(key)}</span>`).join('') : 'Not assigned';
}

function shortcutRows() {
  return ['browser', 'terminal'].map(scope => `
    <div class="shortcut-section">${scope === 'terminal' ? 'Inside the terminal' : 'While browsing'}</div>
    ${COMMANDS.filter(command => command.scope === scope && (command.id !== 'windowMenu' || state.app?.platform === 'windows')).map(command => `
      <div class="shortcut-row" data-shortcut-row="${command.id}">
        <span class="shortcut-label">${esc(command.label)}</span>
        <button type="button" class="shortcut-binding" data-rebind="${command.id}" aria-label="Rebind ${esc(command.label)}">${shortcutKeys(command.id)}</button>
        <button type="button" class="mini-btn" data-reset-binding="${command.id}" aria-label="Reset ${esc(command.label)}" ${isCustomized(command.id) ? '' : 'disabled'}>Reset</button>
        <div class="shortcut-editor" hidden>
          <span role="status" aria-live="polite">Press a key combination. Escape cancels.</span>
          <button type="button" class="mini-btn" data-disable-binding="${command.id}">Unbind</button>
          <button type="button" class="mini-btn" data-cancel-binding="${command.id}">Cancel</button>
        </div>
      </div>`).join('')}`).join('');
}

function initSettingsTabs(body) {
  const buttons = [...body.querySelectorAll('[data-settings-tab]')];
  const panels = [...body.querySelectorAll('[data-settings-panel]')];
  let current = 'general';
  const select = (name) => {
    if (!panels.some(panel => panel.dataset.settingsPanel === name)) return;
    current = name;
    for (const button of buttons) {
      const active = button.dataset.settingsTab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    }
    for (const panel of panels) panel.hidden = panel.dataset.settingsPanel !== name;
  };
  for (const button of buttons) {
    button.addEventListener('click', () => select(button.dataset.settingsTab));
  }
  body.querySelector('.settings-tabs')?.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const delta = event.key === 'ArrowRight' ? 1 : -1;
    const next = buttons[(index + delta + buttons.length) % buttons.length];
    next.focus();
    select(next.dataset.settingsTab);
  });
  return { select, get current() { return current; } };
}

function initSettingsSearch(body, tabs) {
  const input = body.querySelector('#settings-search');
  const empty = body.querySelector('#settings-empty');
  const panels = [...body.querySelectorAll('.settings-panel')];
  const countEls = new Map(
    [...body.querySelectorAll('[data-settings-tab]')]
      .map(button => [button.dataset.settingsTab, button.querySelector('.settings-tab-count')]),
  );
  const apply = () => {
    const query = input.value.trim().toLowerCase();
    const visible = new Map(panels.map(panel => [panel.dataset.settingsPanel, 0]));
    for (const panel of panels) {
      for (const group of panel.querySelectorAll('.settings-group')) {
        const title = group.querySelector('.settings-group-title');
        const titleMatch = Boolean(query) && title && title.textContent.toLowerCase().includes(query);
        const units = [...group.querySelectorAll('.setting-row, .cache-line, .about-line, .shortcut-row, .settings-code')];
        let groupVisible = false;
        for (const unit of units) {
          const match = !query || titleMatch || unit.textContent.toLowerCase().includes(query);
          unit.hidden = !match;
          if (match) groupVisible = true;
        }
        if (!units.length) groupVisible = !query;
        group.hidden = !groupVisible;
        if (groupVisible) {
          const hits = query ? units.filter(unit => !unit.hidden).length : units.length;
          visible.set(panel.dataset.settingsPanel, visible.get(panel.dataset.settingsPanel) + hits);
        }
      }
    }
    const total = [...visible.values()].reduce((sum, count) => sum + count, 0);
    for (const [name, element] of countEls) {
      element.textContent = `(${visible.get(name) ?? 0})`;
      element.hidden = !query;
    }
    if (query && total > 0 && !visible.get(tabs.current)) {
      const other = [...visible.entries()].find(([name, count]) => name !== tabs.current && count > 0);
      if (other) tabs.select(other[0]);
    }
    empty.hidden = !query || total > 0;
    empty.textContent = `No settings match “${input.value.trim()}”.`;
  };
  input.addEventListener('input', apply);
  body.applySettingsFilter = apply;
}

function initShortcutEditor(body, onChange) {
  const list = body.querySelector('#settings-shortcuts');
  let editing = null;
  const suppressedKeys = new Set();
  const render = (focusId) => {
    editing = null;
    list.innerHTML = shortcutRows();
    body.applySettingsFilter?.();
    if (focusId) list.querySelector(`[data-rebind="${focusId}"]`)?.focus({ preventScroll: true });
  };
  const message = (text) => {
    list.querySelector(`[data-shortcut-row="${editing}"] [role="status"]`).textContent = text;
  };
  const changed = (id) => {
    scheduleSave();
    onChange();
    render(id);
  };
  const start = (id) => {
    render();
    editing = id;
    const row = list.querySelector(`[data-shortcut-row="${id}"]`);
    row.classList.add('recording');
    row.querySelector('.shortcut-editor').hidden = false;
    const button = row.querySelector('[data-rebind]');
    button.textContent = 'Press shortcut…';
    button.focus({ preventScroll: true });
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.rebind) start(button.dataset.rebind);
    if (button.dataset.cancelBinding) render(button.dataset.cancelBinding);
    if (button.dataset.disableBinding) {
      const id = button.dataset.disableBinding;
      setBinding(id, null);
      changed(id);
    }
    if (button.dataset.resetBinding) {
      const id = button.dataset.resetBinding;
      const error = resetBinding(id);
      if (error) { start(id); message(error); }
      else changed(id);
    }
  });
  body.querySelector('#settings-reset-shortcuts').addEventListener('click', () => {
    resetBindings();
    changed();
  });
  const onKeyDown = event => {
    if (event.repeat && suppressedKeys.has(event.code || event.key)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (!editing || !body.closest('.modal-backdrop')?.contains(event.target)) return;
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      render(editing);
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressedKeys.add(event.code || event.key);
    if (event.repeat) return;
    if (event.key === 'Escape' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
      render(editing);
      return;
    }
    const binding = eventBinding(event);
    if (!binding) return;
    const error = setBinding(editing, binding);
    if (error) message(error);
    else changed(editing);
  };
  const onKeyUp = event => {
    if (!suppressedKeys.delete(event.code || event.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  };
}

const rerender = debounce(() => renderFiles(), 220);
const rerenderViz = debounce(() => {
  if (activeTab()?.view === 'viz') renderViz();
}, 220);

function updateRowHtml() {
  const update = updateInfo();
  const job = update.install || {};
  if (job.running) {
    const percent = job.total > 0 ? Math.min(100, Math.round((job.received / job.total) * 100)) : 0;
    const label =
      job.phase === 'installing'
        ? 'Installing update…'
        : job.total > 0
          ? `Downloading ${esc(update.latest)}… ${percent}%`
          : `Downloading ${esc(update.latest)}…`;
    const meter =
      job.phase === 'download' && job.total > 0
        ? `<div class="update-meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div>`
        : '';
    return `<span id="settings-update-status">${label}</span>${meter}`;
  }
  if (update.checking && !update.available) {
    return `<span id="settings-update-status">Checking for updates…</span><span class="nav-meta">Please wait</span>`;
  }
  if (update.available && job.error) {
    return `<span id="settings-update-status" title="${esc(job.error)}">Update failed</span>
      <button class="mini-btn" id="settings-update-action" data-action="install" type="button">${icon('download', 12)} Retry</button>`;
  }
  if (update.available) {
    return `<span id="settings-update-status">Version ${esc(update.latest)} is available</span>
      <button class="mini-btn" id="settings-update-action" data-action="install" type="button">${icon('download', 12)} Get update</button>`;
  }
  if (update.error) {
    return `<span id="settings-update-status">Could not check for updates</span>
      <button class="mini-btn" id="settings-update-action" data-action="check" type="button">Retry</button>`;
  }
  return `<span id="settings-update-status">${update.checkedAt ? 'Up to date' : 'Not checked yet'}</span>
    <button class="mini-btn" id="settings-update-action" data-action="check" type="button">Check now</button>`;
}

function settingsHtml() {
  const tab = activeTab();
  const appInfo = state.app || {};
  return `
    <div class="settings-search">
      ${icon('search', 13)}
      <input id="settings-search" type="search" placeholder="Search settings…" autocomplete="off" spellcheck="false" aria-label="Search settings">
    </div>
    <div class="settings-tabs" role="tablist" aria-label="Settings sections">
      <button type="button" class="settings-tab active" data-settings-tab="general" role="tab" aria-selected="true"><span class="settings-tab-label">General</span><span class="settings-tab-count" hidden>(0)</span></button>
      <button type="button" class="settings-tab" data-settings-tab="shortcuts" role="tab" aria-selected="false"><span class="settings-tab-label">Keyboard shortcuts</span><span class="settings-tab-count" hidden>(0)</span></button>
    </div>
    <div class="settings-empty" id="settings-empty" hidden></div>
    <div class="settings-panel" data-settings-panel="general">
    <div class="settings-group">
      <div class="settings-group-title">Appearance</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Theme</div>
          <div class="setting-desc">Pick the hue for the accent color. Dark mode is the default and only theme in this build.</div>
        </div>
        <div class="setting-control">
          <input class="range hue-range" id="settings-hue" type="range" min="0" max="360" step="1" value="${Math.round(state.themeHue)}">
          <span id="settings-hue-value" class="nav-meta">${Math.round(state.themeHue)}°</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Thumbnail size</div>
          <div class="setting-desc">Cards scale from compact to extra large. Media thumbnails are generated on demand.</div>
        </div>
        <div class="setting-control">
          <input class="range" id="settings-thumb-size" type="range" min="120" max="260" step="8" value="${state.thumbSize}">
          <span id="settings-thumb-value" class="nav-meta">${state.thumbSize} px</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Include arc opacity</div>
          <div class="setting-desc">Source-code files that include another file in the folder are linked by a red curve between their cards. This sets how strongly the curves show; hover one to see the relationship.</div>
        </div>
        <div class="setting-control">
          <input class="range" id="settings-arc-opacity" type="range" min="1" max="50" step="1" value="${state.includeArcOpacity}">
          <span id="settings-arc-value" class="nav-meta">${state.includeArcOpacity}%</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Folder photo mosaics</div>
          <div class="setting-desc">Folders where more than half of the files are images or videos show a packed mosaic of them in the grid and preview panel. Choose which files are picked first; the packing fits as many as stay readable.</div>
        </div>
        <div class="setting-control">
          <select class="select" id="settings-mosaic-sort" aria-label="Folder mosaic order">
            <option value="modified"${state.folderMediaSort === 'modified' ? ' selected' : ''}>Latest modified first</option>
            <option value="name"${state.folderMediaSort === 'name' ? ' selected' : ''}>Alphabetical</option>
            <option value="size"${state.folderMediaSort === 'size' ? ' selected' : ''}>Largest first</option>
          </select>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Preview panel</div>
          <div class="setting-desc">Show a details panel with thumbnails, metadata and text previews.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-preview"${state.preview.open ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Rotate 3D models</div>
          <div class="setting-desc">Spin STL, OBJ, PLY and 3MF previews in the preview panel. Turn off to keep a static three-quarter view.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-model-spin"${state.modelSpin ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Playlists in sidebar</div>
          <div class="setting-desc">Show saved playlists under Bookmarks in the left panel. Click one to open it in the player.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-show-playlists"${state.showPlaylists ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Reopen at last position and size</div>
          <div class="setting-desc">When the app starts, restore the window where it was when you last moved, resized, or maximized it. Open tabs are always restored.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-reopen-window"${state.reopenLastWindow ? ' checked' : ''}>
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Visualization</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Treemap depth threshold</div>
          <div class="setting-desc">Inside the treemap, a folder's contents are drawn one level deeper while the folder takes more than this share of its section. Lower values reveal more levels; higher values keep the map calmer.</div>
        </div>
        <div class="setting-control">
          <select class="select" id="settings-nested-share" aria-label="Treemap depth threshold">
            ${NESTED_SHARE_OPTIONS.map((value) => `<option value="${value}"${state.nestedShare === value ? ' selected' : ''}>${value}% — ${NESTED_SHARE_LABELS[value]}</option>`).join('')}
          </select>
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Playback</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Loop playback</div>
          <div class="setting-desc">Repeat the current audio or video file when it ends instead of moving to the next item. The Loop button in the preview actions and player bar toggles the same setting.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-media-loop"${state.media.loop ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Playing track opens in</div>
          <div class="setting-desc">Click the playing file's name in the player bar to open its folder and select it, either in a new tab or in the active tab.</div>
        </div>
        <div class="setting-control">
          <select class="select" id="settings-track-location" aria-label="Playing track opens in">
            <option value="new"${state.trackLocationTab === 'new' ? ' selected' : ''}>New tab</option>
            <option value="active"${state.trackLocationTab === 'active' ? ' selected' : ''}>Active tab</option>
          </select>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">MIDI SoundFont</div>
          <div class="setting-desc">MIDI files play with a built-in generative General MIDI synth by default. Right-click any .sf2 file and choose <strong>Use for MIDI playback</strong> to play MIDI files with that SoundFont instead.</div>
        </div>
        <div class="setting-control">
          <span class="nav-meta" id="settings-soundfont-name" title="${esc(state.soundFont || '')}">${esc(soundfontLabel())}</span>
          <button class="mini-btn" id="settings-soundfont-reset" type="button"${state.soundFont ? '' : ' hidden'}>${icon('refresh', 12)} Use built-in</button>
        </div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Audiovisuals</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Playing item scope</div>
          <div class="setting-desc">Draw a live spectrum and oscilloscope over the grid card of the audio file that is playing.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-playing-scope"${state.playingScope ? ' checked' : ''} aria-label="Playing item scope">
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Scope opacity</div>
          <div class="setting-desc">How strongly the scope covers the playing card's thumbnail. Lower values let the artwork show through.</div>
        </div>
        <div class="setting-control">
          <input class="range" id="settings-playing-scope-opacity" type="range" min="10" max="100" step="5" value="${state.playingScopeOpacity}" aria-label="Playing item scope opacity"${state.playingScope ? '' : ' disabled'}>
          <span id="settings-playing-scope-opacity-value" class="nav-meta">${state.playingScopeOpacity}%</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Interface sound reactions</div>
          <div class="setting-desc">While sound plays, grid cards pulse with bass, slide color with mid tones and sparkle around their rims on treble. Turn off to keep the interface still.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-ui-sound-reactions"${state.uiSoundReactions ? ' checked' : ''} aria-label="Interface sound reactions">
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Suppress reactions during films</div>
          <div class="setting-desc">Keep the interface still while a video plays, even when its soundtrack has bass, mids or treble. Audio files still react as usual.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-suppress-film-reactions"${state.suppressFilmReactions ? ' checked' : ''} aria-label="Suppress reactions during films"${state.uiSoundReactions ? '' : ' disabled'}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Reaction strength</div>
          <div class="setting-desc">Scale the pulse glow, color drift and rim sparkle across the interface.</div>
        </div>
        <div class="setting-control">
          <input class="range" id="settings-ui-sound-strength" type="range" min="10" max="100" step="5" value="${state.uiSoundStrength}" aria-label="Interface sound reaction strength"${state.uiSoundReactions ? '' : ' disabled'}>
          <span id="settings-ui-sound-strength-value" class="nav-meta">${state.uiSoundStrength}%</span>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Glint speed</div>
          <div class="setting-desc">How fast treble sparkles travel around grid card rims.</div>
        </div>
        <div class="setting-control">
          <input class="range" id="settings-glint-speed" type="range" min="10" max="200" step="5" value="${state.glintSpeed}" aria-label="Glint speed"${state.uiSoundReactions ? '' : ' disabled'}>
          <span id="settings-glint-speed-value" class="nav-meta">${state.glintSpeed}%</span>
        </div>
      </div>
      <div class="setting-row setting-row-stacked">
        <div class="setting-main">
          <div class="band-heading">
            <div class="setting-label">Frequency bands</div>
            <button type="button" class="mini-btn band-reset" id="settings-band-reset"${soundBandsAreDefault() ? ' hidden' : ''}>Reset</button>
          </div>
          <div class="setting-desc">Drag an edge to resize a band, or its middle to move it. The live spectrum behind each slider shows the frequencies it captures and pulses with them while music plays.</div>
        </div>
        ${bandEditorHtml()}
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Browsing</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Show hidden files</div>
          <div class="setting-desc">Include dotfiles and hidden system items in this tab${tab ? ` (${esc(tab.path)})` : ''}.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-hidden"${tab?.showHidden ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Search subfolders</div>
          <div class="setting-desc">When on, the search box scans the current folder and everything inside it. When off, it only filters the files listed here. The scope button next to the search box toggles the same setting.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-search-recursive"${state.searchRecursive ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">DOS wildcard matching</div>
          <div class="setting-desc">Match whole filenames, ignoring case: <code>*</code> matches any number of characters and <code>?</code> matches one. For example, <code>report?.txt</code>. <code>*.*</code> also includes extensionless names.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-search-wildcards"${state.searchWildcards ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Regular expression matching</div>
          <div class="setting-desc">Match within filenames, ignoring case by default; use anchors for a whole name, e.g. <code>^report[0-9]+\\.txt$</code>. Look-around and backreferences are not supported.</div>
          <div class="setting-desc">Both styles apply to filtering and subfolder searches. With both enabled, either interpretation can match; invalid regex falls back to wildcards. With neither enabled, fuzzy matching is used.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-search-regex"${state.searchRegex ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Support Legacy File Formats</div>
          <div class="setting-desc">Natively display and test for files that match MS-DOS, Amiga, Commodore, Atari and other less common legacy formats.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-support-legacy"${state.supportLegacy ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Session restore</div>
          <div class="setting-desc">Tabs, bookmarks, recent folders and preferences are saved automatically.</div>
        </div>
        <div class="setting-control"><span class="nav-meta">Always on</span></div>
      </div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">Terminal</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Default shell</div>
          <div class="setting-desc">New terminals start with this shell. Use the shell button in the terminal header, or its shortcut, to switch for the current session.</div>
        </div>
        <div class="setting-control">
          <select class="select" id="settings-default-shell" aria-label="Default shell" disabled>
            <option value="default">OS default</option>
          </select>
        </div>
      </div>
    </div>

    ${appInfo.platform === 'windows' ? `
    <div class="settings-group">
      <div class="settings-group-title">Windows integration</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Hide Recycling Bin</div>
          <div class="setting-desc">Remove the Recycle Bin entry from the This PC list in the sidebar. The bin itself is untouched; it stays reachable from the desktop and Explorer.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-hide-recycle-bin"${state.hideRecycleBin ? ' checked' : ''}>
        </div>
      </div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">File Explorer context menu</div>
          <div class="setting-desc">Adds <strong>Explore in AltFile</strong> to the right-click menu for folders and folder backgrounds. It opens AltFile at that folder, or focuses the open window and navigates it there. Windows 11 keeps these entries in the classic menu: press Shift+F10 (or the Menu key), or choose <strong>Show more options</strong>. The button removes them again once they are installed.</div>
        </div>
        <div class="setting-control">
          <button class="mini-btn" id="settings-install-menu" type="button">${icon('external', 12)} Add AltFile Context Menu Items</button>
        </div>
      </div>
    </div>` : ''}

    ${appInfo.platform === 'linux' ? `
    <div class="settings-group">
      <div class="settings-group-title">Linux integration</div>
      <div class="setting-row">
        <div class="setting-main">
          <div class="setting-label">Hide ${esc(state.recycleBin?.name || 'Trash')}</div>
          <div class="setting-desc">Remove the ${esc(state.recycleBin?.name || 'Trash')} entry from the This PC list in the sidebar. The trash itself is untouched; it stays reachable from your file manager.</div>
        </div>
        <div class="setting-control">
          <input type="checkbox" id="settings-hide-recycle-bin"${state.hideRecycleBin ? ' checked' : ''}>
        </div>
      </div>
    </div>` : ''}

    <div class="settings-group">
      <div class="settings-group-title">Storage</div>
      <div class="cache-line">
        <span id="settings-cache">Measuring thumbnail cache…</span>
        <button class="mini-btn" id="settings-clear-cache" type="button">${icon('trash', 12)} Clear cache</button>
      </div>
      <div class="settings-code">${esc(appInfo.cacheDir || '')}</div>
      <div class="cache-line">
        <span>${appInfo.portable ? 'Portable data folder' : 'Application data folder'}</span>
        <button class="mini-btn" id="settings-open-data" type="button">${icon('external', 12)} Open</button>
      </div>
      <div class="settings-code">${esc(appInfo.dataDir || '')}</div>
    </div>

    <div class="settings-group">
      <div class="settings-group-title">About</div>
      <div class="about-line"><span>Alt File Explorer</span><strong>v${esc(appInfo.version || '0.2.2')}</strong></div>
      <div class="cache-line about-whats-new">
        <button class="mini-btn" id="settings-whats-new" type="button">${icon('sparkles', 12)} What's New In This Version</button>
      </div>
      <div class="about-line"><span>Platform</span><strong>${esc(appInfo.platform || 'unknown')}</strong></div>
      <div class="about-line"><span>Build</span><strong>Tauri 2 · Rust · system WebView</strong></div>
      <div class="about-line"><span>Mode</span><strong>${appInfo.portable ? 'Portable' : 'Installed'}</strong></div>
      <div class="cache-line" id="settings-update-row">${updateRowHtml()}</div>
    </div>
    </div>
    <div class="settings-panel" data-settings-panel="shortcuts" hidden>
      <div class="settings-group">
        <div class="shortcut-heading">
          <div class="settings-group-title">Keyboard shortcuts</div>
          <button type="button" class="mini-btn" id="settings-reset-shortcuts">Restore all defaults</button>
        </div>
        <p class="setting-desc">Click a binding, then press its replacement. Changes save automatically and replace all keys shown for that command. Escape cancels; Tab moves focus. Text editing and dialog navigation keep their standard keys. System-reserved shortcuts may not reach the app.</p>
        <div id="settings-shortcuts">${shortcutRows()}</div>
        <p class="setting-desc">Mouse gestures are unchanged: drag in empty grid or list space to rubber-band select (hold Ctrl, ⌘, or Shift to add to the selection); Ctrl+Wheel zooms the grid / drifts the list; Ctrl+Middle toggles autoscroll.</p>
      </div>
    </div>`;
}

async function updateCacheLine() {
  const line = document.getElementById('settings-cache');
  if (!line) return;
  try {
    const stats = await api.cacheStats();
    line.textContent = `${humanCount(stats.files)} files · ${humanSize(stats.bytes)} of ${humanSize(stats.maxBytes)}`;
  } catch {
    line.textContent = 'Thumbnail cache unavailable';
  }
}

export function openSettings() {
  const body = document.createElement('div');
  body.innerHTML = settingsHtml();
  const appInfo = state.app || {};
  const updateRow = body.querySelector('#settings-update-row');
  const repaintUpdateRow = () => {
    if (updateRow) updateRow.innerHTML = updateRowHtml();
  };
  const stopUpdates = onUpdate(repaintUpdateRow);
  let stopShortcuts = () => {};
  let bandEditor = null;
  const modal = openModal({
    className: 'settings-modal',
    headerClass: 'settings-head',
    headerHtml: `
      <div class="settings-brand">
        <img class="settings-logo" src="assets/logo.png" alt="">
        <span class="settings-app-name">Alt File Explorer</span>
        <span class="settings-divider" aria-hidden="true"></span>
        <h2 class="settings-title">Settings</h2>
      </div>
      ${appInfo.portable ? `<span class="mini-badge settings-portable" title="Portable data: ${esc(appInfo.dataDir || '')}">PORTABLE</span>` : ''}`,
    body,
    width: 660,
    actions: [{ label: 'Done', kind: 'primary' }],
    onClose: () => { stopUpdates(); stopShortcuts(); bandEditor?.destroy?.(); },
  });
  stopShortcuts = initShortcutEditor(body, () => app.refreshShortcutHints?.());
  const settingsTabs = initSettingsTabs(body);
  initSettingsSearch(body, settingsTabs);
  bandEditor = initBandEditor(body);

  const shellSelect = body.querySelector('#settings-default-shell');
  api.terminalShells().then((options) => {
    if (!shellSelect?.isConnected) return;
    const shells = options.filter((option) => option.available);
    if (!shells.length) return;
    shellSelect.innerHTML = shells
      .map((option) => `<option value="${esc(option.id)}">${esc(option.label)}</option>`)
      .join('');
    const chosen = shells.some((option) => option.id === state.defaultShell) ? state.defaultShell : 'default';
    if (chosen !== state.defaultShell) {
      state.defaultShell = chosen;
      scheduleSave();
    }
    shellSelect.value = chosen;
    shellSelect.disabled = false;
  }).catch(() => {
    if (shellSelect?.isConnected) shellSelect.disabled = false;
  });
  shellSelect?.addEventListener('change', () => {
    state.defaultShell = shellSelect.value;
    scheduleSave();
  });

  body.querySelector('#settings-whats-new')?.addEventListener('click', openWhatsNew);

  body.querySelector('#settings-update-row')?.addEventListener('click', async (event) => {
    const action = event.target.closest('#settings-update-action');
    if (!action || action.disabled) return;
    if (action.dataset.action === 'install') {
      action.disabled = true;
      try {
        await installUpdate();
        toast('Restarting to install the update…', { type: 'success', icon: 'download' });
      } catch (error) {
        toast(String(error?.message || error), { type: 'error' });
      }
      return;
    }
    action.disabled = true;
    const result = await checkForUpdates({ force: true });
    if (result.error) toast('Could not check for updates', { type: 'error' });
    else if (result.available) toast(`Alt File Explorer ${result.latest} is available`, { type: 'success', icon: 'download' });
    else toast('You are on the latest version', { type: 'success', icon: 'check' });
  });

  const hueRange = body.querySelector('#settings-hue');
  const hueValue = body.querySelector('#settings-hue-value');
  hueRange?.addEventListener('input', () => {
    const hue = clamp(Math.round(Number(hueRange.value) || 0), 0, 360);
    state.themeHue = hue;
    if (hueValue) hueValue.textContent = `${hue}°`;
    applyThemeHue(hue);
    scheduleSave();
    rerender();
    rerenderViz();
  });

  const range = body.querySelector('#settings-thumb-size');
  const thumbValue = body.querySelector('#settings-thumb-value');
  range?.addEventListener('input', () => {
    const value = clamp(Number(range.value) || 176, 120, 260);
    state.thumbSize = value;
    if (thumbValue) thumbValue.textContent = `${value} px`;
    const scroll = document.getElementById('files-scroll');
    if (scroll) scroll.style.setProperty('--card-size', `${value}px`);
    scheduleSave();
    rerender();
  });

  const mosaicSort = body.querySelector('#settings-mosaic-sort');
  mosaicSort?.addEventListener('change', () => {
    state.folderMediaSort = ['modified', 'name', 'size'].includes(mosaicSort.value)
      ? mosaicSort.value
      : 'modified';
    scheduleSave();
    renderFiles();
  });

  const refreshVizSoon = debounce(() => {
    if (activeTab()?.view === 'viz') refreshViz();
  }, 350);

  const arcRange = body.querySelector('#settings-arc-opacity');
  const arcValue = body.querySelector('#settings-arc-value');
  arcRange?.addEventListener('input', () => {
    const value = clamp(Math.round(Number(arcRange.value) || 10), 1, 50);
    state.includeArcOpacity = value;
    if (arcValue) arcValue.textContent = `${value}%`;
    scheduleSave();
    for (const svg of document.querySelectorAll('.include-arcs')) {
      svg.style.setProperty('--include-arc-opacity', String(value / 100));
    }
  });

  const shareSelect = body.querySelector('#settings-nested-share');
  shareSelect?.addEventListener('change', () => {
    state.nestedShare = snapNestedShare(shareSelect.value);
    scheduleSave();
    state.viz.cache.clear();
    rerenderViz();
    refreshVizSoon();
  });

  body.querySelector('#settings-preview')?.addEventListener('change', (event) => {
    state.preview.open = event.target.checked;
    scheduleSave();
    app.setPreviewOpen?.(event.target.checked);
  });

  body.querySelector('#settings-model-spin')?.addEventListener('change', (event) => {
    scheduleSave();
    setModelSpin(event.target.checked);
  });

  body.querySelector('#settings-media-loop')?.addEventListener('change', (event) => {
    setLoop(event.target.checked);
  });

  const trackLocation = body.querySelector('#settings-track-location');
  trackLocation?.addEventListener('change', () => {
    state.trackLocationTab = trackLocation.value === 'active' ? 'active' : 'new';
    scheduleSave();
  });

  const playingScope = body.querySelector('#settings-playing-scope');
  const playingScopeOpacity = body.querySelector('#settings-playing-scope-opacity');
  const playingScopeValue = body.querySelector('#settings-playing-scope-opacity-value');
  playingScope?.addEventListener('change', (event) => {
    state.playingScope = event.target.checked;
    if (playingScopeOpacity) playingScopeOpacity.disabled = !state.playingScope;
    scheduleSave();
    applySoundVisualSettings();
  });
  playingScopeOpacity?.addEventListener('input', () => {
    const value = clamp(Math.round(Number(playingScopeOpacity.value) || 100), 10, 100);
    state.playingScopeOpacity = value;
    if (playingScopeValue) playingScopeValue.textContent = `${value}%`;
    scheduleSave();
    applySoundVisualSettings();
  });

  const uiReactions = body.querySelector('#settings-ui-sound-reactions');
  const suppressFilms = body.querySelector('#settings-suppress-film-reactions');
  const uiStrength = body.querySelector('#settings-ui-sound-strength');
  const uiStrengthValue = body.querySelector('#settings-ui-sound-strength-value');
  const glintSpeed = body.querySelector('#settings-glint-speed');
  const glintSpeedValue = body.querySelector('#settings-glint-speed-value');
  uiReactions?.addEventListener('change', (event) => {
    state.uiSoundReactions = event.target.checked;
    if (uiStrength) uiStrength.disabled = !state.uiSoundReactions;
    if (suppressFilms) suppressFilms.disabled = !state.uiSoundReactions;
    if (glintSpeed) glintSpeed.disabled = !state.uiSoundReactions;
    bandEditor?.setDisabled(!state.uiSoundReactions);
    scheduleSave();
    applySoundVisualSettings();
  });
  suppressFilms?.addEventListener('change', (event) => {
    state.suppressFilmReactions = event.target.checked;
    scheduleSave();
    applySoundVisualSettings();
  });
  uiStrength?.addEventListener('input', () => {
    const value = clamp(Math.round(Number(uiStrength.value) || 100), 10, 100);
    state.uiSoundStrength = value;
    if (uiStrengthValue) uiStrengthValue.textContent = `${value}%`;
    scheduleSave();
    applySoundVisualSettings();
  });
  glintSpeed?.addEventListener('input', () => {
    const value = clamp(Math.round(Number(glintSpeed.value) || 100), 10, 200);
    state.glintSpeed = value;
    if (glintSpeedValue) glintSpeedValue.textContent = `${value}%`;
    scheduleSave();
  });

  body.querySelector('#settings-soundfont-reset')?.addEventListener('click', () => {
    setActiveSoundFont(null);
    const name = body.querySelector('#settings-soundfont-name');
    if (name) {
      name.textContent = soundfontLabel();
      name.title = '';
    }
    const reset = body.querySelector('#settings-soundfont-reset');
    if (reset) reset.hidden = true;
  });

  body.querySelector('#settings-hide-recycle-bin')?.addEventListener('change', (event) => {
    state.hideRecycleBin = event.target.checked;
    scheduleSave();
    app.renderSidebar?.();
    if (!state.hideRecycleBin) app.refreshRecycleBin?.();
  });

  body.querySelector('#settings-show-playlists')?.addEventListener('change', (event) => {
    state.showPlaylists = event.target.checked;
    scheduleSave();
    app.renderSidebar?.();
  });

  body.querySelector('#settings-reopen-window')?.addEventListener('change', (event) => {
    state.reopenLastWindow = event.target.checked;
    scheduleSave();
    if (state.reopenLastWindow) captureWindowBounds();
  });

  body.querySelector('#settings-hidden')?.addEventListener('change', (event) => {
    app.setShowHidden?.(event.target.checked);
  });

  body.querySelector('#settings-support-legacy')?.addEventListener('change', (event) => {
    state.supportLegacy = event.target.checked;
    if (!state.supportLegacy && activeTab()?.filter === 'legacy') setFilter('all');
    scheduleSave();
    refreshFiles();
  });

  body.querySelector('#settings-search-recursive')?.addEventListener('change', (event) => {
    app.setSearchRecursive?.(event.target.checked);
  });
  body.querySelector('#settings-search-wildcards')?.addEventListener('change', (event) => {
    app.setSearchPatterns?.(event.target.checked, state.searchRegex);
  });
  body.querySelector('#settings-search-regex')?.addEventListener('change', (event) => {
    app.setSearchPatterns?.(state.searchWildcards, event.target.checked);
  });

  body.querySelector('#settings-clear-cache')?.addEventListener('click', async () => {
    const confirmed = await confirmDialog({
      title: 'Clear thumbnail cache',
      message: 'Delete all cached thumbnails?',
      detail: 'They will be regenerated automatically the next time they are needed.',
      confirmLabel: 'Clear cache',
      danger: true,
    });
    if (!confirmed) return;
    try {
      const freed = await api.clearCache();
      toast(`Cleared ${humanSize(freed)} of cached thumbnails`, { type: 'success', icon: 'trash' });
      await updateCacheLine();
      renderFiles();
    } catch (error) {
      toast(String(error), { type: 'error' });
    }
  });

  body.querySelector('#settings-open-data')?.addEventListener('click', () => {
    if (state.app?.dataDir) {
      api.openPath(state.app.dataDir).catch((error) => toast(String(error), { type: 'error' }));
    }
  });

  const menuButton = body.querySelector('#settings-install-menu');
  let menuInstalled = false;
  const paintMenuButton = () => {
    if (!menuButton) return;
    menuButton.innerHTML = menuInstalled
      ? `${icon('trash', 12)} Remove AltFile Context Menu Items`
      : `${icon('external', 12)} Add AltFile Context Menu Items`;
  };
  const refreshMenuButton = async () => {
    if (!menuButton) return;
    try {
      menuInstalled = await api.explorerMenuStatus();
    } catch {
      menuInstalled = false;
    }
    paintMenuButton();
  };

  menuButton?.addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      if (menuInstalled) {
        await api.uninstallExplorerMenu();
        menuInstalled = false;
        toast('Removed the AltFile context menu entries', { type: 'success', icon: 'check' });
      } else {
        const label = await api.installExplorerMenu();
        menuInstalled = true;
        toast(`Added "${label}" to the folder menu (Windows 11: under "Show more options")`, { type: 'success', icon: 'check' });
      }
    } catch (error) {
      toast(String(error), { type: 'error' });
      await refreshMenuButton();
    } finally {
      button.disabled = false;
      paintMenuButton();
    }
  });

  updateCacheLine();
  refreshMenuButton();
  return modal;
}
