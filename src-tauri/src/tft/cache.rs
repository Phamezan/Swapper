use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;
use std::{fs, future::Future, io, path::Path};
use tokio::sync::Mutex;

pub(super) const TTL: u64 = 6 * 60 * 60;

/// Cache results keep the caller's error type so terminal/retryable network
/// errors survive stale-fallback handling.
pub(super) trait CacheError: From<String> + std::fmt::Display {
    fn with_context(self, message: String) -> Self;
    fn failure_kind(&self) -> Option<super::FailureKind> {
        None
    }
    fn retry_after_secs(&self) -> Option<u64> {
        None
    }
}

impl CacheError for String {
    fn with_context(self, message: String) -> Self {
        format!("{self}. {message}")
    }
}

impl CacheError for super::TftError {
    fn with_context(self, message: String) -> Self {
        self.context(message)
    }
    fn failure_kind(&self) -> Option<super::FailureKind> {
        Some(self.kind())
    }
    fn retry_after_secs(&self) -> Option<u64> {
        super::TftError::retry_after_secs(self)
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Entry<T> {
    pub fetched_at: u64,
    pub data: T,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patch: Option<String>,
    #[serde(skip_deserializing)]
    pub stale: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bundled: bool,
    #[serde(skip_deserializing, default, skip_serializing_if = "std::ops::Not::not")]
    pub old_set: bool,
    #[serde(skip_deserializing, default, skip_serializing_if = "Option::is_none")]
    pub failure: Option<super::FailureKind>,
    #[serde(skip_deserializing, default, skip_serializing_if = "Option::is_none")]
    pub retry_after: Option<u64>,
}

impl<T> Entry<T> {
    pub(crate) fn fresh(fetched_at: u64, data: T) -> Self {
        Self {
            fetched_at,
            data,
            set: None,
            patch: None,
            stale: false,
            bundled: false,
            old_set: false,
            failure: None,
            retry_after: None,
        }
    }

    pub(super) fn with_data<U>(self, data: U) -> Entry<U> {
        Entry {
            fetched_at: self.fetched_at,
            data,
            set: self.set,
            patch: self.patch,
            stale: self.stale,
            bundled: self.bundled,
            old_set: self.old_set,
            failure: self.failure,
            retry_after: self.retry_after,
        }
    }
}

pub(super) struct Cache {
    file: &'static str,
    lock: Mutex<()>,
    ttl: u64,
    declares_set: bool,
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
            declares_set: false,
        }
    }

    pub(super) const fn declaring_set(mut self) -> Self {
        self.declares_set = true;
        self
    }

    /// The saved entry, however old, without fetching.
    pub(super) fn peek<T: DeserializeOwned>(&self, root: &Path) -> Option<Entry<T>> {
        fs::read(root.join(self.file))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
    }

    #[cfg(test)]
    pub(super) async fn hold_lock(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.lock.lock().await
    }

    pub(super) async fn load<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<T, E> {
        Ok(self.load_entry(root, refresh, now, fetch).await?.data)
    }

    pub(super) async fn load_entry<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<Entry<T>, E> {
        self.load_entry_for_set(root, refresh, now, None, |_| (None, None), fetch)
            .await
    }

    pub(super) async fn load_entry_keep_stale<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<Entry<T>, E> {
        Box::pin(self.load_entry_inner(root, refresh, true, now, None, |_| (None, None), |_| true, fetch))
            .await
    }

    pub(super) async fn load_entry_for_set<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        expected_set: Option<u32>,
        meta: impl Fn(&T) -> (Option<u32>, Option<String>),
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<Entry<T>, E> {
        Box::pin(self.load_entry_for_set_if(root, refresh, now, expected_set, meta, |_| true, fetch))
            .await
    }

