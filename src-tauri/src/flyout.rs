use crate::{full_app, live_game};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize};

#[tauri::command]
pub(crate) fn hide_flyout(app: tauri::AppHandle) -> Result<(), String> {
    hide_main(
        &app.get_webview_window(full_app::FLYOUT)
            .ok_or("Swapper is unavailable. Restart it.")?,
    )
}

/// Windows fades popup windows in and out; the flyout should appear and vanish
/// at once.
fn disable_window_transitions(window: &tauri::WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED,
    };
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let disabled: i32 = 1;
    // SAFETY: a live window handle and a BOOL-sized attribute value.
    unsafe {
        DwmSetWindowAttribute(
            hwnd.0 as _,
            DWMWA_TRANSITIONS_FORCEDISABLED as _,
            (&disabled as *const i32).cast(),
            std::mem::size_of::<i32>() as u32,
        );
    }
}

/// Tells WebView2 how much memory the flyout may keep. While it sits hidden in
/// the tray, Low lets WebView2 release most of its caches; Normal comes back
/// before it is shown again. Hiding the window alone leaves the page
/// "visible", so the controller is hidden too: the page sees
/// `document.hidden` and its timers and frames are throttled.
pub(crate) fn set_flyout_memory(window: &tauri::WebviewWindow, low: bool) {
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;
        let _ = webview.controller().SetIsVisible(!low);
        let Ok(core) = webview.controller().CoreWebView2() else {
            return;
        };
        if let Ok(core) = core.cast::<ICoreWebView2_19>() {
            let _ = core.SetMemoryUsageTargetLevel(if low {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            });
        }
    });
}

/// Every way the flyout hides goes through here, so it always drops to the
/// low memory target, or in low memory mode releases its webview entirely.
pub(crate) fn hide_main(window: &tauri::WebviewWindow) -> Result<(), String> {
    if full_app::low_memory(window.app_handle()) {
        return window.destroy().map_err(|e| { eprintln!("Window close failed: {e}"); "Couldn't close Swapper. Try again.".to_string() });
    }
    let result = crate::windows::hide_popup(window).map_err(|e| { eprintln!("Window hide failed: {e}"); "Couldn't hide Swapper. Try again.".to_string() });
    set_flyout_memory(window, true);
    result
}

/// Creates the hidden flyout from its `tauri.conf.json` entry (`create:
/// false`). A queued open request is presented once its page reports ready.
pub(crate) fn create_flyout(
    app: &tauri::AppHandle,
    request: Option<full_app::FlyoutRequest>,
) -> Result<(), String> {
    let config = full_app::flyout_config(app).ok_or("Swapper couldn't open. Restart it.")?;
    let window = tauri::WebviewWindowBuilder::from_config(app, &config)
        .and_then(|builder| builder.build())
        .map_err(|e| { eprintln!("Flyout create failed: {e}"); "Swapper couldn't open. Restart it.".to_string() })?;
    full_app::expect_flyout(app, request);
    crate::windows::make_tool_window(&window);
    disable_window_transitions(&window);
    set_flyout_memory(&window, true);
    Ok(())
}

/// Every entry point (tray, hotkey, menu, second launch) comes through here.
/// Fullsized App mode opens that window instead; a missing flyout (low memory
/// mode) is created and shown once its page is ready.
pub(crate) fn show_flyout(app: &tauri::AppHandle, destination: &str) {
    let anchor = crate::windows::cursor_position().or_else(|| app.cursor_position().ok());
    show_flyout_at(app, full_app::FlyoutRequest { destination: destination.into(), anchor });
}

pub(crate) fn show_flyout_at(app: &tauri::AppHandle, request: full_app::FlyoutRequest) {
    let handle = app.clone();
    if let Err(error) = app.run_on_main_thread(move || show_on_main_thread(&handle, request)) {
        eprintln!("Flyout presentation failed: {error}");
    }
}

fn show_on_main_thread(app: &tauri::AppHandle, request: full_app::FlyoutRequest) {
    if full_app::enabled(app) {
        let _ = full_app::open(app, Some(&request.destination));
        return;
    }
    let Some(request) = full_app::defer_flyout(app, request) else {
        return;
    };
    let Some(window) = app.get_webview_window(full_app::FLYOUT) else {
        let _ = create_flyout(app, Some(request));
        return;
    };
    let bounds = match flyout_bounds(&window, request.anchor) {
        Ok(bounds) => bounds,
        Err(error) => {
            eprintln!("Flyout placement failed: {error}");
            None
        }
    };
    let _ = app.emit_to(full_app::FLYOUT, "navigate", &request.destination);
    set_flyout_memory(&window, false);
    if let Err(error) = crate::windows::show_popup(&window, bounds) {
        eprintln!("Flyout show failed: {error}");
    }
}

