import { api, mediaUrl } from './api.js';
import { state, app, scheduleSave, mediaKindOf, DEFAULT_SOUND_BANDS, SOUND_BAND_KEYS, SOUND_BAND_MIN, SOUND_BAND_MAX } from './state.js';
import { icon } from './icons.js';
import { esc, basename, dirname, clamp, fmtDuration, themeChannels, themeColor, uid } from './util.js';
import { toast, showMenu, confirmDialog } from './dialogs.js';
import { isMidiPath, renderMidi } from './midi.js';
import { isTrackerPath, loadTracker } from './tracker.js';
import { loadSoundfont } from './sf2.js';
import { shortcutTitle } from './keyboard.js';

const AUDIO = 'audio';
const VIDEO = 'video';

let bar = null;
let engine = null;
let ui = null;
let duration = 0;
let seeking = false;
let queueOpen = false;
let artToken = 0;
let userInitiated = false;
let suppressError = false;
let pendingSeek = null;
let audioCtx = null;
let analyser = null;
let freqData = null;
let bandChains = null;
let beatLevel = 0;
let beatAvg = 0;
let beatSmooth = 0;
let prevBeatSmooth = 0;
let lastBeatAt = 0;
let lastTickAt = 0;
let midLevel = 0;
let midPhase = 0;
let trebleLevel = 0;
let trebleAvg = 0;
let lastTrebleAt = 0;
let sparkAngle = 0;
const audioVarCache = new Map();
let pulseFrame = 0;
let timeData = null;
let scopeCanvas = null;
let scopeCtx = null;
let scopePath = null;
let scopeTriedAt = 0;
const playbackListeners = new Set();
let midiToken = 0;
let renderLoading = '';

