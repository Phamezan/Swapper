mod arrows;
mod capture;
mod icons;
pub(crate) mod live_client;
mod model;
#[cfg(test)]
mod probe;
pub(crate) use render::tft::Controller as TftController;

mod render;
mod scoreboard;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::{mpsc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};
use tauri::{Manager, State};
use windows_sys::Win32::UI::HiDpi::{
    SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    pub gold: bool,
    pub objectives: bool,
    pub skills: bool,
    pub gold_hotkey: u16,
    pub tft: TftSettings,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum TftSide {
    #[default]
    Left,
    Right,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, Default)]
pub enum TftSource {
    #[default]
    #[serde(rename = "TFTAcademy")]
    TftAcademy,
    #[serde(rename = "MetaTFT")]
    MetaTft,
    #[serde(rename = "TFT Handbook")]
    TftHandbook,
}

impl<'de> Deserialize<'de> for TftSource {
    /// Mirrors `TFT_SOURCES` in src/full-app/tft/overlaySettings.ts: Experimental is only a comp source. A previously saved Experimental (or unknown) value falls back to the default.
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = Option::<serde_json::Value>::deserialize(deserializer)?;
        Ok(match value.as_ref().and_then(|value| value.as_str()) {
            Some("MetaTFT") => Self::MetaTft,
            Some("TFT Handbook") => Self::TftHandbook,
            _ => Self::TftAcademy,
        })
    }
}

/// Mirrors `isReservedHotkey` in src/full-app/tft/overlaySettings.ts. Windows owns these combos, so the overlay must not claim them.
fn reserved_fold_hotkey(alt: bool, key: u16) -> bool {
    alt && matches!(key, 9 | 27 | 115)
}

/// Accepts any saved JSON value so one bad fold key does not discard the whole settings file. 0 is the invalid sentinel: saved state normalizes it, command input rejects it.
fn lenient_fold_key<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<u16, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(value
        .and_then(|value| value.as_u64())
        .filter(|value| *value <= u16::MAX as u64)
        .map_or(0, |value| value as u16))
}

fn lenient_fold_alt<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    let value = Option::<serde_json::Value>::deserialize(deserializer)?;
    Ok(value.and_then(|value| value.as_bool()).unwrap_or(TftSettings::default().fold_alt))
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase")]
pub struct TftSettings {
    pub enabled: bool,
    pub side: TftSide,
    pub scale: u8,
    pub opacity: u8,
    #[serde(deserialize_with = "lenient_fold_key")]
    pub fold_key: u16,
    #[serde(deserialize_with = "lenient_fold_alt")]
    pub fold_alt: bool,
    pub start_collapsed: bool,
    pub augment_source: TftSource,
    pub shop_marks: bool,
    pub shop_veil: bool,
    pub xp_helper: bool,
    /// Plates beside the scoreboard rows TFT marks as possible next opponents.
    pub opponent_marks: bool,
    pub vision_recording: bool,
    /// Where the player dragged the panel, in 1/10000 of the game window. `None` follows `side`.
    pub position: Option<[u16; 2]>,
    /// Where the player dragged the Cheat Code banner, in 1/10000 of the game window. `None` sits beside the panel.
    pub cheat_banner: Option<[u16; 2]>,
    pub cheat_banner_collapsed: bool,
    pub planner_traits_collapsed: bool,
    /// Collapsed to the 36x36 brand socket puck (R19-A).
    pub minimized: bool,
}

impl Default for TftSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            side: TftSide::Left,
            scale: 100,
            opacity: 100,
            fold_key: 192,
            fold_alt: true,
            start_collapsed: false,
            augment_source: TftSource::TftAcademy,
            shop_marks: true,
            shop_veil: false,
            xp_helper: true,
            opponent_marks: true,
            vision_recording: cfg!(debug_assertions),
            position: None,
            cheat_banner: None,
            cheat_banner_collapsed: false,
            planner_traits_collapsed: false,
            minimized: false,
        }
    }
}

impl TftSettings {
    /// Saved-state fallback mirrored by `readTft` in src/full-app/tft/overlaySettings.ts. Kept out of Deserialize so command input is validated instead of silently rewritten.
    pub(crate) fn normalized(mut self) -> Self {
        if !matches!(self.fold_key, 9 | 192 | 112..=123) || reserved_fold_hotkey(self.fold_alt, self.fold_key) {
            let default = Self::default();
            self.fold_key = default.fold_key;
            self.fold_alt = default.fold_alt;
        }
        self
    }

    /// Settings pages may hold an old copy, so only a drag or picking a side moves the panel.
    fn with_position(self, saved: Self, reset: bool) -> Self {
        let position = saved.position.filter(|_| !reset && self.side == saved.side);
        let cheat_banner = saved.cheat_banner;
        Self {
            position,
            cheat_banner,
            cheat_banner_collapsed: saved.cheat_banner_collapsed,
            planner_traits_collapsed: saved.planner_traits_collapsed,
            minimized: saved.minimized,
            ..self
        }
    }

