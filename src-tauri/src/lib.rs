mod archive;
mod code;
mod concat;
mod disk;
mod export;
mod extract;
mod fonts;
mod fsops;
mod gitinfo;
mod iso;
mod legacy;
mod md;
mod media;
mod mesh;
mod network;
mod pages;
mod paths;
mod render;
mod search;
mod settings;
mod shellmenu;
mod terminal;
mod threemf;
mod thumbs;
mod update;
mod viz;
mod vizcache;

use serde::Serialize;
use std::borrow::Cow;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};

pub struct AppState {
    pub data_dir: PathBuf,
    pub thumb_dir: PathBuf,
    pub portable: bool,
    pub scan_gen: Arc<AtomicU64>,
    pub watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub viz_watcher: Mutex<Option<notify::RecommendedWatcher>>,
    pub pending_path: Mutex<Option<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub home: String,
    pub platform: String,
    pub sep: String,
    pub portable: bool,
    pub data_dir: String,
    pub cache_dir: String,
    pub version: String,
}

#[tauri::command]
fn app_info(state: tauri::State<'_, AppState>) -> AppInfo {
    AppInfo {
        home: paths::text(&paths::home()),
        platform: std::env::consts::OS.to_string(),
        sep: std::path::MAIN_SEPARATOR.to_string(),
        portable: state.portable,
        data_dir: paths::text(&state.data_dir),
        cache_dir: paths::text(&state.thumb_dir),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn portable_root() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("ALTFE_DATA_DIR") {
        return Some(PathBuf::from(dir));
    }
    let marker = exe_dir().join("portable.txt");
    if marker.is_file() {
        return Some(exe_dir().join("data"));
    }
    None
}

fn launch_path_from<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let args: Vec<String> = args
        .into_iter()
        .map(|arg| arg.as_ref().to_string())
        .collect();
    let mut index = 0;
    while index < args.len() {
        let arg = &args[index];
        let value = if let Some(rest) = arg.strip_prefix("--path=") {
            Some(rest.to_string())
        } else if arg == "--path" {
            index += 1;
            args.get(index).cloned()
        } else {
            None
        };
        if let Some(value) = value {
            let path = value.trim().trim_matches('"').to_string();
            if !path.is_empty() && std::path::Path::new(&path).is_dir() {
                return Some(path);
            }
        }
        index += 1;
    }
    None
}

fn focus_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn forward_launch_path(app: &tauri::AppHandle, path: String) {
    if let Some(state) = app.try_state::<AppState>() {
        if let Ok(mut pending) = state.pending_path.lock() {
            *pending = Some(path.clone());
        }
    }
    let _ = app.emit("open-path", path);
    focus_main_window(app);
}

