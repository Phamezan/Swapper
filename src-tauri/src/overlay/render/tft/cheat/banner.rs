//! Cheat Code banner layout, hit testing and drag input.
use super::super::{Bounds, Layout, PARTS};
use super::{Candidate, Mode, View};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, ReleaseCapture, SetCapture};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DefWindowProcW, GetCursorPos, GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_TRANSPARENT, HTCLIENT, HTTRANSPARENT, IDC_HAND, IDC_SIZEALL, LoadCursorW,
    MA_NOACTIVATE, SetCursor, WM_ACTIVATE, WM_CAPTURECHANGED, WM_KILLFOCUS, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEMOVE, WM_MOUSEACTIVATE, WM_NCHITTEST, WM_SETCURSOR,
};

/// Logical grip rectangle over the drag dots at the banner's left edge.
const GRIP: [i32; 4] = [4, 6, 16, 20];
pub(in crate::overlay::render::tft) const FULL_WIDTH: i32 = 426;
pub(in crate::overlay::render::tft) const COLLAPSED_WIDTH: i32 = 230;
pub(in crate::overlay::render::tft) const HEADER_HEIGHT: i32 = 33;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Target {
    Grip,
    Chevron,
    Camera,
    Step { stage: u8, tier: u8, candidate: Candidate },
}

type Hit = ([i32; 4], Target);

pub(in crate::overlay::render::tft) fn chevron_rect(width: i32) -> [i32; 4] {
    [width - 30, 6, 22, 20]
}

pub(in crate::overlay::render::tft) fn camera_rect(width: i32) -> [i32; 4] {
    [width - 56, 6, 22, 20]
}

fn hit_at(hits: &[Hit], (x, y): (i32, i32)) -> Option<Target> {
    hits.iter().find_map(|&([left, top, right, bottom], target)| {
        (x >= left && x < right && y >= top && y < bottom).then_some(target)
    })
}

fn click_through(target: Option<Target>, pressed: bool) -> bool {
    target.is_none() && !pressed
}

pub(super) fn sync_mouse_style(hwnd: HWND, pressed: bool) {
    let target = cursor().and_then(|point| hit_at(&shared().hits, point));
    let flag = WS_EX_TRANSPARENT as isize;
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let next = if click_through(target, pressed) { style | flag } else { style & !flag };
        if next != style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next);
        }
    }
}

#[test]
fn banner_only_receives_mouse_input_over_a_target_or_during_a_press() {
    assert!(click_through(None, false));
    assert!(!click_through(Some(Target::Grip), false));
    assert!(!click_through(Some(Target::Camera), false));
    assert!(!click_through(None, true));
}

fn moved(from: (i32, i32), to: (i32, i32)) -> bool {
    from.0.abs_diff(to.0) >= 4 || from.1.abs_diff(to.1) >= 4
}

struct Shared {
    hits: Vec<Hit>,
    origin: Option<(i32, i32)>,
    moved: bool,
    dragging: bool,
    press: Option<(i32, i32)>,
    released: bool,
    release_point: Option<(i32, i32)>,
    release_target: Option<Target>,
    lost: bool,
}

impl Shared {
    const fn new() -> Self {
        Self {
            hits: Vec::new(),
            origin: None,
            moved: false,
            dragging: false,
            press: None,
            released: false,
            release_point: None,
            release_target: None,
            lost: false,
        }
    }

    fn motion(&mut self, point: (i32, i32)) {
        self.moved |= self.origin.is_some_and(|origin| moved(origin, point));
    }

    fn release(&mut self, point: Option<(i32, i32)>) {
        if let Some(point) = point {
            self.motion(point);
        }
        self.origin = None;
        self.release_point = point;
        self.release_target = point.and_then(|point| hit_at(&self.hits, point));
        self.released = true;
    }

