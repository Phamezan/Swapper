//! Screen-only Cheat Code tracking. The worker observes one game frame at a time;
//! no game process memory, hooks or input injection are used.
use super::{
    super::cheat::{self, Presence, ShopState, Signal, Slot},
    Bounds, Duration, GrayImage, Row, field, number, title, GOLD, LEVEL, XP,
    diagnostic,
    Instant,
};
use image::imageops;
use windows::Media::Ocr::OcrEngine;
use std::sync::{LazyLock, OnceLock};
use std::time::SystemTime;

const MAX_ROUND_DELAY_MS: u64 = 1500;
const BENCH_RECT: [i32; 4] = [27, 71, 48, 10];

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

#[derive(Clone, Copy, PartialEq, Eq)]
struct Point {
    x: u16,
    y: u16,
    rgb: [u8; 3],
}

struct IconTemplate {
    tier: u8,
    size: u16,
    anchors: Vec<Point>,
    points: Vec<Point>,
}

struct MatchReport {
    best: Option<(u8, u32, u16, u16, u16)>,
    second: Option<(u8, u32)>,
}

fn opaque_points(img: &image::RgbaImage, limit: usize) -> Vec<Point> {
    let mut all = Vec::new();
    for (x, y, px) in img.enumerate_pixels() {
        if px.0[3] > 170 {
            all.push(Point { x: x as u16, y: y as u16, rgb: [px.0[0], px.0[1], px.0[2]] });
        }
    }
    if all.len() <= limit { return all; }
    let step = (all.len() / limit).max(1);
    all.into_iter().step_by(step).take(limit).collect()
}

static TEMPLATES: LazyLock<Vec<IconTemplate>> = LazyLock::new(|| {
    let sources: [&[u8]; 3] = [
        include_bytes!("../loot/DA_CheatCode.webp"),
        include_bytes!("../loot/DA_CheatCodeGold.webp"),
        include_bytes!("../loot/DA_CheatCodePrismatic.webp"),
    ];
    let mut out = Vec::new();
    for (tier, bytes) in sources.into_iter().enumerate() {
        let Ok(img) = image::load_from_memory(bytes) else { continue };
        let img = img.thumbnail_exact(64, 64).to_rgba8();
        for size in (10..=24).step_by(2) {
            let scaled = imageops::resize(&img, size, size, imageops::FilterType::Triangle);
            let points = opaque_points(&scaled, 90);
            if points.len() < 24 { continue; }
            let mut anchors = Vec::new();
            for i in 0..6 {
                anchors.push(points[i * points.len() / 6].clone());
            }
            out.push(IconTemplate { tier: tier as u8, size: size as u16, anchors, points });
        }
    }
    out
});

struct HalfFrame {
    width: usize,
    height: usize,
    pixels: Vec<u8>,
}

impl HalfFrame {
    fn new(pixels: &[u32], width: usize, height: usize) -> Option<Self> {
        if width == 0 || height == 0 || pixels.len() < width.checked_mul(height)? { return None; }
        let (w, h) = (width / 2, height / 2);
        if w < 32 || h < 32 { return None; }
        let mut out = vec![0u8; w * h * 3];
        for y in 0..h {
            for x in 0..w {
                let mut sum = [0u32; 3];
                for dy in 0..2 {
                    let row = (y * 2 + dy) * width;
                    for dx in 0..2 {
                        let bgra = pixels[row + x * 2 + dx].to_le_bytes();
                        sum[0] += u32::from(bgra[2]);
                        sum[1] += u32::from(bgra[1]);
                        sum[2] += u32::from(bgra[0]);
                    }
                }
                let o = (y * w + x) * 3;
                out[o] = (sum[0] / 4) as u8;
                out[o + 1] = (sum[1] / 4) as u8;
                out[o + 2] = (sum[2] / 4) as u8;
            }
        }
        Some(Self { width: w, height: h, pixels: out })
    }

    fn score(&self, left: usize, top: usize, points: &[Point]) -> u32 {
        let mut total = 0u32;
        for p in points {
            let o = ((top + p.y as usize) * self.width + left + p.x as usize) * 3;
            total += p.rgb[0].abs_diff(self.pixels[o]) as u32;
            total += p.rgb[1].abs_diff(self.pixels[o + 1]) as u32;
            total += p.rgb[2].abs_diff(self.pixels[o + 2]) as u32;
        }
        total / ((points.len().max(1) * 3) as u32)
    }

