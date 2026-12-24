//! Matches a new picked-augment HUD slot against the confirmed offer.
use super::Panel;
use image::{imageops, GrayImage, RgbImage, RgbaImage};
use std::{
    collections::BTreeMap,
    ops::RangeInclusive,
    sync::Arc,
};

const WIDTH: u32 = 80;
const HEIGHT: u32 = 40;
const GRID: usize = 12;
const POINTS: usize = GRID * GRID;
// Sizes up to 24 lift real in-game icon matches from ~0.70 to ~0.74.
const SIZES: RangeInclusive<usize> = 18..=24;
const OFFSET: i32 = 2;
const SLOT_Y: i32 = 20;
/// Rightmost slot centres for a row of 1, 2 or 3 augments (half reference px).
const SLOT_CENTERS: [i32; 3] = [40, 50, 60];
/// Every possible occupied slot centre in a row of up to three augments.
const ROW_CENTERS: [i32; 5] = [20, 30, 40, 50, 60];
// 0.62 avoids random board-like false matches (~0.4% at 0.55) while staying below ~0.74.
const MIN_SHAPE: f32 = 0.62;
/// An icon already in the row matches its own template more tightly than a
/// different offered icon can.
const OLD_SHAPE: f32 = 0.80;
const MIN_MARGIN: f32 = 0.03;
const MIN_SLOT_DIFF: f32 = 10.0;
/// Slot centres of a full row of two or three augments, left to right.
const FULL_ROWS: [&[i32]; 2] = [&[30, 50], &[20, 40, 60]];
/// Shape alone, without an offer: real icons score 0.84 and up, board scenery under 0.77.
const ALONE_SHAPE: f32 = 0.80;
/// Closer than this and two icons share their art, so only the colour can tell them apart.
const SAME_ART: f32 = 0.06;
const GOLD_TONE: f32 = 0.12;
const MIN_TONE_MARGIN: f32 = 0.02;
/// Closed reads the offer gets before the row is read without it.
const OFFER_READS: u8 = 6;
const MIN_ALPHA: u8 = 32;

#[derive(Clone)]
struct Template {
    size: i32,
    points: Vec<(usize, usize, i32)>,
    sum: i32,
    variance: i32,
}

pub(in super::super) struct Templates {
    art: BTreeMap<String, Vec<Template>>,
    tones: BTreeMap<String, [f32; 2]>,
}

impl Templates {
    pub(in super::super) fn snapshot(panel: &Panel) -> Vec<(String, RgbaImage)> {
        let Some(catalog) = panel.catalog.as_ref() else { return Vec::new() };
        catalog.assets.augments.iter()
            .filter(|(id, _)| !catalog.legends.contains(&id.to_ascii_lowercase()))
            .filter_map(|(id, _)| {
                let icon = panel.icons.get(id).and_then(Option::as_ref)?;
                Some((id.clone(), icon.clone()))
            })
            .collect()
    }

    pub(in super::super) fn from_icons(entries: Vec<(String, RgbaImage)>) -> Arc<Self> {
        // Overlay icon pixels are BGRA.
        let tones = entries.iter().filter_map(|(id, icon)| Some((id.clone(),
            tone(icon.pixels().filter(|p| p[3] > 128).map(|p| [p[2], p[1], p[0]]))?))).collect();
        let art = entries.into_iter().map(|(id, icon)| (id, sized_templates(&icon))).collect();
        Arc::new(Self { art, tones })
    }

    #[cfg(test)]
    pub(in super::super) fn new(panel: &Panel) -> Option<Arc<Self>> {
        let entries = Self::snapshot(panel);
        (!entries.is_empty()).then(|| Self::from_icons(entries))
    }
}

/// Red and blue share of the lit pixels.
fn tone(pixels: impl Iterator<Item = [u8; 3]>) -> Option<[f32; 2]> {
    let (mut sum, mut lit) = ([0u32; 3], 0);
    for p in pixels.filter(|p| p.iter().any(|&v| v > 90)) {
        for (sum, v) in sum.iter_mut().zip(p) { *sum += u32::from(v); }
        lit += 1;
    }
    let total = sum.iter().sum::<u32>() as f32;
    (lit > 8).then(|| [sum[0] as f32 / total, sum[2] as f32 / total])
}

