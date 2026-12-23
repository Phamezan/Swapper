//! Pure state machine recording own TFT gold, actions and shops per round.
//! Takes typed observations so tests need no screen, OCR or client log.
use super::super::cheat::{Action, Slot};
use crate::tft::{
    game_tracks::{is_start_round, round_skipped, TrackRound, TrackShop},
    model::Catalog,
};
use std::collections::VecDeque;

/// Matches `cheat.rs::BUY_MATCH` (700 ms).
const BUY_MATCH_MS: u64 = 700;
/// Window pairing a visual new shop with a delayed `Action::Roll` release (300–450 ms hold).
const ROLL_SHOP_WINDOW_MS: u64 = 700;
/// Long enough for a within-stage round-end timeline release (450 ms max hold).
const CLOSING_HOLD_MS: u64 = 900;
/// Unexplained gold or +2 XP rise within this window before a label change is treated as next-round income.
const PRE_BOUNDARY_MS: u64 = 2_500;
/// Hold off adopting the exact previous round's HUD immediately after a boundary.
const BOUNDARY_HUD_HOLD_MS: u64 = 1_500;
/// Max time/frames to hold unconfirmed boundary reads before marking partial and dropping them.
const BOUNDARY_HOLD_MS: u64 = 1_500;
const MAX_BOUNDARY_READS: usize = 8;
/// Uninterrupted pause long enough to mark the whole game track incomplete.
const LONG_GAME_GAP_MS: u64 = 90_000;
/// Matches `dashboard.rs::TRACKED_SAME_GAME_MS`.
const EOG_MATCH_MS: i128 = 5 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in super::super) struct HudRead {
    pub level: u8,
    pub xp: usize,
    pub goal: usize,
    pub gold: u16,
}

impl HudRead {
    fn total_xp(self) -> usize {
        let base = super::super::tools::DATA
            .xp
            .iter()
            .find(|row| row[0] == usize::from(self.level))
            .map_or(0, |row| row[2]);
        base + self.xp
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in super::super) struct ShopRead {
    pub slots: [Slot; 5],
    pub names: [Option<String>; 5],
}

/// Typed observation pushed from the vision worker to the overlay loop.
#[derive(Clone, Debug)]
pub(in super::super) struct Frame {
    pub at_ms: u64,
    /// Confirmed round label (two consecutive identical reads).
    pub round: Option<(u8, u8)>,
    /// Unconfirmed raw round label read on this frame.
    pub raw_round: Option<(u8, u8)>,
    pub round_split: bool,
    pub has_pending: bool,
    pub hud: Option<HudRead>,
    pub shop: Option<ShopRead>,
    /// Each released action paired with its capture-time round (`None` when ambiguous).
    pub timed_actions: Vec<(Option<(u8, u8)>, Action)>,
    pub uncertain_round: Option<(u8, u8)>,
    pub uncertain_ambiguous: bool,
    pub paused: bool,
}

impl Frame {
    pub(super) fn paused() -> Self {
        Self {
            at_ms: 0,
            round: None,
            raw_round: None,
            round_split: false,
            has_pending: false,
            hud: None,
            shop: None,
            timed_actions: Vec::new(),
            uncertain_round: None,
            uncertain_ambiguous: false,
            paused: true,
        }
    }
}

/// Overlay-loop wrapper around `Recorder` that owns the monotonic clock and
/// writes finished rounds to `game_tracks`.
pub(in super::super) struct Live {
    recorder: Recorder,
    epoch: std::time::Instant,
}

impl Live {
    pub(in super::super) fn new() -> Self {
        Self {
            recorder: Recorder::default(),
            epoch: std::time::Instant::now(),
        }
    }

    fn at_ms(&self) -> u64 {
        self.epoch.elapsed().as_millis() as u64
    }

    fn flush(outputs: Vec<Output>) {
        for out in outputs {
            let Some(account) = out.account.as_deref() else {
                continue;
            };
            crate::tft::game_tracks::record_round(
                account,
                out.match_id.as_deref(),
                out.started_at,
                out.round,
                out.finished_complete,
            );
        }
    }

    pub(in super::super) fn sync_match(
        &mut self,
        account: Option<&str>,
        match_id: Option<&str>,
        started_at: u64,
    ) {
        Self::flush(self.recorder.sync_match(account, match_id, started_at));
    }

    pub(in super::super) fn pinned_account(&self) -> Option<String> {
        self.recorder.account.clone()
    }

    pub(in super::super) fn enter_scouting(&mut self) {
        self.recorder.enter_scouting(self.at_ms());
    }

    pub(in super::super) fn confirm_own_view(&mut self) {
        self.recorder.confirm_own_view();
    }

    pub(in super::super) fn matches_eog(
        &self,
        approx_start_ms: Option<u64>,
        saved_at_ms: u64,
    ) -> bool {
        self.recorder.matches_eog(approx_start_ms, saved_at_ms)
    }

    pub(in super::super) fn eliminate_and_flush(&mut self) {
        Self::flush(self.recorder.eliminate());
    }

    pub(in super::super) fn pause(&mut self) {
        self.recorder.pause(self.at_ms());
    }

    pub(in super::super) fn bought(&mut self, unit_id: Option<String>) {
        self.recorder.bought(self.at_ms(), unit_id);
    }

    pub(in super::super) fn observe(&mut self, mut frame: Frame, catalog: Option<&Catalog>) {
        frame.at_ms = self.at_ms();
        let units = frame.shop.as_ref().map_or_else(
            || std::array::from_fn(|_| None),
            |shop| resolve_shop_units(catalog, &shop.names),
        );
        Self::flush(self.recorder.observe(frame, units));
    }