    fn match_templates(&self) -> MatchReport {
        let mut tier_best = [u32::MAX; 3];
        let mut best = None;
        for template in TEMPLATES.iter() {
            let size = template.size as usize;
            if self.width <= size || self.height <= size { continue; }
            let max_x = self.width - size;
            let max_y = self.height - size;
            let mut coarse = (u32::MAX, 0usize, 0usize);
            let mut y = 0;
            while y <= max_y {
                let mut x = 0;
                while x <= max_x {
                    let score = self.score(x, y, &template.anchors);
                    if score < coarse.0 { coarse = (score, x, y); }
                    x += 2;
                }
                y += 2;
            }
            let y0 = coarse.2.saturating_sub(2);
            let x0 = coarse.1.saturating_sub(2);
            let y1 = (coarse.2 + 2).min(max_y);
            let x1 = (coarse.1 + 2).min(max_x);
            let mut fine = (u32::MAX, coarse.1 as u16, coarse.2 as u16);
            for yy in y0..=y1 {
                for xx in x0..=x1 {
                    let score = self.score(xx, yy, &template.points);
                    if score < fine.0 { fine = (score, xx as u16, yy as u16); }
                }
            }
            if fine.0 < tier_best[template.tier as usize] {
                tier_best[template.tier as usize] = fine.0;
            }
            if best.as_ref().is_none_or(|b: &(u8, u32, u16, u16, u16)| fine.0 < b.1) {
                best = Some((template.tier, fine.0, fine.1, fine.2, template.size));
            }
        }
        let second = best.as_ref().and_then(|b| {
            (0u8..3).filter(|&t| t != b.0)
                .map(|t| (t, tier_best[t as usize]))
                .filter(|(_, s)| *s != u32::MAX)
                .min_by_key(|(_, s)| *s)
        });
        MatchReport { best, second }
    }

    fn presence(&self) -> (Presence, MatchReport) {
        let report = self.match_templates();
        let presence = match &report.best {
            Some((tier, score, _, _, _)) if *score <= 34 => {
                match &report.second {
                    Some((_, second)) if *second < score.saturating_add(8) => Presence::Unknown,
                    _ => Presence::Present(*tier),
                }
            }
            Some((_, score, _, _, _)) if *score >= 52 => Presence::Absent,
            None => Presence::Absent,
            _ => Presence::Unknown,
        };
        (presence, report)
    }
}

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

fn gray_crop(pixels: &[u32], width: usize, x: i32, y: i32, w: i32, h: i32) -> Option<GrayImage> {
    if x < 0 || y < 0 || w <= 0 || h <= 0 { return None; }
    let height = pixels.len() / width;
    if x + w > width as i32 || y + h > height as i32 { return None; }
    Some(GrayImage::from_fn(w as u32, h as u32, |dx, dy| {
        let p = pixels[(y as usize + dy as usize) * width + x as usize + dx as usize];
        image::Luma([(p >> 8) as u8])
    }))
}

