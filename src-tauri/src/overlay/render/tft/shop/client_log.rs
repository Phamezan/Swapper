//! Tail the TFT client's own log. Only typed fields leave this module: the
//! raw lines hold player names and are never printed or stored.
use super::diagnostic;
use chrono::{NaiveDateTime, Utc};
use std::{
    fs::{File, OpenOptions},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    path::{Path, PathBuf},
    sync::{Arc, atomic::{AtomicBool, Ordering}, mpsc::{self, Receiver, Sender, TrySendError}},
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
    /// The client changed scene: `true` for a match, `false` for startup, the lobby or a lost connection.
    Scene(bool),
}

impl Event {
    fn kind(&self) -> &'static str {
        match self {
            Self::Purchase(_) => "purchase",
            Self::StarUp { .. } => "star_up",
            Self::Augment(_) => "augment",
            Self::Match(_) => "match",
            Self::Scene(_) => "scene",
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
    // Audio lines name an actor before the unit id. Most units use
    // TFTCharacter_<instance>, but skinned units use named blueprints such as
    // BP_Yorick_Skin21_C_<instance>; only the trailing instance and id matter.
    for (brace, _) in line.match_indices(" {") {
        let Some((_, actor)) = line[..brace].rsplit_once('[') else { continue };
        let Some((id, _)) = line[brace + 2..].split_once("}]") else { continue };
        let instance = actor.rsplit_once('_').map_or(actor, |(_, tail)| tail);
        if !instance.is_empty()
            && instance.bytes().all(|b| b.is_ascii_digit())
            && (id.starts_with("DA_") || id.starts_with("TFT19_"))
            && (4..=96).contains(&id.len())
            && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Some(id.to_owned());
        }
    }
    None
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

/// A match loads its map from a game server (`<address>/Game/...`); every other scene loads a local
/// one (`/Mode_Bootstrap/...`, `/Game/...`). Never keep the text: a match line holds the player's key.
fn scene(body: &str) -> Option<bool> {
    let url = body.strip_prefix("LogLoad: LoadMap: ")?;
    Some(!url.starts_with('/'))
}

fn parse(bytes: &[u8]) -> Option<(NaiveDateTime, Event)> {
    let line = std::str::from_utf8(bytes).ok()?;
    let (stamp, rest) = line.strip_prefix('[')?.split_once(']')?;
    let (_, rest) = rest.strip_prefix('[')?.split_once(']')?;
    let event = if let Some(in_match) = scene(rest) {
        Event::Scene(in_match)
    } else {
        tft_event(rest.strip_prefix("TFT:")?)?
    };
    let stamp = NaiveDateTime::parse_from_str(stamp, "%Y.%m.%d-%H.%M.%S:%3f").ok()?;
    Some((stamp, event))
}

fn tft_event(body: &str) -> Option<Event> {
    Some(if body.contains("TFTAudioEventSubsystem:") {
        if !body.trim_start().starts_with("[Client] ") {
            return None;
        }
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
    })
}

fn file_id(file: &File) -> io::Result<(u32, u32, u32)> {
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
}

/// The current match section: last match id, earliest join time and the user's
/// star-ups after its first join line. Replayed on attach or reattach.
#[derive(Debug, Default, PartialEq, Eq)]
struct Replay {
    match_id: Option<String>,
    joined_at: Option<u64>,
    stars: Vec<(String, u8)>,
    /// The last scene the client loaded is a match.
    in_match: bool,
}

fn replay_match(mut log: impl BufRead) -> io::Result<Replay> {
    let mut line = Vec::new();
    let mut replay = Replay::default();
    while log.read_until(b'\n', &mut line)? > 0 {
        if let Some((stamp, event)) = parse(&line) {
            let at = stamp.and_utc().timestamp_millis().max(0) as u64;
            match event {
                Event::Match(id) => {
                    if replay.match_id.as_deref() != Some(id.as_str()) {
                        replay.stars.clear();
                        replay.match_id = Some(id);
                        replay.joined_at = Some(at);
                    } else {
                        replay.joined_at = Some(replay.joined_at.map_or(at, |old| old.min(at)));
                    }
                }
                Event::StarUp { unit, stars } if replay.match_id.is_some() => {
                    replay.stars.push((unit, stars));
                }
                Event::Scene(in_match) => replay.in_match = in_match,
                _ => (),
            }
        }
        line.clear();
    }
    Ok(replay)
}

enum Message {
    Replay { replay: Replay, reattach: bool },
    /// `delay`: line timestamp (UTC) to the tail reading it, in ms.
    Event { event: Event, delay: i64, read: Instant, at: u64 },
}

fn message((stamp, event): (NaiveDateTime, Event)) -> Message {
    let delay = Utc::now().signed_duration_since(stamp.and_utc()).num_milliseconds();
    let at = stamp.and_utc().timestamp_millis().max(0) as u64;
    Message::Event { event, delay, read: Instant::now(), at }
}

#[derive(Default)]
struct Tail {
    id: Option<(u32, u32, u32)>,
    offset: u64,
    /// Bytes already covered by `replay_match` after rotation/reattach; match, scene and
    /// `StarUp` lines ending at or before this offset must not be emitted again.
    /// 0 when the replay found no match, as it then kept no star-ups either.
    replayed_through: u64,
    line: Vec<u8>,
    discard: bool,
}

impl Tail {
    /// The first read skips live history but replays the current match's star-ups.
    fn poll(
        &mut self,
        path: &Path,
        mut on_line: impl FnMut((NaiveDateTime, Event)),
        mut on_replay: impl FnMut(Replay, bool),
    ) -> io::Result<()> {
        let mut file = match OpenOptions::new().read(true)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE).open(path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e),
        };
        let id = file_id(&file)?;
        let len = file.metadata()?.len();
        if self.id.is_none() {
            let replay = replay_match(BufReader::new(file.take(len)))?;
            self.offset = len;
            self.id = Some(id);
            self.replayed_through = 0;
            on_replay(replay, false);
            return Ok(());
        }
        if self.id != Some(id) || len < self.offset {
            let replay = replay_match(BufReader::new((&file).take(len)))?;
            self.id = Some(id);
            self.offset = 0;
            self.line.clear();
            self.discard = false;
            self.replayed_through = if replay.match_id.is_some() { len } else { 0 };
            on_replay(replay, true);
        }
        if len <= self.offset { return Ok(()); }
        file.seek(SeekFrom::Start(self.offset))?;
        let mut bytes = [0; 64 * 1024];
        let n = file.read(&mut bytes)?;
        let mut cursor = self.offset;
        self.offset += n as u64;
        for piece in bytes[..n].split_inclusive(|&byte| byte == b'\n') {
            cursor += piece.len() as u64;
            let ends = piece.ends_with(b"\n");
            if !self.discard && self.line.len() + piece.len() <= MAX_LINE {
                self.line.extend_from_slice(piece);
                if ends {
                    if let Some(event) = parse(&self.line) {
                        let covered = cursor <= self.replayed_through
                            && matches!(event.1, Event::Match(_) | Event::StarUp { .. } | Event::Scene(_));
                        if !covered {
                            on_line(event);
                        }
                    }
                }
            } else {
                self.discard = true;
            }
            if ends {
                self.line.clear();
                self.discard = false;
            }
        }
        if self.offset >= self.replayed_through {
            self.replayed_through = 0;
        }
        Ok(())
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
    /// Live `StarUp` lines (not from attach/reattach history replay).
    pub live_stars: Vec<(String, u8)>,
    /// A match joined just now: the same id again after a reconnect.
    pub joined: Option<String>,
    pub joined_at: Option<u64>,
    /// A match the log named too long ago to act on.
    pub seen: Option<String>,
    pub seen_at: Option<u64>,
    pub delays: Vec<(String, i64)>,
    pub scouting: bool,
    /// Last fresh `WasViewHiddenByScouting` event in this batch (`Some(true)` = scouting, `Some(false)` = own view).
    pub view_scouting: Option<bool>,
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
    /// Set by the tail itself, as a full message queue may drop events.
    in_match: Arc<AtomicBool>,
}