fn sized_templates(icon: &RgbaImage) -> Vec<Template> {
    // Overlay icon pixels are BGRA. Average channels so the stored order does
    // not matter, and composite transparent art over the HUD's dark backing.
    let blend = |v: u8, a: u8| -> u16 {
        let a = u16::from(a);
        (u16::from(v) * a + 16 * (255 - a)) / 255
    };
    let light = GrayImage::from_fn(icon.width(), icon.height(), |x, y| {
        let p = icon.get_pixel(x, y).0;
        let luma = (u16::from(blend(p[0], p[3])) + u16::from(blend(p[1], p[3])) + u16::from(blend(p[2], p[3]))) / 3;
        image::Luma([luma as u8])
    });
    let alpha = GrayImage::from_fn(icon.width(), icon.height(), |x, y| {
        image::Luma([icon.get_pixel(x, y).0[3]])
    });
    SIZES.clone().filter_map(|size| template(&light, &alpha, size)).collect()
}

fn template(light: &GrayImage, alpha: &GrayImage, size: usize) -> Option<Template> {
    let light = imageops::resize(light, size as u32, size as u32, imageops::FilterType::Triangle);
    let alpha = imageops::resize(alpha, size as u32, size as u32, imageops::FilterType::Triangle);
    let pad = (size * 14 + 50) / 100;
    let span = size.saturating_sub(2 * pad).max(1);
    let offsets: [usize; GRID] = std::array::from_fn(|i| pad + (2 * i + 1) * span / (2 * GRID));
    let mut points = Vec::with_capacity(POINTS);
    for j in 0..GRID {
        for i in 0..GRID {
            let (dx, dy) = (offsets[i], offsets[j]);
            if alpha.get_pixel(dx as u32, dy as u32)[0] < MIN_ALPHA {
                continue;
            }
            let value = i32::from(light.get_pixel(dx as u32, dy as u32)[0]);
            points.push((dx, dy, value));
        }
    }
    if points.len() < POINTS / 3 {
        points.clear();
        for j in 0..GRID {
            for i in 0..GRID {
                let (dx, dy) = (offsets[i], offsets[j]);
                let value = i32::from(light.get_pixel(dx as u32, dy as u32)[0]);
                points.push((dx, dy, value));
            }
        }
    }
    let n = points.len() as i32;
    let sum: i32 = points.iter().map(|(_, _, value)| value).sum();
    let variance = n * points.iter().map(|(_, _, value)| value * value).sum::<i32>() - sum * sum;
    (variance > 0).then_some(Template { size: size as i32, points, sum, variance })
}

fn shape_at(row: &Row, templates: &[Template], cx: i32, cy: i32) -> f32 {
    let mut best = 0.0f32;
    for template in templates {
        let half = template.size / 2;
        let n = template.points.len() as i32;
        if n < 8 {
            continue;
        }
        for oy in -OFFSET..=OFFSET {
            for ox in -OFFSET..=OFFSET {
                let left = cx - half + ox;
                let top = cy - half + oy;
                if left < 0 || top < 0
                    || left + template.size > row.width as i32
                    || top + template.size > row.height as i32
                {
                    continue;
                }
                let mut sum = 0i32;
                let mut squares = 0i32;
                let mut dot = 0i32;
                for &(dx, dy, value) in &template.points {
                    let p = row.light[(top + dy as i32) as usize * row.width + (left + dx as i32) as usize];
                    sum += p;
                    squares += p * p;
                    dot += p * value;
                }
                let variance = n * squares - sum * sum;
                let covariance = n * dot - sum * template.sum;
                if variance < (n * 12).pow(2) || covariance <= 0 {
                    continue;
                }
                let shape = covariance as f32 / (variance as f32 * template.variance as f32).sqrt();
                if shape > best {
                    best = shape;
                }
            }
        }
    }
    best
}

#[derive(Clone)]
struct Row {
    light: Vec<i32>,
    color: RgbImage,
    width: usize,
    height: usize,
}

fn scale_crop(crop: &RgbImage) -> Option<Row> {
    if crop.width() == 0 || crop.height() == 0 {
        return None;
    }
    let scaled = imageops::resize(crop, WIDTH, HEIGHT, imageops::FilterType::Triangle);
    let light = scaled
        .pixels()
        .map(|p| {
            let [r, g, b] = p.0;
            (77 * i32::from(r) + 150 * i32::from(g) + 29 * i32::from(b)) / 256
        })
        .collect();
    Some(Row { light, color: scaled, width: WIDTH as usize, height: HEIGHT as usize })
}

