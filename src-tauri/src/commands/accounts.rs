use crate::state::{view, AppView};
use crate::{
    default_tray_tooltip, identity, notify, repair, riot, riot_icon, update_tray_tooltip, vault, AppState,
};
use serde::Serialize;
use std::sync::atomic::Ordering;
use tauri::{Emitter, Manager, State};
use uuid::Uuid;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SwitchStartedPayload {
    id: Uuid,
    name: String,
    target: vault::LaunchTarget,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SwitchDonePayload {
    id: Uuid,
    view: AppView,
    /// The account was already active: this only started or restarted its client.
    relaunch: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SwitchFailedPayload {
    id: Uuid,
    error: String,
    /// Whether the failure left a dead saved session the user can fix through
    /// the Repair Account flow (see `repair::is_repairable`).
    repairable: bool,
}

#[derive(Clone, Serialize)]
struct LaunchFailedPayload {
    id: Uuid,
    error: String,
}

/// The installed Riot Client's icon for the "Open Riot Client" button, or none.
#[tauri::command]
pub(crate) async fn riot_client_icon(
    state: State<'_, AppState>,
) -> Result<Option<riot_icon::IconPixels>, String> {
    let path = riot::riot_path(&*state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?);
    Ok(path.and_then(|path| riot_icon::icon(&path, 64)))
}

#[tauri::command]
pub(crate) fn open_riot(state: State<'_, AppState>) -> Result<(), String> {
    let config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    riot::open_riot(&config)
}

#[tauri::command]
pub(crate) async fn detect_account_identity(
    state: State<'_, AppState>,
) -> Result<identity::DetectOutcome, String> {
    let detection = identity::detect().await;
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    identity::outcome_for(&detection, &mut config)
}

#[tauri::command]
pub(crate) async fn begin_add(state: State<'_, AppState>) -> Result<AppView, String> {
    let _lease = state.switch_guard.acquire()?;
    // Detect identity first, while Riot Client is still alive; the
    // backend verifies it before overwriting any saved session.
    let detection = identity::detect().await;
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    riot::begin_add(&mut config, &detection)?;
    Ok(view(
        &config,
        &state.bundled_deceive,
        &state.remote.status(),
        false,
        state.hotkey_active.load(Ordering::SeqCst),
    ))
}

#[tauri::command]
pub(crate) async fn complete_add(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    puuid: String,
) -> Result<AppView, String> {
    let lease = state.switch_guard.acquire()?;
    // Re-read the live identity at save time: if the Riot login changed
    // between detection and this click, refuse instead of saving the wrong
    // session under the account the user saw.
    let live = match identity::detect().await {
        identity::Detection::Identified(found) => found,
        other => return Err(detection_error(&other)),
    };
    if live.puuid != puuid.trim() {
        return Err(mismatch_error());
    }
    let (saved_view, saved_id) = {
        let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
        riot::complete_add(&mut config, &live)?;
        let saved_view = view(
            &config,
            &state.bundled_deceive,
            &state.remote.status(),
            false,
            state.hotkey_active.load(Ordering::SeqCst),
        );
        (saved_view, config.active_id)
    };
    drop(lease);
    // Saving closes the clients so the session file is captured whole; open
    // them again on the account just saved instead of leaving the user logged out.
    if let Some(id) = saved_id {
        if let Err(reason) = start_switch(&app, &state, id, None, false) {
            notify::restart_skipped(&app, &reason);
        }
    }
    Ok(saved_view)
}

fn detection_error(detection: &identity::Detection) -> String {
    match detection {
        identity::Detection::Identified(_) => mismatch_error(),
        identity::Detection::NotRunning => {
            "Open Riot Client and sign in with \"Stay signed in\" checked.".into()
        }
        identity::Detection::NotReady => {
            "Riot Client is still signing in. Wait a moment, then try again.".into()
        }
        identity::Detection::Unavailable => {
            "Couldn't read your sign-in. Make sure Riot Client is open.".into()
        }
    }
}

fn mismatch_error() -> String {
    "Wrong account signed in. Sign in to the expected account.".into()
}

/// Opens Riot Client so the user can sign in to the account whose saved
/// session could not be restored. Nothing is saved until `complete_repair`
/// verifies the signed-in identity belongs to that account.
#[tauri::command]
pub(crate) fn begin_repair(state: State<'_, AppState>, id: Uuid) -> Result<(), String> {
    let _lease = state.switch_guard.acquire()?;
    let config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    let account = config
        .accounts
        .iter()
        .find(|a| a.id == id)
        .ok_or_else(|| "That account was removed. Add it again to switch.".to_string())?;
    repair::ensure_repairable(account)?;
    riot::open_riot(&config)
}

/// Replaces a repaired account's saved session with the live one. The live
/// identity is re-read here so a login change between detection and this
/// call can never save the wrong session (same rule as complete_add).
#[tauri::command]
pub(crate) async fn complete_repair(
    state: State<'_, AppState>,
    id: Uuid,
) -> Result<AppView, String> {
    let _lease = state.switch_guard.acquire()?;
    let live = match identity::detect().await {
        identity::Detection::Identified(found) => found,
        other => return Err(detection_error(&other)),
    };
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    repair::complete(&mut config, id, &live)?;
    Ok(view(
        &config,
        &state.bundled_deceive,
        &state.remote.status(),
        false,
        state.hotkey_active.load(Ordering::SeqCst),
    ))
}

/// Starts switching to one saved account: guard lease, notifications, tray
/// tooltip, then the switch on a background thread. Shared by the UI command
/// and deep-link shortcuts so both get identical safety checks.
pub(crate) fn start_switch(
    app: &tauri::AppHandle,
    state: &AppState,
    id: Uuid,
    target: Option<vault::LaunchTarget>,
    force: bool,
) -> Result<(), String> {
    // Acquire guard lease first
    let lease = state.switch_guard.acquire()?;

    let (name, use_deceive, expected_puuid, watch_epoch, launch_target) = {
        let config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
        let account = config
            .accounts
            .iter()
            .find(|a| a.id == id)
            .ok_or_else(|| "That account was removed. Add it again to switch.".to_string())?;
        (
            account.display_name(),
            config.use_deceive,
            account.puuid.clone(),
            state.switch_guard.epoch(),
            target.unwrap_or_else(|| config.launch_target_for(id)),
        )
    };

    let app_handle = app.clone();
    let app = app.clone();
    let bundled_deceive = state.bundled_deceive.clone();

    tauri::async_runtime::spawn(async move {
        let _lease = lease;
        let detection = identity::detect_account().await;

        let name_for_switch = name.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            let app_state = match app_handle.try_state::<AppState>() {
                Some(state) => state,
                None => {
                    eprintln!("Switch failed: app state unavailable"); let err = "Couldn't switch accounts. Try again.".to_string();
                    return Err((riot::SwitchFailure::from(err.clone()), err));
                }
            };
            let mut config = match app_state.config.lock() {
                Ok(guard) => guard,
                Err(e) => {
                    eprintln!("Switch failed: settings lock poisoned: {e}"); let err = "Couldn't switch accounts. Try again.".to_string();
                    return Err((riot::SwitchFailure::from(err.clone()), err));
                }
            };

            let relaunch = config.active_id == Some(id);
            let announce = || {
                if !relaunch {
                    notify::switch_started(&app_handle, &name_for_switch);
                    update_tray_tooltip(&app_handle, &format!("Swapper: Switching to {name_for_switch}…"));
                }
                let _ = app_handle.emit(
                    "switch_started",
                    SwitchStartedPayload { id, name: name_for_switch.clone(), target: launch_target },
                );
            };
            riot::switch_account(&mut config, id, &bundled_deceive, &detection, launch_target, force, announce).map_err(
                |failure| {
                    let friendly =
                        notify::human_reason(&failure, &name_for_switch, use_deceive)
                            .unwrap_or_else(|| failure.detail.clone());
                    (failure, friendly)
                },
            )?;

            let updated_view = view(
                &config,
                &app_state.bundled_deceive,
                &app_state.remote.status(),
                false,
                app_state.hotkey_active.load(Ordering::SeqCst),
            );
            Ok::<_, (riot::SwitchFailure, String)>((updated_view, relaunch))
        })
        .await;

        update_tray_tooltip(&app, &default_tray_tooltip(&app));

        match result {
            Ok(Ok((updated_view, relaunch))) => {
                if !relaunch || use_deceive {
                    notify::switch_succeeded(&app, &name, use_deceive);
                }
                let _ = app.emit(
                    "switch_done",
                    SwitchDonePayload {
                        id,
                        view: updated_view,
                        relaunch,
                    },
                );
                if let Some(app_state) = app.try_state::<AppState>() {
                    let epoch = app_state.switch_guard.epoch_handle();
                    let launch_app = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let cancelled = || epoch.load(Ordering::SeqCst) != watch_epoch;
                        if let Err(error) = crate::riot_client::launch_when_signed_in(launch_target, &cancelled).await {
                            if !cancelled() {
                                eprintln!("Launch after switch failed: {error}");
                                notify::restart_skipped(&launch_app, &error);
                                let _ = launch_app.emit("launch_failed", LaunchFailedPayload { id, error });
                            }
                        }
                    });
                }
                // Watch in the background for a session that was dead on
                // arrival; the watch cancels itself when any other account
                // action starts. Accounts saved without a PUUID cannot be
                // verified, so they are never watched.
                if let Some(expected_puuid) = expected_puuid {
                    if let Some(app_state) = app.try_state::<AppState>() {
                        repair::spawn_session_watch(
                            app.clone(),
                            id,
                            name,
                            expected_puuid,
                            watch_epoch,
                            app_state.switch_guard.epoch_handle(),
                        );
                    }
                }
            }
            Ok(Err((failure, friendly_error))) => {
                notify::switch_failed(&app, &name, use_deceive, &failure);
                let _ = app.emit(
                    "switch_failed",
                    SwitchFailedPayload {
                        id,
                        error: friendly_error,
                        repairable: repair::is_repairable(failure.kind),
                    },
                );
            }
            Err(join_err) => {
                eprintln!("Background switch failed: {join_err}"); let err_msg = "Couldn't switch accounts. Try again.".to_string();
                let failure = riot::SwitchFailure::from(err_msg.clone());
                notify::switch_failed(&app, &name, use_deceive, &failure);
                let _ = app.emit(
                    "switch_failed",
                    SwitchFailedPayload {
                        id,
                        error: err_msg,
                        repairable: repair::is_repairable(failure.kind),
                    },
                );
            }
        }
    });

    Ok(())
}