#[tauri::command]
fn open_window_menu(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::{HWND, LPARAM, RECT, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{
            GetSystemMenu, GetWindowRect, PostMessageW, SetForegroundWindow, TrackPopupMenu,
            TPM_LEFTALIGN, TPM_TOPALIGN, WM_NULL,
        };
        let hwnd = window.hwnd().map_err(|error| error.to_string())?.0 as isize;
        app.run_on_main_thread(move || {
            let hwnd = HWND(hwnd as *mut _);
            unsafe {
                let menu = GetSystemMenu(hwnd, false);
                if menu.is_invalid() {
                    return;
                }
                let mut rect = RECT::default();
                if GetWindowRect(hwnd, &mut rect).is_err() {
                    return;
                }
                let _ = SetForegroundWindow(hwnd);
                let _ = TrackPopupMenu(
                    menu,
                    TPM_LEFTALIGN | TPM_TOPALIGN,
                    rect.left + 8,
                    rect.top + 8,
                    None,
                    hwnd,
                    None,
                );
                let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
            }
        })
        .map_err(|error| error.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = (app, window);
        Err("The window menu is only available on Windows".into())
    }
}

#[tauri::command]
fn take_launch_path(state: tauri::State<'_, AppState>) -> Option<String> {
    state
        .pending_path
        .lock()
        .ok()
        .and_then(|mut pending| pending.take())
}

#[cfg(windows)]
const EXPLORER_MENU_FOLDER_KEY: &str = r"HKCU\Software\Classes\Directory\shell\AltFileExplore";
#[cfg(windows)]
const EXPLORER_MENU_BACKDROP_KEY: &str =
    r"HKCU\Software\Classes\Directory\Background\shell\AltFileExplore";

#[cfg(windows)]
fn reg_success(args: &[&str]) -> Result<bool, String> {
    use std::os::windows::process::CommandExt;
    std::process::Command::new("reg")
        .args(args)
        .creation_flags(0x0800_0000)
        .status()
        .map(|status| status.success())
        .map_err(|error| format!("Could not run reg.exe: {error}"))
}

#[cfg(windows)]
fn explorer_menu_registered() -> Result<bool, String> {
    let folder = format!("{EXPLORER_MENU_FOLDER_KEY}\\command");
    let backdrop = format!("{EXPLORER_MENU_BACKDROP_KEY}\\command");
    Ok(reg_success(&["query", &folder, "/ve"])? || reg_success(&["query", &backdrop, "/ve"])?)
}

#[tauri::command]
fn install_explorer_menu() -> Result<String, String> {
    #[cfg(windows)]
    {
        const LABEL: &str = "Explore in AltFile";

        let exe = std::env::current_exe()
            .map_err(|error| format!("Could not locate the app executable: {error}"))?;
        let exe = exe.display().to_string();
        let folder_command = format!("\"{exe}\" --path \"%1\"");
        let backdrop_command = format!("\"{exe}\" --path \"%V\"");

        let add = |args: &[&str]| -> Result<(), String> {
            if reg_success(args)? {
                Ok(())
            } else {
                Err("reg.exe could not write the File Explorer menu".to_string())
            }
        };

        for (verb_key, command) in [
            (EXPLORER_MENU_FOLDER_KEY, folder_command.as_str()),
            (EXPLORER_MENU_BACKDROP_KEY, backdrop_command.as_str()),
        ] {
            let command_key = format!("{verb_key}\\command");
            add(&["add", verb_key, "/ve", "/d", LABEL, "/f"])?;
            add(&["add", verb_key, "/v", "Icon", "/d", &exe, "/f"])?;
            add(&["add", verb_key, "/v", "Position", "/d", "Top", "/f"])?;
            add(&["add", &command_key, "/ve", "/d", command, "/f"])?;
        }

        Ok(LABEL.to_string())
    }
    #[cfg(not(windows))]
    {
        Err("File Explorer integration is only available on Windows".to_string())
    }
}

#[tauri::command]
fn uninstall_explorer_menu() -> Result<(), String> {
    #[cfg(windows)]
    {
        for key in [EXPLORER_MENU_FOLDER_KEY, EXPLORER_MENU_BACKDROP_KEY] {
            reg_success(&["delete", key, "/f"])?;
        }
        if explorer_menu_registered()? {
            Err("The File Explorer menu entries could not be removed".to_string())
        } else {
            Ok(())
        }
    }
    #[cfg(not(windows))]
    {
        Err("File Explorer integration is only available on Windows".to_string())
    }
}

#[tauri::command]
fn explorer_menu_status() -> Result<bool, String> {
    #[cfg(windows)]
    {
        explorer_menu_registered()
    }
    #[cfg(not(windows))]
    {
        Ok(false)
    }
}

fn valid_cache_name(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    matches!(ext, "jpg" | "png") && stem.len() == 64 && stem.bytes().all(|b| b.is_ascii_hexdigit())
}

fn serve_thumbnail<R: tauri::Runtime>(
    ctx: tauri::UriSchemeContext<'_, R>,
    request: tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Cow<'static, [u8]>> {
    use tauri::http::{header, Response, StatusCode};

    let state = ctx.app_handle().state::<AppState>();
    let name = request.uri().path().trim_start_matches('/');

    if !valid_cache_name(name) {
        return Response::builder()
            .status(StatusCode::BAD_REQUEST)
            .body(Cow::Owned(Vec::new()))
            .expect("static response");
    }

    let file = state.thumb_dir.join(name);
    match std::fs::read(&file) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(
                header::CONTENT_TYPE,
                if name.ends_with(".png") { "image/png" } else { "image/jpeg" },
            )
            .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .body(Cow::Owned(bytes))
            .expect("valid thumbnail response"),
        Err(_) => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Cow::Owned(Vec::new()))
            .expect("static response"),
    }
}

