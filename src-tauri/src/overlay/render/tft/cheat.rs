use super::{
    tools, Bounds, Layout, Renderer, Duration, Instant,
};
use std::sync::LazyLock;
pub(super) mod banner;
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) enum Action {
    Lvl,
    Buy,
    Roll,
    Sell,
}

impl Action {
    pub(super) fn from_token(token: &str) -> Option<Self> {
        match token.trim().to_ascii_lowercase().as_str() {
            "xp" | "lvl" | "level" => Some(Self::Lvl),
            "buy" => Some(Self::Buy),
            "roll" => Some(Self::Roll),
            "sell" => Some(Self::Sell),
            _ => None,
        }
    }

    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Lvl => "Lvl",
            Self::Buy => "Buy",
            Self::Roll => "Roll",
            Self::Sell => "Sell",
        }
    }

    pub(super) fn icon(self) -> Option<&'static str> {
        match self {
            Self::Lvl => Some("cheat_xp"),
            Self::Buy => Some("cheat_buy"),
            Self::Roll => Some("cheat_roll"),
            Self::Sell => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RewardToken {
    pub icon: Option<String>,
    pub text: String,
    pub complete: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Code {
    pub steps: Vec<Action>,
    pub odds: String,
}

#[derive(Clone, Debug)]
pub(super) struct StageTable {
    pub stage: u8,
    pub label: String,
    pub codes: Vec<Code>,
    pub rewards: [Vec<RewardToken>; 3],
}

fn first_number(text: &str) -> Option<u32> {
    let digits: String = text.chars().skip_while(|c| !c.is_ascii_digit())
        .take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

fn reward_tokens(label: &str, icons: &[String]) -> Vec<RewardToken> {
    let parts: Vec<&str> = label.split(", ").map(str::trim).collect();
    icons.iter().enumerate().map(|(i, icon)| {
        let part = parts.get(i).copied().unwrap_or(label);
        let id = icon.trim();
        if id == "assistgivegold" {
            let amount = first_number(part).unwrap_or(0);
            return RewardToken {
                icon: Some(id.into()),
                text: format!("{amount} gold"),
                complete: format!("{amount}g"),
            };
        }
        if let Some(cost) = id.strip_prefix("doubleup_assistarmory_champ_").and_then(|s| s.strip_suffix('c')) {
            let amount = first_number(part).unwrap_or(1);
            return RewardToken {
                icon: Some(id.into()),
                text: if amount == 1 {
                    format!("1 random {cost}-cost champion")
                } else {
                    format!("{amount} random {cost}-cost champions")
                },
                complete: format!("×{amount}"),
            };
        }
        if id == "assistrandomcomponent" {
            return RewardToken {
                icon: Some(id.into()),
                text: "Random component".into(),
                complete: "Component".into(),
            };
        }
        let text = if part.is_empty() { id.to_string() } else { part.to_string() };
        RewardToken { icon: Some(id.into()), complete: text.clone(), text }
    }).collect()
}

fn odds_label(value: &str) -> String {
    let raw = value.trim().trim_end_matches('%');
    let Ok(v) = raw.parse::<f32>() else { return value.trim().to_string() };
    format!("{v:.0}%")
}

fn tier(value: &str) -> Option<usize> {
    match value.trim().to_ascii_lowercase().as_str() {
        "silver" => Some(0),
        "gold" | "golden" => Some(1),
        "prismatic" => Some(2),
        _ => None,
    }
}

static TABLES: LazyLock<Vec<StageTable>> = LazyLock::new(|| {
    let Some(sheet) = tools::DATA.sheets.iter().find(|s| s.id == "cheat-code") else {
        return vec![];
    };
    sheet.groups.iter().filter_map(|group| {
        let digits: String = group.title.chars().filter(|c| c.is_ascii_digit()).collect();
        let stage: u8 = digits.parse().ok()?;
        let mut codes = Vec::new();
        let mut rewards: [Vec<RewardToken>; 3] = Default::default();
        for row in &group.rows {
            if row.rewards.is_empty() {
                let steps: Vec<Action> = tools::cheat_steps(&row.label)
                    .into_iter().filter_map(Action::from_token).collect();
                if !steps.is_empty() {
                    codes.push(Code { steps, odds: odds_label(&row.value) });
                }
            } else if let Some(i) = tier(&row.value) {
                rewards[i] = reward_tokens(&row.label, &row.icons);
            }
        }
        Some(StageTable { stage, label: group.title.clone(), codes, rewards })
    }).collect()
});

#[cfg(test)]
pub(super) fn tables() -> &'static [StageTable] {
    &TABLES
}

pub(super) fn table_for_stage(stage: u8) -> Option<&'static StageTable> {
    let key = stage.min(6);
    TABLES.iter().find(|t| t.stage == key && !t.codes.is_empty())
}

pub(super) fn tier_label(tier: u8) -> &'static str {
    match tier {
        0 => "Silver",
        1 => "Gold",
        _ => "Prismatic",
    }
}

pub(super) fn augment_name(tier: u8) -> &'static str {
    match tier {
        0 => "Cheat Code",
        1 => "Cheat Code II",
        _ => "Cheat Code III",
    }
}

pub(super) fn augment_icon(tier: u8) -> &'static str {
    match tier {
        0 => "DA_CheatCode",
        1 => "DA_CheatCodeGold",
        _ => "DA_CheatCodePrismatic",
    }
}

