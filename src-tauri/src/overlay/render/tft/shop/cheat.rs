//! Screen-only Cheat Code tracking. The worker observes one game frame at a time;
//! no game process memory, hooks or input injection are used.
use super::{
    super::cheat::{self, Presence, ShopState, Signal, Slot},
    Bounds, Duration, GrayImage, Row, field, number, title, GOLD, LEVEL, XP,
    client_log::Observation, diagnostic, icon, strip_bar,
    Instant,
};
use image::imageops;
use windows::Media::Ocr::OcrEngine;
use std::{collections::VecDeque, sync::OnceLock};

const MAX_ROUND_DELAY_MS: u64 = 1500;
/// Short reorder buffer for captures and log-only buys.
const HOLD: Duration = Duration::from_millis(300);
/// An even spend above two gold could be multiple rolls or a roll plus a buy.
const MIXED_HOLD: Duration = Duration::from_millis(450);
/// Purchase lines arrive 259–425 ms after the visual buy in the recording.
const BUY_MATCH: Duration = Duration::from_millis(700);
/// A drag can hide the visually purchased slot for several seconds.
const LOG_ONLY_MATCH: Duration = Duration::from_secs(3);
const BENCH_RECT: [i32; 4] = [27, 71, 48, 10];
/// The round crop spans both places the stage label takes: left from stage 2 on,
/// right in stage 1, whose row of rounds is shorter. Units of a 1132 px tall game.
const ROUND_LEFT: i32 = -204;
const ROUND_WIDTH: i32 = 108;
const ROUND_SPOTS: [[u32; 2]; 2] = [[6, 42], [58, 50]];
/// The icon leaves the screen for up to 5 s during camera moves, so only a
/// longer absence means the augment is gone.
const ABSENT_HOLD: Duration = Duration::from_secs(10);

#[derive(Clone, Copy, PartialEq)]
struct RawHud {
    level: usize,
    xp: usize,
    goal: usize,
    gold: usize,
}

impl RawHud {
    fn shop_state(self, slots: [Slot; 5], bench: u64) -> ShopState {
        ShopState { level: self.level, xp: self.xp, goal: self.goal, gold: self.gold, slots, bench }
    }
}

#[cfg(test)]
pub(super) fn crop_region(pixels: &[u32], width: usize, x: i32, y: i32, w: i32, h: i32) -> Option<Vec<u32>> {
    if x < 0 || y < 0 || w <= 0 || h <= 0 { return None; }
    let height = pixels.len() / width;
    if x + w > width as i32 || y + h > height as i32 { return None; }
    let mut out = Vec::with_capacity((w * h) as usize);
    for row in y..y + h {
        let start = row as usize * width + x as usize;
        out.extend_from_slice(&pixels[start..start + w as usize]);
    }
    Some(out)
}

fn occupied(crop: &GrayImage) -> bool {
    crop.as_raw().iter().filter(|&&p| p > 145).take(4).count() == 4
}

