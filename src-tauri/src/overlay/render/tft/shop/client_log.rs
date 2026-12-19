//! Tail the TFT client's own log. Only typed fields leave this module: the
//! raw lines hold player names and are never printed or stored.
use super::diagnostic;
use chrono::{NaiveDateTime, Utc};
use std::{
    fs::{File, OpenOptions},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    sync::mpsc::{self, Receiver, Sender, TrySendError},
    time::{Duration, Instant},
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, GetFileInformationByHandle,
};

const TAIL_POLL: Duration = Duration::from_millis(25);
const MAX_LINE: usize = 16 * 1024;
// A late or batched log flush must never act: older events are only timed.
// Measured in a live game (2026-12-16): the client flushes about every 200 ms, delays 20-240 ms.
pub(super) const MAX_BUY_AGE: Duration = Duration::from_millis(400);
const MAX_PHASE_AGE: Duration = Duration::from_secs(2);
const SCOUT_LEASE: Duration = Duration::from_secs(6);
/// Star-ups and match joins stay true for longer; this only excludes history.
const MAX_STATE_AGE: Duration = Duration::from_secs(10);
/// A match identity older than this is from an earlier session, not this game.
const MAX_IDENTITY_AGE_MS: i64 = 2 * 60 * 60 * 1000;
const IDENTITY_SKEW_MS: i64 = 5 * 1000;

#[derive(Debug, PartialEq, Eq)]
enum Event {
    /// A few real lines name no unit; they still prove a buy.
    Purchase(Option<String>),
    StarUp { unit: String, stars: u8 },
    Augment(Phase),
    /// The client joined this match. A reconnect logs the same id again.
    /// (`TrySetupShop` marks the lobby loading, also mid-match, so it is not used.)
    Match(String),
}

impl Event {
    fn kind(&self) -> &'static str {
        match self {
            Self::Purchase(_) => "purchase",
            Self::StarUp { .. } => "star_up",
            Self::Augment(_) => "augment",
            Self::Match(_) => "match",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Phase {
    ready: bool,
    count: u8,
    received: bool,
    displayed: bool,
    hidden: bool,
    expected: bool,
}

impl Phase {
    fn choosing(self) -> bool {
        self.expected && (self.displayed || (self.ready && (self.received || self.count > 0)))
    }
}

fn field<'a>(line: &'a str, tag: &str) -> Option<&'a str> {
    let (_, value) = line.split_once(tag)?;
    value.split_once(']').map(|(value, _)| value)
}

fn flag(line: &str, tag: &str) -> Option<bool> {
    match field(line, tag)? {
        "0" => Some(false),
        "1" => Some(true),
        _ => None,
    }
}

