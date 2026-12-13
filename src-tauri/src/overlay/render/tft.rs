//! TFT uses a separate, panel-sized non-activating window. No game hooks.
mod data;
mod native;
mod paint;
pub(super) use native::Typeface;
mod plan;

use super::*;
use crate::overlay::{TftSettings, TftSide};
use plan::{Action, Panel, Tab};
use std::result::Result::Ok;
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::*;
#[cfg(test)]
mod probe;

/// Dev builds keep the panel up without TFT in front, and visible in
/// screenshots, so it can be reviewed on the desktop. Release builds never do.
pub(super) const PREVIEW: bool = cfg!(all(debug_assertions, not(test)));

type Box2 = [i32; 4];
type Hit = (Box2, Action);

#[derive(Default)]
pub(crate) struct Controller(Mutex<Option<mpsc::Sender<TftSettings>>>);

impl Controller {
    pub(crate) fn apply(&self, settings: TftSettings) -> Result<(), String> {
        let mut slot = self.0.lock().map_err(|e| e.to_string())?;
        if !settings.enabled {
            slot.take();
        } else if !slot.as_ref().is_some_and(|s| s.send(settings).is_ok()) {
            let (tx, rx) = mpsc::channel();
            std::thread::Builder::new()
                .name("tft-overlay".into())
                .spawn(move || {
                    unsafe {
                        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
                    }
                    if let Err(e) = run(settings, rx) {
                        eprintln!("TFT overlay: {e}");
                    }
                })
                .map_err(|e| e.to_string())?;
            *slot = Some(tx);
        }
        Ok(())
    }
}