fn slot_signature(crop: &GrayImage) -> Slot {
    let mut hash = 0xcbf29ce484222325u64;
    let mut bright = 0usize;
    for p in crop.as_raw() {
        let bit = if *p > 145 { bright += 1; 255u8 } else { 0u8 };
        hash ^= u64::from(bit);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    if bright < 4 {
        Slot { occupied: false, signature: 0 }
    } else {
        Slot { occupied: true, signature: hash ^ bright as u64 }
    }
}

fn bench_fingerprint(pixels: &[u32], width: usize, height: usize) -> u64 {
    let [fx, fy, fw, fh] = BENCH_RECT;
    let x = width as i32 * fx / 100;
    let y = height as i32 * fy / 100;
    let w = width as i32 * fw / 100;
    let h = height as i32 * fh / 100;
    if w <= 0 || h <= 0 { return 0; }
    let cols = 16;
    let rows = 6;
    let mut hash = 0xcbf29ce484222325u64;
    for cy in 0..rows {
        for cx in 0..cols {
            let x0 = x + cx * w / cols;
            let x1 = x + (cx + 1) * w / cols;
            let y0 = y + cy * h / rows;
            let y1 = y + (cy + 1) * h / rows;
            let mut sum = 0u64;
            let mut n = 0u64;
            for yy in y0..y1 {
                for xx in x0..x1 {
                    if xx < 0 || yy < 0 || xx >= width as i32 || yy >= height as i32 { continue; }
                    let p = pixels[yy as usize * width + xx as usize];
                    sum += u64::from((p >> 8) & 255);
                    n += 1;
                }
            }
            let v = if n == 0 { 0 } else { (sum / n) as u8 };
            hash ^= u64::from(v);
            hash = hash.wrapping_mul(0x100000001b3);
        }
    }
    hash
}

fn parse_round(text: &str) -> Option<(u8, u8)> {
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

#[derive(Default)]
pub(super) struct Detector {
    tick: u64,
    round: Option<(u8, u8)>,
    raw_round: Option<Option<(u8, u8)>>,
    presence: Option<Option<u8>>,
    raw_presence: Option<Option<u8>>,
    stage_cache: Option<(GrayImage, Option<(u8, u8)>)>,
    hud_cache: [Option<(GrayImage, String)>; 3],
    slot_crops: Option<([GrayImage; 5], Row)>,
    previous_shop: Option<ShopState>,
    grace_until: Option<Instant>,
    last_debug: Option<Instant>,
    fast_ticks: u32,
    shop_seen: bool,
}

impl Detector {
    fn stage(&mut self, engine: &OcrEngine, pixels: &[u32], game: Bounds) -> Option<(u8, u8)> {
        let [fx, fy, fw, fh] = [415, 4, 42, 31];
        let crop = gray_crop(
            pixels,
            game.width as usize,
            game.width * fx / 1000,
            game.height * fy / 1000,
            game.width * fw / 1000,
            game.height * fh / 1000,
        )?;
        let raw = if let Some((old, value)) = &self.stage_cache {
            if *old == crop { *value } else {
                let value = field(engine, &crop).and_then(|t| parse_round(&t));
                self.stage_cache = Some((crop, value));
                value
            }
        } else {
            let value = field(engine, &crop).and_then(|t| parse_round(&t));
            self.stage_cache = Some((crop, value));
            value
        };
        if let Some(round) = raw {
            if self.round != Some(round) {
                self.grace_until = Some(Instant::now() + Duration::from_millis(MAX_ROUND_DELAY_MS));
                self.fast_ticks = self.fast_ticks.max(6);
            }
        }
        if stable_value(raw, &mut self.raw_round, &mut self.round) {
            if self.round.is_some() {
                self.grace_until = Some(Instant::now() + Duration::from_millis(MAX_ROUND_DELAY_MS));
                self.previous_shop = None;
                self.slot_crops = None;
                self.fast_ticks = self.fast_ticks.max(4);
            }
        }
        self.round
    }

    fn read_hud(&mut self, engine: &OcrEngine, row: Row, pixels: &[u32], width: usize) -> Option<RawHud> {
        let mut get = |i: usize, rect: [i32; 4], numeric: bool, blue: bool| -> Option<String> {
            let crop = row.crop(pixels, width, rect, blue)?;
            if let Some((old, text)) = &self.hud_cache[i] {
                if *old == crop { return Some(text.clone()); }
            }
            let text = if numeric { number(engine, &crop)?.to_string() } else { field(engine, &crop)? };
            self.hud_cache[i] = Some((crop, text.clone()));
            Some(text)
        };
        let level = get(0, LEVEL, true, false)?.parse::<usize>().ok()?;
        let bar = get(1, XP, false, false)?;
        let (xp, goal) = bar.split_once('/')?;
        let xp = xp.trim().parse::<usize>().ok()?;
        let goal = goal.trim().parse::<usize>().ok()?;
        let gold = get(2, GOLD, true, true)?.parse::<usize>().ok()?;
        Some(RawHud { level, xp, goal, gold })
    }

    fn slots(&mut self, row: Row, pixels: &[u32], width: usize) -> Option<[Slot; 5]> {
        if let Some((_, old_row)) = &self.slot_crops {
            if *old_row != row {
                self.slot_crops = None;
            }
        }
        let crops: [GrayImage; 5] = std::array::from_fn(|i| row.crop(pixels, width, title(i), false).unwrap_or_default());
        if crops.iter().any(|c| c.width() == 0 || c.height() == 0) { return None; }
        let slots: [Slot; 5] = std::array::from_fn(|i| slot_signature(&crops[i]));
        self.slot_crops = Some((crops, row));
        Some(slots)
    }

    pub(super) fn observe(
        &mut self,
        engine: &OnceLock<Option<OcrEngine>>,
        game: Bounds,
        pixels: &[u32],
        strip: Bounds,
        strip_pixels: &[u32],
        now: Instant,
    ) -> Signal {
        let mut signal = Signal::default();
        let Some(ocr) = engine.get_or_init(|| OcrEngine::TryCreateFromUserProfileLanguages().ok()).as_ref() else {
            return signal;
        };
        let width = game.width as usize;
        let height = game.height as usize;
        if width == 0 || height == 0 || pixels.len() < width.saturating_mul(height) {
            return signal;
        }
        let round = self.stage(ocr, pixels, game);
        signal.stage = round.map(|(stage, _)| stage);
        let fast = self.fast_ticks > 0;
        let do_presence = self.tick % 4 == 0 || fast;
        self.tick = self.tick.wrapping_add(1);
        self.fast_ticks = self.fast_ticks.saturating_sub(1);
        if do_presence {
            let half = HalfFrame::new(pixels, width, height);
            let raw_presence: Option<Option<u8>> = half.as_ref().and_then(|h| {
                let (presence, report) = h.presence();
                let raw = match presence {
                    Presence::Unknown => None,
                    Presence::Absent => Some(None),
                    Presence::Present(tier) => Some(Some(tier)),
                };
                if diagnostic::enabled() {
                    let report = serde_json::json!({
                        "best": report.best.map(|(t,s,x,y,z)| serde_json::json!({"tier":t,"score":s,"x":x*2,"y":y*2,"size":z*2})),
                        "second": report.second.map(|(t,s)| serde_json::json!({"tier":t,"score":s})),
                    });
                    eprintln!("TFT cheat vision: {report}");
                    if self.last_debug.is_none_or(|t| now.duration_since(t) >= Duration::from_secs(5)) {
                        self.last_debug = Some(now);
                        let _ = debug_capture(game, pixels, &report);
                    }
                }
                raw
            });
            match raw_presence {
                Some(raw) => {
                    if self.raw_presence == Some(raw) {
                        self.presence = Some(raw);
                    } else {
                        self.raw_presence = Some(raw);
                    }
                }
                None => self.raw_presence = None,
            }
        }
        signal.presence = match self.presence {
            Some(Some(tier)) => Presence::Present(tier),
            Some(None) => Presence::Absent,
            None => Presence::Unknown,
        };
        let grace = self.grace_until.is_some_and(|t| now < t);
        let row = Row::find(strip_pixels, strip.width as usize);
        if row.is_some() && !self.shop_seen {
            self.fast_ticks = self.fast_ticks.max(4);
        }
        self.shop_seen = row.is_some();
        if let Some(row) = row {
            if self.slot_crops.as_ref().is_some_and(|(_, old)| *old != row) {
                self.previous_shop = None;
            }
            let hud = self.read_hud(ocr, row, strip_pixels, strip.width as usize);
            let slots = self.slots(row, strip_pixels, strip.width as usize);
            let bench = bench_fingerprint(pixels, width, height);
            if let (Some(hud), Some(slots)) = (hud, slots) {
                signal.level = Some(hud.level);
                let next = hud.shop_state(slots, bench);
                if let Some(previous) = &self.previous_shop {
                    match cheat::infer(previous, &next, grace) {
                        cheat::Infer::Quiet => (),
                        cheat::Infer::Actions(actions) => signal.actions = actions,
                        cheat::Infer::Uncertain => signal.uncertain = true,
                    }
                }
                self.previous_shop = Some(next);
            }
        } else {
            self.previous_shop = None;
            self.slot_crops = None;
        }
        signal
    }
}

fn debug_capture(game: Bounds, pixels: &[u32], report: &serde_json::Value) -> Result<(), Box<dyn std::error::Error>> {
    let root = crate::vault::data_root()?;
    let dir = root.join("tft-vision-debug").join("cheat");
    std::fs::create_dir_all(&dir)?;
    let width = game.width as usize;
    let band_h = (game.height / 6).max(1) as usize;
    let band = crop_region(pixels, width, 0, 0, game.width, band_h as i32).ok_or("bad debug crop")?;
    let gray = gray_crop(&band, width, 0, 0, game.width, band_h as i32).ok_or("bad debug crop")?;
    gray.save(dir.join("top-hud.png"))?;
    let doc = serde_json::json!({
        "timestamp_ms": SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).unwrap_or_default().as_millis(),
        "game": [game.width, game.height],
        "prefilter": report,
    });
    std::fs::write(dir.join("decision.json"), serde_json::to_vec_pretty(&doc)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_parser_accepts_hud_dashes_and_rejects_other_text() {
        assert_eq!(parse_round("2-6"), Some((2, 6)));
        assert_eq!(parse_round(" 4 – 2 "), Some((4, 2)));
        assert_eq!(parse_round("2—1"), Some((2, 1)));
        assert_eq!(parse_round("24"), None);
        assert_eq!(parse_round("2-6-1"), None);
        assert_eq!(parse_round("0-1"), None);
        assert_eq!(parse_round(""), None);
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

    #[test]
    fn template_matcher_finds_a_bundled_tier_icon() {
        let template = TEMPLATES.iter().find(|t| t.tier == 1 && t.size == 16).unwrap();
        let mut frame = HalfFrame { width: 160, height: 160, pixels: vec![0; 160 * 160 * 3] };
        for p in &template.points {
            let o = ((40 + p.y as usize) * 160 + 40 + p.x as usize) * 3;
            frame.pixels[o..o + 3].copy_from_slice(&p.rgb);
        }
        let (presence, report) = frame.presence();
        assert!(matches!(presence, Presence::Present(1)), "report best={:?} second={:?}", report.best, report.second);
        assert!(report.best.unwrap().1 <= 2);
    }
}