    pub(in super::super) fn end_game(&mut self) {
        Self::flush(self.recorder.end_game(false));
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Output {
    pub account: Option<String>,
    pub match_id: Option<String>,
    pub started_at: u64,
    pub round: Option<TrackRound>,
    pub finished_complete: Option<bool>,
}

#[derive(Clone, Debug)]
struct PendingShop {
    level: Option<u8>,
    slots: [Slot; 5],
    units: [Option<String>; 5],
    seen_occupied: [bool; 5],
    locked_carry: bool,
}

impl PendingShop {
    fn from_read(level: Option<u8>, slots: [Slot; 5], units: [Option<String>; 5]) -> Self {
        Self {
            level,
            slots,
            units,
            seen_occupied: slots.map(|slot| slot.occupied),
            locked_carry: false,
        }
    }

    fn into_track_shop(self) -> TrackShop {
        TrackShop {
            level: self.level,
            units: self.units,
        }
    }
}

#[derive(Clone, Debug)]
struct PrevShopSnapshot {
    at_ms: u64,
    shop_count_before: usize,
    pending_before: Option<PendingShop>,
    last_sigs_before: Option<[Slot; 5]>,
    last_units_before: Option<[Option<String>; 5]>,
}

#[derive(Clone, Debug)]
struct RiseSnapshot {
    at_ms: u64,
    before_hud: HudRead,
    before_end_gold: Option<u16>,
    before_level: Option<u8>,
    shop_count_before: usize,
    pending_shop_before: Option<PendingShop>,
    last_sigs_before: Option<[Slot; 5]>,
    last_units_before: Option<[Option<String>; 5]>,
    had_xp_gain: bool,
    spend_after_hud: bool,
}

struct OpenRound {
    label: (u8, u8),
    data: TrackRound,
    pending_shop: Option<PendingShop>,
    last_hud: Option<HudRead>,
    suspicious_rise: Option<RiseSnapshot>,
    prev_shop_snapshot: Option<PrevShopSnapshot>,
    unmatched_rolls: u32,
    unmatched_shop_change_at: Option<u64>,
    paid_shop_started: bool,
    shop_after_rise: bool,
    /// True once `park_closing` captured a recent pre-boundary rise to revert on `finish`.
    revert_pre_boundary: bool,
    /// Last shop of the previous round, until this round's first shop is known to be new or locked.
    carry_from: Option<([Slot; 5], Option<[Option<String>; 5]>)>,
}

impl OpenRound {
    fn new(label: (u8, u8)) -> Self {
        Self {
            label,
            data: TrackRound {
                round: format!("{}-{}", label.0, label.1),
                level: None,
                start_gold: None,
                end_gold: None,
                rolls: 0,
                xp_buys: 0,
                buys: 0,
                sells: 0,
                bought: Vec::new(),
                shops: Vec::new(),
                partial: false,
            },
            pending_shop: None,
            last_hud: None,
            suspicious_rise: None,
            prev_shop_snapshot: None,
            unmatched_rolls: 0,
            unmatched_shop_change_at: None,
            paid_shop_started: false,
            shop_after_rise: false,
            revert_pre_boundary: false,
            carry_from: None,
        }
    }

    fn commit_shop(&mut self) {
        if let Some(shop) = self.pending_shop.take() {
            if !shop.locked_carry {
                self.data.shops.push(shop.into_track_shop());
            }
        }
    }

    fn finish(mut self, has_unresolved: bool) -> TrackRound {
        if self.revert_pre_boundary {
            if let Some(rise) = self.suspicious_rise.take() {
                self.data.end_gold = if rise.spend_after_hud {
                    None
                } else {
                    rise.before_end_gold
                };
                self.data.level = rise.before_level.or(self.data.level);
                if self.shop_after_rise {
                    self.pending_shop = rise.pending_shop_before;
                    if self.data.shops.len() > rise.shop_count_before {
                        self.data.shops.truncate(rise.shop_count_before);
                    }
                }
            }
        }
        self.commit_shop();
        if self.unmatched_rolls > 0 || has_unresolved {
            self.data.partial = true;
        }
        if self.data.bought.len() > self.data.buys as usize {
            self.data.bought.truncate(self.data.buys as usize);
            self.data.partial = true;
        }
        self.data
    }
}

#[derive(Clone, Debug)]
struct PendingName {
    at_ms: u64,
    round: Option<(u8, u8)>,
    id: Option<String>,
    from_log: bool,
}

#[derive(Default)]
pub(super) struct Recorder {
    account: Option<String>,
    match_id: Option<String>,
    started_at: u64,
    saw_start: bool,
    long_gap: bool,
    missing_round: bool,
    view_uncertain: bool,
    eliminated: bool,
    current: Option<OpenRound>,
    closing: Option<(OpenRound, u64)>,
    prev_round_hud: Option<HudRead>,
    prev_round_hud_until: Option<u64>,
    last_shop_sigs: Option<[Slot; 5]>,
    last_shop_units: Option<[Option<String>; 5]>,
    last_settled_hud: Option<HudRead>,
    prev_raw_hud: Option<HudRead>,
    paused_since: Option<u64>,
    pause_snapshot: Option<(Option<HudRead>, Option<[Slot; 5]>, Option<(u8, u8)>)>,
    last_visual_shop: Option<(u64, [Slot; 5], [Option<String>; 5], Option<HudRead>)>,
    boundary_reads: Vec<(Frame, [Option<String>; 5])>,
    boundary_since: Option<u64>,
    /// Buy names waiting to be committed only together with `Action::Buy`.
    pending_names: VecDeque<PendingName>,
    /// Recently committed `Action::Buy` slots that lacked a name when released.
    unnamed_buys: VecDeque<(u64, (u8, u8))>,
    /// Recently matched names kept briefly to deduplicate the log/visual counterpart.
    recent_matched_names: VecDeque<(u64, Option<String>, bool)>,
    last_has_pending: bool,
}

fn shop_diff(prev: &[Slot; 5], next: &[Slot; 5]) -> (usize, usize, usize) {
    let (mut emptied, mut filled, mut different) = (0, 0, 0);
    for (old, new) in prev.iter().zip(next) {
        match (old.occupied, new.occupied) {
            (true, false) => emptied += 1,
            (false, true) => filled += 1,
            (true, true) if old.signature != new.signature => different += 1,
            _ => (),
        }
    }
    (emptied, filled, different)
}

fn matches_locked_carry(
    prev_sigs: &[Slot; 5],
    prev_units: Option<&[Option<String>; 5]>,
    next_sigs: &[Slot; 5],
    next_units: &[Option<String>; 5],
) -> bool {
    let (_, filled, different) = shop_diff(prev_sigs, next_sigs);
    if different == 0 && filled == 0 {
        return true;
    }
    let Some(prev_units) = prev_units else {
        return false;
    };
    if filled > 0 {
        return false;
    }
    let mut same_ids = 0usize;
    let mut prev_named = 0usize;
    for i in 0..5 {
        if prev_units[i].is_some() {
            prev_named += 1;
        }
        if next_sigs[i].occupied {
            match (prev_units[i].as_deref(), next_units[i].as_deref()) {
                (Some(a), Some(b)) if a == b => same_ids += 1,
                (Some(_), Some(_)) => return false,
                _ => (),
            }
        }
    }
    same_ids >= 3 || (prev_named > 0 && prev_named < 3 && same_ids == prev_named)
}

fn pause_missed_spend(
    before_hud: Option<HudRead>,
    after_hud: Option<HudRead>,
    before_shop: Option<&[Slot; 5]>,
    after_shop: Option<&[Slot; 5]>,
    same_round: bool,
) -> bool {
    if let (Some(before), Some(after)) = (before_hud, after_hud) {
        let dgold = i64::from(after.gold) - i64::from(before.gold);
        let dxp = after.total_xp() as i64 - before.total_xp() as i64;
        if dgold < 0 || after.level < before.level {
            return true;
        }
        if dxp > 0 && (same_round || dxp != 2) {
            return true;
        }
        if dgold > 0 && dxp == 0 && same_round {
            return true;
        }
    }
    if same_round {
        if let (Some(before), Some(after)) = (before_shop, after_shop) {
            let (_, filled, different) = shop_diff(before, after);
            if different >= 2 || filled >= 2 {
                return true;
            }
        }
    }
    false
}

/// Resolves five shop card OCR names to unique catalog champion ids, matching
/// `shop_ids`: no match or two ids for one name (e.g. Akali) returns `None`.
pub(super) fn resolve_shop_units(
    catalog: Option<&Catalog>,
    names: &[Option<String>; 5],
) -> [Option<String>; 5] {
    let Some(catalog) = catalog else {
        return std::array::from_fn(|_| None);
    };
    if names.iter().all(Option::is_none) {
        return std::array::from_fn(|_| None);
    }
    let roster = catalog
        .assets
        .champions
        .iter()
        .filter(|(id, _)| catalog.shop_champion(id))
        .map(|(id, asset)| (id.as_str(), asset.name.as_str()))
        .collect::<Vec<_>>();
    std::array::from_fn(|i| {
        let ids = super::offered_ids(&roster, names[i].as_deref()?);
        (ids.len() == 1).then(|| ids[0].to_owned())
    })
}

#[cfg(test)]
pub(super) fn resolve_shop_unit(catalog: Option<&Catalog>, name: Option<&str>) -> Option<String> {
    let names = [name.map(str::to_owned), None, None, None, None];
    resolve_shop_units(catalog, &names)[0].clone()
}

fn names_compatible(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(x), Some(y)) => x == y,
        _ => true,
    }
}

impl Recorder {
    pub(super) fn sync_match(
        &mut self,
        account: Option<&str>,
        match_id: Option<&str>,
        started_at: u64,
    ) -> Vec<Output> {
        let is_new = self.match_id.is_some()
            || (self.started_at != 0 && started_at != 0 && self.started_at != started_at);
        let switch = if !is_new {
            false
        } else {
            match (self.match_id.as_deref(), match_id) {
                (Some(a), Some(b)) => a != b,
                (Some(_), None) => true,
                // UUID arriving for the active fallback-start match keeps recording.
                (None, Some(_)) => false,
                (None, None) => {
                    self.started_at != 0 && started_at != 0 && self.started_at != started_at
                }
            }
        };
        let mut out = Vec::new();
        if switch {
            out.extend(self.end_game(false));
        }
        // Pin account when the game is first seen; never overwrite mid-game on account switch.
        if self.account.is_none() {
            if let Some(acc) = account.map(str::trim).filter(|s| !s.is_empty()) {
                self.account = Some(acc.to_owned());
            }
        }
        if self.match_id.is_none() {
            if let Some(id) = match_id {
                self.match_id = Some(id.to_owned());
            }
        }
        if started_at != 0 && (self.started_at == 0 || switch || self.match_id.is_some()) {
            if self.started_at == 0 || switch {
                self.started_at = started_at;
            } else if self.match_id.as_deref() == match_id {
                self.started_at = started_at;
            }
        }
        out
    }