pub(super) unsafe extern "system" fn panel_proc(
    hwnd: HWND,
    msg: u32,
    w: WPARAM,
    l: LPARAM,
) -> LRESULT {
    match msg {
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        WM_SETCURSOR => {
            SetCursor(LoadCursorW(null_mut(), IDC_HAND));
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
    Bounds {
        x: 0,
        y: 0,
        width,
        height,
    }
}

const WIDTH: i32 = 426;
const CARD: i32 = 330;

impl Panel {
    fn width(&self) -> i32 {
        if !self.folded && self.tab == Tab::Comps && self.overview {
            946
        } else {
            WIDTH
        }
    }

    fn gutter(&self) -> i32 {
        if self.folded {
            0
        } else {
            CARD
        }
    }

    fn offset(&self) -> i32 {
        if self.settings.side == TftSide::Right {
            self.gutter()
        } else {
            0
        }
    }
}

fn layout(game: Bounds, p: &Panel) -> (Bounds, f32, i32) {
    let desired = game.height as f32 / 1080. * p.settings.scale as f32 / 100.;
    let logical = p.width() + p.gutter();
    let scale = desired
        .max(0.82)
        .min(game.height as f32 * 0.8 / 540.)
        .min((game.width - 28) as f32 / logical as f32);
    let height = if p.folded {
        if p.units.is_empty() || !p.settings.team_planner {
            86
        } else {
            46 + 64 * p.units.len().div_ceil(12) as i32
                + if p.carousel().is_empty() { 0 } else { 42 }
        }
    } else if p.tab == Tab::Items && !p.item_list {
        ((game.height as f32 * 0.80 / scale) as i32).min(670)
    } else {
        ((game.height as f32 * 0.80 / scale) as i32).min(796)
    };
    let width = (logical as f32 * scale).round() as i32;
    let inset = 14;
    let x = if p.settings.side == TftSide::Left {
        game.x + inset
    } else {
        game.x + game.width - width - inset
    };
    (
        Bounds {
            x,
            y: game.y + game.height / 25,
            width,
            height: (height as f32 * scale).round() as i32,
        },
        scale,
        height,
    )
}

#[derive(PartialEq)]
struct Drag {
    id: String,
    target: Option<u8>,
    x: i32,
    y: i32,
}

#[derive(Default)]
struct Input {
    missing: std::collections::BTreeMap<String, String>,
    requested: std::collections::BTreeSet<String>,
    hits: Vec<Hit>,
    hover: Option<Action>,
    pressed: Option<Action>,
    origin: (i32, i32),
    drag: Option<Drag>,
    keys: Vec<u32>,
    nav: Option<usize>,
    previous: [bool; 2],
}

impl Input {
    fn release(&mut self) {
        for key in self.keys.drain(..) {
            unsafe {
                UnregisterHotKey(null_mut(), key as i32);
            }
        }
        self.nav = None;
    }
    fn mode(&mut self, search: bool) -> bool {
        self.release();
        // Windows delivers only these keys while the player explicitly edits.
        let mut keys = vec![8, 13, 27, 32];
        if search {
            keys.extend(48..=57);
            keys.extend(65..=90);
        } else {
            keys.extend([9, 37, 38, 39, 40, 46]);
        }
        for key in keys {
            if unsafe { RegisterHotKey(null_mut(), key as i32, MOD_NOREPEAT, key) } == 0 {
                self.release();
                return false;
            }
            self.keys.push(key);
        }
        true
    }
    fn hit(&self, x: i32, y: i32) -> Option<Action> {
        self.hits
            .iter()
            .rev()
            .find(|([l, t, w, h], _)| x >= *l && x < l + w && y >= *t && y < t + h)
            .map(|h| h.1.clone())
    }
    fn key(&mut self, p: &mut Panel, k: u32) {
        if p.search {
            match k {
                13 | 27 => {
                    p.search = false;
                    self.release();
                }
                8 => {
                    p.query.pop();
                }
                32 | 48..=57 | 65..=90 if p.query.len() < 32 => {
                    p.query.push((k as u8 as char).to_ascii_lowercase())
                }
                _ => (),
            }
            p.page = 0;
        } else if let Some(i) = self.nav {
            let n = self.hits.len();
            if n == 0 {
                self.release();
                return;
            }
            match k {
                27 => self.release(),
                13 | 32 | 46 => {
                    if let Some((_, a)) = self.hits.get(i) {
                        if *a != Action::Search {
                            p.act(a.clone(), None, k == 46);
                        }
                    }
                    self.release();
                }
                _ => {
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
    fn move_drag(&mut self, p: &Panel, x: i32, y: i32) -> bool {
        if self.pressed.is_none() {
            return self.drag.take().is_some();
        }
        let next = if !p.folded
            && p.tab == Tab::Plan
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
                    Some(Action::Cell(i) | Action::Done(i)) => match self.pressed {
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

    fn poll(&mut self, hwnd: HWND, p: &mut Panel, game: Bounds) -> bool {
        let (b, s, _) = layout(game, p);
        let mut dirty = false;
        unsafe {
            let mut pt = POINT::default();
            GetCursorPos(&mut pt);
            let cursor_x = ((pt.x - b.x) as f32 / s).floor() as i32 - p.offset();
            let cursor_y = ((pt.y - b.y) as f32 / s).floor() as i32;
            let hit = self.hit(cursor_x, cursor_y);
            if self.nav.is_none() && self.hover != hit {
                if let Some(Action::Component(id)) = &hit {
                    p.component = Some(id.clone());
                }
                self.hover = hit.clone();
                dirty = true;
            }
            let down = |k| GetAsyncKeyState(k) < 0;
            if !self.keys.is_empty() && (down(1) || down(2)) && hit != Some(Action::Search) {
                self.release();
                p.search = false;
                dirty = true;
            }
            let mut m = MSG::default();
            while PeekMessageW(&mut m, null_mut(), 0, 0, PM_REMOVE) != 0 {
                if m.message == WM_HOTKEY {
                    if self.keys.contains(&(m.wParam as u32)) {
                        self.key(p, m.wParam as u32);
                        dirty = true;
                    }
                } else if m.hwnd == hwnd && m.message == WM_MOUSEWHEEL {
                    let step = if (m.wParam >> 16) as i16 > 0 { -1 } else { 1 };
                    if let Some((_, action)) =
                        self.hits.iter().find(|(_, a)| *a == Action::Page(step))
                    {
                        p.act(action.clone(), None, false);
                        self.release();
                        dirty = true;
                    }
                } else if m.hwnd == hwnd
                    && matches!(m.message, WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONUP)
                {
                    let x = (m.lParam as i16 as f32 / s) as i32 - p.offset();
                    let y = ((m.lParam >> 16) as i16 as f32 / s) as i32;
                    let a = self.hit(x, y);
                    if m.message == WM_LBUTTONDOWN {
                        self.origin = (x, y);
                        self.pressed = a;
                        p.search_failed = false;
                        self.release();
                        p.search = false;
                    } else if m.message == WM_RBUTTONUP {
                        if let Some(a) = a {
                            p.act(a, None, true);
                        }
                        self.release();
                    } else if let Some(start) = self.pressed.take() {
                        let drop = match a {
                            Some(Action::Cell(i)) => Some(i),
                            Some(Action::Done(i)) if self.drag.is_some() => Some(i),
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
                            p.act(start, drop, false);
                            if p.search {
                                p.search = self.mode(true);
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
            // A release outside this non-activating window belongs to TFT.
            // Never apply that stale drag on an unrelated future mouse-up.
            if !down(1) {
                self.pressed = None;
            }
            let settings = p.settings;
            let alt = down(18);
            let states = [
                down(settings.fold_key as i32) && alt == settings.fold_alt,
                down(settings.planner_key as i32)
                    && alt == settings.planner_alt
                    && settings.team_planner,
            ];
            for (i, &on) in states.iter().enumerate() {
                if on && !self.previous[i] {
                    self.release();
                    p.search = false;
                    if down(16) && !p.folded && !self.hits.is_empty() && self.mode(false) {
                        self.nav = Some(0);
                        self.hover = Some(self.hits[0].1.clone());
                    } else {
                        p.act(
                            if i == 0 {
                                Action::Fold
                            } else {
                                Action::Open(Tab::Plan)
                            },
                            None,
                            false,
                        );
                    }
                    dirty = true;
                }
            }
            self.previous = states;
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
    let (b, scale, height) = layout(game, p);
    if r.surface
        .as_ref()
        .is_none_or(|s| s.width != b.width || s.height != b.height)
    {
        let mut surface = Surface::new(b.width, b.height)?;
        surface.tft_font = Typeface::new();
        r.surface = Some(surface);
    }
    let surface = r.surface.as_ref().unwrap();
    let mut canvas = paint::Canvas {
        surface,
        panel: p,
        missing: Default::default(),
        hits: vec![],
        scale,
        height,
        hover: input.hover.clone(),
        focus: input.nav,
        drag: input.drag.as_ref(),
    };
    canvas.draw()?;
    input.hits = canvas.hits;
    input.missing = canvas.missing.into_inner();
    unsafe {
        status(GdipFlush(surface.graphics, FlushIntentionSync))?;
        let alpha = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: (p.settings.opacity as u16 * 255 / 100) as u8,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        if UpdateLayeredWindow(
            r.hwnd,
            null_mut(),
            &POINT { x: b.x, y: b.y },
            &SIZE {
                cx: b.width,
                cy: b.height,
            },
            surface.dc,
            &POINT::default(),
            0,
            &alpha,
            ULW_ALPHA,
        ) == 0
        {
            return Err("TFT panel update failed".into());
        }
        if !r.visible {
            SetWindowPos(
                r.hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            r.visible = true;
        }
    }
    Ok(())
}

// A process snapshot can take tens of milliseconds on a busy desktop.
// Verify each new foreground window once and retain the identity while that
// exact HWND and PID still exist. Never open a handle to the game process.
#[derive(Default)]
struct GameWindow {
    verified: Option<(HWND, u32)>,
    rejected: Option<(HWND, u32)>,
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
            // Give the worker a tick to discard the previous game's state.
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
        Some(b)
    }
}

fn run(mut settings: TftSettings, rx: mpsc::Receiver<TftSettings>) -> Result<(), String> {
    let mut window = GameWindow::default();
    let mut last = None;
    let mut renderer = None;
    let mut input = Input::default();
    let mut panel = Panel::default();
    let (mut tx, mut updates) = mpsc::channel();
    let mut delay = Duration::ZERO;
    let mut revision = 0;
    let mut art_task: Option<tauri::async_runtime::JoinHandle<()>> = None;
    let mut last_paint = Instant::now();
    let mut art_dirty = false;
    loop {
        let mut dirty = false;
        match rx.recv_timeout(delay) {
            Ok(s) => {
                settings = s;
                panel.configure(s);
                input.release();
                dirty = true;
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
            _ => (),
        }
        let mut game = window.active(unsafe { GetForegroundWindow() });
        if PREVIEW && game.is_none() {
            game = last.or_else(|| Some(desktop()));
        }
        delay = Duration::from_millis(150);
        if !PREVIEW && window.verified.is_none() && renderer.is_some() {
            renderer = None;
            input = Input::default();
            panel = Panel::default();
            (tx, updates) = mpsc::channel();
            if let Some(task) = art_task.take() {
                task.abort();
            }
        }
        if game.is_none() || Tab::enabled(settings).next().is_none() {
            if let Some(r) = renderer.as_mut() {
                Renderer::hide(r);
            }
            input.release();
            input.pressed = None;
            input.drag = None;
            input.hover = None;
            panel.search = false;
            last = None;
            continue;
        }
        let game = game.unwrap();
        delay = Duration::from_millis(20);
        if renderer.is_none() {
            panel.configure(settings);
            panel.folded = settings.start_collapsed;
            renderer = Some(Renderer::create(true)?);
            tauri::async_runtime::spawn(data::load(tx.clone()));
            revision = crate::tft::PIN_REVISION
                .load(std::sync::atomic::Ordering::Acquire)
                .wrapping_sub(1);
            dirty = true;
        }
        let current = crate::tft::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire);
        if current != revision {
            if let Ok(pin) = crate::tft::tft_pinned_comp_get() {
                revision = current;
                panel.pin = pin.clone();
                panel.guide = None;
                panel.guide_open = false;
                panel.restore();
                if let Some(id) = pin {
                    tauri::async_runtime::spawn(data::guide(tx.clone(), id));
                }
                dirty = true;
            }
        }
        for change in updates.try_iter() {
            if matches!(change, data::Update::Icon(..)) {
                art_dirty = true;
            } else {
                dirty = true;
            }
            panel.receive(change);
        }
        dirty |= art_dirty && last_paint.elapsed() >= Duration::from_millis(180);
        let r = renderer.as_mut().unwrap();
        dirty |= input.poll(r.hwnd, &mut panel, game);
        if dirty || last != Some(game) {
            present(r, &panel, &mut input, game)?;
            last = Some(game);
            last_paint = Instant::now();
            art_dirty = false;
        }
        if !input.missing.is_empty()
            && art_task
                .as_ref()
                .is_none_or(|task| task.inner().is_finished())
        {
            let icons: Vec<_> = std::mem::take(&mut input.missing)
                .into_iter()
                .filter(|(id, _)| input.requested.insert(id.clone()))
                .collect();
            if !icons.is_empty() {
                art_task = Some(tauri::async_runtime::spawn(data::art(tx.clone(), icons)));
            }
        }
    }
}

// Keep screen reading out of release builds until full-frame calibration passes.
#[cfg(test)]
mod shop;
#[cfg(test)]
mod vision;
