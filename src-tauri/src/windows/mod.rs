//! Windows helpers that are not Riot-specific.
//!
//! Riot policy (which images to stop, when a switch is allowed to proceed)
//! lives with its callers — see `crate::riot`.

pub mod process;
pub(crate) mod tray_click;

#[derive(Clone, Copy, Debug)]
pub(crate) struct MonitorArea {
    pub handle: isize,
    pub work_area: tauri::PhysicalRect<i32, u32>,
    pub scale_factor: f64,
}

/// Live cursor position in virtual-screen physical pixels.
pub(crate) fn cursor_position() -> Option<tauri::PhysicalPosition<f64>> {
    use windows_sys::Win32::{Foundation::POINT, UI::WindowsAndMessaging::GetCursorPos};
    let mut point = POINT::default();
    // SAFETY: `point` is a valid out-parameter on the stack.
    (unsafe { GetCursorPos(&mut point) } != 0)
        .then(|| tauri::PhysicalPosition::new(f64::from(point.x), f64::from(point.y)))
}

/// Work area and DPI scale of the monitor containing or nearest `(x, y)`.
/// Uses `MONITOR_DEFAULTTONEAREST` so clicks on a secondary monitor's edge
/// pixels (e.g. an auto-hide taskbar at the bottom border) never return `None`
/// or bounce back to the primary monitor.
pub(crate) fn monitor_for_point(x: i32, y: i32) -> Option<MonitorArea> {
    use windows_sys::Win32::{
        Foundation::POINT,
        Graphics::Gdi::{GetMonitorInfoW, MonitorFromPoint, MONITORINFO, MONITOR_DEFAULTTONEAREST},
        UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI},
    };
    // SAFETY: `MonitorFromPoint` and `GetMonitorInfoW` operate on stack structs
    // with `cbSize` initialized; `GetDpiForMonitor` falls back to 96 DPI on error.
    unsafe {
        let hmon = MonitorFromPoint(POINT { x, y }, MONITOR_DEFAULTTONEAREST);
        if hmon.is_null() {
            return None;
        }
        let mut info: MONITORINFO = std::mem::zeroed();
        info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
        if GetMonitorInfoW(hmon, &mut info) == 0 {
            return None;
        }
        let mut dpi_x = 96u32;
        let mut dpi_y = 96u32;
        let scale_factor = if GetDpiForMonitor(hmon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y) == 0
            && dpi_x > 0
        {
            f64::from(dpi_x) / 96.0
        } else {
            1.0
        };
        let work = info.rcWork;
        let width = (work.right - work.left).max(0) as u32;
        let height = (work.bottom - work.top).max(0) as u32;
        Some(MonitorArea {
            handle: hmon as isize,
            work_area: tauri::PhysicalRect {
                position: tauri::PhysicalPosition::new(work.left, work.top),
                size: tauri::PhysicalSize::new(width, height),
            },
            scale_factor,
        })
    }
}

/// Monitor handle currently hosting `window`.
pub(crate) fn monitor_for_window(window: &tauri::WebviewWindow) -> Option<isize> {
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONEAREST};
    let hwnd = window.hwnd().ok()?.0 as _;
    // SAFETY: `hwnd` is a live window handle.
    let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) };
    (!hmon.is_null()).then_some(hmon as isize)
}

/// Converts a borderless popup HWND into a true Win32 tool popup (`WS_POPUP` +
/// `WS_EX_TOOLWINDOW`, without `WS_EX_APPWINDOW` or overlapped frame bits) so
/// Windows and tiling window managers (like LeopardWM / GlazeWM / Komorebi)
/// never tile, center, or workspace-park it off-screen.
pub(crate) fn make_tool_window(window: &tauri::WebviewWindow) {
    let Ok(hwnd) = window.hwnd() else { return };
    make_tool_window_hwnd(hwnd.0 as _);
}

fn make_tool_window_hwnd(hwnd: windows_sys::Win32::Foundation::HWND) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_CAPTION,
        WS_CLIPSIBLINGS, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_MAXIMIZEBOX,
        WS_MINIMIZEBOX, WS_POPUP, WS_SYSMENU, WS_THICKFRAME,
    };
    // SAFETY: `hwnd` is a live top-level popup window owned by this process.
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        let next_style = (style
            & !(WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_THICKFRAME))
            | WS_POPUP
            | WS_CLIPSIBLINGS;
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let next_ex = (ex & !WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW | WS_EX_TOPMOST;
        if next_style != style {
            SetWindowLongPtrW(hwnd, GWL_STYLE, next_style as isize);
        }
        if next_ex != ex {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex as isize);
        }
        if next_style != style || next_ex != ex {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER,
            );
        }
    }
}

/// True when the popup is visible on screen (ignoring windows parked off-screen
/// by external workspace managers).
pub(crate) fn is_popup_visible(window: &tauri::WebviewWindow) -> bool {
    use windows_sys::Win32::{
        Foundation::RECT,
        Graphics::Gdi::{MonitorFromRect, MONITOR_DEFAULTTONULL},
        UI::WindowsAndMessaging::{GetWindowRect, IsWindowVisible},
    };
    let Ok(hwnd) = window.hwnd() else { return false };
    let hwnd = hwnd.0 as _;
    // SAFETY: `hwnd` is a live window handle; `rect` is stack-allocated.
    unsafe {
        if IsWindowVisible(hwnd) == 0 {
            return false;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return false;
        }
        !MonitorFromRect(&rect, MONITOR_DEFAULTTONULL).is_null()
    }
}

