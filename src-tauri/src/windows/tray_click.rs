use tauri::{AppHandle, PhysicalPosition};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM},
    UI::{
        Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass},
        WindowsAndMessaging::{GetCursorPos, WM_LBUTTONUP, WM_NCDESTROY, WM_RBUTTONUP},
    },
};

// tray-icon 0.25's Shell_NotifyIcon callback. Its typed click event is
// discarded when Shell_NotifyIconGetRect fails, even with a valid cursor.
const TRAY_CALLBACK: u32 = 6002;
const SUBCLASS_ID: usize = 1;

pub(crate) fn install(tray: &tauri::tray::TrayIcon) -> tauri::Result<()> {
    let app = tray.app_handle().clone();
    tray.with_inner_tray_icon(move |icon| {
        let state = Box::into_raw(Box::new(app));
        // SAFETY: this runs on the tray HWND's owning thread. The subclass
        // owns state until WM_NCDESTROY, or installation fails.
        unsafe {
            if SetWindowSubclass(
                icon.window_handle(),
                Some(handle_message),
                SUBCLASS_ID,
                state as usize,
            ) == 0
            {
                drop(Box::from_raw(state));
                Err(tauri::Error::Io(std::io::Error::last_os_error()))
            } else {
                Ok(())
            }
        }
    })?
}

unsafe extern "system" fn handle_message(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    id: usize,
    state: usize,
) -> LRESULT {
    // SAFETY: state is the AppHandle allocated at installation. Destruction
    // detaches this callback before releasing it.
    unsafe {
        if message == WM_NCDESTROY {
            RemoveWindowSubclass(hwnd, Some(handle_message), id);
            drop(Box::from_raw(state as *mut AppHandle));
        } else if message == TRAY_CALLBACK {
            let button = (lparam as u32) & 0xffff;
            if matches!(button, WM_LBUTTONUP | WM_RBUTTONUP) {
                let mut point = POINT::default();
                let anchor = (GetCursorPos(&mut point) != 0)
                    .then(|| PhysicalPosition::new(f64::from(point.x), f64::from(point.y)));
                let app = (&*(state as *const AppHandle)).clone();
                if let Err(error) = app.clone().run_on_main_thread(move || {
                    if button == WM_LBUTTONUP {
                        crate::flyout::toggle_flyout(&app, anchor);
                    } else if let Some(anchor) = anchor {
                        crate::tray_menu::show(&app, anchor);
                    }
                }) {
                    eprintln!("Tray click dispatch failed: {error}");
                }
                return 0;
            }
        }
        DefSubclassProc(hwnd, message, wparam, lparam)
    }
}