fn flyout_bounds(
    window: &tauri::WebviewWindow,
    anchor: Option<PhysicalPosition<f64>>,
) -> tauri::Result<Option<((i32, i32), (i32, i32))>> {
    let Some(anchor) = anchor.or_else(crate::windows::cursor_position) else {
        return Ok(None);
    };
    let Some(monitor) = crate::windows::monitor_for_point(anchor.x.round() as i32, anchor.y.round() as i32) else {
        return Ok(None);
    };
    let size = if let Some(config) = full_app::flyout_config(window.app_handle()) {
        flyout_logical_to_physical((config.width, config.height), monitor.scale_factor)
    } else {
        flyout_size_on_monitor(
            window.outer_size()?,
            window.scale_factor()?,
            monitor.scale_factor,
        )
    };
    let origin = flyout_origin((anchor.x, anchor.y), size, monitor.work_area);
    Ok(Some((origin, size)))
}

fn flyout_logical_to_physical((width, height): (f64, f64), target_scale: f64) -> (i32, i32) {
    (
        (width * target_scale).round() as i32,
        (height * target_scale).round() as i32,
    )
}

fn flyout_size_on_monitor(size: PhysicalSize<u32>, source_scale: f64, target_scale: f64) -> (i32, i32) {
    size.to_logical::<f64>(source_scale)
        .to_physical::<i32>(target_scale)
        .into()
}

fn flyout_origin(click: (f64, f64), size: (i32, i32), area: tauri::PhysicalRect<i32, u32>) -> (i32, i32) {
    const GAP: i32 = 12;
    let (cx, cy) = (click.0 as i32, click.1 as i32);
    let (left, top) = (area.position.x, area.position.y);
    let (right, bottom) = (left + area.size.width as i32, top + area.size.height as i32);
    let above = cy - GAP - size.1;
    let y = if above >= top { above } else { cy + GAP };
    let x = (cx - size.0 / 2).clamp(left, (right - size.0).max(left));
    (x, y.clamp(top, (bottom - size.1).max(top)))
}

#[cfg(test)]
mod tests {
    use super::{flyout_logical_to_physical, flyout_origin, flyout_size_on_monitor};
    use tauri::{PhysicalPosition, PhysicalRect, PhysicalSize};

    fn area() -> PhysicalRect<i32, u32> {
        PhysicalRect { position: PhysicalPosition::new(-1920, 0), size: PhysicalSize::new(1920, 1080) }
    }

    #[test]
    fn opens_above_a_bottom_tray_click_and_stays_on_its_monitor() {
        assert_eq!(flyout_origin((-960.0, 1060.0), (400, 640), area()), (-1160, 408));
        assert_eq!(flyout_origin((-5.0, 1060.0), (400, 640), area()), (-400, 408));
        assert_eq!(flyout_origin((-1915.0, 1060.0), (400, 640), area()), (-1920, 408));
        // Clicking the bottom border pixel (y = 1080) still clamps cleanly inside the secondary monitor.
        assert_eq!(flyout_origin((-960.0, 1080.0), (400, 640), area()), (-1160, 428));
    }

    #[test]
    fn opens_below_a_top_tray_click() {
        assert_eq!(flyout_origin((-960.0, 10.0), (400, 640), area()), (-1160, 22));
    }

    #[test]
    fn clamps_using_the_target_monitor_dpi() {
        let size = flyout_size_on_monitor(tauri::PhysicalSize::new(400, 640), 1.0, 1.5);
        assert_eq!(size, flyout_logical_to_physical((400.0, 640.0), 1.5));
        assert_eq!(flyout_origin((-5.0, 1060.0), size, area()), (-600, 88));
    }

    #[test]
    fn clamps_to_a_top_taskbars_work_area() {
        let mut work = area();
        work.position.y = 40;
        work.size.height -= 40;
        assert_eq!(flyout_origin((-960.0, 10.0), (400, 640), work), (-1160, 40));
    }
}

// The flyout stays open until the tray icon or the close button hides it, so a
// tray left-click toggles by visibility rather than focus (clicking the tray
// moves focus away before the event arrives). Only the Up event toggles once.
// The Fullsized App is only focused, keeping whatever page it shows.
pub(crate) fn toggle_flyout(app: &tauri::AppHandle, anchor: Option<PhysicalPosition<f64>>) {
    if full_app::enabled(app) {
        // During a game the tray opens the full app on Live Game.
        let _ = full_app::open(app, live_game::is_active(app).then_some("live"));
        return;
    }
    let visible = app
        .get_webview_window(full_app::FLYOUT)
        .filter(|window| crate::windows::is_popup_visible(window));
    if let Some(window) = visible {
        let on_other_monitor = anchor
            .or_else(crate::windows::cursor_position)
            .and_then(|pos| crate::windows::monitor_for_point(pos.x.round() as i32, pos.y.round() as i32))
            .zip(crate::windows::monitor_for_window(&window))
            .is_some_and(|(target, current)| target.handle != current);
        if on_other_monitor {
            show_flyout_at(app, full_app::FlyoutRequest { destination: "accounts".into(), anchor });
        } else {
            let _ = hide_main(&window);
        }
    } else {
        show_flyout_at(app, full_app::FlyoutRequest { destination: "accounts".into(), anchor });
    }
}
