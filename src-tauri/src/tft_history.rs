//! Keeps every finished TFT game. The TFT client overwrites `TFTEoGStats.json` after each
//! game, so Swapper copies it, unchanged, to `<data root>/tft-history/<gameId>.json`.

use std::{fs::{self, File}, io::{self, Read, Write}, path::Path, path::PathBuf, time::Duration};
use tauri::{AppHandle, Emitter};

const POLL: Duration = Duration::from_secs(3);

/// serde_json reports truncated input as `UnexpectedEof` and malformed input as `InvalidData`.
fn half_written(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof)
}

fn game_length(game: &serde_json::Value) -> u64 {
    game["statsBlock"]["gameLengthSeconds"].as_u64().unwrap_or(0)
}

/// The client writes a stub with the same `gameId` when a game starts (every `ffaStanding`
/// is -1), then the real file at the end; only the real one counts as finished.
fn finished(game: &serde_json::Value) -> bool {
    game["statsBlock"]["players"]
        .as_array()
        .map_or(true, |players| players.is_empty() || players.iter().any(|p| p["ffaStanding"].as_i64().unwrap_or(1) > 0))
}

struct StoredGame {
    id: u64,
    approx_start_ms: Option<u64>,
    saved_at_ms: u64,
}

/// Stores the finished game in `source`, replacing a stored copy of the same `gameId`
/// only when the new one is longer (a stub saved by older builds, or a mid-game write).
fn store_info(source: &Path, dir: &Path) -> io::Result<Option<StoredGame>> {
    // One handle for bytes and time, so a game never gets the file time of the next one.
    let mut input = File::open(source)?;
    let modified = input.metadata()?.modified()?;
    let mut bytes = Vec::new();
    input.read_to_end(&mut bytes)?;
    if input.metadata()?.modified()? != modified {
        return Err(io::ErrorKind::InvalidData.into()); // rewritten while reading: retried next poll
    }
    drop(input);
    let game = serde_json::from_slice::<serde_json::Value>(&bytes)?;
    let id = game["gameId"].as_u64().ok_or(io::ErrorKind::InvalidData)?;
    if !finished(&game) {
        return Ok(None);
    }
    let target = dir.join(format!("{id}.json"));
    let mut already_finished = false;
    if let Ok(stored) = fs::read(&target) {
        let stored = serde_json::from_slice::<serde_json::Value>(&stored).unwrap_or_default();
        if finished(&stored) {
            already_finished = true;
            if game_length(&stored) >= game_length(&game) {
                return Ok(None);
            }
        }
    }
    fs::create_dir_all(dir)?;
    // Renamed into place, so a crash cannot leave a partial game that blocks the retry.
    let partial = target.with_extension("tmp");
    let mut file = File::create(&partial)?;
    file.write_all(&bytes)?;
    // The source file time is the only clue when a game ended while Swapper was closed.
    let _ = file.set_modified(modified);
    drop(file);
    fs::rename(partial, target)?;
    if already_finished {
        return Ok(None);
    }
    let saved_at_ms = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let length_ms = game_length(&game).saturating_mul(1000);
    let approx_start_ms = (saved_at_ms > 0 && length_ms > 0)
        .then(|| saved_at_ms.checked_sub(length_ms))
        .flatten();
    Ok(Some(StoredGame {
        id,
        approx_start_ms,
        saved_at_ms,
    }))
}

#[cfg(test)]
fn store(source: &Path, dir: &Path) -> io::Result<bool> {
    store_info(source, dir).map(|saved| saved.is_some())
}

fn record_game_info(
    source: &Path,
    dir: &Path,
    pin_expiry_pending: &mut bool,
    on_stored: impl FnOnce(StoredGame),
    expire_pin: impl FnOnce() -> Result<(), String>,
) -> io::Result<()> {
    // Retry an expiry write even if the client replaces or removes its end-of-game file.
    let stored = store_info(source, dir);
    let newly_stored = match stored {
        Ok(Some(info)) => {
            *pin_expiry_pending = true;
            on_stored(info);
            Ok(())
        }
        Ok(None) => Ok(()),
        Err(error) => Err(error),
    };
    if *pin_expiry_pending {
        expire_pin().map_err(io::Error::other)?;
        *pin_expiry_pending = false;
    }
    newly_stored
}

