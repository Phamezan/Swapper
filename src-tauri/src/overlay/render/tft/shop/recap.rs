//! Pure state machine recording own TFT gold, actions and shops per round.
//! Takes typed observations so tests need no screen, OCR or client log.
use super::super::cheat::{Action, Slot};
use crate::tft::{
    game_tracks::{TrackRound, TrackShop},
    model::Catalog,
};
use std::collections::VecDeque;

/// Matches `cheat.rs::BUY_MATCH` (700 ms).
const BUY_MATCH_MS: u64 = 700;
/// Long enough for a within-stage round-end timeline release (450 ms max hold).
const CLOSING_HOLD_MS: u64 = 900;
/// Uninterrupted pause long enough to mark the whole game track incomplete.
const LONG_GAME_GAP_MS: u64 = 90_000;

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
    pub round: Option<(u8, u8)>,
    pub action_round: Option<(u8, u8)>,
    pub round_split: bool,
    pub hud: Option<HudRead>,
    pub shop: Option<ShopRead>,
    pub actions: Vec<Action>,
    pub uncertain: bool,
    pub paused: bool,
}

impl Frame {
    pub(super) fn paused() -> Self {
        Self {
            at_ms: 0,
            round: None,
            action_round: None,
            round_split: false,
            hud: None,
            shop: None,
            actions: Vec::new(),
            uncertain: false,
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
        if outputs.is_empty() {
            return;
        }
        let Some(account) = crate::tft::augment_picks::active_account() else {
            return;
        };
        for out in outputs {
            crate::tft::game_tracks::record_round(
                &account,
                out.match_id.as_deref(),
                out.started_at,
                out.round,
                out.finished_complete,
            );
        }
    }

    pub(in super::super) fn sync_match(&mut self, match_id: Option<&str>, started_at: u64) {
        Self::flush(self.recorder.sync_match(match_id, started_at));
    }

    pub(in super::super) fn pause(&mut self) {
        self.recorder.pause(self.at_ms());
    }

    pub(in super::super) fn bought(&mut self, unit_id: Option<String>) {
        self.recorder.bought(self.at_ms(), unit_id);
    }

    pub(in super::super) fn observe(&mut self, mut frame: Frame, catalog: Option<&Catalog>) {
        frame.at_ms = self.at_ms();
        let units = frame
            .shop
            .as_ref()
            .map_or_else(|| std::array::from_fn(|_| None), |shop| resolve_shop_units(catalog, &shop.names));
        Self::flush(self.recorder.observe(frame, units));
    }

    pub(in super::super) fn end_game(&mut self) {
        Self::flush(self.recorder.end_game());
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Output {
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

struct OpenRound {
    label: (u8, u8),
    data: TrackRound,
    pending_shop: Option<PendingShop>,
    last_hud: Option<HudRead>,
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
        }
    }

    fn commit_shop(&mut self) {
        if let Some(shop) = self.pending_shop.take() {
            if !shop.locked_carry {
                self.data.shops.push(shop.into_track_shop());
            }
        }
    }

    fn finish(mut self) -> TrackRound {
        self.commit_shop();
        self.data
    }
}

#[derive(Clone, Debug)]
struct PendingBuy {
    at_ms: u64,
    round: (u8, u8),
    id: Option<String>,
    /// Index inside `round.bought` when a visual slot already appended an entry.
    bought_index: Option<usize>,
}

#[derive(Default)]
pub(super) struct Recorder {
    match_id: Option<String>,
    started_at: u64,
    saw_start: bool,
    long_gap: bool,
    current: Option<OpenRound>,
    closing: Option<(OpenRound, u64)>,
    last_shop_sigs: Option<[Slot; 5]>,
    last_settled_hud: Option<HudRead>,
    prev_raw_hud: Option<HudRead>,
    paused_since: Option<u64>,
    pause_snapshot: Option<(Option<HudRead>, Option<[Slot; 5]>, Option<(u8, u8)>)>,
    last_visual_shop: Option<(u64, [Slot; 5], [Option<String>; 5], Option<HudRead>)>,
    pending_visual_buys: VecDeque<PendingBuy>,
    pending_log_buys: VecDeque<(u64, Option<String>)>,
}

fn is_start_round(label: (u8, u8)) -> bool {
    label.0 == 1 || (label.0 == 2 && label.1 == 1)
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

fn skipped_round(prev: (u8, u8), next: (u8, u8)) -> bool {
    prev.0 == next.0 && next.1 > prev.1 + 1
}

/// Resolves five shop card OCR names to unique catalog champion ids, matching
/// `shop_ids`: no match or two ids for one name (e.g. Akali) returns `None`.
pub(super) fn resolve_shop_units(catalog: Option<&Catalog>, names: &[Option<String>; 5]) -> [Option<String>; 5] {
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

impl Recorder {
    pub(super) fn sync_match(&mut self, match_id: Option<&str>, started_at: u64) -> Vec<Output> {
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
                (None, None) => self.started_at != 0 && started_at != 0 && self.started_at != started_at,
            }
        };
        let mut out = Vec::new();
        if switch {
            out.extend(self.end_game());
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

    pub(super) fn pause(&mut self, at_ms: u64) {
        self.prev_raw_hud = None;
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
        self.prune_buy_buffers(at_ms);
        // Reconcile against a recent visual buy before appending a new name.
        if let Some(pos) = self.pending_visual_buys.iter().position(|entry| {
            at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS
                && match (entry.id.as_deref(), unit_id.as_deref()) {
                    (Some(v), Some(l)) => v == l,
                    (None, _) => true,
                    (Some(_), None) => true,
                }
        }) {
            let entry = self.pending_visual_buys.remove(pos).unwrap();
            if entry.bought_index.is_none() {
                if let Some(id) = unit_id {
                    self.push_bought_to_round(entry.round, id);
                }
            }
            return;
        }
        if let Some(id) = unit_id.clone() {
            if let Some(round) = self.current.as_mut() {
                round.data.bought.push(id);
            }
        }
        self.pending_log_buys.push_back((at_ms, unit_id));
    }

    pub(super) fn observe(&mut self, frame: Frame, units: [Option<String>; 5]) -> Vec<Output> {
        let mut out = Vec::new();
        self.prune_buy_buffers(frame.at_ms);
        out.extend(self.flush_closing_if_due(frame.at_ms));

        if frame.paused {
            self.pause(frame.at_ms);
            return out;
        }

        // First settle HUD (two consecutive identical own-view reads).
        let settled_hud = match frame.hud {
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

        // Switch rounds when confirmed round label advances.
        if let Some(label) = frame.round {
            let changed = self.current.as_ref().is_some_and(|cur| cur.label != label);
            if changed {
                let prev_label = self.current.as_ref().unwrap().label;
                if let Some(prev) = self.current.take() {
                    out.extend(self.park_closing(prev, frame.at_ms, frame.round_split));
                }
                let mut next = OpenRound::new(label);
                if skipped_round(prev_label, label) {
                    next.data.partial = true;
                }
                self.current = Some(next);
            } else if self.current.is_none() {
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

        if frame.round_split {
            if let Some((closing, _)) = self.closing.as_mut() {
                closing.data.partial = true;
            }
            if let Some(current) = self.current.as_mut() {
                current.data.partial = true;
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

        // Attribute released actions to either the closing round or the current round.
        if !frame.actions.is_empty() || frame.uncertain {
            let target = self.round_mut(frame.action_round.or(frame.round));
            if let Some(target) = target {
                if frame.uncertain {
                    target.data.partial = true;
                }
                let mut rolls_in_batch = 0u32;
                for action in frame.actions {
                    match action {
                        Action::Roll => {
                            target.data.rolls = target.data.rolls.saturating_add(1);
                            rolls_in_batch += 1;
                        }
                        Action::Lvl => target.data.xp_buys = target.data.xp_buys.saturating_add(1),
                        Action::Buy => target.data.buys = target.data.buys.saturating_add(1),
                        Action::Sell => target.data.sells = target.data.sells.saturating_add(1),
                    }
                }
                // Multiple rolls in one capture skip intermediate shops.
                if rolls_in_batch >= 2 {
                    target.data.partial = true;
                }
            }
        }

        // Record settled HUD on the current round.
        if let Some(hud) = settled_hud {
            self.last_settled_hud = Some(hud);
            if let Some(current) = self.current.as_mut() {
                if current.data.start_gold.is_none() {
                    current.data.start_gold = Some(hud.gold);
                }
                current.data.end_gold = Some(hud.gold);
                current.data.level = Some(hud.level);
                current.last_hud = Some(hud);
            }
        }

        // Track shops and visual emptied-slot buys.
        if let Some(shop) = frame.shop {
            let level = settled_hud
                .or(frame.hud)
                .map(|hud| hud.level)
                .or_else(|| self.last_settled_hud.map(|hud| hud.level));
            self.observe_visual_buy(frame.at_ms, &shop.slots, frame.hud.or(settled_hud));
            self.observe_shop(level, shop.slots, units, frame.hud.or(settled_hud));
            self.last_visual_shop = Some((frame.at_ms, shop.slots, self.current_shop_units(&shop.slots), frame.hud.or(settled_hud)));
        }

        out
    }

    pub(super) fn end_game(&mut self) -> Vec<Output> {
        let mut out = Vec::new();
        if let Some((closing, _)) = self.closing.take() {
            out.push(self.make_output(Some(closing.finish()), None));
        }
        if let Some(current) = self.current.take() {
            let complete = self.saw_start && !self.long_gap;
            out.push(self.make_output(Some(current.finish()), Some(complete)));
        } else if self.saw_start {
            out.push(self.make_output(None, Some(!self.long_gap)));
        }
        *self = Self::default();
        out
    }

    fn make_output(&self, round: Option<TrackRound>, finished_complete: Option<bool>) -> Output {
        Output {
            match_id: self.match_id.clone(),
            started_at: self.started_at,
            round,
            finished_complete,
        }
    }

    fn park_closing(&mut self, prev: OpenRound, at_ms: u64, force_flush: bool) -> Vec<Output> {
        let mut out = Vec::new();
        if let Some((older, _)) = self.closing.take() {
            out.push(self.make_output(Some(older.finish()), None));
        }
        if force_flush {
            out.push(self.make_output(Some(prev.finish()), None));
        } else {
            self.closing = Some((prev, at_ms + CLOSING_HOLD_MS));
        }
        out
    }

    fn flush_closing_if_due(&mut self, at_ms: u64) -> Vec<Output> {
        if self.closing.as_ref().is_some_and(|(_, due)| at_ms >= *due) {
            let (closing, _) = self.closing.take().unwrap();
            return vec![self.make_output(Some(closing.finish()), None)];
        }
        Vec::new()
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

    fn push_bought_to_round(&mut self, label: (u8, u8), id: String) {
        if let Some(round) = self.round_mut(Some(label)) {
            round.data.bought.push(id);
        }
    }

    fn current_shop_units(&self, slots: &[Slot; 5]) -> [Option<String>; 5] {
        if let Some(pending) = self.current.as_ref().and_then(|r| r.pending_shop.as_ref()) {
            if pending.slots == *slots {
                return pending.units.clone();
            }
        }
        std::array::from_fn(|_| None)
    }

    fn observe_visual_buy(&mut self, at_ms: u64, next_slots: &[Slot; 5], next_hud: Option<HudRead>) {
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
        // Match against a log buy that arrived slightly earlier.
        if let Some(pos) = self.pending_log_buys.iter().position(|(logged_at, logged_id)| {
            at_ms.saturating_sub(*logged_at) <= BUY_MATCH_MS
                && match (logged_id.as_deref(), id.as_deref()) {
                    (Some(l), Some(v)) => l == v,
                    _ => true,
                }
        }) {
            let (_, logged_id) = self.pending_log_buys.remove(pos).unwrap();
            // If the log line had no unit name, keep the uniquely resolved shop name.
            if logged_id.is_none() {
                if let (Some(unit_id), Some(current)) = (id, self.current.as_mut()) {
                    current.data.bought.push(unit_id);
                }
            }
            return;
        }
        let Some(current) = self.current.as_mut() else {
            return;
        };
        let bought_index = id.as_ref().map(|unit_id| {
            let index = current.data.bought.len();
            current.data.bought.push(unit_id.clone());
            index
        });
        let label = current.label;
        self.pending_visual_buys.push_back(PendingBuy {
            at_ms,
            round: label,
            id,
            bought_index,
        });
    }

    fn observe_shop(
        &mut self,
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
                let is_new = different >= 2 || (new_filled >= 2 && gold_dropped) || (filled >= 2 && gold_dropped);
                if is_new {
                    current.commit_shop();
                    current.pending_shop = Some(PendingShop::from_read(level, slots, units));
                    self.last_shop_sigs = Some(slots);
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
                            if pending.slots[i] == slots[i] && pending.units[i].is_none() && units[i].is_some() {
                                pending.units[i].clone_from(&units[i]);
                            }
                        }
                    }
                }
            }
            None => {
                // Keep a locked shop carried from the previous round from counting twice.
                let locked = self.last_shop_sigs.as_ref().is_some_and(|prev| {
                    let (_, filled, different) = shop_diff(prev, &slots);
                    different == 0 && filled == 0
                });
                let mut shop = PendingShop::from_read(level, slots, units);
                shop.locked_carry = locked;
                current.pending_shop = Some(shop);
                if !locked {
                    self.last_shop_sigs = Some(slots);
                }
            }
        }
    }

    fn prune_buy_buffers(&mut self, at_ms: u64) {
        self.pending_visual_buys
            .retain(|entry| at_ms.saturating_sub(entry.at_ms) <= BUY_MATCH_MS);
        self.pending_log_buys
            .retain(|(logged_at, _)| at_ms.saturating_sub(*logged_at) <= BUY_MATCH_MS);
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
        HudRead { level, xp, goal, gold }
    }

    fn frame(
        at_ms: u64,
        round: (u8, u8),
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
                action_round: Some(round),
                round_split: false,
                hud,
                shop,
                actions,
                uncertain,
                paused: false,
            },
            units,
        )
    }

    #[test]
    fn records_free_shop_rolls_buys_xp_sells_and_last_round_gold() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("m1"), 1_000);
        // Round 2-1: settled HUD at 20g, free shop A (Ahri fills in on read 2).
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["", "DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19"])), vec![], false);
        assert!(rec.observe(f, u).is_empty());
        let (f, u) = frame(120, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", "DA_Leona19"])), vec![], false);
        assert!(rec.observe(f, u).is_empty());
        // Buy slot 4 (Leona, 3g) — NOT a new shop.
        let (f, u) = frame(300, (2, 1), Some(hud(4, 0, 10, 17)), Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])), vec![Action::Buy], false);
        rec.observe(f, u);
        // Duplicate log purchase within 700ms does not double-push Leona.
        rec.bought(550, Some("DA_Leona19".into()));
        // Buy XP (4g) + settle at 13g.
        let (f, u) = frame(700, (2, 1), Some(hud(4, 4, 10, 13)), Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])), vec![Action::Lvl], false);
        rec.observe(f, u);
        // Sell (3g) -> 16g.
        let (f, u) = frame(900, (2, 1), Some(hud(4, 4, 10, 16)), Some(([1, 2, 3, 4, 0], ["DA_19_Ahri", "DA_Lux19", "DA_Ekko19", "DA_Garen19", ""])), vec![Action::Sell], false);
        rec.observe(f, u);
        // Roll (2g) -> new shop B, still level 4.
        let (f, u) = frame(1100, (2, 1), Some(hud(4, 4, 10, 14)), Some(([6, 7, 8, 9, 10], ["DA_Jinx19", "DA_Vi19", "", "DA_Zoe19", "DA_Zac19"])), vec![Action::Roll], false);
        rec.observe(f, u);
        let (f, u) = frame(1220, (2, 1), Some(hud(4, 4, 10, 14)), Some(([6, 7, 8, 9, 10], ["DA_Jinx19", "DA_Vi19", "", "DA_Zoe19", "DA_Zac19"])), vec![], false);
        rec.observe(f, u);
        // Advance to round 2-2 -> park 2-1, flush after closing hold.
        let (f, u) = frame(2000, (2, 2), Some(hud(5, 0, 20, 26)), Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(2120, (2, 2), Some(hud(5, 0, 20, 26)), Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(3000, (2, 2), Some(hud(5, 0, 20, 26)), Some(([11, 12, 13, 14, 15], ["DA_Vayne19"; 5])), vec![], false);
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

        // Game ends during 2-2: last round keeps gold at death (26) and marks complete.
        let ended = rec.end_game();
        assert_eq!(ended.len(), 1);
        assert_eq!(ended[0].finished_complete, Some(true));
        let last = ended[0].round.as_ref().unwrap();
        assert_eq!(last.round, "2-2");
        assert_eq!(last.end_gold, Some(26));
    }

    #[test]
    fn locked_shop_and_drag_cover_do_not_create_false_shops_or_partial() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("m1"), 1_000);
        let (f, u) = frame(0, (2, 1), Some(hud(6, 0, 36, 30)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(120, (2, 1), Some(hud(6, 0, 36, 30)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        // Drag covers cards (hud: None, shop: None, paused: false).
        let (f, u) = frame(300, (2, 1), None, None, vec![], false);
        rec.observe(f, u);
        // Uncovers with exact same shop.
        let (f, u) = frame(600, (2, 1), Some(hud(6, 0, 36, 30)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        // Round changes to 2-2 while locked: same shop signatures!
        let (f, u) = frame(2000, (2, 2), Some(hud(6, 2, 36, 36)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(2120, (2, 2), Some(hud(6, 2, 36, 36)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let ended = rec.end_game();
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
        rec.sync_match(Some("m1"), 1_000);
        let (f, u) = frame(0, (4, 2), Some(hud(7, 0, 60, 50)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(120, (4, 2), Some(hud(7, 0, 60, 50)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        // Two rolls between captures: records both visible shops and marks partial.
        let (f, u) = frame(300, (4, 2), Some(hud(7, 0, 60, 46)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![Action::Roll, Action::Roll], false);
        rec.observe(f, u);
        // Uncertain step keeps partial true.
        let (f, u) = frame(500, (4, 2), Some(hud(7, 0, 60, 42)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![], true);
        rec.observe(f, u);
        let ended = rec.end_game();
        let r = ended[0].round.as_ref().unwrap();
        assert_eq!(r.rolls, 2);
        assert_eq!(r.shops.len(), 2);
        assert!(r.partial);

        // Quiet scouting pause stays clean; spend during pause marks partial.
        let mut rec = Recorder::default();
        rec.sync_match(Some("m2"), 2_000);
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(120, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        rec.pause(200);
        let (f, u) = frame(1000, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(1120, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        rec.pause(2000);
        let (f, u) = frame(3000, (2, 1), Some(hud(4, 0, 10, 14)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![], false);
        rec.observe(f, u);
        let ended = rec.end_game();
        assert!(ended[0].round.as_ref().unwrap().partial);
    }

    #[test]
    fn action_attributed_to_closing_round_and_new_match_flushes_old() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("m1"), 1_000);
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(120, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        // Round ticks to 2-2, then buffered roll from 2-1 releases 200ms later.
        let (f, u) = frame(500, (2, 2), Some(hud(4, 2, 10, 25)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![], false);
        rec.observe(f, u);
        let (mut f, u) = frame(700, (2, 2), Some(hud(4, 2, 10, 25)), Some(([6, 7, 8, 9, 10], ["DA_Ekko19"; 5])), vec![Action::Roll], false);
        f.action_round = Some((2, 1));
        rec.observe(f, u);
        // New match flushes both 2-1 and 2-2 immediately.
        let switched = rec.sync_match(Some("m2"), 5_000);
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
            "champion_traits": {"DA_AkaliKDA19": {"trait": 1}, "DA_Akali_TrueDamage19": {"trait": 1}, "DA_Lux19": {"trait": 1}}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
        })).unwrap();
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Lux")).as_deref(), Some("DA_Lux19"));
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Akali")), None);
        assert_eq!(resolve_shop_unit(Some(&catalog), Some("Unknown")), None);
        assert_eq!(resolve_shop_unit(Some(&catalog), None), None);
    }

    #[test]
    fn long_gap_marks_game_incomplete_and_quiet_short_pause_keeps_complete() {
        let mut rec = Recorder::default();
        rec.sync_match(Some("m1"), 1_000);
        let (f, u) = frame(0, (1, 3), Some(hud(3, 0, 6, 4)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        rec.pause(1_000);
        let (f, u) = frame(95_000, (1, 3), Some(hud(3, 0, 6, 4)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let ended = rec.end_game();
        assert_eq!(ended[0].finished_complete, Some(false));

        let mut rec = Recorder::default();
        rec.sync_match(Some("m2"), 2_000);
        let (f, u) = frame(0, (1, 3), Some(hud(3, 0, 6, 4)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        rec.pause(1_000);
        let (f, u) = frame(4_000, (1, 3), Some(hud(3, 0, 6, 4)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let ended = rec.end_game();
        assert_eq!(ended[0].finished_complete, Some(true));
        assert!(!ended[0].round.as_ref().unwrap().partial);
    }

    #[test]
    fn uuid_reconcile_keeps_current_round_and_updates_match_id() {
        let mut rec = Recorder::default();
        rec.sync_match(None, 1_000);
        let (f, u) = frame(0, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        let (f, u) = frame(120, (2, 1), Some(hud(4, 0, 10, 20)), Some(([1, 2, 3, 4, 5], ["DA_Lux19"; 5])), vec![], false);
        rec.observe(f, u);
        assert!(rec.sync_match(Some("m-uuid"), 1_200).is_empty());
        let ended = rec.end_game();
        assert_eq!(ended[0].match_id.as_deref(), Some("m-uuid"));
        assert_eq!(ended[0].started_at, 1_200);
        assert_eq!(ended[0].finished_complete, Some(true));
    }
}