    pub(super) fn enter_scouting(&mut self, at_ms: u64) {
        if self.eliminated {
            return;
        }
        self.view_uncertain = true;
        self.pause(at_ms);
    }

    pub(super) fn confirm_own_view(&mut self) {
        if !self.eliminated {
            self.view_uncertain = false;
        }
    }

    pub(super) fn matches_eog(&self, approx_start_ms: Option<u64>, saved_at_ms: u64) -> bool {
        if self.eliminated || (self.current.is_none() && self.closing.is_none()) {
            return false;
        }
        if self.started_at == 0 {
            return false;
        }
        match approx_start_ms {
            Some(approx) => (i128::from(approx) - i128::from(self.started_at)).abs() <= EOG_MATCH_MS,
            None => saved_at_ms >= self.started_at,
        }
    }

    /// Marks the player as eliminated and flushes all recorded rounds.
    /// Subsequent frames for this match are ignored so spectator HUD never overwrites own state.
    pub(super) fn eliminate(&mut self) -> Vec<Output> {
        if self.eliminated {
            return Vec::new();
        }
        let account = self.account.clone();
        let match_id = self.match_id.clone();
        let started_at = self.started_at;
        let out = self.end_game(false);
        self.account = account;
        self.match_id = match_id;
        self.started_at = started_at;
        self.eliminated = true;
        out
    }

    pub(super) fn pause(&mut self, at_ms: u64) {
        self.prev_raw_hud = None;
        self.boundary_reads.clear();
        self.boundary_since = None;
        if self.paused_since.is_none() {
            self.paused_since = Some(at_ms);
            self.pause_snapshot = Some((
                self.last_settled_hud,
                self.last_shop_sigs,
                self.current.as_ref().map(|round| round.label),
            ));
        }
    }

    pub(super) fn bought(&mut self, at_ms: u64, unit_id: Option<String>) {
        if self.eliminated || self.view_uncertain {
            return;
        }
        self.prune_buy_buffers(at_ms);
        // Deduplicate against a visual buy that was already committed with Action::Buy.
        if let Some(pos) = self.recent_matched_names.iter().position(|(at, prev_id, from_log)| {
            !*from_log
                && at_ms.saturating_sub(*at) <= BUY_MATCH_MS
                && names_compatible(prev_id.as_deref(), unit_id.as_deref())
        }) {
            let (_, prev_id, _) = self.recent_matched_names.remove(pos).unwrap();
            if prev_id.is_none() {
                if let Some(id) = unit_id {
                    self.fill_unnamed_buy(at_ms, id);
                }
            }
            return;
        }
        // Merge into an unconsumed visual buy waiting for Action::Buy.
        if let Some(entry) = self.pending_names.iter_mut().find(|entry| {
            !entry.from_log
                && at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS
                && names_compatible(entry.id.as_deref(), unit_id.as_deref())
        }) {
            if entry.id.is_none() {
                entry.id = unit_id;
            }
            entry.from_log = true;
            return;
        }
        // If Action::Buy already released without a name (e.g. covered log-only buy), fill it.
        if let Some(id) = unit_id.clone() {
            if self.fill_unnamed_buy(at_ms, id) {
                self.recent_matched_names
                    .push_back((at_ms, unit_id, true));
                return;
            }
        }
        self.pending_names.push_back(PendingName {
            at_ms,
            round: self.current.as_ref().map(|r| r.label),
            id: unit_id,
            from_log: true,
        });
    }

    pub(super) fn observe(&mut self, frame: Frame, units: [Option<String>; 5]) -> Vec<Output> {
        let mut out = Vec::new();
        if self.eliminated {
            return out;
        }
        self.prune_buy_buffers(frame.at_ms);
        out.extend(self.flush_closing_if_due(frame.at_ms));
        self.last_has_pending = frame.has_pending;

        if frame.paused || self.view_uncertain {
            self.pause(frame.at_ms);
            return out;
        }

        let cur_label = self.current.as_ref().map(|cur| cur.label);
        let round_changed = matches!((cur_label, frame.round), (Some(old), Some(new)) if old != new);
        let raw_disagrees = matches!((cur_label, frame.raw_round), (Some(old), Some(raw)) if raw != old);
        let raw_returned_to_cur =
            !self.boundary_reads.is_empty() && cur_label.is_some() && frame.raw_round == cur_label;

        if round_changed {
            // Confirming a new round ends the boundary hold; keep `prev` in `closing` while
            // applying this frame's actions so actions from both sides of the cutoff land cleanly.
            let new_label = frame.round.unwrap();
            let held = std::mem::take(&mut self.boundary_reads);
            self.boundary_since = None;
            let ambig_dropped = held
                .iter()
                .any(|(hf, _)| hf.raw_round.is_none() && (hf.hud.is_some() || hf.shop.is_some()));
            out.extend(self.switch_round(new_label, frame.at_ms, frame.round_split, ambig_dropped));
            self.apply_actions(&frame);
            if frame.round_split {
                if let Some((closing, _)) = self.closing.take() {
                    let unresolved = self
                        .pending_names
                        .iter()
                        .any(|p| p.round == Some(closing.label));
                    self.pending_names
                        .retain(|p| p.round != Some(closing.label));
                    out.push(self.make_output(Some(closing.finish(unresolved)), None));
                }
            }
            for (hf, hu) in held {
                if hf.raw_round == Some(new_label) {
                    self.apply_frame_state(hf, hu);
                }
            }
            self.apply_frame_state(frame, units);
            return out;
        }

        // Actions carry their own capture-time round, so process them before any boundary hold.
        self.apply_actions(&frame);

        if raw_returned_to_cur {
            // Raw flicker reverted back to the current round: discard held transition reads.
            self.boundary_reads.clear();
            self.boundary_since = None;
            self.apply_frame_state(frame, units);
            return out;
        }

        if raw_disagrees || (!self.boundary_reads.is_empty() && frame.raw_round.is_none()) {
            let since = *self.boundary_since.get_or_insert(frame.at_ms);
            if frame.at_ms.saturating_sub(since) >= BOUNDARY_HOLD_MS
                || self.boundary_reads.len() >= MAX_BOUNDARY_READS
            {
                self.boundary_reads.clear();
                self.boundary_since = None;
                self.prev_raw_hud = None;
                if let Some(current) = self.current.as_mut() {
                    current.data.partial = true;
                }
                return out;
            }
            let held_frame = Frame {
                timed_actions: Vec::new(),
                uncertain_round: None,
                uncertain_ambiguous: false,
                round_split: false,
                ..frame
            };
            self.boundary_reads.push((held_frame, units));
            return out;
        }

        self.apply_frame_state(frame, units);
        out
    }

    fn switch_round(
        &mut self,
        new_label: (u8, u8),
        at_ms: u64,
        round_split: bool,
        ambig_dropped: bool,
    ) -> Vec<Output> {
        let mut out = Vec::new();
        self.prev_raw_hud = None;
        let prev_label = self.current.as_ref().unwrap().label;
        let mut prev = self.current.take().unwrap();
        if round_split {
            prev.data.partial = true;
        }
        let revert_rise = prev
            .suspicious_rise
            .as_ref()
            .is_some_and(|rise| at_ms.saturating_sub(rise.at_ms) <= PRE_BOUNDARY_MS);
        if revert_rise {
            prev.revert_pre_boundary = true;
            if let Some(rise) = &prev.suspicious_rise {
                self.prev_round_hud = Some(rise.before_hud);
                if prev.shop_after_rise {
                    self.last_shop_sigs = rise.last_sigs_before;
                    self.last_shop_units.clone_from(&rise.last_units_before);
                }
            }
        } else {
            self.prev_round_hud = prev.last_hud;
        }
        self.prev_round_hud_until = self
            .prev_round_hud
            .map(|_| at_ms.saturating_add(BOUNDARY_HUD_HOLD_MS));
        // Always park in `closing` first; caller force-flushes split rounds after applying actions.
        out.extend(self.park_closing(prev, at_ms, false));
        let mut next = OpenRound::new(new_label);
        if round_skipped(prev_label, new_label) {
            self.missing_round = true;
            next.data.partial = true;
        }
        if round_split || ambig_dropped {
            next.data.partial = true;
        }
        self.current = Some(next);
        out
    }