    fn take_frame(&mut self, cursor: (i32, i32), button_down: bool) -> Frame {
        Frame {
            press: self.press.take(),
            released: std::mem::take(&mut self.released),
            release_target: self.release_target.take(),
            lost: std::mem::take(&mut self.lost),
            button_down,
            moved: self.moved,
            cursor: self.release_point.take().unwrap_or(cursor),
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
    state.hits.clear();
    state.origin = None;
    state.moved = false;
    state.dragging = false;
    state.press = None;
    state.released = false;
    state.release_point = None;
    state.release_target = None;
    state.lost = false;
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
                state.dragging || hit_at(&state.hits, (x, y)).is_some()
            };
            if hit {
                HTCLIENT as LRESULT
            } else {
                HTTRANSPARENT as LRESULT
            }
        }
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_SETCURSOR => {
            let target = cursor().and_then(|point| {
                let state = shared();
                if state.dragging { Some(Target::Grip) } else { hit_at(&state.hits, point) }
            });
            match target {
                Some(target) => {
                    let icon = if target == Target::Grip { IDC_SIZEALL } else { IDC_HAND };
                    SetCursor(LoadCursorW(std::ptr::null_mut(), icon));
                    1
                }
                None => DefWindowProcW(hwnd, message, w, l),
            }
        }
        WM_LBUTTONDOWN => {
            if let Some(point) = message_point(hwnd, l) {
                let mut state = shared();
                if state.origin.is_none() && !state.released && hit_at(&state.hits, point).is_some() {
                    state.press = Some(point);
                    state.origin = Some(point);
                    state.moved = false;
                    drop(state);
                    CAPTURED.store(true, Ordering::SeqCst);
                    SetCapture(hwnd);
                }
            }
            0
        }
        WM_MOUSEMOVE => {
            if let Some(point) = message_point(hwnd, l) {
                shared().motion(point);
            }
            0
        }
        WM_LBUTTONUP => {
            shared().release(message_point(hwnd, l));
            release_capture();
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

fn message_point(hwnd: HWND, l: LPARAM) -> Option<(i32, i32)> {
    let mut point = POINT { x: l as i16 as i32, y: (l >> 16) as i16 as i32 };
    (unsafe { ClientToScreen(hwnd, &mut point) } != 0).then_some((point.x, point.y))
}

fn scaled(value: i32, scale: f32) -> i32 {
    (value as f32 * scale).round() as i32
}

fn screen_rect(bounds: Bounds, scale: f32, [x, y, w, h]: [i32; 4]) -> [i32; 4] {
    [bounds.x + scaled(x, scale), bounds.y + scaled(y, scale),
        bounds.x + scaled(x + w, scale), bounds.y + scaled(y + h, scale)]
}

// Paint and hit testing use the same visible range and exact tile rectangles.
pub(in crate::overlay::render::tft) fn step_tiles(
    len: usize, pos: usize, row: Option<usize>,
) -> impl Iterator<Item = (usize, [i32; 4])> {
    let (x, y, width, height, max, before) = match row {
        Some(row) => (50, 44 + row as i32 * 25, 361, 22, 7, 2),
        None => (15, 45, 396, 44, 10, 4),
    };
    let shown = len.min(max);
    let start = pos.saturating_sub(before).min(len.saturating_sub(max));
    let cell = (width - 3 * (shown as i32 - 1)) / shown.max(1) as i32;
    (0..shown).map(move |j| (start + j, [x + j as i32 * (cell + 3), y, cell, height]))
}

fn targets(bounds: Bounds, scale: f32, collapsed: bool, view: Option<&View>) -> Vec<Hit> {
    let width = if collapsed { COLLAPSED_WIDTH } else { FULL_WIDTH };
    let mut hits = vec![
        (screen_rect(bounds, scale, GRIP), Target::Grip),
        (screen_rect(bounds, scale, camera_rect(width)), Target::Camera),
        (screen_rect(bounds, scale, chevron_rect(width)), Target::Chevron),
    ];
    let Some(view) = view.filter(|_| !collapsed) else { return hits };
    let Some(table) = super::table_for_stage(view.stage) else { return hits };
    let mut add_steps = |candidate: Candidate, row| {
        let Some(code) = table.codes.get(candidate.code) else { return };
        hits.extend(step_tiles(code.steps.len(), candidate.pos, row).map(|(pos, rect)| {
            let target = Target::Step {
                stage: view.stage,
                tier: view.tier,
                candidate: Candidate { pos, ..candidate },
            };
            (screen_rect(bounds, scale, rect), target)
        }));
    };
    match &view.mode {
        Mode::Candidates { candidates, .. } => {
            for (row, &candidate) in candidates.iter().enumerate() {
                add_steps(candidate, Some(row));
            }
        }
        Mode::Progress { code, pos } => add_steps(Candidate { code: *code, pos: *pos }, None),
        Mode::Complete { .. } => {}
    }
    hits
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
    release_target: Option<Target>,
    lost: bool,
    button_down: bool,
    moved: bool,
    cursor: (i32, i32),
}

pub(super) fn take_frame(cursor: (i32, i32), button_down: bool) -> Frame {
    shared().take_frame(cursor, button_down)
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
    click: Option<(Target, (i32, i32))>,
}

#[derive(Default)]
pub(super) struct Update {
    pub position: Option<(i32, i32)>,
    pub save: bool,
    pub click: Option<Target>,
}

impl Input {
    pub(super) fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    pub(super) fn busy(&self) -> bool {
        self.drag.is_some() || self.click.is_some()
    }

    fn update(
        &mut self,
        frame: Frame,
        hits: &[Hit],
        base: (i32, i32),
        game: Bounds,
        size: (i32, i32),
    ) -> Update {
        let mut update = Update::default();
        if let Some((at, target)) = frame.press.and_then(|at| hit_at(hits, at).map(|target| (at, target))) {
            if target == Target::Grip {
                self.drag = Some(Drag { from: at, start: base, moved: false });
            } else {
                self.click = Some((target, at));
            }
        }
        if let Some((target, origin)) = self.click {
            let dragged = frame.moved || (!frame.released && moved(origin, frame.cursor));
            if frame.released && !frame.lost && !dragged && frame.release_target == Some(target) {
                update.click = Some(target);
            }
            if frame.released || frame.lost || !frame.button_down || dragged {
                self.end();
            }
            return update;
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
        self.click = None;
        shared().origin = None;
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
    shift_px: i32,
) -> (Bounds, bool, Option<Target>) {
    let mut bounds = banner_bounds(game, panel, layout, size, shift_px);
    let base = banner_bounds(game, panel, layout, size, 0);
    let cursor = cursor().unwrap_or((bounds.x, bounds.y));
    let frame = take_frame(cursor, left_button_down());
    let hits = shared().hits.clone();
    let update = input.update(frame, &hits, (base.x, base.y), game, size);
    if let Some((x, y)) = update.position.filter(|point| *point != (base.x, base.y)) {
        panel.settings.cheat_banner = Some(super::super::position(game, x, y));
        bounds = banner_bounds(game, panel, layout, size, shift_px);
    }
    (bounds, update.save, update.click)
}

pub(super) fn publish_hits(bounds: Bounds, scale: f32, collapsed: bool, view: &View, dragging: bool) {
    let mut state = shared();
    state.hits = targets(bounds, scale, collapsed, Some(view));
    state.dragging = dragging;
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

fn beside_side_strip(game: Bounds, panel: Bounds, strip: Bounds, width: i32, height: i32, y: i32) -> (i32, i32) {
    let game_right = game.x + game.width;
    let game_bottom = game.y + game.height;
    let max_x = (game_right - width).max(game.x);
    let max_y = (game_bottom - height).max(game.y);
    let y = y.clamp(game.y, max_y);
    let left = strip.x < panel.x;
    let outside = if left { strip.x - width - 14 } else { strip.x + strip.width + 14 };
    let other = if left { panel.x + panel.width + 14 } else { panel.x - width - 14 };
    let x = outside.clamp(game.x, max_x);
    let beside_inner_edge = if left { strip.x + strip.width } else { strip.x - width };
    let overlaps = |x: i32, y: i32, b: Bounds| {
        x < b.x + b.width && x + width > b.x && y < b.y + b.height && y + height > b.y
    };
    let positions = [
        (outside, y),
        (other, y),
        (x, panel.y + panel.height + 14),
        (x, panel.y - height - 14),
        (x, strip.y + strip.height + 14),
        (x, strip.y - height),
        (x, max_y),
        (x, game.y),
        (beside_inner_edge, y),
    ];
    let fits = |x: i32, y: i32| (game.x..=max_x).contains(&x) && (game.y..=max_y).contains(&y);
    positions.into_iter().find(|&(x, y)| fits(x, y) && !overlaps(x, y, strip) && !overlaps(x, y, panel))
        .or_else(|| positions.into_iter().find(|&(x, y)| fits(x, y) && !overlaps(x, y, strip)))
        .unwrap_or((x, y))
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
        None if layout.side_strip.is_some() => {
            let strip = layout.side_strip.unwrap();
            let expanded = scaled(FULL_WIDTH, banner_scale(game, panel));
            let (x, y) = beside_side_strip(game, panel_bounds(layout), strip, expanded, height, game.y + game.height / 25 + shift);
            (x, y - shift)
        }
        None => {
            // Reserve the expanded footprint when docking, even for the short header.
            let expanded = scaled(FULL_WIDTH, banner_scale(game, panel));
            let (x, y) = default_banner_pos(game, panel, layout, expanded);
            (x.min((game.x + game.width - expanded).max(game.x)), y)
        }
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
        panel.settings.cheat_banner_collapsed = true;
        let collapsed = banner_bounds(game, &panel, &layout, (scaled(COLLAPSED_WIDTH, scale), HEADER_HEIGHT), 0);
        assert_eq!((collapsed.x, collapsed.y), (bounds.x, bounds.y));
        assert_eq!(panel.settings.cheat_banner, None);
    }
}

#[cfg(test)]
#[test]
fn cheat_banner_clears_planner_trait_strip_on_both_docks_and_resolutions() {
    use crate::overlay::TftSide;
    use crate::tft::model::Unit;
    for (width, height) in [(1920, 1080), (1280, 720)] {
        let game = Bounds { x: 0, y: 0, width, height };
        for side in [TftSide::Left, TftSide::Right] {
            for collapsed in [false, true] {
                let mut panel = super::super::plan::Panel::default();
                panel.settings.side = side;
                panel.settings.scale = 150;
                panel.settings.planner_traits_collapsed = collapsed;
                panel.units.push(Unit { api_name: "unit".into(), items: vec![], stars: None, board_index: None });
                let mut layout = super::super::layout_on(game, &panel, |_, _| Some(game));
                let pane = panel_bounds(&layout);
                let width = scaled(panel.planner_trait_width(), layout.scale);
                let strip = Bounds {
                    x: if layout.offset == 0 { pane.x + pane.width } else { pane.x - width },
                    y: pane.y + scaled(87, layout.scale),
                    width,
                    height: scaled(420, layout.scale),
                };
                layout.side_strip = Some(strip);
                let scale = banner_scale(game, &panel);
                let banner = banner_bounds(game, &panel, &layout, (scaled(FULL_WIDTH, scale), scaled(210, scale)), 0);
                assert!(banner.x + banner.width <= strip.x || strip.x + strip.width <= banner.x
                    || banner.y + banner.height <= strip.y || strip.y + strip.height <= banner.y);
                if layout.offset == 0 && strip.x + strip.width + 14 + banner.width <= game.width {
                    assert_eq!(banner.x, strip.x + strip.width + 14);
                }
                if layout.offset > 0 && strip.x >= 14 + banner.width {
                    assert_eq!(banner.x + banner.width, strip.x - 14);
                }
            }
        }
    }
}

#[cfg(test)]
#[test]
fn cheat_banner_clears_comp_guide_strip_on_both_docks_and_resolutions() {
    use crate::overlay::TftSide;
    for (width, height) in [(1920, 1080), (1280, 720)] {
        let game = Bounds { x: 0, y: 0, width, height };
        for side in [TftSide::Left, TftSide::Right] {
            for collapsed in [false, true] {
                let mut panel = super::super::plan::Panel::default();
                panel.tab = super::super::plan::Tab::Comps;
                panel.comp_detail = Some("c1".into());
                panel.comps.push(serde_json::from_value(serde_json::json!({
                    "id": "c1", "name": "C", "tier": "S", "source": "TFTAcademy", "source_url": "",
                    "units": [], "carousel": ["i1"], "augments": ["a1"]
                })).unwrap());
                panel.settings.side = side;
                panel.settings.comp_guide_collapsed = collapsed;
                let mut layout = super::super::layout_on(game, &panel, |_, _| Some(game));
                let pane = panel_bounds(&layout);
                let strip_w = scaled(panel.side_strip_reach(), layout.scale);
                let strip = Bounds {
                    x: if layout.offset == 0 { pane.x + pane.width } else { pane.x - strip_w },
                    y: pane.y + scaled(87, layout.scale),
                    width: strip_w,
                    height: scaled(300, layout.scale),
                };
                layout.side_strip = Some(strip);
                let scale = banner_scale(game, &panel);
                let banner = banner_bounds(game, &panel, &layout, (scaled(FULL_WIDTH, scale), scaled(210, scale)), 0);
                assert!(banner.x + banner.width <= strip.x || strip.x + strip.width <= banner.x
                    || banner.y + banner.height <= strip.y || strip.y + strip.height <= banner.y);
            }
        }
    }
}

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
static INPUT_TEST_LOCK: Mutex<()> = Mutex::new(());

#[cfg(test)]
#[test]
fn drag_starts_only_from_press_on_banner() {
    let _input = INPUT_TEST_LOCK.lock().unwrap();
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
    let hits = targets(bounds, 1., false, None);
    let base = (bounds.x, bounds.y);
    let size = (bounds.width, bounds.height);
    let mut input = Input::default();
    let held = Frame {
        press: None,
        released: false,
        release_target: None,
        lost: false,
        button_down: true,
        moved: false,
        cursor: (200, 100),
    };
    let update = input.update(held, &hits, base, game, size);
    assert!(!input.dragging());
    assert_eq!(update.position, None);
    let outside = Frame {
        press: Some((10, 10)),
        released: false,
        release_target: None,
        lost: false,
        button_down: true,
        moved: false,
        cursor: (10, 10),
    };
    let update = input.update(outside, &hits, base, game, size);
    assert!(!input.dragging());
    assert_eq!(update.position, None);
    let inside = Frame {
        press: Some((110, 60)),
        released: false,
        release_target: None,
        lost: false,
        button_down: true,
        moved: false,
        cursor: (110, 60),
    };
    let update = input.update(inside, &hits, base, game, size);
    assert!(input.dragging());
    assert_eq!(update.position, Some(base));
}

#[cfg(test)]
#[test]
fn drag_releases_capture_on_every_exit_and_saves_only_after_movement() {
    let _input = INPUT_TEST_LOCK.lock().unwrap();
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
    let hits = targets(bounds, 1., false, None);
    let base = (bounds.x, bounds.y);
    let size = (bounds.width, bounds.height);
    let press = Frame {
        press: Some((110, 60)),
        released: false,
        release_target: None,
        lost: false,
        button_down: true,
        moved: false,
        cursor: (110, 60),
    };
    let moved = Frame {
        press: None,
        released: false,
        release_target: None,
        lost: false,
        button_down: true,
        moved: false,
        cursor: (140, 80),
    };
    // Expiry or hide ends an unmoved drag without saving, and still releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, &hits, base, game, size);
    assert!(!input.end());
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Capture lost and focus loss end a moved drag and save it.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, &hits, base, game, size);
    let update = input.update(moved, &hits, base, game, size);
    assert_eq!(update.position, Some((130, 70)));
    let lost = Frame {
        press: None,
        released: false,
        release_target: None,
        lost: true,
        button_down: true,
        moved: false,
        cursor: (140, 80),
    };
    let update = input.update(lost, &hits, base, game, size);
    assert!(update.save);
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Releasing a moved drag also saves and releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    let mut input = Input::default();
    input.update(press, &hits, base, game, size);
    input.update(moved, &hits, base, game, size);
    let released = Frame {
        press: None,
        released: true,
        release_target: None,
        lost: false,
        button_down: false,
        moved: false,
        cursor: (140, 80),
    };
    let update = input.update(released, &hits, base, game, size);
    assert!(update.save);
    assert!(!input.dragging());
    assert!(!CAPTURED.load(Ordering::SeqCst));
    // Dropping a live drag releases capture.
    CAPTURED.store(true, Ordering::SeqCst);
    {
        let mut input = Input::default();
        input.update(press, &hits, base, game, size);
        input.update(moved, &hits, base, game, size);
        assert!(input.dragging());
    }
    assert!(!CAPTURED.load(Ordering::SeqCst));
}

#[cfg(test)]
#[test]
fn scaled_banner_targets_match_the_visible_controls_and_tiles() {
    let mut tracker = super::Tracker::default();
    let now = std::time::Instant::now();
    tracker.observe(super::Signal {
        stage: Some(4),
        presence: super::Presence::Present(0),
        ..Default::default()
    }, now);
    let view = tracker.view(now).unwrap();
    let Mode::Candidates { candidates, .. } = &view.mode else { panic!("stage 4 must have choices") };
    let candidate = candidates[1];
    let mut single = view.clone();
    single.mode = Mode::Progress { code: candidate.code, pos: candidate.pos };
    tracker.observe(super::Signal { stage: Some(5), ..Default::default() }, now);
    let mut stage_five = tracker.view(now).unwrap();
    let Mode::Candidates { candidates, .. } = &mut stage_five.mode else { panic!("stage 5 must have choices") };
    // Seven tiles fit a candidate row, so an eight-step code scrolls by one.
    assert_eq!(super::table_for_stage(5).unwrap().codes[candidates[1].code].steps.len(), 8);
    candidates[1].pos = 6;
    let scrolled_code = candidates[1].code;
    for scale in [1., 1.37] {
        let bounds = Bounds { x: -700, y: 33, width: scaled(FULL_WIDTH, scale), height: 200 };
        let point = |x, y| (bounds.x + scaled(x, scale), bounds.y + scaled(y, scale));
        let step = |pos| Some(Target::Step { stage: 4, tier: 0, candidate: Candidate { pos, ..candidate } });
        let hits = targets(bounds, scale, false, Some(&view));
        assert_eq!(hit_at(&hits, point(10, 14)), Some(Target::Grip));
        assert_eq!(hit_at(&hits, point(FULL_WIDTH - 45, 15)), Some(Target::Camera));
        assert_eq!(hit_at(&hits, point(FULL_WIDTH - 19, 15)), Some(Target::Chevron));
        assert_eq!(hit_at(&hits, point(53, 72)), step(0));
        assert_eq!(hit_at(&hits, point(29, 72)), None);
        assert_eq!(hit_at(&hits, point(120, 17)), None);
        assert_eq!(hit_at(&hits, point(200, 190)), None);
        let hits = targets(bounds, scale, false, Some(&stage_five));
        for (x, pos) in [(53, 1), (106, 2)] {
            let expected = Candidate { code: scrolled_code, pos };
            assert_eq!(hit_at(&hits, point(x, 72)), Some(Target::Step { stage: 5, tier: 0, candidate: expected }));
        }
        assert_eq!(hit_at(&hits, point(100, 72)), None);
        let hits = targets(bounds, scale, false, Some(&single));
        assert_eq!(hit_at(&hits, point(17, 47)), step(0));
        assert_eq!(hit_at(&hits, point(17, 93)), None);
        let hits = targets(bounds, scale, true, Some(&single));
        assert_eq!(hit_at(&hits, point(COLLAPSED_WIDTH - 45, 15)), Some(Target::Camera));
        assert_eq!(hit_at(&hits, point(COLLAPSED_WIDTH - 19, 15)), Some(Target::Chevron));
        assert_eq!(hit_at(&hits, point(17, 47)), None);
    }
}

#[cfg(test)]
#[test]
fn a_drag_or_release_outside_the_target_cannot_activate_a_button() {
    let _input = INPUT_TEST_LOCK.lock().unwrap();
    let bounds = Bounds { x: 100, y: 50, width: FULL_WIDTH, height: 140 };
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let hits = targets(bounds, 1., false, None);
    let base = (bounds.x, bounds.y);
    let size = (bounds.width, bounds.height);
    let cursor = (bounds.x + FULL_WIDTH - 45, bounds.y + 15);
    let press = Frame { press: Some(cursor), released: false, release_target: None, lost: false, button_down: true, moved: false, cursor };
    let release = Frame { press: None, released: true, release_target: Some(Target::Camera), button_down: false, ..press };
    let mut input = Input::default();
    input.update(press, &hits, base, game, size);
    assert_eq!(input.update(release, &hits, base, game, size).click, Some(Target::Camera));
    input.update(press, &hits, base, game, size);
    assert_eq!(input.update(Frame { moved: true, ..release }, &hits, base, game, size).click, None);
    input.update(press, &hits, base, game, size);
    assert_eq!(input.update(Frame { release_target: None, cursor: (0, 0), ..release }, &hits, base, game, size).click, None);
}

#[cfg(test)]
#[test]
fn movement_after_mouse_up_does_not_cancel_the_click() {
    let _input = INPUT_TEST_LOCK.lock().unwrap();
    let bounds = Bounds { x: 100, y: 50, width: FULL_WIDTH, height: 140 };
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let point = (bounds.x + FULL_WIDTH - 45, bounds.y + 15);
    let after = (point.0 + 4, point.1);
    let mut events = Shared::new();
    events.hits = targets(bounds, 1., false, None);
    events.origin = Some(point);
    events.press = Some(point);
    events.release(Some(point));
    events.motion(after);
    let frame = events.take_frame(after, false);
    assert!(!frame.moved);
    let update = Input::default().update(frame, &events.hits, (bounds.x, bounds.y), game, (bounds.width, bounds.height));
    assert_eq!(update.click, Some(Target::Camera));
}

#[cfg(test)]
#[test]
#[ignore = "Off-screen previews of the Cheat Code banner and its live states"]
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
    let pick = |stage, tier| {
        let mut tracker = super::Tracker::default();
        tracker.observe(super::Signal {
            stage: Some(stage), presence: super::Presence::Present(tier), ..Default::default()
        }, now);
        tracker
    };
    let mut tracker = pick(4, 1);
    let candidates = tracker.view(now).unwrap();
    let mut lost = candidates.clone();
    lost.lost = true;
    let mut reset = candidates.clone();
    reset.reset = Some(super::Reset {
        expected: Some(super::Action::Buy),
        actual: super::Action::Lvl,
        start: super::Action::Buy,
        missed: Some(0),
    });
    assert!(tracker.correct_step(Candidate { code: 0, pos: 2 }));
    let single = tracker.view(now).unwrap();
    let mut single_reset = single.clone();
    single_reset.reset = reset.reset.clone();
    tracker.finish(0, now - std::time::Duration::from_millis(650));
    let completion = tracker.view(now).unwrap();
    let mut longest = pick(5, 2);
    assert!(longest.correct_step(Candidate { code: 0, pos: 2 }));
    let longest = longest.view(now).unwrap();
    let component = pick(2, 1).view(now).unwrap();
    let mut icons = Vec::new();
    for (id, bytes) in [
        ("cheat_xp", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/buy-xp.png")[..]),
        ("cheat_buy", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/buy-champion.png")[..]),
        ("cheat_roll", &include_bytes!("../../../../../../src/full-app/tft/cheatIcons/roll.png")[..]),
        ("assistgivegold", &include_bytes!("../../../../../../src/assets/tft/DA_GoldCoin.png")[..]),
        ("doubleup_assistarmory_champ_3c", &include_bytes!("../../../../../../src/assets/tft/DA_ThreeCost.png")[..]),
        ("doubleup_assistarmory_champ_4c", &include_bytes!("../../../../../../src/assets/tft/DA_FourCost.png")[..]),
        ("doubleup_assistarmory_champ_5c", &include_bytes!("../../../../../../src/assets/tft/DA_FiveCost.png")[..]),
        ("assistrandomcomponent", &include_bytes!("../loot/RandomComponent.webp")[..]),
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
    for (side, name, view, collapsed, camera_seconds) in [
        (TftSide::Left, "left", &component, false, None),
        (TftSide::Right, "right", &component, false, None),
        (TftSide::Left, "candidates", &candidates, false, None),
        (TftSide::Left, "single", &single, false, None),
        (TftSide::Left, "lost", &lost, false, None),
        (TftSide::Left, "reset", &reset, false, None),
        (TftSide::Left, "single-reset", &single_reset, false, None),
        (TftSide::Left, "completion", &completion, false, None),
        (TftSide::Left, "collapsed", &single, true, None),
        (TftSide::Left, "collapsed-completion", &completion, true, None),
        (TftSide::Left, "camera-active", &single, false, Some(10)),
        (TftSide::Left, "longest-reward", &longest, false, None),
    ] {
        let mut p = Panel::default();
        p.configure(TftSettings {
            enabled: true,
            opacity: 100,
            side,
            scale: 100,
            cheat_banner_collapsed: collapsed,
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
        let width = scaled(if collapsed { COLLAPSED_WIDTH } else { FULL_WIDTH }, scale);
        let height = scaled(if collapsed { HEADER_HEIGHT } else { super::banner_height(view) }, scale);
        let bounds = banner_bounds(game, &p, &layout, (width, height), 0);
        let mut banner_r = Renderer::new().unwrap();
        let bs = super::super::layer_surface(&mut banner_r, bounds).unwrap();
        super::super::paint::cheat_layer_with_camera(super::super::paint::Target::Gdi(bs), &p, view, scale, now, false, camera_seconds).unwrap();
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
