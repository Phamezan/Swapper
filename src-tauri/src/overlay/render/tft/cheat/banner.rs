//! Cheat Code banner layout, hit testing and drag input.
use super::super::{Bounds, Layout, PARTS};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, ReleaseCapture, SetCapture};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, GetCursorPos, HTCLIENT, HTTRANSPARENT, IDC_SIZEALL, LoadCursorW,
    MA_NOACTIVATE, SetCursor, WM_ACTIVATE, WM_CAPTURECHANGED, WM_KILLFOCUS, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_NCHITTEST, WM_SETCURSOR,
};

/// Logical grip rectangle over the drag dots at the banner's left edge.
const GRIP: [i32; 4] = [4, 6, 16, 20];

struct Shared {
    grip: Option<[i32; 4]>,
    dragging: bool,
    press: Option<(i32, i32)>,
    released: bool,
    lost: bool,
}

impl Shared {
    const fn new() -> Self {
        Self {
            grip: None,
            dragging: false,
            press: None,
            released: false,
            lost: false,
        }
    }
}

static SHARED: Mutex<Shared> = Mutex::new(Shared::new());
static CAPTURED: AtomicBool = AtomicBool::new(false);

fn shared() -> MutexGuard<'static, Shared> {
    SHARED.lock().unwrap_or_else(|e| e.into_inner())
}

fn release_capture() {
    if CAPTURED.swap(false, Ordering::SeqCst) {
        unsafe {
            ReleaseCapture();
        }
    }
}

pub(super) fn clear() {
    let mut state = shared();
    state.grip = None;
    state.dragging = false;
    state.press = None;
    state.released = false;
    state.lost = false;
}

pub(super) fn set_hit(grip: Option<[i32; 4]>, dragging: bool) {
    let mut state = shared();
    state.grip = grip;
    state.dragging = dragging;
}

pub(crate) unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
) -> LRESULT {
    match message {
        WM_NCHITTEST => {
            let (x, y) = (l as i16 as i32, (l >> 16) as i16 as i32);
            let hit = {
                let state = shared();
                state.dragging
                    || state.grip.is_some_and(|[left, top, right, bottom]| {
                        x >= left && x < right && y >= top && y < bottom
                    })
            };
            if hit {
                HTCLIENT as LRESULT
            } else {
                HTTRANSPARENT as LRESULT
            }
        }
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_SETCURSOR => {
            SetCursor(LoadCursorW(std::ptr::null_mut(), IDC_SIZEALL));
            1
        }
        WM_LBUTTONDOWN => {
            let mut point = POINT::default();
            if GetCursorPos(&mut point) != 0 {
                let mut state = shared();
                if !state.dragging && state.press.is_none() {
                    state.press = Some((point.x, point.y));
                }
                drop(state);
                CAPTURED.store(true, Ordering::SeqCst);
                SetCapture(hwnd);
            }
            0
        }
        WM_LBUTTONUP => {
            shared().released = true;
            0
        }
        WM_CAPTURECHANGED => {
            if CAPTURED.swap(false, Ordering::SeqCst) {
                shared().lost = true;
            }
            0
        }
        WM_KILLFOCUS => {
            shared().lost = true;
            release_capture();
            DefWindowProcW(hwnd, message, w, l)
        }
        WM_ACTIVATE => {
            if (w & 0xffff) == 0 {
                shared().lost = true;
                release_capture();
            }
            DefWindowProcW(hwnd, message, w, l)
        }
        _ => DefWindowProcW(hwnd, message, w, l),
    }
}

fn scaled(value: i32, scale: f32) -> i32 {
    (value as f32 * scale).round() as i32
}

pub(super) fn grip_rect(bounds: Bounds, scale: f32) -> [i32; 4] {
    let left = bounds.x + scaled(GRIP[0], scale);
    let top = bounds.y + scaled(GRIP[1], scale);
    let right = bounds.x + scaled(GRIP[0] + GRIP[2], scale);
    let bottom = bounds.y + scaled(GRIP[1] + GRIP[3], scale);
    [left, top, right, bottom]
}