pub fn run() {
    update::wait_for_previous();
    update::cleanup();

    let launch_path =
        launch_path_from(std::env::args_os().map(|arg| arg.to_string_lossy().into_owned()));

    #[cfg(windows)]
    {
        if let Some(root) = portable_root() {
            let webview_data = root.join("webview");
            let _ = std::fs::create_dir_all(&webview_data);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", webview_data);
        }
    }

    tauri::Builder::default()
        .manage(terminal::TerminalState::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                window.state::<terminal::TerminalState>().shutdown();
            }
        })
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(path) = launch_path_from(argv) {
                forward_launch_path(app, path);
            } else {
                focus_main_window(app);
            }
        }))
        .plugin(tauri_plugin_drag::init())
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("thumb", serve_thumbnail)
        .register_uri_scheme_protocol("media", media::serve)
        .register_uri_scheme_protocol("font", fonts::serve)
        .register_uri_scheme_protocol("page", pages::serve)
        .setup(move |app| {
            let portable = portable_root();
            let data_dir = match &portable {
                Some(root) => root.clone(),
                None => app
                    .path()
                    .app_data_dir()
                    .unwrap_or_else(|_| exe_dir().join("data")),
            };
            let thumb_dir = if portable.is_some() {
                data_dir.join("thumbnails")
            } else {
                app.path()
                    .app_cache_dir()
                    .unwrap_or_else(|_| data_dir.join("thumbnails"))
                    .join("thumbnails")
            };

            std::fs::create_dir_all(&data_dir)?;
            std::fs::create_dir_all(&thumb_dir)?;

            // The window starts hidden so the saved bounds can be applied
            // before the first paint; always show it, restored or not.
            if let Some(window) = app.get_webview_window("main") {
                settings::restore_window_bounds(&window, &data_dir);
                let _ = window.show();
                let _ = window.set_focus();
            }

            app.manage(AppState {
                data_dir,
                thumb_dir: thumb_dir.clone(),
                portable: portable.is_some(),
                scan_gen: Arc::new(AtomicU64::new(0)),
                watcher: Mutex::new(None),
                viz_watcher: Mutex::new(None),
                pending_path: Mutex::new(launch_path),
            });

            std::thread::spawn(move || {
                thumbs::prune(&thumb_dir, 512 * 1024 * 1024);
            });
            #[cfg(windows)]
            fsops::watch_drives(app.handle().clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            fsops::list_dir,
            fsops::folder_vcs,
            fsops::folder_counts,
            fsops::folder_size,
            fsops::folder_media,
            archive::archive_summary,
            disk::disk_summary,
            extract::archive_extract,
            iso::iso_info,
            fsops::list_places,
            fsops::recycle_bin_info,
            fsops::recycle_bin_open,
            fsops::empty_recycle_bin,
            network::network_places,
            network::network_computers,
            network::cross_device_places,
            fsops::open_path,
            fsops::open_url,
            fsops::reveal_path,
            fsops::copy_text,
            fsops::file_info,
            mesh::mesh_bounds,
            mesh::mesh_geometry,
            fsops::text_preview,
            code::code_summary,
            fsops::copy_paths,
            fsops::delete_paths,
            concat::concat_available,
            concat::concat_media,
            fsops::create_folder,
            fsops::rename_path,
            fsops::watch_directory,
            shellmenu::shell_menu_items,
            shellmenu::shell_menu_invoke,
            thumbs::thumbnail,
            thumbs::thumbnail_cache_stats,
            thumbs::clear_thumbnail_cache,
            viz::viz_scan,
            viz::cancel_scan,
            viz::viz_watch,
            vizcache::viz_cache_get,
            vizcache::viz_cache_put,
            search::search_files,
            search::filter_names,
            settings::load_settings,
            settings::save_settings,
            export::save_png,
            export::save_bytes,
            take_launch_path,
            open_window_menu,
            install_explorer_menu,
            uninstall_explorer_menu,
            explorer_menu_status,
            terminal::terminal_shells,
            terminal::terminal_start,
            terminal::terminal_read,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            update::install_update
        ])
        .run(tauri::generate_context!())
        .expect("error while running Alt File Explorer");
}
