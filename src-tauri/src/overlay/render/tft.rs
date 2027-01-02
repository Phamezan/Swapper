//! TFT uses a separate, panel-sized non-activating window. No game hooks.
mod bamboo;
pub(super) mod capture_mode;
mod cheat;
mod data;
#[cfg(feature = "d2d")]
pub(super) mod gpu;
mod item_users;
mod native;
mod paint;
mod plan;
mod smeech_plan;
mod stats;
mod text;
mod tools;
pub(super) use text::Type;

use super::*;
use crate::overlay::{TftSettings, TftSide};
use plan::{Action, Panel, Tab};
use std::result::Result::Ok;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
#[cfg(test)]
mod probe;
#[cfg(test)]
mod screenshots;

/// Dev builds keep the panel up, and visible in screenshots, without a match in front, so it can
/// be reviewed on the desktop. Release builds show it only during a match.
const PREVIEW: bool = cfg!(debug_assertions);

type Box2 = [i32; 4];
type Hit = (Box2, Action);

#[derive(Clone, Copy)]
struct PickerHits {
    start: usize,
    end: usize,
    /// Dropdowns and search suggestions own the entire surface, including padding between controls.
    popup: Option<Box2>,
}


#[derive(Clone, Debug, PartialEq)]
struct Flyout {
    trigger: Box2,
    rect: Box2,
    action: Action,
    /// Hover cards never capture hover or clicks; they only keep the gutter in the window region.
    pass_through: bool,
}

fn in_box(b: &Box2, px: i32, py: i32) -> bool {
    let [x, y, w, h] = *b;
    px >= x && px < x + w && py >= y && py < y + h
}

impl Flyout {
    /// True inside the card or in the trigger-row gap between trigger and card.
    fn at(&self, x: i32, y: i32) -> Option<Action> {
        if self.pass_through {
            return None;
        }
        if self.contains(x, y) || self.in_gap(x, y) {
            return Some(self.action.clone());
        }
        None
    }
    fn contains(&self, x: i32, y: i32) -> bool {
        in_box(&self.rect, x, y)
    }
    fn in_gap(&self, x: i32, y: i32) -> bool {
        let [tx, ty, tw, th] = self.trigger;
        let [fx, fy, fw, fh] = self.rect;
        if fx >= tx + tw {
            (tx + tw..fx).contains(&x) && (ty..ty + th).contains(&y)
        } else if fx + fw <= tx {
            (fx + fw..tx).contains(&x) && (ty..ty + th).contains(&y)
        } else if fy >= ty + th {
            (ty + th..fy).contains(&y) && (tx..tx + tw).contains(&x)
        } else if fy + fh <= ty {
            (fy + fh..ty).contains(&y) && (tx..tx + tw).contains(&x)
        } else {
            false
        }
    }
}

#[derive(Default)]
pub(crate) struct Controller(Mutex<Option<(mpsc::Sender<TftSettings>, mpsc::Receiver<()>)>>);

impl Controller {
    pub(crate) fn apply(&self, settings: TftSettings) -> Result<(), String> {
        let mut slot = self.0.lock().map_err(|e| e.to_string())?;
        if !settings.enabled {
            slot.take();
        } else if !slot.as_ref().is_some_and(|(s, _)| s.send(settings).is_ok()) {
            let (tx, rx) = mpsc::channel();
            let (done_tx, done_rx) = mpsc::sync_channel(1);
            std::thread::Builder::new()
                .name("tft-overlay".into())
                .spawn(move || {
                    unsafe {
                        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                    }
                    if let Err(e) = run(settings, rx) {
                        eprintln!("TFT overlay: {e}");
                    }
                    let _ = done_tx.send(());
                })
                .map_err(|e| e.to_string())?;
            *slot = Some((tx, done_rx));
        }
        Ok(())
    }

    /// Stops the overlay thread and waits up to `timeout` for its shutdown flush.
    pub(crate) fn shutdown(&self, timeout: Duration) {
        let handle = self.0.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some((tx, done_rx)) = handle {
            drop(tx);
            let _ = done_rx.recv_timeout(timeout);
        }
    }
}

/// The cursor is on the bar that moves the panel.
static ON_BAR: AtomicBool = AtomicBool::new(false);
/// The same client-pixel rectangles drive SetWindowRgn and WM_NCHITTEST.
#[derive(Clone)]
struct Painted {
    layout: Layout,
    region: Vec<Box2>,
}

static PAINTED: Mutex<Vec<(usize, Painted)>> = Mutex::new(Vec::new());
static WINDOW_REGIONS: Mutex<Vec<(usize, Option<Vec<Box2>>)>> = Mutex::new(Vec::new());

fn set_painted(hwnd: HWND, layout: Layout, region: Vec<Box2>) {
    let Ok(mut painted) = PAINTED.lock() else { return };
    let key = hwnd as usize;
    if let Some(entry) = painted.iter_mut().find(|(h, _)| *h == key) {
        entry.1 = Painted { layout, region };
    } else {
        painted.push((key, Painted { layout, region }));
    }
}

pub(super) fn clear_painted(hwnd: HWND) {
    if let Ok(mut painted) = PAINTED.lock() {
        painted.retain(|(h, _)| *h != hwnd as usize);
    }
    if let Ok(mut regions) = WINDOW_REGIONS.lock() {
        regions.retain(|(h, _)| *h != hwnd as usize);
    }
}

/// Keep the snapshot's origin in step when a drag moves the window without repainting.
fn move_painted(hwnd: HWND, layout: Layout) {
    if let Ok(mut painted) = PAINTED.lock() {
        if let Some((_, p)) = painted.iter_mut().find(|(h, _)| *h == hwnd as usize) {
            p.layout = layout;
        }
    }
}

fn painted_for(hwnd: HWND) -> Option<Painted> {
    let painted = PAINTED.lock().ok()?;
    painted.iter().find(|(h, _)| *h == hwnd as usize).map(|(_, p)| p.clone())
}

fn region_contains(region: &[Box2], x: i32, y: i32) -> bool {
    region.iter().any(|b| in_box(b, x, y))
}

fn hit_test_region(hwnd: HWND, pt: POINT) -> Option<bool> {
    let painted = PAINTED.lock().ok()?;
    let (_, p) = painted.iter().find(|(h, _)| *h == hwnd as usize)?;
    Some(region_contains(&p.region, pt.x, pt.y))
}

fn window_region(p: &Panel, region: Vec<Box2>) -> Option<Vec<Box2>> {
    (!p.minimized && !region.is_empty()).then_some(region)
}

/// Clip unused card gutters out of the window. HTTRANSPARENT
/// alone cannot route clicks to the game on another thread.
fn apply_window_region(hwnd: HWND, desired: Option<Vec<Box2>>) {
    if hwnd.is_null() {
        return;
    }
    let Ok(mut cache) = WINDOW_REGIONS.lock() else { return };
    let key = hwnd as usize;
    let unchanged = cache.iter().any(|(h, last)| *h == key && *last == desired);
    if unchanged {
        return;
    }
    if let Some((_, last)) = cache.iter_mut().find(|(h, _)| *h == key) {
        *last = desired.clone();
    } else {
        cache.push((key, desired.clone()));
    }
    drop(cache);
    use windows_sys::Win32::Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, SetWindowRgn, RGN_OR};
    unsafe {
        match desired {
            Some(rects) => {
                let rgn = CreateRectRgn(0, 0, 0, 0);
                if rgn.is_null() {
                    return;
                }
                for [x, y, w, h] in &rects {
                    let part = CreateRectRgn(*x, *y, *x + *w, *y + *h);
                    if part.is_null() {
                        continue;
                    }
                    CombineRgn(rgn, rgn, part, RGN_OR);
                    DeleteObject(part);
                }
                if SetWindowRgn(hwnd, rgn, 1) == 0 {
                    DeleteObject(rgn);
                }
            }
            None => {
                SetWindowRgn(hwnd, null_mut(), 1);
            }
        }
    }
}

/// The painted panel, whole. A window region cuts the picture too, so leaving the gaps
/// between controls out of it tears holes in the folded strip.
fn hit_region(l: &Layout, flyout: Option<&Flyout>, side_strip: Option<Box2>) -> Vec<Box2> {
    let px = |n: i32| (n as f32 * l.scale).round() as i32;
    let px_box = |b: Box2| {
        let [x, y, w, h] = b;
        let x0 = px(x + l.offset);
        let y0 = px(y);
        let x1 = px(x + l.offset + w);
        let y1 = px(y + h);
        [x0, y0, (x1 - x0).max(0), (y1 - y0).max(0)]
    };
    // Match Canvas::rect at fractional scales. Menus inside the panel
    // already belong to it. Only a card in the gutter changes the region.
    let mut rects = vec![px_box([0, 0, l.hit_w, l.hit_h])];
    rects.extend(side_strip.map(px_box));
    if let Some(flyout) = flyout {
        let [x, _, w, _] = flyout.rect;
        if x < 0 || x + w > l.hit_w {
            rects.push(px_box(flyout.rect));
        }
    }
    rects
}

pub(super) unsafe extern "system" fn panel_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
) -> LRESULT {
    match msg {
        WM_NCHITTEST => {
            let mut pt = POINT { x: l as i16 as i32, y: (l >> 16) as i16 as i32 };
            ScreenToClient(hwnd, &mut pt);
            if let Some(hit) = hit_test_region(hwnd, pt) {
                return if hit { HTCLIENT as LRESULT } else { HTTRANSPARENT as LRESULT };
            }
            #[cfg(feature = "d2d")]
            {
                if GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_NOREDIRECTIONBITMAP as isize != 0 {
                    let edges = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as usize;
                    let left = (edges & 0xffff) as u16 as i32;
                    let right = ((edges >> 16) & 0xffff) as u16 as i32;
                    let bottom = ((edges >> 32) & 0xffff) as u16 as i32;
                    let in_y = bottom == 0 || (0..bottom).contains(&pt.y);
                    if (left..right).contains(&pt.x) && in_y {
                        return HTCLIENT as LRESULT;
                    }
                    return HTTRANSPARENT as LRESULT;
                }
            }
            DefWindowProcW(hwnd, msg, w, l)
        }
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_SETCURSOR => {
            let cursor = if ON_BAR.load(Ordering::Relaxed) {
                IDC_SIZEALL
            } else {
                IDC_HAND
            };
            SetCursor(LoadCursorW(null_mut(), cursor));
            1
        }
        _ => DefWindowProcW(hwnd, msg, w, l),
    }
}