impl ClientLog {
    pub(in super::super) fn start() -> Option<Self> {
        Self::follow(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"TFT\Saved\Logs\TFT.log"))
    }

    pub(in super::super) fn follow(path: PathBuf) -> Option<Self> {
        let (stop, closed) = mpsc::channel();
        let (tx, messages) = mpsc::sync_channel(64);
        let in_match = Arc::new(AtomicBool::new(false));
        let playing = in_match.clone();
        std::thread::Builder::new().name("tft-client-log".into()).spawn(move || {
            let mut tail = Tail::default();
            let mut reported = false;
            loop {
                // Both callbacks flag a closed receiver; Cell lets them share the flag.
                let disconnected = std::cell::Cell::new(false);
                let send = |m| if matches!(tx.try_send(m), Err(TrySendError::Disconnected(_))) { disconnected.set(true) };
                let result = tail.poll(
                    &path,
                    |line| match line.1 {
                        Event::Scene(scene) => playing.store(scene, Ordering::Release),
                        _ => send(message(line)),
                    },
                    |replay, reattach| {
                        playing.store(replay.in_match, Ordering::Release);
                        send(Message::Replay { replay, reattach });
                    },
                );
                if let Err(error) = result {
                    if !reported {
                        eprintln!("Couldn't read TFT.log: {error}");
                        reported = true;
                    }
                }
                if disconnected.get() || !matches!(closed.recv_timeout(TAIL_POLL), Err(mpsc::RecvTimeoutError::Timeout)) {
                    break;
                }
            }
        }).ok()?;
        Some(Self { _stop: stop, messages, scouting_since: None, choosing_since: None, in_match })
    }

    /// The client is in a match, not in the lobby. `false` until the log has been read.
    pub(in super::super) fn in_match(&self) -> bool {
        self.in_match.load(Ordering::Acquire)
    }

    #[cfg(test)]
    pub(in super::super) fn fake(lines: &[String]) -> Self {
        let (stop, _) = mpsc::channel();
        let (tx, messages) = mpsc::sync_channel(64);
        // Like the tail, skip lines that carry no event.
        for event in lines.iter().filter_map(|line| parse(line.as_bytes())) { tx.send(message(event)).unwrap(); }
        Self { _stop: stop, messages, scouting_since: None, choosing_since: None, in_match: Arc::default() }
    }

    pub(in super::super) fn poll(&mut self) -> Update {
        let mut update = Update::default();
        let now = Instant::now();
        let mut replayed_id: Option<String> = None;
        for message in self.messages.try_iter() {
            let (event, delay, read, at) = match message {
                Message::Event { event, delay, read, at } => (event, delay, read, at),
                Message::Replay { replay, reattach } => {
                    if reattach {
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
                    }
                    let fresh = replay.joined_at.is_none_or(|at| identity_fresh(at, Utc::now().timestamp_millis()));
                    if !fresh {
                        continue;
                    }
                    if let Some(id) = replay.match_id {
                        if reattach {
                            update.joined = Some(id.clone());
                            update.joined_at = replay.joined_at;
                        } else {
                            update.seen = Some(id.clone());
                            update.seen_at = replay.joined_at;
                        }
                        replayed_id = Some(id);
                    }
                    update.stars.extend(replay.stars);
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
                Event::StarUp { unit, stars } if age <= MAX_STATE_AGE => {
                    update.live_stars.push((unit.clone(), stars));
                    update.stars.push((unit, stars));
                }
                Event::Match(id) if age <= MAX_STATE_AGE => {
                    if replayed_id.as_deref() != Some(id.as_str()) {
                        update.stars.clear();
                        update.live_stars.clear();
                    }
                    update.joined = Some(id);
                    update.joined_at = Some(at);
                }
                Event::Match(id) => {
                    if replayed_id.as_deref() != Some(id.as_str())
                        && identity_fresh(at, Utc::now().timestamp_millis())
                    {
                        update.seen = Some(id);
                        update.seen_at = Some(at);
                    }
                }
                Event::Augment(phase) if age <= MAX_PHASE_AGE => {
                    update.scan_scene |= self.choosing_since.is_some() != phase.choosing();
                    self.choosing_since = phase.choosing().then_some(when);
                    self.scouting_since = phase.hidden.then_some(when);
                    update.view_scouting = Some(phase.hidden);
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
    format!("[Client] Log: TFTAudioEventSubsystem: x[Audio.Event.VO.Unit.Purchase] x[TFTCharacter_2147234722 {{{unit}}}] x Event[A_VO_Purchase_Cue] x [AC_VO_Action_Shop]")
}

#[cfg(test)]
pub(in super::super) fn star_up(unit: &str, stars: u8) -> String {
    format!("[Client] Log: TFTAudioEventSubsystem: x[Audio.Event.VO.Unit.StarUp.{stars}Star] x[TFTCharacter_2147234722 {{{unit}}}] x")
}

#[cfg(test)]
pub(super) fn augment(flags: [u8; 6]) -> String {
    let [ready, count, received, displayed, hidden, expected] = flags;
    format!("TFTAugmentPlayerSubsystem_4: Augment choice x ChoicesReady[{ready}] ChoiceCount[{count}] ReceivedChoices[{received}] x WidgetDisplayed[{displayed}] WasViewHiddenByScouting[{hidden}] SelectionExpected[{expected}]")
}

#[cfg(test)]
mod tests {

    #[test]
    fn replay_propagates_a_read_error() {
        struct Unreadable;
        impl io::Read for Unreadable {
            fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
                Err(io::Error::from(io::ErrorKind::PermissionDenied))
            }
        }
        let result = replay_match(BufReader::new(Unreadable));
        assert_eq!(result.err().unwrap().kind(), io::ErrorKind::PermissionDenied);
    }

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
        // Real StarUp lines use Actor[...] and some skinned units use BP_* actors.
        let real = "[Client] Log: TFTAudioEventSubsystem: [Audio.Event.VO.Unit.StarUp.2Star] Actor[TFTCharacter_2147304650 {DA_Viego19}] x Event[A_VO_StarUp_2_Cue] x";
        assert_eq!(event(real), Some(Event::StarUp { unit: "DA_Viego19".into(), stars: 2 }));
        let skinned = real
            .replace("TFTCharacter_2147304650", "BP_Yorick_Skin21_C_2147327124")
            .replace("DA_Viego19", "DA_Yorick19");
        assert_eq!(event(&skinned), Some(Event::StarUp { unit: "DA_Yorick19".into(), stars: 2 }));
        let purchase = buy("DA_Yorick19").replace("TFTCharacter_2147234722", "BP_Yorick_Skin21_C_2147327124");
        assert_eq!(event(&purchase), Some(Event::Purchase(Some("DA_Yorick19".into()))));
        assert_eq!(event(&real.replace("[Client]", "[Other]")), None, "other players' audio is ignored");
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
        let replay = replay_match(log.as_bytes()).unwrap();
        assert_eq!(replay.match_id.as_deref(), Some("00000000-0000-0000-0000-000000000003"));
        let earliest = NaiveDateTime::parse_from_str("2026.12.19-04.00.00:000", "%Y.%m.%d-%H.%M.%S:%3f")
            .unwrap().and_utc().timestamp_millis() as u64;
        assert_eq!(replay.joined_at, Some(earliest));
        let trail = format!("{}{}", log, line(0, &star_up("DA_Viego19", 2)));
        let replay = replay_match(trail.as_bytes()).unwrap();
        assert_eq!(replay.stars, [("DA_Viego19".to_string(), 2)]);
        let now = earliest as i64 + MAX_IDENTITY_AGE_MS;
        assert!(identity_fresh(earliest, now));
        assert!(!identity_fresh(earliest, now + 1));
        assert!(!identity_fresh(earliest + 10_000, (earliest as i64) + 1_000));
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
        for age in [11_000, 3_600_000] {
            let old = ClientLog::fake(&[line(age, &join(1))]).poll();
            assert!(old.joined.is_none() && old.seen.is_some(), "{age}");
        }
        let stale = ClientLog::fake(&[line(3 * 3_600_000, &join(1))]).poll();
        assert!(stale.seen.is_none(), "stale identity is rejected");
    }

    #[test]
    fn augment_and_scouting_flags() {
        let mut log = ClientLog::fake(&[line(0, &augment([1, 3, 1, 0, 0, 1]))]);
        let update = log.poll();
        assert!(update.choosing && update.scan_scene && !update.scouting && update.view_scouting == Some(false));
        let next = log.poll();
        assert!(!next.scan_scene && next.view_scouting.is_none());
        let update = ClientLog::fake(&[line(0, &augment([1, 0, 0, 0, 1, 0])), line(0, &buy("DA_Ahri19"))]).poll();
        assert!(update.scouting && update.view_scouting == Some(true) && update.purchases.is_empty());
        assert!(!ClientLog::fake(&[line(3_000, &augment([1, 0, 0, 0, 1, 0]))]).poll().scouting);

        // Last view event in the batch wins: scouting [1] then own view [0] resumes.
        let batch = ClientLog::fake(&[
            line(200, &augment([1, 0, 0, 0, 1, 0])),
            line(0, &augment([1, 0, 0, 0, 0, 0])),
        ]).poll();
        assert!(!batch.scouting && batch.view_scouting == Some(false));
        // Reverse order: own view [0] then scouting [1] stays scouting.
        let reverse = ClientLog::fake(&[
            line(200, &augment([1, 0, 0, 0, 0, 0])),
            line(0, &augment([1, 0, 0, 0, 1, 0])),
        ]).poll();
        assert!(reverse.scouting && reverse.view_scouting == Some(true));
    }

    #[test]
    fn tail_starts_at_the_end_and_follows_rotation() {
        let dir = std::env::temp_dir().join(format!("swapper-tft-log-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("TFT.log");
        let mut tail = Tail::default();
        let append = |text: &str| {
            use std::io::Write;
            OpenOptions::new().append(true).create(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
        };
        let poll = |tail: &mut Tail| {
            let mut seen = Vec::new();
            let mut replays = Vec::new();
            tail.poll(
                &path,
                |line| seen.push(event_copy(line)),
                |replay, reattach| replays.push((replay, reattach)),
            ).unwrap();
            (seen, replays)
        };
        assert!(poll(&mut tail).0.is_empty(), "missing file");
        append(&line(0, &join(1)));
        append(&line(0, &join(2)));
        append(&line(0, &buy("DA_Old19")));
        let (lines, replays) = poll(&mut tail);
        assert!(lines.is_empty(), "history is skipped");
        let (replay, reattach) = replays.into_iter().next().expect("current match replay");
        assert!(!reattach);
        assert_eq!(replay.match_id.as_deref(), Some("00000000-0000-0000-0000-000000000002"));
        let next = line(0, &buy("DA_Ahri19"));
        append(&next[..20]);
        assert!(poll(&mut tail).0.is_empty(), "partial line");
        append(&next[20..]);
        assert_eq!(poll(&mut tail).0, [Event::Purchase(Some("DA_Ahri19".into()))]);
        std::fs::rename(&path, dir.join("TFT-backup.log")).unwrap();
        assert!(poll(&mut tail).0.is_empty(), "between rename and create");
        append(&line(0, &buy("DA_Zoe19")));
        let (lines, replays) = poll(&mut tail);
        assert_eq!(lines, [Event::Purchase(Some("DA_Zoe19".into()))]);
        let (replay, reattach) = replays.into_iter().next().expect("reset replay");
        assert!(reattach && replay.match_id.is_none());
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn event_copy((_, event): (NaiveDateTime, Event)) -> Event {
        event
    }

    #[test]
    fn late_attach_replays_current_match_star_ups_only() {
        let dir = std::env::temp_dir().join(format!("swapper-tft-log-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("TFT.log");
        let content = [
            line(300_000, &join(9)),
            line(290_000, &star_up("DA_Old19", 2)),
            line(200_000, &join(10)),
            line(190_000, &star_up("DA_Sona19_Pentakill", 2)),
            line(180_000, &star_up("DA_Viego19", 2)),
            line(170_000, &buy("DA_Viego19")),
        ]
        .concat();
        std::fs::write(&path, content).unwrap();
        let mut log = ClientLog::follow(path).unwrap();
        let update = (0..200)
            .find_map(|_| {
                std::thread::sleep(Duration::from_millis(10));
                let update = log.poll();
                (update.seen.is_some() || update.joined.is_some()).then_some(update)
            })
            .expect("replayed current match");
        assert_eq!(update.seen.as_deref(), Some("00000000-0000-0000-0000-00000000000a"));
        assert!(update.joined.is_none(), "late attach is history, not a new match");
        assert_eq!(update.stars, [
            ("DA_Sona19_Pentakill".to_string(), 2),
            ("DA_Viego19".to_string(), 2),
        ]);
        assert!(update.purchases.is_empty(), "old purchases are not replayed");
        drop(log);
        std::thread::sleep(Duration::from_millis(40));
        std::fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn only_a_scene_from_a_game_server_is_a_match() {
        let load = |url: &str| format!("[2026.12.26-22.56.47:623][929]LogLoad: LoadMap: {url}\n");
        let startup = load("/Mode_Bootstrap/Bootstrap?Name=Player");
        let lobby = load("/Game/Maps/Empty?GameModeName=Frontend19");
        let game = load("203.0.113.7:7777/Game/Maps/Empty?PlayerKey=x?game=/Mode_DoubleUp19/BP_Mode_DoubleUp19.BP_Mode_DoubleUp19_C");
        let closed = load("/Mode_Bootstrap/Bootstrap?closed");
        let old_join = line(3 * 3_600_000, &join(1));
        for (text, expected) in [
            (String::new(), false),
            (startup.clone(), false),
            ([&*startup, &*lobby].concat(), false),
            ([&*startup, &*lobby, &*game].concat(), true),
            // A join too old to act on must not hide the scene.
            ([&*lobby, &*game, &*old_join].concat(), true),
            ([&*lobby, &*game, &*closed].concat(), false),
            ([&*lobby, &*game, &*closed, &*lobby].concat(), false),
            ([&*lobby, &*game, &*closed, &*lobby, &*game].concat(), true),
        ] {
            assert_eq!(replay_match(text.as_bytes()).unwrap().in_match, expected, "{text}");
        }
        assert!(parse(b"[2026.12.26-22.56.47:979][929]LogLoad: Took 0.35 seconds to LoadMap(/Game/Maps/Empty)").is_none());

        crate::vault::with_test_data(|root| {
            use std::io::Write;
            let path = root.join("TFT.log");
            std::fs::write(&path, [&*startup, &*lobby].concat()).unwrap();
            let log = ClientLog::follow(path.clone()).unwrap();
            let reaches = |expected: bool| (0..200).any(|_| {
                std::thread::sleep(Duration::from_millis(10));
                log.in_match() == expected
            });
            std::thread::sleep(Duration::from_millis(100));
            assert!(!log.in_match(), "the lobby");
            for (text, expected) in [(&game, true), (&closed, false), (&lobby, false), (&game, true)] {
                OpenOptions::new().append(true).open(&path).unwrap().write_all(text.as_bytes()).unwrap();
                assert!(reaches(expected), "{text}");
            }
            // A restarted client writes a new log, back in the lobby.
            std::fs::rename(&path, root.join("TFT-backup.log")).unwrap();
            std::fs::write(&path, [&*startup, &*lobby].concat()).unwrap();
            assert!(reaches(false), "a new log");
            drop(log);
            std::thread::sleep(Duration::from_millis(40));
        });
    }

    #[test]
    fn rotation_emits_only_what_the_replay_left_out() {
        crate::vault::with_test_data(|root| {
            let path = root.join("TFT.log");
            let star = line(0, &star_up("DA_Viego19", 2));
            let after_rotation = |content: String| {
                std::fs::write(&path, "an older and much longer log file\n".repeat(50)).unwrap();
                let mut tail = Tail::default();
                tail.poll(&path, |_| (), |_, _| ()).unwrap();
                std::fs::write(&path, content).unwrap();
                let (mut events, mut replays) = (vec![], vec![]);
                tail.poll(&path, |e| events.push(e.1), |r, _| replays.push(r)).unwrap();
                (events, replays.pop().expect("replay"))
            };
            let (events, replay) = after_rotation([line(0, &join(1)), line(0, &join(2)), star.clone()].concat());
            assert!(events.is_empty(), "an older match must not come back: {events:?}");
            assert_eq!(replay.match_id.as_deref(), Some("00000000-0000-0000-0000-000000000002"));
            assert_eq!(replay.stars, [("DA_Viego19".to_string(), 2)]);

            let (events, replay) = after_rotation(star.clone());
            assert!(replay.stars.is_empty());
            assert_eq!(events, [Event::StarUp { unit: "DA_Viego19".into(), stars: 2 }], "a star-up without a join is live");
        });
    }

    #[test]
    fn rotation_replay_never_clears_undo_until_a_new_live_star_up() {
        crate::vault::with_test_data(|root| {
            let path = root.join("TFT.log");
            let backup = root.join("TFT-backup.log");
            let same = format!("{}{}", line(0, &join(11)), line(0, &star_up("DA_Viego19", 2)));
            std::fs::write(&path, &same).unwrap();
            let mut log = ClientLog::follow(path.clone()).unwrap();
            let first = (0..200)
                .find_map(|_| {
                    std::thread::sleep(Duration::from_millis(10));
                    let u = log.poll();
                    u.seen.is_some().then_some(u)
                })
                .expect("initial replay");
            assert!(first.live_stars.is_empty());

            let mut p = super::super::Panel::default();
            p.act(super::super::Action::Add("DA_Viego19".into()), Some(4), false);
            p.log_match_at(first.seen.as_deref(), first.seen_at, first.joined.as_deref(), first.joined_at, &first.stars);
            assert!(p.reached(&p.units[0]));

            // Undo the logged unit, then rotate the log with the same recent line.
            p.act(super::super::Action::ToggleDone(Some(4), 0), None, false);
            assert!(!p.reached(&p.units[0]));
            std::fs::rename(&path, &backup).unwrap();
            std::fs::write(&path, &same).unwrap();
            let rotated = (0..200)
                .find_map(|_| {
                    std::thread::sleep(Duration::from_millis(10));
                    let u = log.poll();
                    (u.joined.is_some() || !u.stars.is_empty()).then_some(u)
                })
                .expect("rotation replay");
            assert!(rotated.live_stars.is_empty(), "replayed line must not count as live");
            p.log_match_at(rotated.seen.as_deref(), rotated.seen_at, rotated.joined.as_deref(), rotated.joined_at, &rotated.stars);
            p.apply_live_stars(&rotated.live_stars);
            assert!(!p.reached(&p.units[0]), "undo must survive rotation replay");

            // A genuinely new live StarUp after rotation clears the undo.
            use std::io::Write;
            OpenOptions::new().append(true).open(&path).unwrap()
                .write_all(line(0, &star_up("DA_Viego19", 2)).as_bytes()).unwrap();
            let live = (0..200)
                .find_map(|_| {
                    std::thread::sleep(Duration::from_millis(10));
                    let u = log.poll();
                    (!u.live_stars.is_empty()).then_some(u)
                })
                .expect("new live star-up");
            let replay_end = live.stars.len().saturating_sub(live.live_stars.len());
            p.log_match_at(live.seen.as_deref(), live.seen_at, live.joined.as_deref(), live.joined_at, &live.stars[..replay_end]);
            p.apply_live_stars(&live.live_stars);
            assert!(p.reached(&p.units[0]), "new live star-up must clear undo");
            drop(log);
            std::thread::sleep(Duration::from_millis(40));
        });
    }
}
