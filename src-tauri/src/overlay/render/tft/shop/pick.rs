//! Matches the player's picked-augment HUD icon against the confirmed offer.
use super::{Bounds, Duration, Instant, Panel};
use image::{imageops, GrayImage, RgbImage, RgbaImage};
use std::{
    collections::BTreeMap,
    ops::RangeInclusive,
    sync::Arc,
};

const GRID: usize = 12;
const POINTS: usize = GRID * GRID;
const SIZES: RangeInclusive<usize> = 16..=24;
const MIN_SHAPE: f32 = 0.55;
const MIN_MARGIN: f32 = 0.03;
const MIN_ALPHA: u8 = 32;
const ABSENT_HOLD: Duration = Duration::from_secs(3);

#[derive(Clone)]
struct Art {
    light: GrayImage,
    alpha: GrayImage,
}

pub(in super::super) struct Templates {
    art: BTreeMap<String, Art>,
}

impl Templates {
    pub(in super::super) fn new(panel: &Panel) -> Option<Arc<Self>> {
        let catalog = panel.catalog.as_ref()?;
        let mut art = BTreeMap::new();
        for (id, _) in catalog.assets.augments.iter()
            .filter(|(id, _)| !catalog.legends.contains(&id.to_ascii_lowercase()))
        {
            let Some(Some(icon)) = panel.icons.get(id) else { continue };
            art.insert(id.clone(), gray_art(icon));
        }
        (!art.is_empty()).then(|| Arc::new(Self { art }))
    }
}

fn gray_art(icon: &RgbaImage) -> Art {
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
    let (w, h) = light.dimensions();
    Art {
        light: imageops::resize(&light, w.max(1), h.max(1), imageops::FilterType::Triangle),
        alpha: imageops::resize(&alpha, w.max(1), h.max(1), imageops::FilterType::Triangle),
    }
}

struct Template {
    points: Vec<(usize, usize, i32)>,
    sum: i32,
    variance: i32,
}

fn template(art: &Art, size: usize) -> Option<Template> {
    let light = imageops::resize(&art.light, size as u32, size as u32, imageops::FilterType::Triangle);
    let alpha = imageops::resize(&art.alpha, size as u32, size as u32, imageops::FilterType::Triangle);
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
    (variance > 0).then_some(Template { points, sum, variance })
}