fn slot_diff(after: &Row, before: &Row, cx: i32) -> f32 {
    if after.width != before.width || after.height != before.height {
        return 0.0;
    }
    let left = (cx - 10).max(0) as usize;
    let right = (cx + 10).min(after.width as i32).max(0) as usize;
    let top = (SLOT_Y - 10).max(0) as usize;
    let bottom = (SLOT_Y + 10).min(after.height as i32).max(0) as usize;
    if right <= left || bottom <= top {
        return 0.0;
    }
    let mut total = 0u64;
    let mut count = 0u64;
    for y in top..bottom {
        for x in left..right {
            let index = y * after.width + x;
            total += u64::from(after.light[index].abs_diff(before.light[index]));
            count += 1;
        }
    }
    if count == 0 { 0.0 } else { total as f32 / count as f32 }
}

fn detect_new_slot(
    after: &Row,
    before: &Row,
    offered: &[String],
    picked: &[String],
    templates: &Templates,
) -> Option<(String, i32)> {
    let mut scores: Vec<(f32, &str, i32)> = Vec::new();
    for id in offered {
        if picked.iter().any(|seen| seen == id)
            || scores.iter().any(|&(_, seen, _)| seen == id.as_str())
        {
            continue;
        }
        let Some(art) = templates.art.get(id) else { continue };
        // An augment already in the pre-offer row cannot be the new pick.
        if ROW_CENTERS.iter().any(|&cx| shape_at(before, art, cx, SLOT_Y) >= OLD_SHAPE) {
            continue;
        }
        let mut best: Option<(f32, i32)> = None;
        for &cx in &SLOT_CENTERS {
            if slot_diff(after, before, cx) < MIN_SLOT_DIFF {
                continue;
            }
            let shape = shape_at(after, art, cx, SLOT_Y);
            if shape >= MIN_SHAPE && best.is_none_or(|(old, _)| shape > old) {
                best = Some((shape, cx));
            }
        }
        if let Some((shape, cx)) = best {
            scores.push((shape, id.as_str(), cx));
        }
    }
    scores.sort_by(|a, b| {
        b.0.partial_cmp(&a.0)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.1.cmp(b.1))
            .then_with(|| a.2.cmp(&b.2))
    });
    let (shape, id, cx) = scores.first()?;
    if *shape < MIN_SHAPE {
        return None;
    }
    if let Some(second) = scores.get(1) {
        if *shape - second.0 < MIN_MARGIN {
            return None;
        }
    }
    Some(((*id).to_owned(), *cx))
}

/// The one augment whose art and colour fit this slot, looking at every augment.
fn identify_slot(row: &Row, cx: i32, pending: &[String], templates: &Templates) -> Option<String> {
    let slot = tone((SLOT_Y - 11..SLOT_Y + 11).flat_map(|y| (cx - 10..cx + 10).map(move |x| (x, y)))
        .map(|(x, y)| row.color.get_pixel(x as u32, y as u32).0))?;
    let is_gold = |[r, b]: [f32; 2]| r - b > GOLD_TONE;
    let mut fits: Vec<(f32, f32, &String)> = templates.art.iter().filter_map(|(id, art)| {
        let tone = *templates.tones.get(id)?;
        if is_gold(tone) != is_gold(slot) { return None; }
        let shape = shape_at(row, art, cx, SLOT_Y);
        (shape >= ALONE_SHAPE).then(|| (shape, (tone[0] - slot[0]).hypot(tone[1] - slot[1]), id))
    }).collect();
    let best = fits.iter().map(|fit| fit.0).fold(0., f32::max);
    fits.retain(|fit| best - fit.0 < SAME_ART);
    if let [fit] = fits.iter().filter(|fit| pending.contains(fit.2)).collect::<Vec<_>>()[..] {
        return Some(fit.2.clone());
    }
    fits.sort_by(|a, b| a.1.total_cmp(&b.1));
    let first = fits.first()?;
    fits.get(1).is_none_or(|second| second.1 - first.1 >= MIN_TONE_MARGIN).then(|| first.2.clone())
}