#[cfg(test)]
fn record_game(
    source: &Path,
    dir: &Path,
    pin_expiry_pending: &mut bool,
    on_stored: impl FnOnce(),
    expire_pin: impl FnOnce() -> Result<(), String>,
) -> io::Result<()> {
    record_game_info(source, dir, pin_expiry_pending, |_| on_stored(), expire_pin)
}

pub(crate) fn spawn_watch(app: AppHandle) {
    let Some(local) = std::env::var_os("LOCALAPPDATA") else {
        return;
    };
    let Ok(root) = crate::vault::data_root() else {
        return;
    };
    let source = PathBuf::from(local).join(r"TFT\Saved\Logs\TFTEoGStats.json");
    let dir = root.join("tft-history");
    std::thread::spawn(move || {
        if !source.exists() {
            eprintln!("TFT history: no finished game found yet");
        }
        let mut seen = None;
        let mut failed = false;
        let mut pin_expiry_pending = false;
        loop {
            // A missing file means TFT is not installed or has not finished a game.
            let modified = fs::metadata(&source).and_then(|meta| meta.modified()).ok();
            if pin_expiry_pending || (modified.is_some() && modified != seen) {
                // `seen` only advances on success, so anything else is retried next round.
                match record_game_info(&source, &dir, &mut pin_expiry_pending, |info| {
                    // Let the overlay stop recording spectator HUD and flush the last round immediately.
                    crate::tft::game_tracks::notify_eog_saved(
                        info.id,
                        info.approx_start_ms,
                        info.saved_at_ms,
                    );
                    if let Err(error) = app.emit("tft_game_saved", ()) {
                        eprintln!("TFT save notification failed: {error}");
                    }
                }, || {
                    crate::tft::tft_pinned_comp_expire()?;
                    if let Err(error) = app.emit("tft_pinned_comp_cleared", ()) {
                        eprintln!("TFT pin notification failed: {error}");
                    }
                    Ok(())
                }) {
                    Ok(()) => (seen, failed) = (modified, false),
                    Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                    Err(error) if half_written(&error) => {}
                    Err(error) if !failed => {
                        eprintln!("TFT history save failed: {error}");
                        failed = true;
                    }
                    Err(_) => {}
                }
            }
            std::thread::sleep(POLL);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stores_each_game_once_and_skips_invalid_json() {
        let root = std::env::temp_dir().join(format!("swapper-tft-{}", uuid::Uuid::new_v4()));
        let (source, dir) = (root.join("TFTEoGStats.json"), root.join("tft-history"));
        fs::create_dir_all(&root).unwrap();
        let count = || fs::read_dir(&dir).map_or(0, Iterator::count);

        for broken in [r#"{"gameId":8070706330,"statsBl"#, r#"{"gameMode":"TFT"}"#] {
            fs::write(&source, broken).unwrap();
            assert!(half_written(&store(&source, &dir).unwrap_err()));
            assert_eq!(count(), 0);
        }

        let game = r#"{"gameId":8070706330,"gameMode":"TFT","statsBlock":{"players":[]}}"#;
        fs::write(&source, game).unwrap();
        assert!(store(&source, &dir).unwrap());
        assert!(!store(&source, &dir).unwrap());
        assert_eq!(count(), 1);
        assert_eq!(fs::read_to_string(dir.join("8070706330.json")).unwrap(), game);

        fs::write(&source, r#"{"gameId":8070706331}"#).unwrap();
        store(&source, &dir).unwrap();
        assert_eq!(count(), 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn skips_start_stub_and_replaces_a_stored_stub_with_the_real_game() {
        let root = std::env::temp_dir().join(format!("swapper-tft-{}", uuid::Uuid::new_v4()));
        let (source, dir) = (root.join("TFTEoGStats.json"), root.join("tft-history"));
        fs::create_dir_all(&root).unwrap();
        let stub = r#"{"gameId":7,"statsBlock":{"gameLengthSeconds":21,"players":[{"ffaStanding":-1},{"ffaStanding":-1}]}}"#;
        let real = r#"{"gameId":7,"statsBlock":{"gameLengthSeconds":1904,"players":[{"ffaStanding":5},{"ffaStanding":1}]}}"#;

        fs::write(&source, stub).unwrap();
        assert!(!store(&source, &dir).unwrap());
        assert!(!dir.join("7.json").exists());

        // An older build saved the stub; the real file must replace it.
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("7.json"), stub).unwrap();
        fs::write(&source, real).unwrap();
        assert!(store(&source, &dir).unwrap());
        assert_eq!(fs::read_to_string(dir.join("7.json")).unwrap(), real);
        assert!(!store(&source, &dir).unwrap());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn new_game_clears_pin_once_and_retries_failed_clear() {
        crate::vault::with_test_data(|root| {
            let source = root.join("TFTEoGStats.json");
            let dir = root.join("tft-history");
            let first = Some("tftacademy:first".to_owned());
            let next = Some("metatft:123".to_owned());
            let mut pending = false;
            let clear = || crate::tft::tft_pinned_comp_expire();
            crate::tft::tft_pinned_comp_set(first.clone()).unwrap();
            assert!(crate::tft::pin_revision_explicit(
                crate::tft::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire)
            ));

            fs::write(&source, r#"{"gameId":10}"#).unwrap();
            assert!(record_game(&source, &dir, &mut pending, || {}, || Err("locked".into())).is_err());
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), first);
            record_game(&source, &dir, &mut pending, || {}, clear).unwrap();
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), None);
            assert!(!crate::tft::pin_revision_explicit(
                crate::tft::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire)
            ));

            crate::tft::tft_pinned_comp_set(next.clone()).unwrap();
            record_game(&source, &dir, &mut pending, || {}, clear).unwrap();
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), next);

            fs::write(&source, r#"{"gameId":11}"#).unwrap();
            record_game(&source, &dir, &mut pending, || {}, clear).unwrap();
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), None);

            // A longer mid-game/post-elimination write for the same finished gameId must not clear a newer pin again.
            crate::tft::tft_pinned_comp_set(next.clone()).unwrap();
            fs::write(
                &source,
                r#"{"gameId":11,"statsBlock":{"gameLengthSeconds":2100,"players":[{"ffaStanding":4}]}}"#,
            )
            .unwrap();
            record_game(&source, &dir, &mut pending, || {}, clear).unwrap();
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), next);
        });
    }

    #[test]
    fn save_event_fires_once_for_a_new_game_only() {
        let root = std::env::temp_dir().join(format!("swapper-tft-{}", uuid::Uuid::new_v4()));
        let (source, dir) = (root.join("TFTEoGStats.json"), root.join("tft-history"));
        fs::create_dir_all(&root).unwrap();
        let mut pending = false;
        let mut announced = 0;
        fs::write(&source, r#"{"gameId":20}"#).unwrap();
        record_game(&source, &dir, &mut pending, || announced += 1, || Ok(())).unwrap();
        assert_eq!(announced, 1);
        record_game(&source, &dir, &mut pending, || announced += 1, || Ok(())).unwrap();
        assert_eq!(announced, 1);
        fs::write(
            &source,
            r#"{"gameId":20,"statsBlock":{"gameLengthSeconds":2100,"players":[{"ffaStanding":2}]}}"#,
        )
        .unwrap();
        record_game(&source, &dir, &mut pending, || announced += 1, || Ok(())).unwrap();
        assert_eq!(announced, 1);
        fs::write(&source, r#"{"gameId":21}"#).unwrap();
        record_game(&source, &dir, &mut pending, || announced += 1, || Ok(())).unwrap();
        assert_eq!(announced, 2);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saved_copy_keeps_the_source_modified_time() {
        let root = std::env::temp_dir().join(format!("swapper-tft-{}", uuid::Uuid::new_v4()));
        let (source, dir) = (root.join("TFTEoGStats.json"), root.join("tft-history"));
        fs::create_dir_all(&root).unwrap();
        fs::write(&source, r#"{"gameId":30}"#).unwrap();
        let old = std::time::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        fs::OpenOptions::new().write(true).open(&source).unwrap().set_modified(old).unwrap();
        assert!(store(&source, &dir).unwrap());
        let saved = fs::metadata(dir.join("30.json")).unwrap().modified().unwrap();
        assert_eq!(saved.duration_since(std::time::UNIX_EPOCH).unwrap().as_secs(), 1_700_000_000);
        fs::remove_dir_all(root).unwrap();
    }
}