fn unit(line: &str) -> Option<String> {
    let (_, character) = line.split_once("[TFTCharacter_")?;
    let (instance, character) = character.split_once(" {")?;
    let (id, _) = character.split_once("}]")?;
    (!instance.is_empty() && instance.bytes().all(|b| b.is_ascii_digit())
        && id.starts_with("DA_") && (4..=96).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')).then(|| id.to_owned())
}

/// Canonical lowercase UUID, with hyphens only at 8-4-4-4-12.
fn canonical_uuid(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    if bytes.len() != 36 {
        return None;
    }
    for (i, &b) in bytes.iter().enumerate() {
        if matches!(i, 8 | 13 | 18 | 23) {
            if b != b'-' {
                return None;
            }
        } else if !b.is_ascii_hexdigit() {
            return None;
        }
    }
    Some(text.to_ascii_lowercase())
}

fn identity_fresh(at: u64, now_ms: i64) -> bool {
    let age = now_ms.saturating_sub(i64::try_from(at).unwrap_or(i64::MAX));
    (-IDENTITY_SKEW_MS..=MAX_IDENTITY_AGE_MS).contains(&age)
}

/// Only the id: the text before it holds the player's name.
fn match_id(body: &str) -> Option<String> {
    let (head, rest) = body.split_once(": MatchId replicated to client MatchId[")?;
    let (id, _) = rest.split_once(']')?;
    if !head.trim_start().starts_with("[Client] ") {
        return None;
    }
    canonical_uuid(id)
}

fn parse(bytes: &[u8]) -> Option<(NaiveDateTime, Event)> {
    let line = std::str::from_utf8(bytes).ok()?;
    let (stamp, rest) = line.strip_prefix('[')?.split_once(']')?;
    let (_, body) = rest.strip_prefix('[')?.split_once("]TFT:")?;
    let event = if body.contains("TFTAudioEventSubsystem:") {
        if body.contains("[Audio.Event.VO.Unit.Purchase]") && body.contains("[AC_VO_Action_Shop]") {
            Event::Purchase(unit(body))
        } else {
            let stars = match field(body, "[Audio.Event.VO.Unit.StarUp.")? {
                "2Star" => 2,
                "3Star" => 3,
                _ => return None,
            };
            Event::StarUp { unit: unit(body)?, stars }
        }
    } else if body.contains("TFTAugmentPlayerSubsystem_") && body.contains("Augment choice") {
        Event::Augment(Phase {
            ready: flag(body, " ChoicesReady[")?,
            count: field(body, " ChoiceCount[")?.parse().ok()?,
            received: flag(body, " ReceivedChoices[")?,
            displayed: flag(body, " WidgetDisplayed[")?,
            hidden: flag(body, " WasViewHiddenByScouting[")?,
            expected: flag(body, " SelectionExpected[")?,
        })
    } else {
        Event::Match(match_id(body)?)
    };
    let stamp = NaiveDateTime::parse_from_str(stamp, "%Y.%m.%d-%H.%M.%S:%3f").ok()?;
    Some((stamp, event))
}

fn file_id(file: &File) -> io::Result<(u32, u32, u32)> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
}

/// The match the log already named, with its earliest join time (not a reconnect).
fn last_match(mut log: impl BufRead) -> Option<(String, u64)> {
    let (mut line, mut found): (Vec<u8>, Option<(String, u64)>) = (Vec::new(), None);
    while log.read_until(b'\n', &mut line).is_ok_and(|n| n > 0) {
        if let Some((stamp, Event::Match(id))) = parse(&line) {
            let at = stamp.and_utc().timestamp_millis().max(0) as u64;
            found = Some(match found {
                Some((last, earliest)) if last == id => (last, earliest.min(at)),
                _ => (id, at),
            });
        }
        line.clear();
    }
    found
}

enum Message {
    Reset,
    History(String, u64),
    /// `delay`: line timestamp (UTC) to the tail reading it, in ms.
    Event { event: Event, delay: i64, read: Instant, at: u64 },
}

fn message(line: Option<(NaiveDateTime, Event)>) -> Message {
    let Some((stamp, event)) = line else { return Message::Reset };
    let delay = Utc::now().signed_duration_since(stamp.and_utc()).num_milliseconds();
    let at = stamp.and_utc().timestamp_millis().max(0) as u64;
    Message::Event { event, delay, read: Instant::now(), at }
}

#[derive(Default)]
struct Tail {
    id: Option<(u32, u32, u32)>,
    offset: u64,
    line: Vec<u8>,
    discard: bool,
}