/// A pick whose offer was never read. The earlier picks must stand in the same row, in order,
/// which also proves this is the player's own board.
fn missed_pick(row: &Row, picked: &[String], pending: &[String], templates: &Templates) -> Option<(String, i32)> {
    if picked.is_empty() { return None; }
    FULL_ROWS.iter().filter(|centers| centers.len() > picked.len()).find_map(|centers| {
        let mut known = picked.iter().peekable();
        let open: Vec<i32> = centers.iter().copied().filter(|&cx| {
            let seen = known.peek().and_then(|id| templates.art.get(*id))
                .is_some_and(|art| shape_at(row, art, cx, SLOT_Y) >= ALONE_SHAPE);
            if seen { known.next(); }
            !seen
        }).collect();
        if known.next().is_some() { return None; }
        open.into_iter().find_map(|cx| identify_slot(row, cx, pending, templates)
            .filter(|id| !picked.contains(id)).map(|id| (id, cx)))
    })
}

#[derive(Default)]
pub(super) struct Tracker {
    match_key: Option<(Option<String>, u64)>,
    last_row: Option<Row>,
    /// Every augment confirmed in any slot since the current choice opened.
    pending: Vec<String>,
    /// Picks already emitted in this match, never recorded twice.
    picked: Vec<String>,
    open: bool,
    closed_observations: u8,
    /// Readable frames without an offer since the last offer frame. Not reset by
    /// `pause()`, because a new choice opens right after the shop gets covered.
    absent_reads: u8,
    baseline: Option<Row>,
    candidate: Option<(String, i32)>,
    /// Row already searched without an offer and without a result.
    searched: Option<Row>,
}

impl Tracker {
    fn clear(&mut self) {
        *self = Self::default();
    }

    /// Pauses confirmation without dropping the pending offer or pre-offer row.
    pub(super) fn pause(&mut self) {
        self.closed_observations = 0;
        self.candidate = None;
    }

    /// Resets state when a new match starts, keeping it when a UUID arrives for
    /// the current in-progress match.
    pub(super) fn sync_match(&mut self, match_id: Option<&str>, match_started_at: u64) {
        let new_match = self.match_key.as_ref().is_some_and(|(prev_id, prev_start)| {
            match (prev_id.as_deref(), match_id) {
                (Some(a), Some(b)) => a != b,
                (Some(_), None) => true,
                (None, Some(_)) => false,
                (None, None) => *prev_start != 0 && match_started_at != 0 && *prev_start != match_started_at,
            }
        });
        if new_match {
            self.clear();
        }
        self.match_key = Some((match_id.map(str::to_owned), match_started_at));
    }

    /// Reads a settled row without an offer. Searching every augment is slow, so each row gets one try.
    fn recover(&mut self, row: &Row, templates: &Templates) -> Option<String> {
        let same = |old: &Row| ROW_CENTERS.iter().all(|&cx| slot_diff(row, old, cx) < MIN_SLOT_DIFF / 2.);
        if self.closed_observations < 2 || !self.last_row.as_ref().is_some_and(same)
            || self.searched.as_ref().is_some_and(same) { return None; }
        let Some((id, _)) = missed_pick(row, &self.picked, &self.pending, templates) else {
            self.searched = Some(row.clone());
            return None;
        };
        self.pending.clear();
        self.baseline = None;
        self.pause();
        self.picked.push(id.clone());
        Some(id)
    }