pub(super) const COMPLETE_MS: u128 = 2000;
const ABSENT_HOLD: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Slot {
    pub occupied: bool,
    pub signature: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct ShopState {
    pub level: usize,
    pub xp: usize,
    pub goal: usize,
    pub gold: usize,
    pub slots: [Slot; 5],
    pub bench: u64,
}

impl ShopState {
    pub(super) fn total_xp(&self) -> usize {
        let base = tools::DATA.xp.iter().find(|r| r[0] == self.level)
            .map_or(0, |r| r[2]);
        base + self.xp
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Infer {
    Quiet,
    Actions(Vec<Action>),
    Uncertain,
}

/// A new shop with gold and XP untouched, like the free reroll from Calculated Loss.
/// `infer` calls this quiet, so Cheat Code steps never count it; only the recap does.
pub(super) fn is_free_roll(previous: &ShopState, next: &ShopState) -> bool {
    let pairs = || previous.slots.iter().zip(next.slots).filter(|(_, new)| new.occupied);
    let replaced = pairs().filter(|(old, new)| old.occupied && old.signature != new.signature).count();
    let filled = pairs().filter(|(old, _)| !old.occupied).count();
    // Slots that only fill up were covered for a moment, so some shown card must be replaced.
    next.gold == previous.gold && next.total_xp() == previous.total_xp()
        && replaced >= 2 && replaced + filled >= 4
}

pub(super) fn infer(previous: &ShopState, next: &ShopState, grace: bool, purchases: u8) -> Infer {
    let mut emptied = 0usize;
    let mut filled = 0usize;
    let mut different = 0usize;
    for (old, new) in previous.slots.iter().zip(next.slots) {
        match (old.occupied, new.occupied) {
            (true, false) => emptied += 1,
            (false, true) => filled += 1,
            (true, true) if old.signature != new.signature => different += 1,
            _ => (),
        }
    }
    let new_cards = filled + different;
    let changed = new_cards + emptied;
    let dgold = next.gold as i64 - previous.gold as i64;
    let dxp = next.total_xp() as i64 - previous.total_xp() as i64;
    // A cover can hide more cards than were bought. Require log evidence
    // when three or more cards disappear on a gold spend.
    if dxp == 0 && new_cards == 0 && emptied >= 3 && dgold < 0 {
        return if purchases == 0 { Infer::Uncertain }
            else { Infer::Actions(vec![Action::Buy; usize::from(purchases)]) };
    }
    // A disappearing card costs between one and five gold.
    if dxp == 0 && new_cards == 0 && emptied > 0
        && (emptied as i64..=5 * emptied as i64).contains(&-dgold)
    {
        return Infer::Actions(vec![Action::Buy; emptied.max(usize::from(purchases))]);
    }
    if purchases > 0 {
        let buys = |n: usize| std::iter::repeat_n(Action::Buy, n);
        let all = usize::from(purchases);
        if new_cards == 0 && (grace || (dgold <= 0 && dxp == 0)) {
            return Infer::Actions(buys(all).collect());
        }
        // The buy already showed: slots that only went empty or full carry no
        // information without a different card.
        if dgold == 0 && dxp == 0 && different == 0 {
            return Infer::Actions(buys(all).collect());
        }
        // Shop untouched: the buy already showed in the previous state.
        if changed == 0 {
            return match infer(previous, next, grace, 0) {
                Infer::Quiet => Infer::Actions(buys(all).collect()),
                Infer::Actions(more) => Infer::Actions(buys(all).chain(more).collect()),
                Infer::Uncertain => Infer::Uncertain,
            };
        }
        // Buy and roll inside one capture gap. An empty slot in the new shop
        // was bought after the roll.
        if new_cards >= 2 && dxp == 0 && (2 + all as i64..=2 + 5 * all as i64).contains(&-dgold) {
            let after = next.slots.iter().filter(|slot| !slot.occupied).count().min(all);
            return Infer::Actions(buys(all - after).chain([Action::Roll]).chain(buys(after)).collect());
        }
        // Any other mix has an unknown order.
        return Infer::Uncertain;
    }
    if dgold == 0 && dxp == 0 {
        return Infer::Quiet;
    }
    // Round income pays 5 gold and passive XP gives 2: no purchase is needed.
    if dgold >= 0 && dxp == 2 {
        return Infer::Quiet;
    }
    if grace && dgold >= 0 && dxp >= 0 {
        return Infer::Quiet;
    }
    // The bench can move before the gold read changes, and its animation
    // also changes the hash without a sale. Round income is filtered above.
    if dxp == 0 && dgold > 0 && different == 0 {
        return Infer::Actions(vec![Action::Sell]);
    }
    if new_cards >= 2 && dxp == 0 && (2..=40).contains(&-dgold) && dgold % 2 == 0 {
        return Infer::Actions(vec![Action::Roll; (-dgold / 2) as usize]);
    }
    if different >= 4 && emptied == 0 && filled == 0 && dxp == 0 && dgold >= 0 {
        return Infer::Quiet;
    }
    if changed == 0 && dxp > 0 && dxp % 4 == 0 && dgold < 0
        && dgold == -dxp && dxp <= 80
    {
        return Infer::Actions(vec![Action::Lvl; (dxp / 4) as usize]);
    }
    Infer::Uncertain
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) enum Presence {
    Unknown,
    Absent,
    Present(u8),
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) struct Signal {
    pub stage: Option<u8>,
    pub presence: Presence,
    pub actions: Vec<Action>,
    pub level: Option<usize>,
    pub uncertain: bool,
    #[serde(default)]
    pub code: Option<Vec<Action>>,
}

impl Default for Signal {
    fn default() -> Self {
        Self {
            stage: None,
            presence: Presence::Unknown,
            actions: vec![],
            level: None,
            uncertain: false,
            code: None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Candidate {
    pub code: usize,
    pub pos: usize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Reset {
    pub expected: Option<Action>,
    pub actual: Action,
    pub start: Action,
    pub missed: Option<usize>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Mode {
    Candidates { candidates: Vec<Candidate>, possible: usize },
    Progress { code: usize, pos: usize },
    Complete { code: usize },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct View {
    pub stage: u8,
    pub tier: u8,
    pub mode: Mode,
    pub reset: Option<Reset>,
    pub lost: bool,
    pub complete_at: Option<Instant>,
    pub reward: Vec<RewardToken>,
}

fn skip_xp(code: &Code, mut pos: usize, level: Option<usize>) -> usize {
    if level.is_some_and(|l| l >= 10) {
        while code.steps.get(pos) == Some(&Action::Lvl) {
            pos += 1;
        }
    }
    pos
}

fn unique_next(table: &StageTable, candidates: &[Candidate], level: Option<usize>) -> Option<Action> {
    let mut expected = None;
    for c in candidates {
        let code = &table.codes[c.code];
        let pos = skip_xp(code, c.pos, level);
        let action = *code.steps.get(pos)?;
        match expected {
            None => expected = Some(action),
            Some(prev) if prev == action => (),
            Some(_) => return None,
        }
    }
    expected
}

fn reset_match(
    table: &StageTable,
    allowed: &[Candidate],
    actions: &[Action],
    level: Option<usize>,
) -> (Vec<Action>, Vec<Candidate>, Option<usize>) {
    let max_len = allowed.iter().map(|c| table.codes[c.code].steps.len()).max().unwrap_or(0);
    let max_suffix = actions.len().min(max_len);
    for k in (0..=max_suffix).rev() {
        let suffix = &actions[actions.len() - k..];
        let mut out = Vec::new();
        let mut completed = None;
        let mut seen = [false; 8];
        for source in allowed {
            if seen.get(source.code).copied().unwrap_or(true) { continue; }
            seen[source.code] = true;
            let code = &table.codes[source.code];
            let mut pos = skip_xp(code, 0, level);
            if pos >= code.steps.len() { continue; }
            let mut ok = true;
            for action in suffix {
                pos = skip_xp(code, pos, level);
                if pos >= code.steps.len() || code.steps[pos] != *action {
                    ok = false;
                    break;
                }
                pos = skip_xp(code, pos + 1, level);
            }
            if !ok { continue; }
            if pos >= code.steps.len() {
                if completed.is_none() { completed = Some(source.code); }
            } else {
                out.push(Candidate { code: source.code, pos });
            }
        }
        if completed.is_some() || !out.is_empty() {
            return (suffix.to_vec(), out, completed);
        }
    }
    let out = allowed.iter().copied().map(|c| {
        let code = &table.codes[c.code];
        Candidate { code: c.code, pos: skip_xp(code, 0, level) }
    }).filter(|c| c.pos < table.codes[c.code].steps.len()).collect();
    (Vec::new(), out, None)
}

#[derive(Default)]
pub(super) struct Tracker {
    has: bool,
    tier: u8,
    stage: Option<u8>,
    cands: Vec<Candidate>,
    recent: Vec<Action>,
    reset: Option<Reset>,
    complete_at: Option<Instant>,
    complete_code: Option<usize>,
    round_done: bool,
    manual_code: bool,
    lost: bool,
    absent_since: Option<Instant>,
    level: Option<usize>,
    /// Test pick from the app: deal one code per stage like the game does.
    sim: bool,
}

/// Weighted pick by the sheet odds ("33%", "50%"). shortcut: clock-seeded, fine for a test button.
fn roll_code(table: &StageTable, cands: &[Candidate]) -> Option<usize> {
    let weight = |c: &Candidate| table.codes[c.code].odds.trim_end_matches('%').parse::<f32>().unwrap_or(1.).max(0.);
    let total: f32 = cands.iter().map(weight).sum();
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
    let mut left = (nanos % 1_000_000) as f32 / 1_000_000. * total;
    for c in cands {
        left -= weight(c);
        if left < 0. { return Some(c.code); }
    }
    cands.last().map(|c| c.code)
}

impl Tracker {
    fn table(&self) -> Option<&'static StageTable> {
        self.stage.and_then(table_for_stage)
    }

    fn start_stage(&mut self) {
        self.manual_code = false;
        self.cands.clear();
        self.recent.clear();
        self.reset = None;
        self.complete_at = None;
        self.complete_code = None;
        self.round_done = false;
        self.lost = false;
        if !self.has { return; }
        let Some(stage) = self.stage else { return };
        let Some(table) = table_for_stage(stage) else { return };
        self.cands = table.codes.iter().enumerate().filter_map(|(code, c)| {
            let pos = skip_xp(c, 0, self.level);
            (pos < c.steps.len()).then_some(Candidate { code, pos })
        }).collect();
        if self.sim {
            if let Some(code) = roll_code(table, &self.cands) {
                self.cands.retain(|c| c.code == code);
            }
        }
        if let Some(code) = self.auto_complete_code() {
            self.complete_code = Some(code);
            self.complete_at = Some(Instant::now());
        }
    }

    fn auto_complete_code(&mut self) -> Option<usize> {
        let table = self.table()?;
        let level = self.level;
        let mut done = None;
        for c in &mut self.cands {
            let code = &table.codes[c.code];
            let pos = skip_xp(code, c.pos, level);
            c.pos = pos;
            if pos >= code.steps.len() && done.is_none() {
                done = Some(c.code);
            }
        }
        if done.is_some() { self.cands.clear(); }
        done
    }

    fn finish(&mut self, code: usize, now: Instant) {
        self.cands.clear();
        self.recent.clear();
        self.reset = None;
        self.lost = false;
        self.complete_code = Some(code);
        self.complete_at = Some(now);
    }

    fn start_code(&mut self, code: usize, now: Instant) {
        let Some(table) = self.table() else { return };
        let steps = &table.codes[code].steps;
        let pos = skip_xp(&table.codes[code], 0, self.level);
        if pos >= steps.len() {
            self.finish(code, now);
        } else {
            self.cands = vec![Candidate { code, pos }];
        }
    }

    fn keep_fitting_reset(&mut self) {
        let Some(reset) = self.reset.clone() else { return };
        let fits = (|| -> Option<bool> {
            let table = self.table()?;
            let first = self.cands.first()?;
            let code = table.codes.get(first.code)?;
            let start = code.steps.first().copied()?;
            let expected = unique_next(table, &self.cands, self.level);
            Some(reset.start == start && reset.expected == expected
                && reset.missed.is_none_or(|missed| missed < code.steps.len()))
        })().unwrap_or(false);
        if !fits { self.reset = None; }
    }

    fn apply_code(&mut self, code: &[Action], now: Instant) {
        if self.sim || self.manual_code || !self.has { return; }
        let Some(table) = self.table() else { return };
        let Some(index) = table.codes.iter().position(|c| c.steps.as_slice() == code) else { return };
        if self.complete_at.is_some() {
            if self.complete_code == Some(index) { return; }
            self.complete_at = None;
            self.complete_code = None;
            self.round_done = false;
            self.lost = false;
            self.reset = None;
            self.recent.clear();
            self.start_code(index, now);
            return;
        }
        if self.round_done {
            if self.complete_code == Some(index) { return; }
            self.round_done = false;
            self.complete_code = None;
            self.lost = false;
            self.reset = None;
            self.recent.clear();
            self.start_code(index, now);
            return;
        }
        if self.cands.len() == 1 && self.cands[0].code == index {
            self.keep_fitting_reset();
            return;
        }
        if let Some(pos) = self.cands.iter().find(|c| c.code == index).map(|c| c.pos) {
            self.cands = vec![Candidate { code: index, pos }];
            self.keep_fitting_reset();
            return;
        }
        let allowed = [Candidate { code: index, pos: 0 }];
        let (suffix, cands, completed) = reset_match(table, &allowed, &self.recent, self.level);
        self.recent = suffix;
        if let Some(done) = completed {
            self.finish(done, now);
            return;
        }
        self.cands = cands;
        if self.cands.is_empty() {
            self.start_code(index, now);
            return;
        }
        self.keep_fitting_reset();
    }

    fn resume(&mut self, action: Action) -> bool {
        let Some(table) = self.table() else { return false };
        if action == Action::Lvl && self.level.is_some_and(|level| level >= 10) { return false; }
        let resumed: Vec<_> = self.cands.iter().filter_map(|c| {
            let code = &table.codes[c.code];
            let current = skip_xp(code, c.pos, self.level);
            let start = skip_xp(code, 0, self.level);
            let pos = (current..code.steps.len()).take(3).chain([start])
                .find(|&pos| code.steps.get(pos) == Some(&action))?;
            Some(Candidate { code: c.code, pos })
        }).collect();
        if resumed.is_empty() { return false; }
        self.cands = resumed;
        // The actions before the missed read are no longer a contiguous suffix.
        self.recent.clear();
        self.lost = false;
        true
    }

    fn drop_presence(&mut self) {
        self.has = false;
        self.cands.clear();
        self.recent.clear();
        self.reset = None;
        self.complete_at = None;
        self.complete_code = None;
        self.round_done = false;
        self.lost = false;
        self.absent_since = None;
    }

    pub(super) fn pause(&mut self) {
        self.absent_since = None;
    }

    fn apply(&mut self, action: Action, now: Instant) {
        let Some(table) = self.table() else { return };
        if self.cands.is_empty() { return; }
        let expected = unique_next(table, &self.cands, self.level);
        let missed = self.cands.iter().all(|c| c.pos == self.cands[0].pos)
            .then_some(self.cands[0].pos);
        let mut alive = Vec::new();
        let mut completed = None;
        let mut seen = [false; 8];
        for c in &self.cands {
            if seen[c.code] { continue; }
            seen[c.code] = true;
            let code = &table.codes[c.code];
            let mut pos = skip_xp(code, c.pos, self.level);
            if pos < code.steps.len() && code.steps[pos] == action {
                pos = skip_xp(code, pos + 1, self.level);
                if pos >= code.steps.len() {
                    if completed.is_none() { completed = Some(c.code); }
                } else {
                    alive.push(Candidate { code: c.code, pos });
                }
            }
        }
        if completed.is_some() || !alive.is_empty() {
            self.recent.push(action);
            if self.recent.len() > 16 { self.recent.remove(0); }
            self.reset = None;
            if let Some(code) = completed {
                self.finish(code, now);
            } else {
                self.cands = alive;
            }
            return;
        }
        let mut full = self.recent.clone();
        full.push(action);
        if full.len() > 16 { full.remove(0); }
        let (suffix, cands, completed) = reset_match(table, &self.cands, &full, self.level);
        self.recent = suffix;
        self.cands = cands;
        if let Some(code) = completed {
            self.finish(code, now);
            return;
        }
        if self.cands.is_empty() { return; }
        let start = table.codes[self.cands[0].code].steps[0];
        self.reset = Some(Reset { expected, actual: action, start, missed });
    }

    fn correct_step(&mut self, step: Candidate) -> bool {
        let Some(code) = self.table().and_then(|table| table.codes.get(step.code)) else { return false };
        if !self.cands.iter().any(|candidate| candidate.code == step.code) || step.pos >= code.steps.len() {
            return false;
        }
        self.cands = vec![step];
        self.manual_code = true;
        // Keep the accepted prefix so the next observed action uses the same reset rules.
        self.recent = code.steps[..step.pos].iter().copied()
            .filter(|&action| action != Action::Lvl || self.level.is_none_or(|level| level < 10))
            .collect();
        self.reset = None;
        self.lost = false;
        true
    }

    pub(super) fn observe(&mut self, signal: Signal, now: Instant) {
        if let Some(stage) = signal.stage {
            if self.stage != Some(stage) {
                // Stages only go back in a new match: its augments are unknown.
                if self.stage.is_some_and(|old| stage < old) { self.drop_presence(); }
                self.stage = Some(stage);
                self.start_stage();
            }
        }
        match signal.presence {
            Presence::Absent => {
                if !self.has {
                    self.drop_presence();
                } else if self.absent_since.is_none() {
                    self.absent_since = Some(now);
                } else if self.absent_since.is_some_and(|since| {
                    now.saturating_duration_since(since) >= ABSENT_HOLD
                }) {
                    self.drop_presence();
                }
            }
            Presence::Present(tier) => {
                self.absent_since = None;
                if !self.has || self.tier != tier {
                    self.has = true;
                    self.tier = tier;
                    self.start_stage();
                }
            }
            Presence::Unknown => (),
        }
        if let Some(level) = signal.level {
            self.level = Some(level);
        }
        // Before a level 10 skip can complete a code that was never dealt.
        if let Some(code) = &signal.code { self.apply_code(code, now); }
        if signal.level.is_some() {
            if self.has && !self.round_done && self.complete_at.is_none() {
                if let Some(code) = self.auto_complete_code() {
                    self.finish(code, now);
                }
            }
        }
        if signal.uncertain && self.has && self.complete_at.is_none() && !self.round_done {
            self.lost = true;
            self.reset = None;
            return;
        }
        if !self.has || self.round_done || self.complete_at.is_some() { return; }
        if signal.stage.is_none() && self.stage.is_none() { return; }
        for action in signal.actions {
            if self.lost {
                if !self.resume(action) { continue; }
            } else if action == Action::Sell && !self.table().is_some_and(|table| {
                self.cands.iter().any(|c| {
                    let code = &table.codes[c.code];
                    code.steps.get(skip_xp(code, c.pos, self.level)) == Some(&action)
                })
            }) {
                // Gold from an orb can look like a sale. Only use a sale that fits a code.
                continue;
            }
            self.apply(action, now);
            if self.complete_at.is_some() { break; }
        }
    }

    pub(super) fn expire(&mut self, now: Instant) {
        if self.complete_at.is_some_and(|t| now.duration_since(t) >= Duration::from_millis(COMPLETE_MS as u64)) {
            self.complete_at = None;
            self.round_done = true;
        }
    }

    pub(super) fn view(&self, _now: Instant) -> Option<View> {
        if !self.has || self.round_done { return None; }
        let stage = self.stage?;
        let table = table_for_stage(stage)?;
        let reward = table.rewards[self.tier.min(2) as usize].clone();
        if let Some(at) = self.complete_at {
            return Some(View {
                stage,
                tier: self.tier,
                mode: Mode::Complete { code: self.complete_code.unwrap_or(0) },
                reset: None,
                lost: false,
                complete_at: Some(at),
                reward,
            });
        }
        if self.cands.is_empty() { return None; }
        let mode = if self.cands.len() == 1 {
            Mode::Progress { code: self.cands[0].code, pos: self.cands[0].pos }
        } else {
            Mode::Candidates {
                candidates: self.cands.clone(),
                possible: self.cands.len(),
            }
        };
        Some(View {
            stage,
            tier: self.tier,
            mode,
            reset: self.reset.clone(),
            lost: self.lost,
            complete_at: None,
            reward,
        })
    }

    #[cfg(test)]
    pub(super) fn complete_progress(&self, now: Instant) -> Option<f32> {
        let at = self.complete_at?;
        let elapsed = now.duration_since(at).as_secs_f32() * 1000.;
        Some((elapsed / COMPLETE_MS as f32).clamp(0., 1.))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn signal(stage: u8, tier: u8) -> Signal {
        Signal {
            stage: Some(stage),
            presence: Presence::Present(tier),
            ..Default::default()
        }
    }

    #[test]
    fn correcting_a_step_selects_the_code_and_clears_lost_and_reset() {
        let now = Instant::now();
        let mut tracker = Tracker::default();
        tracker.observe(Signal { stage: Some(4), presence: Presence::Present(0), ..Signal::default() }, now);
        assert!(tracker.cands.len() > 1);
        tracker.lost = true;
        tracker.reset = Some(Reset { expected: Some(Action::Buy), actual: Action::Roll, start: Action::Lvl, missed: Some(0) });

        assert!(!tracker.correct_step(Candidate { code: 1, pos: usize::MAX }));
        let step = Candidate { code: 1, pos: 2 };
        assert!(tracker.correct_step(step));
        let view = tracker.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 1, pos: 2 });
        assert!(!view.lost);
        assert!(view.reset.is_none());
        let code = &table_for_stage(4).unwrap().codes[step.code];
        assert_eq!(tracker.recent, code.steps[..step.pos]);
        tracker.observe(Signal {
            code: Some(table_for_stage(4).unwrap().codes[0].steps.clone()),
            actions: vec![code.steps[step.pos]],
            ..Signal::default()
        }, now);
        assert_eq!(tracker.view(now).unwrap().mode, Mode::Progress { code: 1, pos: 3 });
    }

    #[test]
    fn test_pick_deals_one_code_from_the_stage() {
        let table = table_for_stage(3).unwrap();
        assert!(table.codes.len() > 1);
        for _ in 0..20 {
            let mut t = Tracker { sim: true, ..Tracker::default() };
            t.observe(signal(3, 1), Instant::now());
            let Mode::Progress { code, pos: 0 } = t.view(Instant::now()).unwrap().mode else { panic!("expected one dealt code") };
            assert!(code < table.codes.len());
        }
    }

    #[test]
    fn queued_test_pick_and_actions_ignore_live_game_signals() {
        let now = Instant::now();
        let mut live = Live::default();
        super::super::simulate_cheat_code(Some(2), Some(2), None).unwrap();
        live.drain_sim(now);
        assert!(matches!(live.tracker.view(now).unwrap().mode, Mode::Progress { pos: 0, .. }));
        live.observe(Signal { stage: Some(5), uncertain: true, ..Signal::default() }, now);
        assert_eq!(live.tracker.stage, Some(2));
        assert!(!live.tracker.lost);
        let first = table_for_stage(2).unwrap().codes[0].steps[0];
        queue_sim(Sim::Act(first));
        live.drain_sim(now);
        assert!(matches!(live.tracker.view(now).unwrap().mode, Mode::Progress { pos: 1, .. }));
        super::super::simulate_cheat_code(None, None, None).unwrap();
        live.drain_sim(now);
        assert!(live.tracker.view(now).is_none());
    }

    fn act(mut s: Signal, actions: &[Action]) -> Signal {
        s.actions = actions.to_vec();
        s
    }

    fn coded(mut s: Signal, code: &[Action]) -> Signal {
        s.code = Some(code.to_vec());
        s
    }

    #[test]
    fn tables_match_cheat_code_stages_and_rewards() {
        let all = tables();
        assert_eq!(all.iter().map(|t| t.stage).collect::<Vec<_>>(), [2, 3, 4, 5, 6]);
        assert_eq!(all[0].codes.len(), 1);
        assert_eq!(all[1].codes.len(), 3);
        assert_eq!(all[2].codes.len(), 2);
        assert_eq!(all[3].codes.len(), 2);
        assert_eq!(all[4].codes.len(), 2);
        assert_eq!(all[3].codes[0].steps, [Action::Lvl, Action::Lvl, Action::Roll, Action::Roll, Action::Buy, Action::Sell, Action::Buy, Action::Sell]);
        let gold = &all[3].rewards[1];
        assert_eq!(gold[0].icon.as_deref(), Some("assistgivegold"));
        assert_eq!(gold[0].text, "10 gold");
        assert_eq!(gold[0].complete, "10g");
        assert_eq!(gold[1].text, "3 random 5-cost champions");
        assert_eq!(all[2].rewards[0][0].text, "5 gold");
        assert_eq!(stage_table_label(6), "Stage 6+");
        assert_eq!(stage_table_label(9), "Stage 6+");
        assert_eq!(stage_table_label(2), "Stage 2");
    }

    #[test]
    fn candidates_narrow_to_one_code_then_complete_and_unmount_until_next_stage() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.stage, 3);
        assert!(matches!(&view.mode, Mode::Candidates { possible: 3, .. }));
        t.observe(act(signal(3, 1), &[Action::Roll]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 0, pos: 1 });
        t.observe(act(signal(3, 1), &[Action::Buy, Action::Roll, Action::Buy, Action::Roll, Action::Roll, Action::Sell]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Complete { code: 0 }));
        assert!(t.complete_progress(now).is_some());
        t.expire(now + Duration::from_millis(COMPLETE_MS as u64 - 1));
        assert!(t.view(now + Duration::from_millis(COMPLETE_MS as u64 - 1)).is_some());
        t.expire(now + Duration::from_millis(COMPLETE_MS as u64));
        assert!(t.view(now + Duration::from_millis(COMPLETE_MS as u64)).is_none());
        t.observe(Signal { stage: Some(4), ..Default::default() }, now);
        let view = t.view(now).unwrap();
        assert_eq!(view.stage, 4);
        assert!(matches!(&view.mode, Mode::Candidates { possible: 2, .. }));
    }

    #[test]
    fn wrong_step_resets_known_code_to_step_one_and_reports_the_missed_action() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(5, 1), now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Candidates { possible: 2, .. }));
        t.observe(act(signal(5, 1), &[Action::Lvl, Action::Lvl, Action::Roll, Action::Roll]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 0, pos: 4 });
        t.observe(act(signal(5, 1), &[Action::Roll]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 0, pos: 0 });
        let reset = view.reset.unwrap();
        assert_eq!(reset.expected, Some(Action::Buy));
        assert_eq!(reset.actual, Action::Roll);
        assert_eq!(reset.start, Action::Lvl);
        assert_eq!(reset.missed, Some(4));
    }

    #[test]
    fn reset_keeps_recent_actions_that_match_step_one() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(act(signal(3, 1), &[Action::Lvl]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(&view.mode, Mode::Candidates { possible: 2, .. }));
        t.observe(act(signal(3, 1), &[Action::Lvl]), now);
        let view = t.view(now).unwrap();
        let Mode::Candidates { candidates, possible } = view.mode else { panic!("expected candidates") };
        assert_eq!(possible, 2);
        assert!(candidates.iter().all(|c| c.pos == 1));
        let reset = view.reset.unwrap();
        assert_eq!(reset.expected, None);
        assert_eq!(reset.actual, Action::Lvl);
        assert_eq!(reset.start, Action::Lvl);
    }

    #[test]
    fn reset_before_code_is_known_keeps_only_remaining_candidates() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(4, 0), now);
        t.observe(act(signal(4, 0), &[Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(&view.mode, Mode::Candidates { possible: 2, .. }));
        t.observe(act(signal(4, 0), &[Action::Lvl]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.reset.unwrap().actual, Action::Lvl);
        if let Mode::Candidates { possible, .. } = view.mode {
            assert!(possible <= 2);
        } else {
            panic!("expected narrowed candidates after restart");
        }
    }

    #[test]
    fn known_code_keeps_its_candidate_position_and_is_idempotent() {
        let now = Instant::now();
        let table = table_for_stage(3).unwrap();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        let first = table.codes[1].steps[0];
        t.observe(act(signal(3, 1), &[first]), now);
        assert!(matches!(&t.view(now).unwrap().mode, Mode::Candidates { possible: 2, .. }));
        t.observe(coded(signal(3, 1), &table.codes[1].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: 1, pos: 1 });
        t.observe(coded(signal(3, 1), &table.codes[1].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: 1, pos: 1 });
    }

    #[test]
    fn known_code_ruled_out_returns_with_recent_progress_or_step_one() {
        let now = Instant::now();
        let table = table_for_stage(3).unwrap();
        let right = 2;
        let first = table.codes[right].steps[0];
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.cands = vec![Candidate { code: 1, pos: 2 }];
        t.recent = vec![first];
        t.observe(coded(signal(3, 1), &table.codes[right].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: right, pos: 1 });

        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.cands = vec![Candidate { code: 1, pos: 2 }];
        t.recent = vec![Action::Sell];
        t.observe(coded(signal(3, 1), &table.codes[right].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: right, pos: 0 });
    }

    #[test]
    fn known_code_undoes_a_wrong_complete_or_finished_code() {
        let now = Instant::now();
        let table = table_for_stage(3).unwrap();
        let later = now + Duration::from_millis(COMPLETE_MS as u64);

        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.finish(0, now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Complete { code: 0 }));
        t.observe(coded(signal(3, 1), &table.codes[1].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: 1, pos: 0 });

        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.finish(0, now);
        t.expire(later);
        assert!(t.view(later).is_none());
        t.observe(coded(signal(3, 1), &table.codes[1].steps), later);
        assert_eq!(t.view(later).unwrap().mode, Mode::Progress { code: 1, pos: 0 });

        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.finish(1, now);
        t.observe(coded(signal(3, 1), &table.codes[1].steps), now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Complete { code: 1 }));
        let later = now + Duration::from_millis(COMPLETE_MS as u64);
        t.expire(later);
        t.observe(coded(signal(3, 1), &table.codes[1].steps), later);
        assert!(t.view(later).is_none());
    }

    #[test]
    fn known_code_clears_a_reset_note_only_when_it_no_longer_fits() {
        let now = Instant::now();
        let table4 = table_for_stage(4).unwrap();
        let mut t = Tracker::default();
        t.observe(signal(4, 0), now);
        t.observe(act(signal(4, 0), &[Action::Lvl]), now);
        assert!(t.view(now).unwrap().reset.is_some());
        t.observe(coded(signal(4, 0), &table4.codes[1].steps), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 1, pos: 0 });
        assert!(view.reset.is_some());

        let table3 = table_for_stage(3).unwrap();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(act(signal(3, 1), &[Action::Buy]), now);
        assert!(t.view(now).unwrap().reset.is_some());
        t.observe(coded(signal(3, 1), &table3.codes[2].steps), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 2, pos: 0 });
        assert!(view.reset.is_none());
    }

    #[test]
    fn wrong_actions_after_code_known_never_bring_other_codes_back() {
        let now = Instant::now();
        let table = table_for_stage(3).unwrap();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(coded(signal(3, 1), &table.codes[2].steps), now);
        t.observe(act(signal(3, 1), &[Action::Sell, Action::Sell, Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Progress { code: 2, .. }));
        t.observe(act(signal(3, 1), &[Action::Lvl, Action::Roll, Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Progress { code: 2, .. }));
    }

    #[test]
    fn stage_change_drops_known_code_progress() {
        let now = Instant::now();
        let table = table_for_stage(3).unwrap();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(coded(signal(3, 1), &table.codes[2].steps), now);
        assert_eq!(t.view(now).unwrap().mode, Mode::Progress { code: 2, pos: 0 });
        t.observe(signal(4, 1), now);
        assert!(matches!(&t.view(now).unwrap().mode, Mode::Candidates { possible: 2, .. }));
    }

    #[test]
    fn level_ten_skips_buy_xp_steps_automatically() {
        let now = Instant::now();
        let mut t = Tracker::default();
        let mut s = signal(6, 2);
        s.level = Some(10);
        t.observe(s, now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Candidates { possible: 2, .. }));
        t.observe(act(signal(6, 2), &[Action::Roll, Action::Sell, Action::Sell, Action::Sell, Action::Buy, Action::Buy, Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Complete { code: 0 }));
    }

    #[test]
    fn uncertain_keeps_position_and_the_next_step_continues() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(2, 1), now);
        t.observe(act(signal(2, 1), &[Action::Buy]), now);
        assert!(t.view(now).is_some());
        let first = table_for_stage(2).unwrap().codes[0].steps[0];
        let mut s = signal(2, 1);
        s.uncertain = true;
        s.actions = vec![first];
        t.observe(s, now);
        let view = t.view(now).expect("uncertain keeps the banner");
        assert!(view.lost);
        assert!(matches!(view.mode, Mode::Progress { code: 0, pos: 1 }));
        assert!(view.reset.is_none());
        t.observe(act(signal(2, 1), &[Action::Lvl]), now);
        let view = t.view(now).unwrap();
        assert!(!view.lost);
        assert!(matches!(view.mode, Mode::Progress { pos: 2, .. }));
        let absent = Signal { stage: Some(2), presence: Presence::Absent, ..Default::default() };
        t.observe(absent.clone(), now);
        assert!(t.view(now).is_some());
        t.observe(absent, now + Duration::from_secs(10));
        assert!(t.view(now + Duration::from_secs(10)).is_none());
    }

    #[test]
    fn unexpected_sell_leaves_progress_unchanged() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(act(signal(2, 1), &[Action::Buy]), now);
        let before = t.view(now).unwrap();
        t.observe(act(signal(2, 1), &[Action::Sell]), now);
        assert_eq!(t.view(now).unwrap(), before);
        t.observe(act(signal(2, 1), &[Action::Lvl, Action::Roll, Action::Sell]), now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Complete { code: 0 }));
    }

    #[test]
    fn lost_tracking_can_skip_a_step_or_wrap_to_the_start() {
        let now = Instant::now();
        for (next, pos) in [(Action::Roll, 3), (Action::Buy, 1)] {
            let mut t = Tracker::default();
            t.observe(act(signal(2, 1), &[Action::Buy]), now);
            t.observe(Signal { uncertain: true, ..signal(2, 1) }, now);
            t.observe(act(signal(2, 1), &[next]), now);
            let view = t.view(now).unwrap();
            assert!(!view.lost);
            assert!(matches!(view.mode, Mode::Progress { code: 0, pos: p } if p == pos));
        }

        let mut t = Tracker::default();
        t.observe(act(signal(2, 1), &[Action::Buy]), now);
        t.observe(Signal { uncertain: true, ..signal(2, 1) }, now);
        t.observe(act(signal(2, 1), &[Action::Sell]), now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Complete { code: 0 }));
    }

    #[test]
    fn lost_tracking_does_not_skip_more_than_two_steps() {
        let now = Instant::now();
        let mut t = Tracker::default();
        let dealt = table_for_stage(3).unwrap().codes[0].steps.clone();
        t.observe(coded(signal(3, 1), &dealt), now);
        t.observe(act(signal(3, 1), &[Action::Roll]), now);
        t.observe(Signal { uncertain: true, ..signal(3, 1) }, now);
        t.observe(act(signal(3, 1), &[Action::Sell]), now);
        let view = t.view(now).unwrap();
        assert!(view.lost);
        assert!(matches!(view.mode, Mode::Progress { code: 0, pos: 1 }));
        t.observe(act(signal(3, 1), &[Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(!view.lost);
        assert!(matches!(view.mode, Mode::Progress { code: 0, pos: 2 }));
    }

    #[test]
    fn lost_tracking_keeps_matching_candidates_and_ignores_absent_steps() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(Signal { uncertain: true, ..signal(3, 1) }, now);
        t.observe(act(signal(3, 1), &[Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(!view.lost);
        let Mode::Candidates { candidates, .. } = view.mode else { panic!("expected multiple codes") };
        assert_eq!(candidates, [
            Candidate { code: 0, pos: 2 },
            Candidate { code: 1, pos: 2 },
            Candidate { code: 2, pos: 3 },
        ]);

        let dealt = table_for_stage(3).unwrap().codes[2].steps.clone();
        t.observe(Signal { code: Some(dealt), uncertain: true, ..signal(3, 1) }, now);
        t.observe(act(signal(3, 1), &[Action::Sell]), now);
        let view = t.view(now).unwrap();
        assert!(view.lost);
        assert!(matches!(view.mode, Mode::Progress { code: 2, pos: 3 }));
    }

    #[test]
    fn absent_holds_for_ten_seconds_and_present_or_pause_restarts_it() {
        let zero = Instant::now();
        let at = |secs: u64| zero + Duration::from_secs(secs);
        let absent = Signal { stage: Some(2), presence: Presence::Absent, ..Default::default() };
        let mut fresh = Tracker::default();
        fresh.observe(absent.clone(), at(0));
        assert!(fresh.view(at(0)).is_none());
        let mut t = Tracker::default();
        t.observe(signal(2, 1), zero);
        t.observe(absent.clone(), at(0));
        t.observe(Signal { presence: Presence::Unknown, ..Default::default() }, at(5));
        assert!(t.view(at(9)).is_some());
        t.observe(absent.clone(), at(9));
        assert!(t.view(at(9)).is_some());
        t.observe(absent.clone(), at(10));
        assert!(t.view(at(10)).is_none());
        let mut t = Tracker::default();
        t.observe(signal(2, 1), zero);
        t.observe(absent.clone(), at(0));
        t.observe(signal(2, 1), at(5));
        t.observe(absent.clone(), at(6));
        t.observe(absent.clone(), at(15));
        assert!(t.view(at(15)).is_some());
        t.observe(absent.clone(), at(16));
        assert!(t.view(at(16)).is_none());
        let mut t = Tracker::default();
        t.observe(signal(2, 1), zero);
        t.observe(absent.clone(), at(0));
        t.observe(absent.clone(), at(9));
        t.pause();
        t.observe(absent.clone(), at(10));
        t.observe(absent.clone(), at(19));
        assert!(t.view(at(19)).is_some());
        t.observe(absent, at(20));
        assert!(t.view(at(20)).is_none());
    }

    #[test]
    fn uncertain_ignored_during_complete_and_after_finished_code() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        t.observe(act(signal(3, 1), &[Action::Roll]), now);
        t.observe(act(signal(3, 1), &[Action::Buy, Action::Roll, Action::Buy, Action::Roll, Action::Roll, Action::Sell]), now);
        assert!(matches!(t.view(now).unwrap().mode, Mode::Complete { code: 0 }));
        let mut s = signal(3, 1);
        s.uncertain = true;
        t.observe(s.clone(), now);
        let view = t.view(now).expect("complete view finishes");
        assert!(!view.lost);
        assert!(matches!(view.mode, Mode::Complete { code: 0 }));
        let later = now + Duration::from_millis(COMPLETE_MS as u64);
        t.expire(later);
        assert!(t.view(later).is_none());
        t.observe(s, later);
        assert!(t.view(later).is_none());
    }

    #[test]
    fn a_new_match_forgets_the_augment() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(5, 1), now);
        assert!(t.view(now).is_some());
        t.pause();
        t.observe(Signal { stage: Some(2), ..Signal::default() }, now);
        assert!(t.view(now).is_none());
        t.observe(signal(2, 0), now);
        assert_eq!(t.view(now).unwrap().tier, 0);
    }

    #[test]
    fn lost_clears_on_a_new_stage_or_tier() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(3, 1), now);
        let mut s = signal(3, 1);
        s.uncertain = true;
        t.observe(s.clone(), now);
        assert!(t.view(now).unwrap().lost);
        t.observe(signal(4, 1), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.stage, 4);
        assert!(!view.lost);
        t.observe(s, now);
        assert!(t.view(now).unwrap().lost);
        t.observe(signal(4, 2), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.tier, 2);
        assert!(!view.lost);
    }

    #[test]
    fn banner_paints_candidate_progress_reset_and_complete_views() {
        let now = Instant::now();
        let mut tracker = Tracker::default();
        tracker.observe(signal(3, 1), now);
        let view = tracker.view(now).unwrap();
        let mut layer = Renderer::new().unwrap();
        let mut paint_view = |view: &View, at: Instant| {
            let height = banner_height(view);
            let b = Bounds { x: -20000, y: -20000, width: 426, height };
            let s = super::super::layer_surface(&mut layer, b).unwrap();
            super::super::paint::cheat_layer(super::super::paint::Target::Gdi(s), &super::super::plan::Panel::default(), view, 1., at, false).unwrap();
            let mut color = 0u32;
            unsafe {
                windows_sys::Win32::Graphics::GdiPlus::GdipBitmapGetPixel(s.image, 20, 20, &mut color);
            }
            assert_ne!(color >> 24, 0);
        };
        paint_view(&view, now);
        tracker.observe(act(signal(3, 1), &[Action::Roll]), now);
        let view = tracker.view(now).unwrap();
        paint_view(&view, now);
        tracker.observe(act(signal(3, 1), &[Action::Lvl]), now);
        let view = tracker.view(now).unwrap();
        assert!(view.reset.is_some());
        paint_view(&view, now);
        tracker.observe(act(signal(3, 1), &[Action::Roll, Action::Buy, Action::Roll, Action::Buy, Action::Roll, Action::Roll, Action::Sell]), now);
        let view = tracker.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Complete { .. }));
        paint_view(&view, now + Duration::from_millis(500));
    }

    #[test]
    fn banner_paints_lost_note_in_candidates_and_progress() {
        let now = Instant::now();
        let mut layer = Renderer::new().unwrap();
        let mut paint_view = |view: &View, at: Instant| {
            let height = banner_height(view);
            let b = Bounds { x: -20000, y: -20000, width: 426, height };
            let s = super::super::layer_surface(&mut layer, b).unwrap();
            super::super::paint::cheat_layer(super::super::paint::Target::Gdi(s), &super::super::plan::Panel::default(), view, 1., at, false).unwrap();
            let mut color = 0u32;
            unsafe {
                windows_sys::Win32::Graphics::GdiPlus::GdipBitmapGetPixel(s.image, 20, 20, &mut color);
            }
            assert_ne!(color >> 24, 0);
        };
        let mut candidates = Tracker::default();
        candidates.observe(signal(3, 1), now);
        let normal = candidates.view(now).unwrap();
        let mut s = signal(3, 1);
        s.uncertain = true;
        candidates.observe(s, now);
        let view = candidates.view(now).unwrap();
        assert!(view.lost);
        assert!(matches!(&view.mode, Mode::Candidates { possible: 3, .. }));
        assert_eq!(banner_height(&view), banner_height(&normal));
        assert_eq!(banner_height(&normal), 32 + 8 + (5 + 25 * 3) + 9 + REWARD_ROW_HEIGHT + 18);
        paint_view(&view, now);
        let mut progress = Tracker::default();
        progress.observe(signal(3, 1), now);
        progress.observe(act(signal(3, 1), &[Action::Roll]), now);
        let narrowed = progress.view(now).unwrap();
        assert!(matches!(&narrowed.mode, Mode::Progress { .. }));
        let mut s = signal(3, 1);
        s.uncertain = true;
        progress.observe(s, now);
        let view = progress.view(now).unwrap();
        assert!(view.lost);
        assert_eq!(view.mode, narrowed.mode);
        assert_eq!(banner_height(&view), banner_height(&narrowed) + 18);
        paint_view(&view, now);
    }

    #[test]
    fn pause_keeps_tracker_and_test_pick_while_end_game_clears_them() {
        let now = Instant::now();
        let mut live = Live::default();
        live.sim = Some(1);
        live.tracker.observe(signal(2, 1), now);
        assert!(live.tracker.view(now).is_some());
        assert!(live.sim.is_some());
        live.pause();
        assert!(live.tracker.view(now).is_some());
        assert!(live.sim.is_some());
        assert!(live.drawn.is_none());
        live.end_game();
        assert!(live.tracker.view(now).is_none());
        assert!(live.sim.is_none());
    }

    #[test]
    fn action_inference_separates_roll_buy_lvl_and_sell() {
        let base = ShopState {
            level: 4,
            xp: 2,
            goal: 10,
            gold: 20,
            slots: std::array::from_fn(|i| Slot { occupied: true, signature: 10 + i as u64 }),
            bench: 1,
        };
        let roll = ShopState {
            gold: 18,
            slots: std::array::from_fn(|i| Slot { occupied: true, signature: 50 + i as u64 }),
            ..base.clone()
        };
        assert_eq!(infer(&base, &roll, false, 0), Infer::Actions(vec![Action::Roll]));
        assert_eq!(infer(&base, &roll, false, 1), Infer::Uncertain);
        let buy_then_roll = ShopState { gold: 17, ..roll.clone() };
        assert_eq!(infer(&base, &buy_then_roll, false, 1), Infer::Actions(vec![Action::Buy, Action::Roll]));
        let mut after = roll.clone();
        after.slots[2] = Slot { occupied: false, signature: 0 };
        after.gold -= 1;
        assert_eq!(infer(&base, &after, false, 1), Infer::Actions(vec![Action::Roll, Action::Buy]));
        let buy = ShopState {
            gold: 17,
            slots: std::array::from_fn(|i| Slot {
                occupied: i != 2,
                signature: if i == 2 { 0 } else { 10 + i as u64 },
            }),
            ..base.clone()
        };
        assert_eq!(infer(&base, &buy, false, 0), Infer::Actions(vec![Action::Buy]));
        assert_eq!(infer(&base, &buy, false, 1), Infer::Actions(vec![Action::Buy]));
        assert_eq!(infer(&base, &base, false, 1), Infer::Actions(vec![Action::Buy]));
        let two = ShopState {
            gold: 14,
            slots: std::array::from_fn(|i| if i > 1 { base.slots[i] } else { Slot { occupied: false, signature: 0 } }),
            ..base.clone()
        };
        assert_eq!(infer(&base, &two, false, 0), Infer::Actions(vec![Action::Buy; 2]));
        assert_eq!(infer(&base, &two, false, 1), Infer::Actions(vec![Action::Buy; 2]));
        let lvl = ShopState {
            gold: 12,
            level: 5,
            xp: 0,
            goal: 20,
            ..base.clone()
        };
        assert_eq!(infer(&base, &lvl, false, 0), Infer::Actions(vec![Action::Lvl, Action::Lvl]));
        let sell = ShopState { gold: 22, bench: 2, ..base.clone() };
        assert_eq!(infer(&base, &sell, false, 0), Infer::Actions(vec![Action::Sell]));
        assert_eq!(infer(&base, &sell, true, 0), Infer::Quiet);
        let bench_only = ShopState { bench: 2, ..base.clone() };
        assert_eq!(infer(&base, &bench_only, false, 0), Infer::Quiet);
        let ambiguous = ShopState { gold: 16, bench: 2, ..base.clone() };
        assert_eq!(infer(&base, &ambiguous, false, 0), Infer::Uncertain);
    }

    #[test]
    fn rolling_into_a_bought_out_shop_is_a_roll() {
        let base = ShopState {
            level: 4,
            xp: 2,
            goal: 10,
            gold: 20,
            slots: std::array::from_fn(|i| Slot { occupied: true, signature: 10 + i as u64 }),
            bench: 1,
        };
        let all_empty = ShopState {
            gold: 18,
            slots: std::array::from_fn(|_| Slot { occupied: false, signature: 0 }),
            ..base.clone()
        };
        let partial = ShopState {
            gold: 18,
            slots: std::array::from_fn(|i| Slot {
                occupied: i % 2 == 0,
                signature: if i % 2 == 0 { 10 + i as u64 } else { 0 },
            }),
            ..base.clone()
        };
        let rolled = ShopState {
            gold: 16,
            slots: std::array::from_fn(|i| Slot { occupied: true, signature: 50 + i as u64 }),
            ..base.clone()
        };
        assert_eq!(infer(&all_empty, &rolled, false, 0), Infer::Actions(vec![Action::Roll]));
        assert_eq!(infer(&partial, &rolled, false, 0), Infer::Actions(vec![Action::Roll]));
    }
}