fn bounds(hwnd: HWND, pids: &[u32]) -> Option<Bounds> {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        let mut r = RECT::default();
        let mut pt = POINT::default();
        if !pids.contains(&pid)
            || IsIconic(hwnd) != 0
            || IsWindowVisible(hwnd) == 0
            || GetClientRect(hwnd, &mut r) == 0
            || ClientToScreen(hwnd, &mut pt) == 0
            || r.right < 800
            || r.bottom < 600
        {
            return None;
        }
        Some(Bounds {
            x: pt.x,
            y: pt.y,
            width: r.right,
            height: r.bottom,
        })
    }
}

fn desktop() -> Bounds {
    let (width, height) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    Bounds { x: 0, y: 0, width, height }
}

/// Where the panel goes: over the match, or in a preview over the lobby, its last place or the desktop.
fn panel_area(active: Option<Bounds>, preview: bool, lobby: Option<Bounds>, last: Option<Bounds>) -> Option<Bounds> {
    active.or_else(|| preview.then(|| lobby.or(last).unwrap_or_else(desktop)))
}

const WIDTH: i32 = 426;
/// Stats explorer v2 panel width at 1080p; other tabs keep `WIDTH`.
pub(super) const EXPLORER_WIDTH: i32 = 728;
/// Tall enough for five unit rows below a full four rows of traits.
const PLAN_HEIGHT: i32 = 807;
const CARD: i32 = 330;
const BAR: i32 = 44;
pub(super) const PUCK_IDLE: i32 = 36;
pub(super) const PUCK_HOVER: i32 = 52;
pub(super) const PUCK_HEIGHT: i32 = 36;
pub(super) const PUCK_TIP_W: i32 = 228;
const PUCK_TIP_H: i32 = 34;
/// Saved positions are parts of the game window, so they survive a resolution change.
const PARTS: i32 = 10_000;