    fn validate(self) -> Result<(), String> {
        if !matches!(self.scale, 80 | 100 | 125 | 150) {
            return Err("Pick a scale of 80, 100, 125, or 150.".into());
        }
        if !matches!(self.opacity, 60 | 75 | 85 | 100) {
            return Err("Pick an opacity of 60, 75, 85, or 100.".into());
        }
        if !matches!(self.fold_key, 9 | 192 | 112..=123) || reserved_fold_hotkey(self.fold_alt, self.fold_key) {
            return Err("Pick Alt with `, Tab, or F1–F12 to fold the panel.".into());
        }
        Ok(())
    }
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            gold: true,
            objectives: true,
            skills: true,
            gold_hotkey: 9,
            tft: TftSettings::default(),
        }
    }
}

impl Settings {
    fn active(self) -> bool {
        self.enabled && (self.gold || self.objectives || self.skills)
    }
    fn validate(self) -> Result<(), String> {
        if !matches!(self.gold_hotkey, 9 | 16..=18 | 112..=123) {
            return Err("Pick Tab, Shift, Ctrl, Alt, or F1–F12 for gold.".into());
        }
        self.tft.validate()
    }
}

#[derive(Default)]
pub struct Controller(Mutex<Option<Worker>>);

struct Worker {
    sender: tokio::sync::mpsc::UnboundedSender<Command>,
    thread: Option<JoinHandle<()>>,
}

enum Command {
    Settings(Settings),
    Phase(bool),
    Stop,
}