/// Places, shows, and focuses a borderless tool popup in physical pixels
/// without going through `tao`'s `set_visible`, which would restore
/// `WS_EX_APPWINDOW` right before `ShowWindow`.
pub(crate) fn show_popup(
    window: &tauri::WebviewWindow,
    bounds: Option<((i32, i32), (i32, i32))>,
) -> tauri::Result<()> {
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{
            MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
            KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC, VK_LMENU, VK_MENU,
        },
        WindowsAndMessaging::{
            BringWindowToTop, SetForegroundWindow, SetWindowPos, ShowWindow, HWND_TOPMOST,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_SHOW,
        },
    };

    let hwnd = window.hwnd()?.0 as _;
    make_tool_window_hwnd(hwnd);
    // SAFETY: `hwnd` belongs to the live popup on this thread. Complete any
    // monitor move (and its WM_DPICHANGED) before applying the final bounds and
    // showing the window topmost.
    unsafe {
        if let Some(((x, y), (width, height))) = bounds {
            if SetWindowPos(hwnd, HWND_TOPMOST, x, y, 0, 0, SWP_NOACTIVATE | SWP_NOSIZE) == 0
                || SetWindowPos(hwnd, HWND_TOPMOST, x, y, width, height, SWP_SHOWWINDOW) == 0
            {
                return Err(tauri::Error::Io(std::io::Error::last_os_error()));
            }
        } else {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            ShowWindow(hwnd, SW_SHOW);
        }

        if SetForegroundWindow(hwnd) == 0 {
            // Same foreground-lock bypass tao's `force_window_active` uses when
            // activated from a background tray click on explorer/third-party hosts.
            let alt_sc = MapVirtualKeyW(u32::from(VK_MENU), MAPVK_VK_TO_VSC) as u16;
            let inputs = [
                INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VK_LMENU,
                            wScan: alt_sc,
                            dwFlags: KEYEVENTF_EXTENDEDKEY,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                },
                INPUT {
                    r#type: INPUT_KEYBOARD,
                    Anonymous: INPUT_0 {
                        ki: KEYBDINPUT {
                            wVk: VK_LMENU,
                            wScan: alt_sc,
                            dwFlags: KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP,
                            time: 0,
                            dwExtraInfo: 0,
                        },
                    },
                },
            ];
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            );
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
        }
    }
    Ok(())
}

/// Hides a borderless tool popup via `ShowWindow(SW_HIDE)`.
pub(crate) fn hide_popup(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    let hwnd = window.hwnd()?.0 as _;
    // SAFETY: `hwnd` is a live popup window owned by this process.
    unsafe {
        ShowWindow(hwnd, SW_HIDE);
    }
    Ok(())
}

/// The file version from an executable's Windows version resource, e.g.
/// "1.18.0". A zero trailing build number is trimmed, which also keeps the
/// version out of the four-part number shape Doctor's sanitizer redacts.
/// `None` when the file has no readable version info.
#[cfg(windows)]
pub fn file_version(path: &std::path::Path) -> Option<String> {
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };

    /// Null-terminated UTF-16, the string form the version APIs take.
    fn wide(value: &str) -> Vec<u16> {
        value.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let path = wide(&path.as_os_str().to_string_lossy());
    let size = unsafe { GetFileVersionInfoSizeW(path.as_ptr(), std::ptr::null_mut()) };
    if size == 0 {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    let filled = unsafe {
        GetFileVersionInfoW(path.as_ptr(), 0, size, data.as_mut_ptr().cast())
    };
    if filled == 0 {
        return None;
    }
    let mut info: *mut VS_FIXEDFILEINFO = std::ptr::null_mut();
    let mut length = 0u32;
    let found = unsafe {
        VerQueryValueW(
            data.as_ptr().cast(),
            wide("\\").as_ptr(),
            &mut info as *mut *mut VS_FIXEDFILEINFO as *mut _,
            &mut length,
        )
    };
    if found == 0 || info.is_null() {
        return None;
    }
    let info = unsafe { &*info };
    if info.dwSignature != 0xFEEF_04BD {
        return None;
    }
    let build = info.dwFileVersionLS & 0xFFFF;
    if build == 0 {
        Some(format!(
            "{}.{}.{}",
            info.dwFileVersionMS >> 16,
            info.dwFileVersionMS & 0xFFFF,
            info.dwFileVersionLS >> 16
        ))
    } else {
        Some(format!(
            "{}.{}.{}.{}",
            info.dwFileVersionMS >> 16,
            info.dwFileVersionMS & 0xFFFF,
            info.dwFileVersionLS >> 16,
            build
        ))
    }
}

#[cfg(not(windows))]
pub fn file_version(_path: &std::path::Path) -> Option<String> {
    None
}
