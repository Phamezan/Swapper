//! Screenshot visibility belongs to the TFT overlay thread and its vision worker.
use super::{Duration, Instant};
use std::cell::RefCell;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, TryLockError};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, ShowWindow, SW_HIDE};

#[derive(Default)]
struct Windows {
    scoped: bool,
    visible: bool,
    handles: Vec<(HWND, u32)>,
    invalid: Vec<HWND>,
}

thread_local! {
    static WINDOWS: RefCell<Windows> = RefCell::new(Windows::default());
}

pub(in crate::overlay::render) fn register(hwnd: HWND, excluded: u32) -> Result<(), String> {
    WINDOWS.with(|windows| {
        let mut windows = windows.borrow_mut();
        let affinity = if windows.visible { WDA_NONE } else { excluded };
        // Only the TFT thread reads the screen; other overlays may stay capturable on old Windows.
        if unsafe { SetWindowDisplayAffinity(hwnd, affinity) } == 0 && windows.scoped {
            return Err("Could not set overlay window capture affinity".into());
        }
        if windows.scoped {
            windows.handles.push((hwnd, excluded));
        }
        Ok(())
    })
}

pub(in crate::overlay::render) fn unregister(hwnd: HWND) {
    WINDOWS.with(|windows| {
        let mut windows = windows.borrow_mut();
        windows.handles.retain(|(handle, _)| *handle != hwnd);
        windows.invalid.retain(|handle| *handle != hwnd);
    });
}

pub(in crate::overlay::render) fn invalid(hwnd: HWND) -> bool {
    WINDOWS.with(|windows| windows.borrow().invalid.contains(&hwnd))
}

/// A dev panel can be captured outside a match, but a real match still needs clean vision.
pub(super) fn set_preview_panel(hwnd: HWND, in_match: bool) -> bool {
    WINDOWS.with(|windows| {
        let mut windows = windows.borrow_mut();
        let visible = windows.visible;
        let Some((_, excluded)) = windows.handles.iter_mut().find(|(handle, _)| *handle == hwnd)
            else { return false };
        let affinity = if in_match { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE };
        if *excluded == affinity { return true; }
        if !visible && unsafe { SetWindowDisplayAffinity(hwnd, affinity) } == 0 { return false; }
        *excluded = affinity;
        true
    })
}

fn set_visible(visible: bool) -> bool {
    WINDOWS.with(|windows| {
        let mut windows = windows.borrow_mut();
        windows.visible = visible;
        let mut failed = Vec::new();
        for &(hwnd, excluded) in &windows.handles {
            let affinity = if visible { WDA_NONE } else { excluded };
            if unsafe { SetWindowDisplayAffinity(hwnd, affinity) } == 0 {
                failed.push(hwnd);
            }
        }
        if visible {
            return failed.is_empty();
        }
        // An unprotected window must stay hidden even after vision resumes.
        for hwnd in failed {
            unsafe { ShowWindow(hwnd, SW_HIDE); }
            windows.handles.retain(|(handle, _)| *handle != hwnd);
            windows.invalid.push(hwnd);
        }
        true
    })
}

#[derive(Clone, Default)]
pub(super) struct VisionGate(Arc<ReadState>);

#[derive(Default)]
struct ReadState {
    read: Mutex<()>,
    epoch: AtomicU64,
}

impl VisionGate {
    pub(super) fn epoch(&self) -> u64 {
        self.0.epoch.load(Ordering::Acquire)
    }

    pub(super) fn read(&self, epoch: u64) -> Option<MutexGuard<'_, ()>> {
        let read = self.0.read.lock().unwrap_or_else(|e| e.into_inner());
        (epoch == self.epoch()).then_some(read)
    }

    fn try_pause(&self) -> bool {
        let _read = match self.0.read.try_lock() {
            Ok(guard) => guard,
            Err(TryLockError::Poisoned(err)) => err.into_inner(),
            Err(TryLockError::WouldBlock) => return false,
        };
        // Any queued job created before the pause must also skip capture.
        self.0.epoch.fetch_add(1, Ordering::AcqRel);
        true
    }
}