impl Tail {
    /// The first read skips to the end and returns only the last match id before it.
    fn poll(&mut self, path: &Path, mut on_line: impl FnMut(Option<(NaiveDateTime, Event)>)) -> io::Result<Option<(String, u64)>> {
        let mut file = match OpenOptions::new().read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).open(path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e),
        };
        let id = file_id(&file)?;
        let len = file.metadata()?.len();
        if self.id.is_none() {
            self.offset = len;
            self.id = Some(id);
            return Ok(last_match(BufReader::new(file.take(len))));
        }
        if self.id != Some(id) || len < self.offset {
            self.id = Some(id);
            self.offset = 0;
            self.line.clear();
            self.discard = false;
            on_line(None);
        }
        if len <= self.offset { return Ok(None); }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut bytes = [0; 64 * 1024];
        let n = file.read(&mut bytes)?;
        self.offset += n as u64;
        for piece in bytes[..n].split_inclusive(|&byte| byte == b'\n') {
            let ends = piece.ends_with(b"\n");
            if !self.discard && self.line.len() + piece.len() <= MAX_LINE {
                self.line.extend_from_slice(piece);
                if ends {
                    if let Some(event) = parse(&self.line) { on_line(Some(event)); }
                }
            } else {
                self.discard = true;
            }
            if ends {
                self.line.clear();
                self.discard = false;
            }
        }
        Ok(None)
    }
}

#[derive(Debug)]
pub(in super::super) struct Purchase {
    pub unit: Option<String>,
    pub when: Instant,
}

#[derive(Default)]
pub(in super::super) struct Update {
    pub purchases: Vec<Purchase>,
    /// (unit id, stars), after any match join in this batch.
    pub stars: Vec<(String, u8)>,
    /// A match joined just now: the same id again after a reconnect.
    pub joined: Option<String>,
    pub joined_at: Option<u64>,
    /// A match the log named too long ago to act on.
    pub seen: Option<String>,
    pub seen_at: Option<u64>,
    pub delays: Vec<(String, i64)>,
    pub scouting: bool,
    pub choosing: bool,
    pub scan_scene: bool,
}

/// What one vision job takes from the log, also kept in the corpus.
#[derive(Clone, Debug, Default, serde::Serialize, serde::Deserialize)]
pub(super) struct Observation {
    /// Age in ms of each log buy when the job was sent.
    #[serde(default)]
    pub buys: Vec<u32>,
    /// Catalog-verified champion IDs aligned with buys. Older corpora only have ages.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub purchase_units: Vec<Option<String>>,
    pub choosing: bool,
    /// (event kind, arrival delay in ms) since the last recorded sample.
    #[serde(default)]
    pub delays: Vec<(String, i64)>,
}

pub(in super::super) struct ClientLog {
    _stop: Sender<()>,
    messages: Receiver<Message>,
    scouting_since: Option<Instant>,
    choosing_since: Option<Instant>,
}