#[cfg(test)]
pub(super) fn stage_table_label(stage: u8) -> String {
    table_for_stage(stage).map(|t| t.label.clone()).unwrap_or_else(|| format!("Stage {stage}"))
}

pub(super) const REWARD_ROW_HEIGHT: i32 = 22;

pub(super) fn banner_height(view: &View) -> i32 {
    let note = match &view.mode {
        Mode::Candidates { .. } => 18,
        _ if view.reset.is_some() || view.lost => 18,
        _ => 0,
    };
    match &view.mode {
        Mode::Complete { .. } => 89,
        Mode::Progress { .. } => 103 + REWARD_ROW_HEIGHT + note,
        Mode::Candidates { candidates, .. } => {
            let n = candidates.len() as i32;
            32 + 8 + (5 + 25 * n) + 9 + REWARD_ROW_HEIGHT + note
        }
    }
}

fn reduced_motion() -> bool {
    static REDUCED: LazyLock<bool> = LazyLock::new(|| {
        let mut enabled: i32 = 1;
        unsafe {
            windows_sys::Win32::UI::WindowsAndMessaging::SystemParametersInfoW(
                0x1042,
                0,
                (&mut enabled as *mut i32).cast(),
                0,
            );
        }
        enabled == 0
    });
    *REDUCED
}

