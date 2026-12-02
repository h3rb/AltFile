use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellMenuItem {
    pub id: u32,
    pub label: String,
    pub disabled: bool,
    pub checked: bool,
    pub separator: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<ShellMenuItem>>,
}

#[cfg(windows)]
pub(crate) mod win {
    use super::ShellMenuItem;
    use base64::Engine as _;
    use image::ImageEncoder as _;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use windows::core::{w, HSTRING, Interface, PCSTR, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, POINT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDIBits, GetObjectW,
        SelectObject, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP,
        HGDIOBJ,
    };
    use windows::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, IBindCtx, COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Controls::{
        DRAWITEMSTRUCT, MEASUREITEMSTRUCT, ODA_DRAWENTIRE, ODS_DISABLED, ODS_FLAGS, ODT_MENU,
    };
    use windows::Win32::UI::Shell::{
        BHID_SFUIObject, IContextMenu, IContextMenu3, IShellItem, SHCreateItemFromParsingName,
        CMF_EXPLORE, CMF_NORMAL, CMINVOKECOMMANDINFO, CMINVOKECOMMANDINFOEX,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreatePopupMenu, CreateWindowExW, DestroyMenu, DestroyWindow, GetMenuItemCount,
        GetMenuItemInfoW, GetSystemMetrics, HMENU, MENUITEMINFOW, MFS_CHECKED,
        MFS_DISABLED, MFT_OWNERDRAW, MFT_SEPARATOR, MIIM_BITMAP, MIIM_DATA, MIIM_FTYPE, MIIM_ID,
        MIIM_STATE,
        DispatchMessageW, MSG, MIIM_STRING, MIIM_SUBMENU, PM_REMOVE, PeekMessageW, SM_CXSMICON,
        SW_SHOWNORMAL, TranslateMessage, WINDOW_EX_STYLE, WM_DRAWITEM, WM_INITMENUPOPUP,
        WM_MEASUREITEM, WM_QUIT, WS_POPUP,
    };

    const CMD_FIRST: u32 = 1;
    const CMD_LAST: u32 = 0x7fff;
    const MAX_DEPTH: u32 = 4;
    const CMIC_MASK_UNICODE: u32 = 0x0000_4000;
    const ICON_CACHE_LIMIT: usize = 512;

    unsafe fn popup_pending(menu: HMENU) -> bool {
        if GetMenuItemCount(Some(menu)) != 1 {
            return false;
        }
        let mut buffer = [0u16; 256];
        let mut info = MENUITEMINFOW {
            cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
            fMask: MIIM_FTYPE | MIIM_STATE | MIIM_STRING,
            dwTypeData: PWSTR(buffer.as_mut_ptr()),
            cch: buffer.len() as u32,
            ..Default::default()
        };
        if GetMenuItemInfoW(menu, 0, true, &mut info).is_err()
            || info.fType.contains(MFT_SEPARATOR)
            || info.fState.0 & MFS_DISABLED.0 == 0
        {
            return false;
        }
        let label =
            String::from_utf16_lossy(&buffer[..(info.cch as usize).min(buffer.len())]).to_lowercase();
        label.contains("retriev") || label.ends_with("...") || label.ends_with('\u{2026}')
    }

    pub(crate) struct ComGuard(bool);

    impl ComGuard {
        pub(crate) fn init() -> Self {
            let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
            ComGuard(hr.is_ok())
        }

        pub(crate) fn active(&self) -> bool {
            self.0
        }
    }

    impl Drop for ComGuard {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    struct MenuGuard(HMENU);