impl ClientLog {
    pub(in super::super) fn start() -> Option<Self> {
        Self::follow(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"TFT\Saved\Logs\TFT.log"))
    }

    pub(in super::super) fn follow(path: PathBuf) -> Option<Self> {
        let (stop, closed) = mpsc::channel();
        let (tx, messages) = mpsc::sync_channel(64);
        std::thread::Builder::new().name("tft-client-log".into()).spawn(move || {
            let mut tail = Tail::default();
            loop {
                let mut disconnected = false;
                let history = tail.poll(&path, |line| {
                    disconnected |= matches!(tx.try_send(message(line)), Err(TrySendError::Disconnected(_)));
                });
                if let Ok(Some((id, at))) = history {
                    let now = Utc::now().timestamp_millis().max(0);
                    if identity_fresh(at, now)
                        && matches!(tx.try_send(Message::History(id, at)), Err(TrySendError::Disconnected(_)))
                    {
                        disconnected = true;
                    }
                }
                if disconnected || !matches!(closed.recv_timeout(TAIL_POLL), Err(mpsc::RecvTimeoutError::Timeout)) {
                    break;
                }
            }
        }).ok()?;
        Some(Self { _stop: stop, messages, scouting_since: None, choosing_since: None })
    }

    #[cfg(test)]
    pub(in super::super) fn fake(lines: &[String]) -> Self {
        let (stop, _) = mpsc::channel();
        let (tx, messages) = mpsc::sync_channel(64);
        // Like the tail, skip lines that carry no event.
        for event in lines.iter().filter_map(|line| parse(line.as_bytes())) { tx.send(message(Some(event))).unwrap(); }
        Self { _stop: stop, messages, scouting_since: None, choosing_since: None }
    }

    pub(in super::super) fn poll(&mut self) -> Update {
        let mut update = Update::default();
        let now = Instant::now();
        for message in self.messages.try_iter() {
            let (event, delay, read, at) = match message {
                Message::Event { event, delay, read, at } => (event, delay, read, at),
                Message::History(id, at) => {
                    update.seen = Some(id);
                    update.seen_at = Some(at);
                    continue;
                }
                Message::Reset => {
                    update = Update {
                        delays: update.delays,
                        joined: update.joined,
                        joined_at: update.joined_at,
                        seen: update.seen,
                        seen_at: update.seen_at,
                        ..Update::default()
                    };
                    self.scouting_since = None;
                    self.choosing_since = None;
                    continue;
                }
            };
            if diagnostic::enabled() {
                eprintln!("TFT log: {} delay={delay}ms", event.kind());
            }
            update.delays.push((event.kind().into(), delay));
            // Allow a little clock jitter, never a timestamp from the future.
            if delay < -50 { continue; }
            let age = Duration::from_millis(delay.max(0) as u64) + now.saturating_duration_since(read);
            let Some(when) = now.checked_sub(age) else {
                if let Event::Match(id) = event {
                    if identity_fresh(at, Utc::now().timestamp_millis()) {
                        update.seen = Some(id);
                        update.seen_at = Some(at);
                    }
                }
                continue;
            };
            match event {
                Event::Purchase(unit) if age <= MAX_BUY_AGE => {
                    update.purchases.push(Purchase { unit, when });
                }
                Event::StarUp { unit, stars } if age <= MAX_STATE_AGE => update.stars.push((unit, stars)),
                Event::Match(id) if age <= MAX_STATE_AGE => {
                    update.stars.clear();
                    update.joined = Some(id);
                    update.joined_at = Some(at);
                }
                Event::Match(id) => {
                    if identity_fresh(at, Utc::now().timestamp_millis()) {
                        update.seen = Some(id);
                        update.seen_at = Some(at);
                    }
                }
                Event::Augment(phase) if age <= MAX_PHASE_AGE => {
                    update.scan_scene |= self.choosing_since.is_some() != phase.choosing();
                    self.choosing_since = phase.choosing().then_some(when);
                    self.scouting_since = phase.hidden.then_some(when);
                }
                _ => (),
            }
        }
        // The client may never log the end of a phase, so both states expire.
        self.scouting_since = self.scouting_since.filter(|&when| now.duration_since(when) <= SCOUT_LEASE);
        self.choosing_since = self.choosing_since.filter(|&when| now.duration_since(when) <= SCOUT_LEASE);
        update.scouting = self.scouting_since.is_some();
        update.choosing = self.choosing_since.is_some();
        // shortcut: unverified whether scouting plays others' buy lines, so drop them all.
        if update.scouting { update.purchases.clear(); }
        update
    }
}

#[cfg(test)]
pub(in super::super) fn join(id: u8) -> String {
    format!("[Client] SyntheticPlayer: MatchId replicated to client MatchId[00000000-0000-0000-0000-0000000000{id:02x}]")
}

#[cfg(test)]
pub(in super::super) fn line(age_ms: i64, body: &str) -> String {
    let stamp = (Utc::now() - chrono::Duration::milliseconds(age_ms)).format("%Y.%m.%d-%H.%M.%S:%3f");
    format!("[{stamp}][591]TFT: {body}\n")
}

#[cfg(test)]
pub(super) fn buy(unit: &str) -> String {
    format!("Log: TFTAudioEventSubsystem: x[Audio.Event.VO.Unit.Purchase] x[TFTCharacter_2147234722 {{{unit}}}] x Event[A_VO_Purchase_Cue] x [AC_VO_Action_Shop]")
}