    pub(super) fn observe(
        &mut self,
        offered: &[Option<String>; 3],
        crop: Option<&RgbImage>,
        templates: Option<&Templates>,
        own_view: bool,
    ) -> Option<String> {
        let has_offer = offered.iter().any(Option::is_some);
        let row = if own_view { crop.and_then(scale_crop) } else { None };
        if has_offer {
            if self.pending.is_empty() || self.absent_reads >= 2 {
                self.pending.clear();
                self.baseline = self.last_row.clone().or_else(|| row.clone());
            }
            self.open = true;
            self.absent_reads = 0;
            self.pause();
            for id in offered.iter().flatten() {
                if !self.pending.contains(id) {
                    self.pending.push(id.clone());
                }
            }
            return None;
        }
        if !own_view {
            self.pause();
            return None;
        }
        let Some(row) = row else {
            self.pause();
            return None;
        };
        self.absent_reads = self.absent_reads.saturating_add(1);
        if self.open {
            self.open = false;
            self.pause();
        }
        self.closed_observations = self.closed_observations.saturating_add(1);
        if self.pending.is_empty() || self.closed_observations > OFFER_READS {
            let found = templates.and_then(|templates| self.recover(&row, templates));
            self.last_row = Some(row);
            return found;
        }
        if self.closed_observations < 2 {
            self.last_row = Some(row);
            return None;
        }
        let Some(before) = self.baseline.as_ref() else {
            self.pending.clear();
            self.pause();
            self.last_row = Some(row);
            return None;
        };
        let Some(templates) = templates else {
            self.last_row = Some(row);
            return None;
        };
        let detected = detect_new_slot(&row, before, &self.pending, &self.picked, templates);
        // Keep last_row fresh for the next choice without moving this choice's baseline.
        self.last_row = Some(row);
        if let Some((id, slot)) = detected {
            if self.candidate.as_ref() == Some(&(id.clone(), slot)) {
                self.pending.clear();
                self.open = false;
                self.pause();
                self.baseline = None;
                self.picked.push(id.clone());
                return Some(id);
            }
            self.candidate = Some((id, slot));
        } else {
            self.candidate = None;
        }
        None
    }
}

#[cfg(test)]
fn test_pattern(kind: usize) -> RgbaImage {
    use image::Rgba;
    RgbaImage::from_fn(64, 64, |x, y| {
        let (x, y) = (x as i32 - 32, y as i32 - 32);
        let on = match kind {
            0 => x > -24 && x < 24 && y > -24 && y < -6, // bar
            1 => (x + y) > -18 && (x + y) < 18 && (x - y).abs() < 22, // diamond
            2 => (x - 18).abs() + y.abs() < 18 || (x + 18).abs() + y.abs() < 18, // two dots
            _ => x > -24 && x < 24 && y > 6 && y < 24, // bottom bar
        };
        if on { Rgba([235, 225, 190, 255]) } else { Rgba([18, 20, 24, 255]) }
    })
}

#[cfg(test)]
pub(super) fn test_panel() -> Panel {
    let mut panel = Panel::default();
    panel.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19, "champions": {}, "traits": {}, "items": {}, "wisps": {},
            "augments": {
                "DA_Bar": {"name": "Bar"},
                "DA_Diamond": {"name": "Diamond"},
                "DA_Dots": {"name": "Dots"},
                "DA_Cross": {"name": "Cross"}
            }
        },
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {},
        "augment_tiers": {}, "legends": []
    })).unwrap());
    for (i, id) in ["DA_Bar", "DA_Diamond", "DA_Dots", "DA_Cross"].into_iter().enumerate() {
        panel.icons.insert(id.into(), Some(test_pattern(i)));
    }
    panel
}