function current() {
  const index = state.media.index;
  return index >= 0 ? state.media.queue[index] || null : null;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

function visualStrength(value) {
  const num = Number(value);
  return Number.isFinite(num) ? clamp(num, 0, 100) / 100 : 1;
}

function playingScopeActive() {
  return state.playingScope !== false && visualStrength(state.playingScopeOpacity) > 0;
}

function uiReactionsActive() {
  return state.uiSoundReactions !== false && visualStrength(state.uiSoundStrength) > 0;
}

function glintSpeedFactor() {
  const value = Number(state.glintSpeed);
  return (Number.isFinite(value) ? clamp(value, 10, 200) : 100) / 100;
}

function currentIsFilm() {
  const item = current();
  return Boolean(item && item.kind === VIDEO);
}

function uiReactionsRun() {
  if (!uiReactionsActive()) return false;
  return !(state.suppressFilmReactions === true && currentIsFilm());
}

function playbackSnapshot() {
  const item = current();
  return {
    path: item ? item.path : null,
    playing: Boolean(engine && !engine.paused && !engine.ended),
    time: engine ? Number(engine.currentTime) || 0 : 0,
    duration,
  };
}

function notifyPlayback() {
  if (!playbackListeners.size) return;
  const snapshot = playbackSnapshot();
  for (const listener of playbackListeners) {
    try {
      listener(snapshot);
    } catch {
      /* a preview listener must not break playback */
    }
  }
}

export function onPlayback(listener) {
  playbackListeners.add(listener);
  listener(playbackSnapshot());
  return () => playbackListeners.delete(listener);
}

function createBandChain(source, sink, fftSize, range) {
  const nyquist = audioCtx.sampleRate ? audioCtx.sampleRate / 2 : 20000;
  const cap = Math.max(1, nyquist * 0.98);
  const low = Math.min(range.low, cap);
  const high = Math.max(low, Math.min(range.high, cap));
  let node = source;
  const highpasses = [];
  const lowpasses = [];
  for (let i = 0; i < 2; i += 1) {
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'highpass';
    filter.Q.value = 0.7;
    filter.frequency.value = low;
    node.connect(filter);
    node = filter;
    highpasses.push(filter);
  }
  for (let i = 0; i < 2; i += 1) {
    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.7;
    filter.frequency.value = high;
    node.connect(filter);
    node = filter;
    lowpasses.push(filter);
  }
  const bandAnalyser = audioCtx.createAnalyser();
  bandAnalyser.fftSize = fftSize;
  const data = new Uint8Array(bandAnalyser.fftSize);
  node.connect(bandAnalyser);
  bandAnalyser.connect(sink);
  return { highpasses, lowpasses, analyser: bandAnalyser, data };
}

export function applySoundBandSettings() {
  if (!audioCtx || !bandChains) return;
  const nyquist = audioCtx.sampleRate ? audioCtx.sampleRate / 2 : 20000;
  const cap = Math.max(1, nyquist * 0.98);
  const ranges = state.soundBands || DEFAULT_SOUND_BANDS;
  for (const key of SOUND_BAND_KEYS) {
    const range = ranges[key] || DEFAULT_SOUND_BANDS[key];
    const chain = bandChains[key];
    if (!chain) continue;
    const low = Math.min(range.low, cap);
    const high = Math.max(low, Math.min(range.high, cap));
    for (const filter of chain.highpasses) filter.frequency.value = low;
    for (const filter of chain.lowpasses) filter.frequency.value = high;
  }
}

export function readSoundSpectrum(count) {
  if (!engine || engine.paused || engine.ended || engine.muted || engine.volume === 0) return null;
  if (!ensureAnalyser()) return null;
  audioCtx?.resume?.().catch(() => {});
  analyser.getByteFrequencyData(freqData);
  const n = Math.max(2, Math.round(Number(count) || 64));
  const out = new Uint8Array(n);
  const nyquist = audioCtx.sampleRate ? audioCtx.sampleRate / 2 : 20000;
  const maxBin = freqData.length - 1;
  for (let i = 0; i < n; i += 1) {
    const freq = SOUND_BAND_MIN * Math.pow(SOUND_BAND_MAX / SOUND_BAND_MIN, i / (n - 1));
    const pos = Math.min(maxBin, Math.max(0, (freq / nyquist) * maxBin));
    const lo = Math.floor(pos);
    const hi = Math.min(maxBin, lo + 1);
    const frac = pos - lo;
    out[i] = Math.round(freqData[lo] * (1 - frac) + freqData[hi] * frac);
  }
  return out;
}

export function readSoundWaveform(count) {
  if (!engine || engine.paused || engine.ended || engine.muted || engine.volume === 0) return null;
  if (!ensureAnalyser()) return null;
  audioCtx?.resume?.().catch(() => {});
  analyser.getByteTimeDomainData(timeData);
  const n = Math.max(2, Math.round(Number(count) || 128));
  const out = new Uint8Array(n);
  const maxIndex = timeData.length - 1;
  for (let i = 0; i < n; i += 1) {
    out[i] = timeData[Math.floor((i / (n - 1)) * maxIndex)];
  }
  return out;
}

function ensureAnalyser() {
  if (analyser) return true;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return false;
  try {
    audioCtx = new Ctx();
    const source = audioCtx.createMediaElementSource(engine);
    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.45;
    freqData = new Uint8Array(analyser.frequencyBinCount);
    timeData = new Uint8Array(analyser.fftSize);
    source.connect(analyser);
    analyser.connect(audioCtx.destination);

    const sink = audioCtx.createGain();
    sink.gain.value = 0;
    const ranges = state.soundBands || DEFAULT_SOUND_BANDS;
    bandChains = {
      bass: createBandChain(source, sink, 2048, ranges.bass || DEFAULT_SOUND_BANDS.bass),
      mid: createBandChain(source, sink, 1024, ranges.mid || DEFAULT_SOUND_BANDS.mid),
      treble: createBandChain(source, sink, 256, ranges.treble || DEFAULT_SOUND_BANDS.treble),
    };
    sink.connect(audioCtx.destination);
    return true;
  } catch {
    analyser = null;
    bandChains = null;
    return false;
  }
}

function setBeat(value) {
  beatLevel = value;
  document.documentElement.style.setProperty('--beat', value.toFixed(3));
}

function setAudioVar(name, value) {
  if (audioVarCache.get(name) === value) return;
  audioVarCache.set(name, value);
  document.documentElement.style.setProperty(name, value);
}

function clearAudioVar(name) {
  audioVarCache.delete(name);
  document.documentElement.style.removeProperty(name);
}

function clearAudioViz() {
  beatLevel = 0;
  beatAvg = 0;
  beatSmooth = 0;
  prevBeatSmooth = 0;
  lastBeatAt = 0;
  lastTickAt = 0;
  midLevel = 0;
  midPhase = 0;
  trebleLevel = 0;
  trebleAvg = 0;
  lastTrebleAt = 0;
  sparkAngle = 0;
  clearAudioVar('--beat-rgb');
  clearAudioVar('--treble');
  clearAudioVar('--spark-angle');
  setBeat(0);
}

export function applySoundVisualSettings() {
  const root = document.documentElement.style;
  const film = currentIsFilm();
  const scopeStrength = playingScopeActive() ? visualStrength(state.playingScopeOpacity) : 0;
  const uiStrength = uiReactionsActive() ? visualStrength(state.uiSoundStrength) : 0;
  root.setProperty('--audio-scope-opacity', scopeStrength.toFixed(2));
  root.setProperty('--audio-ui-strength', uiStrength.toFixed(2));
  if (!scopeStrength || film) detachScope();
  if (!uiStrength || (film && state.suppressFilmReactions === true)) clearAudioViz();
  const active = !prefersReducedMotion()
    && ((scopeStrength > 0 && !film) || (uiStrength > 0 && !(film && state.suppressFilmReactions === true)));
  const playing = Boolean(engine && !engine.paused && !engine.ended && !engine.muted && engine.volume !== 0);
  if (playing && active) {
    startPulse();
  } else if (pulseFrame) {
    stopPulse();
  } else if (!active || !playing) {
    detachScope();
    clearAudioViz();
  }
}

function stopPulse() {
  if (pulseFrame) cancelAnimationFrame(pulseFrame);
  pulseFrame = 0;
  clearAudioViz();
  detachScope();
}

function detachScope() {
  scopeCanvas?.remove();
  scopeCanvas = null;
  scopeCtx = null;
  scopePath = null;
}

function mountScope() {
  const item = current();
  if (!item || item.kind !== AUDIO) return false;
  if (scopeCanvas && scopePath === item.path && scopeCanvas.isConnected) return true;
  detachScope();
  const now = performance.now();
  if (now - scopeTriedAt < 400) return false;
  scopeTriedAt = now;
  const thumb = [...document.querySelectorAll('.files-grid .file-card')]
    .find((card) => samePath(card.getAttribute('data-path') || '', item.path))
    ?.querySelector('.card-thumb');
  if (!thumb) return false;
  const canvas = document.createElement('canvas');
  canvas.className = 'card-scope';
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  thumb.append(canvas);
  scopeCanvas = canvas;
  scopeCtx = ctx;
  scopePath = item.path;
  return true;
}

function drawScope() {
  if (!analyser || !freqData || !timeData || !mountScope()) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(1, Math.round(scopeCanvas.clientWidth * dpr));
  const height = Math.max(1, Math.round(scopeCanvas.clientHeight * dpr));
  if (scopeCanvas.width !== width || scopeCanvas.height !== height) {
    scopeCanvas.width = width;
    scopeCanvas.height = height;
  }
  const ctx = scopeCtx;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = 'rgba(6, 10, 14, 0.78)';
  ctx.fillRect(0, 0, width, height);

  const bars = Math.max(16, Math.round(width / (7 * dpr)));
  const maxBin = Math.floor(freqData.length * 0.62);
  const slot = width / bars;
  for (let i = 0; i < bars; i += 1) {
    const t = (i + 0.5) / bars;
    const bin = Math.max(1, Math.min(maxBin, Math.round(t * t * maxBin)));
    const value = freqData[bin] / 255;
    const barHeight = Math.max(1, value * height * 0.74);
    ctx.fillStyle = themeColor(0.18 + value * 0.62);
    ctx.fillRect(i * slot + slot * 0.2, height - barHeight, slot * 0.6, barHeight);
  }

  analyser.getByteTimeDomainData(timeData);
  const points = Math.min(160, Math.round(width / 2));
  ctx.beginPath();
  for (let i = 0; i <= points; i += 1) {
    const sample = timeData[Math.floor((i / points) * (timeData.length - 1))];
    const x = (i / points) * width;
    const y = height / 2 + ((sample - 128) / 128) * height * 0.36;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineWidth = Math.max(1, dpr);
  ctx.strokeStyle = 'rgba(226, 255, 250, 0.86)';
  ctx.stroke();
}

function bandRms(data) {
  let sumSq = 0;
  for (let i = 0; i < data.length; i += 1) {
    const sample = (data[i] - 128) / 128;
    sumSq += sample * sample;
  }
  return Math.sqrt(sumSq / data.length);
}

export function startPulse() {
  if (pulseFrame || !engine) return;
  if (prefersReducedMotion()) return;
  if (!ensureAnalyser()) return;
  audioCtx?.resume?.().catch(() => {});
  const tick = () => {
    if (!engine || engine.paused || engine.ended || engine.muted || engine.volume === 0) {
      pulseFrame = 0;
      clearAudioViz();
      detachScope();
      return;
    }
    const uiOn = uiReactionsRun();
    const scopeOn = playingScopeActive() && !currentIsFilm();
    if (!uiOn && !scopeOn) {
      pulseFrame = 0;
      clearAudioViz();
      detachScope();
      return;
    }
    if (uiOn) {
      const bassChain = bandChains?.bass;
      const midChain = bandChains?.mid;
      const trebleChain = bandChains?.treble;
      if (!bassChain || !midChain || !trebleChain) {
        pulseFrame = 0;
        clearAudioViz();
        detachScope();
        return;
      }
      bassChain.analyser.getByteTimeDomainData(bassChain.data);
      midChain.analyser.getByteTimeDomainData(midChain.data);
      trebleChain.analyser.getByteTimeDomainData(trebleChain.data);
      const energy = bandRms(bassChain.data);
      const midEnergy = bandRms(midChain.data);
      const trebleEnergy = bandRms(trebleChain.data);
      const now = performance.now();
      const dt = lastTickAt ? Math.min(0.08, (now - lastTickAt) / 1000) : 1 / 60;
      lastTickAt = now;
      beatSmooth += (energy - beatSmooth) * (1 - Math.exp(-dt / 0.03));
      const beatRising = beatSmooth - prevBeatSmooth;
      prevBeatSmooth = beatSmooth;
      const baseline = beatAvg;
      beatAvg += (beatSmooth - baseline) * (1 - Math.exp(-dt / 0.45));
      const rise = beatSmooth - baseline;
      if (
        now - lastBeatAt > 105 &&
        beatRising > 0.003 &&
        beatSmooth > 0.06 &&
        rise > Math.max(0.035, baseline * 0.28)
      ) {
        lastBeatAt = now;
        beatLevel = Math.max(beatLevel, clamp(0.55 + rise * 1.8, 0.55, 1));
      }

      const midAttack = midEnergy > midLevel ? 0.09 : 0.25;
      midLevel += (midEnergy - midLevel) * (1 - Math.exp(-dt / midAttack));
      const midDrive = clamp((midLevel - 0.02) * 4, 0, 1);
      if (midDrive > 0) {
        midPhase = (midPhase + dt * midDrive * 105) % 360;
      } else {
        const offset = (((midPhase + 180) % 360) + 360) % 360 - 180;
        midPhase = (midPhase - offset * (1 - Math.exp(-dt / 0.35)) + 360) % 360;
      }

      const trebleBaseline = trebleAvg;
      trebleAvg += (trebleEnergy - trebleBaseline) * (1 - Math.exp(-dt / 0.35));
      const trebleRise = trebleEnergy - trebleBaseline;
      if (
        now - lastTrebleAt > 75 &&
        trebleEnergy > 0.012 &&
        trebleRise > Math.max(0.007, trebleBaseline * 0.3)
      ) {
        lastTrebleAt = now;
        trebleLevel = Math.max(trebleLevel, clamp(0.55 + trebleRise * 4, 0.55, 1));
      }
      if (trebleLevel > 0.005) {
        sparkAngle = (sparkAngle + dt * (120 + trebleLevel * 420) * glintSpeedFactor()) % 360;
      }

      const strength = visualStrength(state.uiSoundStrength);
      setBeat(beatLevel);
      setAudioVar('--beat-rgb', themeChannels(state.themeHue + midPhase * strength));
      setAudioVar('--treble', trebleLevel.toFixed(3));
      setAudioVar('--spark-angle', `${sparkAngle.toFixed(1)}deg`);
      beatLevel *= Math.exp(-dt / 0.17);
      trebleLevel *= Math.exp(-dt / 0.13);
    } else if (audioVarCache.has('--beat-rgb')) {
      clearAudioViz();
    }
    if (scopeOn) {
      analyser.getByteFrequencyData(freqData);
      drawScope();
    } else if (scopeCanvas) {
      detachScope();
    }
    pulseFrame = requestAnimationFrame(tick);
  };
  pulseFrame = requestAnimationFrame(tick);
}

export function seekPlayback(seconds) {
  if (!engine || !current() || !Number.isFinite(seconds)) return false;
  const max = Number.isFinite(engine.duration) && engine.duration > 0 ? engine.duration : duration;
  try {
    engine.currentTime = clamp(seconds, 0, max || seconds);
  } catch {
    return false;
  }
  notifyPlayback();
  return true;
}

function itemFor(entry) {
  const kind = mediaKindOf(entry.path, entry.kind);
  if (!kind) return null;
  return {
    path: entry.path,
    name: entry.name || basename(entry.path),
    kind,
  };
}

function samePath(a, b) {
  return a.toLowerCase() === b.toLowerCase();
}

function findIndex(path) {
  return state.media.queue.findIndex((item) => samePath(item.path, path));
}

function selectedPlaylist() {
  return state.playlists.find((playlist) => playlist.id === state.selectedPlaylistId) || null;
}

function renderBar() {
  if (!ui) return;
  const item = current();
  const playlist = selectedPlaylist();
  ui.name.textContent = item ? item.name : 'Playlist';
  ui.name.disabled = !item;
  ui.name.title = item ? 'Show in folder' : '';
  ui.sub.textContent = renderLoading || (item ? dirname(item.path) : `${state.media.queue.length} item${state.media.queue.length === 1 ? '' : 's'}`);
  ui.count.textContent = String(state.media.queue.length);
  ui.playlistName.textContent = playlist ? playlist.name : 'No playlist';
  ui.playlistPick.title = playlist ? `Playlist: ${playlist.name}` : 'Choose a playlist';
  renderArt(item);
  updatePlayButton();
  updateMuteButton();
  syncLoopButtons();
  updateQueue();
}

function syncLoopButtons() {
  const on = state.media.loop;
  if (ui?.loop) {
    ui.loop.classList.toggle('active', on);
    ui.loop.setAttribute('aria-pressed', String(on));
    ui.loop.title = on ? 'Loop current file: on' : 'Loop current file: off';
  }
  for (const button of document.querySelectorAll('.preview-actions [data-action="loop"]')) {
    button.classList.toggle('active', on);
    button.setAttribute('aria-pressed', String(on));
    button.title = on ? 'Loop current file: on' : 'Loop current file: off';
  }
}

export function isLooping() {
  return state.media.loop;
}

export function setLoop(enabled) {
  state.media.loop = typeof enabled === 'boolean' ? enabled : !state.media.loop;
  scheduleSave();
  syncLoopButtons();
  return state.media.loop;
}

function renderArt(item) {
  if (!ui) return;
  const token = ++artToken;
  ui.art.innerHTML = icon(item ? (item.kind === VIDEO ? 'video' : 'music') : 'playlist', 16);
  ui.art.classList.toggle('empty', !item);
  if (!item) return;
  api
    .thumbnail(item.path, 96)
    .then((info) => {
      if (token !== artToken || !info || !info.url) return;
      ui.art.innerHTML = `<img src="${esc(info.url)}" alt="">`;
    })
    .catch(() => {});
}

function updatePlayButton() {
  if (!ui || !engine) return;
  const paused = engine.paused || engine.ended;
  ui.toggle.innerHTML = icon(paused ? 'play' : 'pause', 16);
  ui.toggle.title = shortcutTitle(paused ? 'Play' : 'Pause', 'playPause');
  ui.toggle.classList.toggle('playing', !paused);
}

export function refreshShortcutHints() {
  if (!ui) return;
  ui.toggle.title = shortcutTitle(!engine || engine.paused || engine.ended ? 'Play' : 'Pause', 'playPause');
}

function updateMuteButton() {
  if (!ui || !engine) return;
  const muted = engine.muted || engine.volume === 0;
  ui.mute.innerHTML = icon(muted ? 'volumeX' : 'volume', 15);
  ui.mute.title = muted ? 'Unmute' : 'Mute';
  ui.volume.value = String(state.media.volume);
}

function paintSeek(frac, seconds) {
  if (!ui) return;
  const value = clamp(frac, 0, 1);
  ui.fill.style.width = `${value * 100}%`;
  ui.current.textContent = fmtDuration(seconds || 0);
  if (!seeking) ui.range.value = String(Math.round(value * 1000));
}

function setDuration(value) {
  duration = Number.isFinite(value) && value > 0 ? value : 0;
  if (!ui) return;
  ui.total.textContent = duration ? fmtDuration(duration) : '0:00';
  ui.range.disabled = !duration;
  updateQueue();
}

function updateQueue() {
  if (!ui) return;
  if (queueOpen) {
    ui.queue.hidden = false;
    requestAnimationFrame(() => ui.queue.classList.add('open'));
    renderQueue();
  } else {
    ui.queue.classList.remove('open');
    ui.queue.hidden = true;
  }
  ui.queueBtn.classList.toggle('active', queueOpen);
}

function renderQueue() {
  if (!ui || !queueOpen) return;
  const items = state.media.queue;
  ui.queueMeta.textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
  if (!items.length) {
    ui.queueList.innerHTML = '<div class="pq-empty">The playlist is empty. Add audio or video from the preview pane or the file menu.</div>';
    return;
  }
  ui.queueList.innerHTML = items
    .map((item, index) => {
      const active = index === state.media.index;
      return `
        <div class="pq-item${active ? ' active' : ''}" data-queue-index="${index}">
          <span class="pq-icon">${icon(item.kind === VIDEO ? 'video' : 'music', 14)}</span>
          <span class="pq-text">
            <span class="pq-name" data-mid="name">${esc(item.name)}</span>
            <span class="pq-sub" data-mid="path">${esc(dirname(item.path) || item.path)}</span>
          </span>
          ${active ? '<span class="pq-now">playing</span>' : ''}
          <button class="pq-remove" type="button" data-queue-remove="${index}" title="Remove from playlist" aria-label="Remove from playlist">${icon('x', 11)}</button>
        </div>`;
    })
    .join('');
  ui.queueList.querySelector('.pq-item.active')?.scrollIntoView({ block: 'nearest' });
}

function playIndex(index, { autoplay = true, user = true, startAt = null } = {}) {
  const list = state.media.queue;
  if (!list.length) return;
  const next = clamp(index, 0, list.length - 1);
  const item = list[next];
  state.media.index = next;
  userInitiated = user;
  suppressError = false;
  pendingSeek = Number.isFinite(startAt) ? Math.max(0, startAt) : null;
  duration = 0;
  setDuration(0);
  paintSeek(0, 0);
  bar.hidden = false;
  renderBar();
  startEngine(item, autoplay);
  scheduleSave();
  notifyPlayback();
}

function setMidiLoading(value, label = 'Rendering MIDI…') {
  renderLoading = value ? label : '';
  if (!ui) return;
  const item = current();
  ui.sub.textContent = value ? label : item ? dirname(item.path) : '';
}

function startEngine(item, autoplay) {
  const token = ++midiToken;
  if (isMidiPath(item.path)) {
    setMidiLoading(true);
    loadMidiEngine(item, token, autoplay);
    return;
  }
  if (isTrackerPath(item.path)) {
    setMidiLoading(true, 'Rendering tracker…');
    loadTrackerEngine(item, token, autoplay);
    return;
  }
  setMidiLoading(false);
  engine.src = mediaUrl(item.path);
  engine.load();
  engine.volume = state.media.volume;
  engine.muted = state.media.muted;
  if (autoplay) {
    engine.play().catch((error) => {
      if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return;
    });
  } else {
    updatePlayButton();
  }
}

async function loadMidiEngine(item, token, autoplay) {
  try {
    let sf2 = null;
    let sf2Key = 'gen';
    if (state.soundFont) {
      try {
        sf2 = await loadSoundfont(state.soundFont);
        sf2Key = state.soundFont;
      } catch {
        sf2 = null;
        sf2Key = 'gen';
      }
    }
    const result = await renderMidi(item.path, sf2, sf2Key);
    if (token !== midiToken) return;
    engine.src = result.url;
    engine.load();
    engine.volume = state.media.volume;
    engine.muted = state.media.muted;
    setMidiLoading(false);
    if (autoplay) {
      engine.play().catch((error) => {
        if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return;
      });
    } else {
      updatePlayButton();
    }
    notifyPlayback();
  } catch (error) {
    if (token !== midiToken) return;
    setMidiLoading(false);
    state.media.playing = false;
    updatePlayButton();
    if (userInitiated) {
      toast(`Can't play “${item.name}” — ${String(error?.message || error)}`, { type: 'error' });
    }
  }
}

async function loadTrackerEngine(item, token, autoplay) {
  try {
    const result = await loadTracker(item);
    if (token !== midiToken) return;
    engine.src = result.url;
    engine.load();
    engine.volume = state.media.volume;
    engine.muted = state.media.muted;
    setMidiLoading(false);
    if (autoplay) {
      engine.play().catch((error) => {
        if (error && (error.name === 'AbortError' || error.name === 'NotAllowedError')) return;
      });
    } else {
      updatePlayButton();
    }
    notifyPlayback();
  } catch (error) {
    if (token !== midiToken) return;
    setMidiLoading(false);
    state.media.playing = false;
    updatePlayButton();
    if (userInitiated) {
      toast(`Can't play “${item.name}” — ${String(error?.message || error)}`, { type: 'error' });
    }
  }
}

export function soundfontLabel() {
  return state.soundFont ? basename(state.soundFont) : 'Built-in (generative)';
}

export function setActiveSoundFont(path) {
  const next = path || null;
  const changed = (state.soundFont || '') !== (next || '');
  state.soundFont = next;
  scheduleSave();
  app.refreshSoundFontUI?.();
  const item = current();
  if (changed && item && isMidiPath(item.path)) {
    const wasPlaying = !engine.paused && !engine.ended;
    const at = Number(engine.currentTime) || 0;
    playIndex(state.media.index, { autoplay: wasPlaying, startAt: at });
  }
  toast(next ? `MIDI SoundFont: ${basename(next)}` : 'MIDI SoundFont reset to built-in', {
    type: 'success',
    icon: 'piano',
  });
}

export function playEntry(entry, { autoplay = true, startAt = null } = {}) {
  const item = itemFor(entry);
  if (!item) {
    toast('Only audio and video files can be played', { type: 'warn' });
    return;
  }
  let index = findIndex(item.path);
  if (index < 0) {
    index = state.media.index >= 0
      ? state.media.index + 1
      : state.media.queue.length;
    state.media.queue.splice(index, 0, item);
    if (state.media.index >= index) state.media.index += 1;
    renderQueue();
  }
  playIndex(index, { autoplay, startAt });
}

export function addToPlaylist(entries) {
  const list = (Array.isArray(entries) ? entries : [entries]).filter(Boolean);
  const addedItems = [];
  let added = 0;
  let skipped = 0;
  for (const entry of list) {
    const item = itemFor(entry);
    if (!item) {
      skipped += 1;
      continue;
    }
    if (findIndex(item.path) >= 0) {
      skipped += 1;
      continue;
    }
    state.media.queue.push(item);
    addedItems.push(item);
    added += 1;
  }

  let playlist = selectedPlaylist();
  let created = false;
  if (added) {
    if (!playlist) {
      playlist = { id: uid(), name: nextPlaylistName(), items: copyQueue(), updatedAt: Date.now() };
      state.playlists.push(playlist);
      state.selectedPlaylistId = playlist.id;
      created = true;
    } else {
      const seen = new Set(playlist.items.map((item) => item.path.toLowerCase()));
      for (const item of addedItems) {
        const key = item.path.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        playlist.items.push({ path: item.path, name: item.name, kind: item.kind });
      }
      playlist.updatedAt = Date.now();
    }
    scheduleSave();
    app.renderSidebar?.();
  }

  renderBar();
  if (added) {
    toast(
      created
        ? `Created “${playlist.name}” with ${added} item${added === 1 ? '' : 's'}`
        : `Added ${added} item${added === 1 ? '' : 's'} to “${playlist.name}”`,
      { type: 'success', icon: 'playlist', action: { label: 'Show', onClick: () => showQueue() } }
    );
  } else if (skipped) {
    toast('Already in the playlist', { type: 'info', icon: 'playlist' });
  }
  return added;
}

export function addPathsToPlaylist(playlistId, paths) {
  const playlist = state.playlists.find((entry) => entry.id === playlistId);
  if (!playlist) return 0;
  const seen = new Set(playlist.items.map((item) => item.path.toLowerCase()));
  let added = 0;
  let invalid = 0;
  let duplicate = 0;
  for (const raw of Array.isArray(paths) ? paths : [paths]) {
    const path = String(raw || '');
    if (!path) continue;
    const kind = mediaKindOf(path);
    if (!kind) {
      invalid += 1;
      continue;
    }
    const key = path.toLowerCase();
    if (seen.has(key)) {
      duplicate += 1;
      continue;
    }
    seen.add(key);
    playlist.items.push({ path, name: basename(path), kind });
    added += 1;
  }
  if (added) {
    playlist.updatedAt = Date.now();
    scheduleSave();
    app.renderSidebar?.();
    toast(`Added ${added} item${added === 1 ? '' : 's'} to “${playlist.name}”`, {
      type: 'success',
      icon: 'playlist',
    });
  } else if (duplicate) {
    toast('Already in the playlist', { type: 'info', icon: 'playlist' });
  } else if (invalid) {
    toast('Only audio and video files can be added to a playlist', { type: 'warn' });
  }
  return added;
}

function copyQueue() {
  return state.media.queue.map((item) => ({ path: item.path, name: item.name, kind: item.kind }));
}

function playlistNamed(name) {
  const key = name.toLowerCase();
  return state.playlists.find((playlist) => playlist.name.toLowerCase() === key) || null;
}

function nextPlaylistName() {
  let index = state.playlists.length + 1;
  while (playlistNamed(`Playlist ${index}`)) index += 1;
  return `Playlist ${index}`;
}

function selectPlaylist(playlist, { index = 0, autoplay = false } = {}) {
  if (!playlist) return;
  state.selectedPlaylistId = playlist.id;
  state.media.queue = playlist.items.map((item) => ({ ...item }));
  if (state.media.queue.length) {
    state.media.index = clamp(index, 0, state.media.queue.length - 1);
    playIndex(state.media.index, { autoplay, user: autoplay });
  } else {
    state.media.index = -1;
    clearEngine();
    renderBar();
  }
  bar.hidden = false;
  queueOpen = true;
  renderBar();
  updateQueue();
  scheduleSave();
  app.renderSidebar?.();
}

export function openPlaylistById(id) {
  selectPlaylist(state.playlists.find((playlist) => playlist.id === id));
}

export function playPlaylistTrack(id, index) {
  const playlist = state.playlists.find((item) => item.id === id);
  if (!playlist || !playlist.items.length) return;
  selectPlaylist(playlist, { index, autoplay: true });
}

function startNewPlaylist() {
  state.selectedPlaylistId = null;
  state.media.queue = [];
  state.media.index = -1;
  clearEngine();
  bar.hidden = false;
  queueOpen = true;
  renderBar();
  updateQueue();
  scheduleSave();
  app.renderSidebar?.();
}

export function newPlaylist() {
  const playlist = { id: uid(), name: nextPlaylistName(), items: [], updatedAt: Date.now() };
  state.playlists.push(playlist);
  state.selectedPlaylistId = playlist.id;
  scheduleSave();
  app.renderSidebar?.();
  renderBar();
  toast(`Created “${playlist.name}”`, { type: 'success', icon: 'playlist' });
  return playlist;
}

function showPlaylistPicker(anchor) {
  const playlist = selectedPlaylist();
  const items = state.playlists.map((entry) => ({
    label: entry.name,
    icon: entry.id === state.selectedPlaylistId ? 'check' : 'playlist',
    shortcut: String(entry.items.length),
    onClick: () => selectPlaylist(entry),
  }));
  if (items.length) items.push({ separator: true });
  items.push({ label: 'New playlist', icon: 'plus', onClick: () => startNewPlaylist() });
  if (playlist) {
    items.push({ separator: true });
    items.push({
      label: `Delete “${playlist.name}”`,
      icon: 'trash',
      danger: true,
      onClick: () => deletePlaylist(playlist),
    });
  }
  const rect = anchor.getBoundingClientRect();
  showMenu({ x: rect.left, y: rect.top, items });
}

async function deletePlaylist(playlist) {
  const ok = await confirmDialog({
    title: 'Delete playlist',
    message: `Delete “${playlist.name}” from your saved playlists?`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;
  state.playlists = state.playlists.filter((item) => item.id !== playlist.id);
  if (state.selectedPlaylistId === playlist.id) state.selectedPlaylistId = null;
  scheduleSave();
  app.renderSidebar?.();
  renderBar();
  toast(`Deleted “${playlist.name}”`, { type: 'info', icon: 'playlist' });
}

export function renamePlaylist(id, name) {
  const playlist = state.playlists.find((entry) => entry.id === id);
  if (!playlist) return 'Playlist not found';
  const next = String(name || '').trim().slice(0, 80);
  if (!next) return 'Playlist name cannot be empty';
  const clash = playlistNamed(next);
  if (clash && clash.id !== id) return 'Another playlist already has that name';
  if (playlist.name !== next) {
    playlist.name = next;
    playlist.updatedAt = Date.now();
    scheduleSave();
    app.renderSidebar?.();
    renderBar();
  }
  return null;
}

export function removePlaylistTrack(id, index) {
  const playlist = state.playlists.find((entry) => entry.id === id);
  if (!playlist) return false;
  const track = playlist.items[index];
  if (!track) return false;
  if (state.selectedPlaylistId === id) {
    const queueIndex = findIndex(track.path);
    if (queueIndex >= 0) {
      removeAt(queueIndex);
      return true;
    }
  }
  playlist.items.splice(index, 1);
  playlist.updatedAt = Date.now();
  scheduleSave();
  app.renderSidebar?.();
  renderBar();
  return true;
}

export function deletePlaylistById(id) {
  const playlist = state.playlists.find((entry) => entry.id === id);
  if (!playlist) return false;
  state.playlists = state.playlists.filter((entry) => entry.id !== id);
  if (state.selectedPlaylistId === id) state.selectedPlaylistId = null;
  scheduleSave();
  app.renderSidebar?.();
  renderBar();
  return true;
}

export function togglePlay() {
  if (!engine) return;
  if (!current()) {
    if (state.media.queue.length) playIndex(Math.max(0, state.media.index), { autoplay: true });
    return;
  }
  if (engine.paused || engine.ended) {
    if (engine.ended) engine.currentTime = 0;
    engine.play().catch(() => {});
  } else {
    engine.pause();
  }
}

function step(delta, wrap) {
  const list = state.media.queue;
  if (!list.length) return;
  let next = state.media.index + delta;
  if (wrap) {
    next = (next + list.length) % list.length;
  } else if (next >= list.length) {
    engine.pause();
    engine.currentTime = duration || 0;
    updatePlayButton();
    return;
  } else if (next < 0) {
    next = 0;
  }
  playIndex(next, { autoplay: true });
}

function clearEngine() {
  if (!engine) return;
  midiToken += 1;
  setMidiLoading(false);
  suppressError = true;
  pendingSeek = null;
  stopPulse();
  engine.pause();
  engine.removeAttribute('src');
  engine.load();
  duration = 0;
  state.media.index = -1;
  state.media.playing = false;
}

export function stopPlayback() {
  if (!engine) return;
  clearEngine();
  queueOpen = false;
  bar.hidden = true;
  renderBar();
  scheduleSave();
  notifyPlayback();
}

function removeAt(index) {
  const list = state.media.queue;
  if (index < 0 || index >= list.length) return;
  const removed = list[index];
  const wasCurrent = index === state.media.index;
  const wasPlaying = wasCurrent && !engine.paused;
  list.splice(index, 1);
  const playlist = selectedPlaylist();
  if (playlist) {
    playlist.items = playlist.items.filter((item) => !samePath(item.path, removed.path));
    playlist.updatedAt = Date.now();
    app.renderSidebar?.();
  }
  if (!list.length) {
    stopPlayback();
    return;
  }
  if (wasCurrent) {
    state.media.index = clamp(index, 0, list.length - 1);
    playIndex(state.media.index, { autoplay: wasPlaying });
  } else if (index < state.media.index) {
    state.media.index -= 1;
  }
  renderBar();
  scheduleSave();
}

async function locatePlayingTrack() {
  const item = current();
  if (!item?.path) return;
  const folder = dirname(item.path);
  if (!folder) return;
  if (state.trackLocationTab === 'new' && app.openTab) {
    await app.openTab(folder);
  }
  app.revealPath?.(item.path);
}

export function showQueue() {
  if (!bar) return;
  if (!state.media.queue.length) {
    toast('The playlist is empty', { type: 'info', icon: 'playlist' });
    return;
  }
  bar.hidden = false;
  if (!current()) {
    playIndex(clamp(state.media.index, 0, state.media.queue.length - 1), {
      autoplay: false,
      user: false,
    });
  }
  queueOpen = true;
  renderBar();
}

export function hasQueue() {
  return state.media.queue.length > 0;
}

export function initPlayer() {
  bar = document.getElementById('player-bar');
  if (!bar) return;
  bar.innerHTML = `
    <div class="player-inner">
      <div class="player-now">
        <span class="player-art empty" data-player-art></span>
        <span class="player-now-text">
          <button class="player-name" type="button" data-mid="name" data-player-name data-player="locate">Playlist</button>
          <span class="player-sub" data-mid="path" data-player-sub></span>
        </span>
      </div>
      <div class="player-controls">
        <button class="player-btn" type="button" data-player="prev" title="Previous">${icon('skipBack', 15)}</button>
        <button class="player-btn player-play" type="button" data-player="toggle" title="${esc(shortcutTitle('Play', 'playPause'))}">${icon('play', 16)}</button>
        <button class="player-btn" type="button" data-player="next" title="Next">${icon('skipForward', 15)}</button>
        <button class="player-btn player-loop-btn" type="button" data-player="loop" aria-pressed="${state.media.loop}" title="Loop current file: ${state.media.loop ? 'on' : 'off'}">${icon('repeat', 15)}</button>
      </div>
      <div class="player-timeline">
        <span class="player-time" data-player-current>0:00</span>
        <div class="player-track">
          <div class="player-fill" data-player-fill></div>
          <input class="player-range" data-player-range type="range" min="0" max="1000" step="1" value="0" disabled aria-label="Seek">
        </div>
        <span class="player-time" data-player-total>0:00</span>
      </div>
      <div class="player-aside">
        <button class="player-btn" type="button" data-player="mute" title="Mute">${icon('volume', 15)}</button>
        <input class="player-volume" data-player-volume type="range" min="0" max="1" step="0.01" value="${state.media.volume}" aria-label="Volume">
        <button class="player-btn player-queue-btn" type="button" data-player="queue" title="Playlist">
          ${icon('list', 15)}<span class="player-count" data-player-count>0</span>
        </button>
        <button class="player-btn" type="button" data-player="close" title="Stop and close player">${icon('x', 14)}</button>
      </div>
    </div>
    <div class="player-queue" data-player-queue hidden>
      <div class="player-queue-head">
        <span>Playlist</span>
        <button class="player-playlist-pick" type="button" data-player="pick" title="Choose a playlist">
          <span data-player-playlist>No playlist</span>
          ${icon('chevronDown', 12)}
        </button>
        <span class="player-queue-meta" data-player-queue-meta></span>
      </div>
      <div class="player-queue-list" data-player-queue-list></div>
    </div>`;

  ui = {
    art: bar.querySelector('[data-player-art]'),
    name: bar.querySelector('[data-player-name]'),
    sub: bar.querySelector('[data-player-sub]'),
    toggle: bar.querySelector('[data-player="toggle"]'),
    loop: bar.querySelector('[data-player="loop"]'),
    mute: bar.querySelector('[data-player="mute"]'),
    volume: bar.querySelector('[data-player-volume]'),
    range: bar.querySelector('[data-player-range]'),
    fill: bar.querySelector('[data-player-fill]'),
    current: bar.querySelector('[data-player-current]'),
    total: bar.querySelector('[data-player-total]'),
    count: bar.querySelector('[data-player-count]'),
    queueBtn: bar.querySelector('[data-player="queue"]'),
    queue: bar.querySelector('[data-player-queue]'),
    queueList: bar.querySelector('[data-player-queue-list]'),
    queueMeta: bar.querySelector('[data-player-queue-meta]'),
    playlistPick: bar.querySelector('[data-player="pick"]'),
    playlistName: bar.querySelector('[data-player-playlist]'),
  };

  engine = document.createElement('video');
  engine.className = 'media-engine';
  engine.preload = 'metadata';
  engine.playsInline = true;
  engine.crossOrigin = 'anonymous';
  document.body.append(engine);

  engine.addEventListener('loadedmetadata', () => {
    if (pendingSeek != null) {
      const maxTime = Number.isFinite(engine.duration)
        ? Math.max(0, engine.duration - 0.05)
        : pendingSeek;
      engine.currentTime = Math.min(pendingSeek, maxTime);
      pendingSeek = null;
    }
    setDuration(engine.duration);
    paintSeek(duration ? engine.currentTime / duration : 0, engine.currentTime);
    renderBar();
    notifyPlayback();
  });
  engine.addEventListener('durationchange', () => {
    setDuration(engine.duration);
    notifyPlayback();
  });
  engine.addEventListener('timeupdate', () => {
    if (!duration) setDuration(engine.duration);
    paintSeek(duration ? engine.currentTime / duration : 0, engine.currentTime);
    notifyPlayback();
  });
  engine.addEventListener('play', () => {
    state.media.playing = true;
    updatePlayButton();
    notifyPlayback();
    startPulse();
  });
  engine.addEventListener('pause', () => {
    state.media.playing = false;
    updatePlayButton();
    notifyPlayback();
    stopPulse();
  });
  engine.addEventListener('ended', () => {
    state.media.playing = false;
    updatePlayButton();
    notifyPlayback();
    stopPulse();
    if (state.media.loop) {
      engine.currentTime = 0;
      engine.play().catch(() => {});
      return;
    }
    if (state.media.index < state.media.queue.length - 1) {
      playIndex(state.media.index + 1, { autoplay: true });
    }
  });
  engine.addEventListener('volumechange', () => {
    state.media.volume = engine.muted ? state.media.volume : engine.volume;
    state.media.muted = engine.muted;
    updateMuteButton();
    if (!engine.paused && !engine.ended) {
      if (engine.muted || engine.volume === 0) stopPulse();
      else startPulse();
    }
    scheduleSave();
  });
  engine.addEventListener('error', () => {
    if (suppressError || !current()) return;
    state.media.playing = false;
    updatePlayButton();
    stopPulse();
    if (userInitiated) {
      const item = current();
      toast(`Can't play “${item.name}” — the format may not be supported.`, { type: 'error' });
    }
  });

  bar.addEventListener('click', (event) => {
    const queueItem = event.target.closest('[data-queue-index]');
    const remove = event.target.closest('[data-queue-remove]');
    if (remove) {
      event.stopPropagation();
      removeAt(Number(remove.dataset.queueRemove));
      return;
    }
    if (queueItem) {
      const index = Number(queueItem.dataset.queueIndex);
      queueOpen = false;
      playIndex(index, { autoplay: true });
      return;
    }

    const button = event.target.closest('[data-player]');
    if (!button) return;
    const action = button.dataset.player;
    if (action === 'toggle') togglePlay();
    else if (action === 'prev') step(-1, true);
    else if (action === 'next') step(1, true);
    else if (action === 'loop') setLoop();
    else if (action === 'mute') {
      engine.muted = !engine.muted;
      updateMuteButton();
    } else if (action === 'queue') {
      if (queueOpen) {
        queueOpen = false;
        updateQueue();
      } else {
        showQueue();
      }
    } else if (action === 'pick') {
      showPlaylistPicker(button);
    } else if (action === 'locate') {
      locatePlayingTrack();
    } else if (action === 'close') {
      stopPlayback();
    }
  });

  ui.range.addEventListener('input', () => {
    seeking = true;
    if (!duration) return;
    const frac = Number(ui.range.value) / 1000;
    engine.currentTime = frac * duration;
    paintSeek(frac, frac * duration);
  });
  ui.range.addEventListener('change', () => {
    seeking = false;
  });
  ui.range.addEventListener('pointerup', () => {
    seeking = false;
  });

  ui.volume.addEventListener('input', () => {
    const value = clamp(Number(ui.volume.value) || 0, 0, 1);
    state.media.volume = value;
    engine.volume = value;
    if (value > 0 && engine.muted) engine.muted = false;
    updateMuteButton();
  });

  document.addEventListener('pointerdown', (event) => {
    if (!queueOpen || bar.contains(event.target) || event.target.closest?.('.menu-layer')) return;
    queueOpen = false;
    updateQueue();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && queueOpen) {
      queueOpen = false;
      updateQueue();
    }
  });

  engine.volume = state.media.volume;
  engine.muted = state.media.muted;
  applySoundVisualSettings();

  if (state.media.queue.length) {
    if (state.media.index < 0) state.media.index = 0;
    playIndex(state.media.index, { autoplay: false, user: false });
  } else {
    bar.hidden = true;
    renderBar();
  }
}