    fn apply_actions(&mut self, frame: &Frame) {
        if frame.round_split {
            if let Some((closing, _)) = self.closing.as_mut() {
                closing.data.partial = true;
            }
            if let Some(current) = self.current.as_mut() {
                current.data.partial = true;
            }
        }
        if frame.uncertain_ambiguous {
            self.mark_neighbours_partial();
        } else if let Some(label) = frame.uncertain_round {
            if let Some(target) = self.round_mut(Some(label)) {
                target.data.partial = true;
            }
        }
        if frame.timed_actions.is_empty() {
            return;
        }
        // Track rolls per round within this batch so a burst marks partial without penalizing split rounds.
        let mut rolls_per_round: Vec<((u8, u8), u32)> = Vec::new();
        for &(action_round, action) in &frame.timed_actions {
            let ambiguous = action_round.is_none();
            if ambiguous {
                self.mark_neighbours_partial();
            }
            let target_label = action_round.or(frame.round).or_else(|| self.current.as_ref().map(|r| r.label));
            let Some(label) = target_label else {
                continue;
            };
            // Only attribute actions if that round exists.
            if !self.has_round(label) {
                continue;
            }
            match action {
                Action::Roll => {
                    let count = if let Some((_, c)) = rolls_per_round.iter_mut().find(|(r, _)| *r == label) {
                        *c += 1;
                        *c
                    } else {
                        rolls_per_round.push((label, 1));
                        1
                    };
                    if let Some(target) = self.round_mut(Some(label)) {
                        target.data.rolls = target.data.rolls.saturating_add(1);
                        if let Some(rise) = target.suspicious_rise.as_mut() {
                            rise.spend_after_hud = true;
                        }
                        if count == 1 {
                            if target
                                .unmatched_shop_change_at
                                .is_some_and(|t| frame.at_ms.saturating_sub(t) <= ROLL_SHOP_WINDOW_MS)
                            {
                                target.unmatched_shop_change_at = None;
                                target.paid_shop_started = true;
                            } else {
                                if target.unmatched_rolls > 0 {
                                    target.data.partial = true;
                                }
                                target.unmatched_rolls = target.unmatched_rolls.saturating_add(1);
                            }
                        } else {
                            // Multiple rolls in one capture skip intermediate shops.
                            target.data.partial = true;
                            if target
                                .unmatched_shop_change_at
                                .is_some_and(|t| frame.at_ms.saturating_sub(t) <= ROLL_SHOP_WINDOW_MS)
                            {
                                target.unmatched_shop_change_at = None;
                                target.paid_shop_started = true;
                            } else {
                                target.unmatched_rolls = 1;
                            }
                        }
                    }
                }
                Action::Lvl => {
                    if let Some(target) = self.round_mut(Some(label)) {
                        target.data.xp_buys = target.data.xp_buys.saturating_add(1);
                        if let Some(rise) = target.suspicious_rise.as_mut() {
                            rise.spend_after_hud = true;
                        }
                    }
                }
                Action::Buy => {
                    let matched_name = self.take_pending_name_for(label);
                    let mut push_unnamed = false;
                    if let Some(target) = self.round_mut(Some(label)) {
                        target.data.buys = target.data.buys.saturating_add(1);
                        if let Some(rise) = target.suspicious_rise.as_mut() {
                            rise.spend_after_hud = true;
                        }
                        match matched_name {
                            Some(Some(id)) if target.data.bought.len() < target.data.buys as usize => {
                                target.data.bought.push(id);
                            }
                            _ => {
                                push_unnamed = true;
                            }
                        }
                    }
                    if push_unnamed {
                        self.unnamed_buys.push_back((frame.at_ms, label));
                    }
                }
                Action::Sell => {
                    if let Some(target) = self.round_mut(Some(label)) {
                        target.data.sells = target.data.sells.saturating_add(1);
                        // A Sell explains a gold-only rise (not a +2 passive XP rise).
                        if target.suspicious_rise.as_ref().is_some_and(|rise| !rise.had_xp_gain) {
                            target.suspicious_rise = None;
                            target.shop_after_rise = false;
                        }
                    }
                }
            }
        }
    }

    fn apply_frame_state(&mut self, frame: Frame, units: [Option<String>; 5]) {
        // Settle HUD (two consecutive identical own-view reads).
        let raw_settled_hud = match frame.hud {
            Some(hud) => {
                let same = self.prev_raw_hud == Some(hud);
                self.prev_raw_hud = Some(hud);
                same.then_some(hud)
            }
            None => {
                self.prev_raw_hud = None;
                None
            }
        };

        // Never inherit the previous round's exact HUD right after a boundary.
        let settled_hud = match raw_settled_hud {
            Some(hud) => {
                let still_old = self.prev_round_hud == Some(hud)
                    && self
                        .prev_round_hud_until
                        .is_some_and(|until| frame.at_ms < until);
                if still_old {
                    None
                } else {
                    if self.prev_round_hud.is_some() {
                        self.prev_round_hud = None;
                        self.prev_round_hud_until = None;
                    }
                    Some(hud)
                }
            }
            None => None,
        };

        let has_state = frame.hud.is_some() || frame.shop.is_some();
        let (resumed_from, pause_snap) = if has_state {
            (self.paused_since.take(), self.pause_snapshot.take())
        } else {
            (None, None)
        };
        if let Some(since) = resumed_from {
            if frame.at_ms.saturating_sub(since) >= LONG_GAME_GAP_MS {
                self.long_gap = true;
            }
        }

        // Ensure first round is opened when no round is active yet.
        if let Some(label) = frame.round {
            if self.current.is_none() {
                if is_start_round(label) {
                    self.saw_start = true;
                }
                let mut first = OpenRound::new(label);
                if !is_start_round(label) {
                    first.data.partial = true;
                }
                self.current = Some(first);
            }
        }

        // Apply pause honesty check only once we have a fresh state to compare.
        if let Some((before_hud, before_shop, before_round)) = pause_snap {
            let after_round = self.current.as_ref().map(|r| r.label);
            let same_round = before_round == after_round;
            let after_shop = frame.shop.as_ref().map(|s| &s.slots);
            let after_hud = settled_hud.or(frame.hud);
            if pause_missed_spend(
                before_hud,
                after_hud,
                before_shop.as_ref(),
                after_shop,
                same_round,
            ) {
                if let Some(current) = self.current.as_mut() {
                    current.data.partial = true;
                }
            }
        }

        // Record settled HUD on the current round and track pre-boundary unexplained rises.
        if let Some(hud) = settled_hud {
            self.last_settled_hud = Some(hud);
            if let Some(current) = self.current.as_mut() {
                if let Some(prev) = current.last_hud {
                    let dgold = i64::from(hud.gold) - i64::from(prev.gold);
                    let dxp = hud.total_xp() as i64 - prev.total_xp() as i64;
                    let unexplained_rise =
                        (dgold > 0 && dxp == 0) || (dgold >= 0 && dxp == 2);
                    if unexplained_rise {
                        let recent_snap = current.prev_shop_snapshot.as_ref().filter(|snap| {
                            frame.at_ms.saturating_sub(snap.at_ms) <= ROLL_SHOP_WINDOW_MS
                        });
                        if current.suspicious_rise.is_none() {
                            let (shop_count_before, pending_shop_before, last_sigs_before, last_units_before) =
                                match recent_snap {
                                    Some(snap) => (
                                        snap.shop_count_before,
                                        snap.pending_before.clone(),
                                        snap.last_sigs_before,
                                        snap.last_units_before.clone(),
                                    ),
                                    None => (
                                        current.data.shops.len(),
                                        current.pending_shop.clone(),
                                        self.last_shop_sigs,
                                        self.last_shop_units.clone(),
                                    ),
                                };
                            let shop_after = recent_snap.is_some();
                            current.suspicious_rise = Some(RiseSnapshot {
                                at_ms: frame.at_ms,
                                before_hud: prev,
                                before_end_gold: current.data.end_gold,
                                before_level: current.data.level,
                                shop_count_before,
                                pending_shop_before,
                                last_sigs_before,
                                last_units_before,
                                had_xp_gain: dxp == 2,
                                spend_after_hud: false,
                            });
                            if shop_after {
                                current.shop_after_rise = true;
                            }
                        } else if dxp == 2 {
                            if let Some(rise) = current.suspicious_rise.as_mut() {
                                rise.had_xp_gain = true;
                            }
                        }
                    } else if dgold < 0 || dxp >= 4 {
                        // A normal spend after an earlier rise means that rise was mid-round (e.g. loot orb), not boundary income.
                        current.suspicious_rise = None;
                        current.shop_after_rise = false;
                    }
                }
                if current.data.start_gold.is_none() {
                    current.data.start_gold = Some(hud.gold);
                }
                current.data.end_gold = Some(hud.gold);
                current.data.level = Some(hud.level);
                current.last_hud = Some(hud);
            }
        }

        // Track shops and visual emptied-slot buys. Never fall back to last_settled_hud for shop level.
        if let Some(shop) = frame.shop {
            let level = frame.hud.map(|hud| hud.level);
            self.observe_visual_buy(frame.at_ms, &shop.slots, frame.hud);
            self.observe_shop(frame.at_ms, level, shop.slots, units, frame.hud);
            self.last_visual_shop = Some((
                frame.at_ms,
                shop.slots,
                self.current_shop_units(&shop.slots),
                frame.hud,
            ));
        }
    }

