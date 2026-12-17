use super::{
    tools, Bounds, Layout, Renderer, Duration, Instant,
};
use std::sync::LazyLock;
use windows_sys::Win32::Foundation::POINT;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, ReleaseCapture, SetCapture};
use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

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
                text: amount.to_string(),
                complete: format!("{amount}g"),
            };
        }
        if id.starts_with("doubleup_assistarmory_champ_") {
            let amount = first_number(part).unwrap_or(1);
            return RewardToken {
                icon: Some(id.into()),
                text: format!("×{amount}"),
                complete: format!("×{amount}"),
            };
        }
        if id == "assistrandomcomponent" {
            return RewardToken {
                icon: Some(id.into()),
                text: "Component".into(),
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

pub(super) fn infer(previous: &ShopState, next: &ShopState, grace: bool, purchases: u8) -> Infer {
    let changed: Vec<usize> = (0..5)
        .filter(|&i| previous.slots[i] != next.slots[i])
        .collect();
    let emptied: Vec<usize> = (0..5)
        .filter(|&i| previous.slots[i].occupied && !next.slots[i].occupied)
        .collect();
    let filled: Vec<usize> = (0..5)
        .filter(|&i| !previous.slots[i].occupied && next.slots[i].occupied)
        .collect();
    let dgold = next.gold as i64 - previous.gold as i64;
    let dxp = next.total_xp() as i64 - previous.total_xp() as i64;
    // `purchases` comes from the client log, the only proof of a buy.
    if purchases > 0 {
        let buys = |n: usize| std::iter::repeat_n(Action::Buy, n);
        let all = usize::from(purchases);
        if changed.len() == emptied.len() && (grace || (dgold <= 0 && dxp == 0)) {
            return Infer::Actions(buys(all).collect());
        }
        // Shop untouched: the buy already showed in the previous state.
        if changed.is_empty() {
            return match infer(previous, next, grace, 0) {
                Infer::Quiet => Infer::Actions(buys(all).collect()),
                Infer::Actions(more) => Infer::Actions(buys(all).chain(more).collect()),
                Infer::Uncertain => Infer::Uncertain,
            };
        }
        // Buy and roll inside one capture gap. An empty slot in the new shop
        // was bought after the roll.
        if changed.len() >= 4 && dxp == 0 && (-2 - 5 * all as i64..=-2).contains(&dgold) {
            let after = next.slots.iter().filter(|slot| !slot.occupied).count().min(all);
            return Infer::Actions(buys(all - after).chain([Action::Roll]).chain(buys(after)).collect());
        }
        // Any other mix has an unknown order.
        return Infer::Uncertain;
    }
    if changed.is_empty() && dgold == 0 && dxp == 0 {
        return Infer::Quiet;
    }
    // Slots that only emptied prove nothing either way: the log reports buys.
    if !emptied.is_empty() && changed.len() == emptied.len() && dxp == 0
        && (-5 * emptied.len() as i64..=0).contains(&dgold)
    {
        return Infer::Quiet;
    }
    if changed.len() >= 4 {
        if emptied.is_empty() && dxp == 0 && dgold < 0 && (-dgold) % 2 == 0 {
            let rolls = (-dgold) / 2;
            if (1..=20).contains(&rolls) {
                return Infer::Actions(vec![Action::Roll; rolls as usize]);
            }
        }
        if emptied.is_empty() && filled.is_empty() && dxp == 0 && dgold >= 0 {
            return Infer::Quiet;
        }
        return Infer::Uncertain;
    }
    if changed.is_empty() && filled.is_empty() && dxp > 0 && dxp % 4 == 0 && dgold < 0
        && dgold == -dxp && dxp <= 80
    {
        return Infer::Actions(vec![Action::Lvl; (dxp / 4) as usize]);
    }
    if changed.is_empty() && filled.is_empty() && dxp == 0 && dgold > 0 {
        if grace {
            return Infer::Quiet;
        }
        if next.bench != previous.bench {
            return Infer::Actions(vec![Action::Sell]);
        }
        return Infer::Uncertain;
    }
    if grace && dgold >= 0 && dxp >= 0 {
        return Infer::Quiet;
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
}

impl Default for Signal {
    fn default() -> Self {
        Self {
            stage: None,
            presence: Presence::Unknown,
            actions: vec![],
            level: None,
            uncertain: false,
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
    halted: bool,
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
        self.cands.clear();
        self.recent.clear();
        self.reset = None;
        self.complete_at = None;
        self.complete_code = None;
        self.round_done = false;
        self.halted = false;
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
        self.complete_code = Some(code);
        self.complete_at = Some(now);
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

    pub(super) fn observe(&mut self, signal: Signal, now: Instant) {
        if let Some(stage) = signal.stage {
            if self.stage != Some(stage) {
                self.stage = Some(stage);
                self.start_stage();
            }
        }
        match signal.presence {
            Presence::Absent => {
                self.has = false;
                self.cands.clear();
                self.reset = None;
                self.complete_at = None;
                self.complete_code = None;
                self.round_done = false;
                self.halted = false;
            }
            Presence::Present(tier) => {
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
            if self.has && !self.round_done && self.complete_at.is_none() {
                if let Some(code) = self.auto_complete_code() {
                    self.finish(code, now);
                }
            }
        }
        if signal.uncertain && self.has {
            self.halted = true;
            self.complete_at = None;
            self.complete_code = None;
        }
        if self.halted || !self.has || self.round_done || self.complete_at.is_some() { return; }
        if signal.stage.is_none() && self.stage.is_none() { return; }
        for action in signal.actions {
            self.apply(action, now);
            if self.complete_at.is_some() { break; }
        }
    }

    pub(super) fn expire(&mut self, now: Instant) {
        if self.complete_at.is_some_and(|t| now.duration_since(t) >= Duration::from_millis(COMPLETE_MS as u64)) {
            self.complete_at = None;
            self.complete_code = None;
            self.round_done = true;
        }
    }

    pub(super) fn view(&self, _now: Instant) -> Option<View> {
        if !self.has || self.halted || self.round_done { return None; }
        let stage = self.stage?;
        let table = table_for_stage(stage)?;
        let reward = table.rewards[self.tier.min(2) as usize].clone();
        if let Some(at) = self.complete_at {
            return Some(View {
                stage,
                tier: self.tier,
                mode: Mode::Complete { code: self.complete_code.unwrap_or(0) },
                reset: None,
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
            complete_at: None,
            reward,
        })
    }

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
        assert!(!live.tracker.halted);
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

    #[test]
    fn tables_match_cheat_code_stages_and_rewards() {
        let all = tables();
        assert_eq!(all.iter().map(|t| t.stage).collect::<Vec<_>>(), [2, 3, 4, 5, 6]);
        assert_eq!(all[0].codes.len(), 1);
        assert_eq!(all[1].codes.len(), 3);
        assert_eq!(all[2].codes.len(), 2);
        assert_eq!(all[3].codes.len(), 2);
        assert_eq!(all[4].codes.len(), 2);
        assert_eq!(all[3].codes[0].steps, [Action::Lvl, Action::Lvl, Action::Roll, Action::Roll, Action::Buy, Action::Sell, Action::Buy, Action::Sell, Action::Lvl, Action::Roll]);
        let gold = &all[3].rewards[1];
        assert_eq!(gold[0].icon.as_deref(), Some("assistgivegold"));
        assert_eq!(gold[0].text, "10");
        assert_eq!(gold[0].complete, "10g");
        assert_eq!(gold[1].text, "×3");
        assert_eq!(all[2].rewards[0][0].text, "5");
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
        t.observe(act(signal(5, 1), &[Action::Sell]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.mode, Mode::Progress { code: 0, pos: 0 });
        let reset = view.reset.unwrap();
        assert_eq!(reset.expected, Some(Action::Buy));
        assert_eq!(reset.actual, Action::Sell);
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
        t.observe(act(signal(4, 0), &[Action::Sell]), now);
        let view = t.view(now).unwrap();
        assert_eq!(view.reset.unwrap().actual, Action::Sell);
        if let Mode::Candidates { possible, .. } = view.mode {
            assert!(possible <= 2);
        } else {
            panic!("expected narrowed candidates after restart");
        }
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
        t.observe(act(signal(6, 2), &[Action::Roll, Action::Sell, Action::Sell, Action::Sell, Action::Sell, Action::Buy, Action::Buy, Action::Buy, Action::Buy]), now);
        let view = t.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Complete { code: 0 }));
    }

    #[test]
    fn absent_or_uncertain_never_shows_progress() {
        let now = Instant::now();
        let mut t = Tracker::default();
        t.observe(signal(2, 1), now);
        t.observe(act(signal(2, 1), &[Action::Buy]), now);
        assert!(t.view(now).is_some());
        let mut s = signal(2, 1);
        s.uncertain = true;
        t.observe(s, now);
        assert!(t.view(now).is_none());
        t.observe(Signal { stage: Some(2), presence: Presence::Absent, ..Default::default() }, now);
        assert!(t.view(now).is_none());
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
        tracker.observe(act(signal(3, 1), &[Action::Sell]), now);
        let view = tracker.view(now).unwrap();
        assert!(view.reset.is_some());
        paint_view(&view, now);
        tracker.observe(act(signal(3, 1), &[Action::Roll, Action::Buy, Action::Roll, Action::Buy, Action::Roll, Action::Roll, Action::Sell]), now);
        let view = tracker.view(now).unwrap();
        assert!(matches!(view.mode, Mode::Complete { .. }));
        paint_view(&view, now + Duration::from_millis(500));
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
        assert_eq!(infer(&base, &roll, false, 1), Infer::Actions(vec![Action::Buy, Action::Roll]));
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
        assert_eq!(infer(&base, &buy, false, 0), Infer::Quiet);
        assert_eq!(infer(&base, &buy, false, 1), Infer::Actions(vec![Action::Buy]));
        assert_eq!(infer(&base, &base, false, 1), Infer::Actions(vec![Action::Buy]));
        let two = ShopState {
            gold: 14,
            slots: std::array::from_fn(|i| if i > 1 { base.slots[i] } else { Slot { occupied: false, signature: 0 } }),
            ..base.clone()
        };
        assert_eq!(infer(&base, &two, false, 0), Infer::Quiet);
        // The second buy's line can still be on its way.
        assert_eq!(infer(&base, &two, false, 1), Infer::Actions(vec![Action::Buy]));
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
    fn cheat_banner_default_sits_beside_panel_on_both_sides() {
        let game = Bounds { x: 100, y: 40, width: 1920, height: 1080 };
        for side in [crate::overlay::TftSide::Left, crate::overlay::TftSide::Right] {
            let mut panel = super::super::plan::Panel::default();
            panel.configure(crate::overlay::TftSettings { enabled: true, side, scale: 100, ..Default::default() });
            let layout = super::super::layout(game, &panel);
            let scale = banner_scale(game, &panel);
            let width = (426. * scale).round() as i32;
            let bounds = banner_bounds(game, &panel, &layout, (width, 120), 0);
            let panel_bounds = panel_bounds(&layout);
            let overlaps = bounds.x < panel_bounds.x + panel_bounds.width
                && panel_bounds.x < bounds.x + bounds.width
                && bounds.y < panel_bounds.y + panel_bounds.height
                && panel_bounds.y < bounds.y + bounds.height;
            assert!(!overlaps, "{side:?}: banner {bounds:?} overlaps panel {panel_bounds:?}");
            assert_eq!(bounds.y, game.y + game.height / 25);
            match side {
                crate::overlay::TftSide::Left => assert_eq!(bounds.x, panel_bounds.x + panel_bounds.width + 14),
                crate::overlay::TftSide::Right => assert_eq!(bounds.x + bounds.width, panel_bounds.x - 14),
            }
        }
    }

    #[test]
    fn saved_cheat_banner_position_is_clamped_inside_the_game_window() {
        let game = Bounds { x: -1920, y: 40, width: 1920, height: 1080 };
        let mut panel = super::super::plan::Panel::default();
        panel.configure(crate::overlay::TftSettings { enabled: true, scale: 100, cheat_banner: Some([u16::MAX, u16::MAX]), ..Default::default() });
        let layout = super::super::layout(game, &panel);
        let size = (426, 120);
        let bounds = banner_bounds(game, &panel, &layout, size, 0);
        assert_eq!(bounds.x + bounds.width, game.x + game.width);
        assert_eq!(bounds.y + bounds.height, game.y + game.height);
        panel.settings.cheat_banner = Some([0, 0]);
        let bounds = banner_bounds(game, &panel, &layout, size, 0);
        assert_eq!((bounds.x, bounds.y), (game.x, game.y));
        panel.settings.cheat_banner = Some([5_000, 4_000]);
        let bounds = banner_bounds(game, &panel, &layout, size, 0);
        assert!(bounds.x >= game.x && bounds.x + bounds.width <= game.x + game.width);
        assert!(bounds.y >= game.y && bounds.y + bounds.height <= game.y + game.height);
    }
}

pub(super) fn stage_table_label(stage: u8) -> String {
    table_for_stage(stage).map(|t| t.label.clone()).unwrap_or_else(|| format!("Stage {stage}"))
}

pub(super) fn banner_height(view: &View) -> i32 {
    let note = if view.reset.is_some() { 18 } else { 0 };
    match &view.mode {
        Mode::Complete { .. } => 89,
        Mode::Progress { .. } => 103 + note,
        Mode::Candidates { candidates, .. } => {
            let n = candidates.len() as i32;
            32 + 8 + (5 + 25 * n) + 9 + note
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

pub(super) fn banner_scale(game: Bounds, panel: &super::plan::Panel) -> f32 {
    let desired = game.height as f32 / 1080. * panel.settings.scale as f32 / 100.;
    desired
        .max(0.82)
        .min(game.height as f32 * 0.8 / 540.)
        .min((game.width - 28) as f32 / 426.)
}

fn panel_bounds(layout: &Layout) -> Bounds {
    Bounds {
        x: layout.x,
        y: layout.y,
        width: (layout.hit_w as f32 * layout.scale).round() as i32,
        height: (layout.hit_h as f32 * layout.scale).round() as i32,
    }
}

fn default_banner_pos(game: Bounds, panel: &super::plan::Panel, layout: &Layout, width: i32) -> (i32, i32) {
    let bounds = panel_bounds(layout);
    let x = match panel.settings.side {
        crate::overlay::TftSide::Left => bounds.x + bounds.width + 14,
        crate::overlay::TftSide::Right => bounds.x - 14 - width,
    };
    (x, game.y + game.height / 25)
}

fn from_offset(game: Bounds, offset: [u16; 2]) -> (i32, i32) {
    let x = (offset[0] as i32 * game.width + super::PARTS / 2) / super::PARTS;
    let y = (offset[1] as i32 * game.height + super::PARTS / 2) / super::PARTS;
    (game.x + x, game.y + y)
}

pub(super) fn banner_bounds(
    game: Bounds,
    panel: &super::plan::Panel,
    layout: &Layout,
    size: (i32, i32),
    shift: i32,
) -> Bounds {
    let (width, height) = size;
    let (x, y) = match panel.settings.cheat_banner {
        Some(offset) => from_offset(game, offset),
        None => default_banner_pos(game, panel, layout, width),
    };
    let max_x = (game.x + game.width - width).max(game.x);
    let max_y = (game.y + game.height - height).max(game.y);
    Bounds {
        x: x.clamp(game.x, max_x),
        y: (y + shift).clamp(game.y, max_y),
        width,
        height,
    }
}

#[derive(Clone, Copy)]
struct BannerDrag {
    from: (i32, i32),
    start: (i32, i32),
    moved: bool,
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
    drawn: Option<(View, u8, Bounds, u32)>,
    /// Tier of a test pick; overrides what the screen says about the augment.
    sim: Option<u8>,
    drag: Option<BannerDrag>,
}

impl Live {
    pub(super) fn dragging(&self) -> bool {
        self.drag.is_some()
    }

    #[cfg(test)]
    pub(super) fn view_for_probe(&self, now: Instant) -> Option<View> {
        self.tracker.view(now)
    }

    pub(super) fn reset(&mut self) {
        self.tracker = Tracker { sim: self.sim.is_some(), ..Tracker::default() };
        self.drawn = None;
        if self.drag.take().is_some() {
            unsafe { ReleaseCapture(); }
        }
        if let Some(layer) = &mut self.layer {
            layer.hide();
        }
    }

    pub(super) fn end_game(&mut self) {
        self.sim = None;
        self.reset();
    }

    pub(super) fn observe(&mut self, signal: Signal, now: Instant) {
        if self.sim.is_none() {
            self.tracker.observe(signal, now);
        }
    }

    pub(super) fn drain_sim(&mut self, now: Instant) {
        let queued = std::mem::take(&mut *SIM.lock().unwrap_or_else(|e| e.into_inner()));
        for sim in queued {
            match sim {
                Sim::Pick { tier, stage } => {
                    self.sim = Some(tier);
                    self.reset();
                    self.tracker.observe(Signal { stage: Some(stage), presence: Presence::Present(tier), ..Signal::default() }, now);
                }
                Sim::Act(action) if self.sim.is_some() =>
                    self.tracker.observe(Signal { actions: vec![action], ..Signal::default() }, now),
                Sim::Act(_) => (),
                Sim::Stop => self.end_game(),
            }
        }
    }

    pub(super) fn poll(&mut self, game: Option<Bounds>, panel: &mut super::plan::Panel, layout: &Layout) -> bool {
        let now = Instant::now();
        self.tracker.expire(now);
        let (Some(game), Some(view)) = (game, self.tracker.view(now)) else {
            let save = self.drag.take().is_some_and(|drag| drag.moved);
            if save {
                unsafe { ReleaseCapture(); }
            }
            self.drawn = None;
            if let Some(layer) = &mut self.layer {
                layer.hide();
            }
            return save;
        };
        let reduced = reduced_motion();
        let complete = matches!(view.mode, Mode::Complete { .. });
        let (alpha, shift, frame_ms) = if complete {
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
            let save = self.drag.take().is_some_and(|drag| drag.moved);
            if save {
                unsafe { ReleaseCapture(); }
            }
            if let Some(layer) = &mut self.layer {
                layer.hide();
            }
            self.drawn = None;
            return save;
        }
        let scale = banner_scale(game, panel);
        let width = (426. as f32 * scale).round() as i32;
        let height = (banner_height(&view) as f32 * scale).round() as i32;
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
        let mut bounds = banner_bounds(game, panel, layout, (width, height), shift_px);
        let mut save = false;
        unsafe {
            let mut pt = POINT::default();
            let cursor = GetCursorPos(&mut pt) != 0;
            let down = GetAsyncKeyState(1) < 0;
            if self.drag.is_none() && down && cursor
                && (bounds.x..bounds.x + bounds.width).contains(&pt.x)
                && (bounds.y..bounds.y + bounds.height).contains(&pt.y)
            {
                let base = banner_bounds(game, panel, layout, (width, height), 0);
                self.drag = Some(BannerDrag { from: (pt.x, pt.y), start: (base.x, base.y), moved: false });
                if let Some(layer) = &self.layer {
                    SetCapture(layer.hwnd);
                }
            }
            if let Some(drag) = &mut self.drag {
                if down && cursor {
                    let dx = pt.x - drag.from.0;
                    let dy = pt.y - drag.from.1;
                    drag.moved |= dx.abs().max(dy.abs()) >= 4;
                    if drag.moved {
                        let max_x = (game.x + game.width - width).max(game.x);
                        let max_y = (game.y + game.height - height).max(game.y);
                        let x = (drag.start.0 + dx).clamp(game.x, max_x);
                        let y = (drag.start.1 + dy).clamp(game.y, max_y);
                        panel.settings.cheat_banner = Some(super::position(game, x, y));
                        bounds = banner_bounds(game, panel, layout, (width, height), shift_px);
                    }
                } else {
                    save = drag.moved;
                    self.drag = None;
                    ReleaseCapture();
                }
            }
        }
        if let Some((old_view, old_alpha, old_bounds, old_frame)) = &self.drawn {
            if old_view == &view && *old_alpha == alpha && *old_bounds == bounds
                && (!complete || *old_frame == frame_ms)
            {
                return save;
            }
        }
        let result = (|| {
            let layer = self.layer.as_mut().ok_or("TFT cheat window unavailable")?;
            let surface = super::layer_surface(layer, bounds)?;
            super::paint::cheat_layer(super::paint::Target::Gdi(surface), panel, &view, scale, now, reduced)?;
            super::show_layer_alpha(layer, bounds, alpha)
        })();
        match result {
            Ok(()) => self.drawn = Some((view, alpha, bounds, frame_ms)),
            Err(e) => {
                eprintln!("TFT cheat layer: {e}");
                self.layer = None;
                self.drawn = None;
            }
        }
        save
    }
}
