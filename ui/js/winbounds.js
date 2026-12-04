import { state, scheduleSave } from './state.js';

let win = null;
let timer = 0;

function debouncedCapture() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    captureWindowBounds();
  }, 400);
}

export function startWindowBoundsTracking() {
  const winApi = globalThis.__TAURI__?.window;
  win = winApi?.getCurrentWindow?.() || winApi?.getCurrent?.() || null;
  if (!win) return;
  Promise.resolve(win.onMoved?.(debouncedCapture)).catch(() => {});
  Promise.resolve(win.onResized?.(debouncedCapture)).catch(() => {});
}

export async function captureWindowBounds() {
  if (!win || !state.reopenLastWindow) return;
  try {
    const [maximized, minimized] = await Promise.all([win.isMaximized(), win.isMinimized()]);
    if (minimized) return;
    if (maximized) {
      if (state.windowBounds?.maximized === true) return;
      state.windowBounds = { ...(state.windowBounds || {}), maximized: true };
      scheduleSave();
      return;
    }
    const [pos, size] = await Promise.all([win.outerPosition(), win.innerSize()]);
    if (!(size.width > 0 && size.height > 0)) return;
    state.windowBounds = {
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      width: Math.round(size.width),
      height: Math.round(size.height),
      maximized: false,
    };
    scheduleSave();
  } catch {
    // Geometry capture is best-effort.
  }
}