    /// `tail_verified` must only be `true` when real evidence verifies the last own round
    /// was the player's last alive round. Process exit alone never proves it.
    pub(super) fn end_game(&mut self, tail_verified: bool) -> Vec<Output> {
        let mut out = Vec::new();
        let has_pending_names = !self.pending_names.is_empty();
        if let Some((closing, _)) = self.closing.take() {
            let unresolved = self
                .pending_names
                .iter()
                .any(|p| p.round == Some(closing.label));
            out.push(self.make_output(Some(closing.finish(unresolved)), None));
        }
        if let Some(current) = self.current.take() {
            let unresolved = self.last_has_pending || has_pending_names;
            let complete = self.saw_start
                && !self.long_gap
                && !self.missing_round
                && !self.view_uncertain
                && tail_verified;
            out.push(self.make_output(Some(current.finish(unresolved)), Some(complete)));
        } else if self.saw_start {
            let complete = !self.long_gap && !self.missing_round && !self.view_uncertain && tail_verified;
            out.push(self.make_output(None, Some(complete)));
        }
        *self = Self::default();
        out
    }

    fn make_output(&self, round: Option<TrackRound>, finished_complete: Option<bool>) -> Output {
        Output {
            account: self.account.clone(),
            match_id: self.match_id.clone(),
            started_at: self.started_at,
            round,
            finished_complete,
        }
    }

    fn park_closing(&mut self, prev: OpenRound, at_ms: u64, force_flush: bool) -> Vec<Output> {
        let mut out = Vec::new();
        if let Some((older, _)) = self.closing.take() {
            let unresolved = self
                .pending_names
                .iter()
                .any(|p| p.round == Some(older.label));
            out.push(self.make_output(Some(older.finish(unresolved)), None));
        }
        if force_flush {
            let unresolved = self
                .pending_names
                .iter()
                .any(|p| p.round == Some(prev.label));
            out.push(self.make_output(Some(prev.finish(unresolved)), None));
        } else {
            self.closing = Some((prev, at_ms + CLOSING_HOLD_MS));
        }
        out
    }

    fn flush_closing_if_due(&mut self, at_ms: u64) -> Vec<Output> {
        if self.closing.as_ref().is_some_and(|(_, due)| at_ms >= *due) {
            let (closing, _) = self.closing.take().unwrap();
            let unresolved = self
                .pending_names
                .iter()
                .any(|p| p.round == Some(closing.label));
            self.pending_names
                .retain(|p| p.round != Some(closing.label));
            return vec![self.make_output(Some(closing.finish(unresolved)), None)];
        }
        Vec::new()
    }

    fn has_round(&self, label: (u8, u8)) -> bool {
        self.closing.as_ref().is_some_and(|(r, _)| r.label == label)
            || self.current.as_ref().is_some_and(|r| r.label == label)
    }

    fn mark_neighbours_partial(&mut self) {
        if let Some((closing, _)) = self.closing.as_mut() {
            closing.data.partial = true;
        }
        if let Some(current) = self.current.as_mut() {
            current.data.partial = true;
        }
    }

    fn round_mut(&mut self, label: Option<(u8, u8)>) -> Option<&mut OpenRound> {
        if let Some(label) = label {
            if self.closing.as_ref().is_some_and(|(r, _)| r.label == label) {
                return self.closing.as_mut().map(|(r, _)| r);
            }
            if self.current.as_ref().is_some_and(|r| r.label == label) {
                return self.current.as_mut();
            }
        }
        self.current.as_mut()
    }

    fn take_pending_name_for(&mut self, label: (u8, u8)) -> Option<Option<String>> {
        let pos = self
            .pending_names
            .iter()
            .position(|entry| entry.round == Some(label) || entry.round.is_none())?;
        let entry = self.pending_names.remove(pos).unwrap();
        self.recent_matched_names
            .push_back((entry.at_ms, entry.id.clone(), entry.from_log));
        Some(entry.id)
    }

    fn fill_unnamed_buy(&mut self, at_ms: u64, id: String) -> bool {
        let Some(pos) = self
            .unnamed_buys
            .iter()
            .position(|(buy_at, _)| at_ms.saturating_sub(*buy_at) <= BUY_MATCH_MS)
        else {
            return false;
        };
        let (_, label) = self.unnamed_buys.remove(pos).unwrap();
        if let Some(round) = self.round_mut(Some(label)) {
            if round.data.bought.len() < round.data.buys as usize {
                round.data.bought.push(id);
                return true;
            }
        }
        false
    }

    fn current_shop_units(&self, slots: &[Slot; 5]) -> [Option<String>; 5] {
        if let Some(pending) = self.current.as_ref().and_then(|r| r.pending_shop.as_ref()) {
            if pending.slots == *slots {
                return pending.units.clone();
            }
        }
        std::array::from_fn(|_| None)
    }

    fn observe_visual_buy(
        &mut self,
        at_ms: u64,
        next_slots: &[Slot; 5],
        next_hud: Option<HudRead>,
    ) {
        let Some((_, prev_slots, prev_units, prev_hud)) = &self.last_visual_shop else {
            return;
        };
        let (emptied, filled, different) = shop_diff(prev_slots, next_slots);
        if emptied != 1 || filled != 0 || different != 0 {
            return;
        }
        let (Some(before), Some(after)) = (prev_hud, next_hud) else {
            return;
        };
        let dgold = i64::from(after.gold) - i64::from(before.gold);
        let dxp = after.total_xp() as i64 - before.total_xp() as i64;
        if dxp != 0 || !(-5..=-1).contains(&dgold) {
            return;
        }
        let Some(slot_idx) = (0..5).find(|&i| prev_slots[i].occupied && !next_slots[i].occupied) else {
            return;
        };
        let id = prev_units[slot_idx].clone();
        // Deduplicate against a log buy that already committed with Action::Buy.
        if let Some(pos) = self.recent_matched_names.iter().position(|(logged_at, logged_id, from_log)| {
            *from_log
                && at_ms.saturating_sub(*logged_at) <= BUY_MATCH_MS
                && names_compatible(logged_id.as_deref(), id.as_deref())
        }) {
            let (_, logged_id, _) = self.recent_matched_names.remove(pos).unwrap();
            if logged_id.is_none() {
                if let Some(unit_id) = id {
                    self.fill_unnamed_buy(at_ms, unit_id);
                }
            }
            return;
        }
        // Merge into an unconsumed log buy waiting for Action::Buy.
        if let Some(entry) = self.pending_names.iter_mut().find(|entry| {
            entry.from_log
                && at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS
                && names_compatible(entry.id.as_deref(), id.as_deref())
        }) {
            if entry.id.is_none() {
                entry.id = id;
            }
            return;
        }
        // If Action::Buy already released without a name on this frame, fill it immediately.
        if let Some(unit_id) = id.clone() {
            if self.fill_unnamed_buy(at_ms, unit_id) {
                self.recent_matched_names
                    .push_back((at_ms, id, false));
                return;
            }
        }
        let round = self.current.as_ref().map(|r| r.label);
        self.pending_names.push_back(PendingName {
            at_ms,
            round,
            id,
            from_log: false,
        });
    }