/// Test hooks from the app's overlay settings: fake a Cheat Code pick or a shop action.
pub(super) enum Sim {
    Pick { tier: u8, stage: u8 },
    Act(Action),
    Stop,
}

static SIM: std::sync::Mutex<Vec<Sim>> = std::sync::Mutex::new(Vec::new());

pub(super) fn queue_sim(sim: Sim) {
    SIM.lock().unwrap_or_else(|e| e.into_inner()).push(sim);
}

#[derive(Default)]
pub(super) struct Live {
    tracker: Tracker,
    layer: Option<Renderer>,
    drawn: Option<(View, u8, Bounds, u32, Option<u64>)>,
    /// Tier of a test pick; overrides what the screen says about the augment.
    sim: Option<u8>,
    input: banner::Input,
}

impl Live {
    pub(super) fn refresh_art(&mut self) {
        self.drawn = None;
    }

    pub(super) fn dragging(&self) -> bool {
        self.input.busy()
    }
    pub(super) fn pause(&mut self) -> bool {
        self.tracker.pause();
        self.drawn = None;
        let save = banner::stop(&mut self.input);
        if let Some(layer) = &mut self.layer {
            layer.hide();
        }
        save
    }
    pub(super) fn reset(&mut self) -> bool {
        self.tracker = Tracker { sim: self.sim.is_some(), ..Tracker::default() };
        self.pause()
    }
    pub(super) fn end_game(&mut self) -> bool {
        self.sim = None;
        self.reset()
    }

