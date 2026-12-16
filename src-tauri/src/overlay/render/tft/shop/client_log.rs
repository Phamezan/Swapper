//! Tail the TFT client's own log. Only typed fields leave this module.
use chrono::{NaiveDateTime, Utc};
use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Seek, SeekFrom},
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
pub(super) const MAX_BUY_AGE: Duration = Duration::from_millis(400);
pub(in super::super) const MAX_PIN_AGE: Duration = Duration::from_millis(150);
const MAX_PHASE_AGE: Duration = Duration::from_secs(2);
const SCOUT_LEASE: Duration = Duration::from_secs(6);

#[derive(Debug, PartialEq, Eq)]
enum Event {
    Purchase(String),
    StarUp { unit: String, stars: u8 },
    Augment(Phase),
    ShopSetup,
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

fn parse(bytes: &[u8]) -> Option<(NaiveDateTime, Event)> {
    let line = std::str::from_utf8(bytes).ok()?;
    let (stamp, rest) = line.strip_prefix('[')?.split_once(']')?;
    let (_, body) = rest.strip_prefix('[')?.split_once("]TFT:")?;
    let event = if body.contains("TFTAudioEventSubsystem:") {
        if body.contains("[Audio.Event.VO.Unit.Purchase]") && body.contains("[AC_VO_Action_Shop]") {
            Event::Purchase(unit(body)?)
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
    } else if body.contains("TFTShopPlayerSubsystem_") && body.contains("TrySetupShop") {
        Event::ShopSetup
    } else {
        return None;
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

enum Message {
    Reset,
    Event { event: Event, when: Instant },
}

fn event_time(stamp: NaiveDateTime, now: Instant) -> Option<Instant> {
    let age = Utc::now().signed_duration_since(stamp.and_utc()).num_milliseconds();
    if !(-50..=MAX_PHASE_AGE.as_millis() as i64).contains(&age) { return None; }
    now.checked_sub(Duration::from_millis(age.max(0) as u64))
}

#[derive(Default)]
struct Tail {
    id: Option<(u32, u32, u32)>,
    offset: u64,
    line: Vec<u8>,
    discard: bool,
}

impl Tail {
    fn poll(&mut self, path: &Path, mut on_line: impl FnMut(Option<(NaiveDateTime, Event)>)) -> io::Result<()> {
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
            self.offset = len;
            self.id = Some(id);
            return Ok(());
        }
        if self.id != Some(id) || len < self.offset {
            self.id = Some(id);
            self.offset = 0;
            self.line.clear();
            self.discard = false;
            on_line(None);
        }
        if len <= self.offset { return Ok(()); }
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
        Ok(())
    }
}

#[derive(Clone, Debug)]
pub(in super::super) struct Purchase {
    pub unit: String,
    pub when: Instant,
}

#[derive(Default)]
pub(in super::super) struct Update {
    pub purchases: Vec<Purchase>,
    pub scouting: bool,
    pub choosing: bool,
    pub scan_scene: bool,
    pub refresh_shop: bool,
}

#[derive(Clone, Copy, Debug, Default, serde::Serialize, serde::Deserialize)]
pub(super) struct Observation {
    pub purchases: u8,
    pub choosing: bool,
}

pub(in super::super) struct ClientLog {
    _stop: Sender<()>,
    messages: Receiver<Message>,
    scouting_since: Option<Instant>,
    choosing_since: Option<Instant>,
}

impl ClientLog {
    pub(in super::super) fn start() -> Option<Self> {
        let path = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"TFT\Saved\Logs\TFT.log");
        let (stop, closed) = mpsc::channel();
        let (tx, messages) = mpsc::sync_channel(64);
        std::thread::Builder::new().name("tft-client-log".into()).spawn(move || {
            let mut tail = Tail::default();
            loop {
                let mut disconnected = false;
                let _ = tail.poll(&path, |line| {
                    let msg = match line {
                        None => Message::Reset,
                        Some((stamp, event)) => {
                            let Some(when) = event_time(stamp, Instant::now()) else { return };
                            Message::Event { event, when }
                        }
                    };
                    disconnected |= matches!(tx.try_send(msg), Err(TrySendError::Disconnected(_)));
                });
                if disconnected || !matches!(closed.recv_timeout(TAIL_POLL), Err(mpsc::RecvTimeoutError::Timeout)) {
                    break;
                }
            }
        }).ok()?;
        Some(Self { _stop: stop, messages, scouting_since: None, choosing_since: None })
    }

    pub(in super::super) fn poll(&mut self, active: bool) -> Update {
        let mut update = Update::default();
        let now = Instant::now();
        for message in self.messages.try_iter() {
            let Message::Event { event, when } = message else {
                update = Update::default();
                self.scouting_since = None;
                self.choosing_since = None;
                continue;
            };
            let age = now.saturating_duration_since(when);
            match event {
                Event::Purchase(unit) if active && age <= MAX_BUY_AGE => {
                    update.purchases.push(Purchase { unit, when });
                    update.refresh_shop |= age <= MAX_PIN_AGE;
                }
                Event::Augment(phase) if age <= MAX_PHASE_AGE => {
                    update.scan_scene |= self.choosing_since.is_some() != phase.choosing();
                    self.choosing_since = phase.choosing().then_some(when);
                    self.scouting_since = phase.hidden.then_some(when);
                }
                Event::ShopSetup if active && age <= MAX_PIN_AGE => update.refresh_shop = true,
                _ => (),
            }
        }
        self.scouting_since = self.scouting_since.filter(|&when| now.duration_since(when) <= SCOUT_LEASE);
        self.choosing_since = self.choosing_since.filter(|&when| now.duration_since(when) <= SCOUT_LEASE);
        update.scouting = self.scouting_since.is_some();
        update.choosing = self.choosing_since.is_some();
        if update.scouting { update.purchases.clear(); }
        update
    }
}
