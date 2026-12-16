//! Screen-only Cheat Code tracking. The worker observes one game frame at a time;
//! no game process memory, hooks or input injection are used.
use super::{
    super::cheat::{self, Presence, ShopState, Signal, Slot},
    Bounds, Duration, GrayImage, Row, field, number, title, GOLD, LEVEL, XP,
    diagnostic, icon,
    Instant,
};
use windows::Media::Ocr::OcrEngine;
use std::sync::OnceLock;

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
            let debug_dir = if diagnostic::enabled()
                && self.last_debug.is_none_or(|t| now.duration_since(t) >= Duration::from_secs(5))
            {
                self.last_debug = Some(now);
                match crate::vault::data_root().and_then(|root| {
                    let dir = root.join("tft-vision-debug").join("cheat");
                    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                    Ok(dir)
                }) {
                    Ok(dir) => Some(dir),
                    Err(e) => {
                        eprintln!("TFT Cheat Code diagnostic directory: {e}");
                        None
                    }
                }
            } else {
                None
            };
            let raw_presence = match icon::detect(game, pixels, debug_dir.as_deref()) {
                Presence::Unknown => None,
                Presence::Absent => Some(None),
                Presence::Present(tier) => Some(Some(tier)),
            };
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

#[cfg(test)]
mod tests {
    use super::*;
    use image::imageops;

    fn fixture_icon(frame: &mut [u32], game: Bounds, panel: bool) {
        let (bytes, x, y): (&[u8], _, _) = if panel {
            (include_bytes!("fixtures/cheat-panel-icon-crop.png"), 615, 255)
        } else {
            (include_bytes!("fixtures/cheat-board-icon-crop.png"), 500, 225)
        };
        let crop = image::load_from_memory(bytes).unwrap().to_rgba8();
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
            for (file, width, height) in [("board.png", 91, 144), ("panel.png", 116, 105)] {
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
                detector.fast_ticks = 1;
                let start = Instant::now();
                let pixels = crop_region(&frame, width as usize, strip.x, strip.y, strip.width, strip.height).unwrap();
                let reading = super::super::read_frame(&mut scanner, &engine, strip, &pixels, true, true).unwrap().1;
                if tick > 0 { assert!(reading.hud.is_some()); }
                let shop_ms = start.elapsed().as_secs_f64() * 1000.;
                let signal = detector.observe(&engine, game, &frame, strip, &pixels, start);
                let total_ms = start.elapsed().as_secs_f64() * 1000.;
                if tick > 0 { assert_eq!(signal.presence, Presence::Present(2)); }
                println!("{width}x{height} tick={tick} shop={shop_ms:.2}ms cheat={:.2}ms total={total_ms:.2}ms", total_ms - shop_ms);
            }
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

}