    pub(super) async fn load_entry_for_set_if<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        now: u64,
        expected_set: Option<u32>,
        meta: impl Fn(&T) -> (Option<u32>, Option<String>),
        extra_fresh: impl Fn(&T) -> bool,
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<Entry<T>, E> {
        Box::pin(self.load_entry_inner(root, refresh, false, now, expected_set, meta, extra_fresh, fetch))
            .await
    }

    async fn load_entry_inner<T: DeserializeOwned + Serialize, E: CacheError>(
        &self,
        root: &Path,
        refresh: bool,
        keep_stale_on_refresh: bool,
        now: u64,
        expected_set: Option<u32>,
        meta: impl Fn(&T) -> (Option<u32>, Option<String>),
        extra_fresh: impl Fn(&T) -> bool,
        fetch: impl Future<Output = Result<T, E>>,
    ) -> Result<Entry<T>, E> {
        let _guard = self.lock.lock().await;
        let path = root.join(self.file);
        let cached: Option<Entry<T>> = self.peek(root);
        let is_hit = !refresh
            && cached.as_ref().is_some_and(|entry| {
                let (data_set, _) = meta(&entry.data);
                let cached_set = entry.set.or(data_set);
                let age_fresh = now
                    .checked_sub(entry.fetched_at)
                    .is_some_and(|age| age < self.ttl);
                let set_ok = expected_set.is_none_or(|want| cached_set == Some(want));
                age_fresh && set_ok && extra_fresh(&entry.data)
            });
        if is_hit {
            let mut entry = cached.unwrap();
            let (data_set, data_patch) = meta(&entry.data);
            entry.set = entry.set.or(data_set);
            entry.patch = entry.patch.or(data_patch);
            return Ok(entry);
        }

        // A failed or empty network result must never become a fresh cache entry.
        // The TS side mirrors this in `refreshCached` and `cached` (`TftComps.tsx`,
        // `tftGuideData.ts`).
        let fetched = match Box::pin(fetch).await {
            Ok(data) if is_empty_data(&data) => {
                Err(E::from(format!("Empty {} data from network", self.file)))
            }
            other => other,
        };
        let mark_stale = |mut entry: Entry<T>| {
            let (data_set, data_patch) = meta(&entry.data);
            entry.set = entry.set.or(data_set);
            entry.patch = entry.patch.or(data_patch);
            entry.stale = true;
            entry.old_set = expected_set.is_some_and(|want| entry.set != Some(want));
            entry
        };
        let bad_data = |entry| {
            let mut entry = mark_stale(entry);
            entry.failure = Some(super::FailureKind::BadData);
            entry.retry_after = None;
            entry
        };
        match fetched {
            Ok(data) => {
                let (data_set, data_patch) = meta(&data);
                if self.declares_set && data_set.is_none() {
                    let missing_err =
                        E::from(format!("{} response did not declare a set", self.file));
                    return if !refresh {
                        cached
                            .map(bad_data)
                            .ok_or_else(|| {
                                missing_err.with_context(format!(
                                    "No cached {} data available.",
                                    self.file
                                ))
                            })
                    } else {
                        Err(missing_err)
                    };
                }
                if let (Some(want), Some(have)) = (expected_set, data_set) {
                    if have != want {
                        let set_err = E::from(format!(
                            "set mismatch: expected set {want}, got set {have}"
                        ));
                        return if !refresh {
                            cached
                                .map(bad_data)
                                .ok_or_else(|| {
                                    set_err.with_context(format!(
                                        "No cached {} data available.",
                                        self.file
                                    ))
                                })
                        } else {
                            Err(set_err)
                        };
                    }
                }
                // Unknown current set is unverified: still show the fetched rows, but never
                // overwrite a saved snapshot from a newer set (or any tagged set with an untagged reply from a declaring source).
                let would_downgrade = expected_set.is_none()
                    && cached.as_ref().is_some_and(|entry| {
                        let saved_set = entry.set.or_else(|| meta(&entry.data).0);
                        match (saved_set, data_set) {
                            (Some(saved), Some(have)) => have < saved,
                            (Some(_), None) => self.declares_set,
                            _ => false,
                        }
                    });
                if would_downgrade {
                    return Ok(Entry {
                        fetched_at: now,
                        data,
                        set: data_set,
                        patch: data_patch,
                        stale: true,
                        bundled: false,
                        old_set: true,
                        failure: Some(super::FailureKind::BadData),
                        retry_after: None,
                    });
                }
                let entry = Entry {
                    fetched_at: now,
                    data,
                    set: data_set.or(expected_set),
                    patch: data_patch,
                    stale: false,
                    bundled: false,
                    old_set: false,
                    failure: None,
                    retry_after: None,
                };
                save_json(&path, &entry).map_err(|error| E::from(error))?;
                Ok(entry)
            }
            Err(error) if !refresh || keep_stale_on_refresh => cached
                .map(|entry| {
                    let mut entry = mark_stale(entry);
                    entry.failure = error.failure_kind();
                    entry.retry_after = error.retry_after_secs();
                    entry
                })
                .ok_or_else(|| {
                    error.with_context(format!("No cached {} data available.", self.file))
                }),
            Err(error) => Err(error),
        }
    }
}