    pub(super) fn observe(&mut self, signal: Signal, now: Instant) {
        if self.sim.is_none() {
            self.tracker.observe(signal, now);
        }
    }

    pub(super) fn drain_sim(&mut self, now: Instant) -> bool {
        let queued = std::mem::take(&mut *SIM.lock().unwrap_or_else(|e| e.into_inner()));
        let mut save = false;
        for sim in queued {
            match sim {
                Sim::Pick { tier, stage } => {
                    self.sim = Some(tier);
                    save |= self.reset();
                    self.tracker.observe(Signal { stage: Some(stage), presence: Presence::Present(tier), ..Signal::default() }, now);
                }
                Sim::Act(action) if self.sim.is_some() => {
                    self.tracker.observe(Signal { actions: vec![action], ..Signal::default() }, now);
                }
                Sim::Act(_) => (),
                Sim::Stop => save |= self.end_game(),
            }
        }
        save
    }

    pub(super) fn poll(&mut self, game: Option<Bounds>, panel: &mut super::plan::Panel, layout: &Layout, capture: &mut super::capture_mode::CaptureMode) -> bool {
        let now = Instant::now();
        if Renderer::discard_capture_invalid(&mut self.layer) {
            self.drawn = None;
            banner::stop(&mut self.input);
        }
        if !capture.reads_paused() { self.tracker.expire(now); }
        let (Some(game), Some(mut view)) = (game, self.tracker.view(now)) else {
            let save = banner::stop(&mut self.input);
            self.drawn = None;
            if let Some(layer) = &mut self.layer {
                layer.hide();
            }
            return save;
        };
        let mut collapsed = panel.settings.cheat_banner_collapsed;
        let reduced = reduced_motion();
        let complete = matches!(view.mode, Mode::Complete { .. });
        let (alpha, shift, frame_ms) = if complete && !collapsed && !capture.reads_paused() {
            if let Some(at) = view.complete_at {
                let elapsed = now.duration_since(at).as_secs_f32() * 1000.;
                let total = COMPLETE_MS as f32;
                let exit_ms = if reduced { 140. } else { 220. };
                let exit_start = total - exit_ms;
                let mut alpha = 255u8;
                let mut shift = 0.;
                if elapsed < if reduced { 140. } else { 240. } {
                    let dur = if reduced { 140. } else { 240. };
                    let t = (elapsed / dur).clamp(0., 1.);
                    let e = 1. - (1. - t).powi(3);
                    alpha = (e * 255.).round() as u8;
                }
                if elapsed > exit_start {
                    let t = ((elapsed - exit_start) / exit_ms).clamp(0., 1.);
                    alpha = ((1. - t) * 255.).round() as u8;
                    if !reduced { shift = -4. * t; }
                }
                (alpha, shift, elapsed as u32)
            } else {
                (255, 0.0, 0)
            }
        } else {
            (255, 0.0, 0)
        };
        if alpha == 0 && complete {
            let save = banner::stop(&mut self.input);
            if let Some(layer) = &mut self.layer {
                layer.hide();
            }
            self.drawn = None;
            return save;
        }
        let scale = banner::banner_scale(game, panel);
        let size = |view: &View, collapsed| {
            let (w, h) = if collapsed {
                (banner::COLLAPSED_WIDTH, banner::HEADER_HEIGHT)
            } else {
                (banner::FULL_WIDTH, banner_height(view))
            };
            ((w as f32 * scale).round() as i32, (h as f32 * scale).round() as i32)
        };
        let shift_px = (shift * scale).round() as i32;
        if self.layer.is_none() {
            match Renderer::new_clickable() {
                Ok(layer) => self.layer = Some(layer),
                Err(e) => {
                    eprintln!("TFT cheat layer: {e}");
                    return false;
                }
            }
        }
        let (mut bounds, mut save, click) = banner::move_banner(&mut self.input, panel, game, layout, size(&view, collapsed), shift_px);
        if click == Some(banner::Target::Camera) {
            self.tracker.pause();
            capture.request();
        }
        if click == Some(banner::Target::Chevron) {
            collapsed = !collapsed;
            panel.settings.cheat_banner_collapsed = collapsed;
            if panel.settings.cheat_banner.is_some() {
                panel.settings.cheat_banner = Some(super::position(game, bounds.x, bounds.y));
            }
            bounds = banner::banner_bounds(game, panel, layout, size(&view, collapsed), 0);
            self.drawn = None;
            save = true;
        }
        if let Some(banner::Target::Step { stage, tier, candidate }) = click {
            if view.stage == stage && view.tier == tier && self.tracker.correct_step(candidate) {
                if let Some(corrected) = self.tracker.view(now) {
                    view = corrected;
                    bounds = banner::banner_bounds(game, panel, layout, size(&view, collapsed), 0);
                }
            }
        }
        let camera_seconds = capture.seconds_left(now);
        // Keep a completion badge readable for the screenshot if the camera was clicked mid-animation.
        let paint_at = if capture.reads_paused() {
            view.complete_at.map_or(now, |at| at + Duration::from_millis(650))
        } else {
            now
        };
        if let Some((old_view, old_alpha, old_bounds, old_frame, old_seconds)) = &self.drawn {
            if old_view == &view && *old_alpha == alpha && *old_bounds == bounds
                && *old_seconds == camera_seconds && (!complete || *old_frame == frame_ms)
            {
                banner::publish_hits(bounds, scale, collapsed, &view, self.input.dragging());
                if let Some(layer) = &self.layer { banner::sync_mouse_style(layer.hwnd, self.input.busy()); }
                return save;
            }
        }
        let result = (|| {
            let layer = self.layer.as_mut().ok_or("TFT cheat window unavailable")?;
            let surface = super::layer_surface(layer, bounds)?;
            super::paint::cheat_layer_with_camera(super::paint::Target::Gdi(surface), panel, &view, scale, paint_at, reduced, camera_seconds)?;
            super::show_layer_alpha(layer, bounds, alpha)
        })();
        match result {
            Ok(()) => {
                banner::publish_hits(bounds, scale, collapsed, &view, self.input.dragging());
                if let Some(layer) = &self.layer { banner::sync_mouse_style(layer.hwnd, self.input.busy()); }
                self.drawn = Some((view, alpha, bounds, frame_ms, camera_seconds));
            }
            Err(e) => {
                eprintln!("TFT cheat layer: {e}");
                save |= banner::stop(&mut self.input);
                self.layer = None;
                self.drawn = None;
            }
        }
        save
    }
}