fn slot_signature(crop: &GrayImage) -> Slot {
    if !occupied(crop) { return Slot { occupied: false, signature: 0 }; }
    let mut hash = 0xcbf29ce484222325u64;
    let mut bright = 0usize;
    for &p in crop.as_raw() {
        let bit = if p > 145 { bright += 1; 255u8 } else { 0u8 };
        hash ^= u64::from(bit);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    Slot { occupied: true, signature: hash ^ bright as u64 }
}

fn same_title(first: &GrayImage, next: &GrayImage) -> bool {
    if first.dimensions() != next.dimensions() || first.as_raw().is_empty() { return false; }
    let ink = |v: u8| f64::from(((i32::from(v) - 110) * 255 / 110).clamp(0, 255));
    let (mut sum_a, mut sum_b, mut aa, mut bb, mut ab) = (0., 0., 0., 0., 0.);
    for (&a, &b) in first.as_raw().iter().zip(next.as_raw()) {
        let (a, b) = (ink(a), ink(b));
        sum_a += a;
        sum_b += b;
        aa += a * a;
        bb += b * b;
        ab += a * b;
    }
    let count = first.as_raw().len() as f64;
    let var_a = count * aa - sum_a * sum_a;
    let var_b = count * bb - sum_b * sum_b;
    var_a > 0. && var_b > 0.
        && (count * ab - sum_a * sum_b) / (var_a * var_b).sqrt() >= 0.93
}

struct Title {
    crop: GrayImage,
    reference: Slot,
    visible: bool,
}

impl Title {
    fn new(crop: GrayImage) -> Self {
        let reference = slot_signature(&crop);
        Self { crop, reference, visible: reference.occupied }
    }

    fn slot(&self) -> Slot {
        if self.visible { self.reference } else { Slot { occupied: false, signature: 0 } }
    }

    fn update(&mut self, crop: GrayImage) {
        self.visible = occupied(&crop);
        // A brief cover hides the card without replacing its last occupied reference.
        if !self.visible { return; }
        // Keep the first matching crop so successive small changes cannot drift to another name.
        if self.reference.occupied && same_title(&self.crop, &crop) { return; }
        let mut next = Self::new(crop);
        if self.reference == next.reference {
            next.reference.signature = next.reference.signature.wrapping_add(1);
        }
        *self = next;
    }
}

pub(super) fn round_bounds(game: Bounds) -> [i32; 4] {
    let scale = |p| p * game.height / icon::REFERENCE_HEIGHT;
    [game.width / 2 + scale(ROUND_LEFT), game.height * 4 / 1000,
        scale(ROUND_WIDTH), game.height * 31 / 1000]
}

/// Windows OCR often returns nothing for one short label, so it reads three
/// copies of the label's ink and they must agree.
fn read_round(engine: &OcrEngine, crop: &GrayImage) -> Option<(u8, u8)> {
    ROUND_SPOTS.iter().find_map(|&[x, w]| {
        let scale = |p| p * crop.width() / ROUND_WIDTH as u32;
        let spot = imageops::crop_imm(crop, scale(x), 0, scale(w), crop.height()).to_image();
        let ink = |x, y| spot.get_pixel(x, y)[0] >= 130;
        let columns = |x: &u32| (0..spot.height()).any(|y| ink(*x, y));
        let rows = |y: &u32| (0..spot.width()).any(|x| ink(x, *y));
        let (left, top) = ((0..spot.width()).find(columns)?, (0..spot.height()).find(rows)?);
        let (right, bottom) = ((0..spot.width()).rfind(columns)?, (0..spot.height()).rfind(rows)?);
        let label = imageops::crop_imm(&spot, left, top, right - left + 1, bottom - top + 1).to_image();
        let pad = (label.height() / 3).max(2);
        let step = label.width() + label.height() / 2;
        let mut line = GrayImage::from_pixel(3 * step + pad, label.height() + 2 * pad, image::Luma([30]));
        for i in 0..3 {
            imageops::replace(&mut line, &label, (pad + i * step).into(), pad.into());
        }
        let text: Vec<char> = field(engine, &line)?.chars().filter(|c| !c.is_whitespace()).collect();
        parse_repeated_round(&text)
    })
}

/// Parses three agreeing OCR copies of a stage label; allows `s-11` as `s-1`
/// (stages have at most 7 rounds, 4 in stage 1) and a leading `s`/`S` as `5`.
fn parse_repeated_round(text: &[char]) -> Option<(u8, u8)> {
    let third = text.len() / 3;
    if text.len() % 3 != 0 || !matches!(third, 3 | 4)
        || text[..third] != text[third..2 * third] || text[..third] != text[2 * third..]
    {
        return None;
    }
    let stage = match text[0] {
        's' | 'S' => '5',
        c => c,
    };
    let round = if third == 4 {
        if text[2..4] != ['1', '1'] { return None; }
        '1'
    } else {
        text[2]
    };
    parse_round(&[stage, text[1], round].into_iter().collect::<String>())
}

pub(super) fn bench_bounds(game: Bounds) -> [i32; 4] {
    let [x, y, w, h] = BENCH_RECT;
    [game.width * x / 100, game.height * y / 100, game.width * w / 100, game.height * h / 100]
}

fn bench_grid(pixels: &[u32], game: Bounds) -> GrayImage {
    let [x, y, w, h] = bench_bounds(game);
    if w < 16 || h < 6 { return GrayImage::new(16, 6); }
    GrayImage::from_fn(16, 6, |cx, cy| {
        let (cx, cy) = (cx as i32, cy as i32);
        let x0 = x + cx * w / 16;
        let x1 = x + (cx + 1) * w / 16;
        let y0 = y + cy * h / 6;
        let y1 = y + (cy + 1) * h / 6;
        let mut sum = 0u32;
        for yy in y0..y1 {
            for xx in x0..x1 {
                sum += (pixels[(yy * game.width + xx) as usize] >> 8) & 255;
            }
        }
        image::Luma([(sum / ((x1 - x0) * (y1 - y0)) as u32) as u8])
    })
}

pub(super) struct Scene {
    pub round: Option<GrayImage>,
    pub bench: GrayImage,
    pub icons: [Option<image::RgbImage>; 2],
}

impl Scene {
    pub(super) fn sample(game: Bounds, pixels: &[u32]) -> Option<Self> {
        if game.width <= 0 || game.height <= 0 || pixels.len() != game.width as usize * game.height as usize { return None; }
        let mut icons = icon::sample(game, pixels);
        super::corpus::mask_icons(game, &mut icons);
        Some(Self {
            round: super::choice::crop(game, pixels, round_bounds(game)),
            bench: bench_grid(pixels, game),
            icons,
        })
    }

    fn bench_hash(&self) -> u64 {
        // Only cell averages cross the recorder boundary, with no board imagery.
        self.bench.as_raw().iter().fold(0xcbf29ce484222325, |hash, &p| {
            (hash ^ u64::from(p)).wrapping_mul(0x100000001b3)
        })
    }
}

fn parse_round(text: &str) -> Option<(u8, u8)> {
    if !text.chars().all(|c| c.is_ascii_digit() || c.is_whitespace() || matches!(c, '-' | '–' | '—')) {
        return None;
    }
    let compact: String = text.chars().filter(|c| c.is_ascii_digit() || matches!(c, '-' | '–' | '—')).collect();
    let mut parts = compact.split(['-', '–', '—']);
    let stage: u8 = parts.next()?.parse().ok()?;
    let round: u8 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || !(1..=9).contains(&stage) || !(1..=9).contains(&round) {
        return None;
    }
    Some((stage, round))
}

fn stable_value<T: Clone + PartialEq>(raw: Option<T>, previous: &mut Option<Option<T>>, confirmed: &mut Option<T>) -> bool {
    match raw {
        Some(value) => {
            let same = *previous == Some(Some(value.clone()));
            *previous = Some(Some(value.clone()));
            if same && *confirmed != Some(value.clone()) {
                *confirmed = Some(value);
                return true;
            }
        }
        None => *previous = None,
    }
    false
}

/// Shop captured at a roll's own timestamp (only attached to `Action::Roll`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct RollShop {
    pub level: Option<u8>,
    pub slots: [Slot; 5],
    pub names: [Option<String>; 5],
    /// Cost no gold. Recap only: never a Cheat Code step.
    pub free: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct TimedAction {
    pub round: Option<(u8, u8)>,
    pub action: cheat::Action,
    pub roll_shop: Option<RollShop>,
}

fn attach_roll_shop(
    more: Vec<cheat::Action>,
    at: Instant,
    seen: &Option<(ShopState, bool)>,
    names: Option<[Option<String>; 5]>,
) -> Vec<(Instant, cheat::Action, Option<RollShop>)> {
    let last_roll = more.iter().rposition(|&a| a == cheat::Action::Roll);
    let roll_shop = seen.as_ref().and_then(|(state, _)| {
        last_roll?;
        Some(RollShop {
            level: u8::try_from(state.level).ok(),
            slots: state.slots,
            names: names.unwrap_or_default(),
            free: false,
        })
    });
    more.into_iter()
        .enumerate()
        .map(|(i, action)| {
            let shop = (Some(i) == last_roll).then(|| roll_shop.clone()).flatten();
            (at, action, shop)
        })
        .collect()
}

/// Order actions by capture time, using line time for buys with no visual match.
#[derive(Default)]
struct Timeline {
    /// `None` breaks the chain: the next state has nothing to compare with.
    queue: VecDeque<(Instant, Option<(ShopState, bool)>)>,
    /// OCR names pushed in lockstep with `queue` so released rolls carry their own capture shop.
    queue_names: VecDeque<Option<[Option<String>; 5]>>,
    buys: Vec<Instant>,
    unmatched_visual_buys: VecDeque<Instant>,
    unmatched_log_buys: VecDeque<Instant>,
    previous: Option<ShopState>,
    /// Capture time of the last state that moved the sequence.
    applied: Option<Instant>,
}

impl Timeline {
    fn latest(&mut self) -> Option<&mut ShopState> {
        match self.queue.back_mut() {
            Some((_, seen)) => seen.as_mut().map(|(state, _)| state),
            None => self.previous.as_mut(),
        }
    }

    #[cfg(test)]
    fn see(&mut self, at: Instant, next: ShopState, grace: bool) {
        self.see_with_names(at, next, grace, None);
    }

    fn see_with_names(
        &mut self,
        at: Instant,
        mut next: ShopState,
        grace: bool,
        names: Option<[Option<String>; 5]>,
    ) {
        if let Some(latest) = self.latest() {
            // A buy always costs gold, so with gold not down an occupied slot
            // that reads empty is only covered: keep its last known card.
            if next.gold >= latest.gold {
                for i in 0..5 {
                    if latest.slots[i].occupied && !next.slots[i].occupied {
                        next.slots[i] = latest.slots[i];
                    }
                }
            }
            // Only the bench moves all the time: keep it current without queueing.
            if (ShopState { bench: latest.bench, ..next.clone() }) == *latest {
                latest.bench = next.bench;
                return;
            }
        }
        self.queue.push_back((at, Some((next, grace))));
        self.queue_names.push_back(names);
    }

    fn gap(&mut self, at: Instant) {
        if self.latest().is_some() {
            self.queue.push_back((at, None));
            self.queue_names.push_back(None);
        }
    }

    /// Extracts proven actions strictly before `cutoff` for recap without altering
    /// `self` (Cheat Code still resets on stage change). Returns `true` when any
    /// pending item could not be proven and will be dropped.
    fn rescue_before(
        &self,
        cutoff: Instant,
    ) -> (Vec<(Instant, cheat::Action, Option<RollShop>)>, bool) {
        let mut previous = self.previous.clone();
        let mut buys = self.buys.clone();
        let mut rescued = Vec::new();
        let mut had_dropped = false;
        for (idx, (at, seen)) in self.queue.iter().enumerate() {
            let at = *at;
            if at >= cutoff {
                // The stage change itself queues a gap, and quiet reads carry no action: neither loses anything.
                had_dropped |= previous.as_ref().is_some_and(|prev| self.queue.iter().skip(idx)
                    .filter_map(|(_, seen)| seen.as_ref())
                    .any(|(next, grace)| !matches!(cheat::infer(prev, next, *grace, 0), cheat::Infer::Quiet)));
                break;
            }
            let bought = buys.iter().filter(|&&buy| buy <= at).count();
            let next_capture = self.queue.get(idx + 1).map(|(next, _)| *next);
            let late_mix = |buy: Instant| {
                buy > at && buy <= at + MIXED_HOLD && next_capture.is_none_or(|next| buy < next)
            };
            let mixed = if let (Some(old), Some((new, grace))) = (&previous, seen) {
                old.gold.saturating_sub(new.gold) >= 4
                    && matches!(cheat::infer(old, new, *grace, 0), cheat::Infer::Actions(actions)
                        if actions.first() == Some(&cheat::Action::Roll))
                    && buys.iter().copied().any(late_mix)
            } else {
                false
            };
            if mixed {
                had_dropped = true;
                break;
            }
            let result = if let (Some(prev), Some((next, grace))) = (&previous, seen) {
                cheat::infer(prev, next, *grace, bought as u8)
            } else {
                cheat::Infer::Actions(vec![cheat::Action::Buy; bought])
            };
            match result {
                cheat::Infer::Actions(more) => {
                    let names = self.queue_names.get(idx).cloned().flatten();
                    let found = attach_roll_shop(more, at, seen, names);
                    // A buy here can repeat one already counted from the client log, so leave it unknown.
                    had_dropped |= found.iter().any(|(_, action, _)| *action == cheat::Action::Buy);
                    rescued.extend(found.into_iter().filter(|(_, action, _)| *action != cheat::Action::Buy));
                }
                cheat::Infer::Quiet => (),
                cheat::Infer::Uncertain => {
                    had_dropped = true;
                    break;
                }
            }
            buys.retain(|&buy| buy > at);
            previous = seen.as_ref().map(|(state, _)| state.clone());
        }
        if !buys.is_empty() {
            had_dropped = true;
        }
        (rescued, had_dropped)
    }

    fn buy(&mut self, at: Instant) {
        if Self::match_buy(&mut self.unmatched_visual_buys, at) { return; }
        // An older unmatched line cannot be put back in order.
        if self.applied.is_none_or(|applied| at >= applied) { self.buys.push(at); }
    }

    fn change_stage(&mut self, buys: impl Iterator<Item = Instant>) {
        let mut visual = std::mem::take(&mut self.unmatched_visual_buys);
        for at in buys { Self::match_buy(&mut visual, at); }
        *self = Self { unmatched_visual_buys: visual, ..Self::default() };
    }

    fn match_buy(visual: &mut VecDeque<Instant>, logged: Instant) -> bool {
        while visual.front().is_some_and(|&seen| logged.saturating_duration_since(seen) > BUY_MATCH) {
            visual.pop_front();
        }
        if visual.front().is_some_and(|&seen| seen.saturating_duration_since(logged) <= HOLD) {
            visual.pop_front();
            true
        } else {
            false
        }
    }

    fn capture_hold(&self, seen: Option<&(ShopState, bool)>) -> Duration {
        if let (Some(old), Some((new, grace))) = (&self.previous, seen) {
            if old.gold.saturating_sub(new.gold) >= 4
                && matches!(cheat::infer(old, new, *grace, 0), cheat::Infer::Actions(actions)
                    if actions.first() == Some(&cheat::Action::Roll))
            {
                return MIXED_HOLD;
            }
        }
        HOLD
    }

    fn due(&self, now: Instant) -> bool {
        match self.queue.front() {
            Some((at, seen)) => now.saturating_duration_since(*at) >= self.capture_hold(seen.as_ref()),
            None => self.buys.iter().any(|&at| now.saturating_duration_since(at) >= HOLD),
        }
    }

    fn has_pending(&self) -> bool {
        !self.queue.is_empty() || !self.buys.is_empty()
    }

    fn has_before(&self, cutoff: Instant) -> bool {
        self.queue.front().is_some_and(|(at, _)| *at <= cutoff)
            || self.buys.iter().any(|&at| at <= cutoff)
    }

    /// Actions old enough to be final, each tagged with its capture time and roll shop,
    /// and the capture time of any uncertain step.
    fn release_timed(
        &mut self,
        now: Instant,
    ) -> (Vec<(Instant, cheat::Action, Option<RollShop>)>, Option<Instant>) {
        let due = |at: Instant| now.saturating_duration_since(at) >= HOLD;
        let mut actions = Vec::new();
        while self.due(now) {
            let Some((at, seen)) = self.queue.front() else { break };
            let at = *at;
            let bought = self.buys.iter().filter(|&&buy| buy <= at).count();
            // A late line inside an apparent multi-roll can reveal a mix. Leave
            // lines at or after the next capture for that capture to explain.
            let next_capture = self.queue.get(1).map(|(next, _)| *next);
            let late_mix = |buy| buy > at && buy <= at + MIXED_HOLD
                && next_capture.is_none_or(|next| buy < next);
            let mixed = self.capture_hold(seen.as_ref()) == MIXED_HOLD;
            let mixed = mixed && self.buys.iter().copied().any(late_mix);
            let result = if mixed {
                cheat::Infer::Uncertain
            } else if let (Some(previous), Some((next, grace))) = (&self.previous, seen) {
                cheat::infer(previous, next, *grace, bought as u8)
            } else {
                cheat::Infer::Actions(vec![cheat::Action::Buy; bought])
            };
            let uncertain = result == cheat::Infer::Uncertain;
            // Cards can change one capture before the gold does: that roll was paid for.
            let free_roll = bought == 0 && result == cheat::Infer::Quiet
                && matches!((&self.previous, seen), (Some(old), Some((new, false))) if cheat::is_free_roll(old, new)
                    && !self.queue.get(1).and_then(|(_, seen)| seen.as_ref())
                        .is_some_and(|(later, _)| later.slots == new.slots && later.gold < new.gold));
            if uncertain && !actions.is_empty() { break; }
            self.buys.retain(|&buy| buy > at && !(mixed && late_mix(buy)));
            let (_, seen) = self.queue.pop_front().unwrap();
            let names = self.queue_names.pop_front().flatten();
            let free_names = names.clone().filter(|_| free_roll);
            let found = actions.len();
            if let cheat::Infer::Actions(mut more) = result {
                let visual = if let (Some(previous), Some((next, grace))) = (&self.previous, &seen) {
                    match cheat::infer(previous, next, *grace, 0) {
                        cheat::Infer::Actions(visual) if visual.first() == Some(&cheat::Action::Buy) => visual.len(),
                        _ => 0,
                    }
                } else {
                    0
                };
                if visual > 0 {
                    self.unmatched_log_buys.retain(|&buy| at.saturating_duration_since(buy) <= LOG_ONLY_MATCH);
                    let matched = visual.min(self.unmatched_log_buys.len());
                    self.unmatched_log_buys.drain(..matched);
                    let remaining = visual - matched;
                    more.truncate(remaining.max(bought));
                    let pending = remaining.saturating_sub(bought);
                    self.unmatched_visual_buys.extend(std::iter::repeat_n(at, pending));
                    self.buys.sort_unstable();
                    self.buys.retain(|&buy| !Self::match_buy(&mut self.unmatched_visual_buys, buy));
                } else if !more.contains(&cheat::Action::Roll) {
                    let log_only = more.iter().filter(|&&action| action == cheat::Action::Buy).count();
                    self.unmatched_log_buys.extend(std::iter::repeat_n(at, log_only));
                }
                actions.extend(attach_roll_shop(more, at, &seen, names));
            }
            if actions.len() > found || mixed { self.applied = Some(at); }
            if free_roll {
                actions.extend(attach_roll_shop(vec![cheat::Action::Roll], at, &seen, free_names)
                    .into_iter()
                    .map(|(at, action, shop)| (at, action, shop.map(|shop| RollShop { free: true, ..shop }))));
            }
            self.previous = seen.map(|(state, _)| state);
            if uncertain { return (actions, Some(at)); }
        }
        self.unmatched_visual_buys.retain(|&at| now.saturating_duration_since(at) <= BUY_MATCH);
        // A buy with no later shop change stands alone.
        if self.queue.is_empty() {
            let mut remaining = Vec::new();
            for buy in self.buys.drain(..) {
                if due(buy) {
                    self.unmatched_log_buys.push_back(buy);
                    actions.push((buy, cheat::Action::Buy, None));
                } else {
                    remaining.push(buy);
                }
            }
            self.buys = remaining;
        }
        self.unmatched_log_buys.retain(|&at| now.saturating_duration_since(at) <= LOG_ONLY_MATCH);
        (actions, None)
    }

    /// Actions old enough to be final, and whether their order is unknown.
    #[cfg(test)]
    fn release(&mut self, now: Instant) -> (Vec<cheat::Action>, bool) {
        let (timed, uncertain_at) = self.release_timed(now);
        (timed.into_iter().map(|(_, action, _)| action).collect(), uncertain_at.is_some())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct RecapTap {
    pub round: Option<(u8, u8)>,
    pub raw_round: Option<(u8, u8)>,
    pub timed_actions: Vec<TimedAction>,
    pub uncertain_round: Option<(u8, u8)>,
    pub uncertain_ambiguous: bool,
    pub round_split: bool,
    pub has_pending: bool,
    pub hud: Option<(usize, Option<usize>, Option<usize>, usize)>,
    pub slots: Option<[Slot; 5]>,
}

#[derive(Default)]
pub(super) struct Detector {
    round: Option<(u8, u8)>,
    raw_round: Option<Option<(u8, u8)>>,
    raw_round_seen: Option<(u8, u8)>,
    transition_start: Option<Instant>,
    presence: Option<Option<u8>>,
    raw_presence: Option<Option<u8>>,
    absent_since: Option<Instant>,
    stage_cache: Option<(GrayImage, Option<(u8, u8)>)>,
    hud_cache: [Option<(GrayImage, String)>; 3],
    slot_crops: Option<([Title; 5], Row)>,
    timeline: Timeline,
    grace_until: Option<Instant>,
    last_debug: Option<Instant>,
    code_stage: Option<(u8, Vec<cheat::Action>)>,
    code_pending: Option<(u8, Vec<cheat::Action>)>,
    last_hud: Option<RawHud>,
    last_level10_gold: Option<(usize, usize)>,
    last_slots: Option<[Slot; 5]>,
    /// `(old_round, ambiguous_from, confirmed_at)` for within-stage round transitions.
    round_cutoffs: Vec<((u8, u8), Instant, Instant)>,
    recap_timed_actions: Vec<TimedAction>,
    recap_uncertain_round: Option<(u8, u8)>,
    recap_uncertain_ambiguous: bool,
    round_split: bool,
}

fn accept_code(
    stored: &mut Option<(u8, Vec<cheat::Action>)>,
    pending: &mut Option<(u8, Vec<cheat::Action>)>,
    stage: u8,
    read: Option<Vec<cheat::Action>>,
    table: &cheat::StageTable,
) -> Option<Vec<cheat::Action>> {
    let valid = read.filter(|code| table.codes.iter().any(|c| &c.steps == code));
    match valid {
        Some(code) => {
            let agreed = pending.as_ref().is_some_and(|(s, c)| *s == stage && c == &code);
            if agreed {
                *stored = Some((stage, code.clone()));
                *pending = None;
                Some(code)
            } else {
                *pending = Some((stage, code));
                None
            }
        }
        None => {
            *pending = None;
            None
        }
    }
}

impl Detector {
    pub(super) fn pause_shop(&mut self, now: Instant) {
        self.timeline.gap(now);
        self.slot_crops = None;
        self.raw_presence = None;
        self.absent_since = None;
        self.raw_round = None;
        self.raw_round_seen = None;
        self.transition_start = None;
        self.code_pending = None;
        self.last_hud = None;
        self.last_level10_gold = None;
        self.last_slots = None;
        self.recap_timed_actions.clear();
        self.recap_uncertain_round = None;
        self.recap_uncertain_ambiguous = false;
    }

    pub(super) fn recap_tap(&self) -> RecapTap {
        let hud = self
            .last_hud
            .map(|h| (h.level, Some(h.xp), Some(h.goal), h.gold))
            .or_else(|| self.last_level10_gold.map(|(level, gold)| (level, None, None, gold)));
        RecapTap {
            round: self.round,
            raw_round: self.raw_round_seen,
            timed_actions: self.recap_timed_actions.clone(),
            uncertain_round: self.recap_uncertain_round,
            uncertain_ambiguous: self.recap_uncertain_ambiguous,
            round_split: self.round_split,
            has_pending: self.timeline.has_pending(),
            hud,
            slots: self.last_slots,
        }
    }

    fn classify_time(&self, at: Instant) -> Option<(u8, u8)> {
        for &(old_round, ambig_from, confirmed_at) in &self.round_cutoffs {
            if at < ambig_from {
                return Some(old_round);
            }
            if at <= confirmed_at {
                return None;
            }
        }
        if let Some(start) = self.transition_start {
            if at >= start {
                return None;
            }
        }
        self.round
    }

    /// Something held is now old enough to apply.
    pub(super) fn due(&self, now: Instant) -> bool {
        self.timeline.due(now)
    }

    pub(super) fn round_label(&self) -> Option<(u8, u8)> {
        self.round
    }

    pub(super) fn verified_round(&self) -> bool {
        self.stage_cache.as_ref().is_some_and(|(_, round)| round.is_some())
    }

    fn stage(&mut self, engine: &OcrEngine, crop: Option<&GrayImage>, now: Instant) -> Option<(u8, u8)> {
        let Some(crop) = crop else {
            self.raw_round = None;
            self.raw_round_seen = None;
            return self.round;
        };
        let raw = match &self.stage_cache {
            Some((old, value)) if old == crop => *value,
            _ => {
                let value = read_round(engine, crop);
                self.stage_cache = Some((crop.clone(), value));
                value
            }
        };
        self.raw_round_seen = raw;
        if let Some(round) = raw {
            if self.round != Some(round) {
                self.grace_until = Some(now + Duration::from_millis(MAX_ROUND_DELAY_MS));
                if self.round.is_some() && self.transition_start.is_none() {
                    self.transition_start = Some(now);
                }
            } else {
                self.transition_start = None;
            }
        }
        let prev_round = self.round;
        if stable_value(raw, &mut self.raw_round, &mut self.round) {
            let ambig_from = self.transition_start.take().unwrap_or(now);
            if let Some(new_round) = self.round {
                if let Some(old_round) = prev_round {
                    if old_round.0 == new_round.0 && self.timeline.has_pending() {
                        self.round_cutoffs.push((old_round, ambig_from, now));
                    }
                }
                self.grace_until = Some(now + Duration::from_millis(MAX_ROUND_DELAY_MS));
                self.timeline.gap(now);
                self.slot_crops = None;
            }
        }
        self.round
    }

    /// Dragging a unit covers the cards but not the level and XP strip.
    fn covered(&mut self, engine: &OcrEngine, pixels: &[u32], width: usize) -> bool {
        let Some(goal) = self.timeline.latest().map(|state| state.goal) else { return false };
        let Some((_, row)) = &self.slot_crops else { return false };
        strip_bar(engine, *row, pixels, width).is_some_and(|[_, now]| now == goal)
    }

    fn read_hud_fields(
        &mut self,
        engine: &OcrEngine,
        row: Row,
        pixels: &[u32],
        width: usize,
    ) -> (Option<RawHud>, Option<(usize, usize)>) {
        let mut get = |i: usize, rect: [i32; 4], numeric: bool, blue: bool| -> Option<String> {
            let crop = row.crop(pixels, width, rect, blue)?;
            if let Some((old, text)) = &self.hud_cache[i] {
                if *old == crop { return Some(text.clone()); }
            }
            let text = if numeric { number(engine, &crop)?.to_string() } else { super::xp_bar_text(engine, &crop)? };
            self.hud_cache[i] = Some((crop, text.clone()));
            Some(text)
        };
        let Some(level) = get(0, LEVEL, true, false).and_then(|v| v.parse::<usize>().ok()) else {
            return (None, None);
        };
        let Some(gold) = get(2, GOLD, true, true).and_then(|v| v.parse::<usize>().ok()) else {
            return (None, None);
        };
        // Same reader as the planner's: OCR can put a space inside "16/68".
        let bar = get(1, XP, false, false).and_then(|bar| super::parse_bar(&bar));
        match bar {
            Some([xp, goal]) => (Some(RawHud { level, xp, goal, gold }), None),
            // Level 10 can hide the XP text: keep level and gold for the recap, never infer actions.
            None => (None, (level == 10).then_some((level, gold))),
        }
    }

    fn slots(&mut self, row: Row, pixels: &[u32], width: usize) -> Option<[Slot; 5]> {
        if let Some((_, old_row)) = &self.slot_crops {
            if *old_row != row {
                self.slot_crops = None;
            }
        }
        let crops: [GrayImage; 5] = std::array::from_fn(|i| row.crop(pixels, width, title(i), false).unwrap_or_default());
        if crops.iter().any(|c| c.width() == 0 || c.height() == 0) { return None; }
        let titles = match &mut self.slot_crops {
            Some((titles, _)) => {
                for (title, crop) in titles.iter_mut().zip(crops) {
                    title.update(crop);
                }
                titles
            }
            empty => &mut empty.insert((crops.map(Title::new), row)).0,
        };
        Some(std::array::from_fn(|i| titles[i].slot()))
    }

    pub(super) fn observe(
        &mut self,
        engine: &OnceLock<Option<OcrEngine>>,
        game: Bounds,
        scene: &Scene,
        strip: Bounds,
        strip_pixels: &[u32],
        full: &[u32],
        now: Instant,
        log: &Observation,
        shop_names: Option<&[Option<String>; 5]>,
    ) -> Signal {
        let mut signal = Signal::default();
        let Some(ocr) = engine.get_or_init(|| OcrEngine::TryCreateFromUserProfileLanguages().ok()).as_ref() else {
            return signal;
        };
        self.round_split = false;
        let previous_round = self.round;
        let previous_stage = self.round.map(|(stage, _)| stage);
        let stage_ambig_from = self.transition_start.unwrap_or(now);
        signal.stage = self.stage(ocr, scene.round.as_ref(), now).map(|(stage, _)| stage);
        let buys = log.buys.iter().filter_map(|&age| now.checked_sub(Duration::from_millis(age.into())));
        let mut rescued_actions = Vec::new();
        // Reconcile late lines from the old stage; rescue proven closing actions before dropping the rest.
        if previous_stage.is_some() && previous_stage != signal.stage {
            let (rescued, had_dropped) = self.timeline.rescue_before(stage_ambig_from);
            rescued_actions.extend(rescued.into_iter().map(|(_, action, roll_shop)| TimedAction {
                round: previous_round,
                action,
                roll_shop,
            }));
            if had_dropped {
                self.round_split = true;
            }
            self.round_cutoffs.clear();
            self.transition_start = None;
            self.timeline.change_stage(buys);
        } else {
            for at in buys { self.timeline.buy(at); }
        }
        let debug_dir = if diagnostic::enabled()
            && self.last_debug.is_none_or(|t| now.duration_since(t) >= Duration::from_secs(5))
        {
            self.last_debug = Some(now);
            crate::vault::data_root().ok().and_then(|root| {
                let dir = root.join("tft-vision-debug").join("cheat");
                std::fs::create_dir_all(&dir).ok()?;
                Some(dir)
            })
        } else {
            None
        };
        let mut raw = if log.choosing { None } else {
            match icon::detect_crops(game, &scene.icons, debug_dir.as_deref()) {
                Presence::Unknown => None,
                Presence::Absent => Some(None),
                Presence::Present(tier) => Some(Some(tier)),
            }
        };
        if raw == Some(None) && matches!(self.presence, Some(Some(_))) {
            if now.duration_since(*self.absent_since.get_or_insert(now)) < ABSENT_HOLD { raw = None; }
        } else {
            self.absent_since = None;
        }
        if raw.is_some() && self.raw_presence == raw {
            self.presence = raw;
        }
        self.raw_presence = raw;
        signal.presence = match self.presence {
            Some(Some(tier)) => Presence::Present(tier),
            Some(None) => Presence::Absent,
            None => Presence::Unknown,
        };
        if let Some(stage) = signal.stage {
            if self.code_stage.as_ref().is_some_and(|(s, _)| *s != stage) { self.code_stage = None; }
            if self.code_pending.as_ref().is_some_and(|(s, _)| *s != stage) { self.code_pending = None; }
        }
        if let Some((_, code)) = &self.code_stage {
            signal.code = Some(code.clone());
        } else if let Some(stage) = signal.stage {
            // Right after a round change the tooltip can still show the old stage's code.
            let settled = self.grace_until.is_none_or(|t| now >= t);
            if settled && matches!(signal.presence, Presence::Present(_)) {
                if let Some(table) = cheat::table_for_stage(stage).filter(|t| t.codes.len() > 1) {
                    let read = super::tooltip::read(ocr, game, full);
                    if let Some(code) = accept_code(&mut self.code_stage, &mut self.code_pending, stage, read, table) {
                        signal.code = Some(code);
                    }
                }
            }
        }
        let grace = self.grace_until.is_some_and(|t| now < t);
        let row = Row::find(strip_pixels, strip.width as usize);
        if let Some(row) = row {
            if self.slot_crops.as_ref().is_some_and(|(_, old)| *old != row) {
                self.timeline.gap(now);
            }
            let (hud, level10_gold) = self.read_hud_fields(ocr, row, strip_pixels, strip.width as usize);
            let slots = self.slots(row, strip_pixels, strip.width as usize);
            let bench = scene.bench_hash();
            self.last_hud = hud;
            self.last_level10_gold = level10_gold;
            self.last_slots = slots;
            if let (Some(hud), Some(slots)) = (hud, slots) {
                signal.level = Some(hud.level);
                self.timeline.see_with_names(now, hud.shop_state(slots, bench), grace, shop_names.cloned());
            } else if level10_gold.is_some() {
                self.timeline.gap(now);
            }
        } else if !self.covered(ocr, strip_pixels, strip.width as usize) {
            self.last_hud = None;
            self.last_level10_gold = None;
            self.last_slots = None;
            self.timeline.gap(now);
            self.slot_crops = None;
        } else {
            self.last_hud = None;
            self.last_level10_gold = None;
            self.last_slots = None;
        }
        let (timed, uncertain_at) = self.timeline.release_timed(now);
        signal.actions = timed.iter()
            .filter(|(_, _, shop)| !shop.as_ref().is_some_and(|shop| shop.free))
            .map(|(_, action, _)| *action)
            .collect();
        signal.uncertain = uncertain_at.is_some();
        rescued_actions.extend(timed.into_iter().map(|(at, action, roll_shop)| TimedAction {
            round: self.classify_time(at),
            action,
            roll_shop,
        }));
        self.recap_timed_actions = rescued_actions;
        let uncertain_class = uncertain_at.map(|at| self.classify_time(at));
        self.recap_uncertain_round = uncertain_class.flatten();
        self.recap_uncertain_ambiguous = matches!(uncertain_class, Some(None));
        self.round_cutoffs.retain(|&(_, _, confirmed)| self.timeline.has_before(confirmed));
        signal
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture_icon(frame: &mut [u32], game: Bounds, panel: bool) {
        fixture_icon_at(frame, game, panel, 0, None);
    }

    fn fixture_icon_at(frame: &mut [u32], game: Bounds, panel: bool, slot: i32, override_art: Option<&[u8]>) {
        let (bytes, x, y): (&[u8], _, _) = if panel {
            (include_bytes!("fixtures/cheat-panel-icon-crop.png"), 615, 255)
        } else {
            (include_bytes!("fixtures/cheat-board-icon-crop.png"), 500, 225)
        };
        let mut crop = image::load_from_memory(bytes).unwrap().to_rgba8();
        if let Some(art) = override_art {
            let (left, top, size) = if panel { (12, 9, 78) } else { (16, 13, 40) };
            for yy in top..top + size {
                for xx in left..left + size {
                    crop.put_pixel(xx, yy, image::Rgba([16, 17, 20, 255]));
                }
            }
            if !art.is_empty() {
                let art = image::load_from_memory(art).unwrap().to_rgba8();
                let art = imageops::resize(&art, size, size, imageops::FilterType::Triangle);
                imageops::overlay(&mut crop, &art, left.into(), top.into());
            }
        }
        // The popup lists augments downwards; on the board `slot` more augments
        // push the first one half a 40 px step left each.
        let (x, y) = if panel { (x, y + slot * 44) } else { (x - slot * 20, y) };
        paste(frame, game, &crop, x, y);
    }

    fn paste(frame: &mut [u32], game: Bounds, crop: &image::RgbaImage, x: i32, y: i32) {
        let scale = |p: i32| (p * game.height + 566) / 1132;
        let (x, y) = (game.width / 2 + scale(x - 1000), scale(y));
        let crop = imageops::resize(crop, scale(crop.width() as i32) as u32, scale(crop.height() as i32) as u32,
            imageops::FilterType::Triangle);
        for (dx, dy, p) in crop.enumerate_pixels() {
            let pixel = &mut frame[((y + dy as i32) * game.width + x + dx as i32) as usize];
            let background = pixel.to_be_bytes();
            let [r, g, b, a] = p.0.map(u32::from);
            let over = |value, old| ((value * a + u32::from(old) * (255 - a)) / 255) as u8;
            *pixel = u32::from_be_bytes([0, over(r, background[1]), over(g, background[2]), over(b, background[3])]);
        }
    }

    #[test]
    fn real_prismatic_icons_match_in_both_regions_at_game_scales() {
        crate::vault::with_test_data(|root| {
            for (width, height) in [(1920, 1080), (2560, 1440)] {
                let game = Bounds { x: -2560, y: 80, width, height };
                for panel in [false, true] {
                    let mut frame = vec![0x191b1d; (width * height) as usize];
                    fixture_icon(&mut frame, game, panel);
                    let presence = icon::detect(game, &frame, Some(root));
                    let report = std::fs::read_to_string(root.join("decision.json")).unwrap();
                    assert_eq!(presence, Presence::Present(2), "{width}x{height} panel={panel} {report}");
                }
            }
            assert_eq!(root.read_dir().unwrap().count(), 3);
            for (file, width, height) in [("board.png", 160, 80), ("panel.png", 116, 193)] {
                let crop = image::open(root.join(file)).unwrap();
                assert_eq!((crop.width(), crop.height()), (width * 1440 / 1132, height * 1440 / 1132));
            }
        });
    }

    #[test]
    fn tier_hue_and_shape_reject_empty_unrelated_and_misplaced_icons() {
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let mut frame = vec![0x191b1d; (game.width * game.height) as usize];
        assert_eq!(icon::detect(game, &frame, None), Presence::Absent);
        for (bytes, tier) in [
            (&include_bytes!("../loot/DA_CheatCode.webp")[..], 0),
            (&include_bytes!("../loot/DA_CheatCodeGold.webp")[..], 1),
        ] {
            let art = image::load_from_memory(bytes).unwrap().to_rgba8();
            let art = imageops::resize(&art, 42, 42, imageops::FilterType::Triangle);
            frame.fill(0x191b1d);
            paste(&mut frame, game, &art, 516, 237);
            assert_eq!(icon::detect(game, &frame, None), Presence::Present(tier));
            frame.fill(0x191b1d);
            paste(&mut frame, game, &art, 1100, 237);
            assert_eq!(icon::detect(game, &frame, None), Presence::Absent);
        }
        let radiant = image::load_from_memory(include_bytes!("../loot/RandomRadiantItem.webp")).unwrap().to_rgba8();
        let prismatic = image::load_from_memory(include_bytes!("../loot/DA_CheatCodePrismatic.webp")).unwrap().to_rgba8();
        for art in [radiant, imageops::rotate90(&prismatic)] {
            for (size, x, y) in [(42, 516, 237), (78, 626, 263)] {
                let art = imageops::resize(&art, size, size, imageops::FilterType::Triangle);
                frame.fill(0x191b1d);
                paste(&mut frame, game, &art, x, y);
                assert!(!matches!(icon::detect(game, &frame, None), Presence::Present(_)));
            }
        }
    }

    #[test]
    fn composited_tiers_and_negatives_cover_three_slots_and_scales() {
        let cases: [(Option<&[u8]>, Option<u8>); 7] = [
            (None, Some(2)),
            (Some(include_bytes!("../loot/DA_CheatCode.webp")), Some(0)),
            (Some(include_bytes!("../loot/DA_CheatCodeGold.webp")), Some(1)),
            (Some(include_bytes!("../loot/DA_CheatCodePrismatic.webp")), Some(2)),
            (Some(include_bytes!("fixtures/pandoras-items.webp")), None),
            (Some(include_bytes!("fixtures/pentakill-tour.webp")), None),
            (Some(&[]), None),
        ];
        let check = &|width: i32, height: i32, panel, slot| {
            let game = Bounds { x: 0, y: 0, width, height };
            let mut frame = vec![0x191b1d; (width * height) as usize];
            for (art, tier) in cases {
                frame.fill(0x191b1d);
                fixture_icon_at(&mut frame, game, panel, slot, art);
                let scene = Scene::sample(game, &frame).unwrap();
                let actual = icon::detect_crops(game, &scene.icons, None);
                if let Some(tier) = tier {
                    assert_eq!(actual, Presence::Present(tier), "{width} panel={panel} slot={slot} asset={}", art.is_some());
                } else {
                    assert!(!matches!(actual, Presence::Present(_)), "{width} panel={panel} slot={slot} false positive");
                }
            }
        };
        // Matching is slow unoptimized, so every size, place and slot gets its own thread.
        std::thread::scope(|threads| {
            for (width, height) in [(1600, 900), (1920, 1080), (2560, 1440)] {
                for panel in [false, true] {
                    for slot in 0..3 {
                        threads.spawn(move || check(width, height, panel, slot));
                    }
                }
            }
        });
    }

    /// Crops of the real 2560×1440 game: the gold icon, pasted where it sits as
    /// the first of one, two and three augments.
    #[test]
    fn gold_icon_stays_detected_when_more_augments_join_its_row() {
        let gold = image::load_from_memory(include_bytes!("fixtures/cheat-row-gold.png")).unwrap().to_rgba8();
        for (width, height) in [(1920, 1080), (2560, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            for extra in 0..3 {
                let mut frame = vec![0x9a948a; (width * height) as usize];
                // 41 px wide at 1132 tall, centred on 528 for a single augment.
                let left = 508 - extra * 20;
                paste(&mut frame, game, &imageops::resize(&gold, 41, 41, imageops::FilterType::Triangle), left, 238);
                for n in 1..=extra {
                    let other = image::RgbaImage::from_pixel(40, 41, image::Rgba([30, 30, 30, 255]));
                    paste(&mut frame, game, &other, left + 1 + n * 40, 238);
                }
                let scene = Scene::sample(game, &frame).unwrap();
                assert_eq!(icon::detect_crops(game, &scene.icons, None), Presence::Present(1), "{height}p +{extra}");
            }
        }
    }

    /// Stage bar crops (140×40 at 1132 tall, from x 770 of 2000) of real games.
    fn stage_scene(game: Bounds, bytes: &[u8]) -> Scene {
        let mut frame = vec![0x191b1d; (game.width * game.height) as usize];
        paste(&mut frame, game, &image::load_from_memory(bytes).unwrap().to_rgba8(), 770, 0);
        Scene::sample(game, &frame).unwrap()
    }

    #[test]
    fn stage_label_reads_in_both_of_its_places() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let cases: [(&[u8], (u8, u8)); 3] = [
            (include_bytes!("fixtures/round-1-3.png"), (1, 3)),
            (include_bytes!("fixtures/round-2-1.png"), (2, 1)),
            (include_bytes!("fixtures/round-3-1.png"), (3, 1)),
        ];
        for (width, height) in [(1920, 1080), (2560, 1440), (3440, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            for (bytes, round) in cases {
                let scene = stage_scene(game, bytes);
                assert_eq!(read_round(&engine, scene.round.as_ref().unwrap()), Some(round), "{width}x{height}");
            }
        }
    }

    /// XP stays the same all round, so one text the first OCR pass cannot read hid every roll of it.
    #[test]
    fn hud_reads_xp_that_starts_with_a_thin_one() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let lines = image::load_from_memory(include_bytes!("fixtures/live-hud-lines.png")).unwrap().to_rgb8();
        let pixels = lines.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect::<Vec<_>>();
        for (i, expected) in [(8, 16, 68), (9, 10, 68), (7, 12, 60)].into_iter().enumerate() {
            let row = Row { x: 0, y: i as i32 * 64, span: 1256 };
            let (hud, _) = Detector::default().read_hud_fields(&engine, row, &pixels, lines.width() as usize);
            assert_eq!(hud.map(|hud| (hud.level, hud.xp, hud.goal)), Some(expected));
        }
    }

    #[test]
    fn a_brief_icon_blackout_keeps_the_augment() {
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let strip = super::super::capture_strip(game);
        let blank = vec![0; (strip.width * strip.height) as usize];
        let mut frame = vec![0x191b1d; (game.width * game.height) as usize];
        let gone = Scene::sample(game, &frame).unwrap();
        fixture_icon(&mut frame, game, false);
        let shown = Scene::sample(game, &frame).unwrap();
        let (engine, mut detector, zero) = (OnceLock::new(), Detector::default(), Instant::now());
        let mut see = |ms, scene: &Scene| detector.observe(&engine, game, scene, strip, &blank,
            &frame, zero + Duration::from_millis(ms), &Observation::default(), None).presence;
        see(0, &shown);
        assert_eq!(see(250, &shown), Presence::Present(2));
        for ms in [500, 750, 5_500] { assert_eq!(see(ms, &gone), Presence::Present(2), "{ms}"); }
        see(10_600, &gone);
        assert_eq!(see(10_850, &gone), Presence::Absent);
    }

    #[test]
    #[ignore = "Release timing on synthetic game frames with tight HUD fixtures"]
    fn frame_timing() {
        for (width, height) in [(1920, 1080), (2560, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            let strip = super::super::capture_strip(game);
            let (shop, _) = super::super::fixture(strip.width as u32, height as u32);
            let mut frame = vec![0x191b1d; (width * height) as usize];
            for (dy, row) in shop.chunks_exact(strip.width as usize).enumerate() {
                let i = (strip.y as usize + dy) * width as usize + strip.x as usize;
                frame[i..i + row.len()].copy_from_slice(row);
            }
            fixture_icon(&mut frame, game, false);
            let engine = OnceLock::new();
            let mut scanner = super::super::Scanner::default();
            scanner.inset = strip.x;
            let mut detector = Detector::default();
            for tick in 0..7 {
                let start = Instant::now();
                let pixels = crop_region(&frame, width as usize, strip.x, strip.y, strip.width, strip.height).unwrap();
                let reading = super::super::read_frame(&mut scanner, &engine, strip, &pixels, true).unwrap().1;
                if tick > 0 { assert!(reading.hud.is_some()); }
                let shop_ms = start.elapsed().as_secs_f64() * 1000.;
                let signal = detector.observe(&engine, game, &Scene::sample(game, &frame).unwrap(), strip, &pixels, &frame, start, &Observation::default(), None);
                let total_ms = start.elapsed().as_secs_f64() * 1000.;
                if tick > 0 { assert_eq!(signal.presence, Presence::Present(2)); }
                println!("{width}x{height} tick={tick} shop={shop_ms:.2}ms cheat={:.2}ms total={total_ms:.2}ms", total_ms - shop_ms);
            }
        }
    }

    #[test]
    fn stage_label_reads_doubled_one_and_real_late_round_crops() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let cases: [(&[u8], (u8, u8)); 3] = [
            (include_bytes!("fixtures/round-5-1-rebuilt.png"), (5, 1)),
            (include_bytes!("fixtures/round-5-6-real.png"), (5, 6)),
            (include_bytes!("fixtures/round-6-1-real.png"), (6, 1)),
        ];
        for (bytes, expected) in cases {
            let crop = image::load_from_memory(bytes).unwrap().to_luma8();
            let raw = ROUND_SPOTS.iter().filter_map(|&[x, w]| {
                let scale = |p| p * crop.width() / ROUND_WIDTH as u32;
                let spot = imageops::crop_imm(&crop, scale(x), 0, scale(w), crop.height()).to_image();
                let ink = |x, y| spot.get_pixel(x, y)[0] >= 130;
                let columns = |x: &u32| (0..spot.height()).any(|y| ink(*x, y));
                let rows = |y: &u32| (0..spot.width()).any(|x| ink(x, *y));
                let (left, top) = ((0..spot.width()).find(columns)?, (0..spot.height()).find(rows)?);
                let (right, bottom) = ((0..spot.width()).rfind(columns)?, (0..spot.height()).rfind(rows)?);
                let label = imageops::crop_imm(&spot, left, top, right - left + 1, bottom - top + 1).to_image();
                let pad = (label.height() / 3).max(2);
                let step = label.width() + label.height() / 2;
                let mut line = GrayImage::from_pixel(3 * step + pad, label.height() + 2 * pad, image::Luma([30]));
                for i in 0..3 {
                    imageops::replace(&mut line, &label, (pad + i * step).into(), pad.into());
                }
                field(&engine, &line)
            }).collect::<Vec<_>>();
            assert_eq!(read_round(&engine, &crop), Some(expected), "{expected:?} raw={raw:?}");
        }
    }

    #[test]
    fn round_parser_accepts_hud_dashes_and_rejects_other_text() {
        assert_eq!(parse_round("2-6"), Some((2, 6)));
        assert_eq!(parse_round(" 4 – 2 "), Some((4, 2)));
        assert_eq!(parse_round("2—1"), Some((2, 1)));
        assert_eq!(parse_round("24"), None);
        assert_eq!(parse_round("2-6-1"), None);
        assert_eq!(parse_round("0-1"), None);
        assert_eq!(parse_round("5-11"), None);
        assert_eq!(parse_round(""), None);
        let chars = |s: &str| s.chars().collect::<Vec<_>>();
        assert_eq!(parse_repeated_round(&chars("5-15-15-1")), Some((5, 1)));
        assert_eq!(parse_repeated_round(&chars("5-115-115-11")), Some((5, 1)));
        assert_eq!(parse_repeated_round(&chars("s-1s-1s-1")), Some((5, 1)));
        assert_eq!(parse_repeated_round(&chars("S-11S-11S-11")), Some((5, 1)));
        assert_eq!(parse_repeated_round(&chars("5-115-15-1")), None);
        assert_eq!(parse_repeated_round(&chars("s-15-15-1")), None);
        assert_eq!(parse_repeated_round(&chars("5-125-125-12")), None);
        assert_eq!(parse_repeated_round(&chars("5-225-225-22")), None);
        assert_eq!(parse_repeated_round(&chars("5-s5-s5-s")), None);
        assert_eq!(parse_repeated_round(&chars("5-115-11")), None);
        assert_eq!(parse_repeated_round(&chars("0-110-110-11")), None);
    }

    fn shop(gold: usize, bench: u64, cards: [u64; 5]) -> ShopState {
        let slots = cards.map(|signature| Slot { occupied: signature != 0, signature });
        ShopState { level: 4, xp: 2, goal: 10, gold, slots, bench }
    }

    #[test]
    fn a_late_buy_line_is_applied_before_the_actions_that_followed_it() {
        use cheat::Action::{Buy, Roll, Sell};
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let full = [1, 2, 3, 4, 5];
        let bought = [1, 0, 3, 4, 5];
        let rolled = [6, 7, 8, 9, 10];

        // Either line timestamp is reconciled with the visual buy.
        for logged in [990, 1010] {
            let mut line = Timeline::default();
            line.see(at(0), shop(10, 1, full), false);
            line.see(at(1000), shop(8, 1, bought), false);
            line.see(at(1150), shop(9, 2, bought), false);
            line.buy(at(logged));
            assert_eq!(line.release(at(1200)), (vec![], false));
            assert_eq!(line.release(at(1310)), (vec![Buy], false));
            assert_eq!(line.release(at(1450)), (vec![Sell], false));
        }

        // Buy and roll between two captures, and roll then buy.
        for (cards, order) in [(rolled, [Buy, Roll]), ([6, 7, 0, 9, 10], [Roll, Buy])] {
            let mut line = Timeline::default();
            line.see(at(0), shop(10, 1, full), false);
            line.see(at(1100), shop(5, 1, cards), false);
            line.buy(at(1000));
            // The buy waits for the state that shows it.
            assert_eq!(line.release(at(1350)), (vec![], false));
            assert_eq!(line.release(at(1400)), (order.to_vec(), false));
        }

        // A buy with no shop change still counts, after the hold.
        let mut line = Timeline::default();
        line.buy(at(0));
        assert_eq!(line.release(at(299)), (vec![], false));
        assert_eq!(line.release(at(300)), (vec![Buy], false));

        // A line older than an action already applied is dropped.
        let mut line = Timeline::default();
        line.see(at(0), shop(10, 1, full), false);
        line.see(at(1000), shop(8, 1, rolled), false);
        assert_eq!(line.release(at(1300)), (vec![Roll], false));
        line.buy(at(900));
        assert!(!line.due(at(2000)));
    }

    #[test]
    fn the_shop_state_survives_a_drag_but_not_a_lost_hud() {
        use cheat::Action::Sell;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let cards = [1, 2, 3, 4, 5];
        let mut line = Timeline::default();
        line.see(at(0), shop(10, 1, cards), false);
        // The bench keeps animating; that alone queues nothing.
        line.see(at(250), shop(10, 2, cards), false);
        assert_eq!(line.release(at(600)), (vec![], false));
        line.see(at(2000), shop(13, 3, cards), false);
        assert_eq!(line.release(at(2300)), (vec![Sell], false));
        line.gap(at(3000));
        line.see(at(4000), shop(16, 4, cards), false);
        assert_eq!(line.release(at(4500)), (vec![], false));
    }

    #[test]
    fn shop_cover_and_uncover_with_same_gold_and_xp_is_quiet() {
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let full = [1, 2, 3, 4, 5];
        let empty = [0; 5];
        let mut line = Timeline::default();
        line.see(at(0), shop(5, 1, full), false);
        line.see(at(1000), shop(5, 2, empty), false);
        line.see(at(2000), shop(5, 3, full), false);
        line.see(at(3000), shop(5, 4, empty), false);
        line.see(at(4000), shop(5, 5, full), false);
        assert_eq!(line.release(at(5000)), (vec![], false));
        let full_state = shop(5, 1, full);
        let empty_state = shop(5, 2, empty);
        assert_eq!(cheat::infer(&full_state, &empty_state, false, 0), cheat::Infer::Quiet);
        assert_eq!(cheat::infer(&empty_state, &full_state, false, 0), cheat::Infer::Quiet);
    }

    #[test]
    fn selling_while_the_shop_is_covered_is_a_sell() {
        use cheat::Action::Sell;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let cards = [1, 2, 3, 4, 5];
        let mut line = Timeline::default();
        line.see(at(0), shop(5, 1, cards), false);
        assert_eq!(line.release(at(400)), (vec![], false));
        line.see(at(1000), shop(7, 2, [0; 5]), false);
        assert_eq!(line.release(at(1310)), (vec![Sell], false));
        line.see(at(1500), shop(7, 3, cards), false);
        assert_eq!(line.release(at(1900)), (vec![], false));
    }

    #[test]
    fn round_income_with_two_xp_and_new_cards_is_quiet() {
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let previous = shop(10, 1, [1, 2, 3, 4, 5]);
        let next = ShopState { xp: 4, ..shop(16, 1, [6, 7, 8, 9, 10]) };
        assert_eq!(cheat::infer(&previous, &next, false, 0), cheat::Infer::Quiet);
        let mut line = Timeline::default();
        line.see(at(0), previous, false);
        line.see(at(1000), next, false);
        assert_eq!(line.release(at(1400)), (vec![], false));
    }

    #[test]
    fn a_buy_while_the_shop_is_covered_counts_once() {
        use cheat::Action::Buy;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
        assert_eq!(line.release(at(400)), (vec![], false));
        line.buy(at(950));
        line.see(at(1000), shop(12, 1, [0; 5]), false);
        assert_eq!(line.release(at(1310)), (vec![Buy], false));
        line.see(at(1500), shop(12, 1, [1, 2, 3, 4, 0]), false);
        assert_eq!(line.release(at(1900)), (vec![], false));
    }

    #[test]
    fn covered_slots_do_not_each_count_as_a_buy() {
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        for (logged, expected) in [(0, (vec![], true)), (1, (vec![cheat::Action::Buy], false))] {
            let mut line = Timeline::default();
            line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
            if logged > 0 { line.buy(at(950)); }
            line.see(at(1000), shop(11, 1, [0; 5]), false);
            assert_eq!(line.release(at(1300)), expected);
        }
    }

    #[test]
    fn code_is_accepted_only_after_two_identical_full_matches() {
        let table = cheat::table_for_stage(3).unwrap();
        let first = table.codes[0].steps.clone();
        let second = table.codes[1].steps.clone();
        let (mut stored, mut pending) = (None, None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(first.clone()), table), None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(second.clone()), table), None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(first.clone()), table), None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(first.clone()), table), Some(first.clone()));
        assert_eq!(stored, Some((3, first.clone())));
        assert_eq!(pending, None);

        let (mut stored, mut pending) = (None, None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(first.clone()), table), None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(vec![cheat::Action::Roll]), table), None);
        assert_eq!(pending, None);
        assert_eq!(stored, None);
        assert_eq!(accept_code(&mut stored, &mut pending, 3, Some(first), table), None);
    }

    #[test]
    fn titles_keep_the_same_signature_across_backgrounds() {
        let roster: Vec<[String; 2]> = serde_json::from_str(include_str!("fixtures/set19-shop-roster.json")).unwrap();
        let mut names: Vec<_> = roster.iter().map(|[_, name]| name.as_str()).collect();
        names.sort_unstable();
        names.dedup();
        let sheet = image::load_from_memory(include_bytes!("fixtures/shop-title-sheet.png")).unwrap().to_luma8();
        assert_eq!(names.len() as u32 * 35, sheet.height());
        for (x, w, h) in [(0, 201, 35), (201, 149, 26), (350, 126, 22)] {
            let crop = |name| {
                let row = names.binary_search(&name).unwrap() as u32;
                imageops::crop_imm(&sheet, x, row * 35, w, h).to_image()
            };
            for (name, different) in [("Alune", "Annie"), ("Kayle", "Kayn")] {
                let first = crop(name);
                let mut background = first.clone();
                for pixel in background.pixels_mut().filter(|p| p[0] <= 110) {
                    pixel[0] = 110 - pixel[0];
                }
                // Also flip a dark pixel across the old hash threshold.
                let pixel = background.pixels_mut().find(|p| p[0] <= 110).unwrap();
                pixel[0] = 146;
                let mut title = Title::new(first.clone());
                let original = title.slot();
                assert_ne!(slot_signature(&background), original);
                let blank = GrayImage::new(w, h);
                title.update(blank.clone());
                assert!(!title.slot().occupied);
                title.update(background);
                assert_eq!(title.slot(), original, "{name} at width {w}");
                assert_eq!(title.crop, first, "matching crops keep the original reference");
                title.update(blank);
                assert!(!title.slot().occupied);
                title.update(crop(different));
                assert!(title.slot().occupied && title.slot() != original, "{name} vs {different} at width {w}");
            }
        }
        let flat = GrayImage::from_pixel(40, 10, image::Luma([200]));
        assert!(!same_title(&flat, &flat));
    }

    #[test]
    fn release_keeps_actions_and_uncertain_reads_in_order() {
        use cheat::Action::Buy;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        for (middle, end, first, second) in [
            ([1, 0, 3, 4, 5], [1, 0, 3, 4, 5], (vec![Buy], false), (vec![], true)),
            ([1, 2, 3, 4, 5], [1, 0, 3, 4, 5], (vec![], true), (vec![Buy], false)),
        ] {
            let mut line = Timeline::default();
            line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
            line.see(at(1000), shop(14, 1, middle), false);
            line.see(at(1100), shop(12, 1, end), false);
            assert_eq!(line.release(at(1400)), first);
            assert!(line.due(at(1400)));
            assert_eq!(line.release(at(1400)), second);
            assert!(!line.due(at(1400)));
        }
    }

    #[test]
    fn a_log_only_buy_is_reconciled_when_the_shop_shows_it() {
        use cheat::Action::Buy;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
        line.buy(at(700));
        assert_eq!(line.release(at(1000)), (vec![Buy], false));
        line.see(at(2000), shop(13, 1, [1, 0, 3, 4, 5]), false);
        assert_eq!(line.release(at(2300)), (vec![], false));
        line.see(at(2500), shop(11, 1, [1, 0, 0, 4, 5]), false);
        assert_eq!(line.release(at(2800)), (vec![Buy], false));
        line.buy(at(2920));
        assert_eq!(line.release(at(3300)), (vec![], false));
    }

    #[test]
    fn late_purchase_lines_cannot_advance_the_next_stage() {
        use cheat::Action::Buy;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
        line.see(at(1000), shop(12, 1, [1, 0, 0, 4, 5]), false);
        assert_eq!(line.release(at(1300)), (vec![Buy; 2], false));
        line.change_stage([at(1400)].into_iter());
        assert_eq!(line.unmatched_visual_buys.len(), 1);
        line.buy(at(1425));
        assert_eq!(line.release(at(1725)), (vec![], false));

        line.change_stage([at(1800)].into_iter());
        assert_eq!(line.release(at(2100)), (vec![], false));
    }

    #[test]
    fn visual_buys_are_ordered_before_late_purchase_lines() {
        use cheat::Action::{Buy, Roll};
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let full = [1, 2, 3, 4, 5];
        let first = [1, 0, 3, 4, 5];
        let second = [1, 0, 0, 4, 5];
        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, full), false);
        line.see(at(1000), shop(13, 1, first), false);
        line.see(at(1100), shop(11, 1, second), false);
        line.see(at(1150), shop(9, 1, [6, 7, 8, 9, 10]), false);
        assert_eq!(line.release(at(1300)), (vec![Buy], false));
        line.buy(at(1425));
        assert_eq!(line.release(at(1450)), (vec![Buy, Roll], false));
        line.buy(at(1525));
        assert_eq!(line.release(at(1850)), (vec![], false));

        // A later line outside the visual match window still counts on its own.
        line.see(at(2000), shop(8, 1, [0, 7, 8, 9, 10]), false);
        assert_eq!(line.release(at(2300)), (vec![Buy], false));
        line.buy(at(2750));
        assert_eq!(line.release(at(3050)), (vec![Buy], false));
    }

    #[test]
    fn a_late_purchase_line_prevents_a_false_multi_roll() {
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
        line.see(at(1000), shop(12, 1, [6, 7, 0, 9, 10]), false);
        assert_eq!(line.release(at(1300)), (vec![], false));
        line.buy(at(1425));
        assert_eq!(line.release(at(1450)), (vec![], true));
        assert_eq!(line.release(at(2000)), (vec![], false));

        let mut line = Timeline::default();
        line.see(at(0), shop(16, 1, [1, 2, 3, 4, 5]), false);
        line.see(at(1000), shop(12, 1, [6, 7, 0, 9, 10]), false);
        assert_eq!(line.release(at(1450)), (vec![cheat::Action::Roll; 2], false));
    }

    type MatchRead = (u64, usize, usize, usize, usize, &'static str);

    fn replay_match(stage: u8, code: &[cheat::Action], reads: &[MatchRead], logs: &[u64],
        rewards: &[(u64, usize)])
    {
        let mut signatures = std::collections::HashMap::new();
        let mut events = Vec::new();
        let mut previous: Option<ShopState> = None;
        for &(ms, level, xp, goal, gold, names) in reads {
            let cards: Vec<_> = names.split_whitespace().map(|name| {
                let id = signatures.len() as u64 + 1;
                if name == "-" { 0 } else { *signatures.entry(name).or_insert(id) }
            }).collect();
            let bench = ms + 1;
            if let Some(old) = previous {
                // In the recording the bench often moved before the HUD balance did.
                events.push((ms - 70, Some(ShopState { bench, ..old }), false));
            }
            let state = ShopState { level, xp, goal, ..shop(gold, bench, cards.try_into().unwrap()) };
            events.push((ms, Some(state.clone()), false));
            events.push((ms + HOLD.as_millis() as u64, None, false));
            previous = Some(state);
        }
        for &ms in logs {
            events.push((ms, None, true));
            events.push((ms + HOLD.as_millis() as u64, None, false));
        }
        let last = previous.unwrap();
        for &(ms, gold) in rewards {
            events.push((ms, Some(ShopState { gold, ..last.clone() }), false));
            events.push((ms + HOLD.as_millis() as u64, None, false));
        }
        events.sort_by_key(|event| event.0);

        let zero = Instant::now();
        let mut tracker = cheat::Tracker::default();
        let mut line = Timeline::default();
        let dealt = Signal { stage: Some(stage), presence: Presence::Present(2),
            code: Some(code.to_vec()), ..Signal::default() };
        let dealt_index = cheat::table_for_stage(stage).unwrap().codes.iter()
            .position(|candidate| candidate.steps.as_slice() == code).expect("recorded code in table");
        tracker.observe(dealt.clone(), zero);
        let mut tracked = Vec::new();
        let mut completed = None;
        for (ms, read, logged) in events {
            let now = zero + Duration::from_millis(ms);
            let level = read.as_ref().map(|state| state.level);
            if let Some(state) = read { line.see(now, state, false); }
            if logged { line.buy(now); }
            let (actions, uncertain) = line.release(now);
            assert!(!uncertain, "stage {stage} at {ms} ms");
            if completed.is_none() { tracked.extend_from_slice(&actions); }
            tracker.observe(Signal { actions, level, ..dealt.clone() }, now);
            let view = tracker.view(now).unwrap();
            if let Some(at) = completed { assert_eq!(view.complete_at, Some(at)); }
            completed = view.complete_at;
        }
        assert_eq!(tracked.as_slice(), code, "stage {stage}");
        let at = completed.unwrap_or_else(|| panic!("stage {stage} did not complete"));
        assert_eq!(tracker.view(at).unwrap().mode, cheat::Mode::Complete { code: dealt_index });
    }

    #[test]
    fn all_three_codes_complete_in_recorded_match() {
        use cheat::Action::{Buy, Lvl, Roll, Sell};
        replay_match(2, &[Buy, Lvl, Roll, Sell], &[
            (0, 4, 6, 10, 16, "Sett Draven Gnar Katarina Lillia"),
            (3679, 4, 6, 10, 13, "Sett - Gnar Katarina Lillia"),
            (7349, 5, 0, 20, 9, "Sett - Gnar Katarina Lillia"),
            (9043, 5, 0, 20, 7, "Taric Zoe Zoe Kennen Draven"),
            (9926, 5, 0, 20, 9, "Taric Zoe Zoe Kennen Draven"),
        ], &[3970], &[]);
        replay_match(3, &[Roll, Buy, Roll, Buy, Roll, Roll, Sell], &[
            (0, 7, 4, 60, 44, "Kayn Elise - Swain Varus"),
            (3947, 7, 4, 60, 42, "Karthus Galio Draven Annie Zoe"),
            (5279, 7, 4, 60, 40, "Karthus Galio Draven - Zoe"),
            (8262, 7, 4, 60, 38, "Olaf - TwistedFate Viego Galio"),
            (15189, 7, 4, 60, 33, "Olaf - - Viego Galio"),
            (17176, 7, 4, 60, 31, "Ezreal Senna Ahri Taric Renekton"),
            (18652, 7, 4, 60, 29, "Yunara Camille RenataGlasc Bard Illaoi"),
            (19735, 7, 4, 60, 31, "Yunara Camille RenataGlasc Bard Illaoi"),
        ], &[5701, 15574], &[]);
        replay_match(4, &[Buy, Buy, Lvl, Lvl, Sell, Sell, Roll], &[
            (0, 7, 10, 60, 84, "Briar Malzahar Lucian DrMundo Gwen"),
            (1056, 7, 10, 60, 82, "Briar Malzahar - DrMundo Gwen"),
            (5234, 7, 10, 60, 77, "Briar Malzahar - DrMundo -"),
            (6897, 7, 14, 60, 73, "Briar Malzahar - DrMundo -"),
            (9508, 7, 18, 60, 69, "Briar Malzahar - DrMundo -"),
            (16735, 7, 18, 60, 72, "Briar Malzahar - DrMundo -"),
            (16978, 7, 18, 60, 75, "Briar Malzahar - DrMundo -"),
            (17651, 7, 18, 60, 73, "Neeko RenataGlasc Yone DrMundo Kaisa"),
        ], &[1435, 5493], &[(17920, 74), (18190, 76), (18460, 80), (18730, 82), (19200, 83)]);
    }

    #[test]
    fn release_timed_keeps_capture_times_and_roll_shops_across_a_round_cutoff() {
        use cheat::Action::Roll;
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let name_b = [Some("Zoe".into()), None, None, None, None];
        let name_c = [Some("Kayn".into()), None, None, None, None];
        let mut line = Timeline::default();
        line.see_with_names(at(0), shop(20, 1, [1, 2, 3, 4, 5]), false, None);
        line.see_with_names(at(100), shop(18, 1, [6, 7, 8, 9, 10]), false, Some(name_b.clone()));
        line.see_with_names(at(250), shop(16, 1, [11, 12, 13, 14, 15]), false, Some(name_c.clone()));
        let (timed, uncertain) = line.release_timed(at(600));
        assert!(uncertain.is_none());
        assert_eq!(timed.len(), 2);
        assert_eq!((timed[0].0, timed[0].1), (at(100), Roll));
        assert_eq!(timed[0].2.as_ref().unwrap().names, name_b);
        assert_eq!((timed[1].0, timed[1].1), (at(250), Roll));
        assert_eq!(timed[1].2.as_ref().unwrap().names, name_c);

        // rescue_before keeps proven closing actions before the stage cutoff and flags dropped ones.
        let mut line = Timeline::default();
        line.see_with_names(at(0), shop(20, 1, [1, 2, 3, 4, 5]), false, None);
        line.see_with_names(at(100), shop(18, 1, [6, 7, 8, 9, 10]), false, Some(name_b));
        line.see_with_names(at(200), shop(16, 1, [11, 12, 13, 14, 15]), false, Some(name_c));
        let (rescued, dropped) = line.rescue_before(at(150));
        assert!(dropped);
        assert_eq!(rescued.len(), 1);
        assert_eq!((rescued[0].0, rescued[0].1), (at(100), Roll));

        // A quiet stage change loses nothing, although it queues a gap.
        let mut line = Timeline::default();
        line.see(at(0), shop(20, 1, [1, 2, 3, 4, 5]), false);
        line.see(at(100), shop(20, 1, [1, 2, 3, 4, 5]), false);
        line.see(at(200), shop(20, 1, [1, 2, 3, 4, 5]), false);
        line.gap(at(300));
        assert_eq!(line.rescue_before(at(150)), (vec![], false));

        let mut detector = Detector::default();
        detector.round = Some((2, 2));
        detector.round_cutoffs.push(((2, 1), at(150), at(200)));
        assert_eq!(detector.classify_time(at(100)), Some((2, 1)));
        assert_eq!(detector.classify_time(at(175)), None);
        assert_eq!(detector.classify_time(at(250)), Some((2, 2)));
    }

    #[test]
    fn a_new_shop_with_untouched_gold_is_a_free_roll_but_a_late_gold_read_is_not() {
        let zero = Instant::now();
        let at = |ms| zero + Duration::from_millis(ms);
        let free = |grace, later_gold: Option<usize>| {
            let mut line = Timeline::default();
            line.see(at(0), shop(20, 1, [1, 2, 3, 4, 5]), false);
            line.see(at(1000), shop(20, 1, [6, 7, 8, 9, 10]), grace);
            if let Some(gold) = later_gold { line.see(at(1150), shop(gold, 1, [6, 7, 8, 9, 10]), grace); }
            let (timed, _) = line.release_timed(at(1310));
            timed.iter().filter(|(_, _, shop)| shop.as_ref().unwrap().free).count()
        };
        assert_eq!(free(false, None), 1);
        assert_eq!(free(false, Some(18)), 0, "gold read one capture late");
        assert_eq!(free(true, None), 0, "a new round's own shop");
    }

    #[test]
    fn slot_signature_sees_empty_and_changed_names() {
        let crop = GrayImage::from_fn(40, 10, |x, y| {
            image::Luma([if y == 4 && x < 20 { 220 } else { 20 }])
        });
        let a = slot_signature(&crop);
        assert!(a.occupied && a.signature != 0);
        let changed = GrayImage::from_fn(40, 10, |x, y| {
            image::Luma([if y == 6 && x > 15 { 220 } else { 20 }])
        });
        let b = slot_signature(&changed);
        assert!(b.occupied && b.signature != a.signature);
        let empty = GrayImage::from_pixel(40, 10, image::Luma([8]));
        let e = slot_signature(&empty);
        assert!(!e.occupied && e.signature == 0);
    }

}