    fn observe_shop(
        &mut self,
        at_ms: u64,
        level: Option<u8>,
        slots: [Slot; 5],
        units: [Option<String>; 5],
        hud: Option<HudRead>,
    ) {
        let Some(current) = self.current.as_mut() else {
            return;
        };
        let gold_dropped = match (current.last_hud, hud) {
            (Some(before), Some(after)) => after.gold < before.gold,
            _ => false,
        };
        match current.pending_shop.as_mut() {
            Some(pending) => {
                let (_, filled, different) = shop_diff(&pending.slots, &slots);
                let new_filled = (0..5)
                    .filter(|&i| !pending.seen_occupied[i] && slots[i].occupied)
                    .count();
                let roll_forced = current.unmatched_rolls > 0;
                let visual_new = different >= 2
                    || (new_filled >= 2 && gold_dropped)
                    || (filled >= 2 && gold_dropped);
                if roll_forced || visual_new {
                    current.prev_shop_snapshot = Some(PrevShopSnapshot {
                        at_ms,
                        shop_count_before: current.data.shops.len(),
                        pending_before: Some(pending.clone()),
                        last_sigs_before: self.last_shop_sigs,
                        last_units_before: self.last_shop_units.clone(),
                    });
                    if current.suspicious_rise.is_some() && !roll_forced {
                        current.shop_after_rise = true;
                    }
                    current.commit_shop();
                    current.pending_shop = Some(PendingShop::from_read(level, slots, units.clone()));
                    self.last_shop_sigs = Some(slots);
                    self.last_shop_units = Some(units);
                    if roll_forced {
                        current.unmatched_rolls -= 1;
                        current.paid_shop_started = true;
                    } else {
                        current.unmatched_shop_change_at = Some(at_ms);
                    }
                } else {
                    if pending.level.is_none() {
                        pending.level = level;
                    }
                    for i in 0..5 {
                        if slots[i].occupied {
                            if !pending.seen_occupied[i] {
                                pending.seen_occupied[i] = true;
                                pending.slots[i] = slots[i];
                            }
                            if pending.slots[i] == slots[i]
                                && pending.units[i].is_none()
                                && units[i].is_some()
                            {
                                pending.units[i].clone_from(&units[i]);
                            }
                        }
                    }
                    // If frame 1 of a new round had no OCR names yet, re-check locked carry once names arrive.
                    if !pending.locked_carry
                        && current.data.shops.is_empty()
                        && !current.paid_shop_started
                        && !current.shop_after_rise
                    {
                        let locked = current.carry_from.as_ref().is_some_and(|(sigs, units)| {
                            matches_locked_carry(sigs, units.as_ref(), &pending.slots, &pending.units)
                        });
                        if locked {
                            pending.locked_carry = true;
                        } else if pending.units.iter().any(Option::is_some) {
                            current.carry_from = None;
                            self.last_shop_sigs = Some(pending.slots);
                            self.last_shop_units = Some(pending.units.clone());
                        }
                    } else if !pending.locked_carry {
                        self.last_shop_sigs = Some(pending.slots);
                        self.last_shop_units = Some(pending.units.clone());
                    }
                }
            }
            None => {
                // Keep a locked shop carried from the previous round from counting twice,
                // unless a confirmed roll already requested a new shop.
                let roll_forced = current.unmatched_rolls > 0;
                let locked = !roll_forced
                    && self.last_shop_sigs.as_ref().is_some_and(|prev_sigs| {
                        matches_locked_carry(
                            prev_sigs,
                            self.last_shop_units.as_ref(),
                            &slots,
                            &units,
                        )
                    });
                let mut shop = PendingShop::from_read(level, slots, units.clone());
                shop.locked_carry = locked;
                // The re-check on later frames must not compare this shop with itself.
                current.carry_from = self
                    .last_shop_sigs
                    .filter(|_| !locked && !roll_forced)
                    .map(|sigs| (sigs, self.last_shop_units.clone()));
                current.pending_shop = Some(shop);
                if roll_forced {
                    current.unmatched_rolls -= 1;
                    current.paid_shop_started = true;
                }
                if !locked && (units.iter().any(Option::is_some) || self.last_shop_units.is_none()) {
                    self.last_shop_sigs = Some(slots);
                    self.last_shop_units = Some(units);
                }
            }
        }
    }