pub(super) fn cursor() -> Option<(i32, i32)> {
    let mut point = POINT::default();
    if unsafe { GetCursorPos(&mut point) } != 0 {
        Some((point.x, point.y))
    } else {
        None
    }
}

pub(super) fn left_button_down() -> bool {
    unsafe { GetAsyncKeyState(1) < 0 }
}

#[derive(Clone, Copy)]
pub(super) struct Frame {
    press: Option<(i32, i32)>,
    released: bool,
    lost: bool,
    button_down: bool,
    cursor: (i32, i32),
}

pub(super) fn take_frame(cursor: (i32, i32), button_down: bool) -> Frame {
    let mut state = shared();
    Frame {
        press: state.press.take(),
        released: std::mem::take(&mut state.released),
        lost: std::mem::take(&mut state.lost),
        button_down,
        cursor,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Drag {
    from: (i32, i32),
    start: (i32, i32),
    moved: bool,
}

#[derive(Default)]
pub(super) struct Input {
    drag: Option<Drag>,
}

#[derive(Default)]
pub(super) struct Update {
    pub position: Option<(i32, i32)>,
    pub save: bool,
}

fn inside(bounds: Bounds, point: (i32, i32)) -> bool {
    (bounds.x..bounds.x + bounds.width).contains(&point.0)
        && (bounds.y..bounds.y + bounds.height).contains(&point.1)
}

impl Input {
    pub(super) fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    pub(super) fn update(
        &mut self,
        frame: Frame,
        bounds: Bounds,
        base: (i32, i32),
        game: Bounds,
        size: (i32, i32),
    ) -> Update {
        let mut update = Update::default();
        if self.drag.is_none() {
            if let Some(at) = frame.press {
                if inside(bounds, at) {
                    self.drag = Some(Drag {
                        from: at,
                        start: base,
                        moved: false,
                    });
                }
            }
        }
        if self.drag.is_none() {
            return update;
        }
        if frame.released || frame.lost || !frame.button_down {
            update.save = self.end();
            return update;
        }
        let drag = self.drag.as_mut().unwrap();
        let (dx, dy) = (frame.cursor.0 - drag.from.0, frame.cursor.1 - drag.from.1);
        if dx != 0 || dy != 0 {
            drag.moved = true;
        }
        let (width, height) = size;
        let max_x = (game.x + game.width - width).max(game.x);
        let max_y = (game.y + game.height - height).max(game.y);
        let x = (drag.start.0 + dx).clamp(game.x, max_x);
        let y = (drag.start.1 + dy).clamp(game.y, max_y);
        update.position = Some((x, y));
        update
    }

    pub(super) fn end(&mut self) -> bool {
        let moved = self.drag.take().is_some_and(|drag| drag.moved);
        release_capture();
        moved
    }
}

impl Drop for Input {
    fn drop(&mut self) {
        let _ = self.end();
    }
}

pub(super) fn stop(input: &mut Input) -> bool {
    let save = input.end();
    clear();
    save
}

pub(super) fn move_banner(
    input: &mut Input,
    panel: &mut super::super::plan::Panel,
    game: Bounds,
    layout: &Layout,
    size: (i32, i32),
    scale: f32,
    shift_px: i32,
) -> (Bounds, bool) {
    let mut bounds = banner_bounds(game, panel, layout, size, shift_px);
    let base = banner_bounds(game, panel, layout, size, 0);
    let cursor = cursor().unwrap_or((bounds.x, bounds.y));
    let frame = take_frame(cursor, left_button_down());
    let update = input.update(frame, bounds, (base.x, base.y), game, size);
    if let Some((x, y)) = update.position {
        panel.settings.cheat_banner = Some(super::super::position(game, x, y));
        bounds = banner_bounds(game, panel, layout, size, shift_px);
    }
    set_hit(Some(grip_rect(bounds, scale)), input.dragging());
    (bounds, update.save)
}

pub(super) fn banner_scale(game: Bounds, panel: &super::super::plan::Panel) -> f32 {
    let desired = game.height as f32 / 1080. * panel.settings.scale as f32 / 100.;
    desired
        .max(0.82)
        .min(game.height as f32 * 0.8 / 540.)
        .min((game.width - 28) as f32 / 426.)
}

fn panel_bounds(layout: &Layout) -> Bounds {
    Bounds {
        x: layout.x,
        y: layout.y,
        width: (layout.hit_w as f32 * layout.scale).round() as i32,
        height: (layout.hit_h as f32 * layout.scale).round() as i32,
    }
}

fn default_banner_pos(
    game: Bounds,
    panel: &super::super::plan::Panel,
    layout: &Layout,
    width: i32,
) -> (i32, i32) {
    let bounds = panel_bounds(layout);
    let x = match panel.settings.side {
        crate::overlay::TftSide::Left => bounds.x + bounds.width + 14,
        crate::overlay::TftSide::Right => bounds.x - 14 - width,
    };
    (x, game.y + game.height / 25)
}

fn from_offset(game: Bounds, offset: [u16; 2]) -> (i32, i32) {
    let x = (offset[0] as i32 * game.width + PARTS / 2) / PARTS;
    let y = (offset[1] as i32 * game.height + PARTS / 2) / PARTS;
    (game.x + x, game.y + y)
}

pub(super) fn banner_bounds(
    game: Bounds,
    panel: &super::super::plan::Panel,
    layout: &Layout,
    size: (i32, i32),
    shift: i32,
) -> Bounds {
    let (width, height) = size;
    let (x, y) = match panel.settings.cheat_banner {
        Some(offset) => from_offset(game, offset),
        None => default_banner_pos(game, panel, layout, width),
    };
    let max_x = (game.x + game.width - width).max(game.x);
    let max_y = (game.y + game.height - height).max(game.y);
    Bounds {
        x: x.clamp(game.x, max_x),
        y: (y + shift).clamp(game.y, max_y),
        width,
        height,
    }
}

#[cfg(test)]
#[test]
fn cheat_banner_default_sits_beside_panel_on_both_sides() {
    let game = Bounds {
        x: 100,
        y: 40,
        width: 1920,
        height: 1080,
    };
    for side in [crate::overlay::TftSide::Left, crate::overlay::TftSide::Right] {
        let mut panel = super::super::plan::Panel::default();
        panel.configure(crate::overlay::TftSettings {
            enabled: true,
            side,
            scale: 100,
            ..Default::default()
        });
        let layout = super::super::layout(game, &panel);
        let scale = banner_scale(game, &panel);
        let width = (426. * scale).round() as i32;
        let bounds = banner_bounds(game, &panel, &layout, (width, 120), 0);
        let panel_bounds = panel_bounds(&layout);
        let overlaps = bounds.x < panel_bounds.x + panel_bounds.width
            && panel_bounds.x < bounds.x + bounds.width
            && bounds.y < panel_bounds.y + panel_bounds.height
            && panel_bounds.y < bounds.y + bounds.height;
        assert!(!overlaps, "{side:?}: banner {bounds:?} overlaps panel {panel_bounds:?}");
        assert_eq!(bounds.y, game.y + game.height / 25);
        match side {
            crate::overlay::TftSide::Left => {
                assert_eq!(bounds.x, panel_bounds.x + panel_bounds.width + 14);
            }
            crate::overlay::TftSide::Right => {
                assert_eq!(bounds.x + bounds.width, panel_bounds.x - 14);
            }
        }
    }
}

#[cfg(test)]
#[test]
fn saved_cheat_banner_position_is_clamped_inside_the_game_window() {
    let game = Bounds {
        x: -1920,
        y: 40,
        width: 1920,
        height: 1080,
    };
    let mut panel = super::super::plan::Panel::default();
    panel.configure(crate::overlay::TftSettings {
        enabled: true,
        scale: 100,
        cheat_banner: Some([u16::MAX, u16::MAX]),
        ..Default::default()
    });
    let layout = super::super::layout(game, &panel);
    let size = (426, 120);
    let bounds = banner_bounds(game, &panel, &layout, size, 0);
    assert_eq!(bounds.x + bounds.width, game.x + game.width);
    assert_eq!(bounds.y + bounds.height, game.y + game.height);
    panel.settings.cheat_banner = Some([0, 0]);
    let bounds = banner_bounds(game, &panel, &layout, size, 0);
    assert_eq!((bounds.x, bounds.y), (game.x, game.y));
    panel.settings.cheat_banner = Some([5_000, 4_000]);
    let bounds = banner_bounds(game, &panel, &layout, size, 0);
    assert!(bounds.x >= game.x && bounds.x + bounds.width <= game.x + game.width);
    assert!(bounds.y >= game.y && bounds.y + bounds.height <= game.y + game.height);
}

#[cfg(test)]
#[test]
fn drag_starts_only_from_press_on_banner() {
    let bounds = Bounds {
        x: 100,
        y: 50,
        width: 426,
        height: 120,
    };
    let game = Bounds {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };
    let base = (bounds.x, bounds.y);
    let size = (bounds.width, bounds.height);
    let mut input = Input::default();
    let held = Frame {
        press: None,
        released: false,
        lost: false,
        button_down: true,
        cursor: (200, 100),
    };
    let update = input.update(held, bounds, base, game, size);
    assert!(!input.dragging());
    assert_eq!(update.position, None);
    let outside = Frame {
        press: Some((10, 10)),
        released: false,
        lost: false,
        button_down: true,
        cursor: (10, 10),
    };
    let update = input.update(outside, bounds, base, game, size);
    assert!(!input.dragging());
    assert_eq!(update.position, None);
    let inside = Frame {
        press: Some((110, 60)),
        released: false,
        lost: false,
        button_down: true,
        cursor: (110, 60),
    };
    let update = input.update(inside, bounds, base, game, size);
    assert!(input.dragging());
    assert_eq!(update.position, Some(base));
}

#[cfg(test)]
#[test]
fn drag_releases_capture_on_every_exit_and_saves_only_after_movement() {
    let bounds = Bounds {
        x: 100,
        y: 50,
        width: 426,
        height: 120,
    };
    let game = Bounds {
        x: 0,
        y: 0,
        width: 1920,
        height: 1080,
    };
    let base = (bounds.x, bounds.y);
    let size = (bounds.width, bounds.height);
    let press = Frame {
        press: Some((110, 60)),
        released: false,
        lost: false,
        button_down: true,
        cursor: (110, 60),
    };
    let moved = Frame {
        press: None,
        released: false,
        lost: false,
        button_down: true,
        cursor: (140, 80),
    };
    // Expiry or hide ends an unmoved drag without saving, and still releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, bounds, base, game, size);
    assert!(!input.end());
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Capture lost and focus loss end a moved drag and save it.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, bounds, base, game, size);
    let update = input.update(moved, bounds, base, game, size);
    assert_eq!(update.position, Some((130, 70)));
    let lost = Frame {
        press: None,
        released: false,
        lost: true,
        button_down: true,
        cursor: (140, 80),
    };
    let update = input.update(lost, bounds, base, game, size);
    assert!(update.save);
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Releasing a moved drag also saves and releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, bounds, base, game, size);
    input.update(moved, bounds, base, game, size);
    let released = Frame {
        press: None,
        released: true,
        lost: false,
        button_down: false,
        cursor: (140, 80),
    };
    let update = input.update(released, bounds, base, game, size);
    assert!(update.save);
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Dropping a live drag releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    {
        let mut input = Input::default();
        input.update(press, bounds, base, game, size);
        input.update(moved, bounds, base, game, size);
        assert!(input.dragging());
    }
    assert!(!CAPTURED.load(Ordering::SeqCst));
}

