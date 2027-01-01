//! Pure state machine recording own TFT gold, actions and shops per round.
//! Takes typed observations so tests need no screen, OCR or client log.
use super::super::{cheat::{Action, Slot}, plan::{canonical_unit_id, promote_stars}};
use crate::tft::{
    game_tracks::{is_start_round, round_skipped, TrackRound, TrackShop, TrackStarUp},
    model::Catalog,
};
use std::collections::{BTreeMap, VecDeque};

const BUY_MATCH_MS: u64 = 700;
/// A log buy can arrive seconds before the screen catches up after a drag or unreadable shop.
const LOG_BUY_MATCH_MS: u64 = 5_000;
/// Suppresses a real 3★ line arriving right after the third 2★ already inferred it.
const IMPLIED_3STAR_MS: u64 = 5_000;
const CLOSING_HOLD_MS: u64 = 900;
const PRE_BOUNDARY_MS: u64 = 2_500;
const BOUNDARY_HOLD_MS: u64 = 1_500;
const MAX_BOUNDARY_READS: usize = 8;
const LONG_GAME_GAP_MS: u64 = 90_000;
/// A new round can show its shop before its label and gold: wait this long before calling a roll free.
const FREE_ROLL_HOLD_MS: u64 = 1_500;
/// A merge that waited for the board to unlock comes this soon after the new round's label.
const HELD_MERGE_MS: u64 = 3_000;
const EOG_MATCH_MS: i128 = 5 * 60 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(in super::super) struct HudRead {
    pub level: u8,
    /// `None` at level 10 where the XP bar has no numbers.
    pub xp: Option<usize>,
    pub goal: Option<usize>,
    pub gold: u16,
}

impl HudRead {
    fn total_xp(self) -> Option<usize> {
        let xp = self.xp?;
        let _ = self.goal?;
        let base = super::super::tools::DATA.xp.iter()
            .find(|row| row[0] == usize::from(self.level))
            .map_or(0, |row| row[2]);
        Some(base + xp)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in super::super) struct ShopRead {
    pub slots: [Slot; 5],
    pub names: [Option<String>; 5],
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in super::super) struct RollShop {
    pub level: Option<u8>,
    pub slots: [Slot; 5],
    pub names: [Option<String>; 5],
    pub units: [Option<String>; 5],
    pub free: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in super::super) struct TimedAction {
    /// Capture-time round; `None` means ambiguous (count in neither round, mark both partial).
    pub round: Option<(u8, u8)>,
    pub action: Action,
    pub roll_shop: Option<RollShop>,
}

/// Typed observation pushed from the vision worker to the overlay loop.
#[derive(Clone, Debug)]
pub(in super::super) struct Frame {
    pub at_ms: u64,
    pub round: Option<(u8, u8)>,
    pub raw_round: Option<(u8, u8)>,
    pub round_split: bool,
    pub has_pending: bool,
    pub hud: Option<HudRead>,
    pub shop: Option<ShopRead>,
    pub timed_actions: Vec<TimedAction>,
    pub uncertain_round: Option<(u8, u8)>,
    pub uncertain_ambiguous: bool,
    pub paused: bool,
}

impl Frame {
    pub(super) fn paused() -> Self {
        Self {
            at_ms: 0, round: None, raw_round: None, round_split: false, has_pending: false,
            hud: None, shop: None, timed_actions: Vec::new(),
            uncertain_round: None, uncertain_ambiguous: false, paused: true,
        }
    }
}

/// Overlay-loop wrapper around `Recorder` that owns the monotonic clock and writes to `game_tracks`.
pub(in super::super) struct Live {
    recorder: Recorder,
    epoch: std::time::Instant,
}

impl Live {
    pub(in super::super) fn new() -> Self {
        Self { recorder: Recorder::default(), epoch: std::time::Instant::now() }
    }

    fn at_ms(&self) -> u64 { self.epoch.elapsed().as_millis() as u64 }

    fn flush(outputs: Vec<Output>) {
        for out in outputs {
            let Some(account) = out.account.as_deref() else { continue };
            crate::tft::game_tracks::record_round(
                account, out.match_id.as_deref(), out.started_at, out.round, out.finished_complete,
            );
        }
    }

    pub(in super::super) fn sync_match(&mut self, account: Option<&str>, match_id: Option<&str>, started_at: u64) {
        Self::flush(self.recorder.sync_match(account, match_id, started_at));
    }

    pub(in super::super) fn pinned_account(&self) -> Option<String> { self.recorder.account.clone() }
    pub(in super::super) fn enter_scouting(&mut self) { self.recorder.enter_scouting(self.at_ms()); }
    pub(in super::super) fn confirm_own_view(&mut self) { self.recorder.confirm_own_view(); }
    pub(in super::super) fn matches_eog(&self, game_id: u64, approx_start_ms: Option<u64>) -> bool {
        self.recorder.matches_eog(game_id, approx_start_ms)
    }
    pub(in super::super) fn eliminate_and_flush(&mut self) { Self::flush(self.recorder.eliminate()); }
    pub(in super::super) fn pause(&mut self) { self.recorder.pause(self.at_ms()); }
    pub(in super::super) fn bought(&mut self, unit_id: Option<String>) { self.recorder.bought(self.at_ms(), unit_id); }

    /// `buying`: the same log read has a purchase, which `bought` only hears about later.
    pub(in super::super) fn star_ups(&mut self, stars: &[(String, u8)], buying: bool, catalog: Option<&Catalog>) {
        for (unit, stars) in stars {
            let id = catalog.and_then(|catalog| canonical_unit_id(unit, catalog)).unwrap_or_else(|| unit.clone());
            self.recorder.star_up(self.at_ms(), id, *stars, buying);
        }
    }

    pub(in super::super) fn observe(&mut self, mut frame: Frame, catalog: Option<&Catalog>) {
        frame.at_ms = self.at_ms();
        let units = frame.shop.as_ref().map_or_else(
            || std::array::from_fn(|_| None),
            |shop| resolve_shop_units(catalog, &shop.names),
        );
        for action in &mut frame.timed_actions {
            if let Some(shop) = &mut action.roll_shop {
                shop.units = resolve_shop_units(catalog, &shop.names);
            }
        }
        Self::flush(self.recorder.observe(frame, units));
    }