fn best_shape(img: &[i32], width: usize, height: usize, art: &Art) -> f32 {
    let mut best = 0.0f32;
    for size in SIZES.clone() {
        if size > width || size > height {
            continue;
        }
        let Some(template) = template(art, size) else { continue };
        let n = template.points.len() as i32;
        if n < 8 {
            continue;
        }
        for y in 0..=height - size {
            for x in 0..=width - size {
                let mut sum = 0i32;
                let mut squares = 0i32;
                let mut dot = 0i32;
                for &(dx, dy, value) in &template.points {
                    let p = img[(y + dy) * width + x + dx];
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

fn scale_crop(crop: &RgbImage, game: Bounds) -> Option<(Vec<i32>, usize, usize)> {
    if game.width <= 0 || game.height <= 0 || crop.width() == 0 || crop.height() == 0 {
        return None;
    }
    let half = |p: u32| -> u32 {
        let scaled = u64::from(p) * 1132 + game.height as u64;
        (scaled / (2 * game.height.max(1) as u64)).max(1) as u32
    };
    let (w, h) = (half(crop.width()), half(crop.height()));
    let scaled = imageops::resize(crop, w, h, imageops::FilterType::Triangle);
    let light = scaled
        .pixels()
        .map(|p| {
            let [r, g, b] = p.0;
            (77 * i32::from(r) + 150 * i32::from(g) + 29 * i32::from(b)) / 256
        })
        .collect();
    Some((light, w as usize, h as usize))
}

pub(super) fn detect(
    crop: &RgbImage,
    game: Bounds,
    offered: &[Option<String>; 3],
    templates: &Templates,
) -> Option<String> {
    let (light, width, height) = scale_crop(crop, game)?;
    let mut scores: Vec<(f32, &str)> = Vec::new();
    for id in offered.iter().flatten() {
        let Some(art) = templates.art.get(id) else { continue };
        if scores.iter().any(|&(_, seen)| seen == id.as_str()) {
            continue;
        }
        scores.push((best_shape(&light, width, height, art), id.as_str()));
    }
    scores.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then_with(|| a.1.cmp(b.1)));
    let (best, id) = scores.first()?;
    if *best < MIN_SHAPE {
        return None;
    }
    if let Some(second) = scores.get(1) {
        if *best - second.0 < MIN_MARGIN {
            return None;
        }
    }
    Some((*id).to_owned())
}

#[derive(Default)]
pub(super) struct Tracker {
    pending: Option<[Option<String>; 3]>,
    open: bool,
    closed_at: Option<Instant>,
}

impl Tracker {
    pub(super) fn clear(&mut self) {
        *self = Self::default();
    }

    pub(super) fn observe(
        &mut self,
        offered: &[Option<String>; 3],
        crop: Option<&RgbImage>,
        game: Bounds,
        templates: Option<&Templates>,
        now: Instant,
    ) -> Option<String> {
        if offered.iter().any(Option::is_some) {
            self.pending = Some(offered.clone());
            self.open = true;
            self.closed_at = None;
            return None;
        }
        if self.open {
            self.open = false;
            self.closed_at = Some(now);
        }
        let pending = self.pending.clone()?;
        let picked = crop
            .zip(templates)
            .and_then(|(crop, templates)| detect(crop, game, &pending, templates));
        if let Some(id) = picked {
            self.pending = None;
            self.open = false;
            self.closed_at = None;
            return Some(id);
        }
        if self.closed_at.is_some_and(|closed| now.duration_since(closed) >= ABSENT_HOLD) {
            self.pending = None;
        }
        None
    }
}

#[cfg(test)]
fn board_strip(game: Bounds, pixels: &[u32]) -> Option<RgbImage> {
    super::icon::sample(game, pixels)[0].clone()
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};
    use serde_json::json;

    fn pattern(kind: usize) -> RgbaImage {
        RgbaImage::from_fn(64, 64, |x, y| {
            let (x, y) = (x as i32 - 32, y as i32 - 32);
            let on = match kind {
                0 => x > -24 && x < 24 && y > -24 && y < -6, // bar
                1 => (x + y) > -18 && (x + y) < 18 && (x - y).abs() < 22, // diamond
                _ => (x - 18).abs() + (y).abs() < 18 || (x + 18).abs() + y.abs() < 18, // two dots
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

    #[test]
    fn pick_matches_offered_icon_in_the_hud_row_at_both_scales() {
        let templates = Templates::new(&panel()).unwrap();
        let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
        for (width, height) in [(1920, 1080), (2560, 1440)] {
            let game = Bounds { x: -2560, y: 0, width, height };
            let scale = |p: i32| (p * height + 566) / 1132;
            for (kind, id, extra) in [(1usize, "DA_Diamond", 0), (2, "DA_Dots", 1)] {
                let mut frame = RgbaImage::from_pixel(width as u32, height as u32, Rgba([25, 27, 29, 255]));
                let left = width / 2 + scale(-492 - extra * 20);
                let top = scale(238);
                paste(&mut frame, &pattern(kind), left, top, scale(41));
                let pixels = packed(&frame);
                let crop = board_strip(game, &pixels).unwrap();
                assert_eq!(detect(&crop, game, &offered, &templates).as_deref(), Some(id), "{width}x{height} extra={extra}");
                let blank = RgbaImage::from_pixel(width as u32, height as u32, Rgba([25, 27, 29, 255]));
                let blank_crop = board_strip(game, &packed(&blank)).unwrap();
                assert_eq!(detect(&blank_crop, game, &offered, &templates), None, "{width}x{height} blank");
            }
        }
    }

    #[test]
    fn tracker_waits_for_the_offer_to_close_then_records_once() {
        let templates = Templates::new(&panel()).unwrap();
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let scale = |p: i32| (p * 1080 + 566) / 1132;
        let mut frame = RgbaImage::from_pixel(1920, 1080, Rgba([25, 27, 29, 255]));
        paste(&mut frame, &pattern(0), 1920 / 2 + scale(-492), scale(238), scale(41));
        let crop = board_strip(game, &packed(&frame)).unwrap();
        let mut tracker = Tracker::default();
        let mut offer = [None, None, None];
        offer[0] = Some("DA_Bar".into());
        offer[1] = Some("DA_Diamond".into());
        offer[2] = Some("DA_Dots".into());
        let zero = Instant::now();
        assert_eq!(tracker.observe(&offer, Some(&crop), game, Some(templates.as_ref()), zero), None);
        assert_eq!(tracker.observe(&[None, None, None], Some(&crop), game, Some(templates.as_ref()), zero), Some("DA_Bar".into()));
        assert_eq!(tracker.observe(&[None, None, None], Some(&crop), game, Some(templates.as_ref()), zero), None);
    }
}