#[cfg(test)]
pub(in super::super) fn star_up(unit: &str, stars: u8) -> String {
    format!("Log: TFTAudioEventSubsystem: x[Audio.Event.VO.Unit.StarUp.{stars}Star] x[TFTCharacter_2147234722 {{{unit}}}] x")
}

#[cfg(test)]
pub(super) fn augment(flags: [u8; 6]) -> String {
    let [ready, count, received, displayed, hidden, expected] = flags;
    format!("TFTAugmentPlayerSubsystem_4: Augment choice x ChoicesReady[{ready}] ChoiceCount[{count}] ReceivedChoices[{received}] x WidgetDisplayed[{displayed}] WasViewHiddenByScouting[{hidden}] SelectionExpected[{expected}]")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(body: &str) -> Option<Event> {
        parse(line(0, body).as_bytes()).map(|(_, event)| event)
    }

    #[test]
    fn parses_only_the_typed_fields() {
        assert_eq!(event(&buy("DA_Akali_TrueDamage19")), Some(Event::Purchase(Some("DA_Akali_TrueDamage19".into()))));
        assert_eq!(event(&buy("not a unit")), Some(Event::Purchase(None)));
        assert_eq!(event(&buy("DA_Ahri19").replace("AC_VO_Action_Shop", "AC_VO_Other")), None);
        for stars in [2, 3] {
            assert_eq!(event(&star_up("DA_Ahri19", stars)), Some(Event::StarUp { unit: "DA_Ahri19".into(), stars }));
        }
        let Some(Event::Augment(phase)) = event(&augment([1, 3, 1, 0, 0, 1])) else { panic!("augment") };
        assert!(phase.choosing() && !phase.hidden);
        let Some(Event::Augment(idle)) = event(&augment([1, 0, 0, 0, 0, 0])) else { panic!("augment") };
        assert!(!idle.choosing());
        assert_eq!(event(&join(7)), Some(Event::Match("00000000-0000-0000-0000-000000000007".into())));
        assert_eq!(event(&join(7).replace("[Client]", "[Other]")), None);
        assert_eq!(event(&join(7).replace("0000-0000-0000-", "not-an-id-")), None);
        let upper = join(7).replace("00000000-0000-0000-0000-000000000007", "ABCDEF00-1234-5678-9ABC-DEF012345678");
        assert_eq!(event(&upper), Some(Event::Match("abcdef00-1234-5678-9abc-def012345678".into())));
        for malformed in [
            "ABCDEF00-1234-5678-9ABC-DEF01234567",
            "ABCDEF001234-5678-9ABC-DEF012345678",
            "ABCDEF00-1234-5678-9ABC-DEF01234567G",
            "ABCDEF00_1234_5678_9ABC_DEF012345678",
        ] {
            assert_eq!(event(&join(7).replace("00000000-0000-0000-0000-000000000007", malformed)), None, "{malformed}");
        }
        assert_eq!(event("TFTShopPlayerSubsystem_1: TrySetupShop"), None, "the lobby loading");
        assert!(parse(b"[bad][1]TFT: x").is_none());
    }

    #[test]
    fn startup_history_keeps_earliest_join_and_rejects_stale_identity() {
        let stamp = |text: &str| -> String {
            format!("[{text}][591]TFT: {}\n", join(3))
        };
        let log = format!(
            "{}{}{}",
            stamp("2026.12.19-04.00.00:000"),
            stamp("2026.12.19-04.05.00:000"),
            line(0, &buy("DA_Ahri19")),
        );
        let (id, at) = last_match(log.as_bytes()).unwrap();
        assert_eq!(id, "00000000-0000-0000-0000-000000000003");
        let earliest = NaiveDateTime::parse_from_str("2026.12.19-04.00.00:000", "%Y.%m.%d-%H.%M.%S:%3f")
            .unwrap().and_utc().timestamp_millis() as u64;
        assert_eq!(at, earliest);
        let now = earliest as i64 + MAX_IDENTITY_AGE_MS;
        assert!(identity_fresh(at, now));
        assert!(!identity_fresh(at, now + 1));
        assert!(!identity_fresh(at + 10_000, (at as i64) + 1_000));
        let stale = ClientLog::fake(&[line(3 * 3_600_000, &join(1))]).poll();
        assert!(stale.seen.is_none() && stale.seen_at.is_none());
    }

    #[test]
    fn age_limits_what_an_event_may_do() {
        let buys = |age| ClientLog::fake(&[line(age, &buy("DA_Ahri19"))]).poll();
        let fresh = buys(0);
        assert_eq!(fresh.purchases.len(), 1);
        assert_eq!(buys(250).purchases.len(), 1, "a normal flush delay");
        for age in [500, 60_000, -5_000] {
            let update = buys(age);
            assert!(update.purchases.is_empty(), "{age}");
            // Still measured.
            assert_eq!(update.delays.len(), 1);
            assert!((update.delays[0].1 - age).abs() < 100);
        }
    }

    #[test]
    fn a_match_join_drops_the_stars_before_it() {
        let update = ClientLog::fake(&[
            line(3_000, &star_up("DA_Old19", 2)),
            line(2_000, &join(1)),
            line(1_000, &star_up("DA_Ahri19", 3)),
            line(60_000, &star_up("DA_History19", 2)),
        ]).poll();
        assert!(update.joined.is_some());
        assert_eq!(update.stars, [("DA_Ahri19".to_string(), 3)]);
        for age in [11_000, 3 * 3_600_000] {
            let old = ClientLog::fake(&[line(age, &join(1))]).poll();
            assert!(old.joined.is_none() && old.seen.is_some(), "{age}");
        }
    }

    #[test]
    fn augment_and_scouting_flags() {
        let mut log = ClientLog::fake(&[line(0, &augment([1, 3, 1, 0, 0, 1]))]);
        let update = log.poll();
        assert!(update.choosing && update.scan_scene && !update.scouting);
        assert!(!log.poll().scan_scene);
        let update = ClientLog::fake(&[line(0, &augment([1, 0, 0, 0, 1, 0])), line(0, &buy("DA_Ahri19"))]).poll();
        assert!(update.scouting && update.purchases.is_empty());
        assert!(!ClientLog::fake(&[line(3_000, &augment([1, 0, 0, 0, 1, 0]))]).poll().scouting);
    }

    #[test]
    fn tail_starts_at_the_end_and_follows_rotation() {
        let dir = std::env::temp_dir().join(format!("swapper-tft-log-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("TFT.log");
        let mut tail = Tail::default();
        let mut history = None;
        let mut poll = || {
            let mut seen = Vec::new();
            let before = tail.poll(&path, |line| seen.push(line.map(|(_, event)| event))).unwrap();
            history = history.take().or(before);
            seen
        };
        let append = |text: &str| {
            use std::io::Write;
            OpenOptions::new().append(true).create(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
        };
        assert!(poll().is_empty(), "missing file");
        append(&line(0, &join(1)));
        append(&line(0, &join(2)));
        append(&line(0, &buy("DA_Old19")));
        assert!(poll().is_empty(), "history is skipped");
        let next = line(0, &buy("DA_Ahri19"));
        append(&next[..20]);
        assert!(poll().is_empty(), "partial line");
        append(&next[20..]);
        assert_eq!(poll(), [Some(Event::Purchase(Some("DA_Ahri19".into())))]);
        std::fs::rename(&path, dir.join("TFT-backup.log")).unwrap();
        assert!(poll().is_empty(), "between rename and create");
        append(&line(0, &buy("DA_Zoe19")));
        assert_eq!(poll(), [None, Some(Event::Purchase(Some("DA_Zoe19".into())))]);
        assert_eq!(history.as_ref().map(|(id, _)| id.as_str()), Some("00000000-0000-0000-0000-000000000002"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