impl Panel {
    fn width(&self) -> i32 {
        if !self.minimized && self.tab == Tab::Explorer {
            EXPLORER_WIDTH
        } else if !self.folded && ((self.tab == Tab::Comps && self.overview && self.comp_detail.is_none())
            || (self.tab == Tab::Augments && self.aug_overview))
        {
            1160
        } else {
            WIDTH
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Layout {
    /// The whole window, with the room for hover cards.
    window: Bounds,
    /// Screen position of the visible panel.
    x: i32,
    y: i32,
    scale: f32,
    height: i32,
    /// Room for hover cards on the roomier side, and how much of it is left of the panel.
    gutter: i32,
    offset: i32,
    /// Interactive logical size of the panel or puck (excluding transparent tooltip/card gutters).
    hit_w: i32,
    hit_h: i32,
    preferred_x: i32,
    side_strip: Option<Bounds>,
}

#[cfg(test)]
fn layout(game: Bounds, p: &Panel) -> Layout {
    layout_for(game, p, false)
}

fn layout_for(game: Bounds, p: &Panel, puck_expanded: bool) -> Layout {
    layout_on_mode(game, p, puck_expanded, |x, y| {
        let work = crate::windows::monitor_for_point(x, y)?.work_area;
        Some(Bounds {
            x: work.position.x, y: work.position.y,
            width: work.size.width as i32, height: work.size.height as i32,
        })
    })
}

#[cfg(test)]
fn layout_on(game: Bounds, p: &Panel, monitor: impl FnOnce(i32, i32) -> Option<Bounds>) -> Layout {
    layout_on_mode(game, p, false, monitor)
}

fn layout_on_mode(
    game: Bounds,
    p: &Panel,
    puck_expanded: bool,
    monitor: impl FnOnce(i32, i32) -> Option<Bounds>,
) -> Layout {
    if p.minimized {
        let desired = game.height as f32 / 1080. * p.settings.scale as f32 / 100.;
        let scale = desired.max(0.82).min(game.height as f32 * 0.8 / 540.);
        let px = |n: i32| (n as f32 * scale).round() as i32;
        let puck_w = if puck_expanded { PUCK_HOVER } else { PUCK_IDLE };
        let puck_h = PUCK_HEIGHT;
        let free = (game.width - px(puck_w)).max(0);
        let fall = (game.height - px(puck_h)).max(0);
        let (x, y, l, r) = panel_position(game, p, [px(puck_w), px(puck_h)], [free, fall], monitor);
        let (gutter, offset, win_h) = if puck_expanded {
            let extra = PUCK_TIP_W - puck_w;
            let (gutter, offset) = if r - x >= px(extra) {
                (extra, 0)
            } else {
                let off = extra.min(((x - l).max(0) as f32 / scale) as i32);
                (off, off)
            };
            (gutter, offset, px(puck_h + PUCK_TIP_H))
        } else {
            (0, 0, px(puck_h))
        };
        return Layout {
            window: Bounds {
                x: game.x + x - px(offset),
                y: game.y + y,
                width: px(puck_w + gutter),
                height: win_h,
            },
            x: game.x + x,
            y: game.y + y,
            scale,
            height: puck_h,
            gutter,
            offset,
            hit_w: puck_w,
            hit_h: puck_h,
            preferred_x: game.x + x,
            side_strip: None,
        };
    }
    let card_room = if p.folded { 0 } else { CARD };
    let desired = game.height as f32 / 1080. * p.settings.scale as f32 / 100.;
    let scale = desired
        .max(0.82)
        .min(game.height as f32 * 0.8 / 540.)
        .min((game.width - 28) as f32 / (p.width() + card_room) as f32);
    let px = |n: i32| (n as f32 * scale).round() as i32;
    let height = if p.folded {
        if p.roll_units().next().is_none() {
            86
        } else {
            54 + 68 * p.roll_units().count().div_ceil(12) as i32
                + if p.carousel().is_empty() { 0 } else { 38 }
        }
    } else if p.tab == Tab::Plan {
        ((game.height as f32 * 0.80 / scale) as i32).min(PLAN_HEIGHT)
    } else if p.tab == Tab::Comps && !p.overview && !p.comps_loaded && p.comps.is_empty() {
        492
    } else if p.tab == Tab::Explorer {
        ((game.height as f32 * 0.80 / scale) as i32).min(774)
    } else if p.width() > WIDTH {
        ((game.height as f32 * 0.80 / scale) as i32).min(if p.tab == Tab::Comps { 846 } else { 820 })
    } else if let Some(i) = p.tools.sheet.filter(|_| p.tab == Tab::Tools) {
        let target = if i == tools::TECH_VAULT {
            796
        } else {
            match tools::DATA.sheets[i].id.as_str() {
                _ if p.tools.calculator => 630,
                "pool" => 132 + tools::DATA.pools.len() as i32 * 44,
                "xp" => 132 + tools::DATA.xp.len() as i32 * 44,
                "player-damage" => 166 + tools::DATA.damage.len() as i32 * 44,
                "augment-odds" => 130 + 3 * 56,
                "shop" => 174 + tools::DATA.levels.len() as i32 * 38,
                "smeech-unlock" if p.tools.smeech_detail.is_some() => p.tools.smeech.as_ref()
                    .and_then(|unlock| unlock.rows.iter().find(|row| Some(&row.id) == p.tools.smeech_detail.as_ref()))
                    .map_or(420, |row| {
                        let extra = row.note.as_deref().filter(|note| !note.trim().is_empty())
                            .map_or(0, |note| (note.chars().count().div_ceil(44).saturating_sub(1) as i32) * 18);
                        240 + extra + 22 * row.traits.len().div_ceil(17) as i32
                            + 26 * (row.removed.len() + row.added.len()) as i32 + 28 * row.emblems.len() as i32
                    }),
                _ => 796,
            }
        };
        ((game.height as f32 * 0.80 / scale) as i32).min(target)
    } else if p.tab == Tab::Items && !p.item_list {
        ((game.height as f32 * 0.80 / scale) as i32).min(576)
    } else if p.tab == Tab::Augments {
        ((game.height as f32 * 0.80 / scale) as i32).min(730)
    } else if p.tab == Tab::Comps {
        ((game.height as f32 * 0.80 / scale) as i32).min(780)
    } else {
        ((game.height as f32 * 0.80 / scale) as i32).min(796)
    };
    let free = game.width - px(p.width());
    // An open panel never reaches the shop.
    let floor = if p.folded { 100 } else { 85 };
    let fall = game.height * floor / 100 - px(height);
    let (preferred_x, y, mut l, mut r) = panel_position(game, p, [px(p.width()), px(height)], [free, fall], monitor);
    let mut x = preferred_x;
    let strip_width = p.side_strip_reach();
    let preview_room = if !p.folded && p.tab == Tab::Comps && p.overview && p.comp_detail.is_none() {
        paint::WALL_PREVIEW_W + 16
    } else {
        card_room
    };
    let wanted = preview_room + strip_width;
    let left = match p.side_strip_kind() {
        None => r - x < px(wanted) && x - l > r - x,
        Some(plan::SideStrip::PlannerTraits) => {
            let need = ((p.side_strip_expanded_width() + Panel::SIDE_STRIP_HANDLE) as f32 * scale).ceil() as i32;
            // A monitor split can leave less room than the game window itself.
            if r - l < need {
                (l, r) = (0, free);
            }
            let left = r - x < need && x - l > r - x;
            x = if left { x.max(l + need) } else { x.min(r - need) };
            left
        }
        Some(plan::SideStrip::CompGuide) => {
            // Same rounding as `gutter` below, which the strip checks before it paints.
            let fits = |room: i32| (room as f32 / scale) as i32 >= p.side_strip_expanded_width() + Panel::SIDE_STRIP_HANDLE;
            if fits(r - x) {
                false
            } else if fits(x - l) {
                true
            } else {
                // No room on either side without moving the panel: fall back in-panel.
                r - x < px(wanted) && x - l > r - x
            }
        }
    };
    let room = if left { x - l } else { r - x };
    let gutter = wanted.min((room as f32 / scale) as i32);
    let offset = if left { gutter } else { 0 };
    Layout {
        window: Bounds {
            x: game.x + x - px(offset),
            y: game.y + y,
            width: px(p.width() + gutter),
            height: px(height),
        },
        x: game.x + x,
        y: game.y + y,
        scale,
        height,
        gutter,
        offset,
        hit_w: p.width(),
        hit_h: height,
        preferred_x: game.x + preferred_x,
        side_strip: None,
    }
}

fn panel_position(
    game: Bounds,
    p: &Panel,
    [width, height]: [i32; 2],
    [free, fall]: [i32; 2],
    monitor: impl FnOnce(i32, i32) -> Option<Bounds>,
) -> (i32, i32, i32, i32) {
    let (x, y) = match p.settings.position {
        Some([x, y]) => (
            (x as i32 * game.width + PARTS / 2) / PARTS,
            (y as i32 * game.height + PARTS / 2) / PARTS,
        ),
        None if p.settings.side == TftSide::Left => (14, game.height / 25),
        None => (free - 14, game.height / 25),
    };
    let (x, y) = (x.min(free).max(0), y.min(fall).max(0));
    // Select the monitor at the panel, not the primary display or the game origin.
    // Keep the hit surface and its flyouts in the same physical coordinate space.
    let mut limits = [0, 0, free, fall.max(0)];
    if let Some(work) = monitor(game.x + x + width / 2, game.y + y + height / 2) {
        let l = work.x - game.x;
        let t = work.y - game.y;
        let r = free.min(l + work.width - width);
        let b = fall.min(t + work.height - height);
        if l.max(0) <= r && t.max(0) <= b {
            limits = [l.max(0), t.max(0), r, b];
        }
    }
    let [l, t, r, b] = limits;
    (x.clamp(l, r), y.clamp(t, b), l, r)
}

/// The setting that puts the visible panel at this screen position.
fn position(game: Bounds, x: i32, y: i32) -> [u16; 2] {
    let part = |n: i32, size: i32| ((n * PARTS + size / 2) / size).clamp(0, PARTS) as u16;
    [part(x - game.x, game.width), part(y - game.y, game.height)]
}

#[derive(PartialEq)]
struct Drag {
    id: String,
    target: Option<u8>,
    x: i32,
    y: i32,
}

/// A press on the bar or brand socket. The panel follows once the cursor has clearly moved.
struct Move {
    from: (i32, i32),
    panel: (i32, i32),
    moved: bool,
    toggle: bool,
}

const QUERY_MAX: usize = 32;
/// Alt+` folds the panel; with Shift it starts keyboard navigation.
const FOLD_KEY: i32 = 192;
const FOLD_CHORD: &str = "Alt+`";

const TEXT_KEY: u32 = 0x200;
const CTRL_KEY: u32 = 0x100;
const KEY_BACK: u32 = 8;
const KEY_ENTER: u32 = 13;
const KEY_ESC: u32 = 27;
const KEY_UP: u32 = 38;
const KEY_DOWN: u32 = 40;
const KEY_SPACE: u32 = 32;

/// Maps a window pixel to layout units by its centre, so it lands in the row painted on it.
fn hit_coord(px: i32, scale: f32) -> i32 {
    ((px as f32 + 0.5) / scale).floor() as i32
}
const KEY_DELETE: u32 = 46;
const KEY_CTRL_BACK: u32 = CTRL_KEY | KEY_BACK;
const KEY_CTRL_A: u32 = CTRL_KEY | 65;
const KEY_CTRL_V: u32 = CTRL_KEY | 86;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct RepeatRate {
    delay: Duration,
    interval: Duration,
}

impl RepeatRate {
    fn from_spi(delay_code: u32, speed_code: u32) -> Self {
        // SPI_GETKEYBOARDDELAY: 0..=3 -> 250ms, 500ms, 750ms, 1000ms.
        let delay = Duration::from_millis((u64::from(delay_code.min(3)) + 1) * 250);
        // SPI_GETKEYBOARDSPEED: 0..=31 -> ~2.5 to ~30 repeats/sec.
        let rate = 2.5 + f64::from(speed_code.min(31)) * (30.0 - 2.5) / 31.0;
        let interval = Duration::from_millis((1000.0 / rate).round() as u64);
        Self { delay, interval }
    }

    fn system() -> Self {
        let (mut delay, mut speed) = (1u32, 31u32);
        unsafe {
            SystemParametersInfoW(SPI_GETKEYBOARDDELAY, 0, (&raw mut delay).cast(), 0);
            SystemParametersInfoW(SPI_GETKEYBOARDSPEED, 0, (&raw mut speed).cast(), 0);
        }
        Self::from_spi(delay, speed)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct KeyRepeat {
    key: u32,
    vk: i32,
    ctrl: bool,
    next: Instant,
    interval: Duration,
}

impl KeyRepeat {
    fn start(key: u32, now: Instant, rate: RepeatRate) -> Option<Self> {
        let (vk, ctrl) = match key {
            KEY_BACK => (KEY_BACK as i32, false),
            KEY_DELETE => (KEY_DELETE as i32, false),
            KEY_CTRL_BACK => (KEY_BACK as i32, true),
            _ => return None,
        };
        Some(Self {
            key,
            vk,
            ctrl,
            next: now + rate.delay,
            interval: rate.interval,
        })
    }

    /// Returns how many repeat fires are due at `now`, or `None` if released.
    fn poll(&mut self, now: Instant, key_down: bool, ctrl_down: bool) -> Option<usize> {
        if !key_down || ctrl_down != self.ctrl {
            return None;
        }
        let mut fires = 0;
        while now >= self.next && fires < QUERY_MAX {
            self.next += self.interval;
            fires += 1;
        }
        Some(fires)
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SearchKeyEffect {
    End,
    StopRepeat,
    Repeatable,
}

fn delete_prev_word(text: &mut String) {
    while text.ends_with(char::is_whitespace) {
        text.pop();
    }
    while text.chars().last().is_some_and(|c| !c.is_whitespace()) {
        text.pop();
    }
}

fn sanitize_paste(raw: &str, max_chars: usize) -> String {
    let line = raw
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let mut out = String::new();
    let mut prev_space = false;
    for c in line.chars() {
        if out.chars().count() >= max_chars {
            break;
        }
        if c.is_whitespace() {
            if !prev_space && !out.is_empty() {
                out.push(' ');
                prev_space = true;
            }
        } else if !c.is_control() {
            out.push(c);
            prev_space = false;
        }
    }
    while out.ends_with(' ') {
        out.pop();
    }
    out
}

fn read_clipboard_text() -> Option<String> {
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows_sys::Win32::System::Memory::{GlobalLock, GlobalUnlock};
    const CF_UNICODETEXT: u32 = 13;
    unsafe {
        if OpenClipboard(null_mut()) == 0 {
            return None;
        }
        let result = (|| {
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                return None;
            }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() {
                return None;
            }
            let mut units = Vec::new();
            for i in 0..512 {
                let unit = *ptr.add(i);
                if unit == 0 {
                    break;
                }
                units.push(unit);
            }
            GlobalUnlock(handle);
            Some(String::from_utf16_lossy(&units))
        })();
        CloseClipboard();
        result
    }
}

fn apply_search_key(
    p: &mut Panel,
    k: u32,
    paste: impl FnOnce() -> Option<String>,
) -> SearchKeyEffect {
    let clear_selection = |p: &mut Panel| {
        let selected = std::mem::take(&mut p.search_selected);
        if selected {
            p.query.clear();
        }
        selected
    };
    let effect = match k {
        KEY_ENTER | KEY_ESC => {
            p.search = false;
            p.search_selected = false;
            SearchKeyEffect::End
        }
        KEY_CTRL_A => {
            p.search_selected = !p.query.is_empty();
            SearchKeyEffect::StopRepeat
        }
        KEY_BACK => {
            if !clear_selection(p) {
                p.query.pop();
            }
            SearchKeyEffect::Repeatable
        }
        KEY_DELETE => {
            clear_selection(p);
            SearchKeyEffect::Repeatable
        }
        KEY_CTRL_BACK => {
            if !clear_selection(p) {
                delete_prev_word(&mut p.query);
            }
            SearchKeyEffect::Repeatable
        }
        KEY_CTRL_V => {
            if let Some(raw) = paste() {
                let limit = if p.search_selected {
                    QUERY_MAX
                } else {
                    QUERY_MAX.saturating_sub(p.query.chars().count())
                };
                let text = sanitize_paste(&raw, limit);
                if !text.is_empty() {
                    if p.search_selected {
                        p.query = text;
                        p.search_selected = false;
                    } else {
                        p.query.push_str(&text);
                    }
                }
            }
            SearchKeyEffect::StopRepeat
        }
        KEY_SPACE | 48..=57 | 65..=90 | 0x220..=0x27e | 0x620..=0x67e => {
            clear_selection(p);
            if p.query.chars().count() < QUERY_MAX {
                let ch = k as u8 as char;
                p.query.push(if k & TEXT_KEY != 0 { ch } else { ch.to_ascii_lowercase() });
            }
            SearchKeyEffect::StopRepeat
        }
        _ => SearchKeyEffect::StopRepeat,
    };
    p.stats.menu_offset = 0;
    p.reconcile_comp_tier();
    effect
}

/// Clicks that act on the search field's text or results, so typing carries on after them.
fn keeps_search(p: &Panel, a: &Action) -> bool {
    matches!(a, Action::ClearSearch) || p.tab == Tab::Comps && matches!(a, Action::Provider(_))
}

fn search_has_picker(p: &Panel) -> bool {
    use stats::Picker;
    p.item_slot.is_some() || p.tab == Tab::Explorer && (p.stats.question.is_empty()
        || matches!(p.stats.picker, Some(Picker::Add | Picker::Item(_) | Picker::ExcludedItem(_) | Picker::ReplaceUnit(_) | Picker::Exclude))
        || p.stats.picker.is_none() && p.stats.question.view == stats::View::Items)
}

#[derive(Clone, PartialEq)]
struct PickerSnapshot {
    tab: Tab,
    item_slot: Option<(u8, usize)>,
    picker: Option<stats::Picker>,
    query: String,
}

impl PickerSnapshot {
    fn of(p: &Panel) -> Self {
        Self {
            tab: p.tab,
            item_slot: p.item_slot,
            picker: p.stats.picker.clone(),
            query: p.query.clone(),
        }
    }
}

#[derive(Default)]
struct Input {
    moving: Option<Move>,
    bar_click: Option<u32>,
    hits: Vec<Hit>,
    flyout: Option<Flyout>,
    hover: Option<Action>,
    hover_index: Option<usize>,
    pressed: Option<Action>,
    clear_resume: bool,
    origin: (i32, i32),
    drag: Option<Drag>,
    keys: Vec<u32>,
    repeat: Option<KeyRepeat>,
    nav: Option<usize>,
    comp_origin: Option<(usize, Action)>,
    focus_versions_trigger: bool,
    /// Hit index range of the active picker's result list, if one is open.
    picker_hits: Option<PickerHits>,
    picker_snapshot: Option<PickerSnapshot>,
    scroll_limit: usize,
    side_strip: Option<(Box2, usize)>,
    wheel: i32,
    previous: [bool; 1],
}

impl Input {
    fn release(&mut self) {
        for key in self.keys.drain(..) {
            unsafe {
                UnregisterHotKey(null_mut(), key as i32);
            }
        }
        self.nav = None;
        self.comp_origin = None;
        self.focus_versions_trigger = false;
        self.repeat = None;
    }
    fn mode(&mut self, p: &Panel) -> bool {
        self.release();
        self.register_keys(p, |id, mods, vk| unsafe {
            RegisterHotKey(null_mut(), id as i32, MOD_NOREPEAT | mods, vk) != 0
        })
    }

    fn register_keys(&mut self, p: &Panel, mut register: impl FnMut(u32, u32, u32) -> bool) -> bool {
        let search = p.search;
        // A conflict belongs to one chord, never the entire search field.
        let mut keys = vec![KEY_BACK, KEY_ENTER, KEY_ESC, KEY_SPACE];
        if search {
            if p.tab == Tab::Explorer && search_has_picker(p) {
                keys.extend([KEY_UP, KEY_DOWN]);
            }
            keys.push(KEY_DELETE);
            keys.extend(48..=57);
            keys.extend(65..=90);
        } else {
            if self.hits.iter().any(|(_, a)| *a == Action::Explore(stats::Edit::Retry)) {
                keys.push(82);
            }
            keys.extend(49..=54);
            keys.extend([9, 33, 34, 37, 38, 39, 40, KEY_DELETE]);
        }
        let mut bind = |id, mods, vk| {
            if register(id, mods, vk) { self.keys.push(id); }
        };
        for key in keys { bind(key, 0, key); }
        if search {
            for vk in 65..=90 { bind(TEXT_KEY | vk, MOD_SHIFT, vk); }
            // Resolve punctuation on the active layout (e.g. slash is Shift+7 on Danish).
            for ch in b"'-/+." {
                let key = unsafe { VkKeyScanW(u16::from(*ch)) };
                if key >= 0 && key >> 8 <= 1 {
                    bind(TEXT_KEY | u32::from(*ch), if key >> 8 == 1 { MOD_SHIFT } else { 0 }, key as u32 & 255);
                }
            }
            for (vk, ch) in [(VK_ADD,b'+'), (VK_SUBTRACT,b'-'), (VK_DIVIDE,b'/'), (VK_DECIMAL,b'.')] {
                bind(0x600 | u32::from(ch), 0, u32::from(vk));
            }
            for vk in [65, KEY_BACK, 86] { bind(CTRL_KEY | vk, MOD_CONTROL, vk); }
        }
        !self.keys.is_empty()
    }
    fn scroll_at(&self, p: &mut Panel, x: i32, y: i32, step: isize) -> bool {
        // Popup and table share the screen, never a scroll position. Consume even
        // at the ends and over padding, like overscroll-behavior in tft-explorer.css.
        if self.in_popup(x, y) {
            let offset = &mut p.stats.menu_offset;
            *offset = (*offset).min(self.scroll_limit).saturating_add_signed(step).min(self.scroll_limit);
            return true;
        }
        if (p.stats.picker.as_ref().is_some_and(stats::Picker::is_menu) && p.tab == Tab::Explorer)
            || p.versions_menu_open()
        {
            return false;
        }
        if let Some((strip, limit)) = self.side_strip {
            if in_box(&strip, x, y) {
                Self::scroll_side_strip(p, step, limit);
                return true;
            }
            if !(0..p.width()).contains(&x) { return false; }
        }
        for (bounds, action) in self.hits.iter().rev() {
            if !in_box(bounds, x, y) { continue; }
            match *action {
                Action::RailScroll(limit) if p.stats.picker != Some(stats::Picker::Exclude) => {
                    let offset = &mut p.stats.rail_offset;
                    *offset = (*offset).min(limit).saturating_add_signed(step * 28).min(limit);
                    return true;
                }
                Action::DrawerScroll(limit) if limit > 0 => {
                    p.scroll_item_start(step, limit);
                    return true;
                }
                _ => {}
            }
        }
        if self.scroll_limit == 0 || self.picker_hits.is_some_and(|rows| rows.popup.is_some()) { return false; }
        p.scroll(step, self.scroll_limit);
        true
    }
    fn scroll_side_strip(p: &mut Panel, step: isize, limit: usize) {
        let offset = match p.side_strip_kind() {
            Some(plan::SideStrip::CompGuide) => &mut p.comp_guide_offset,
            Some(plan::SideStrip::PlannerTraits) => &mut p.planner_trait_offset,
            // The painted strip is gone, e.g. a refresh dropped the open comp.
            None => return,
        };
        *offset = (*offset).min(limit).saturating_add_signed(step).min(limit);
    }
    fn in_popup(&self, x: i32, y: i32) -> bool {
        self.picker_hits.and_then(|rows| rows.popup).is_some_and(|rect| in_box(&rect, x, y))
    }
    fn dismiss_menu_at(&self, p: &mut Panel, x: i32, y: i32) -> bool {
        if p.versions_menu_open() {
            if self.in_popup(x, y)
                || matches!(self.hit_index(x, y).map(|i| &self.hits[i].1), Some(Action::CompVersionsMenu(_)))
            {
                return false;
            }
            p.comp_versions_open = false;
            p.stats.menu_offset = 0;
            return true;
        }
        if p.tab != Tab::Explorer || !p.stats.picker.as_ref().is_some_and(stats::Picker::is_menu)
            || self.in_popup(x, y)
            || matches!(self.hit_index(x, y).map(|i| &self.hits[i].1), Some(Action::Explore(stats::Edit::Pick(k))) if k.is_menu())
        {
            return false;
        }
        p.stats.picker = None;
        true
    }
    fn hit_index(&self, x: i32, y: i32) -> Option<usize> {
        if let Some(rows) = self.picker_hits.filter(|_| self.in_popup(x, y)) {
            return (rows.start..rows.end).rev().find(|&i| in_box(&self.hits[i].0, x, y));
        }
        self.hits.iter().rposition(|(b, _)| in_box(b, x, y))
    }
    /// Hover resolution: the flyout card and its trigger-row gap keep the
    /// originating action active over the hits beneath them.
    fn resolve_at(&self, x: i32, y: i32) -> (Option<usize>, Option<Action>) {
        if let Some(flyout) = self.flyout.as_ref()
            .filter(|_| !self.side_strip.is_some_and(|(b, _)| in_box(&b, x, y)))
        {
            if let Some(action) = flyout.at(x, y) {
                let index = self.hits.iter()
                    .position(|(b, a)| *a == action && *b == flyout.trigger)
                    .or_else(|| self.hits.iter().rposition(|(_, a)| *a == action));
                return (index, Some(action));
            }
        }
        let index = self.hit_index(x, y);
        (index, index.map(|i| self.hits[i].1.clone()))
    }
    fn cursor_at(&self, l: &Layout, pt: POINT) -> (Option<usize>, Option<Action>) {
        let x = hit_coord(pt.x - l.window.x, l.scale) - l.offset;
        let y = hit_coord(pt.y - l.window.y, l.scale);
        self.resolve_at(x, y)
    }
    /// Click resolution: a visible card consumes the click; the gap between
    /// trigger and card never replays the trigger action.
    fn click_at(&self, l: &Layout, px: i32, py: i32) -> (bool, Option<Action>) {
        let x = hit_coord(px, l.scale) - l.offset;
        let y = hit_coord(py, l.scale);
        if self.flyout.as_ref().is_some_and(|f| !f.pass_through && f.contains(x, y)) {
            return (true, None);
        }
        let hit = self.hit_index(x, y).map(|i| self.hits[i].1.clone());
        let strip_padding = hit.is_none() && self.side_strip.is_some_and(|(b, _)| in_box(&b, x, y));
        (strip_padding, hit)
    }
    #[cfg(test)]
    fn key(&mut self, p: &mut Panel, k: u32) {
        self.key_at(p, k, Instant::now(), RepeatRate::system(), read_clipboard_text);
    }
    fn key_at(
        &mut self,
        p: &mut Panel,
        k: u32,
        now: Instant,
        rate: RepeatRate,
        paste: impl FnOnce() -> Option<String>,
    ) {
        if k == KEY_ESC && p.picker_open() {
            if p.versions_menu_open() {
                let keep_focus = self.nav.is_some();
                p.act(Action::CompVersionsMenu(false), None, false);
                if keep_focus {
                    self.focus_versions_trigger = true;
                    self.nav = self.hits.iter().position(|(_, a)| matches!(a, Action::CompVersionsMenu(_))).or(Some(0));
                    self.repeat = None;
                } else {
                    self.release();
                }
                self.hover = None;
                return;
            }
            if p.item_slot.is_some() {
                p.act(Action::ItemSlot(None), None, false);
            } else if !p.search && p.stats.picker.as_ref().is_some_and(stats::Picker::is_menu) {
                p.stats.picker = None;
            } else {
                p.act(Action::Explore(stats::Edit::View(p.stats.question.view)), None, false);
                p.query.clear();
            }
            self.release();
            self.hover = None;
            return;
        }
        if p.search {
            if matches!(k, KEY_UP | KEY_DOWN | KEY_ENTER) && !p.query.trim().is_empty() && search_has_picker(p) {
                if self.picker_snapshot.as_ref() != Some(&PickerSnapshot::of(p)) {
                    return;
                }
                // Match ExplorerSearch in src/full-app/tft/TftExplorerQuestion.tsx. Only
                // painted choices are selectable, never a table action under the popup.
                if let Some(rows) = self.picker_hits.filter(|r| r.start < r.end && r.end <= self.hits.len()) {
                    let current = self.nav.or(self.hover_index.filter(|_| p.tab == Tab::Explorer))
                        .filter(|i| (rows.start..rows.end).contains(i)).unwrap_or(rows.start);
                    if k == KEY_ENTER {
                        p.act(self.hits[current].1.clone(), None, false);
                        self.release();
                    } else {
                        let count = rows.end - rows.start;
                        let step = if k == KEY_UP { count - 1 } else { 1 };
                        self.nav = Some(rows.start + (current - rows.start + step) % count);
                        self.repeat = None;
                    }
                    self.hover = None;
                    return;
                }
                if p.tab == Tab::Explorer { return; }
            }
            self.nav = None;
            match apply_search_key(p, k, paste) {
                SearchKeyEffect::End => self.release(),
                SearchKeyEffect::StopRepeat => self.repeat = None,
                SearchKeyEffect::Repeatable => {
                    self.repeat = if p.query.is_empty() {
                        None
                    } else {
                        KeyRepeat::start(k, now, rate)
                    };
                }
            }
            p.offsets[p.tab as usize] = p.search_offset();
        } else if let Some(i) = self.nav {
            let n = self.hits.len();
            if n == 0 {
                self.release();
                return;
            }
            match k {
                27 => self.release(),
                82 if self.hits.iter().any(|(_, a)| *a == Action::Explore(stats::Edit::Retry)) => {
                    p.act(Action::Explore(stats::Edit::Retry), None, false);
                    self.release();
                }
                49..=54 => {
                    let tab = Tab::enabled(p.settings).nth((k - 49) as usize);
                    if let Some(tab) = tab {
                        p.act(Action::Open(tab), None, false);
                        self.release();
                        self.hover = None;
                    }
                }
                33 | 34 => {
                    let step = if k == 33 { -5 } else { 5 };
                    let on_strip = self.side_strip.filter(|(strip, _)| {
                        self.hits.get(i).is_some_and(|(b, _)| in_box(strip, b[0], b[1]))
                    });
                    if let Some((_, limit)) = on_strip {
                        Self::scroll_side_strip(p, step, limit);
                        p.detail = None;
                        if self.hover != Some(p.side_strip_toggle_action()) {
                            self.hover = None;
                        }
                    } else if p.versions_menu_open() {
                        let offset = &mut p.stats.menu_offset;
                        *offset = (*offset).min(self.scroll_limit).saturating_add_signed(step).min(self.scroll_limit);
                    } else {
                        p.scroll(step, self.scroll_limit);
                    }
                }
                KEY_BACK => {
                    let back = self.hits.iter().find(|(_,a)| matches!(a,
                        Action::ItemSlot(None) | Action::CompDetail(None) | Action::ItemPage | Action::Tool(tools::Edit::Open(None) | tools::Edit::Calculator(false) | tools::Edit::Smeech(None))));
                    let comp_back = back.is_some_and(|(_, a)| *a == Action::CompDetail(None));
                    if let Some((_,a)) = back {
                        p.act(a.clone(), None, false);
                    } else if p.versions_menu_open() {
                        p.act(Action::CompVersionsMenu(false), None, false);
                        self.focus_versions_trigger = true;
                        self.nav = self.hits.iter().position(|(_, a)| matches!(a, Action::CompVersionsMenu(_))).or(Some(0));
                        self.hover = None;
                        return;
                    } else if p.tab == Tab::Explorer && p.stats.picker.is_some() {
                        p.stats.picker = None;
                        p.stats.target = None;
                    } else if !p.folded {
                        p.act(Action::Fold, None, false);
                    }
                    if comp_back {
                        if let Some((index, origin)) = self.comp_origin.take() {
                            self.nav = Some(index);
                            self.hover = Some(origin);
                            return;
                        }
                    }
                    self.release();
                    self.hover = None;
                }
                KEY_ENTER | KEY_SPACE | KEY_DELETE => {
                    if let Some((_, a)) = self.hits.get(i) {
                        let action = a.clone();
                        let comp_back = matches!(&action, Action::CompDetail(None));
                        let closing_versions = p.versions_menu_open()
                            && matches!(&action, Action::CompVersionsMenu(false) | Action::CompDetail(Some(_)));
                        let origin = (matches!(&action, Action::CompDetail(Some(_))) && p.comp_detail.is_none()).then(|| (i, action.clone()));
                        p.act(action, None, k == KEY_DELETE);
                        if p.search {
                            p.search = self.mode(p);
                            p.search_failed = !p.search;
                        } else if p.folded {
                            self.release();
                        } else if closing_versions {
                            self.focus_versions_trigger = true;
                            self.nav = Some(0);
                        } else if comp_back {
                            if let Some((index, origin)) = self.comp_origin.take() {
                                self.nav = Some(index);
                                self.hover = Some(origin);
                                return;
                            }
                            self.nav = Some(0);
                        } else {
                            if origin.is_some() { self.comp_origin = origin; }
                            self.nav = Some(0);
                        }
                        self.hover = None;
                    }
                }
                _ => {
                    if p.versions_menu_open() && self.scroll_limit > 0 {
                        p.stats.menu_offset = p.stats.menu_offset.min(self.scroll_limit);
                        let down = !matches!(k, 37 | 38);
                        if down && i + 1 == n && p.stats.menu_offset < self.scroll_limit {
                            p.stats.menu_offset += 1;
                            self.nav = Some(i);
                            self.hover = Some(self.hits[i].1.clone());
                            return;
                        }
                        if !down && i == 1 && p.stats.menu_offset > 0 {
                            p.stats.menu_offset -= 1;
                            self.nav = Some(i);
                            self.hover = Some(self.hits[i].1.clone());
                            return;
                        }
                    }
                    let next = if matches!(k, 37 | 38) {
                        (i + n - 1) % n
                    } else {
                        (i + 1) % n
                    };
                    self.nav = Some(next);
                    self.hover = Some(self.hits[next].1.clone());
                }
            }
        }
    }
    fn tick_repeat(&mut self, p: &mut Panel, now: Instant, is_down: impl Fn(i32) -> bool) -> bool {
        let Some(repeat) = self.repeat.as_mut() else {
            return false;
        };
        if !p.search || p.query.is_empty() {
            self.repeat = None;
            return false;
        }
        let Some(fires) = repeat.poll(now, is_down(repeat.vk), is_down(VK_CONTROL as i32)) else {
            self.repeat = None;
            return false;
        };
        if fires == 0 {
            return false;
        }
        let key = repeat.key;
        let mut changed = false;
        for _ in 0..fires {
            let before = p.query.len();
            apply_search_key(p, key, || None);
            changed |= p.query.len() != before;
            if p.query.is_empty() {
                self.repeat = None;
                break;
            }
        }
        if changed {
            p.offsets[p.tab as usize] = p.search_offset();
        }
        changed
    }
    fn move_drag(&mut self, p: &Panel, x: i32, y: i32) -> bool {
        if self.pressed.is_none() {
            return self.drag.take().is_some();
        }
        let next = if !p.folded
            && p.tab == Tab::Plan
            && !p.plan_edits_locked()
            && (self.drag.is_some()
                || x.abs_diff(self.origin.0).max(y.abs_diff(self.origin.1)) >= 4)
        {
            match &self.pressed {
                Some(Action::Add(id)) => Some(id),
                Some(Action::Cell(i)) => p.at(*i).map(|u| &u.api_name),
                _ => None,
            }
            .map(|id| Drag {
                id: id.clone(),
                target: match self.hover {
                    Some(Action::Cell(i) | Action::ItemSlot(Some((i,_)))) => match self.pressed {
                        Some(Action::Add(_)) => p.add_target(id, i),
                        Some(Action::Cell(from)) if from != i => Some(i),
                        _ => None,
                    },
                    _ => None,
                },
                x,
                y,
            })
        } else {
            None
        };
        let changed = self.drag != next;
        self.drag = next;
        changed
    }

    fn puck_expanded(&self, p: &Panel) -> bool {
        p.minimized && (self.hover == Some(Action::ToggleMini) || self.moving.is_some())
    }

    /// Second press in a row on the bar puts the panel back. True when it did.
    fn press_bar(&mut self, p: &mut Panel, time: u32, from: (i32, i32), panel: (i32, i32)) -> bool {
        let again = self.bar_click.take();
        if again.is_some_and(|t| time.wrapping_sub(t) <= unsafe { GetDoubleClickTime() }) {
            p.settings.position = None;
            return true;
        }
        self.bar_click = Some(time);
        self.moving = Some(Move {
            from,
            panel,
            moved: false,
            toggle: false,
        });
        false
    }

    /// Press on the brand socket or collapsed puck: drag >= 4px moves, click < 4px toggles mini.
    fn press_socket(&mut self, from: (i32, i32), panel: (i32, i32)) {
        self.bar_click = None;
        self.moving = Some(Move {
            from,
            panel,
            moved: false,
            toggle: true,
        });
    }

    /// Finishes an active bar/socket/puck press. Returns `(moved, toggled_mini)`.
    fn finish_move(&mut self, p: &mut Panel, end: (i32, i32)) -> (bool, bool) {
        let Some(mut m) = self.moving.take() else {
            return (false, false);
        };
        m.moved |= (end.0 - m.from.0).abs().max((end.1 - m.from.1).abs()) >= 4;
        if m.moved {
            (true, false)
        } else if m.toggle {
            p.act(Action::ToggleMini, None, false);
            self.hover = None;
            self.hover_index = None;
            (false, true)
        } else {
            (false, false)
        }
    }

    /// True once the panel has a new position.
    fn move_panel(&mut self, p: &mut Panel, game: Bounds, (x, y): (i32, i32)) -> bool {
        let Some(m) = &mut self.moving else {
            return false;
        };
        let (dx, dy) = (x - m.from.0, y - m.from.1);
        m.moved |= dx.abs().max(dy.abs()) >= 4;
        if !m.moved {
            return false;
        }
        self.bar_click = None;
        p.settings.position = Some(position(game, m.panel.0 + dx, m.panel.1 + dy));
        // Keep what is shown, so a drag past an edge does not stick there later.
        let l = layout_for(game, p, self.puck_expanded(p));
        p.settings.position = Some(position(game, l.preferred_x, l.y));
        true
    }

    fn poll(&mut self, hwnd: HWND, p: &mut Panel, game: Bounds) -> bool {
        self.poll_with(hwnd, p, game, Instant::now(), |k| unsafe {
            GetAsyncKeyState(k) < 0
        })
    }

    fn poll_with(
        &mut self,
        hwnd: HWND,
        p: &mut Panel,
        game: Bounds,
        now: Instant,
        down: impl Fn(i32) -> bool,
    ) -> bool {
        // Hit testing and click dispatch both use the last painted snapshot.
        let painted = painted_for(hwnd);
        let l = painted.as_ref().map_or_else(|| layout_for(game, p, self.puck_expanded(p)), |p| p.layout);
        let (b, s) = (l.window, l.scale);
        let mut dirty = false;
        if p.reset_until.is_some_and(|t| now >= t) {
            p.reset_until = None;
            dirty = true;
        }
        unsafe {
            let mut pt = POINT::default();
            GetCursorPos(&mut pt);
            let (cursor_x, cursor_y) = (
                hit_coord(pt.x - b.x, s) - l.offset,
                hit_coord(pt.y - b.y, s),
            );
            // A click in the game never sends this non-activating window a button message.
            if (down(1) || down(2)) && (!(0..l.hit_w).contains(&cursor_x) || !(0..l.hit_h).contains(&cursor_y)) {
                dirty |= self.dismiss_menu_at(p, cursor_x, cursor_y);
            }
            let (index, hit) = if self.moving.is_some() {
                (None, None)
            } else {
                self.cursor_at(&l, pt)
            };
            let strip_hot = self.moving.is_none()
                && !p.versions_menu_open()
                && self.side_strip.is_some_and(|(strip, _)| in_box(&strip, cursor_x, cursor_y));
            if p.side_strip_hot != strip_hot {
                p.side_strip_hot = strip_hot;
                dirty = true;
            }
            ON_BAR.store(
                self.moving.as_ref().is_some_and(|m| m.moved)
                    || (!p.minimized
                        && hit.is_none()
                        && (0..p.width()).contains(&cursor_x)
                        && (0..BAR).contains(&cursor_y)),
                Ordering::Relaxed,
            );
            if p.search && self.hover_index != index {
                self.nav = None;
            }
            if self.nav.is_none() && (self.hover != hit || self.hover_index != index) {
                self.hover_index = index;
                if let Some(Action::Component(id)) = &hit {
                    p.component = Some(id.clone());
                }
                self.hover = hit.clone();
                dirty = true;
            }
            if !self.keys.is_empty()
                && (down(1) || down(2))
                && !matches!(hit, Some(Action::Search | Action::SearchItem(_)))
                && !self.in_popup(cursor_x, cursor_y)
                && !hit.as_ref().is_some_and(|a| keeps_search(p, a))
            {
                self.release();
                p.search = false;
                p.search_selected = false;
                dirty = true;
            }
            let mut m = MSG::default();
            while PeekMessageW(&mut m, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if m.message == WM_HOTKEY {
                    if self.keys.contains(&(m.wParam as u32)) {
                        self.key_at(
                            p,
                            m.wParam as u32,
                            now,
                            RepeatRate::system(),
                            read_clipboard_text,
                        );
                        dirty = true;
                    }
                } else if m.hwnd == hwnd && m.message == WM_MOUSEWHEEL {
                    self.wheel += (m.wParam >> 16) as i16 as i32;
                    let steps = self.wheel / 120;
                    self.wheel %= 120;
                    // WM_MOUSEWHEEL carries the screen position when the event occurred.
                    let x = hit_coord(m.lParam as i16 as i32 - b.x, s) - l.offset;
                    let y = hit_coord((m.lParam >> 16) as i16 as i32 - b.y, s);
                    if steps != 0 && self.scroll_at(p, x, y, -steps as isize) {
                        if p.search { self.nav = None; }
                        p.detail = None;
                        self.hover = None;
                        dirty = true;
                    }
                } else if m.hwnd == hwnd
                    && matches!(m.message, WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP)
                {
                    let (px, py) = (m.lParam as i16 as i32, (m.lParam >> 16) as i16 as i32);
                    let (x, y) = (hit_coord(px, s) - l.offset, hit_coord(py, s));
                    if matches!(m.message, WM_LBUTTONDOWN | WM_RBUTTONUP) && self.dismiss_menu_at(p, x, y) {
                        self.pressed = None;
                        self.release();
                        dirty = true;
                        continue;
                    }
                    let (on_card, a) = self.click_at(&l, px, py);
                    if a.is_none() && self.in_popup(x, y) && self.moving.is_none() {
                        self.pressed = None;
                        self.clear_resume = false;
                        continue;
                    }
                    if m.message == WM_LBUTTONDOWN {
                        self.origin = (x, y);
                        self.pressed = a;
                        self.clear_resume = p.search && self.pressed.as_ref().is_some_and(|a| keeps_search(p, a));
                        p.search_failed = false;
                        // Keep item suggestions painted and hittable through mouse-up.
                        if !matches!(self.pressed, Some(Action::SearchItem(_))) {
                            self.release();
                            p.search = false;
                            p.search_selected = false;
                        }
                        if self.pressed == Some(Action::ToggleMini) && (p.minimized || y < BAR) {
                            self.pressed = None;
                            self.press_socket((pt.x, pt.y), (l.x, l.y));
                            SetCapture(hwnd);
                        } else if !on_card
                            && self.pressed.is_none()
                            && !p.minimized
                            && (0..p.width()).contains(&x)
                            && y < BAR
                        {
                            if self.press_bar(p, m.time, (pt.x, pt.y), (l.x, l.y)) {
                                crate::overlay::save_tft_position(None);
                            } else {
                                SetCapture(hwnd);
                            }
                        } else {
                            self.bar_click = None;
                        }
                    } else if m.message == WM_RBUTTONUP {
                        if let Some(a) = a {
                            p.act(a, None, true);
                        }
                        self.clear_resume = false;
                        self.release();
                    } else if self.moving.is_some() {
                        ReleaseCapture();
                        let (save_pos, _) = self.finish_move(p, (pt.x, pt.y));
                        if save_pos {
                            crate::overlay::save_tft_position(p.settings.position);
                        }
                    } else if let Some(start) = self.pressed.take() {
                        let resume = std::mem::take(&mut self.clear_resume);
                        let drop = match a {
                            Some(Action::Cell(i)) => Some(i),
                            Some(Action::ItemSlot(Some((i,_)))) if self.drag.is_some() => Some(i),
                            _ => None,
                        };
                        if self.drag.is_some()
                            && (drop.is_none() || matches!(start, Action::Cell(i) if Some(i)==drop))
                        {
                            self.drag = None;
                            dirty = true;
                            continue;
                        }
                        if a == Some(start.clone())
                            || (drop.is_some() && matches!(start, Action::Add(_) | Action::Cell(_)))
                        {
                            if matches!(start, Action::SearchItem(_)) {
                                self.release();
                            }
                            p.act(start, drop, false);
                            if resume {
                                p.search = true;
                            }
                            if p.search {
                                p.search = self.mode(p);
                                p.search_failed = !p.search;
                            }
                        }
                    }
                    dirty = true;
                } else {
                    TranslateMessage(&m);
                    DispatchMessageW(&m);
                }
            }
            if self.tick_repeat(p, now, &down) {
                dirty = true;
            }
            // A release outside this non-activating window belongs to TFT.
            // Never apply that stale drag on an unrelated future mouse-up.
            if self.move_panel(p, game, (pt.x, pt.y)) {
                let next = layout_for(game, p, self.puck_expanded(p));
                // Only a card side change needs new pixels.
                if (next.offset, next.gutter) != (l.offset, l.gutter) {
                    dirty = true;
                } else if next != l {
                    SetWindowPos(
                        hwnd,
                        null_mut(),
                        next.window.x,
                        next.window.y,
                        0,
                        0,
                        SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER,
                    );
                    move_painted(hwnd, next);
                }
            }
            if !down(1) {
                self.pressed = None;
                self.clear_resume = false;
                if self.moving.is_some() {
                    ReleaseCapture();
                    let (save_pos, toggled) = self.finish_move(p, (pt.x, pt.y));
                    if save_pos {
                        crate::overlay::save_tft_position(p.settings.position);
                    }
                    dirty |= toggled;
                }
            }
            let alt = down(18);
            let win = down(VK_LWIN as i32) || down(VK_RWIN as i32);
            let state = !win && alt && down(FOLD_KEY);
            if state && !self.previous[0] {
                self.release();
                p.search = false;
                p.search_selected = false;
                if down(16) && !self.hits.is_empty() && self.mode(p) {
                    self.nav = Some(0);
                    self.hover = Some(self.hits[0].1.clone());
                } else {
                    p.act(Action::Fold, None, false);
                }
                dirty = true;
            }
            // Capture only Escape while an inline picker is open outside typing/navigation.
            if !p.search && self.nav.is_none() {
                if p.picker_open() && self.keys.is_empty() && !down(1)
                    && RegisterHotKey(null_mut(), KEY_ESC as i32, MOD_NOREPEAT, KEY_ESC) != 0 {
                    self.keys.push(KEY_ESC);
                } else if !p.picker_open() && self.keys.as_slice() == [KEY_ESC] {
                    self.release();
                }
            }
            self.previous = [state];
            dirty |= self.move_drag(p, cursor_x, cursor_y);
        }
        dirty
    }
}
impl Drop for Input {
    fn drop(&mut self) {
        self.release();
    }
}

fn present(r: &mut Renderer, p: &Panel, input: &mut Input, game: Bounds) -> Result<(), String> {
    let l = layout_for(game, p, input.puck_expanded(p));
    let b = l.window;
    #[cfg(feature = "d2d")]
    if let Some(gpu) = &mut r.gpu {
        gpu.prepare(r.hwnd, &l, p, input).map_err(|e| e.to_string())?;
        let result = paint_panel(paint::Target::Gpu(gpu), p, input, &l);
        if result.is_ok() {
            let region = hit_region(&l, input.flyout.as_ref(), input.side_strip.map(|(b, _)| b));
            apply_window_region(r.hwnd, window_region(p, region.clone()));
            set_painted(r.hwnd, l, region);
        }
        gpu.finish().map_err(|e| e.to_string())?;
        result?;
        if !r.visible {
            unsafe { ShowWindow(r.hwnd, SW_SHOWNOACTIVATE); }
            r.visible = true;
        }
        return Ok(());
    }
    let surface = layer_surface(r, b)?;
    paint_panel(paint::Target::Gdi(surface), p, input, &l)?;
    let region = hit_region(&l, input.flyout.as_ref(), input.side_strip.map(|(b, _)| b));
    apply_window_region(r.hwnd, window_region(p, region.clone()));
    set_painted(r.hwnd, l, region);
    show_layer(r, b)
}

fn layer_surface(r: &mut Renderer, b: Bounds) -> Result<&Surface, String> {
    if r.surface
        .as_ref()
        .is_none_or(|s| s.width != b.width || s.height != b.height)
    {
        let text = r.surface.as_mut().and_then(|s| s.tft_text.take());
        let mut surface = Surface::new(b.width, b.height)?;
        surface.tft_text = Some(match text {
            Some(text) => text,
            None => Type::new().map_err(|e| e.to_string())?,
        });
        r.surface = Some(surface);
    }
    Ok(r.surface.as_ref().unwrap())
}

fn show_layer(r: &mut Renderer, b: Bounds) -> Result<(), String> {
    show_layer_alpha(r, b, 255)
}

fn show_layer_alpha(r: &mut Renderer, b: Bounds, opacity: u8) -> Result<(), String> {
    r.update_layer(b, opacity, "TFT panel update failed")?;
    r.show_if_hidden();
    Ok(())
}

// A process snapshot can take tens of milliseconds on a busy desktop.
// Verify each new foreground window once and retain the identity while that
// exact HWND and PID still exist. Never open a handle to the game process.
#[derive(Default)]
struct GameWindow {
    verified: Option<(HWND, u32)>,
    rejected: Option<(HWND, u32)>,
    /// Set when the verified game PID itself exits (a genuinely finished game, not just an HWND swap).
    ended: bool,
}

impl GameWindow {
    fn active(&mut self, foreground: HWND) -> Option<Bounds> {
        if let Some((hwnd, owner)) = self.verified {
            let mut pid = 0;
            unsafe {
                GetWindowThreadProcessId(hwnd, &mut pid);
            }
            if pid == owner {
                return if hwnd == foreground {
                    bounds(hwnd, &[owner])
                } else {
                    None
                };
            }
            self.verified = None;
            self.rejected = None;
            if let Ok(list) = crate::windows::process::matching(&["TFTClient-Win64-Shipping.exe"]) {
                self.ended = !list.iter().any(|p| p.pid == owner);
            }
            return None;
        }
        let mut pid = 0;
        unsafe {
            GetWindowThreadProcessId(foreground, &mut pid);
        }
        if pid == 0 || self.rejected == Some((foreground, pid)) {
            return None;
        }
        let found = crate::windows::process::matching(&["TFTClient-Win64-Shipping.exe"]).ok()?;
        if !found.iter().any(|p| p.pid == pid) {
            self.rejected = Some((foreground, pid));
            return None;
        }
        let b = bounds(foreground, &[pid])?;
        self.verified = Some((foreground, pid));
        self.ended = false;
        Some(b)
    }
}

fn run(settings: TftSettings, rx: mpsc::Receiver<TftSettings>) -> Result<(), String> {
    let mut recap = shop::Recap::new();
    let result = run_inner(settings, rx, &mut recap);
    recap.end_game();
    crate::tft::game_tracks::flush(Duration::from_millis(500));
    result
}

fn run_inner(
    mut settings: TftSettings,
    rx: mpsc::Receiver<TftSettings>,
    recap: &mut shop::Recap,
) -> Result<(), String> {
    let mut window = GameWindow::default();
    let vision = capture_mode::VisionGate::default();
    let mut shop = shop::Live::with_vision(vision.clone());
    let mut recorder = None;
    let mut client_log = None;
    let mut cheat = cheat::Live::default();
    let mut last_eog_seq = crate::tft::game_tracks::latest_eog().map_or(0, |n| n.seq);
    let mut shop_clear = false;
    let mut last = None;
    let mut renderer = None;
    let mut input = Input::default();
    let mut panel = Panel::default();
    let (mut tx, mut updates) = mpsc::channel();
    let mut delay = Duration::ZERO;
    let mut revision = 0;
    let mut saved_plan: Option<plan::SavedPlan> = None;
    let mut last_minimized = settings.minimized;
    let mut capture = capture_mode::CaptureMode::new(vision.clone());
    let mut cached_account: Option<String> = None;
    let mut last_account_check: Option<Instant> = None;
    let mut last_account_match: Option<(Option<String>, u64)> = None;
    loop {
        let mut dirty = false;
        match rx.recv_timeout(delay) {
            Ok(s) => {
                settings = keep_live_preferences(s, settings);
                panel.configure(settings);
                input.release();
                dirty = true;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
            _ => (),
        }
        let focused = window.active(unsafe { GetForegroundWindow() });
        // Read even while unfocused, so a new match or a star-up is not missed.
        if window.verified.is_none() {
            client_log = None;
        } else if client_log.is_none() {
            client_log = shop::ClientLog::start();
        }
        // The lobby and the match share one window, so focus alone is not enough.
        let in_match = client_log.as_ref().is_some_and(shop::ClientLog::in_match);
        // Only a match in front is read and recorded; a dev preview just draws the panel.
        let active = focused.filter(|_| in_match);
        capture.poll(Instant::now(), window.ended || !in_match);
        let logged = client_log.as_mut().map(shop::ClientLog::poll).unwrap_or_default();
        // Pass only replayed stars here so live_stars are not counted twice.
        let replay_end = logged.stars.len().saturating_sub(logged.live_stars.len());
        dirty |= panel.log_match_at(
            logged.seen.as_deref(),
            logged.seen_at,
            logged.joined.as_deref(),
            logged.joined_at,
            &logged.stars[..replay_end],
        );
        dirty |= panel.apply_live_stars(&logged.live_stars);
        if window.verified.is_some() {
            let match_key = (panel.match_id.clone(), panel.match_started_at);
            let match_changed = last_account_match.as_ref() != Some(&match_key);
            let retry_due = cached_account.is_none()
                && last_account_check.is_none_or(|t| t.elapsed() >= Duration::from_secs(5));
            if match_changed || retry_due {
                cached_account = crate::tft::augment_picks::active_account();
                last_account_check = Some(Instant::now());
                last_account_match = Some(match_key);
            }
            recap.sync_match(
                cached_account.as_deref(),
                panel.match_id.as_deref(),
                panel.match_started_at,
            );
            recap.star_ups(&logged.live_stars, !logged.purchases.is_empty(), panel.catalog.as_ref());
        }
        match logged.view_scouting {
            Some(true) => recap.enter_scouting(),
            Some(false) => recap.confirm_own_view(),
            // The client may never log the return, so the pause ends with the log's own lease.
            None if !logged.scouting => recap.confirm_own_view(),
            None => (),
        }
        if let Some(notice) = crate::tft::game_tracks::latest_eog() {
            if notice.seq != last_eog_seq {
                last_eog_seq = notice.seq;
                if recap.matches_eog(notice.game_id, notice.approx_start_ms) {
                    recap.eliminate_and_flush();
                    crate::tft::game_tracks::flush(Duration::from_millis(500));
                }
            }
        }
        if let Some((old_start, new_start, id)) = panel.augment_reconcile.take() {
            if let Some(account) = recap
                .pinned_account()
                .or_else(|| cached_account.clone())
            {
                crate::tft::game_tracks::reconcile(&account, old_start, new_start, &id);
            }
            if let Some(account) = cached_account
                .clone()
                .or_else(crate::tft::augment_picks::active_account)
            {
                crate::tft::augment_picks::reconcile(&account, old_start, new_start, &id);
            }
        }
        // Keep the last published layers visible if the snipping UI takes focus.
        if in_match && active.is_none() && capture.seconds_left(Instant::now()).is_some() {
            recap.pause();
            delay = Duration::from_millis(20);
            continue;
        }
        delay = Duration::from_millis(150);
        if window.ended && renderer.is_some() {
            window.ended = false;
            // The plan stays saved: a crashed client rejoins the same match, and
            // only joining a new one empties the planner.
            saved_plan = None;
            renderer = None;
            if cheat.end_game() {
                crate::overlay::save_tft_cheat_banner(panel.settings);
            }
            recap.end_game();
            crate::tft::game_tracks::flush(Duration::from_millis(500));
            cached_account = None;
            last_account_check = None;
            last_account_match = None;
            recorder = None;
            input = Input::default();
            panel = Panel::default();
            (tx, updates) = mpsc::channel();
        }
        let game = panel_area(active, PREVIEW, focused, last)
            .filter(|_| Tab::enabled(settings).next().is_some());
        if active.is_none() || game.is_none() {
            shop = shop::Live::with_vision(vision.clone());
            recap.pause();
            if cheat.pause() {
                crate::overlay::save_tft_cheat_banner(panel.settings);
            }
        }
        let Some(game) = game else {
            if let Some(r) = renderer.as_mut() {
                Renderer::hide(r);
            }
            input.release();
            input.pressed = None;
            input.drag = None;
            input.moving = None;
            input.hover = None;
            panel.search = false;
            panel.search_selected = false;
            panel.comp_versions_open = false;
            panel.stats.stop();
            panel.item_users.stop_hover();
            last = None;
            continue;
        };
        delay = Duration::from_millis(20);
        if renderer.is_none() {
            panel.configure(settings);
            panel.minimized = settings.minimized;
            last_minimized = panel.minimized;
            let restored = panel.load_saved_plan();
            renderer = Some(Renderer::create(true)?);
            tauri::async_runtime::spawn(data::load(tx.clone()));
            if restored {
                if let Some(id) = panel.pin.clone() {
                    tauri::async_runtime::spawn(data::guide(tx.clone(), id));
                }
            }
            let current_pin = crate::tft::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire);
            // Also after a restore: the pin may have changed in the app while the overlay was off.
            revision = current_pin.wrapping_sub(2);
            saved_plan = Some(panel.plan_snapshot());
            dirty = true;
        }
        if renderer.as_ref().is_some_and(Renderer::capture_invalid) {
            if let Ok(replacement) = Renderer::create(true) {
                renderer = Some(replacement);
                last = None;
            }
        }
        if crate::tft::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire) != revision {
            if let Ok((pin, current)) = crate::tft::tft_pinned_comp_with_revision() {
                revision = current;
                let explicit = crate::tft::pin_revision_explicit(current);
                if let Some(id) = panel.apply_external_pin(pin, explicit) {
                    tauri::async_runtime::spawn(data::guide(tx.clone(), id));
                }
                dirty = true;
            }
        }
        for change in updates.try_iter() {
            if matches!(change, data::Update::Icons(_)) { cheat.refresh_art(); }
            dirty = true;
            let art = panel.receive(change);
            if !art.is_empty() {
                tauri::async_runtime::spawn(data::fetch_rating_art(tx.clone(), art));
            }
        }
        for resume in panel.take_catalog_resumes() {
            dirty = true;
            tauri::async_runtime::spawn(data::retry_feed(tx.clone(), resume));
        }
        if let Some((gen, catalog, comps)) = panel.take_smeech_refresh() {
            tauri::async_runtime::spawn(data::smeech(tx.clone(), gen, catalog, comps));
        }
        let r = renderer.as_mut().unwrap();
        let previous = panel.comp_detail.clone();
        dirty |= input.poll(r.hwnd, &mut panel, game);
        if let Some(target) = panel.take_feed_retry().or_else(|| panel.take_recovery_retry()) {
            dirty = true;
            if target == plan::RetryTarget::Catalog {
                tauri::async_runtime::spawn(data::retry_catalog(tx.clone()));
            } else {
                tauri::async_runtime::spawn(data::retry_feed(tx.clone(), target));
            }
        }
        if panel.comp_detail != previous {
            if let Some(id) = panel.comp_detail.clone().filter(|id| id.starts_with("lacasita:")) {
                let set = panel.comps.iter().find(|c| c.id == id).and_then(|c| c.set);
                let tx = tx.clone();
                tauri::async_runtime::spawn(async move {
                    match crate::tft::tft_comp_detail(id.clone(), set).await {
                        Ok(Some(entry)) => {
                            let meta = plan::FeedMeta {
                                fetched_at: entry.fetched_at,
                                stale: entry.stale,
                                old_set: entry.old_set,
                                bundled: entry.bundled,
                                set: entry.set,
                                failure: entry.failure,
                            };
                            let _ = tx.send(data::Update::CompDetail(Box::new(entry.data), meta));
                        }
                        Err(error) => {
                            let _ = tx.send(data::Update::CompDetailFailed(id, error.kind));
                        }
                        Ok(None) => (),
                    }
                });
            }
        }
        dirty |= panel.sync_item_hover(input.hover.as_ref());
        let tools_guide = panel.tab == Tab::Tools
            && panel.tools.sheet.is_some_and(|i| {
                i == tools::TECH_VAULT
                    || tools::DATA.sheets.get(i).is_some_and(|s| s.id == "encounters")
            });
        let guide_active = !panel.folded
            && !panel.minimized
            && (panel.tab == Tab::Plan || (panel.tab == Tab::Comps && panel.comp_detail.is_some()) || tools_guide);
        dirty |= panel.bamboo.sync(guide_active);
        let snapshot = panel.plan_snapshot();
        if saved_plan.as_ref() != Some(&snapshot) {
            panel.save_plan();
            saved_plan = Some(snapshot);
        }
        if panel.settings.planner_traits_collapsed != settings.planner_traits_collapsed {
            settings.planner_traits_collapsed = panel.settings.planner_traits_collapsed;
            crate::overlay::save_tft_planner_traits(settings.planner_traits_collapsed);
        }
        if panel.settings.comp_guide_collapsed != settings.comp_guide_collapsed {
            settings.comp_guide_collapsed = panel.settings.comp_guide_collapsed;
            crate::overlay::save_tft_comp_guide(settings.comp_guide_collapsed);
        }
        if panel.minimized != last_minimized {
            last_minimized = panel.minimized;
            panel.settings.minimized = panel.minimized;
            crate::overlay::save_tft_minimized(panel.minimized);
        }
        #[cfg(feature = "d2d")]
        if let Some(gpu) = &r.gpu {
            dirty |= gpu.animating();
        }
        let exploring = !panel.minimized && !panel.folded && panel.tab == Tab::Explorer;
        if exploring { panel.stats.load_common_stars(); }
        dirty |= panel.stats.sync(exploring);
        if !r.capture_invalid() && (dirty || last != Some(game)) {
            let focus = input.nav;
            present(r, &panel, &mut input, game)?;
            if input.nav != focus {
                // The focus ring was drawn before its new place was known.
                present(r, &panel, &mut input, game)?;
            }
            if let Some((_, limit)) = input.side_strip {
                match panel.side_strip_kind() {
                    Some(plan::SideStrip::CompGuide) => panel.comp_guide_offset = panel.comp_guide_offset.min(limit),
                    _ => panel.planner_trait_offset = panel.planner_trait_offset.min(limit),
                }
            } else if panel.units.is_empty() {
                panel.planner_trait_offset = 0;
            }
            last = Some(game);
            let l = layout_for(game, &panel, input.puck_expanded(&panel));
            shop_clear = shop::clear_of_panel(game, &l);
        }
        // A previewed panel can be captured, so a match is read only once it is excluded again.
        let clean = !PREVIEW || r.capture_invalid() || capture_mode::set_preview_panel(r.hwnd, in_match);
        if active.is_none() {
            // Already paused above.
        } else if !capture.reads_paused() && clean {
            let target = active.zip(window.verified);
            let record_vision = vision_allowed(settings.vision_recording, cfg!(debug_assertions));
            if let Some((_, (_, pid))) = target.filter(|_| record_vision) {
                if recorder.as_ref().is_none_or(|(owner, _)| *owner != pid) {
                    recorder = shop::Recorder::start().map(|handle| (pid, handle));
                }
            }
            let recording = recorder.as_ref().filter(|_| record_vision).map(|(_, handle)| handle);
            shop.poll(target, &panel, dirty, shop_clear, recording, logged);
            for signal in shop.drain_cheat() {
                cheat.observe(signal, Instant::now());
            }
            for unit in shop.drain_recap_bought() {
                recap.bought(unit);
            }
            for frame in shop.drain_recap() {
                recap.observe(frame, panel.catalog.as_ref());
            }
        } else {
            recap.pause();
        }
        let mut layout = layout_for(game, &panel, input.puck_expanded(&panel));
        let reach = panel.side_strip_reach();
        if let Some(([x, y, _, h], _)) = input.side_strip.filter(|_| reach != 0) {
            // Include the handle even while hidden, so the banner stays put on hover.
            let (x, w) = (if x < 0 { -reach } else { x }, reach);
            let px = |n: i32| (n as f32 * layout.scale).round() as i32;
            layout.side_strip = Some(Bounds {
                x: layout.window.x + px(layout.offset + x),
                y: layout.y + px(y),
                width: px(layout.offset + x + w) - px(layout.offset + x),
                height: px(y + h) - px(y),
            });
        }
        if cheat.poll(active, &mut panel, &layout, &mut capture) {
            crate::overlay::save_tft_cheat_banner(panel.settings);
        }
        settings.position = panel.settings.position;
        settings.cheat_banner = panel.settings.cheat_banner;
        settings.cheat_banner_collapsed = panel.settings.cheat_banner_collapsed;
        settings.minimized = panel.minimized;
        if input.moving.is_some() || cheat.dragging() {
            delay = Duration::from_millis(5);
        } else if input.repeat.is_some() {
            delay = Duration::from_millis(10);
        }
    }
}

mod shop;
mod vision;

pub(super) use cheat::banner::window_proc as banner_window_proc;

fn vision_allowed(record: bool, debug_build: bool) -> bool {
    debug_build && record
}

fn keep_live_preferences(mut incoming: TftSettings, live: TftSettings) -> TftSettings {
    incoming.cheat_banner = live.cheat_banner.or(incoming.cheat_banner);
    incoming.cheat_banner_collapsed = live.cheat_banner_collapsed;
    incoming.planner_traits_collapsed = live.planner_traits_collapsed;
    incoming.comp_guide_collapsed = live.comp_guide_collapsed;
    incoming
}

fn paint_panel(surface: paint::Target<'_>, p: &Panel, input: &mut Input, l: &Layout) -> Result<(), String> {
    let mut canvas = paint::Canvas {
        surface,
        panel: p,
        hits: vec![],
        scale: l.scale,
        offset: l.offset,
        gutter: l.gutter,
        height: l.height,
        hover: input.hover.clone(),
        focus: input.nav,
        hover_index: input.nav.or(input.hover_index),
        scrollbar: None, picker_hits: None,
        clip_y: None,
        drag: input.drag.as_ref(),
        flyout: None,
        side_strip: None,
    };
    canvas.draw()?;
    input.scroll_limit = canvas.scrollbar.map_or(0, |(_, limit)| limit);
    if let Some((strip, _)) = canvas.side_strip {
        if let Some((b, action)) = input.nav.and_then(|i| canvas.hits.get(i)) {
            if in_box(&strip, b[0], b[1]) {
                input.hover = Some(action.clone());
            }
        }
    }
    input.hits = canvas.hits;
    if std::mem::take(&mut input.focus_versions_trigger) {
        input.nav = input.hits.iter().position(|(_, a)| matches!(a, Action::CompVersionsMenu(_)));
    }
    if p.versions_menu_open() {
        // Rows differ in height, so scrolling can leave fewer of them on screen.
        input.nav = input.nav.map(|i| i.min(input.hits.len().saturating_sub(1)));
    }
    input.flyout = canvas.flyout;
    input.side_strip = canvas.side_strip;
    input.picker_hits = canvas.picker_hits;
    input.picker_snapshot = Some(PickerSnapshot::of(p));
    Ok(())
}