/// True when a serialized result carries no usable rows or fields.
fn is_empty_data<T: Serialize>(data: &T) -> bool {
    serde_json::to_value(data)
        .map(|value| is_empty_value(&value))
        .unwrap_or(false)
}

fn is_empty_value(value: &Value) -> bool {
    match value {
        Value::Null => true,
        Value::Bool(_) | Value::Number(_) => false,
        Value::String(text) => text.is_empty(),
        Value::Array(items) => items.iter().all(is_empty_value),
        Value::Object(map) => map.values().all(is_empty_value),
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

pub(super) fn read_json<T: Default + serde::de::DeserializeOwned>(path: &Path) -> T {
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_network_results_are_not_cached() {
        let root = std::env::temp_dir().join(format!("swapper-tft-cache-{}", uuid::Uuid::new_v4()));
        let cache = Cache::with_ttl("test.json", 10);
        let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let empty: Result<Vec<u32>, String> = runtime.block_on(cache.load(
            &root, false, 100, async { Ok(vec![]) },
        ));
        assert!(empty.is_err());
        assert!(!root.join("test.json").exists());

        let filled: Vec<u32> = runtime.block_on(cache.load(
            &root, false, 100, async { Ok::<_, String>(vec![1, 2]) },
        )).unwrap();
        assert_eq!(filled, vec![1, 2]);

        // Past the TTL, an empty fetch falls back to the saved data instead of replacing it.
        let stale: Vec<u32> = runtime.block_on(cache.load(
            &root, false, 200, async { Ok::<_, String>(vec![]) },
        )).unwrap();
        assert_eq!(stale, vec![1, 2]);

        // A forced refresh with an empty result is an error and keeps the saved data.
        let refreshed: Result<Vec<u32>, String> = runtime.block_on(cache.load(
            &root, true, 200, async { Ok(vec![]) },
        ));
        assert!(refreshed.is_err());
        let kept: Vec<u32> = runtime.block_on(cache.load(
            &root, false, 10_000, async { Err::<Vec<u32>, String>("offline".into()) },
        )).unwrap();
        assert_eq!(kept, vec![1, 2]);

        let terminal: Result<Vec<u32>, super::super::TftError> = runtime.block_on(cache.load(
            &root, true, 200, async { Err(super::super::TftError::from(super::super::FetchError::Status(404))) },
        ));
        assert!(!terminal.unwrap_err().retryable());
        let transient: Result<Vec<u32>, super::super::TftError> = runtime.block_on(cache.load(
            &root, true, 200, async { Err(super::super::TftError::from(super::super::FetchError::Status(503))) },
        ));
        assert!(transient.unwrap_err().retryable());
        let _ = std::fs::remove_dir_all(root);
    }
}
