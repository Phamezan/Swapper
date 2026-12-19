//! Matches a new picked-augment HUD slot against the confirmed offer.
use super::{Duration, Instant, Panel};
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
const SIZES: RangeInclusive<usize> = 18..=22;
const OFFSET: i32 = 2;
const SLOT_Y: i32 = 20;
/// Rightmost slot centres for a row of 1, 2 or 3 augments (half reference px).
const SLOT_CENTERS: [i32; 3] = [40, 50, 60];
/// Every possible occupied slot centre in a row of up to three augments.
const ROW_CENTERS: [i32; 5] = [20, 30, 40, 50, 60];
const MIN_SHAPE: f32 = 0.55;
/// An icon already in the row matches its own template more tightly than a
/// different offered icon can.
const OLD_SHAPE: f32 = 0.80;
const MIN_MARGIN: f32 = 0.03;
const MIN_SLOT_DIFF: f32 = 10.0;
const MIN_ALPHA: u8 = 32;
const ABSENT_HOLD: Duration = Duration::from_secs(3);

#[derive(Clone)]
struct Template {
    size: i32,
    points: Vec<(usize, usize, i32)>,
    sum: i32,
    variance: i32,
}

pub(in super::super) struct Templates {
    art: BTreeMap<String, Vec<Template>>,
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
        let art = entries.into_iter().map(|(id, icon)| (id, sized_templates(&icon))).collect();
        Arc::new(Self { art })
    }

    #[cfg(test)]
    pub(in super::super) fn new(panel: &Panel) -> Option<Arc<Self>> {
        let entries = Self::snapshot(panel);
        (!entries.is_empty()).then(|| Self::from_icons(entries))
    }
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
    Some(Row { light, width: WIDTH as usize, height: HEIGHT as usize })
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
    offered: &[Option<String>; 3],
    templates: &Templates,
) -> Option<(String, i32)> {
    let mut scores: Vec<(f32, &str, i32)> = Vec::new();
    for id in offered.iter().flatten() {
        if scores.iter().any(|&(_, seen, _)| seen == id.as_str()) {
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

#[derive(Default)]
pub(super) struct Tracker {
    last_row: Option<Row>,
    pending: Option<[Option<String>; 3]>,
    open: bool,
    closed_observations: u8,
    closed_at: Option<Instant>,
    baseline: Option<Row>,
    candidate: Option<(String, i32)>,
}

impl Tracker {
    pub(super) fn clear(&mut self) {
        *self = Self::default();
    }

    pub(super) fn observe(
        &mut self,
        offered: &[Option<String>; 3],
        crop: Option<&RgbImage>,
        templates: Option<&Templates>,
        own_view: bool,
        now: Instant,
    ) -> Option<String> {
        if !own_view {
            self.clear();
            return None;
        }
        let row = crop.and_then(scale_crop);
        if offered.iter().any(Option::is_some) {
            if !self.open {
                self.open = true;
                self.closed_observations = 0;
                self.closed_at = None;
                self.candidate = None;
                self.baseline = self.last_row.clone().or_else(|| row.clone());
            } else {
                self.closed_observations = 0;
                self.closed_at = None;
                self.candidate = None;
            }
            self.pending = Some(offered.clone());
            return None;
        }
        if self.open {
            self.open = false;
            self.closed_observations = 0;
            self.closed_at = Some(now);
            self.candidate = None;
        }
        if self.pending.is_none() {
            if row.is_some() {
                self.last_row = row;
            }
            return None;
        }
        self.closed_observations = self.closed_observations.saturating_add(1);
        if self.closed_observations < 2 {
            return None;
        }
        let Some(pending) = self.pending.clone() else { return None };
        let baseline = self.baseline.clone();
        let (Some(after), Some(before), Some(templates)) = (row.as_ref(), baseline.as_ref(), templates) else {
            self.pending = None;
            self.baseline = None;
            self.candidate = None;
            self.last_row = row.clone();
            return None;
        };
        if let Some((id, slot)) = detect_new_slot(after, before, &pending, templates) {
            if self.candidate.as_ref() == Some(&(id.clone(), slot)) {
                self.pending = None;
                self.open = false;
                self.closed_observations = 0;
                self.closed_at = None;
                self.candidate = None;
                self.baseline = None;
                self.last_row = row.clone();
                return Some(id);
            }
            self.candidate = Some((id, slot));
        } else {
            self.candidate = None;
        }
        if self.closed_at.is_some_and(|closed| now.duration_since(closed) >= ABSENT_HOLD) {
            self.pending = None;
            self.baseline = None;
            self.candidate = None;
            self.last_row = row.clone();
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::overlay::render::Bounds;
    use image::{Rgba, RgbaImage};
    use serde_json::json;

    fn pattern(kind: usize) -> RgbaImage {
        RgbaImage::from_fn(64, 64, |x, y| {
            let (x, y) = (x as i32 - 32, y as i32 - 32);
            let on = match kind {
                0 => x > -24 && x < 24 && y > -24 && y < -6, // bar
                1 => (x + y) > -18 && (x + y) < 18 && (x - y).abs() < 22, // diamond
                _ => (x - 18).abs() + y.abs() < 18 || (x + 18).abs() + y.abs() < 18, // two dots
            };
            if on { Rgba([235, 225, 190, 255]) } else { Rgba([18, 20, 24, 255]) }
        })
    }

    fn panel() -> Panel {
        let mut panel = Panel::default();
        panel.catalog = Some(serde_json::from_value(json!({
            "assets": {
                "set": 19, "champions": {}, "traits": {}, "items": {}, "wisps": {},
                "augments": {
                    "DA_Bar": {"name": "Bar"},
                    "DA_Diamond": {"name": "Diamond"},
                    "DA_Dots": {"name": "Dots"}
                }
            },
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {},
            "augment_tiers": {}, "legends": []
        })).unwrap());
        for (i, id) in ["DA_Bar", "DA_Diamond", "DA_Dots"].into_iter().enumerate() {
            panel.icons.insert(id.into(), Some(pattern(i)));
        }
        panel
    }

    fn paste(frame: &mut RgbaImage, art: &RgbaImage, left: i32, top: i32, size: i32) {
        let scaled = imageops::resize(art, size as u32, size as u32, imageops::FilterType::Triangle);
        imageops::replace(frame, &scaled, i64::from(left), i64::from(top));
    }

    fn packed(frame: &RgbaImage) -> Vec<u32> {
        frame.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect()
    }

    fn row_crop(game: Bounds, kinds: &[usize]) -> RgbImage {
        let (width, height) = (game.width, game.height);
        let scale = |p: i32| (p * height + 566) / 1132;
        let mut frame = RgbaImage::from_pixel(width as u32, height as u32, Rgba([25, 27, 29, 255]));
        let n = kinds.len() as i32;
        for (i, &kind) in kinds.iter().enumerate() {
            let center = -470 + (2 * i as i32 - (n - 1)) * 20;
            paste(
                &mut frame,
                &pattern(kind),
                width / 2 + scale(center - 20),
                scale(238),
                scale(40),
            );
        }
        super::super::cheat::Scene::sample(game, &packed(&frame))
            .and_then(|scene| scene.icons[0].clone())
            .expect("board HUD crop")
    }

    #[test]
    fn pick_matches_through_real_crop_mask_at_common_aspects() {
        let templates = Templates::new(&panel()).unwrap();
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        for (width, height) in [(1920, 1080), (1920, 1200), (1440, 1080)] {
            let game = Bounds { x: -2560, y: 0, width, height };
            let before = row_crop(game, &[]);
            let after = row_crop(game, &[1]);
            let row = scale_crop(&after).unwrap();
            let prior = scale_crop(&before).unwrap();
            assert!(slot_diff(&row, &prior, 40) >= MIN_SLOT_DIFF, "{width}x{height}");
            assert_eq!(
                detect_new_slot(&row, &prior, &offered, &*templates).map(|(id, _)| id).as_deref(),
                Some("DA_Diamond"),
                "{width}x{height}",
            );
        }
    }

    #[test]
    fn three_picks_in_a_row_keep_earlier_icons_and_pick_the_new_slot() {
        let templates = Templates::new(&panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let mut tracker = Tracker::default();
        let zero = Instant::now();
        let blank = row_crop(game, &[]);
        assert_eq!(tracker.observe(&[None, None, None], Some(&blank), Some(&*templates), true, zero), None);

        let mut kinds: Vec<usize> = Vec::new();
        for (i, expected) in ["DA_Bar", "DA_Diamond", "DA_Dots"].into_iter().enumerate() {
            let before = row_crop(game, &kinds);
            assert_eq!(tracker.observe(&offered, Some(&before), Some(&*templates), true, zero), None);
            kinds.push(i);
            let after = row_crop(game, &kinds);
            // First empty sample only counts; the second verifies the close, the
            // third confirms the same new slot is stable.
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero), None);
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero), None);
            assert_eq!(
                tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero).as_deref(),
                Some(expected),
                "pick {}",
                i + 1,
            );
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero), None);
        }
    }

    #[test]
    fn one_off_close_and_opponent_view_never_record() {
        let templates = Templates::new(&panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        let before = row_crop(game, &[]);
        let after = row_crop(game, &[0]);
        let mut tracker = Tracker::default();
        let zero = Instant::now();
        assert_eq!(tracker.observe(&offered, Some(&before), Some(&*templates), true, zero), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero), None);
        assert_eq!(tracker.observe(&offered, Some(&before), Some(&*templates), true, zero), None);
        assert_eq!(tracker.observe(&offered, Some(&before), Some(&*templates), false, zero), None);
        for _ in 0..4 {
            assert_eq!(tracker.observe(&[None, None, None], Some(&after), Some(&*templates), true, zero), None);
        }
    }
}