    fn prune_buy_buffers(&mut self, at_ms: u64) {
        let mut expired_log_rounds = Vec::new();
        self.pending_names.retain(|entry| {
            let keep = at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS;
            if !keep && entry.from_log {
                if let Some(label) = entry.round {
                    expired_log_rounds.push(label);
                }
            }
            keep
        });
        for label in expired_log_rounds {
            if let Some(round) = self.round_mut(Some(label)) {
                round.data.partial = true;
            }
        }
        self.unnamed_buys
            .retain(|(buy_at, _)| at_ms.saturating_sub(*buy_at) <= BUY_MATCH_MS);
        self.recent_matched_names
            .retain(|(matched_at, _, _)| at_ms.saturating_sub(*matched_at) <= BUY_MATCH_MS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn slot(sig: u64) -> Slot {
        Slot {
            occupied: sig != 0,
            signature: sig,
        }
    }

    fn slots(sigs: [u64; 5]) -> [Slot; 5] {
        sigs.map(slot)
    }

    fn names(list: [&str; 5]) -> [Option<String>; 5] {
        list.map(|name| (!name.is_empty()).then(|| name.to_owned()))
    }

    fn hud(level: u8, xp: usize, goal: usize, gold: u16) -> HudRead {
        HudRead {
            level,
            xp,
            goal,
            gold,
        }
    }

    fn frame(
        at_ms: u64,
        round: (u8, u8),
        hud: Option<HudRead>,
        shop: Option<([u64; 5], [&str; 5])>,
        actions: Vec<Action>,
        uncertain: bool,
    ) -> (Frame, [Option<String>; 5]) {
        frame_raw(at_ms, round, round, hud, shop, actions, uncertain)
    }

    fn frame_raw(
        at_ms: u64,
        round: (u8, u8),
        raw_round: (u8, u8),
        hud: Option<HudRead>,
        shop: Option<([u64; 5], [&str; 5])>,
        actions: Vec<Action>,
        uncertain: bool,
    ) -> (Frame, [Option<String>; 5]) {
        let units = shop.map(|(_, list)| names(list)).unwrap_or_default();
        let shop = shop.map(|(sigs, list)| ShopRead {
            slots: slots(sigs),
            names: names(list),
        });
        (
            Frame {
                at_ms,
                round: Some(round),
                raw_round: Some(raw_round),
                round_split: false,
                has_pending: false,
                hud,
                shop,
                timed_actions: actions.into_iter().map(|a| (Some(round), a)).collect(),
                uncertain_round: uncertain.then_some(round),
                uncertain_ambiguous: false,
                paused: false,
            },
            units,
        )
    }

    #[test]
    fn records_free_shop_rolls_buys_xp_sells_and_last_round_gold() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        // Round 2-1: settled HUD at 20g, free shop A (Ahri fills in on read 2).
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["", "DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19"])),
            vec![],
            false,
        );
        assert!(rec.observe(f, u).is_empty());
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19"])),
            vec![],
            false,
        );
        assert!(rec.observe(f, u).is_empty());
        // Buy slot 4 (Leona, 3g) — NOT a new shop.
        let (f, u) = frame(
            300,
            (2, 1),
            Some(hud(4, 0, 10, 17)),
            Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])),
            vec![Action::Buy],
            false,
        );
        rec.observe(f, u);
        // Duplicate log purchase within 700ms does not double-push Leona.
        rec.bought(550, Some("DA_Leona19".into()));
        // Buy XP (4g) + settle at 13g.
        let (f, u) = frame(
            700,
            (2, 1),
            Some(hud(4, 4, 10, 13)),
            Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])),
            vec![Action::Lvl],
            false,
        );
        rec.observe(f, u);
        // Sell (3g) -> 16g.
        let (f, u) = frame(
            900,
            (2, 1),
            Some(hud(4, 4, 10, 16)),
            Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])),
            vec![Action::Sell],
            false,
        );
        rec.observe(f, u);
        // Roll (2g) -> new shop B, still level 4.
        let (f, u) = frame(
            1100,
            (2, 1),
            Some(hud(4, 4, 10, 14)),
            Some(([6, 7, 8, 9, 10], ["DA_Jinx19", "DA_Vi19", "", "DA_Zoe19", "DA_Zac19"])),
            vec![Action::Roll],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            1220,
            (2, 1),
            Some(hud(4, 4, 10, 14)),
            Some(([6, 7, 8, 9, 10], ["DA_Jinx19", "DA_Vi19", "", "DA_Zoe19", "DA_Zac19"])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Advance to round 2-2 -> park 2-1, flush after closing hold.
        let (f, u) = frame(
            2000,
            (2, 2),
            Some(hud(5, 0, 20, 26)),
            Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            2120,
            (2, 2),
            Some(hud(5, 0, 20, 26)),
            Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            3000,
            (2, 2),
            Some(hud(5, 0, 20, 26)),
            Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])),
            vec![],
            false,
        );
        let emitted = rec.observe(f, u);
        assert_eq!(emitted.len(), 1);
        let r = emitted[0].round.as_ref().unwrap();
        assert_eq!(r.round, "2-1");
        assert_eq!(r.level, Some(4));
        assert_eq!(r.start_gold, Some(20));
        assert_eq!(r.end_gold, Some(14));
        assert_eq!(r.rolls, 1);
        assert_eq!(r.xp_buys, 1);
        assert_eq!(r.buys, 1);
        assert_eq!(r.sells, 1);
        assert_eq!(r.bought, ["DA_Leona19"]);
        assert_eq!(r.shops.len(), 2);
        assert_eq!(r.shops[0].units[0].as_deref(), Some("DA_19_Ahri"));
        assert_eq!(r.shops[0].units[4].as_deref(), Some("DA_Leona19"));
        assert_eq!(r.shops[1].level, Some(4));
        assert!(r.shops[1].units[2].is_none());
        assert!(!r.partial);

        // Verified end marks complete; unverified process exit keeps complete false.
        let ended = rec.end_game(true);
        assert_eq!(ended.len(), 1);
        assert_eq!(ended[0].finished_complete, Some(true));
        let last = ended[0].round.as_ref().unwrap();
        assert_eq!(last.round, "2-2");
        assert_eq!(last.end_gold, Some(26));
    }

    #[test]
    fn quiet_normal_round_stays_non_partial_with_exact_gold() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Normal transition to 2-2 with income and new free shop.
        let (f, u) = frame_raw(
            5_000,
            (2, 1),
            (2, 2),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame_raw(
            5_120,
            (2, 2),
            (2, 2),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r21.start_gold, Some(20));
        assert_eq!(r21.end_gold, Some(20));
        assert_eq!(r21.shops.len(), 1);
        assert!(!r21.partial);
        assert_eq!(r22.start_gold, Some(26));
        assert_eq!(r22.end_gold, Some(26));
        assert_eq!(r22.shops.len(), 1);
        assert!(!r22.partial);
        assert_eq!(ended[1].finished_complete, Some(false));
    }

    #[test]
    fn boundary_income_before_label_and_label_before_income() {
        // Case A: income and free shop arrive BEFORE the label changes at all.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Income (+6g, +2 XP) and new free shop B arrive while label is still 2-1.
        let (f, u) = frame(
            1_000,
            (2, 1),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            1_120,
            (2, 1),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Label confirms 2-2 shortly afterwards.
        let (f, u) = frame(
            1_400,
            (2, 2),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            1_520,
            (2, 2),
            Some(hud(4, 2, 10, 26)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r21.end_gold, Some(20), "income before label must not overwrite old end_gold");
        assert_eq!(r21.shops.len(), 1);
        assert_eq!(r21.shops[0].units[0].as_deref(), Some("DA_Lux19"));
        assert!(!r21.partial);
        assert_eq!(r22.start_gold, Some(26));
        assert_eq!(r22.shops.len(), 1, "new free shop must not be dropped as locked carry");
        assert_eq!(r22.shops[0].units[0].as_deref(), Some("DA_Ekko19"));

        // Case B: label changes BEFORE income arrives — old balance must NOT leak into 2-2.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Raw label flips to 2-2, then confirms 2-2 while HUD still shows 2-1's 20g.
        let (f, u) = frame_raw(
            500,
            (2, 1),
            (2, 2),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame_raw(
            620,
            (2, 2),
            (2, 2),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        assert_eq!(ended[0].round.as_ref().unwrap().end_gold, Some(20));
        assert_eq!(ended[1].round.as_ref().unwrap().start_gold, None);
        assert_eq!(ended[1].round.as_ref().unwrap().end_gold, None);
    }

    #[test]
    fn crash_mid_game_and_skipped_labels_stay_incomplete() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Crash/process exit without verified tail -> complete is false.
        let ended = rec.end_game(false);
        assert_eq!(ended[0].finished_complete, Some(false));

        // Skipped round label (2-1 -> 2-3) clears complete even if tail_verified were true.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            500,
            (2, 3),
            Some(hud(5, 0, 20, 32)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(true);
        assert_eq!(ended[1].finished_complete, Some(false));
        assert!(ended[1].round.as_ref().unwrap().partial);
    }

    #[test]
    fn scouting_requires_own_view_and_elimination_stops_recording() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Enter scouting; even after 10 seconds with non-paused frames, ignore opponent HUD until own view confirmed.
        rec.enter_scouting(200);
        let (f, u) = frame(
            10_200,
            (2, 1),
            Some(hud(8, 0, 60, 77)),
            Some(([6, 7, 8, 9, 10], ["DA_Jinx19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            10_320,
            (2, 1),
            Some(hud(8, 0, 60, 77)),
            Some(([6, 7, 8, 9, 10], ["DA_Jinx19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Confirm own view -> resume cleanly.
        rec.confirm_own_view();
        let (f, u) = frame(
            10_500,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Eliminate -> flush and freeze; subsequent spectator board HUD is ignored completely.
        let flushed = rec.eliminate();
        assert_eq!(flushed.len(), 1);
        let r = flushed[0].round.as_ref().unwrap();
        assert_eq!(r.end_gold, Some(20));
        assert_eq!(r.level, Some(4));
        assert_eq!(r.shops.len(), 1);
        assert_eq!(r.shops[0].units[0].as_deref(), Some("DA_Lux19"));

        let (f, u) = frame(
            12_000,
            (2, 2),
            Some(hud(9, 0, 68, 99)),
            Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])),
            vec![Action::Roll],
            false,
        );
        assert!(rec.observe(f, u).is_empty());
        assert!(rec.end_game(true).is_empty());
    }

    #[test]
    fn round_split_marks_old_round_partial_before_flush_and_buy_name_waits_for_buy() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 7),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 7),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Named log purchase just before stage change / exit — before Action::Buy releases.
        rec.bought(400, Some("DA_Leona19".into()));
        let (mut f, u) = frame(
            500,
            (3, 1),
            Some(hud(6, 2, 36, 36)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        f.round_split = true;
        let emitted = rec.observe(f, u);
        assert_eq!(emitted.len(), 1);
        let r27 = emitted[0].round.as_ref().unwrap();
        assert_eq!(r27.round, "2-7");
        assert!(r27.partial, "force-flushed split round must be marked partial before emit");
        assert!(r27.bought.len() <= r27.buys as usize);
        assert_eq!(r27.buys, 0);
        assert!(r27.bought.is_empty());

        // Named purchase just before end_game gives buys: 0, bought: [], partial: true.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        rec.bought(100, Some("DA_Leona19".into()));
        let ended = rec.end_game(false);
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.buys, 0);
        assert!(r.bought.is_empty());
        assert!(r.partial);
    }

    #[test]
    fn roll_on_each_side_of_boundary_attributes_both_rounds_accurately() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Round advances to 2-2; one release holds a roll from 2-1 and a roll from 2-2.
        let (mut f, u) = frame(
            500,
            (2, 2),
            Some(hud(4, 2, 10, 24)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        f.timed_actions = vec![
            (Some((2, 1)), Action::Roll),
            (Some((2, 2)), Action::Roll),
        ];
        rec.observe(f, u);
        let ended = rec.end_game(false);
        assert_eq!(ended.len(), 2);
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r21.rolls, 1);
        assert_eq!(r22.rolls, 1);
        // 2-1 roll had no visible shop in 2-1 so 2-1 is partial.
        assert!(r21.partial);
    }

    #[test]
    fn shop_level_is_null_when_hud_not_read_with_shop() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // New rolled shop arrives with hud: None -> level must stay None, never 4.
        let (f, u) = frame(
            300,
            (2, 1),
            None,
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![Action::Roll],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.shops.len(), 2);
        assert_eq!(r.shops[0].level, Some(4));
        assert_eq!(r.shops[1].level, None);
    }

    #[test]
    fn account_is_pinned_at_match_start_even_after_account_switch() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Active account switches mid-game; same match keeps original pinned account.
        rec.sync_match(Some("other#euw"), Some("m1"), 1_000);
        let ended = rec.end_game(false);
        assert_eq!(ended[0].account.as_deref(), Some("ada#euw"));
    }

    #[test]
    fn paid_roll_with_one_changed_or_identical_cards_records_new_shop() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (4, 2),
            Some(hud(7, 0, 60, 50)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Roll repeats all 5 identical cards.
        let (f, u) = frame(
            300,
            (4, 2),
            Some(hud(7, 0, 60, 48)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![Action::Roll],
            false,
        );
        rec.observe(f, u);
        // Next roll changes only 1 card.
        let (f, u) = frame(
            600,
            (4, 2),
            Some(hud(7, 0, 60, 46)),
            Some(([1, 2, 3, 4, 9], ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Ekko19"])),
            vec![Action::Roll],
            false,
        );
        rec.observe(f, u);
        // Confirmed roll with no visible shop marks round partial.
        let (f, u) = frame(900, (4, 2), Some(hud(7, 0, 60, 44)), None, vec![Action::Roll], false);
        rec.observe(f, u);
        let ended = rec.end_game(false);
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.rolls, 3);
        assert_eq!(r.shops.len(), 3);
        assert!(r.partial);
    }

    #[test]
    fn locked_shop_and_drag_cover_do_not_create_false_shops_or_partial() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Drag covers cards (hud: None, shop: None, paused: false).
        let (f, u) = frame(300, (2, 1), None, None, vec![], false);
        rec.observe(f, u);
        // Uncovers with exact same shop.
        let (f, u) = frame(
            600,
            (2, 1),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Round changes to 2-2 while locked: signatures drifted after round reset, names match!
        let (f, u) = frame(
            2000,
            (2, 2),
            Some(hud(6, 2, 36, 36)),
            Some(([101, 102, 103, 104, 105], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            2120,
            (2, 2),
            Some(hud(6, 2, 36, 36)),
            Some(([101, 102, 103, 104, 105], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(true);
        assert_eq!(ended.len(), 2);
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r21.shops.len(), 1);
        assert_eq!(r22.shops.len(), 0);
        assert!(!r21.partial);
        assert!(!r22.partial);
        assert_eq!(ended[1].finished_complete, Some(true));
    }

    #[test]
    fn fast_multi_roll_uncertain_step_and_spend_during_pause_mark_partial() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (4, 2),
            Some(hud(7, 0, 60, 50)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (4, 2),
            Some(hud(7, 0, 60, 50)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Two rolls between captures: records both visible shops and marks partial.
        let (f, u) = frame(
            300,
            (4, 2),
            Some(hud(7, 0, 60, 46)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![Action::Roll, Action::Roll],
            false,
        );
        rec.observe(f, u);
        // Uncertain step keeps partial true.
        let (f, u) = frame(
            500,
            (4, 2),
            Some(hud(7, 0, 60, 42)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            true,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.rolls, 2);
        assert_eq!(r.shops.len(), 2);
        assert!(r.partial);

        // Quiet scouting pause stays clean; spend during pause marks partial.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        rec.pause(200);
        let (f, u) = frame(
            1000,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            1120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        rec.pause(2000);
        let (f, u) = frame(
            3000,
            (2, 1),
            Some(hud(4, 0, 10, 14)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(false);
        assert!(ended[0].round.as_ref().unwrap().partial);
    }

    #[test]
    fn action_attributed_to_closing_round_and_new_match_flushes_old() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Round ticks to 2-2, then buffered roll from 2-1 releases 200ms later.
        let (f, u) = frame(
            500,
            (2, 2),
            Some(hud(4, 2, 10, 25)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (mut f, u) = frame(
            700,
            (2, 2),
            Some(hud(4, 2, 10, 25)),
            Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])),
            vec![Action::Roll],
            false,
        );
        f.timed_actions = vec![(Some((2, 1)), Action::Roll)];
        rec.observe(f, u);
        // New match flushes both 2-1 and 2-2 immediately.
        let switched = rec.sync_match(Some("ada#euw"), Some("m2"), 5_000);
        assert_eq!(switched.len(), 2);
        assert_eq!(switched[0].match_id.as_deref(), Some("m1"));
        assert_eq!(switched[0].round.as_ref().unwrap().round, "2-1");
        assert_eq!(switched[0].round.as_ref().unwrap().rolls, 1);
        assert_eq!(switched[1].round.as_ref().unwrap().round, "2-2");
        assert_eq!(switched[1].round.as_ref().unwrap().rolls, 0);
    }

    #[test]
    fn resolve_shop_unit_rejects_ambiguous_or_missing_names() {
        let catalog: Catalog = serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": {
                    "DA_AkaliKDA19": {"name": "Akali"},
                    "DA_Akali_TrueDamage19": {"name": "Akali"},
                    "DA_Lux19": {"name": "Lux"}
                },
                "champion_costs": {"DA_AkaliKDA19": 4, "DA_Akali_TrueDamage19": 4, "DA_Lux19": 1},
                "traits": {"trait": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
            },
            "champion_traits": {"DA_AkaliKDA19": {"trait": 1}, "DA_Akali_TrueDamage19": {"trait": 1}, "DA_Lux19": {"trait": 1}},
            "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
        }))
        .unwrap();
        assert_eq!(
            resolve_shop_unit(Some(&catalog), Some("Lux")).as_deref(),
            Some("DA_Lux19")
        );
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Akali")), None);
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Unknown")), None);
        assert_eq!(resolve_shop_unit(Some(&catalog), None), None);
    }

    #[test]
    fn long_gap_marks_game_incomplete_and_quiet_short_pause_keeps_complete() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(
            0,
            (1, 3),
            Some(hud(3, 0, 6, 4)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        rec.pause(1_000);
        let (f, u) = frame(
            95_000,
            (1, 3),
            Some(hud(3, 0, 6, 4)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(true);
        assert_eq!(ended[0].finished_complete, Some(false));

        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let (f, u) = frame(
            0,
            (1, 3),
            Some(hud(3, 0, 6, 4)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        rec.pause(1_000);
        let (f, u) = frame(
            4_000,
            (1, 3),
            Some(hud(3, 0, 6, 4)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(true);
        assert_eq!(ended[0].finished_complete, Some(true));
        assert!(!ended[0].round.as_ref().unwrap().partial);
    }

    #[test]
    fn uuid_reconcile_keeps_current_round_and_updates_match_id() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), None, 1_000);
        let (f, u) = frame(
            0,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (2, 1),
            Some(hud(4, 0, 10, 20)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        assert!(rec.sync_match(Some("ada#euw"), Some("m-uuid"), 1_200).is_empty());
        let ended = rec.end_game(true);
        assert_eq!(ended[0].match_id.as_deref(), Some("m-uuid"));
        assert_eq!(ended[0].started_at, 1_200);
        assert_eq!(ended[0].finished_complete, Some(true));
    }

    #[test]
    fn double_up_partner_view_without_own_view_confirmation_stays_paused() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("double-1"), 1_000);
        let (f, u) = frame(
            0,
            (3, 1),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        let (f, u) = frame(
            120,
            (3, 1),
            Some(hud(6, 0, 36, 30)),
            Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])),
            vec![],
            false,
        );
        rec.observe(f, u);
        // Viewing partner triggers scouting log; no confirmation returns -> tail stays unknown.
        rec.enter_scouting(300);
        let (f, u) = frame(
            8_000,
            (3, 1),
            Some(hud(7, 4, 60, 52)),
            Some(([6, 7, 8, 9, 10], ["DA_Jinx19"; 5])),
            vec![Action::Roll],
            false,
        );
        rec.observe(f, u);
        let ended = rec.end_game(true);
        assert_eq!(ended[0].finished_complete, Some(false));
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.end_gold, Some(30));
        assert_eq!(r.level, Some(6));
        assert_eq!(r.rolls, 0);
        assert_eq!(r.shops.len(), 1);
    }
}
