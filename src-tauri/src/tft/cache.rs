use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{fs, future::Future, io, path::Path};
use tokio::sync::Mutex;

pub(super) const TTL: u64 = 6 * 60 * 60;

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Entry<T> {
    pub fetched_at: u64,
    pub data: T,
    #[serde(skip_deserializing)]
    pub stale: bool,
}

pub(super) struct Cache {
    file: &'static str,
    lock: Mutex<()>,
    ttl: u64,
}

impl Cache {
    pub(super) const fn new(file: &'static str) -> Self {
        Self::with_ttl(file, TTL)
    }

    pub(super) const fn with_ttl(file: &'static str, ttl: u64) -> Self {
        Self {
            file,
            lock: Mutex::const_new(()),
            ttl,
        }
    }

    /// The saved entry, however old, without fetching.
    pub(super) fn peek<T: DeserializeOwned>(&self, root: &Path) -> Option<Entry<T>> {
        fs::read(root.join(self.file))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    }

    pub(super) async fn load<T: DeserializeOwned + Serialize>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        fetch: impl Future<Output = Result<T, String>>,
    ) -> Result<T, String> {
        Ok(self.load_entry(root, refresh, now, fetch).await?.data)
    }

    pub(super) async fn load_entry<T: DeserializeOwned + Serialize>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        fetch: impl Future<Output = Result<T, String>>,
    ) -> Result<Entry<T>, String> {
        let _guard = self.lock.lock().await;
        let path = root.join(self.file);
        let cached: Option<Entry<T>> = self.peek(root);
        if !refresh
            && cached.as_ref().is_some_and(|entry| {
                now.checked_sub(entry.fetched_at)
                    .is_some_and(|age| age < self.ttl)
            })
        {
            return Ok(cached.unwrap());
        }

        match fetch.await {
            Ok(data) => {
                let entry = Entry {
                    fetched_at: now,
                    data,
                    stale: false,
                };
                save_json(&path, &entry)?;
                Ok(entry)
            }
            Err(error) if !refresh => cached
                .map(|entry| Entry { stale: true, ..entry })
                .ok_or_else(|| format!("{error}. No cached {} data available.", self.file)),
            Err(error) => Err(error),
        }
    }
}

pub(super) fn save_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|error| error.to_string())?;
    let pending = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    let result = (|| -> io::Result<()> {
        fs::create_dir_all(path.parent().expect("TFT data file has a parent"))?;
        fs::write(&pending, bytes)?;
        fs::rename(&pending, path)
    })();
    if let Err(error) = result {
        let _ = fs::remove_file(pending);
        return Err(format!(
            "Couldn't save TFT data ({}): {error}",
            path.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    Ok(())
}