#[derive(Default)]
enum State {
    #[default]
    Idle,
    WaitingForVision,
    VisibleUntil(Instant),
    Restoring,
}

impl State {
    fn request(&mut self) {
        if matches!(self, Self::Idle) { *self = Self::WaitingForVision; }
    }

    fn shown(&mut self, now: Instant) {
        *self = Self::VisibleUntil(now + Duration::from_secs(10));
    }

    fn tick(&mut self, now: Instant, game_ended: bool) {
        match self {
            Self::WaitingForVision if game_ended => *self = Self::Idle,
            Self::VisibleUntil(end) if game_ended || now >= *end => *self = Self::Restoring,
            _ => {}
        }
    }

    fn seconds_left(&self, now: Instant) -> Option<u64> {
        let Self::VisibleUntil(end) = self else { return None };
        let left = end.saturating_duration_since(now);
        Some(left.as_secs() + u64::from(left.subsec_nanos() != 0))
    }

    fn reads_paused(&self) -> bool {
        !matches!(self, Self::Idle)
    }

    fn restored(&mut self, success: bool) {
        if success { *self = Self::Idle; }
    }
}

pub(super) struct CaptureMode {
    state: State,
    vision: VisionGate,
}

impl CaptureMode {
    pub(super) fn new(vision: VisionGate) -> Self {
        WINDOWS.with(|windows| windows.borrow_mut().scoped = true);
        Self { state: State::Idle, vision }
    }

    pub(super) fn request(&mut self) {
        self.state.request();
    }

    pub(super) fn poll(&mut self, now: Instant, game_ended: bool) {
        self.state.tick(now, game_ended);
        if matches!(self.state, State::WaitingForVision) && self.vision.try_pause() {
            if set_visible(true) {
                self.state.shown(now);
            } else {
                eprintln!("TFT screenshot mode: unable to change window capture affinity");
                self.state = State::Restoring;
            }
        }
        if matches!(self.state, State::Restoring) {
            self.state.restored(set_visible(false));
        }
    }

    pub(super) fn reads_paused(&self) -> bool {
        self.state.reads_paused()
    }

    pub(super) fn seconds_left(&self, now: Instant) -> Option<u64> {
        self.state.seconds_left(now)
    }
}

impl Drop for CaptureMode {
    fn drop(&mut self) {
        if self.state.reads_paused() {
            set_visible(false);
        }
        WINDOWS.with(|windows| *windows.borrow_mut() = Windows::default());
    }
}

#[test]
fn screenshots_pause_reads_until_exclusion_is_restored() {
    let now = Instant::now();
    let mut state = State::default();
    assert!(!state.reads_paused());
    state.request();
    assert!(state.reads_paused());
    assert_eq!(state.seconds_left(now), None);
    state.shown(now);
    assert_eq!(state.seconds_left(now), Some(10));
    state.tick(now + Duration::from_millis(9999), false);
    assert_eq!(state.seconds_left(now + Duration::from_millis(9999)), Some(1));
    state.tick(now + Duration::from_secs(10), false);
    assert_eq!(state.seconds_left(now + Duration::from_secs(10)), None);
    state.restored(false);
    assert!(state.reads_paused());
    state.restored(true);
    assert!(!state.reads_paused());

    state.request();
    state.shown(now);
    state.tick(now + Duration::from_secs(1), true);
    assert!(matches!(state, State::Restoring));
    state.restored(true);
    assert!(!state.reads_paused());
}

#[test]
fn screenshot_gate_waits_for_reads_and_rejects_queued_jobs() {
    let gate = VisionGate::default();
    let epoch = gate.epoch();
    let frame = gate.read(epoch).unwrap();
    assert!(!gate.try_pause());
    drop(frame);
    assert!(gate.try_pause());
    assert!(gate.read(epoch).is_none());
    assert!(gate.read(gate.epoch()).is_some());
}