#[cfg(test)]
pub(super) fn test_row_crop(game: super::Bounds, kinds: &[usize]) -> RgbImage {
    use image::Rgba;
    let (width, height) = (game.width, game.height);
    let scale = |p: i32| (p * height + 566) / 1132;
    let mut frame = RgbaImage::from_pixel(width as u32, height as u32, Rgba([25, 27, 29, 255]));
    let n = kinds.len() as i32;
    for (i, &kind) in kinds.iter().enumerate() {
        let center = -470 + (2 * i as i32 - (n - 1)) * 20;
        let scaled = imageops::resize(&test_pattern(kind), scale(40) as u32, scale(40) as u32, imageops::FilterType::Triangle);
        imageops::replace(&mut frame, &scaled, i64::from(width / 2 + scale(center - 20)), i64::from(scale(238)));
    }
    let packed: Vec<u32> = frame.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect();
    super::cheat::Scene::sample(game, &packed)
        .and_then(|scene| scene.icons[0].clone())
        .expect("board HUD crop")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::overlay::render::Bounds;

    /// The player's own row after a third pick (Beltsmith II) that was never recorded.
    #[test]
    fn a_pick_without_a_read_offer_is_found_in_the_players_own_row() {
        let sheet = image::load_from_memory(include_bytes!("fixtures/pick-icons.png")).unwrap().to_rgba8();
        let ids = ["DA_ChampDelivery", "DA_CasterApprentice", "DA_BeltSmith2", "DA_BeltSmith1", "DA_ArmedAndGenerous", "DA_TheDropGold"];
        let templates = Templates::from_icons(ids.iter().enumerate().map(|(i, id)| {
            let mut icon = imageops::crop_imm(&sheet, i as u32 * 64, 0, 64, 64).to_image();
            for p in icon.pixels_mut() { p.0.swap(0, 2); }
            (id.to_string(), icon)
        }).collect());
        let crop = image::load_from_memory(include_bytes!("fixtures/pick-row.png")).unwrap().to_rgb8();
        let read = |picked: &[&str], offer: [Option<String>; 3]| {
            let mut tracker = Tracker { picked: offered_ids(picked), ..Default::default() };
            tracker.observe(&offer, None, Some(&*templates), true);
            (0..12).filter_map(|_| tracker.observe(&[None, None, None], Some(&crop), Some(&*templates), true)).collect::<Vec<_>>()
        };
        let none = || [None, None, None];
        // Gold tells Beltsmith II from the silver Beltsmith, which has the same art.
        assert_eq!(read(&["DA_ChampDelivery", "DA_CasterApprentice"], none()), ["DA_BeltSmith2"]);
        assert_eq!(read(&["DA_ChampDelivery", "DA_CasterApprentice"], [None, Some("DA_ArmedAndGenerous".into()), None]), ["DA_BeltSmith2"]);
        assert_eq!(read(&["DA_ChampDelivery"], none()), ["DA_CasterApprentice", "DA_BeltSmith2"]);
        // Another player's row, or one with no earlier pick to prove whose it is.
        for picked in [&["DA_TheDropGold", "DA_CasterApprentice"][..], &["DA_CasterApprentice", "DA_ChampDelivery"], &[]] {
            assert!(read(picked, none()).is_empty(), "{picked:?}");
        }
    }

    fn offered_ids(ids: &[&str]) -> Vec<String> {
        ids.iter().map(|id| (*id).to_owned()).collect()
    }

    #[test]
    fn pick_matches_through_real_crop_mask_at_common_aspects() {
        let templates = Templates::new(&test_panel()).unwrap();
        let offered = offered_ids(&["DA_Bar", "DA_Diamond", "DA_Dots"]);
        for (width, height) in [(1920, 1080), (1920, 1200), (1440, 1080)] {
            let game = Bounds { x: -2560, y: 0, width, height };
            let before = test_row_crop(game, &[]);
            let after = test_row_crop(game, &[1]);
            let row = scale_crop(&after).unwrap();
            let prior = scale_crop(&before).unwrap();
            assert!(slot_diff(&row, &prior, 40) >= MIN_SLOT_DIFF, "{width}x{height}");
            assert_eq!(
                detect_new_slot(&row, &prior, &offered, &[], &*templates).map(|(id, _)| id).as_deref(),
                Some("DA_Diamond"),
                "{width}x{height}",
            );
        }
    }

    #[test]
    fn three_picks_in_a_row_keep_earlier_icons_and_pick_the_new_slot() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let mut tracker = Tracker::default();
        let blank = test_row_crop(game, &[]);
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);

        let mut kinds: Vec<usize> = Vec::new();
        for (i, expected) in ["DA_Bar", "DA_Diamond", "DA_Dots"].into_iter().enumerate() {
            let before = test_row_crop(game, &kinds);
            assert_eq!(tracker.observe(&offered, Some(&before), Some(&*templates), true), None);
            kinds.push(i);
            let after = test_row_crop(game, &kinds);
            // First empty sample only counts; the second verifies the close, the
            // third confirms the same new slot is stable.
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
            assert_eq!(
                tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true).as_deref(),
                Some(expected),
                "pick {}",
                i + 1,
            );
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        }
    }

    #[test]
    fn one_off_close_does_not_record_and_paused_offer_survives_unreadable_shop() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let before = test_row_crop(game, &[]);
        let after = test_row_crop(game, &[0]);
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&before), Some(&*templates), true), None);
        // Opening with shop unreadable keeps the pre-offer baseline.
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        // A one-off close followed by the offer still showing does not confirm.
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        // Confirming again after the pause still records the pick once.
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true).as_deref(), Some("DA_Bar"));
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
    }

    #[test]
    fn rerolls_and_partial_reads_keep_every_confirmed_augment_in_choice() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let after_diamond = test_row_crop(game, &[1]);
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        // First read shows Bar, Diamond, Dots; a partial read drops Diamond; a reroll swaps slot 1 to Cross.
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), None, Some("DA_Dots".into())], None, Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), Some("DA_Cross".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        // Player actually picked Diamond before the reroll/partial read finished.
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true).as_deref(), Some("DA_Diamond"));
    }

    #[test]
    fn late_appearing_icon_is_found_without_timeout_and_never_twice() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let after = test_row_crop(game, &[2]);
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        // Camera moves hide the new icon for many frames (far past the old 3s window).
        for _ in 0..40 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        }
        // Pause (e.g. screenshot mode) also preserves the pending offer and baseline.
        tracker.pause();
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true).as_deref(), Some("DA_Dots"));
        // Even if the next choice somehow re-offers the same ID, it is never recorded twice.
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        for _ in 0..4 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        }
    }

    #[test]
    fn dimmed_choice_screen_crop_does_not_overwrite_pre_offer_baseline() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let before = test_row_crop(game, &[0]);
        let after = test_row_crop(game, &[0, 1]);
        let covered = RgbImage::from_pixel(before.width(), before.height(), image::Rgb([0, 0, 0]));
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&before), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&offered, Some(&covered), Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true).as_deref(), Some("DA_Diamond"));
    }

    #[test]
    fn new_match_resets_offer_and_row_but_uuid_reconciliation_keeps_them() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let after_bar = test_row_crop(game, &[0]);
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let mut tracker = Tracker::default();

        // Fallback start followed by UUID reconciliation keeps the pending offer.
        tracker.sync_match(None, 1_000);
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        tracker.sync_match(Some("match-1"), 1_200);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true).as_deref(), Some("DA_Bar"));

        // An unresolved offer in match-1 must not leak into match-2.
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        tracker.sync_match(Some("match-2"), 2_000);
        for _ in 0..4 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true), None);
        }
        // Nor does match-1's picked list block DA_Bar in match-2.
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&offered, None, Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_bar), Some(&*templates), true).as_deref(), Some("DA_Bar"));
    }

    #[test]
    fn missing_templates_or_missing_baseline_are_safe() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let after = test_row_crop(game, &[0]);
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];

        // Waiting for templates keeps the offer alive.
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), None, true), None);
        assert_eq!(tracker.observe(&offered, None, None, false), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), None, true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), None, true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true).as_deref(), Some("DA_Bar"));

        // No pre-offer row at all never guesses an already-owned icon.
        let mut mid_game = Tracker::default();
        assert_eq!(mid_game.observe(&offered, None, Some(&*templates), false), None);
        for _ in 0..4 {
            assert_eq!(mid_game.observe(&[None, None, None], Some(&after), Some(&*templates), true), None);
        }
    }

    #[test]
    fn heading_flicker_keeps_earlier_offer_and_pause_preserves_gap() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let after_diamond = test_row_crop(game, &[1]);
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        // Offer opens, then heading flickers out for one readable frame and pauses once.
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        tracker.pause();
        // Returning offer with a different slot continues the same choice and keeps DA_Diamond.
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), Some("DA_Cross".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after_diamond), Some(&*templates), true).as_deref(), Some("DA_Diamond"));
    }

    #[test]
    fn missed_pick_updates_baseline_for_next_choice() {
        let templates = Templates::new(&test_panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let blank = test_row_crop(game, &[]);
        let with_cross = test_row_crop(game, &[3]);
        let with_cross_and_diamond = test_row_crop(game, &[3, 1]);
        let mut tracker = Tracker::default();
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true), None);
        // Choice 1 misses because the player ends up with Cross, which was not in the offer.
        assert_eq!(tracker.observe(&[Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        for _ in 0..3 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&with_cross), Some(&*templates), true), None);
        }
        // Shop gets covered when choice 2 opens; pause must not erase the gap.
        tracker.pause();
        // Choice 2 re-offers Cross; a fresh baseline rejects Cross and detects Diamond.
        assert_eq!(tracker.observe(&[Some("DA_Cross".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())], None, Some(&*templates), false), None);
        // Diamond is not on screen yet. A stale empty baseline would record the owned Cross here.
        for _ in 0..3 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&with_cross), Some(&*templates), true), None);
        }
        assert_eq!(tracker.observe(&[None, None, None], Some(&with_cross_and_diamond), Some(&*templates), true), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&with_cross_and_diamond), Some(&*templates), true).as_deref(), Some("DA_Diamond"));
    }
}

