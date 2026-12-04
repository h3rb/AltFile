use crate::AppState;
use serde::Deserialize;
use serde_json::Value;
use std::fs;
use std::path::Path;
use tauri::State;

const MAX_SETTINGS_BYTES: usize = 4 * 1024 * 1024;
const MIN_WINDOW: f64 = 320.0;
const MAX_WINDOW: f64 = 20_000.0;

#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowBounds {
    #[serde(default)]
    pub x: i32,
    #[serde(default)]
    pub y: i32,
    #[serde(default)]
    pub width: f64,
    #[serde(default)]
    pub height: f64,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedSession {
    #[serde(default = "reopen_default")]
    reopen_last_window: bool,
    #[serde(default)]
    window_bounds: Option<WindowBounds>,
}

fn reopen_default() -> bool {
    true
}

fn read_saved_session(data_dir: &Path) -> Option<SavedSession> {
    let text = fs::read_to_string(data_dir.join("settings.json")).ok()?;
    serde_json::from_str(&text).ok()
}

fn usable_size(bounds: &WindowBounds) -> bool {
    (MIN_WINDOW..=MAX_WINDOW).contains(&bounds.width)
        && (MIN_WINDOW..=MAX_WINDOW).contains(&bounds.height)
}

fn on_any_monitor(window: &tauri::WebviewWindow, bounds: &WindowBounds) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    let width = bounds.width as i32;
    let height = bounds.height as i32;
    monitors.iter().any(|monitor| {
        let origin = monitor.position();
        let size = monitor.size();
        let overlap_x =
            (bounds.x + width).min(origin.x + size.width as i32) - bounds.x.max(origin.x);
        let overlap_y =
            (bounds.y + height).min(origin.y + size.height as i32) - bounds.y.max(origin.y);
        overlap_x >= 64 && overlap_y >= 32
    })
}

// Runs before the window is shown; the JS side only ever reads the saved value
// back, so the plain startup read cannot race a settings write.
pub fn restore_window_bounds(window: &tauri::WebviewWindow, data_dir: &Path) {
    let Some(saved) = read_saved_session(data_dir) else {
        return;
    };
    if !saved.reopen_last_window {
        return;
    }
    let Some(bounds) = saved.window_bounds else {
        return;
    };
    if usable_size(&bounds) {
        let _ = window.set_size(tauri::PhysicalSize::new(bounds.width, bounds.height));
        if on_any_monitor(window, &bounds) {
            let _ = window.set_position(tauri::PhysicalPosition::new(bounds.x, bounds.y));
        } else {
            let _ = window.center();
        }
    }
    if bounds.maximized {
        let _ = window.maximize();
    }
}

#[tauri::command]
pub fn load_settings(state: State<'_, AppState>) -> Option<Value> {
    let path = state.data_dir.join("settings.json");
    let meta = fs::metadata(&path).ok()?;
    if meta.len() > MAX_SETTINGS_BYTES as u64 {
        return None;
    }
    let text = fs::read_to_string(&path).ok()?;
    serde_json::from_str(&text).ok()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Value) -> Result<(), String> {
    let text = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Could not serialize settings: {e}"))?;
    if text.len() > MAX_SETTINGS_BYTES {
        return Err("Settings payload is too large".to_string());
    }
    fs::create_dir_all(&state.data_dir)
        .map_err(|e| format!("Could not create data folder: {e}"))?;
    let path = state.data_dir.join("settings.json");
    let tmp = state.data_dir.join("settings.json.tmp");
    fs::write(&tmp, text).map_err(|e| format!("Could not write settings: {e}"))?;
    if fs::rename(&tmp, &path).is_err() {
        let _ = fs::remove_file(&path);
        fs::rename(&tmp, &path).map_err(|e| format!("Could not save settings: {e}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reopen_defaults_to_on_without_the_key() {
        let saved: SavedSession = serde_json::from_str(r#"{"thumbSize":176}"#).unwrap();
        assert!(saved.reopen_last_window);
        assert!(saved.window_bounds.is_none());
    }

    #[test]
    fn reopen_off_is_honored() {
        let saved: SavedSession =
            serde_json::from_str(r#"{"reopenLastWindow":false}"#).unwrap();
        assert!(!saved.reopen_last_window);
    }

    #[test]
    fn window_bounds_parse_as_camel_case() {
        let saved: SavedSession = serde_json::from_str(
            r#"{"reopenLastWindow":true,"windowBounds":{"x":120,"y":80,"width":1440,"height":900,"maximized":true}}"#,
        )
        .unwrap();
        let bounds = saved.window_bounds.unwrap();
        assert_eq!((bounds.x, bounds.y), (120, 80));
        assert!((bounds.width - 1440.0).abs() < f64::EPSILON);
        assert!((bounds.height - 900.0).abs() < f64::EPSILON);
        assert!(bounds.maximized);
    }

    #[test]
    fn implausible_sizes_are_rejected() {
        let tiny = WindowBounds {
            x: 0,
            y: 0,
            width: 10.0,
            height: 10.0,
            maximized: false,
        };
        let huge = WindowBounds {
            x: 0,
            y: 0,
            width: 1e9,
            height: 800.0,
            maximized: false,
        };
        let normal = WindowBounds {
            x: -1200,
            y: 40,
            width: 1380.0,
            height: 880.0,
            maximized: false,
        };
        assert!(!usable_size(&tiny));
        assert!(!usable_size(&huge));
        assert!(usable_size(&normal));
    }
}