    impl Drop for MenuGuard {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyMenu(self.0);
            }
        }
    }

    fn context_menu(path: &str) -> Result<IContextMenu, String> {
        let native = path.replace('/', "\\");
        let item: IShellItem =
            unsafe { SHCreateItemFromParsingName(&HSTRING::from(&native), None::<&IBindCtx>) }
                .map_err(|e| format!("Cannot open {path}: {e}"))?;
        unsafe { item.BindToHandler(None::<&IBindCtx>, &BHID_SFUIObject) }
            .map_err(|e| format!("No system menu for {path}: {e}"))
    }

    fn shared_menu(path: &str) -> Result<(IContextMenu, MenuGuard), String> {
        let ctx = context_menu(path)?;
        let handle =
            unsafe { CreatePopupMenu() }.map_err(|e| format!("Cannot create menu: {e}"))?;
        let guard = MenuGuard(handle);
        unsafe {
            ctx.QueryContextMenu(handle, 0, CMD_FIRST, CMD_LAST, CMF_NORMAL | CMF_EXPLORE)
                .ok()
                .map_err(|e| format!("Cannot read system menu: {e}"))?;
        }
        Ok((ctx, guard))
    }

    fn clean_label(raw: &str) -> String {
        raw.split('\t')
            .next()
            .unwrap_or("")
            .replace('&', "")
            .trim()
            .to_string()
    }

    struct HiddenWindow(HWND);

    impl HiddenWindow {
        fn create() -> Option<Self> {
            unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    w!("STATIC"),
                    w!("AltFileMenuHost"),
                    WS_POPUP,
                    0,
                    0,
                    0,
                    0,
                    None,
                    None,
                    None,
                    None,
                )
                .ok()
                .map(Self)
            }
        }
    }

    impl Drop for HiddenWindow {
        fn drop(&mut self) {
            unsafe {
                let _ = DestroyWindow(self.0);
            }
        }
    }

    fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
        static CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();
        CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    // The shell draws owner-drawn menu items into the DC we hand it; capture just
    // the icon cell and key the menu background out to transparency.
    unsafe fn capture_icon(
        ctx: &IContextMenu3,
        hwnd: HWND,
        menu: HMENU,
        id: u32,
        item_data: usize,
        disabled: bool,
    ) -> Option<String> {
        let size = GetSystemMetrics(SM_CXSMICON).clamp(16, 48) as u32;
        let pad = (size / 4).max(2);
        let width = size + pad * 2;
        let height = size + pad * 2;
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width as i32,
                biHeight: -(height as i32),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let dib = CreateDIBSection(None, &bmi, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let mem = CreateCompatibleDC(None);
        let old = SelectObject(mem, dib.into());
        std::ptr::write_bytes(bits as *mut u8, 0, (width * height * 4) as usize);

        let mut measure = MEASUREITEMSTRUCT {
            CtlType: ODT_MENU,
            CtlID: 0,
            itemID: id,
            itemWidth: 0,
            itemHeight: 0,
            itemData: item_data,
        };
        let _ = ctx.HandleMenuMsg2(
            WM_MEASUREITEM,
            WPARAM(menu.0 as usize),
            LPARAM(&mut measure as *mut MEASUREITEMSTRUCT as isize),
            None,
        );

        let mut draw = DRAWITEMSTRUCT {
            CtlType: ODT_MENU,
            CtlID: 0,
            itemID: id,
            itemAction: ODA_DRAWENTIRE,
            itemState: if disabled { ODS_DISABLED } else { ODS_FLAGS(0) },
            hwndItem: hwnd,
            hDC: mem,
            rcItem: RECT {
                left: 0,
                top: 0,
                right: width as i32,
                bottom: height as i32,
            },
            itemData: item_data,
        };
        let drawn = ctx
            .HandleMenuMsg2(
                WM_DRAWITEM,
                WPARAM(menu.0 as usize),
                LPARAM(&mut draw as *mut DRAWITEMSTRUCT as isize),
                None,
            )
            .is_ok();

        SelectObject(mem, old);
        let _ = DeleteDC(mem);

        let png = if drawn {
            let pixels =
                std::slice::from_raw_parts(bits as *const u8, (width * height * 4) as usize);
            png_from_bgra(pixels, width, height)
        } else {
            None
        };
        let _ = DeleteObject(dib.into());
        png
    }

    unsafe fn bitmap_png(bitmap: HBITMAP) -> Option<String> {
        let raw = (bitmap.0 as usize) & 0xFFFF_FFFF;
        if raw == 0 || raw == 0xFFFF_FFFF {
            return None;
        }
        let bitmap = HBITMAP(raw as *mut c_void);
        let mut info = BITMAP::default();
        let got = GetObjectW(
            HGDIOBJ(bitmap.0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut info as *mut BITMAP as *mut c_void),
        );
        if got == 0 {
            return None;
        }
        let width = info.bmWidth;
        let height = info.bmHeight;
        if width <= 0 || height == 0 || width > 256 || height.unsigned_abs() > 256 {
            return None;
        }
        let (width, height) = (width as u32, height.unsigned_abs());
        let mut buffer = vec![0u8; (width * height * 4) as usize];
        if info.bmBitsPixel == 32 && !info.bmBits.is_null() {
            // DIB-section pixel data; GetDIBits fails when the extension keeps the
            // bitmap selected into its own memory DC.
            let stride = (info.bmWidthBytes as usize).max((width * 4) as usize);
            let src = info.bmBits as *const u8;
            for y in 0..height as usize {
                let sy = if info.bmHeight < 0 { y } else { height as usize - 1 - y };
                let row = std::slice::from_raw_parts(src.add(sy * stride), (width * 4) as usize);
                buffer[y * (width as usize) * 4..(y + 1) * (width as usize) * 4].copy_from_slice(row);
            }
        } else {
            let mut bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width as i32,
                    biHeight: -(height as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mem = CreateCompatibleDC(None);
            let lines = GetDIBits(
                mem,
                bitmap,
                0,
                height,
                Some(buffer.as_mut_ptr() as *mut c_void),
                &mut bmi,
                DIB_RGB_COLORS,
            );
            let _ = DeleteDC(mem);
            if lines == 0 {
                return None;
            }
        }
        if buffer.chunks_exact(4).any(|pixel| pixel[3] != 0) {
            png_cropped_alpha(&buffer, width, height)
        } else {
            png_from_bgra(&buffer, width, height)
        }
    }

    fn encode_png(image: &image::RgbaImage) -> Option<String> {
        let mut png = Vec::new();
        image::codecs::png::PngEncoder::new(&mut png)
            .write_image(
                image.as_raw(),
                image.width(),
                image.height(),
                image::ExtendedColorType::Rgba8,
            )
            .ok()?;
        Some(base64::engine::general_purpose::STANDARD.encode(png))
    }

    fn png_cropped_alpha(pixels: &[u8], width: u32, height: u32) -> Option<String> {
        let at = |x: u32, y: u32| ((y * width + x) * 4) as usize;
        let (mut min_x, mut min_y) = (width, height);
        let (mut max_x, mut max_y) = (0u32, 0u32);
        for y in 0..height {
            for x in 0..width {
                if pixels[at(x, y) + 3] > 0 {
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
        if max_x < min_x || max_y < min_y {
            return None;
        }
        let x0 = min_x.saturating_sub(1);
        let y0 = min_y.saturating_sub(1);
        let x1 = (max_x + 1).min(width - 1);
        let y1 = (max_y + 1).min(height - 1);
        let crop_w = x1 - x0 + 1;
        let crop_h = y1 - y0 + 1;
        let mut out = image::RgbaImage::new(crop_w, crop_h);
        for y in 0..crop_h {
            for x in 0..crop_w {
                let i = at(x0 + x, y0 + y);
                out.put_pixel(
                    x,
                    y,
                    image::Rgba([pixels[i + 2], pixels[i + 1], pixels[i], pixels[i + 3]]),
                );
            }
        }
        encode_png(&out)
    }

    fn png_from_bgra(pixels: &[u8], width: u32, height: u32) -> Option<String> {
        let at = |x: u32, y: u32| ((y * width + x) * 4) as usize;
        let corner = at(0, 0);
        let bg = [pixels[corner + 2], pixels[corner + 1], pixels[corner]];
        let mut alpha = vec![0u8; (width * height) as usize];
        let (mut min_x, mut min_y) = (width, height);
        let (mut max_x, mut max_y) = (0u32, 0u32);
        for y in 0..height {
            for x in 0..width {
                let i = at(x, y);
                let dist = (pixels[i + 2] as i32 - bg[0] as i32)
                    .abs()
                    .max((pixels[i + 1] as i32 - bg[1] as i32).abs())
                    .max((pixels[i] as i32 - bg[2] as i32).abs());
                if dist > 8 {
                    alpha[(y * width + x) as usize] = ((dist - 8) * 255 / 48).min(255) as u8;
                    min_x = min_x.min(x);
                    min_y = min_y.min(y);
                    max_x = max_x.max(x);
                    max_y = max_y.max(y);
                }
            }
        }
        if max_x < min_x || max_y < min_y {
            return None;
        }
        let x0 = min_x.saturating_sub(1);
        let y0 = min_y.saturating_sub(1);
        let x1 = (max_x + 1).min(width - 1);
        let y1 = (max_y + 1).min(height - 1);
        let crop_w = x1 - x0 + 1;
        let crop_h = y1 - y0 + 1;
        let mut out = image::RgbaImage::new(crop_w, crop_h);
        for y in 0..crop_h {
            for x in 0..crop_w {
                let sx = x0 + x;
                let sy = y0 + y;
                let i = at(sx, sy);
                let a = alpha[(sy * width + sx) as usize];
                out.put_pixel(x, y, image::Rgba([pixels[i + 2], pixels[i + 1], pixels[i], a]));
            }
        }
        encode_png(&out)
    }

    struct Reader<'a> {
        ctx: Option<&'a IContextMenu3>,
        hwnd: Option<HWND>,
        path_key: String,
    }

    impl Reader<'_> {
        fn icon_for(&self, menu: HMENU, info: &MENUITEMINFOW, disabled: bool) -> Option<String> {
            let id = info.wID;
            let key = format!("{}\u{1}{id}\u{1}{}", self.path_key, info.dwItemData);
            if let Ok(cache) = icon_cache().lock() {
                if let Some(cached) = cache.get(&key) {
                    return cached.clone();
                }
            }
            // GDI handles are 32-bit table entries and the shell stores them
            // sign-extended when the high bit is set.
            let handle = (info.hbmpItem.0 as usize) & 0xFFFF_FFFF;
            let png = if handle > 0x10000 {
                unsafe { bitmap_png(HBITMAP(handle as *mut c_void)) }
            } else if info.fType.contains(MFT_OWNERDRAW) {
                match (self.ctx, self.hwnd) {
                    (Some(ctx), Some(hwnd)) => unsafe {
                        capture_icon(ctx, hwnd, menu, id, info.dwItemData, disabled)
                    },
                    _ => None,
                }
            } else {
                None
            };
            if let Some(png) = &png {
                if let Ok(mut cache) = icon_cache().lock() {
                    if cache.len() >= ICON_CACHE_LIMIT {
                        cache.clear();
                    }
                    cache.insert(key, Some(png.clone()));
                }
            }
            png
        }

        fn read(&self, menu: HMENU, depth: u32, position: u16) -> Vec<ShellMenuItem> {
            if let Some(ctx) = self.ctx {
                // The shell fills lazy submenus ("Open with", "Send to") and
                // populates extension icons only when the popup is initialized;
                // lParam carries the submenu's index within its parent menu.
                let _ = unsafe {
                    ctx.HandleMenuMsg2(
                        WM_INITMENUPOPUP,
                        WPARAM(menu.0 as usize),
                        LPARAM(position as isize),
                        None,
                    )
                };
                // Some popups (the library list) are built on a worker thread and
                // only swap out their "Retrieving..." placeholder once the menu
                // host pumps messages; entries can keep arriving after that, so
                // wait until the item count settles.
                if unsafe { popup_pending(menu) } {
                    let deadline =
                        std::time::Instant::now() + std::time::Duration::from_millis(1000);
                    let mut last_count = usize::MAX;
                    let mut stable = 0;
                    while std::time::Instant::now() < deadline {
                        unsafe {
                            let mut msg = MSG::default();
                            while PeekMessageW(&mut msg, None, 0, 0, PM_REMOVE).as_bool() {
                                if msg.message == WM_QUIT {
                                    break;
                                }
                                let _ = TranslateMessage(&msg);
                                DispatchMessageW(&msg);
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(15));
                        let count = unsafe { GetMenuItemCount(Some(menu)) } as usize;
                        if unsafe { popup_pending(menu) } || count != last_count {
                            stable = 0;
                            last_count = count;
                        } else {
                            stable += 1;
                            if stable >= 6 {
                                break;
                            }
                        }
                    }
                }
            }
            // Count after initialization: pumped popups gain entries while settling.
            let count = unsafe { GetMenuItemCount(Some(menu)) };
            let mut out: Vec<ShellMenuItem> = Vec::new();
            for index in 0..count {
                let mut buffer = [0u16; 512];
                let mut info = MENUITEMINFOW {
                    cbSize: std::mem::size_of::<MENUITEMINFOW>() as u32,
                    fMask: MIIM_FTYPE
                        | MIIM_ID
                        | MIIM_STATE
                        | MIIM_STRING
                        | MIIM_SUBMENU
                        | MIIM_BITMAP
                        | MIIM_DATA,
                    dwTypeData: PWSTR(buffer.as_mut_ptr()),
                    cch: buffer.len() as u32,
                    ..Default::default()
                };
                if unsafe { GetMenuItemInfoW(menu, index as u32, true, &mut info) }.is_err() {
                    continue;
                }
                if info.fType.contains(MFT_SEPARATOR) {
                    if out.last().is_some_and(|item| !item.separator) {
                        out.push(ShellMenuItem {
                            id: 0,
                            label: String::new(),
                            disabled: false,
                            checked: false,
                            separator: true,
                            icon: None,
                            children: None,
                        });
                    }
                    continue;
                }
                let len = (info.cch as usize).min(buffer.len());
                let label = clean_label(&String::from_utf16_lossy(&buffer[..len]));
                if label.is_empty() {
                    continue;
                }
                let disabled = info.fState.0 & MFS_DISABLED.0 != 0;
                let checked = info.fState.contains(MFS_CHECKED);
                let has_children = !info.hSubMenu.is_invalid();
                let icon = if has_children || info.wID != 0 {
                    self.icon_for(menu, &info, disabled)
                } else {
                    None
                };
                if has_children && depth < MAX_DEPTH {
                    let children = self.read(info.hSubMenu, depth + 1, index as u16);
                    if children.is_empty() {
                        continue;
                    }
                    out.push(ShellMenuItem {
                        id: 0,
                        label,
                        disabled,
                        checked: false,
                        separator: false,
                        icon,
                        children: Some(children),
                    });
                } else if !has_children && info.wID != 0 {
                    out.push(ShellMenuItem {
                        id: info.wID,
                        label,
                        disabled,
                        checked,
                        separator: false,
                        icon,
                        children: None,
                    });
                }
            }
            while out.last().is_some_and(|item| item.separator) {
                out.pop();
            }
            out
        }
    }

    pub fn items(path: &str) -> Result<Vec<ShellMenuItem>, String> {
        let _com = ComGuard::init();
        let (ctx, menu) = shared_menu(path)?;
        let ctx3 = ctx.cast::<IContextMenu3>().ok();
        let window = HiddenWindow::create();
        let reader = Reader {
            ctx: ctx3.as_ref(),
            hwnd: window.as_ref().map(|window| window.0),
            path_key: path.to_lowercase(),
        };
        Ok(reader.read(menu.0, 0, u16::MAX))
    }

    pub fn invoke(path: &str, id: u32, hwnd: HWND) -> Result<(), String> {
        let offset = id
            .checked_sub(CMD_FIRST)
            .ok_or_else(|| "Invalid system menu command".to_string())?;
        let _com = ComGuard::init();
        let (ctx, _menu) = shared_menu(path)?;
        let info = CMINVOKECOMMANDINFOEX {
            cbSize: std::mem::size_of::<CMINVOKECOMMANDINFOEX>() as u32,
            fMask: CMIC_MASK_UNICODE,
            hwnd,
            lpVerb: PCSTR(offset as usize as *const u8),
            lpVerbW: PCWSTR(offset as usize as *const u16),
            nShow: SW_SHOWNORMAL.0,
            ptInvoke: POINT::default(),
            ..Default::default()
        };
        unsafe {
            ctx.InvokeCommand(&info as *const CMINVOKECOMMANDINFOEX as *const CMINVOKECOMMANDINFO)
        }
        .map_err(|e| format!("System menu command failed: {e}"))
    }
}

#[tauri::command]
pub fn shell_menu_items(path: String) -> Result<Vec<ShellMenuItem>, String> {
    #[cfg(windows)]
    {
        win::items(&path)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("The system menu is only available on Windows".into())
    }
}

#[tauri::command]
pub fn shell_menu_invoke(
    window: tauri::WebviewWindow,
    path: String,
    id: u32,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().unwrap_or_default();
        win::invoke(&path, id, hwnd)
    }
    #[cfg(not(windows))]
    {
        let _ = (window, path, id);
        Err("The system menu is only available on Windows".into())
    }
}