impl Worker {
    fn start(settings: Settings, tier: String) -> Result<Self, String> {
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel();
        let (ready, started) = mpsc::sync_channel(1);
        let thread = std::thread::Builder::new()
            .name("swapper-overlay".into())
            .spawn(move || {
                let setup = tokio::runtime::Builder::new_current_thread()
                    .enable_all()
                    .build()
                    .map_err(|e| e.to_string());
                match setup {
                    Ok(runtime) => {
                        let _ = ready.send(Ok(()));
                        unsafe {
                            SetThreadDpiAwarenessContext(
                                DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
                            );
                        }
                        runtime.block_on(run(settings, tier, receiver));
                    }
                    Err(error) => {
                        let _ = ready.send(Err(error));
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        let worker = Self {
            sender,
            thread: Some(thread),
        };
        started.recv().map_err(|e| e.to_string())??;
        Ok(worker)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        let _ = self.sender.send(Command::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

impl Controller {
    fn apply(worker: &mut Option<Worker>, settings: Settings, tier: &str) -> Result<(), String> {
        if !settings.active() {
            worker.take();
            return Ok(());
        }
        if worker
            .as_ref()
            .is_some_and(|w| w.thread.as_ref().is_some_and(JoinHandle::is_finished))
        {
            worker.take();
        }
        if let Some(worker) = worker {
            worker
                .sender
                .send(Command::Settings(settings))
                .map_err(|e| e.to_string())?;
        } else {
            *worker = Some(Worker::start(settings, tier.to_string())?);
        }
        Ok(())
    }
}

/// Lets the worker thread read the live config instead of re-reading state.json.
static APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();

pub(crate) fn emit_pin_changed(pin: Option<&str>) {
    use tauri::Emitter;
    if let Some(app) = APP.get() {
        let _ = app.emit("tft_pinned_comp_changed", pin);
    }
}

pub fn init(app: &tauri::AppHandle) -> Result<(), String> {
    let _ = APP.set(app.clone());
    let state = app.state::<crate::AppState>();
    let (settings, tier) = {
        let config = state.lock_config()?;
        (config.overlay, config.rune_tier.clone())
    };
    let mut worker = None;
    // The only spawn is below the active gate. Disabled startup allocates just
    // this empty mutex: no runtime, client, timer, native resources or thread.
    Controller::apply(
        &mut worker,
        settings,
        tier.as_deref().unwrap_or("emerald_plus"),
    )?;
    let tft = render::tft::Controller::default();
    tft.apply(settings.tft)?;
    app.manage(tft);
    app.manage(Controller(Mutex::new(worker)));
    Ok(())
}

pub fn observe(app: &tauri::AppHandle, phase: &str) {
    if let Some(controller) = app.try_state::<Controller>() {
        if let Some(worker) = controller
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
        {
            let _ = worker
                .sender
                .send(Command::Phase(crate::live_game::model::in_game(phase)));
        }
    }
}

#[tauri::command]
pub fn simulate_tft_cheat_code(tier: Option<u8>, stage: Option<u8>, action: Option<String>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("Only available in development builds.".into());
    }
    render::tft::simulate_cheat_code(tier, stage, action.as_deref())
}

#[tauri::command]
pub fn get_overlay_settings(state: State<'_, crate::AppState>) -> Result<Settings, String> {
    Ok(state.lock_config()?.overlay)
}

#[tauri::command]
pub fn set_overlay_settings(
    state: State<'_, crate::AppState>,
    tft: State<'_, render::tft::Controller>,
    overlay: State<'_, Controller>,
    mut settings: Settings,
    reset_position: Option<bool>,
) -> Result<Settings, String> {
    settings.validate()?;
    let mut worker = overlay.0.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    // The controller lock serializes overlay saves without blocking the worker's config reads.
    let (previous, tier) = {
        let config = state.lock_config()?;
        (config.overlay, config.rune_tier.clone())
    };
    settings.tft = settings.tft.with_position(previous.tft, reset_position == Some(true));
    let tier = tier.as_deref().unwrap_or("emerald_plus");
    Controller::apply(&mut worker, settings, tier)?;
    let result = tft.apply(settings.tft).and_then(|()| {
        let mut config = state.lock_config()?;
        let mut saved = config.clone();
        saved.overlay = settings;
        crate::state::save_config(&mut config, saved)
    });
    if let Err(error) = result {
        let _ = tft.apply(previous.tft);
        let _ = Controller::apply(&mut worker, previous, tier);
        return Err(error);
    }
    Ok(settings)
}

fn save_tft(
    app: &'static tauri::AppHandle,
    label: &'static str,
    is_current: impl FnOnce() -> bool + Send + 'static,
    update: impl FnOnce(&mut TftSettings) + Send + 'static,
) {
    tauri::async_runtime::spawn_blocking(move || {
        let overlay = app.state::<Controller>();
        let _worker = overlay.0.lock().unwrap_or_else(|e| e.into_inner());
        let state = app.state::<crate::AppState>();
        let mut config = state.config.lock().unwrap_or_else(|e| e.into_inner());
        if !is_current() { return; }
        let mut saved = config.clone();
        update(&mut saved.overlay.tft);
        match crate::vault::save(&saved) {
            Ok(_) => *config = saved,
            Err(e) => eprintln!("{label}: {e}"),
        }
    });
}

/// Saves where the TFT panel was dropped, off the overlay's input loop.
fn save_tft_position(position: Option<[u16; 2]>) {
    let Some(app) = APP.get() else { return };
    save_tft(app, "TFT overlay position", || true, move |settings| settings.position = position);
}

/// Saves the Cheat Code banner position and collapsed state, off the overlay's input loop.
fn save_tft_cheat_banner(settings: TftSettings) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static REVISION: AtomicU64 = AtomicU64::new(0);

    let Some(app) = APP.get() else { return };
    let revision = REVISION.fetch_add(1, Ordering::AcqRel) + 1;
    // A later click or drop may already have scheduled a newer save.
    save_tft(app, "TFT cheat banner settings", move || REVISION.load(Ordering::Acquire) == revision, move |saved| {
        saved.cheat_banner = settings.cheat_banner;
        saved.cheat_banner_collapsed = settings.cheat_banner_collapsed;
    });
}

/// Saves the planner trait strip preference off the overlay's input loop.
fn save_tft_planner_traits(collapsed: bool) {
    use std::sync::atomic::{AtomicU64, Ordering};
    static REVISION: AtomicU64 = AtomicU64::new(0);

    let Some(app) = APP.get() else { return };
    let revision = REVISION.fetch_add(1, Ordering::AcqRel) + 1;
    save_tft(app, "TFT planner traits", move || REVISION.load(Ordering::Acquire) == revision, move |saved| {
        saved.planner_traits_collapsed = collapsed;
    });
}

/// Saves whether the TFT panel is collapsed to the brand socket puck, off the overlay's input loop.
fn save_tft_minimized(minimized: bool) {
    let Some(app) = APP.get() else { return };
    save_tft(app, "TFT overlay minimized", || true, move |settings| settings.minimized = minimized);
}

/// The active player's champion and lane ("" in practice tool), or `None` for
/// champions whose rank systems need champion-specific rules. Never guess.
fn priority_subject(data: &Value) -> Option<(String, String)> {
    let player = model::active_player(data)?;
    let champion = player["rawChampionName"]
        .as_str()
        .and_then(|name| name.strip_prefix("game_character_displayname_"))
        .or_else(|| player["championName"].as_str())?;
    if ["Aphelios", "Elise", "Jayce", "Karma", "Nidalee", "Udyr"]
        .iter()
        .any(|name| champion.eq_ignore_ascii_case(name))
    {
        return None;
    }
    Some((champion.to_string(), player["position"].as_str().unwrap_or("").to_string()))
}

/// Skill priority from the build cache the champion pages already filled.
fn read_priority(data: &Value, tier: &str) -> Option<String> {
    let (champion, lane) = priority_subject(data)?;
    let path = crate::runes::cache::cache_path(crate::runes::provider::DataKind::ItemBuild)?;
    if std::fs::metadata(&path).ok()?.len() > 2 * 1024 * 1024 {
        return None;
    }
    let cache: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
    model::cached_priority(&cache, &champion, &lane, tier)
}

/// One lolalytics request when the cache has nothing (practice tool, or a
/// champion never opened): without a lane it answers for the champion's main lane.
async fn fetch_priority(champion: String, lane: String, tier: String) -> Option<String> {
    let slug = crate::runes::lolalytics::champion_slug(&champion)?;
    let tier = crate::runes::lolalytics::tier_slug(&tier);
    let lane = crate::runes::lolalytics::lane(&lane).map(|lane| format!("&lane={lane}")).unwrap_or_default();
    let client = crate::runes::lolalytics::LolalyticsClient::new().ok()?;
    let body = client
        .page(format!("https://a1.lolalytics.com/mega/?ep=build-full&v=1&c={slug}{lane}&tier={tier}&queue=ranked&region=all"))
        .await
        .ok()?;
    model::fetched_priority(&serde_json::from_str(&body).ok()?)
}

fn display(
    data: &Value,
    settings: Settings,
    priority: Option<&str>,
    held: bool,
) -> model::DisplayData {
    let skill = if settings.skills {
        skill_ranks(data).and_then(|(level, ranks)| model::next_skill(level, ranks, priority?))
    } else {
        None
    };
    model::DisplayData {
        gold: (settings.gold && held).then(|| model::gold(data)).flatten(),
        scoreboard: None,
        objectives: if settings.objectives {
            model::objectives(data)
        } else {
            Vec::new()
        },
        skill,
        arrow: None,
        pulse: 0,
    }
}

fn skill_ranks(data: &Value) -> Option<(u64, [u64; 4])> {
    let ranks = ['Q', 'W', 'E', 'R']
        .map(|key| data["activePlayer"]["abilities"][key.to_string()]["abilityLevel"].as_u64());
    Some((data["activePlayer"]["level"].as_u64()?, [ranks[0]?, ranks[1]?, ranks[2]?, ranks[3]?]))
}

fn session_scope(session: &Value) -> Option<bool> {
    if session["map"].is_null() && session["gameData"]["queue"].is_null() { return None; }
    Some(model::supported_session(session))
}

async fn run(
    mut settings: Settings,
    tier: String,
    mut commands: tokio::sync::mpsc::UnboundedReceiver<Command>,
) {
    let mut next_process = Instant::now();
    let mut next_fetch = Instant::now();
    let mut fast_until = Instant::now();
    let mut pids = Vec::new();
    let mut fetch: Option<tokio::task::JoinHandle<Result<Value, String>>> = None;
    let mut scope: Option<tokio::task::JoinHandle<Option<(bool, bool)>>> = None;
    let mut allowed = false;
    let mut players_supported = false;
    let mut checked_scope = false;
    let mut ended = false;
    let mut data = None;
    let mut priority = None;
    let mut read_cache = false;
    let mut lookup: Option<tokio::task::JoinHandle<Option<String>>> = None;
    let mut arrow: Option<[i32; 4]> = None;
    let mut arrow_for = None;
    let mut seen: Option<(arrows::Arrow, f32)> = None;
    // Slot pitch measured from the spacing of two or more arrows, per client size: a lone
    // arrow must match it, so gold elsewhere cannot pass for one.
    let mut slot_pitch: Option<((i32, i32), f32)> = None;
    let mut next_scan = Instant::now();
    let mut scoreboard = scoreboard::Tracker::default();
    let started = Instant::now();
    let mut prepared = model::DisplayData::default();
    let mut dirty = true;
    let mut renderer: Option<render::Renderer> = None;
    let mut retry_render = Instant::now();
    let mut client = None;
    loop {
        let delay = if pids.is_empty() || ended {
            next_process.saturating_duration_since(Instant::now())
        } else {
            Duration::from_millis(50)
        };
        tokio::select! {
            command = commands.recv() => match command {
                Some(Command::Settings(next)) => { settings = next; dirty = true; },
                Some(Command::Phase(active)) => {
                    next_process = Instant::now();
                    next_fetch = next_process;
                    if active {
                        fast_until = next_process + Duration::from_secs(30);
                        ended = false;
                        if data.is_none() { checked_scope = false; }
                    } else {
                        fast_until = next_process;
                        ended = true;
                        data = None;
                        renderer.take();
                        if let Some(task) = fetch.take() { task.abort(); }
                        if let Some(task) = scope.take() { task.abort(); }
                    }
                },
                _ => return,
            },
            _ = tokio::time::sleep(delay) => {},
        }
        if let Some(renderer) = renderer.as_ref() {
            renderer.pump();
        }
        let now = Instant::now();
        // Briefly retry loading resources quickly; normal in-game reads stay at 1 Hz.
        let starting = now < fast_until && data.is_none();
        if now >= next_process {
            next_process = now
                + if starting {
                    Duration::from_millis(250)
                } else {
                    Duration::from_secs(3)
                };
            let current = crate::windows::process::matching(&["League of Legends.exe"])
                .unwrap_or_default()
                .into_iter()
                .map(|p| p.pid)
                .collect::<Vec<_>>();
            if current != pids {
                pids = current;
                data = None;
                priority = None;
                read_cache = false;
                if let Some(task) = lookup.take() {
                    task.abort();
                }
                allowed = false;
                checked_scope = false;
                ended = false;
                renderer.take();
                client = None;
                if let Some(task) = fetch.take() {
                    task.abort();
                }
                if let Some(task) = scope.take() {
                    task.abort();
                }
            }
        }
        if pids.is_empty() {
            continue;
        }
        if !ended && !checked_scope && scope.is_none() && now >= next_fetch {
            scope = Some(tokio::spawn(async {
                crate::runes::overlay_game_session()
                    .await
                    .ok()
                    .and_then(|session| session_scope(&session).map(|allowed| (allowed, crate::game_mode::supports_rift(&session))))
            }));
        }
        if scope.as_ref().is_some_and(|task| task.is_finished()) {
            let supported = scope.take().unwrap().await.ok().flatten();
            allowed = supported.is_some_and(|(allowed, _)| allowed);
            players_supported = supported.is_some_and(|(_, players)| players);
            checked_scope = supported.is_some();
            if supported.is_some_and(|(allowed, _)| !allowed) {
                fast_until = now;
            }
            // Fail closed, but retry a client that was still loading.
            next_fetch = now
                + if allowed {
                    Duration::ZERO
                } else if starting {
                    Duration::from_millis(250)
                } else {
                    Duration::from_secs(3)
                };
        }
        if allowed && !ended && fetch.is_none() && now >= next_fetch {
            next_fetch = now
                + if starting {
                    Duration::from_millis(250)
                } else {
                    Duration::from_secs(1)
                };
            if client.is_none() {
                match live_client::LiveClient::new() {
                    Ok(created) => client = Some(std::sync::Arc::new(created)),
                    Err(error) => {
                        eprintln!("Overlay: {error}");
                        continue;
                    }
                }
            }
            let client = client.as_ref().unwrap().clone();
            fetch = Some(tokio::spawn(async move { client.fetch().await }));
        }
        if fetch.as_ref().is_some_and(|task| task.is_finished()) {
            dirty = true;
            data = fetch.take().unwrap().await.ok().and_then(Result::ok);
            if let Some(current) = data.as_ref() {
                ended = current["events"]["Events"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|event| event["EventName"] == "GameEnd");
                if !model::supported(current) {
                    data = None;
                }
            }
            if ended {
                renderer.take();
                client = None;
                priority = None;
                prepared = model::DisplayData::default();
            }
            if !read_cache {
                if let Some(current) = data.as_ref() {
                    let current_tier = APP
                        .get()
                        .and_then(|app| app.try_state::<crate::AppState>()?.config.lock().ok()?.rune_tier.clone())
                        .unwrap_or_else(|| tier.clone());
                    priority = read_priority(current, &current_tier);
                    read_cache = true;
                    if priority.is_none() {
                        if let Some((champion, lane)) = priority_subject(current) {
                            lookup = Some(tokio::spawn(fetch_priority(champion, lane, current_tier)));
                        }
                    }
                }
            }
        }
        if lookup.as_ref().is_some_and(|task| task.is_finished()) {
            priority = lookup.take().unwrap().await.ok().flatten();
            dirty = true;
        }
        // 20 Hz state sampling while a game process exists. No global hook,
        // key capture or swallowing; no bitmap work unless visible data changes.
        let bounds = data.as_ref().and_then(|_| render::game_bounds(&pids));
        let held = settings.gold && bounds.is_some()
            && unsafe { GetAsyncKeyState(settings.gold_hotkey as i32) } < 0;
        let frame = scoreboard.update(bounds, held, now);
        if let (Some(bounds), Some(data)) = (bounds, data.as_ref()) {
            if dirty {
                prepared = display(data, settings, priority.as_deref(), true);
                if !players_supported || !crate::game_mode::supports_rift(data) { prepared.gold = None; }
                dirty = false;
            }
            let mut visible = prepared.clone();
            visible.scoreboard = frame;
            if frame.is_none() {
                visible.gold = None;
            }
            // Find the game's own level-up arrows while a skill point is waiting. A failed
            // rescan keeps the last match so the hint never blinks; matches merge, as the
            // pulse lights a different part of the arrow each time.
            let pending = visible.skill.and_then(|skill| Some((skill, skill_ranks(data)?, bounds.width, bounds.height)));
            if pending != arrow_for {
                arrow_for = pending;
                seen = None;
                arrow = None;
            }
            if let Some((skill, (level, ranks), _, _)) = pending {
                if now >= next_scan {
                    next_scan = now + Duration::from_millis(400);
                    let shown = model::levelable(level, ranks);
                    let slots: Vec<usize> = (0..4).filter(|&i| shown[i]).collect();
                    let slot = ['Q', 'W', 'E', 'R'].iter().position(|key| *key == skill);
                    let size = (bounds.width, bounds.height);
                    let known = slot_pitch.filter(|(at, _)| *at == size).map(|(_, pitch)| pitch);
                    let found = arrows::find(bounds, &slots, known);
                    if let Some((_, pitch)) = found.as_ref().filter(|(row, _)| row.len() > 1) {
                        slot_pitch = Some((size, *pitch));
                    }
                    let next = found.and_then(|(found, pitch)| {
                        Some((*slots.iter().position(|s| Some(*s) == slot).and_then(|i| found.get(i))?, pitch))
                    });
                    if let Some((next, pitch)) = next {
                        seen = Some((seen.map_or(next, |(old, _)| arrows::merge(old, next, pitch)), pitch));
                    }
                    arrow = seen.map(|(a, pitch)| arrows::level_box(a, pitch));
                }
            } else {
                arrow = None;
            }
            visible.arrow = arrow;
            // Redraws at the 20 Hz tick only while the hint shows, to animate its diamonds.
            if arrow.is_some() {
                visible.pulse = (started.elapsed().as_millis() / 50 % render::PULSE_STEPS as u128) as u8;
            }
            if visible == model::DisplayData::default() {
                if let Some(renderer) = renderer.as_mut() {
                    renderer.hide();
                }
                continue;
            }
            if renderer.is_none() && now >= retry_render {
                match render::Renderer::new() {
                    Ok(created) => renderer = Some(created),
                    Err(error) => {
                        eprintln!("{error}");
                        retry_render = now + Duration::from_secs(3);
                    }
                }
            }
            if let Some(active) = renderer.as_mut() {
                if let Err(error) = active.show(bounds, &visible) {
                    eprintln!("{error}");
                    renderer.take();
                    retry_render = now + Duration::from_secs(3);
                }
            }
        } else if let Some(renderer) = renderer.as_mut() {
            renderer.hide();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loading_scope_retries_but_known_unsupported_games_do_not() {
        use serde_json::json;
        assert_eq!(session_scope(&json!({})), None);
        assert_eq!(session_scope(&json!({"map":{"id":11}})), Some(true));
        assert_eq!(
            session_scope(&json!({"map":{"id":11},"gameData":{"queue":{"id":420}}})),
            Some(true)
        );
        assert_eq!(
            session_scope(&json!({"map":{"id":11},"gameData":{"queue":{"id":0}}})),
            Some(true)
        );
        assert_eq!(
            session_scope(&json!({"map":{"id":11},"gameData":{"queue":{"id":3130,"gameMode":"CLASSIC"}}})),
            Some(true)
        );
        assert_eq!(
            session_scope(&json!({"map":{"id":11},"gameData":{"queue":{"id":3140,"gameMode":"PRACTICETOOL"}}})),
            Some(true)
        );
        assert_eq!(
            session_scope(&json!({"map":{"id":12},"gameData":{"queue":{"id":3130,"gameMode":"ARAM"}}})),
            Some(false)
        );
        assert_eq!(
            session_scope(&json!({"map":{"id":12},"gameData":{"queue":{"id":450}}})),
            Some(false)
        );
    }

    #[test]
    fn disabled_and_empty_settings_never_create_a_worker() {
        let settings = Settings::default();
        assert!(!settings.enabled);
        let mut worker = None;
        Controller::apply(&mut worker, settings, "emerald_plus").unwrap();
        assert!(worker.is_none());
        Controller::apply(
            &mut worker,
            Settings {
                enabled: true,
                gold: false,
                objectives: false,
                skills: false,
                ..settings
            },
            "emerald_plus",
        )
        .unwrap();
        assert!(worker.is_none());
        assert!(Settings {
            gold_hotkey: 0,
            ..settings
        }
        .validate()
        .is_err());
        assert_eq!(serde_json::from_str::<Settings>("{}").unwrap(), settings);
    }

    #[test]
    fn legacy_vault_defaults_off_and_overlay_preferences_round_trip() {
        let mut legacy = serde_json::to_value(crate::vault::Config::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("overlay");
        let mut config: crate::vault::Config = serde_json::from_value(legacy).unwrap();
        assert_eq!(config.overlay, Settings::default());
        config.overlay = Settings {
            enabled: true,
            objectives: false,
            gold_hotkey: 112,
            ..Settings::default()
        };
        let decoded: crate::vault::Config =
            serde_json::from_slice(&serde_json::to_vec(&config).unwrap()).unwrap();
        assert_eq!(decoded.overlay, config.overlay);
    }

    #[test]
    fn old_settings_file_without_tft_keeps_league_fields() {
        let old = r#"{"enabled":true,"gold":false,"objectives":true,"skills":true,"goldHotkey":112}"#;
        let settings: Settings = serde_json::from_str(old).unwrap();
        assert!(settings.enabled);
        assert!(!settings.gold);
        assert_eq!(settings.gold_hotkey, 112);
        assert_eq!(settings.tft, TftSettings::default());
        assert!(settings.active());

        let mut value = serde_json::to_value(crate::vault::Config::default()).unwrap();
        value["overlay"].as_object_mut().unwrap().remove("tft");
        value["overlay"]["enabled"] = serde_json::json!(true);
        value["overlay"]["goldHotkey"] = serde_json::json!(112);
        let config: crate::vault::Config = serde_json::from_value(value).unwrap();
        assert!(config.overlay.enabled);
        assert_eq!(config.overlay.gold_hotkey, 112);
        assert_eq!(config.overlay.tft, TftSettings::default());

        let tft_only = Settings {
            tft: TftSettings {
                enabled: true,
                ..TftSettings::default()
            },
            ..Settings::default()
        };
        assert!(!tft_only.active());
        tft_only.validate().unwrap();
        assert!(Settings {
            tft: TftSettings {
                scale: 10,
                ..TftSettings::default()
            },
            ..Settings::default()
        }
        .validate()
        .is_err());
        let mut worker = None;
        Controller::apply(&mut worker, tft_only, "emerald_plus").unwrap();
        assert!(worker.is_none());
    }

    #[test]
    fn only_a_drag_or_picking_a_side_moves_the_tft_panel() {
        let old: TftSettings =
            serde_json::from_str(r#"{"enabled":true,"side":"right","opacity":85}"#).unwrap();
        assert_eq!((old.side, old.opacity, old.position), (TftSide::Right, 85, None));
        assert!(!old.cheat_banner_collapsed);
        let saved = TftSettings { position: Some([2_500, 400]), cheat_banner: Some([7_000, 600]), cheat_banner_collapsed: true, minimized: true, ..old };
        let text = serde_json::to_string(&saved).unwrap();
        assert_eq!(serde_json::from_str::<TftSettings>(&text).unwrap(), saved);
        // The settings page never sends a position, banner position or minimized state, or sends an old one.
        let page = TftSettings { opacity: 60, ..old };
        assert_eq!(page.with_position(saved, false).position, saved.position);
        assert_eq!(page.with_position(saved, false).cheat_banner, saved.cheat_banner);
        assert!(page.with_position(saved, false).cheat_banner_collapsed);
        assert!(page.with_position(saved, false).minimized);
        assert_eq!(saved.with_position(old, false).position, None);
        assert_eq!(saved.with_position(old, false).cheat_banner, None);
        assert!(!saved.with_position(old, false).cheat_banner_collapsed);
        assert!(!saved.with_position(old, false).minimized);
        assert_eq!(page.with_position(saved, true).position, None);
        assert_eq!(page.with_position(saved, true).cheat_banner, saved.cheat_banner);
        assert!(page.with_position(saved, true).cheat_banner_collapsed);
        assert!(page.with_position(saved, true).minimized);
        let left = TftSettings { side: TftSide::Left, ..page };
        assert_eq!(left.with_position(saved, false).position, None);
        assert!(left.with_position(saved, false).minimized);
        assert!(left.with_position(saved, false).cheat_banner_collapsed);
    }

    #[test]
    fn planner_traits_settings_default_round_trip_and_survive_app_updates() {
        let old: TftSettings = serde_json::from_str(r#"{"enabled":true,"opacity":85}"#).unwrap();
        assert!(!old.planner_traits_collapsed);
        let saved = TftSettings { planner_traits_collapsed: true, ..old };
        let reloaded: TftSettings = serde_json::from_str(&serde_json::to_string(&saved).unwrap()).unwrap();
        assert!(reloaded.planner_traits_collapsed);
        for reset_position in [false, true] {
            let page = TftSettings { opacity: 60, ..old };
            let updated = page.with_position(reloaded, reset_position);
            assert!(updated.planner_traits_collapsed);
            assert_eq!(updated.opacity, 60);
        }
    }

    #[test]
    fn saved_reserved_fold_key_and_experimental_augment_source_fall_back() {
        // Mirrors readTft tests in src/full-app/tft/overlaySettings.test.mjs.
        let saved: TftSettings = serde_json::from_str::<TftSettings>(
            r#"{"foldKey":9,"foldAlt":true,"augmentSource":"Experimental","shopMarks":false}"#,
        )
        .unwrap()
        .normalized();
        assert_eq!((saved.fold_key, saved.fold_alt), (192, true));
        assert_eq!(saved.augment_source, TftSource::TftAcademy);
        assert!(!saved.shop_marks);
        for json in [
            r#"{"foldKey":115,"foldAlt":true}"#,
            r#"{"foldKey":27,"foldAlt":true}"#,
            r#"{"foldKey":1,"foldAlt":false}"#,
        ] {
            let saved: TftSettings = serde_json::from_str::<TftSettings>(json).unwrap().normalized();
            assert_eq!((saved.fold_key, saved.fold_alt), (192, true));
        }
        let kept: TftSettings =
            serde_json::from_str::<TftSettings>(r#"{"foldKey":120,"foldAlt":true,"augmentSource":"MetaTFT"}"#)
                .unwrap()
                .normalized();
        assert_eq!((kept.fold_key, kept.fold_alt), (120, true));
        assert_eq!(kept.augment_source, TftSource::MetaTft);
    }

    #[test]
    fn saved_bad_fold_key_types_load_and_keep_other_settings() {
        for bad in ["-1", "null", "\"115\"", "1.5", "true"] {
            let json = format!(
                r#"{{"enabled":true,"side":"right","scale":125,"opacity":60,"foldKey":{bad},"foldAlt":true,"augmentSource":"MetaTFT","shopMarks":false}}"#
            );
            let raw: TftSettings = serde_json::from_str(&json).unwrap();
            assert_eq!(raw.side, TftSide::Right);
            assert_eq!(raw.scale, 125);
            assert_eq!(raw.opacity, 60);
            assert_eq!(raw.augment_source, TftSource::MetaTft);
            assert!(!raw.shop_marks);
            assert!(raw.validate().is_err());
            let loaded = raw.normalized();
            assert_eq!((loaded.fold_key, loaded.fold_alt), (192, true));
            assert_eq!(loaded.side, TftSide::Right);
            assert_eq!(loaded.scale, 125);
            assert_eq!(loaded.opacity, 60);
            assert_eq!(loaded.augment_source, TftSource::MetaTft);
            assert!(!loaded.shop_marks);
        }
    }

    #[test]
    fn command_input_rejects_reserved_or_invalid_fold_hotkey() {
        for json in [
            r#"{"tft":{"foldKey":115,"foldAlt":true}}"#,
            r#"{"tft":{"foldKey":9,"foldAlt":true}}"#,
            r#"{"tft":{"foldKey":"115","foldAlt":true}}"#,
            r#"{"tft":{"foldKey":-1,"foldAlt":true}}"#,
            r#"{"tft":{"foldKey":null,"foldAlt":true}}"#,
        ] {
            let input: Settings = serde_json::from_str(json).unwrap();
            assert!(input.validate().is_err(), "{json}");
        }
        let valid: Settings =
            serde_json::from_str(r#"{"tft":{"foldKey":120,"foldAlt":true}}"#).unwrap();
        valid.validate().unwrap();
        assert_eq!((valid.tft.fold_key, valid.tft.fold_alt), (120, true));
    }

    #[test]
    fn fixture_widgets_obey_individual_toggles_and_gold_hold() {
        let data = serde_json::from_str(include_str!("fixtures/allgamedata.json")).unwrap();
        let settings = Settings::default();
        let visible = display(&data, settings, Some("QWE"), true);
        assert!(visible.gold.is_some());
        assert_eq!(visible.skill, Some('R'));
        assert_eq!(visible.objectives.len(), 2);
        assert!(display(&data, settings, Some("QWE"), false).gold.is_none());
        assert!(display(&data, settings, None, true).skill.is_none());
        assert_eq!(
            display(
                &data,
                Settings {
                    gold: false,
                    objectives: false,
                    skills: false,
                    ..settings
                },
                Some("QWE"),
                true
            ),
            model::DisplayData::default()
        );
    }

    #[test]
    fn worker_is_joined_on_disable() {
        let mut worker = None;
        Controller::apply(
            &mut worker,
            Settings {
                enabled: true,
                ..Settings::default()
            },
            "emerald_plus",
        )
        .unwrap();
        assert!(worker.is_some());
        let before = Instant::now();
        Controller::apply(&mut worker, Settings::default(), "emerald_plus").unwrap();
        assert!(worker.is_none());
        assert!(before.elapsed() < Duration::from_secs(2));
    }
}