    pub(in super::super) fn end_game(&mut self) { Self::flush(self.recorder.end_game()); }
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
    free: bool,
}

impl PendingShop {
    fn from_read(level: Option<u8>, slots: [Slot; 5], units: [Option<String>; 5]) -> Self {
        Self { level, slots, units, seen_occupied: slots.map(|s| s.occupied), locked_carry: false, free: false }
    }
    fn into_track_shop(self) -> TrackShop {
        TrackShop { level: self.level, units: self.units, free: self.free }
    }
}

struct OpenRound {
    label: (u8, u8),
    opened_at: u64,
    /// Any purchase the log or the shop showed this round.
    bought_any: bool,
    data: TrackRound,
    pending_shop: Option<PendingShop>,
    last_hud: Option<HudRead>,
    /// Previous round's last HUD while waiting for this round's transition fields to agree.
    await_transition_from: Option<HudRead>,
    start_gold_null: bool,
    /// Last unexplained gold/+2 XP rise timestamp and HUD immediately before it.
    unexplained_rise: Option<(u64, HudRead)>,
    carry_from: Option<([Slot; 5], Option<[Option<String>; 5]>)>,
    /// True once any paid roll shop was committed in this round.
    saw_roll_shop: bool,
}

impl OpenRound {
    fn new(label: (u8, u8), opened_at: u64) -> Self {
        Self {
            label, opened_at, bought_any: false,
            data: TrackRound {
                round: format!("{}-{}", label.0, label.1),
                level: None, start_gold: None, end_gold: None,
                rolls: 0, xp_buys: 0, buys: 0, sells: 0,
                bought: Vec::new(), shops: Vec::new(), star_ups: Vec::new(), partial: false,
            },
            pending_shop: None, last_hud: None, await_transition_from: None,
            start_gold_null: false, unexplained_rise: None, carry_from: None, saw_roll_shop: false,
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
        self.commit_shop();
        if has_unresolved { self.data.partial = true; }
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
    /// True during any unread stretch (alt-tab, focus/capture lost, scouting); marks both sides partial.
    blind_pause: bool,
    paused_since: Option<u64>,
    current: Option<OpenRound>,
    closing: Option<(OpenRound, u64)>,
    last_shop_sigs: Option<[Slot; 5]>,
    last_shop_units: Option<[Option<String>; 5]>,
    prev_raw_hud: Option<HudRead>,
    last_visual_shop: Option<(u64, [Slot; 5], [Option<String>; 5], Option<HudRead>)>,
    boundary_reads: Vec<(Frame, [Option<String>; 5])>,
    boundary_since: Option<u64>,
    pending_names: VecDeque<PendingName>,
    /// Free reroll waiting for proof that no round change caused the new shop.
    held_free_roll: Option<(u64, (u8, u8), RollShop)>,
    recent_buys: VecDeque<(u64, (u8, u8), Option<String>, bool)>, // (at_ms, label, matched_id, from_log)
    /// Named log buys already recorded in their round, waiting to absorb a later screen `Action::Buy`.
    unmatched_log_buys: VecDeque<(u64, (u8, u8), Option<String>)>,
    /// Logged 2★ count per canonical champion id since match start or last 3★.
    two_stars: BTreeMap<String, u8>,
    /// Timestamp of the last inferred 3★ per champion so a following 3★ line is not duplicated.
    inferred_three_at: BTreeMap<String, u64>,
    last_has_pending: bool,
    /// Newest finished round with a shop or a purchase.
    last_shop_round: Option<(u8, u8)>,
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
    if different == 0 && filled == 0 { return true; }
    let Some(prev_units) = prev_units else { return false };
    if filled > 0 { return false; }
    let (mut same_ids, mut prev_named) = (0usize, 0usize);
    for i in 0..5 {
        if prev_units[i].is_some() { prev_named += 1; }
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

/// Resolves five shop card OCR names to unique catalog champion ids, matching
/// `shop_ids`: no match or two ids for one name (e.g. Akali) returns `None`.
pub(super) fn resolve_shop_units(catalog: Option<&Catalog>, names: &[Option<String>; 5]) -> [Option<String>; 5] {
    let Some(catalog) = catalog else { return std::array::from_fn(|_| None) };
    if names.iter().all(Option::is_none) { return std::array::from_fn(|_| None) }
    let roster = catalog.assets.champions.iter()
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
    match (a, b) { (Some(x), Some(y)) => x == y, _ => true }
}

/// Checks whether a post-boundary settled HUD transitioned consistently from `old`.
enum Transition { Waiting, Agreed, Disagreed }

fn check_transition(old: HudRead, next: HudRead) -> Transition {
    if next == old { return Transition::Waiting; }
    match (old.total_xp(), next.total_xp()) {
        (Some(prev_xp), Some(next_xp)) => {
            let dgold = i64::from(next.gold) - i64::from(old.gold);
            let dxp = next_xp as i64 - prev_xp as i64;
            if dxp > 0 && dgold > 0 { Transition::Agreed }
            // XP moved first: every round pays gold, so the opening balance is still to come.
            else if dxp > 0 && dgold == 0 { Transition::Waiting }
            else { Transition::Disagreed }
        }
        // Level 10 has no XP text; accept only when gold or level moved.
        _ => if next.gold != old.gold || next.level != old.level { Transition::Agreed } else { Transition::Waiting },
    }
}

impl Recorder {
    pub(super) fn sync_match(&mut self, account: Option<&str>, match_id: Option<&str>, started_at: u64) -> Vec<Output> {
        let switch = super::match_changed(self.match_id.as_deref(), self.started_at, match_id, started_at);
        let mut out = Vec::new();
        if switch { out.extend(self.end_game()); }
        if self.account.is_none() {
            if let Some(acc) = account.map(str::trim).filter(|s| !s.is_empty()) {
                self.account = Some(acc.to_owned());
            }
        }
        if self.match_id.is_none() {
            if let Some(id) = match_id { self.match_id = Some(id.to_owned()); }
        }
        if started_at != 0 && (self.started_at == 0 || switch || self.match_id.as_deref() == match_id) {
            self.started_at = started_at;
        }
        out
    }

    pub(super) fn enter_scouting(&mut self, at_ms: u64) {
        if self.eliminated { return; }
        self.view_uncertain = true;
        self.pause(at_ms);
    }

    pub(super) fn confirm_own_view(&mut self) {
        if !self.eliminated { self.view_uncertain = false; }
    }

    pub(super) fn matches_eog(&self, game_id: u64, approx_start_ms: Option<u64>) -> bool {
        if self.eliminated || (self.current.is_none() && self.closing.is_none()) || self.started_at == 0 {
            return false;
        }
        if self.match_id.as_deref().and_then(|s| s.parse::<u64>().ok()).is_some_and(|id| id != game_id) {
            return false;
        }
        let Some(approx) = approx_start_ms else { return false };
        (i128::from(approx) - i128::from(self.started_at)).abs() <= EOG_MATCH_MS
    }

    pub(super) fn eliminate(&mut self) -> Vec<Output> {
        if self.eliminated { return Vec::new(); }
        let (account, match_id, started_at) = (self.account.clone(), self.match_id.clone(), self.started_at);
        // Reads may still be queued, so the last balance comes from Riot's `gold_left` only.
        if let Some(current) = self.current.as_mut() { current.data.end_gold = None; }
        let out = self.end_game();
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
        self.blind_pause = true;
        if let Some(current) = self.current.as_mut() {
            current.data.partial = true;
            // Gold can change unseen, so the balance is unknown until it is read again.
            current.data.end_gold = None;
        }
        if self.paused_since.is_none() {
            self.paused_since = Some(at_ms);
        }
    }

    pub(super) fn bought(&mut self, at_ms: u64, unit_id: Option<String>) {
        if let Some(current) = self.current.as_mut() { current.bought_any = true; }
        if self.eliminated || self.view_uncertain { return; }
        self.prune_buy_buffers(at_ms);
        if let Some(id) = unit_id {
            if let Some(pos) = self.recent_buys.iter().position(|(at, _, prev_id, from_log)| {
                !*from_log && at_ms.saturating_sub(*at) <= BUY_MATCH_MS && prev_id.as_deref() == Some(id.as_str())
            }).or_else(|| self.recent_buys.iter().position(|(at, _, prev_id, from_log)| {
                !*from_log && at_ms.saturating_sub(*at) <= BUY_MATCH_MS && prev_id.is_none()
            })) {
                let (_, label, prev_id, _) = self.recent_buys.remove(pos).unwrap();
                if prev_id.is_none() { self.fill_unnamed_buy(label, id); }
                return;
            }
            if let Some(current) = self.current.as_mut() {
                current.data.buys = current.data.buys.saturating_add(1);
                current.data.bought.push(id.clone());
                self.unmatched_log_buys.push_back((at_ms, current.label, Some(id)));
            }
            return;
        }
        if let Some(pos) = self.recent_buys.iter().position(|(at, _, _, from_log)| {
            !*from_log && at_ms.saturating_sub(*at) <= BUY_MATCH_MS
        }) {
            self.recent_buys.remove(pos);
            return;
        }
        if let Some(entry) = self.pending_names.iter_mut().find(|e| {
            !e.from_log && at_ms.saturating_sub(e.at_ms) <= BUY_MATCH_MS
        }) {
            entry.from_log = true;
            return;
        }
        self.pending_names.push_back(PendingName {
            at_ms, round: self.current.as_ref().map(|r| r.label), id: None, from_log: true,
        });
    }

    /// Comes from the client log, so it holds while the shop is covered or another board is open.
    pub(super) fn star_up(&mut self, at_ms: u64, unit: String, stars: u8, buying: bool) {
        if self.eliminated { return; }
        if stars >= 3 {
            self.two_stars.remove(&unit);
            if self.inferred_three_at.remove(&unit).is_some_and(|at| at_ms.saturating_sub(at) <= IMPLIED_3STAR_MS) {
                return;
            }
        }
        let inferred_three = stars == 2 && promote_stars(&mut self.two_stars, &unit, stars) == 3;
        if inferred_three {
            self.inferred_three_at.insert(unit.clone(), at_ms);
        }
        let Some(current) = self.current.as_mut() else { return };
        let pending = current.pending_shop.as_ref().is_some_and(|shop| !shop.locked_carry);
        let shop = (current.data.shops.len() + usize::from(pending)).checked_sub(1).map(|shop| shop as u32);
        // Units on the board merge only once combat or the carousel ends, so a merge before
        // anything was bought used a copy from the last round with a shop.
        let untouched = !buying && !current.bought_any && current.data.buys == 0 && current.data.rolls == 0;
        let no_shop = current.pending_shop.is_none() && current.data.shops.is_empty();
        let held = untouched && (no_shop || at_ms.saturating_sub(current.opened_at) <= HELD_MERGE_MS);
        let copy_round = self.last_shop_round.filter(|_| held).map(|(stage, round)| format!("{stage}-{round}"));
        current.data.star_ups.push(TrackStarUp { unit: unit.clone(), stars, shop, copy_round: copy_round.clone() });
        if inferred_three {
            current.data.star_ups.push(TrackStarUp { unit, stars: 3, shop, copy_round });
        }
    }

    pub(super) fn observe(&mut self, frame: Frame, units: [Option<String>; 5]) -> Vec<Output> {
        let mut out = Vec::new();
        if self.eliminated { return out; }
        self.prune_buy_buffers(frame.at_ms);
        out.extend(self.flush_closing_if_due(frame.at_ms));
        self.last_has_pending = frame.has_pending;

        if self.view_uncertain {
            self.pause(frame.at_ms);
            return out;
        }
        if frame.paused {
            // Hidden shop with a verified round label (carousel/combat/augment choice):
            // keep the round label with null gold and partial instead of dropping it.
            if let Some(label) = frame.round {
                self.prev_raw_hud = None;
                self.boundary_reads.clear();
                self.boundary_since = None;
                if self.paused_since.is_none() { self.paused_since = Some(frame.at_ms); }
                if self.current.as_ref().is_some_and(|cur| cur.label != label) {
                    out.extend(self.switch_round(label, frame.at_ms, frame.round_split, false));
                } else if self.current.is_none() {
                    self.open_first_round(label, frame.at_ms);
                }
                self.apply_actions(&frame);
                if frame.round_split { self.flush_split_closing(&mut out); }
                if let Some(current) = self.current.as_mut() {
                    current.data.partial = true;
                    current.data.end_gold = None;
                }
            } else {
                self.pause(frame.at_ms);
            }
            return out;
        }

        let cur_label = self.current.as_ref().map(|cur| cur.label);
        let round_changed = matches!((cur_label, frame.round), (Some(old), Some(new)) if old != new);
        let raw_disagrees = matches!((cur_label, frame.raw_round), (Some(old), Some(raw)) if raw != old);
        let raw_returned_to_cur = !self.boundary_reads.is_empty() && cur_label.is_some() && frame.raw_round == cur_label;

        if round_changed {
            let new_label = frame.round.unwrap();
            let held = std::mem::take(&mut self.boundary_reads);
            self.boundary_since = None;
            let ambig_dropped = held.iter().any(|(hf, _)| hf.raw_round.is_none() && (hf.hud.is_some() || hf.shop.is_some()));
            out.extend(self.switch_round(new_label, frame.at_ms, frame.round_split, ambig_dropped));
            self.apply_actions(&frame);
            if frame.round_split { self.flush_split_closing(&mut out); }
            for (hf, hu) in held {
                if hf.raw_round == Some(new_label) { self.apply_frame_state(hf, hu); }
            }
            self.apply_frame_state(frame, units);
            return out;
        }

        self.apply_actions(&frame);

        if raw_returned_to_cur {
            self.boundary_reads.clear();
            self.boundary_since = None;
            self.apply_frame_state(frame, units);
            return out;
        }

        if raw_disagrees || (!self.boundary_reads.is_empty() && frame.raw_round.is_none()) {
            let since = *self.boundary_since.get_or_insert(frame.at_ms);
            if frame.at_ms.saturating_sub(since) >= BOUNDARY_HOLD_MS || self.boundary_reads.len() >= MAX_BOUNDARY_READS {
                self.boundary_reads.clear();
                self.boundary_since = None;
                self.prev_raw_hud = None;
                if let Some(current) = self.current.as_mut() { current.data.partial = true; }
                return out;
            }
            let held_frame = Frame {
                timed_actions: Vec::new(), uncertain_round: None,
                uncertain_ambiguous: false, round_split: false, ..frame
            };
            self.boundary_reads.push((held_frame, units));
            return out;
        }

        self.apply_frame_state(frame, units);
        out
    }

    fn open_first_round(&mut self, label: (u8, u8), at_ms: u64) {
        if is_start_round(label) { self.saw_start = true; }
        let mut first = OpenRound::new(label, at_ms);
        if !is_start_round(label) { first.data.partial = true; }
        self.current = Some(first);
    }

    fn switch_round(&mut self, new_label: (u8, u8), at_ms: u64, round_split: bool, ambig_dropped: bool) -> Vec<Output> {
        let mut out = Vec::new();
        self.prev_raw_hud = None;
        self.held_free_roll = None;
        let mut prev = self.current.take().unwrap();
        let prev_label = prev.label;
        if prev.bought_any || prev.data.buys > 0 || prev.pending_shop.is_some() || !prev.data.shops.is_empty() {
            self.last_shop_round = Some(prev_label);
        }
        if round_split { prev.data.partial = true; }
        // One boundary decision: unexplained gold/+2 XP rise right before a label change leaves end_gold null.
        let await_from = if let Some((rise_at, before_hud)) = prev.unexplained_rise {
            if at_ms.saturating_sub(rise_at) <= PRE_BOUNDARY_MS {
                prev.data.end_gold = None;
                Some(before_hud)
            } else {
                prev.last_hud
            }
        } else {
            prev.last_hud
        };
        if let Some((older, _)) = self.closing.take() {
            out.push(self.finish_closing(older));
        }
        self.closing = Some((prev, at_ms + CLOSING_HOLD_MS));
        let mut next = OpenRound::new(new_label, at_ms);
        next.await_transition_from = await_from;
        if round_skipped(prev_label, new_label) {
            self.missing_round = true;
            next.data.partial = true;
        }
        if round_split || ambig_dropped { next.data.partial = true; }
        self.current = Some(next);
        out
    }

    fn flush_split_closing(&mut self, out: &mut Vec<Output>) {
        if let Some((mut closing, _)) = self.closing.take() {
            closing.data.partial = true;
            out.push(self.finish_closing(closing));
        }
    }

    /// Saves the held free reroll when its cards were read and really differ from the shop before it.
    fn commit_free_roll(&mut self) {
        let Some((_, label, shop)) = self.held_free_roll.take() else { return };
        let Some(target) = self.round_mut(label) else { return };
        let named = shop.units.iter().flatten().count();
        let repeated = target.pending_shop.as_ref().map_or(0, |old| {
            old.units.iter().zip(&shop.units).filter(|(a, b)| a.is_some() && a == b).count()
        });
        if named < 3 || repeated > 1 { return; }
        target.commit_shop();
        let mut pending = PendingShop::from_read(shop.level, shop.slots, shop.units.clone());
        pending.free = true;
        target.pending_shop = Some(pending);
        target.saw_roll_shop = true;
        target.carry_from = None;
        self.last_shop_sigs = Some(shop.slots);
        self.last_shop_units = Some(shop.units);
    }

    fn apply_actions(&mut self, frame: &Frame) {
        if let Some((at, label, _)) = self.held_free_roll {
            let shown_before_its_gold = frame.uncertain_ambiguous || frame.uncertain_round == Some(label);
            if shown_before_its_gold { self.held_free_roll = None; }
            else if frame.at_ms.saturating_sub(at) >= FREE_ROLL_HOLD_MS && frame.raw_round == Some(label) {
                self.commit_free_roll();
            }
        }
        if frame.round_split { self.mark_neighbours_partial(); }
        if frame.uncertain_ambiguous {
            self.mark_neighbours_partial();
        } else if let Some(label) = frame.uncertain_round {
            if let Some(target) = self.round_mut(label) { target.data.partial = true; }
        }
        for entry in &frame.timed_actions {
            // Ambiguous action round: count in NEITHER round and mark both neighbours partial.
            let Some(label) = entry.round else {
                self.mark_neighbours_partial();
                continue;
            };
            if self.round_mut(label).is_none() { continue; }
            // Anything bought in the same round proves the shop was not the next round's.
            if entry.action != Action::Sell { self.commit_free_roll(); }
            if let Some(shop) = entry.roll_shop.as_ref().filter(|shop| shop.free) {
                self.held_free_roll = Some((frame.at_ms, label, shop.clone()));
                continue;
            }
            match entry.action {
                Action::Roll => {
                    let roll_shop = entry.roll_shop.clone();
                    let mut next_last_shop = None;
                    if let Some(target) = self.round_mut(label) {
                        match roll_shop {
                            Some(shop) => {
                                target.data.rolls = target.data.rolls.saturating_add(1);
                                target.commit_shop();
                                target.pending_shop = Some(PendingShop::from_read(shop.level, shop.slots, shop.units.clone()));
                                target.saw_roll_shop = true;
                                target.carry_from = None;
                                next_last_shop = Some((shop.slots, shop.units));
                            }
                            // One capture that looks like several rolls can also be a buy and a roll,
                            // so only the roll whose shop was seen counts.
                            None => target.data.partial = true,
                        }
                    }
                    if let Some((slots, units)) = next_last_shop {
                        self.last_shop_sigs = Some(slots);
                        self.last_shop_units = Some(units);
                    }
                }
                Action::Lvl => {
                    if let Some(target) = self.round_mut(label) {
                        target.data.xp_buys = target.data.xp_buys.saturating_add(1);
                    }
                }
                Action::Buy => {
                    let pending = self.pending_names.iter()
                        .position(|e| e.round == Some(label) || e.round.is_none())
                        .and_then(|pos| self.pending_names.remove(pos));
                    let visual_id = pending.as_ref().and_then(|e| e.id.clone());
                    let from_log = pending.as_ref().is_some_and(|e| e.from_log);
                    if !from_log {
                        if let Some(pos) = self.unmatched_log_buys.iter().position(|(_, r, log_id)| {
                            *r == label && visual_id.is_some() && log_id.as_deref() == visual_id.as_deref()
                        }).or_else(|| self.unmatched_log_buys.iter().position(|(_, r, log_id)| {
                            *r == label && names_compatible(log_id.as_deref(), visual_id.as_deref())
                        })) {
                            self.unmatched_log_buys.remove(pos);
                            continue;
                        }
                    }
                    if let Some(target) = self.round_mut(label) {
                        target.data.buys = target.data.buys.saturating_add(1);
                        if let Some(id) = visual_id.clone() {
                            if target.data.bought.len() < target.data.buys as usize {
                                target.data.bought.push(id);
                            }
                        }
                    }
                    let at = pending.as_ref().map_or(frame.at_ms, |e| e.at_ms);
                    self.recent_buys.push_back((at, label, visual_id, from_log));
                }
                Action::Sell => {
                    // `sells` records gold rises of unknown source; never clear or confirm a boundary balance.
                    if let Some(target) = self.round_mut(label) {
                        target.data.sells = target.data.sells.saturating_add(1);
                    }
                }
            }
        }
    }

    fn apply_frame_state(&mut self, frame: Frame, units: [Option<String>; 5]) {
        let has_state = frame.hud.is_some() || frame.shop.is_some();
        if has_state {
            if let Some(since) = self.paused_since.take() {
                if frame.at_ms.saturating_sub(since) >= LONG_GAME_GAP_MS {
                    self.long_gap = true;
                }
            }
        }

        if let Some(label) = frame.round {
            if self.current.is_none() { self.open_first_round(label, frame.at_ms); }
        }

        if has_state && self.blind_pause {
            self.blind_pause = false;
            if let Some(current) = self.current.as_mut() { current.data.partial = true; }
        }

        // Settle HUD (two consecutive identical own-view reads).
        let raw_settled_hud = match frame.hud {
            Some(hud) => {
                let same = self.prev_raw_hud == Some(hud);
                self.prev_raw_hud = Some(hud);
                same.then_some(hud)
            }
            None => { self.prev_raw_hud = None; None }
        };

        // Record settled HUD only when transition fields agree; otherwise keep start_gold null.
        if let Some(hud) = raw_settled_hud {
            if let Some(current) = self.current.as_mut() {
                let accept_as_balance = if let Some(old) = current.await_transition_from {
                    match check_transition(old, hud) {
                        Transition::Waiting => false,
                        Transition::Agreed => { current.await_transition_from = None; true }
                        Transition::Disagreed => {
                            current.await_transition_from = None;
                            current.start_gold_null = true;
                            false
                        }
                    }
                } else {
                    true
                };
                if accept_as_balance {
                    if let Some(prev) = current.last_hud {
                        let dgold = i64::from(hud.gold) - i64::from(prev.gold);
                        let dxp = prev.total_xp().zip(hud.total_xp()).map(|(a, b)| b as i64 - a as i64);
                        let unexplained_rise = match dxp {
                            Some(xp) => (dgold > 0 && xp == 0) || (dgold >= 0 && xp == 2),
                            None => dgold > 0,
                        };
                        // Time of the latest rise, and the HUD before the first of a close run (gold, then XP).
                        // Spending does not clear it: next round's income can be spent early.
                        if unexplained_rise {
                            let before = current.unexplained_rise
                                .filter(|(at, _)| frame.at_ms.saturating_sub(*at) <= PRE_BOUNDARY_MS)
                                .map_or(prev, |(_, before)| before);
                            current.unexplained_rise = Some((frame.at_ms, before));
                        }
                    }
                    if current.data.start_gold.is_none() && !current.start_gold_null {
                        current.data.start_gold = Some(hud.gold);
                    }
                    current.data.end_gold = Some(hud.gold);
                    current.data.level = Some(hud.level);
                    // Actions need XP to be told apart, so without it the counts are a minimum.
                    if hud.xp.is_none() { current.data.partial = true; }
                    current.last_hud = Some(hud);
                }
            }
        }

        // Track free shop and visual emptied-slot buys; never stamp stale or backfilled shop levels.
        if let Some(shop) = frame.shop {
            let awaiting = self.current.as_ref().is_some_and(|c| c.await_transition_from.is_some());
            let level = if awaiting { None } else { frame.hud.map(|h| h.level) };
            self.observe_visual_buy(frame.at_ms, &shop.slots, frame.hud);
            self.observe_free_shop(level, shop.slots, units.clone());
            self.last_visual_shop = Some((frame.at_ms, shop.slots, units, frame.hud));
        }
    }

    /// Store-level completeness means recording started at 1-x/2-1 with no missing
    /// round labels, no long gap, and no uncertain view. Final verification against
    /// Riot's `lastRound` happens when attaching the track in `dashboard.rs`.
    pub(super) fn end_game(&mut self) -> Vec<Output> {
        let mut out = Vec::new();
        let tail_unread = self.blind_pause || self.paused_since.is_some() || self.view_uncertain;
        let has_pending_names = self.pending_names.iter().any(|p| p.from_log);
        if let Some((closing, _)) = self.closing.take() {
            let unresolved = self.pending_names.iter().any(|p| p.from_log && p.round == Some(closing.label));
            out.push(self.make_output(Some(closing.finish(unresolved)), None));
        }
        if let Some(mut current) = self.current.take() {
            if tail_unread {
                current.data.end_gold = None;
                current.data.partial = true;
            }
            let unresolved = self.last_has_pending || has_pending_names;
            let complete = self.saw_start && !self.long_gap && !self.missing_round && !self.view_uncertain;
            out.push(self.make_output(Some(current.finish(unresolved)), Some(complete)));
        } else if self.saw_start {
            let complete = !self.long_gap && !self.missing_round && !self.view_uncertain;
            out.push(self.make_output(None, Some(complete)));
        }
        *self = Self::default();
        out
    }

    fn make_output(&self, round: Option<TrackRound>, finished_complete: Option<bool>) -> Output {
        Output {
            account: self.account.clone(), match_id: self.match_id.clone(),
            started_at: self.started_at, round, finished_complete,
        }
    }

    fn finish_closing(&mut self, closing: OpenRound) -> Output {
        let unresolved = self.pending_names.iter().any(|p| p.from_log && p.round == Some(closing.label));
        self.pending_names.retain(|p| p.round != Some(closing.label));
        self.make_output(Some(closing.finish(unresolved)), None)
    }

    fn flush_closing_if_due(&mut self, at_ms: u64) -> Vec<Output> {
        if self.closing.as_ref().is_some_and(|(_, due)| at_ms >= *due) {
            let (closing, _) = self.closing.take().unwrap();
            return vec![self.finish_closing(closing)];
        }
        Vec::new()
    }

    fn mark_neighbours_partial(&mut self) {
        if let Some((closing, _)) = self.closing.as_mut() { closing.data.partial = true; }
        if let Some(current) = self.current.as_mut() { current.data.partial = true; }
    }

    fn round_mut(&mut self, label: (u8, u8)) -> Option<&mut OpenRound> {
        if let Some((round, _)) = self.closing.as_mut().filter(|(r, _)| r.label == label) {
            return Some(round);
        }
        self.current.as_mut().filter(|round| round.label == label)
    }

    fn fill_unnamed_buy(&mut self, label: (u8, u8), id: String) -> bool {
        if let Some(round) = self.round_mut(label) {
            if round.data.bought.len() < round.data.buys as usize {
                round.data.bought.push(id);
                return true;
            }
        }
        false
    }

    fn fill_recent_unnamed(&mut self, at_ms: u64, id: String) -> Option<(u8, u8)> {
        let pos = self.recent_buys.iter().position(|(buy_at, _, prev_id, _)| {
            prev_id.is_none() && at_ms.saturating_sub(*buy_at) <= BUY_MATCH_MS
        })?;
        let label = self.recent_buys[pos].1;
        if self.fill_unnamed_buy(label, id.clone()) {
            self.recent_buys[pos].2 = Some(id);
            return Some(label);
        }
        None
    }

    fn observe_visual_buy(&mut self, at_ms: u64, next_slots: &[Slot; 5], next_hud: Option<HudRead>) {
        let Some((_, prev_slots, prev_units, prev_hud)) = &self.last_visual_shop else { return };
        let (emptied, filled, different) = shop_diff(prev_slots, next_slots);
        if emptied != 1 || filled != 0 || different != 0 { return; }
        let (Some(before), Some(after)) = (prev_hud, next_hud) else { return };
        let dgold = i64::from(after.gold) - i64::from(before.gold);
        let dxp = before.total_xp().zip(after.total_xp()).map(|(a, b)| b as i64 - a as i64);
        if dxp != Some(0) || !(-5..=-1).contains(&dgold) { return; }
        let Some(slot_idx) = (0..5).find(|&i| prev_slots[i].occupied && !next_slots[i].occupied) else { return };
        let id = prev_units[slot_idx].clone();
        if let Some(pos) = self.recent_buys.iter().position(|(logged_at, _, logged_id, from_log)| {
            *from_log && at_ms.saturating_sub(*logged_at) <= BUY_MATCH_MS && names_compatible(logged_id.as_deref(), id.as_deref())
        }) {
            let (_, label, logged_id, _) = self.recent_buys.remove(pos).unwrap();
            if logged_id.is_none() {
                if let Some(unit_id) = id { self.fill_unnamed_buy(label, unit_id); }
            }
            return;
        }
        if let Some(entry) = self.pending_names.iter_mut().find(|e| {
            e.from_log && at_ms.saturating_sub(e.at_ms) <= BUY_MATCH_MS && names_compatible(e.id.as_deref(), id.as_deref())
        }) {
            if entry.id.is_none() { entry.id = id; }
            return;
        }
        if let Some(unit_id) = id.clone() {
            if let Some(label) = self.fill_recent_unnamed(at_ms, unit_id) {
                self.recent_buys.push_back((at_ms, label, id, false));
                return;
            }
        }
        let round = self.current.as_ref().map(|r| r.label);
        self.pending_names.push_back(PendingName { at_ms, round, id, from_log: false });
    }

    /// Only tracks the round's opening free shop (and fills its OCR names).
    /// Paid roll shops arrive paired with their own `Action::Roll` capture.
    fn observe_free_shop(&mut self, level: Option<u8>, slots: [Slot; 5], units: [Option<String>; 5]) {
        let Some(current) = self.current.as_mut() else { return };
        if current.saw_roll_shop {
            // Only fill card names the roll's own capture missed, while that same card is still shown.
            if let Some(pending) = current.pending_shop.as_mut() {
                for i in 0..5 {
                    if slots[i].occupied && pending.slots[i] == slots[i] && pending.units[i].is_none() {
                        pending.units[i].clone_from(&units[i]);
                    }
                }
            }
            return;
        }
        match current.pending_shop.as_mut() {
            None => {
                let locked = self.last_shop_sigs.as_ref().is_some_and(|prev_sigs| {
                    matches_locked_carry(prev_sigs, self.last_shop_units.as_ref(), &slots, &units)
                });
                let mut shop = PendingShop::from_read(level, slots, units.clone());
                shop.locked_carry = locked;
                // Re-check later frames against the previous round's shop, never this shop itself.
                current.carry_from = self.last_shop_sigs.filter(|_| !locked).map(|sigs| (sigs, self.last_shop_units.clone()));
                current.pending_shop = Some(shop);
                if !locked && (units.iter().any(Option::is_some) || self.last_shop_units.is_none()) {
                    self.last_shop_sigs = Some(slots);
                    self.last_shop_units = Some(units);
                }
            }
            Some(pending) => {
                // Never backfill `pending.level`: a shop first seen without a readable HUD keeps level null forever.
                // A covered slot is only filled while the rest still shows the same shop.
                let same = (0..5).filter(|&i| slots[i].occupied && pending.slots[i] == slots[i]).count();
                let same_shop = same >= 2 && shop_diff(&pending.slots, &slots).2 == 0;
                for i in 0..5 {
                    if same_shop && slots[i].occupied && !pending.seen_occupied[i] {
                        pending.seen_occupied[i] = true;
                        pending.slots[i] = slots[i];
                    }
                    if slots[i].occupied && pending.slots[i] == slots[i] && pending.units[i].is_none() && units[i].is_some() {
                        pending.units[i].clone_from(&units[i]);
                    }
                }
                if !pending.locked_carry && current.data.shops.is_empty() {
                    let locked = current.carry_from.as_ref().is_some_and(|(sigs, prev_units)| {
                        matches_locked_carry(sigs, prev_units.as_ref(), &pending.slots, &pending.units)
                    });
                    if locked {
                        pending.locked_carry = true;
                    } else if pending.units.iter().any(Option::is_some) {
                        current.carry_from = None;
                        self.last_shop_sigs = Some(pending.slots);
                        self.last_shop_units = Some(pending.units.clone());
                    }
                }
            }
        }
    }

    fn prune_buy_buffers(&mut self, at_ms: u64) {
        let mut expired = Vec::new();
        self.pending_names.retain(|entry| {
            let keep = at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS;
            if !keep && entry.from_log {
                if let Some(label) = entry.round { expired.push(label); }
            }
            keep
        });
        for label in expired {
            if let Some(round) = self.round_mut(label) { round.data.partial = true; }
        }
        self.recent_buys.retain(|(at, _, _, _)| at_ms.saturating_sub(*at) <= BUY_MATCH_MS);
        self.unmatched_log_buys.retain(|(at, _, _)| at_ms.saturating_sub(*at) <= LOG_BUY_MATCH_MS);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn income_after_an_early_orb_or_before_a_quick_buy_never_becomes_closing_gold() {
        let shop = ([1, 2, 3, 4, 5], ["DA_Ekko19"; 5]);
        for spend_first in [false, true] {
            let mut rec = Recorder::default();
            rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
            settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), shop);
            settle_pair(&mut rec, 1_000, (2, 1), hud(4, 2, 10, 23), shop); // orb
            settle_pair(&mut rec, 9_000, (2, 1), hud(4, 4, 10, 30), shop); // next round's income, old label
            if spend_first { settle_pair(&mut rec, 9_500, (2, 1), hud(4, 4, 10, 28), shop); }
            settle_pair(&mut rec, 10_000, (2, 2), hud(4, 4, 10, 28), shop);
            let out = rec.end_game();
            let first = out[0].round.as_ref().unwrap();
            assert_eq!((first.round.as_str(), first.end_gold), ("2-1", None), "spend_first={spend_first}");
        }
    }

    #[test]
    fn free_rerolls_save_their_shop_without_counting_a_paid_roll() {
        let opening = ([1, 2, 3, 4, 5], ["DA_Ekko19", "DA_Jax19", "DA_Sett19", "DA_Lux19", "DA_Kayn19"]);
        let next = ([6, 7, 8, 9, 10], ["DA_Yone19", "DA_Alune19", "DA_Leona19", "DA_Jinx19", "DA_Ahri19"]);
        let free = |list| {
            let mut action = roll_action((2, 1), Some(4), next.0, list);
            action.roll_shop.as_mut().unwrap().free = true;
            action
        };
        let run = |list, new_round: bool| {
            let mut rec = Recorder::default();
            rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
            settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), opening);
            let (f, u) = frame(3_000, (2, 1), Some(hud(4, 2, 10, 20)), Some((next.0, list)), vec![free(list)]);
            rec.observe(f, u);
            let mut out = if new_round {
                settle_pair(&mut rec, 3_600, (2, 2), hud(4, 4, 10, 27), next)
            } else {
                settle_pair(&mut rec, 4_600, (2, 1), hud(4, 2, 10, 20), (next.0, list))
            };
            out.extend(rec.end_game());
            let round = out[0].round.clone().unwrap();
            (round.rolls, round.shops.iter().map(|shop| shop.free).collect::<Vec<_>>())
        };
        assert_eq!(run(next.1, false), (0, vec![false, true]));
        assert_eq!(run(next.1, true), (0, vec![false]), "the next round's shop came before its label");
        assert_eq!(run(opening.1, false), (0, vec![false]), "same cards, only the pixels moved");
    }

    #[test]
    fn level_10_without_xp_is_a_minimum_and_roll_shops_fill_missed_names() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
        let ten = HudRead { level: 10, xp: None, goal: None, gold: 40 };
        settle_pair(&mut rec, 0, (2, 1), ten, ([1, 2, 3, 4, 5], ["DA_Ekko19"; 5]));
        assert!(rec.end_game()[0].round.as_ref().unwrap().partial);

        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), ([1, 2, 3, 4, 5], ["DA_Ekko19"; 5]));
        let read = ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Ahri19"];
        let missed = ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", ""];
        let (f, u) = frame(500, (2, 1), Some(hud(4, 2, 10, 18)), Some(([6, 7, 8, 9, 10], read)),
            vec![roll_action((2, 1), Some(4), [6, 7, 8, 9, 10], missed)]);
        rec.observe(f, u);
        let out = rec.end_game();
        let round = out[0].round.as_ref().unwrap();
        assert_eq!((round.rolls, round.shops.len()), (1, 2));
        assert_eq!(round.shops[1].units[4].as_deref(), Some("DA_Ahri19"));
    }

    #[test]
    fn opening_gold_waits_for_income_and_a_later_rise_near_the_boundary_counts() {
        let shop = ([1, 2, 3, 4, 5], ["DA_Ekko19"; 5]);
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), shop);
        settle_pair(&mut rec, 9_000, (2, 2), hud(4, 4, 10, 20), shop); // XP first
        settle_pair(&mut rec, 9_400, (2, 2), hud(4, 4, 10, 27), shop); // then income
        assert_eq!(rec.end_game().last().unwrap().round.as_ref().unwrap().start_gold, Some(27));

        // Streak gold 2.6 s and income 0.5 s before the label change.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), shop);
        settle_pair(&mut rec, 7_280, (2, 1), hud(4, 2, 10, 23), shop);
        settle_pair(&mut rec, 9_380, (2, 1), hud(4, 4, 10, 30), shop);
        settle_pair(&mut rec, 10_000, (2, 2), hud(4, 4, 10, 30), shop);
        assert_eq!(rec.end_game()[0].round.as_ref().unwrap().end_gold, None);
    }

    #[test]
    fn uncertain_rolls_covered_slots_and_unseen_gold_stay_a_minimum() {
        let start = || {
            let mut rec = Recorder::default();
            rec.sync_match(Some("ada#euw"), Some("m"), 1_000);
            settle_pair(&mut rec, 0, (2, 1), hud(4, 2, 10, 20), ([1, 2, 3, 4, 0], ["DA_Ekko19", "DA_Ekko19", "DA_Ekko19", "DA_Ekko19", ""]));
            rec
        };
        // A 4 gold drop in one capture: two rolls, or a 2-cost and one roll.
        let mut rec = start();
        let new = ([6, 7, 8, 9, 10], ["DA_Lux19"; 5]);
        let (f, u) = frame(300, (2, 1), Some(hud(4, 2, 10, 16)), Some(new), vec![]);
        rec.observe(f, u); // seen before its roll is released
        let (f, u) = frame(600, (2, 1), Some(hud(4, 2, 10, 16)), Some(new), vec![
            simple_action((2, 1), Action::Roll), roll_action((2, 1), Some(4), new.0, new.1)]);
        rec.observe(f, u);
        let out = rec.end_game();
        let round = out[0].round.as_ref().unwrap();
        assert_eq!((round.rolls, round.shops.len(), round.partial), (1, 2, true));
        assert_eq!(round.shops[0].units[4], None, "the free shop must not take a card from the rolled one");

        let mut rec = start();
        rec.pause(5_000);
        let out = settle_pair(&mut rec, 9_000, (2, 2), hud(4, 4, 10, 9), new);
        let ended: Vec<_> = out.into_iter().chain(rec.end_game()).filter_map(|o| o.round).collect();
        assert_eq!(ended[0].end_gold, None);

        assert_eq!(start().eliminate()[0].round.as_ref().unwrap().end_gold, None);
    }

    use super::*;
    use super::super::super::cheat::{infer, Infer, ShopState};

    fn slot(sig: u64) -> Slot { Slot { occupied: sig != 0, signature: sig } }
    fn slots(sigs: [u64; 5]) -> [Slot; 5] { sigs.map(slot) }
    fn names(list: [&str; 5]) -> [Option<String>; 5] {
        list.map(|name| (!name.is_empty()).then(|| name.to_owned()))
    }
    fn hud(level: u8, xp: usize, goal: usize, gold: u16) -> HudRead {
        HudRead { level, xp: Some(xp), goal: Some(goal), gold }
    }
    fn shop_state(h: HudRead, sigs: [u64; 5]) -> ShopState {
        ShopState {
            level: h.level as usize, xp: h.xp.unwrap_or(0), goal: h.goal.unwrap_or(0),
            gold: h.gold as usize, slots: slots(sigs), bench: 1,
        }
    }
    fn roll_action(round: (u8, u8), level: Option<u8>, sigs: [u64; 5], list: [&str; 5]) -> TimedAction {
        TimedAction {
            round: Some(round),
            action: Action::Roll,
            roll_shop: Some(RollShop { level, slots: slots(sigs), names: names(list), units: names(list), free: false }),
        }
    }
    fn simple_action(round: (u8, u8), action: Action) -> TimedAction {
        TimedAction { round: Some(round), action, roll_shop: None }
    }
    fn frame(at_ms: u64, round: (u8, u8), h: Option<HudRead>, shop: Option<([u64; 5], [&str; 5])>, timed_actions: Vec<TimedAction>) -> (Frame, [Option<String>; 5]) {
        frame_raw(at_ms, round, round, h, shop, timed_actions, false)
    }
    fn frame_raw(at_ms: u64, round: (u8, u8), raw_round: (u8, u8), h: Option<HudRead>, shop: Option<([u64; 5], [&str; 5])>, timed_actions: Vec<TimedAction>, paused: bool) -> (Frame, [Option<String>; 5]) {
        let units = shop.map(|(_, list)| names(list)).unwrap_or_default();
        let shop = shop.map(|(sigs, list)| ShopRead { slots: slots(sigs), names: names(list) });
        (Frame {
            at_ms, round: Some(round), raw_round: Some(raw_round), round_split: false, has_pending: false,
            hud: h, shop, timed_actions, uncertain_round: None, uncertain_ambiguous: false, paused,
        }, units)
    }
    fn settle_pair(rec: &mut Recorder, at_ms: u64, round: (u8, u8), h: HudRead, shop: ([u64; 5], [&str; 5])) -> Vec<Output> {
        let (f, u) = frame(at_ms, round, Some(h), Some(shop), vec![]);
        let mut out = rec.observe(f, u);
        let (f, u) = frame(at_ms + 120, round, Some(h), Some(shop), vec![]);
        out.extend(rec.observe(f, u));
        out
    }

    #[test]
    fn loose_gold_orb_mid_round_keeps_end_gold_and_marks_sells_as_unknown_rise() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let s0 = shop_state(hud(4, 0, 10, 30), [1, 2, 3, 4, 5]);
        let s1 = shop_state(hud(4, 0, 10, 34), [1, 2, 3, 4, 5]);
        let Infer::Actions(actions) = infer(&s0, &s1, false, 0) else { panic!("expected detector Sell") };
        assert_eq!(actions, [Action::Sell]);

        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 30), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        let (f, u) = frame(5_000, (2, 1), Some(hud(4, 0, 10, 34)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![simple_action((2, 1), actions[0])]);
        rec.observe(f, u);
        let (f, u) = frame(5_120, (2, 1), Some(hud(4, 0, 10, 34)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![]);
        rec.observe(f, u);
        // Round changes much later (> PRE_BOUNDARY_MS): mid-round orb stays in 2-1 end_gold.
        settle_pair(&mut rec, 20_000, (2, 2), hud(4, 2, 10, 41), ([6, 7, 8, 9, 10], ["DA_Ekko19"; 5]));
        let ended = rec.end_game();
        let r21 = ended[0].round.as_ref().unwrap();
        assert_eq!(r21.start_gold, Some(30));
        assert_eq!(r21.end_gold, Some(34));
        assert_eq!(r21.sells, 1);
        assert!(!r21.partial);
    }

    #[test]
    fn win_with_streak_gold_under_old_label_and_sell_before_round_end_leave_end_gold_null() {
        for (name, after_gold) in [("win_streak", 37u16), ("sell_before_end", 33u16)] {
            let mut rec = Recorder::default();
            rec.sync_match(Some("ada#euw"), Some(name), 1_000);
            let s0 = shop_state(hud(4, 0, 10, 30), [1, 2, 3, 4, 5]);
            let s1 = shop_state(hud(4, 0, 10, after_gold), [1, 2, 3, 4, 5]);
            let Infer::Actions(actions) = infer(&s0, &s1, false, 0) else { panic!("{name}") };
            assert_eq!(actions, [Action::Sell]);

            settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 30), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
            // Gold rises under old label; detector emits Sell, which must NOT clear unexplained_rise.
            let (f, u) = frame(1_000, (2, 1), Some(hud(4, 0, 10, after_gold)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![simple_action((2, 1), Action::Sell)]);
            rec.observe(f, u);
            let (f, u) = frame(1_120, (2, 1), Some(hud(4, 0, 10, after_gold)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![]);
            rec.observe(f, u);
            settle_pair(&mut rec, 1_500, (2, 2), hud(4, 2, 10, after_gold), ([6, 7, 8, 9, 10], ["DA_Ekko19"; 5]));
            let ended = rec.end_game();
            assert_eq!(ended[0].round.as_ref().unwrap().end_gold, None, "{name}");
            assert_eq!(ended[1].round.as_ref().unwrap().start_gold, Some(after_gold), "{name}");
        }
    }

    #[test]
    fn delayed_rolls_do_not_duplicate_shops_and_fifteen_rolls_record_all_sixteen() {
        // Delayed rolls: B at 100 ms, C at 250 ms, releases at 400 ms and 550 ms -> A, B, C (no duplicate C).
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(7, 0, 60, 50), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        let (f, u) = frame(100, (2, 1), Some(hud(7, 0, 60, 48)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![]);
        rec.observe(f, u);
        let (f, u) = frame(250, (2, 1), Some(hud(7, 0, 60, 46)), Some(([11, 12, 13, 14, 15], ["DA_Jinx19"; 5])), vec![]);
        rec.observe(f, u);
        let (f, u) = frame(400, (2, 1), Some(hud(7, 0, 60, 46)), Some(([11, 12, 13, 14, 15], ["DA_Jinx19"; 5])), vec![roll_action((2, 1), Some(7), [6, 7, 8, 9, 10], ["DA_Ekko19"; 5])]);
        rec.observe(f, u);
        let (f, u) = frame(550, (2, 1), Some(hud(7, 0, 60, 46)), Some(([11, 12, 13, 14, 15], ["DA_Jinx19"; 5])), vec![roll_action((2, 1), Some(7), [11, 12, 13, 14, 15], ["DA_Jinx19"; 5])]);
        rec.observe(f, u);
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.rolls, 2);
        assert_eq!(r.shops.len(), 3);
        let first_units: Vec<_> = r.shops.iter().map(|s| s.units[0].as_deref()).collect();
        assert_eq!(first_units, [Some("DA_Lux19"), Some("DA_Ekko19"), Some("DA_Jinx19")]);
        assert!(!r.partial);

        // 15 rolls at two per second (through real infer).
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        let mut prev_state = shop_state(hud(7, 0, 60, 50), [1, 2, 3, 4, 5]);
        settle_pair(&mut rec, 0, (2, 1), hud(7, 0, 60, 50), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        for i in 1..=15u64 {
            let gold = (50 - i * 2) as u16;
            let sigs = [i * 10 + 1, i * 10 + 2, i * 10 + 3, i * 10 + 4, i * 10 + 5];
            let next_state = shop_state(hud(7, 0, 60, gold), sigs);
            assert_eq!(infer(&prev_state, &next_state, false, 0), Infer::Actions(vec![Action::Roll]));
            let (f, u) = frame(i * 500, (2, 1), Some(hud(7, 0, 60, gold)), Some((sigs, ["DA_Ekko19"; 5])), vec![roll_action((2, 1), Some(7), sigs, ["DA_Ekko19"; 5])]);
            rec.observe(f, u);
            prev_state = next_state;
        }
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.rolls, 15);
        assert_eq!(r.shops.len(), 16);
        assert!(!r.partial);
    }

    #[test]
    fn a_star_up_keeps_its_round_and_shop_even_while_reads_are_paused() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("me#1"), Some("m"), 1);
        rec.star_up(0, "DA_Early19".into(), 2, false);
        settle_pair(&mut rec, 0, (4, 2), hud(7, 0, 48, 50), ([1, 2, 3, 4, 5], ["a", "b", "c", "d", "e"]));
        rec.star_up(500, "DA_Lillia19".into(), 2, false);
        let (rolled, units) = frame(1_000, (4, 2), Some(hud(7, 0, 48, 48)), Some(([6, 7, 8, 9, 10], ["f", "g", "h", "i", "j"])),
            vec![roll_action((4, 2), Some(7), [6, 7, 8, 9, 10], ["f", "g", "h", "i", "j"])]);
        rec.observe(rolled, units);
        rec.enter_scouting(1_100);
        rec.star_up(1_150, "DA_Lillia19".into(), 3, false);
        let round = rec.end_game().into_iter().find_map(|out| out.round).unwrap();
        let ups: Vec<_> = round.star_ups.iter().map(|up| (up.unit.as_str(), up.stars, up.shop)).collect();
        assert_eq!(ups, [("DA_Lillia19", 2, Some(0)), ("DA_Lillia19", 3, Some(1))]);
        assert_eq!(round.shops.len(), 2);
    }

    #[test]
    fn a_merge_that_waited_for_the_board_names_the_round_of_its_last_copy() {
        let shop = ([1, 2, 3, 4, 5], ["a", "b", "c", "d", "e"]);
        let mut rec = Recorder::default();
        rec.sync_match(Some("me#1"), Some("m"), 1);
        settle_pair(&mut rec, 0, (4, 3), hud(7, 0, 48, 50), shop);
        rec.bought(500, Some("DA_Seraphine19_Indie".into()));
        let mut rounds = Vec::new();
        // The carousel has no shop, however long it lasts.
        let (mut carousel, units) = frame(30_000, (4, 4), None, None, vec![]);
        carousel.paused = true;
        rounds.extend(rec.observe(carousel, units));
        rec.star_up(60_000, "DA_Seraphine19_Indie".into(), 3, false);
        rounds.extend(settle_pair(&mut rec, 61_000, (4, 5), hud(7, 2, 48, 60), shop));
        rec.star_up(61_500, "DA_Lux19".into(), 3, false);
        rec.star_up(61_600, "DA_Jax19".into(), 3, true);
        rec.star_up(66_000, "DA_Nasus19".into(), 3, false);
        rounds.extend(rec.end_game());
        let ups: Vec<_> = rounds.iter().filter_map(|out| out.round.as_ref())
            .flat_map(|round| round.star_ups.iter().map(|up| (up.unit.as_str(), round.round.as_str(), up.copy_round.as_deref())))
            .collect();
        assert_eq!(ups, [
            ("DA_Seraphine19_Indie", "4-4", Some("4-3")), ("DA_Lux19", "4-5", Some("4-3")),
            ("DA_Jax19", "4-5", None), ("DA_Nasus19", "4-5", None),
        ]);
    }

    #[test]
    fn level_up_then_roll_and_locked_shop_over_two_rounds_then_roll() {
        // Level up then roll (through real infer).
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let s0 = shop_state(hud(4, 8, 10, 30), [1, 2, 3, 4, 5]);
        let s1 = shop_state(hud(5, 2, 20, 26), [1, 2, 3, 4, 5]);
        let s2 = shop_state(hud(5, 2, 20, 24), [6, 7, 8, 9, 10]);
        assert_eq!(infer(&s0, &s1, false, 0), Infer::Actions(vec![Action::Lvl]));
        assert_eq!(infer(&s1, &s2, false, 0), Infer::Actions(vec![Action::Roll]));

        settle_pair(&mut rec, 0, (2, 1), hud(4, 8, 10, 30), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        let (f, u) = frame(300, (2, 1), Some(hud(5, 2, 20, 26)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![simple_action((2, 1), Action::Lvl)]);
        rec.observe(f, u);
        let (f, u) = frame(600, (2, 1), Some(hud(5, 2, 20, 24)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![roll_action((2, 1), Some(5), [6, 7, 8, 9, 10], ["DA_Ekko19"; 5])]);
        rec.observe(f, u);
        let (f, u) = frame(720, (2, 1), Some(hud(5, 2, 20, 24)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![]);
        rec.observe(f, u);
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!((r.xp_buys, r.rolls, r.level, r.start_gold, r.end_gold), (1, 1, Some(5), Some(30), Some(24)));
        assert_eq!(r.shops.len(), 2);
        assert_eq!((r.shops[0].level, r.shops[1].level), (Some(4), Some(5)));
        assert!(!r.partial);

        // Locked shop over 2-1 and 2-2 (hashes drifted on reset), then roll on 2-2.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        settle_pair(&mut rec, 2_000, (2, 2), hud(4, 2, 10, 25), ([101, 102, 103, 104, 105], ["DA_Lux19"; 5]));
        let (f, u) = frame(2_500, (2, 2), Some(hud(4, 2, 10, 23)), Some(([201, 202, 203, 204, 205], ["DA_Jinx19"; 5])), vec![roll_action((2, 2), Some(4), [201, 202, 203, 204, 205], ["DA_Jinx19"; 5])]);
        rec.observe(f, u);
        let ended = rec.end_game();
        assert_eq!(ended[0].round.as_ref().unwrap().shops.len(), 1);
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r22.rolls, 1);
        assert_eq!(r22.shops.len(), 1);
        assert_eq!(r22.shops[0].units[0].as_deref(), Some("DA_Jinx19"));
    }

    #[test]
    fn carousel_hidden_shop_keeps_label_with_null_gold_and_store_complete() {
        let mut rec = Recorder::default();
        let mut ended = Vec::new();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        for (t, r, g) in [(0, (2, 1), 10u16), (2_000, (2, 2), 16), (4_000, (2, 3), 22)] {
            ended.extend(settle_pair(&mut rec, t, r, hud(4, (r.1 as usize - 1) * 2, 10, g), ([u64::from(r.1); 5], ["DA_Lux19"; 5])));
        }
        // Hidden carousel round 2-4 delivers only verified round label.
        let (f, u) = frame_raw(6_000, (2, 4), (2, 4), None, None, vec![], true);
        ended.extend(rec.observe(f, u));
        ended.extend(settle_pair(&mut rec, 20_000, (2, 5), hud(4, 6, 10, 28), ([5; 5], ["DA_Ekko19"; 5])));
        ended.extend(rec.end_game());
        let labels: Vec<_> = ended.iter().filter_map(|o| o.round.as_ref().map(|r| r.round.as_str())).collect();
        assert_eq!(labels, ["2-1", "2-2", "2-3", "2-4", "2-5"]);
        let carousel = ended[3].round.as_ref().unwrap();
        assert_eq!((carousel.start_gold, carousel.end_gold, carousel.partial), (None, None, true));
        assert!(!ended[2].round.as_ref().unwrap().partial);
        assert!(!ended[4].round.as_ref().unwrap().partial);
        assert_eq!(ended.last().unwrap().finished_complete, Some(true));
    }

    #[test]
    fn five_second_alt_tab_marks_both_sides_partial_and_unread_tail_nulls_end_gold() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        rec.pause(500);
        // Same gold and shop after 5s alt-tab: still marks partial!
        settle_pair(&mut rec, 5_500, (2, 1), hud(4, 0, 10, 20), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        // Capture lost right before game ends: last round gets null end_gold and partial.
        rec.pause(6_000);
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert!(r.partial);
        assert_eq!(r.end_gold, None);
    }

    #[test]
    fn staggered_hud_fields_and_ambiguous_actions_stay_unknown() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 30), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        // New round 2-2: gold updates to 37 while XP lags at 0 for two frames.
        settle_pair(&mut rec, 2_000, (2, 2), hud(4, 0, 10, 37), ([6, 7, 8, 9, 10], ["DA_Ekko19"; 5]));
        // Ambiguous action round (None) counts in NEITHER round and marks BOTH partial.
        let (f, u) = frame(2_300, (2, 2), Some(hud(4, 2, 10, 37)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![TimedAction { round: None, action: Action::Roll, roll_shop: None }]);
        rec.observe(f, u);
        let (f, u) = frame(2_420, (2, 2), Some(hud(4, 2, 10, 37)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![]);
        rec.observe(f, u);
        let ended = rec.end_game();
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r22.start_gold, None, "staggered 37g must not become exact start_gold");
        assert_eq!((r21.rolls, r22.rolls), (0, 0), "ambiguous roll must count in neither round");
        assert!(r21.partial && r22.partial);
    }

    #[test]
    fn shop_level_never_backfilled_and_level_10_reads_gold_without_xp() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        // Free shop first seen with hud: None -> level stays null even after level 5 HUD arrives.
        let (f, u) = frame(0, (2, 1), None, Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![]);
        rec.observe(f, u);
        settle_pair(&mut rec, 120, (2, 1), hud(5, 0, 20, 20), ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        // Level 10 with no XP/goal numbers still records level 10 and gold 42.
        let lvl10 = HudRead { level: 10, xp: None, goal: None, gold: 42 };
        settle_pair(&mut rec, 1_000, (2, 1), lvl10, ([1, 2, 3, 4, 5], ["DA_Lux19"; 5]));
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.shops[0].level, None);
        assert_eq!((r.level, r.end_gold), (Some(10), Some(42)));
    }

    #[test]
    fn one_card_or_identical_reroll_is_uncertain_in_real_detector() {
        let s0 = shop_state(hud(7, 0, 60, 50), [1, 2, 3, 4, 5]);
        let one_diff = shop_state(hud(7, 0, 60, 48), [1, 2, 3, 4, 9]);
        let identical = shop_state(hud(7, 0, 60, 48), [1, 2, 3, 4, 5]);
        assert_eq!(infer(&s0, &one_diff, false, 0), Infer::Uncertain);
        assert_eq!(infer(&s0, &identical, false, 0), Infer::Uncertain);
    }

    #[test]
    fn matches_eog_rejects_missing_duration_and_mismatched_numeric_id() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("100"), 1_000_000);
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1; 5], ["DA_Lux19"; 5])), vec![]);
        rec.observe(f, u);
        assert!(!rec.matches_eog(200, Some(1_000_000)));
        assert!(!rec.matches_eog(100, None));
        assert!(rec.matches_eog(100, Some(1_005_000)));
    }

    #[test]
    fn scouting_resumes_on_own_view_and_stops_on_elimination() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        rec.enter_scouting(200);
        let (f, u) = frame(10_200, (2, 1), Some(hud(8, 0, 60, 77)), Some(([6; 5], ["DA_Jinx19"; 5])), vec![]);
        rec.observe(f, u);
        rec.confirm_own_view();
        settle_pair(&mut rec, 10_500, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        let flushed = rec.eliminate();
        let round = flushed[0].round.as_ref().unwrap();
        // Nothing of the scouted player's level 8 and 77 gold; the last balance is left to Riot's `gold_left`.
        assert_eq!((round.level, round.start_gold, round.end_gold), (Some(4), Some(20), None));
        assert!(round.partial);
        assert_eq!(flushed[0].finished_complete, Some(true));
        let (f, u) = frame(12_000, (2, 2), Some(hud(9, 0, 68, 99)), Some(([11; 5], ["DA_Vayne19"; 5])), vec![]);
        assert!(rec.observe(f, u).is_empty());
    }

    #[test]
    fn account_is_pinned_and_resolve_shop_unit_rejects_ambiguous_names() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1; 5], ["DA_Lux19"; 5])), vec![]);
        rec.observe(f, u);
        rec.sync_match(Some("other#euw"), Some("m1"), 1_000);
        assert_eq!(rec.end_game()[0].account.as_deref(), Some("ada#euw"));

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
        })).unwrap();
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Lux")).as_deref(), Some("DA_Lux19"));
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Akali")), None);
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Unknown")), None);
    }

    #[test]
    fn named_log_buy_commits_without_screen_and_skipped_label_clears_complete() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        rec.bought(150, Some("DA_Leona19".into()));
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!((r.buys, r.bought.as_slice(), r.partial), (1, &["DA_Leona19".to_string()][..], false));

        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 2_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        settle_pair(&mut rec, 500, (2, 3), hud(5, 0, 20, 32), ([6; 5], ["DA_Ekko19"; 5]));
        let ended = rec.end_game();
        assert_eq!(ended[1].finished_complete, Some(false));
        assert!(ended[1].round.as_ref().unwrap().partial);
    }

    #[test]
    fn log_buys_reconcile_late_screen_buys_doubles_and_screen_only_buys() {
        // Log buy with a screen buy 2 s later counts once.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        rec.bought(200, Some("DA_Leona19".into()));
        let (f, u) = frame(2_200, (2, 1), Some(hud(4, 0, 10, 16)), Some(([1, 1, 1, 1, 0], ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", ""])), vec![simple_action((2, 1), Action::Buy)]);
        rec.observe(f, u);
        let r = rec.end_game()[0].round.clone().unwrap();
        assert_eq!((r.buys, r.bought.as_slice(), r.partial), (1, &["DA_Leona19".to_string()][..], false));

        // Two quick buys of the same champion count twice (even if only one screen buy arrives).
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        rec.bought(200, Some("DA_Sett19".into()));
        rec.bought(360, Some("DA_Sett19".into()));
        let (f, u) = frame(800, (2, 1), Some(hud(4, 0, 10, 18)), Some(([1, 1, 1, 1, 0], ["DA_Lux19", "DA_Lux19", "DA_Lux19", "DA_Lux19", ""])), vec![simple_action((2, 1), Action::Buy)]);
        rec.observe(f, u);
        let r = rec.end_game()[0].round.clone().unwrap();
        assert_eq!((r.buys, r.bought.as_slice(), r.partial), (2, &["DA_Sett19".to_string(), "DA_Sett19".to_string()][..], false));

        // Screen buy with no log still counts.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m3"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1, 2, 3, 4, 5], ["DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19", "DA_Sett19"]));
        let (f, u) = frame(400, (2, 1), Some(hud(4, 0, 10, 19)), Some(([1, 2, 3, 4, 0], ["DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19", ""])), vec![simple_action((2, 1), Action::Buy)]);
        rec.observe(f, u);
        let r = rec.end_game()[0].round.clone().unwrap();
        assert_eq!((r.buys, r.bought.as_slice(), r.partial), (1, &["DA_Sett19".to_string()][..], false));
    }

    #[test]
    fn round_boundary_and_scouting_and_elimination_respect_buy_ownership() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        rec.bought(900, Some("DA_Leona19".into()));
        // Round switches to 2-2, delayed Action::Buy for 2-1 arrives after switch.
        let (f, u) = frame(1_000, (2, 2), Some(hud(4, 2, 10, 22)), Some(([6; 5], ["DA_Ekko19"; 5])), vec![simple_action((2, 1), Action::Buy)]);
        let mut out = rec.observe(f, u);
        // Scouting and elimination both ignore subsequent buys.
        rec.enter_scouting(1_200);
        rec.bought(1_300, Some("DA_Other19".into()));
        rec.confirm_own_view();
        out.extend(rec.eliminate());
        rec.bought(2_000, Some("DA_Late19".into()));
        let rounds: Vec<_> = out.into_iter().filter_map(|o| o.round).collect();
        assert_eq!((rounds[0].round.as_str(), rounds[0].buys, rounds[0].bought.as_slice()), ("2-1", 1, &["DA_Leona19".to_string()][..]));
        assert_eq!((rounds[1].round.as_str(), rounds[1].buys, rounds[1].bought.as_slice()), ("2-2", 0, &[][..]));
    }

    #[test]
    fn third_two_star_infers_one_three_star_with_or_without_log_line() {
        // Without a 3★ line (Seraphine).
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (3, 2), hud(6, 0, 36, 40), ([1; 5], ["DA_Lux19"; 5]));
        rec.star_up(500, "DA_Seraphine19_Indie".into(), 2, false);
        rec.star_up(10_000, "DA_Seraphine19_Indie".into(), 2, false);
        rec.star_up(20_000, "DA_Seraphine19_Indie".into(), 2, false);
        let ups: Vec<_> = rec.end_game()[0].round.as_ref().unwrap().star_ups.iter().map(|u| u.stars).collect();
        assert_eq!(ups, [2, 2, 2, 3]);

        // With a 3★ line right after the third 2★ (Kennen/Jax/Nasus): never doubled, count resets.
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m2"), 1_000);
        settle_pair(&mut rec, 0, (3, 2), hud(6, 0, 36, 40), ([1; 5], ["DA_Lux19"; 5]));
        rec.star_up(500, "DA_Kennen19".into(), 2, false);
        rec.star_up(1_000, "DA_Kennen19".into(), 2, false);
        rec.star_up(1_500, "DA_Kennen19".into(), 2, false);
        rec.star_up(1_510, "DA_Kennen19".into(), 3, false);
        rec.star_up(2_000, "DA_Kennen19".into(), 2, false);
        let ups: Vec<_> = rec.end_game()[0].round.as_ref().unwrap().star_ups.iter().map(|u| u.stars).collect();
        assert_eq!(ups, [2, 2, 2, 3, 2]);
    }

    #[test]
    fn scout_then_return_in_one_log_batch_keeps_recording() {
        let mut log = super::super::client_log::ClientLog::fake(&[
            super::super::client_log::line(200, &super::super::client_log::augment([1, 0, 0, 0, 1, 0])),
            super::super::client_log::line(0, &super::super::client_log::augment([1, 0, 0, 0, 0, 0])),
        ]);
        let update = log.poll();
        assert_eq!(update.view_scouting, Some(false));
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        if update.view_scouting == Some(true) { rec.enter_scouting(300); }
        else if update.view_scouting == Some(false) { rec.confirm_own_view(); }
        settle_pair(&mut rec, 400, (2, 1), hud(4, 0, 10, 18), ([6; 5], ["DA_Ekko19"; 5]));
        let ended = rec.end_game();
        assert_eq!(ended[0].round.as_ref().unwrap().end_gold, Some(18));
        assert!(!ended[0].round.as_ref().unwrap().partial);
        assert_eq!(ended[0].finished_complete, Some(true));
    }

    #[test]
    fn duplicate_buy_log_within_window_does_not_double_push() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1, 2, 3, 4, 5], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19"]));
        let (f, u) = frame(300, (2, 1), Some(hud(4, 0, 10, 17)), Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])), vec![simple_action((2, 1), Action::Buy)]);
        rec.observe(f, u);
        rec.bought(550, Some("DA_Leona19".into()));
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.buys, 1);
        assert_eq!(r.bought, ["DA_Leona19"]);
        assert!(!r.partial);
    }

    #[test]
    fn boundary_income_and_free_shop_wait_for_confirmed_label() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (2, 1), hud(4, 0, 10, 20), ([1; 5], ["DA_Lux19"; 5]));
        // Raw label flips to 2-2 with income + free shop B; old round stays untouched.
        let (f, u) = frame_raw(1_000, (2, 1), (2, 2), Some(hud(4, 2, 10, 26)), Some(([6; 5], ["DA_Ekko19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame_raw(1_120, (2, 2), (2, 2), Some(hud(4, 2, 10, 26)), Some(([6; 5], ["DA_Ekko19"; 5])), vec![], false);
        rec.observe(f, u);
        let ended = rec.end_game();
        let r21 = ended[0].round.as_ref().unwrap();
        let r22 = ended[1].round.as_ref().unwrap();
        assert_eq!(r21.end_gold, Some(20));
        assert_eq!(r21.shops.len(), 1);
        assert_eq!(r22.start_gold, Some(26));
        assert_eq!(r22.shops.len(), 1);
        assert_eq!(r22.shops[0].units[0].as_deref(), Some("DA_Ekko19"));
        assert!(!r21.partial && !r22.partial);
    }

    #[test]
    fn long_gap_clears_complete() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("ada#euw"), Some("m1"), 1_000);
        settle_pair(&mut rec, 0, (1, 3), hud(3, 0, 6, 4), ([1; 5], ["DA_Lux19"; 5]));
        rec.pause(1_000);
        settle_pair(&mut rec, 95_000, (1, 3), hud(3, 0, 6, 4), ([1; 5], ["DA_Lux19"; 5]));
        let ended = rec.end_game();
        assert_eq!(ended[0].finished_complete, Some(false));
        assert!(ended[0].round.as_ref().unwrap().partial);
    }
}
