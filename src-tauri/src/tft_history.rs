//! Keeps every finished TFT game. The TFT client overwrites `TFTEoGStats.json` after each
//! game, so Swapper copies it, unchanged, to `<data root>/tft-history/<gameId>.json`.

use std::{fs, io, path::Path, path::PathBuf, time::Duration};

const POLL: Duration = Duration::from_secs(3);

/// serde_json reports truncated input as `UnexpectedEof` and malformed input as `InvalidData`.
fn half_written(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::InvalidData | io::ErrorKind::UnexpectedEof)
}

/// Stores the game in `source` unless its `gameId` is already stored.
fn store(source: &Path, dir: &Path) -> io::Result<()> {
    let bytes = fs::read(source)?;
    let id = serde_json::from_slice::<serde_json::Value>(&bytes)?["gameId"]
        .as_u64()
        .ok_or(io::ErrorKind::InvalidData)?;
    let target = dir.join(format!("{id}.json"));
    if target.exists() {
        return Ok(());
    }
    fs::create_dir_all(dir)?;
    // Renamed into place, so a crash cannot leave a partial game that blocks the retry.
    let partial = target.with_extension("tmp");
    fs::write(&partial, bytes)?;
    fs::rename(partial, target)
}

pub(crate) fn spawn_watch() {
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
        loop {
            // A missing file means TFT is not installed or has not finished a game.
            let modified = fs::metadata(&source).and_then(|meta| meta.modified()).ok();
            if modified.is_some() && modified != seen {
                // `seen` only advances on success, so anything else is retried next round.
                match store(&source, &dir) {
                    Ok(()) => (seen, failed) = (modified, false),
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
        store(&source, &dir).unwrap();
        store(&source, &dir).unwrap();
        assert_eq!(count(), 1);
        assert_eq!(fs::read_to_string(dir.join("8070706330.json")).unwrap(), game);

        fs::write(&source, r#"{"gameId":8070706331}"#).unwrap();
        store(&source, &dir).unwrap();
        assert_eq!(count(), 2);
        fs::remove_dir_all(root).unwrap();
    }
}