#[tauri::command]
pub(crate) fn switch_account(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
    target: Option<vault::LaunchTarget>,
    force: Option<bool>,
) -> Result<(), String> {
    start_switch(&app, &state, id, target, force.unwrap_or(false))
}

#[tauri::command]
pub(crate) fn set_nickname(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: Uuid,
    name: String,
) -> Result<AppView, String> {
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    riot::set_nickname(&mut config, id, name)?;
    // The full app's sidebar picker keeps its own account list.
    let _ = app.emit("accounts_changed", ());
    Ok(view(
        &config,
        &state.bundled_deceive,
        &state.remote.status(),
        false,
        state.hotkey_active.load(Ordering::SeqCst),
    ))
}

#[tauri::command]
pub(crate) fn remove_account(app: tauri::AppHandle, state: State<'_, AppState>, id: Uuid) -> Result<AppView, String> {
    let _lease = state.switch_guard.acquire()?;
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    riot::remove_account(&mut config, id)?;
    // The full app's sidebar picker keeps its own account list.
    let _ = app.emit("accounts_changed", ());
    Ok(view(
        &config,
        &state.bundled_deceive,
        &state.remote.status(),
        false,
        state.hotkey_active.load(Ordering::SeqCst),
    ))
}

/// Saves a new account order. Every list (flyout, tray, full app) shows
/// accounts in saved order, so they refresh on `accounts_changed`.
#[tauri::command]
pub(crate) fn reorder_accounts(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<AppView, String> {
    let _lease = state.switch_guard.acquire()?;
    let mut config = state.config.lock().map_err(|e| { eprintln!("Settings lock poisoned: {e}"); "Couldn't read your settings. Restart Swapper.".to_string() })?;
    riot::reorder_accounts(&mut config, &ids)?;
    let updated = view(
        &config,
        &state.bundled_deceive,
        &state.remote.status(),
        false,
        state.hotkey_active.load(Ordering::SeqCst),
    );
    drop(config);
    let _ = app.emit("accounts_changed", ());
    Ok(updated)
}