#[cfg(test)]
#[test]
#[ignore = "Off-screen preview of the Cheat Code banner beside the panel, docked left and right"]
fn cheat_banner_preview_probe() {
    use super::super::super::{Renderer, Surface};
    use super::super::plan::{Action, Panel, Tab};
    use crate::overlay::{TftSettings, TftSide};
    use std::path::PathBuf;
    use windows_sys::Win32::Graphics::Gdi::{
        AlphaBlend, BitBlt, BLENDFUNCTION, GdiFlush, GetBitmapBits, AC_SRC_ALPHA, AC_SRC_OVER,
        SRCCOPY,
    };
    let out = PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };
    let now = std::time::Instant::now();
    super::super::simulate_cheat_code(Some(1), Some(2), None).unwrap();
    let mut live = super::Live::default();
    let _ = live.drain_sim(now);
    let view = live.tracker.view(now).expect("simulated Cheat Code view");
    let mut icons = Vec::new();
    for (id, bytes) in [
        ("cheat_xp", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/buy-xp.png")[..]),
        ("cheat_buy", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/buy-champion.png")[..]),
        ("cheat_roll", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/roll.png")[..]),
        ("DA_CheatCode", &include_bytes!("../loot/DA_CheatCode.webp")[..]),
        ("DA_CheatCodeGold", &include_bytes!("../loot/DA_CheatCodeGold.webp")[..]),
        ("DA_CheatCodePrismatic", &include_bytes!("../loot/DA_CheatCodePrismatic.webp")[..]),
    ] {
        let pixels = image::load_from_memory(bytes).ok().map(|img| {
            let mut pixels = img.thumbnail_exact(64, 64).to_rgba8();
            for px in pixels.pixels_mut() {
                px.0.swap(0, 2);
            }
            pixels
        });
        icons.push((id.to_string(), pixels));
    }
    let bg = super::super::probe::stand_in_background(game, None);
    for (side, name) in [(TftSide::Left, "left"), (TftSide::Right, "right")] {
        let mut p = Panel::default();
        p.configure(TftSettings {
            enabled: true,
            opacity: 100,
            side,
            scale: 100,
            ..Default::default()
        });
        p.icons.extend(icons.clone());
        p.act(Action::Open(Tab::Plan), None, false);
        let layout = super::super::layout(game, &p);
        let mut panel_r = Renderer::new().unwrap();
        let s = super::super::layer_surface(&mut panel_r, layout.window).unwrap();
        let mut input = super::super::Input::default();
        super::super::paint_panel(super::super::paint::Target::Gdi(s), &p, &mut input, &layout).unwrap();
        let scale = banner_scale(game, &p);
        let width = (426. * scale).round() as i32;
        let height = (super::banner_height(&view) as f32 * scale).round() as i32;
        let bounds = banner_bounds(game, &p, &layout, (width, height), 0);
        let mut banner_r = Renderer::new().unwrap();
        let bs = super::super::layer_surface(&mut banner_r, bounds).unwrap();
        super::super::paint::cheat_layer(super::super::paint::Target::Gdi(bs), &p, &view, scale, now, false).unwrap();
        let copy = Surface::new(game.width, game.height).unwrap();
        unsafe {
            let src = bg.surface.as_ref().unwrap();
            assert_ne!(BitBlt(copy.dc, 0, 0, game.width, game.height, src.dc, 0, 0, SRCCOPY), 0);
            let alpha = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: 255,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            for (layer, bounds) in [(&panel_r, layout.window), (&banner_r, bounds)] {
                let layer = layer.surface.as_ref().unwrap();
                assert_ne!(
                    AlphaBlend(
                        copy.dc,
                        bounds.x - game.x,
                        bounds.y - game.y,
                        bounds.width,
                        bounds.height,
                        layer.dc,
                        0,
                        0,
                        bounds.width,
                        bounds.height,
                        alpha,
                    ),
                    0
                );
            }
            GdiFlush();
        }
        let mut output = vec![0u8; (game.width * game.height * 4) as usize];
        unsafe {
            assert_ne!(GetBitmapBits(copy.bitmap, output.len() as i32, output.as_mut_ptr().cast()), 0);
        }
        for px in output.chunks_exact_mut(4) {
            px.swap(0, 2);
            px[3] = 255;
        }
        let path = out.join(format!("cheat-banner-{name}.png"));
        image::save_buffer(
            &path,
            &output,
            game.width as u32,
            game.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    }
}
