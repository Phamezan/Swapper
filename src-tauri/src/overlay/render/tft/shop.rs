//! Player shop and XP HUD. A vanished offer cannot prove a purchase, and a
//! purchase cannot prove a merge. Only use direct, own-view star evidence.
mod cheat;
mod armory;
mod choice;
mod client_log;
mod corpus;
mod diagnostic;
mod icon;
mod pick;
mod recap;
mod scout;
mod swords;
mod tooltip;
#[cfg(test)]
mod replay;
#[cfg(test)]
mod audit;
pub(super) mod augment;

pub(super) use client_log::ClientLog;
#[cfg(test)]
pub(super) use client_log::{join, line, star_up};
pub(super) use corpus::Recorder;
pub(super) use recap::Live as Recap;

// Changed offers can appear just after a scan.
const SHOP_POLL: Duration = Duration::from_millis(60);
const SCENE_POLL: Duration = Duration::from_millis(250);

use super::{
    Bounds, Renderer, Duration, Instant, mpsc,
    paint::hud,
    plan::{canonical_unit_id, star_target, Panel},
    vision::{normalize, read},
};
#[cfg(test)]
use super::{plan::Action, vision::{sample, stable}};
use image::{imageops, GrayImage};
use windows::Media::Ocr::OcrEngine;
use windows_sys::Win32::{
    Foundation::HWND,
    Graphics::GdiPlus::*,
    UI::{HiDpi::*, WindowsAndMessaging::GetForegroundWindow},
};
use std::result::Result::Ok;

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
enum Mark {
    None,
    Pin,
    Veil,
}

fn mark(panel: &Panel, offers: &[&str], own_stars: Option<u8>) -> Mark {
    if offers.is_empty() { return Mark::None; }
    if !panel.settings.shop_marks || panel.units.is_empty() {
        return Mark::None;
    }
    if panel.units.iter().any(|unit| {
        offers.contains(&unit.api_name.as_str())
            && !panel.reached(unit)
            && !own_stars.is_some_and(|s| s >= star_target(unit) && s <= 3)
    }) {
        return Mark::Pin;
    }
    if panel.settings.shop_veil {
        Mark::Veil
    } else {
        Mark::None
    }
}

fn shop_title_key(text: &str) -> String {
    let text = normalize(text);
    let title = text.rsplit_once(' ').filter(|(_, cost)| matches!(*cost, "1" | "2" | "3" | "4" | "5" | "6" | "7"))
        .map_or(text.as_str(), |(name, _)| name);
    shop_name_key(title)
}

fn identify<'a>(names: impl Iterator<Item = (&'a str, &'a str)>, text: &str) -> Option<&'a str> {
    let key = shop_title_key(text);
    if key.is_empty() { return None; }
    let mut exact = None;
    let mut exact_count = 0;
    let mut similar = None;
    let mut similar_count = 0;
    let ocr_key = shop_ocr_key(&key);
    for (id, name) in names {
        let name_key = shop_name_key(&normalize(name));
        if name_key == key {
            exact = Some(id);
            exact_count += 1;
        } else if shop_ocr_key(&name_key) == ocr_key {
            similar = Some(id);
            similar_count += 1;
        }
    }
    match (exact_count, similar_count) {
        (1, _) => exact,
        (0, 1) => similar,
        _ => None,
    }
}

fn shop_name_key(text: &str) -> String {
    text.chars().filter(|&ch| !matches!(ch, ' ' | '\'' | '.')).collect()
}

fn shop_ocr_key(text: &str) -> String {
    text.chars().map(|ch| match ch { 'i' | 'l' | '1' => 'i', 'o' | '0' => 'o', _ => ch }).collect()
}

fn offered_ids<'a>(names: &[(&'a str, &'a str)], text: &str) -> Vec<&'a str> {
    if let Some(id) = identify(names.iter().copied(), text) {
        return vec![id];
    }
    let key = shop_title_key(text);
    if key.is_empty() { return Vec::new(); }
    names.iter()
        .filter(|(_, name)| shop_name_key(&normalize(name)) == key)
        .map(|(id, _)| *id)
        .collect()
}

#[test]
fn set19_shop_roster_matches_ocr_without_guessing_neighbours() {
    let roster: Vec<(String, String)> =
        serde_json::from_slice(include_bytes!("shop/fixtures/set19-shop-roster.json")).unwrap();
    assert_eq!(roster.len(), 94);
    let read = |s: &str| identify(roster.iter().map(|(id, name)| (id.as_str(), name.as_str())), s);
    for (id, name) in &roster {
        let expected = (roster.iter().filter(|(_, other)| other == name).count() == 1).then_some(id.as_str());
        assert_eq!(read(name), expected, "{name}");
        for label in [
            format!("  {name}  4 "),
            name.replace([' ', '\'', '’', '.'], ""),
            name.replace(['o', 'O'], "0"),
            name.replace(['i', 'I', 'l', 'L'], "1"),
        ] {
            assert_eq!(read(&label), expected, "{label}");
        }
    }
    for name in ["Yone", "Yorick", "Yasuo", "Vi", "Zac", "Jax", "Twisted Fate", "Renata Glasc", "Dr. Mundo"] {
        assert!(read(name).is_some(), "{name}");
    }
    assert_eq!(read("Yonee"), None);
    assert_eq!(read("Yorik"), None);
    assert_eq!(read("Akali"), None);
    assert_eq!(identify([("cho", "Cho'Gath")].into_iter(), "Cho Gath 3"), Some("cho"));
    assert_eq!(identify([("a", "Lo"), ("b", "Io")].into_iter(), "10"), None);
}

#[cfg(test)]
fn fixture_roster() -> Vec<(String, String)> {
    serde_json::from_slice(include_bytes!("shop/fixtures/set19-shop-roster.json")).unwrap()
}

#[cfg(test)]
fn fixture_roster_names() -> Vec<String> {
    let mut names: Vec<String> = fixture_roster().into_iter().map(|(_, name)| name).collect();
    names.sort();
    names.dedup();
    names
}

#[test]
fn roster_text_matching_requires_two_copies_and_prefers_longest() {
    let roster = fixture_roster_names();
    assert_eq!(match_roster_name(&roster, "Viego Viego Viego"), Some("Viego".into()));
    assert_eq!(match_roster_name(&roster, "Viego Viego Jax"), Some("Viego".into()));
    assert_eq!(match_roster_name(&roster, "viegvieg viego"), None);
    assert_eq!(match_roster_name(&roster, "Vi Vi Viego"), None);
    assert_eq!(match_roster_name(&roster, "Vi Vi Vi"), Some("Vi".into()));
    assert_eq!(match_roster_name(&roster, "Viego"), None);
    assert_eq!(match_roster_name(&roster, ""), None);
}

#[test]
fn shop_title_sheet_reads_every_drawn_name() {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let sheet = image::load_from_memory(include_bytes!("shop/fixtures/shop-title-sheet.png")).unwrap().to_luma8();
    assert_eq!(sheet.dimensions(), (476, 3255));
    let roster = fixture_roster_names();
    assert_eq!(roster.len(), 93);
    let mut wrong = Vec::new();
    let mut misses = Vec::new();
    for (row, name) in roster.iter().enumerate() {
        let y = row as u32 * 35;
        for (x, w, h) in [(0u32, 201u32, 35u32), (201, 149, 26), (350, 126, 22)] {
            let crop = imageops::crop_imm(&sheet, x, y, w, h).to_image();
            match shop_title(&engine, &crop, Some(&roster)) {
                Some(got) if &got == name => {}
                Some(got) if roster.contains(&got) => wrong.push(format!("{name}: got {got}")),
                other => misses.push(format!("{name} at x={x}: {other:?}")),
            }
        }
    }
    assert!(wrong.is_empty(), "wrong: {wrong:?}");
    assert!(misses.len() <= 2, "{} misses: {misses:?}", misses.len());
}

// Compare the entire star strip, including the spaces beside it. Templates
// must come from the same UI scale, theme and position on the player's HUD.
#[cfg(test)]
fn stars(strip: &GrayImage, templates: &[GrayImage; 3]) -> Option<u8> {
    if strip.width() == 0 || strip.height() == 0 {
        return None;
    }
    let mut matched = None;
    for (i, t) in templates.iter().enumerate() {
        if strip.dimensions() != t.dimensions() {
            return None;
        }
        let mismatch = strip
            .as_raw()
            .iter()
            .zip(t.as_raw())
            .filter(|(a, b)| a.abs_diff(**b) > 24)
            .count();
        if mismatch * 100 <= strip.len() {
            if matched.is_some() {
                return None;
            }
            matched = Some(i as u8 + 1);
        } else if mismatch * 100 < strip.len() * 5 {
            return None;
        }
    }
    matched
}

#[cfg(test)]
#[derive(Default)]
struct Ownership {
    previous: Option<(String, u8)>,
}

#[cfg(test)]
impl Ownership {
    // The caller must verify the player's own view BEFORE obtaining a crop.
    // Unknown view never runs the pixel reader. Never latch a past purchase.
    fn observe(
        &mut self,
        own_view: bool,
        id: &str,
        crop: impl FnOnce() -> Option<u8>,
    ) -> Option<u8> {
        let now = if own_view {
            crop().map(|n| (id.into(), n))
        } else {
            None
        };
        stable(&mut self.previous, now).map(|(_, n)| n)
    }
}

#[test]
fn targets_require_direct_evidence_and_respect_corrections() {
    let mut p = Panel::default();
    assert!(p.settings.xp_helper && p.settings.shop_marks && !p.settings.shop_veil);
    p.act(Action::Add("a".into()), Some(1), false);
    assert_eq!(mark(&p, &["b"], None), Mark::None);
    p.settings.shop_veil = true;
    assert_eq!(mark(&p, &[], None), Mark::None);
    assert_eq!(mark(&p, &["a"], None), Mark::Pin);
    assert_eq!(mark(&p, &["b"], None), Mark::Veil);
    assert_eq!(mark(&p, &["a"], Some(2)), Mark::Veil);
    p.act(Action::Cell(1), None, false);
    assert_eq!(mark(&p, &["a"], Some(2)), Mark::Pin);
    assert_eq!(mark(&p, &["a"], Some(3)), Mark::Veil);
    // The client's star-up counts once it meets the target (3 here).
    assert!(p.log_stars(false, &[("a".into(), 2)]));
    assert_eq!(mark(&p, &["a"], None), Mark::Pin);
    p.log_stars(false, &[("a".into(), 3)]);
    assert_eq!(mark(&p, &["a"], None), Mark::Veil);
    assert!(super::Panel::reached(&p, &p.units[0]));
    p.log_stars(true, &[]);
    assert_eq!(mark(&p, &["a"], None), Mark::Pin);
    // Hand mark and undo flow through Panel::reached() into shop marks.
    p.act(Action::ToggleDone(Some(1), 0), None, false);
    assert_eq!(mark(&p, &["a"], None), Mark::Veil);
    p.act(Action::ToggleDone(Some(1), 0), None, false);
    assert_eq!(mark(&p, &["a"], None), Mark::Pin);
    p.settings.shop_marks = false;
    assert_eq!(mark(&p, &["a"], None), Mark::None);
}

#[test]
fn synthetic_strip_rejects_occlusion_ambiguity_and_view_changes() {
    let templates = [1, 2, 3].map(|count| {
        GrayImage::from_fn(60, 20, |x, y| {
            let dx = (x % 20) as i32 - 10;
            let dy = y as i32 - 10;
            image::Luma([if x / 20 < count && dx.abs() + dy.abs() < 8 {
                255
            } else {
                0
            }])
        })
    });
    let mut state = Ownership::default();
    let two = || stars(&templates[1], &templates);
    assert_eq!(state.observe(true, "a", two), None);
    assert_eq!(state.observe(true, "a", two), Some(2));
    assert_eq!(state.observe(false, "a", || panic!("must not read")), None);
    assert_eq!(state.observe(true, "a", two), None);
    assert_eq!(state.observe(true, "b", two), None);
    let mut covered = templates[1].clone();
    covered.as_mut()[0..200].fill(130);
    assert_eq!(stars(&covered, &templates), None);
    assert_eq!(
        stars(
            &templates[1],
            &[
                templates[1].clone(),
                templates[1].clone(),
                templates[2].clone()
            ]
        ),
        None
    );
    assert_eq!(
        identify([("a", "Same"), ("b", "Same")].into_iter(), "Same"),
        None
    );
    assert_eq!(identify([("a", "Viego")].into_iter(), "Vieg"), None);
}

#[test]
#[ignore = "Original single 272x212 shop crop and Windows OCR"]
fn shop_crop() {
    let img = sample("12.png");
    assert_eq!(img.dimensions(), (272, 212));
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let name = imageops::crop_imm(&img, 10, 170, 192, 37).to_image();
    assert!(std::env::var_os("SWAPPER_DATA_DIR").is_some());
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let catalog = runtime.block_on(crate::tft::overlay_catalog()).unwrap();
    for factor in [1, 2, 3] {
        let scaled = imageops::resize(
            &name,
            192 * factor,
            37 * factor,
            imageops::FilterType::Lanczos3,
        );
        let binary = GrayImage::from_fn(scaled.width(), scaled.height(), |x, y| {
            image::Luma([if scaled.get_pixel(x, y)[0] > 140 {
                0
            } else {
                255
            }])
        });
        for (kind, crop) in [("gray", &scaled), ("contrast", &binary)] {
            let start = std::time::Instant::now();
            let text = read(&engine, crop).unwrap();
            let matched = identify(
                catalog
                    .assets
                    .champions
                    .iter()
                    .map(|(id, a)| (id.as_str(), a.name.as_str())),
                &text,
            );
            println!(
                "{factor}x {kind} {text:?}, matched={matched:?}, {:?}",
                start.elapsed()
            );
            if let Some(id) = matched {
                assert_eq!(catalog.assets.champions[id].name, "Viego");
            }
        }
    }
}

// Coordinates in the isolated 1460 × 278 shop reference. The long gold rule
// above the five cards measures 1116 units, one slot pitch measures 240.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Row {
    x: i32,
    y: i32,
    span: i32,
}

impl Row {
    fn px(self, n: i32) -> i32 {
        (n * self.span + 558) / 1116
    }

    // 180 px between slot centres at 1080p.
    fn scale(self) -> f32 {
        self.span as f32 / 837.
    }

    // Allow three digits on both sides of the balance chevron.
    fn hint_space(self) -> i32 {
        (184. * self.scale().max(0.8)).ceil() as i32
    }

    fn find(pixels: &[u32], width: usize) -> Option<Self> {
        if width == 0 || pixels.len() % width != 0 { return None; }
        let height = pixels.len() / width;
        let gold = |pixel: u32| {
            let [b, g, r, _] = pixel.to_le_bytes();
            (75..=165).contains(&r) && r > g && g.saturating_sub(b) > 15 && r - b >= 31
        };
        for (y, line) in pixels.chunks_exact(width).enumerate() {
            if !gold(line[width / 2]) { continue; }
            let mut start = 0;
            for (x, pixel) in line.iter().enumerate() {
                if gold(*pixel) {
                    continue;
                }
                let span = (x - start) as i32;
                if span >= (width as i32 / 4).max(600) {
                    let mut row = Row { x: start as i32, y: y as i32, span };
                    row.x -= row.px(258);
                    row.y -= row.px(60);
                    if row.x >= 0 && row.y >= 0 && row.x + row.px(1448) <= width as i32
                        && row.y + row.px(250) <= height as i32
                        && (row.x + row.px(730) - width as i32 / 2).abs() < row.px(120)
                        && (height as i32 - row.y - row.px(250)) < row.px(100) {
                        // A divider alone is insufficient. Verify the dark gaps
                        // between cards at the inferred pitch before any OCR.
                        let gaps = (0..5).filter(|i| {
                            let x = row.x + row.px(253 + i * 240);
                            [95, 180, 235].into_iter().all(|dy| {
                                let y = row.y + row.px(dy);
                                let p = pixels[y as usize * width + x as usize];
                                (p >> 8) & 255 < 55
                            })
                        });
                        if gaps.count() >= 4 { return Some(row); }
                    }
                }
                start = x + 1;
            }
        }
        None
    }

    fn crop(self, pixels: &[u32], width: usize, [x, y, w, h]: [i32; 4], blue: bool) -> Option<GrayImage> {
        let left = self.x + self.px(x);
        let top = self.y + self.px(y);
        let (w, h) = (self.px(w), self.px(h));
        if left < 0 || top < 0 || w <= 0 || h <= 0
            || (left + w) as usize > width || (top + h) as usize > pixels.len().checked_div(width)? {
            return None;
        }
        Some(GrayImage::from_fn(w as u32, h as u32, |i, j| {
            let pixel = pixels[(top as usize + j as usize) * width + left as usize + i as usize];
            // Gold digits are white, the adjacent coin has little blue.
            image::Luma([if blue { pixel as u8 } else { (pixel >> 8) as u8 }])
        }))
    }
}

fn field(engine: &OcrEngine, crop: &GrayImage) -> Option<String> { field_at(engine, crop, 64) }

fn field_at(engine: &OcrEngine, crop: &GrayImage, height: u32) -> Option<String> {
    let w = crop.width() * height / crop.height();
    let mut img = imageops::resize(crop, w, height, imageops::FilterType::Triangle);
    for p in img.as_mut() { *p = 255 - *p; }
    read(engine, &img).ok()
}

fn high_contrast_field(engine: &OcrEngine, crop: &GrayImage) -> Option<String> {
    let mask = GrayImage::from_fn(crop.width(), crop.height(), |x, y| {
        image::Luma([if crop[(x, y)][0] >= 155 { 255 } else { 0 }])
    });
    field(engine, &mask)
}

/// A name seen in at least two of the three copies that explains most of the text.
fn match_roster_name(roster: &[String], text: &str) -> Option<String> {
    let text = shop_ocr_key(&shop_name_key(&normalize(text)));
    let mut seen: Vec<(String, usize, &String)> = roster.iter().filter_map(|name| {
        let key = shop_ocr_key(&shop_name_key(&normalize(name)));
        let count = if key.is_empty() { 0 } else { text.matches(&key).count() };
        (count > 0).then_some((key, count, name))
    }).collect();
    seen.sort_by_key(|(key, _, _)| std::cmp::Reverse(key.len()));
    let (key, _, name) = seen.iter().find(|(key, count, _)| *count >= 2 && count * key.len() * 5 >= text.len() * 3)?;
    // "Vi" is inside "Viego": one longer name around it, or a tie, proves nothing.
    let unclear = seen.iter().any(|(other, count, other_name)| other_name != name
        && ((other.len() > key.len() && other.contains(key.as_str())) || (other.len() == key.len() && *count >= 2)));
    (!unclear).then(|| (*name).clone())
}

fn read_strong_title(engine: &OcrEngine, crop: &GrayImage, roster: &[String]) -> Option<String> {
    let (width, height) = crop.dimensions();
    let (mut min_x, mut min_y) = (width, height);
    let (mut max_x, mut max_y) = (0u32, 0u32);
    let mut ink = false;
    for (x, y, pixel) in crop.enumerate_pixels() {
        if pixel[0] >= 155 {
            ink = true;
            min_x = min_x.min(x);
            min_y = min_y.min(y);
            max_x = max_x.max(x + 1);
            max_y = max_y.max(y + 1);
        }
    }
    if !ink {
        return None;
    }
    let left = min_x.saturating_sub(1);
    let top = min_y.saturating_sub(1);
    let right = (max_x + 1).min(width);
    let bottom = (max_y + 1).min(height);
    let (w, h) = (right - left, bottom - top);
    if w == 0 || h == 0 {
        return None;
    }
    let band = GrayImage::from_fn(w, h, |x, y| {
        let v = crop.get_pixel(left + x, top + y)[0] as i32;
        image::Luma([(((v - 110) * 255 / 110).clamp(0, 255)) as u8])
    });
    let scaled_w = ((w * 44 + h / 2) / h).max(1);
    let scaled = imageops::resize(&band, scaled_w, 44, imageops::FilterType::Triangle);
    let (pad, gap) = (20u32, 34u32);
    let mut sheet = GrayImage::new(pad * 2 + scaled_w * 3 + gap * 2, pad * 2 + 44);
    for i in 0..3 {
        imageops::replace(
            &mut sheet,
            &scaled,
            (pad + i * (scaled_w + gap)) as i64,
            pad as i64,
        );
    }
    for p in sheet.as_mut() {
        *p = 255 - *p;
    }
    let text = read(engine, &sheet).ok()?;
    match_roster_name(roster, &text)
}

type Cached = Option<(GrayImage, Option<String>, u8)>;

/// A retry keeps the crop its slot was first read from: replacing it lets an
/// animated background drift into a "new" card and restart the count forever.
fn store_title(slot: &mut Cached, changed: bool, crop: &GrayImage, text: Option<String>) {
    let (crop, reads) = match slot.take() {
        Some((old, _, reads)) if !changed => (old, reads.saturating_add(1)),
        _ => (crop.clone(), 1),
    };
    *slot = Some((crop, text, reads));
}

#[test]
fn retries_keep_the_first_crop_and_a_new_card_starts_over() {
    let crop = |v| GrayImage::from_pixel(1, 1, image::Luma([v]));
    let mut slot = None;
    for (v, changed) in [(1, true), (2, false), (3, false)] {
        store_title(&mut slot, changed, &crop(v), Some("?".into()));
    }
    assert_eq!(slot, Some((crop(1), Some("?".into()), 3)));
    store_title(&mut slot, true, &crop(4), Some("Jinx".into()));
    assert_eq!(slot, Some((crop(4), Some("Jinx".into()), 1)));
}

fn shop_title(engine: &OcrEngine, crop: &GrayImage, roster: Option<&[String]>) -> Option<String> {
    if !crop.as_raw().iter().any(|&v| v > 145) {
        return Some(String::new());
    }
    // The title well can be bright enough for grayscale OCR to drop all ink.
    let Some(roster) = roster else {
        return field(engine, crop).filter(|s| !s.trim().is_empty())
            .or_else(|| high_contrast_field(engine, crop));
    };
    if let Some(name) = read_strong_title(engine, crop, roster) { return Some(name); }
    let known = |text: &Option<String>| {
        identify(roster.iter().map(|name| (name.as_str(), name.as_str())), text.as_deref()?).map(str::to_owned)
    };
    let gray = field(engine, crop);
    if let Some(name) = known(&gray) { return Some(name); }
    let contrast = high_contrast_field(engine, crop);
    known(&contrast).or_else(|| gray.filter(|s| !s.trim().is_empty())).or(contrast)
}

fn xp_bar_text(engine: &OcrEngine, crop: &GrayImage) -> Option<String> {
    field(engine, crop).filter(|s| parse_bar(s).is_some())
        .or_else(|| high_contrast_field(engine, crop).filter(|s| parse_bar(s).is_some()))
}

// Windows OCR often drops a single digit. Require four identical copies
// of the tightly bounded numeral, including any leading digits.
fn number(engine: &OcrEngine, crop: &GrayImage) -> Option<usize> {
    let ink = |x: &u32| (0..crop.height()).any(|y| crop.get_pixel(*x, y)[0] > 150);
    let left = (0..crop.width()).find(ink)?;
    let right = (0..crop.width()).rfind(ink)? + 1;
    let digits = imageops::crop_imm(crop, left, 0, right - left, crop.height()).to_image();
    let pad = (crop.height() / 5).max(2);
    let step = digits.width() + pad;
    let mut line = GrayImage::new(4 * step + pad, digits.height());
    for i in 0..4 {
        imageops::replace(&mut line, &digits, (pad + i * step).into(), 0);
    }
    let text = field(engine, &line)?.replace(' ', "");
    if !text.bytes().all(|c| c.is_ascii_digit()) || !(4..=12).contains(&text.len()) {
        return None;
    }
    let n = &text[..text.len() / 4];
    (n.repeat(4) == text).then(|| n.parse().ok()).flatten()
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
struct Hud {
    level: usize,
    xp: usize,
    goal: usize,
    gold: usize,
    buy: bool,
}

impl Hud {
    fn cost(self) -> Option<usize> {
        let [_, goal, _] = *super::tools::DATA.xp.iter().find(|r| r[0] == self.level + 1)?;
        if !self.buy || self.goal != goal || self.xp >= goal {
            return None;
        }
        Some((goal - self.xp).div_ceil(4) * 4)
    }
}

#[derive(Clone, Default, Debug)]
struct Reading {
    names: [Option<String>; 5],
    hud: Option<Hud>,
}

#[derive(Default, serde::Serialize, serde::Deserialize)]
struct Decision {
    room: bool,
    xp_enabled: bool,
    marks_enabled: bool,
    level: Option<usize>,
    bar: Option<[usize; 2]>,
    gold: Option<usize>,
    buy_label: bool,
    bright: bool,
}

impl Decision {
    fn hud(&self) -> Option<Hud> {
        let [xp, goal] = self.bar?;
        let gold = self.gold?;
        if !self.buy_label { return None; }
        // Below 4g the game dims Buy XP even when purchases are allowed.
        Some(Hud { level: self.level?, xp, goal, gold, buy: gold < 4 || self.bright })
    }

}

const LEVEL: [i32; 4] = [67, 20, 37, 32];
const XP: [i32; 4] = [154, 21, 70, 30];
const GOLD: [i32; 4] = [800, 22, 70, 33];
const BUY: [i32; 4] = [28, 86, 96, 34];

fn title(i: usize) -> [i32; 4] {
    [262 + i as i32 * 240, 214, 178, 31]
}

enum Update {
    Clear([bool; 5]),
    Frame(Option<(Row, Reading)>),
    CapturePaused,
    Cheat { epoch: u64, signal: super::cheat::Signal },
    Recap { epoch: u64, frame: recap::Frame },
    Augments(augment::Offer),
    AugmentPick { id: String, match_id: Option<String>, started_at: u64 },
    Armory(armory::Offer),
    Scout(scout::Marks),
}

#[derive(Default)]
struct Scanner {
    // Capture omits the sides of the game. The helper can still draw there.
    inset: i32,
    updates: Option<mpsc::Sender<Update>>,
    decision: Decision,
    last: Option<Row>,
    previous: Reading,
    confirmed_hud: Option<Hud>,
    cache: [Cached; 9],
    roster: Option<std::sync::Arc<Vec<String>>>,
    /// Where the HUD last read in full, for when the cards are covered.
    held: Option<(Row, Hud)>,
}

impl Scanner {
    fn scan(&mut self, engine: &OcrEngine, pixels: &[u32], width: usize, marks: bool, xp: bool) -> Option<(Row, Reading)> {
        let row = Row::find(pixels, width);
        let moved = self.last != row;
        if moved || row.is_none() {
            if let (Some(_), Some(tx)) = (self.last, &self.updates) {
                let _ = tx.send(Update::Clear([true; 5]));
            }
            self.last = row;
            self.previous = Reading::default();
            self.confirmed_hud = None;
            self.cache = Default::default();
        }
        let Some(row) = row else { return self.covered(engine, pixels, width, xp) };
        // Never wait for Windows OCR to finish before clearing a rerolled slot.
        let titles: [_; 5] = std::array::from_fn(|i| marks.then(|| row.crop(pixels, width, title(i), false)).flatten());
        let changed = std::array::from_fn(|i| {
            if moved || !marks { return true; }
            let Some((old, _, _)) = &self.cache[4 + i] else { return true };
            let Some(now) = &titles[i] else { return true };
            // Ignore small brightness changes on animated card backgrounds.
            old.as_raw().iter().zip(now.as_raw()).filter(|(a, b)| {
                (**a > 145) != (**b > 145) && a.abs_diff(**b) > 40
            }).take(4).count() >= 4
        });
        let roster = self.roster.clone();
        let roster_slice = roster.as_deref().map(Vec::as_slice);
        let reread: [bool; 5] = std::array::from_fn(|i| {
            if changed[i] { return true; }
            let Some(crop) = titles[i].as_ref() else { return false };
            let Some((_, name, reads)) = self.cache[4 + i].as_ref() else { return false };
            let Some(roster) = &roster else { return name.is_none() };
            if *reads >= 3 { return false; }
            let matched = name.as_deref().is_some_and(|name| roster.iter().any(|n| n == name));
            let ink = crop.as_raw().iter().any(|&v| v > 145);
            ink && !matched
        });
        if changed.iter().any(|&v| v) && self.previous.names.iter().any(Option::is_some) {
            for (i, clear) in changed.iter().enumerate() {
                if *clear { self.previous.names[i] = None; }
            }
            if let Some(tx) = &self.updates { let _ = tx.send(Update::Clear(changed)); }
        }
        let mut get = |i: usize, rect, numeric| {
            let crop = row.crop(pixels, width, rect, i == 2)?;
            if let Some((old, Some(text), _)) = &self.cache[i] {
                if old == &crop { return Some(text.clone()); }
            }
            let text = if numeric {
                number(engine, &crop)?.to_string()
            } else if i == 1 {
                xp_bar_text(engine, &crop)?
            } else {
                field(engine, &crop)?
            };
            self.cache[i] = Some((crop, Some(text.clone()), 0));
            Some(text)
        };
        let room = row.x + self.inset >= row.hint_space();
        let mut d = Decision { room, xp_enabled: xp, marks_enabled: marks, ..Default::default() };
        if xp && room {
            d.level = get(0, LEVEL, true).and_then(|v| v.parse().ok());
            d.bar = get(1, XP, false).and_then(|v| parse_bar(&v));
            d.gold = get(2, GOLD, true).and_then(|v| v.parse().ok());
            d.buy_label = get(3, BUY, false).is_some_and(|v| normalize(&v) == "buy xp");
            d.bright = row.crop(pixels, width, BUY, false)?.as_raw().iter().any(|&v| v > 150);
        }
        let hud = d.hud();
        if !xp || !room || hud == self.previous.hud {
            self.confirmed_hud = hud;
        }
        self.previous.hud = hud;
        self.decision = d;
        let names = std::array::from_fn(|i| {
            if !marks { return None; }
            if reread[i] {
                match &titles[i] {
                    Some(crop) => store_title(&mut self.cache[4 + i], changed[i], crop, shop_title(engine, crop, roster_slice)),
                    None => self.cache[4 + i] = None,
                }
            }
            self.cache[4 + i].as_ref().and_then(|(_, name, _)| name.as_deref())
                .filter(|name| !name.is_empty()).map(str::to_owned)
        });
        self.previous.names.clone_from(&names);
        if let Some(hud) = self.confirmed_hud { self.held = Some((row, hud)); }
        Some((row, Reading { names, hud: self.confirmed_hud }))
    }

    /// Dragging a unit swaps the cards for the sell panel, but the level and XP
    /// strip stays. Keep the hint while that strip reads, with the last gold.
    fn covered(&mut self, engine: &OcrEngine, pixels: &[u32], width: usize, xp: bool) -> Option<(Row, Reading)> {
        let (row, last) = self.held.filter(|_| xp)?;
        let crop = |rect| row.crop(pixels, width, rect, false);
        let hud = (|| {
            let [xp, goal] = strip_bar(engine, row, pixels, width)?;
            let level = crop(LEVEL).and_then(|c| number(engine, &c)).unwrap_or(last.level);
            let hud = Hud { level, xp, goal, ..last };
            hud.cost().map(|_| hud)
        })()?;
        self.held = Some((row, hud));
        Some((row, Reading { hud: Some(hud), ..Default::default() }))
    }
}

fn strip_bar(engine: &OcrEngine, row: Row, pixels: &[u32], width: usize) -> Option<[usize; 2]> {
    parse_bar(&xp_bar_text(engine, &row.crop(pixels, width, XP, false)?)?)
}

#[test]
fn live_shop_fields_recover_xp_and_viego() {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let green = |bytes| {
        let rgb = image::load_from_memory(bytes).unwrap().to_rgb8();
        GrayImage::from_fn(rgb.width(), rgb.height(), |x, y| image::Luma([rgb[(x, y)][1]]))
    };
    let xp = green(include_bytes!("shop/fixtures/live-xp-2121.png"));
    let bar = parse_bar(&xp_bar_text(&engine, &xp).unwrap()).unwrap();
    assert_eq!(bar, [16, 20]);
    assert_eq!(Hud { level: 5, xp: bar[0], goal: bar[1], gold: 47, buy: true }.cost(), Some(4));

    let title = green(include_bytes!("shop/fixtures/live-title-2292.png"));
    let roster = fixture_roster_names();
    let offer = shop_title(&engine, &title, Some(&roster)).unwrap();
    assert_eq!(identify([("DA_Viego19", "Viego")].into_iter(), &offer), Some("DA_Viego19"));
    let mut panel = Panel::default();
    panel.act(Action::Add("DA_Viego19".into()), Some(1), false);
    panel.units[0].stars = Some(3);
    panel.log_stars(false, &[("DA_Viego19".into(), 2)]);
    assert_eq!(mark(&panel, &["DA_Viego19"], None), Mark::Pin);
    panel.log_stars(false, &[("DA_Viego19".into(), 3)]);
    assert_eq!(mark(&panel, &["DA_Viego19"], None), Mark::None);
}

fn parse_bar(text: &str) -> Option<[usize; 2]> {
    let (xp, goal) = text.split_once('/')?;
    let digits = |part: &str| part.chars().filter(|c| !c.is_whitespace()).collect::<String>().parse().ok();
    Some([digits(xp)?, digits(goal)?])
}

#[test]
fn level_cost() {
    let hud = Hud { level: 4, xp: 2, goal: 10, gold: 3, buy: true };
    assert_eq!(hud.cost(), Some(8));
    let late = Hud { level: 9, xp: 0, goal: 68, gold: 68, buy: true };
    assert_eq!(Hint::from_hud(late), Some(Hint { cost: 68, gold: 68 }));
    assert_eq!(Hud { xp: 0, ..hud }.cost(), Some(12));
    assert_eq!(Hud { xp: 10, ..hud }.cost(), None);
    assert_eq!(Hud { goal: 12, ..hud }.cost(), None);
    assert_eq!(Hud { level: 10, ..hud }.cost(), None);
    assert_eq!(Hud { buy: false, ..hud }.cost(), None);
    assert_eq!(Hud { level: 1, xp: 0, goal: 2, ..hud }.cost(), Some(4));
}

#[test]
fn calibrated_row() {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    for (width, height) in [(1920, 1080), (2000, 1163), (2560, 1440)] {
        let width = (width * 84 / 100).min(height * 3 / 2);
        let (mut pixels, w) = fixture(width, height);
        let mut scanner = Scanner::default();
        let first = scanner.scan(&engine, &pixels, width as usize, true, true).unwrap().1;
        assert_eq!(first.names[0].as_deref(), Some("Zoe"));
        assert!(first.hud.is_none());
        let (row, second) = scanner.scan(&engine, &pixels, width as usize, true, true).unwrap();
        assert_eq!(second.names.each_ref().map(|n| n.as_deref()), [Some("Zoe"), Some("Kayn"), Some("Olaf"), None, Some("Katarina")]);
        assert!(diagnostic::crops(row, &pixels, width as usize).is_some());
        assert_eq!(second.hud, Some(Hud { level: 4, xp: 2, goal: 10, gold: 3, buy: true }));
        assert!((row.x - ((width-w)/2) as i32).abs() <= 2);
        assert!((row.px(240) - (240*height/1440) as i32).abs() <= 1);
        let mut panel = Panel::default();
        panel.act(Action::Add("a".into()), Some(1), false);
        panel.settings.shop_veil = true;
        panel.catalog = Some(serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19, "champions": {"a": {"name": "Zoe"}, "b": {"name": "Kayn"}},
                "champion_costs": {"a": 1, "b": 1},
                "traits": {"t": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
            },
            "champion_traits": {"a": {"t": 1}, "b": {"t": 1}}, "trait_breakpoints": {},
            "item_traits": {}, "augment_tiers": {}, "legends": []
        })).unwrap());
        let display = Display::new(row, &second, &panel).unwrap();
        assert_eq!(display.marks, [Mark::Pin, Mark::Veil, Mark::None, Mark::None, Mark::None]);
        assert_eq!(display.hint, Some(Hint { cost: 8, gold: 3 }));

        panel.settings.xp_helper = false;
        let disabled = Display::new(row, &second, &panel).unwrap();
        assert_eq!(disabled.hint, None);
        assert_eq!(disabled.marks, display.marks);

        // Blank the first card title and the XP label while retaining the shop.
        let unoccluded = pixels.clone();
        for [x, y, w, h] in [[262, 214, 178, 31], [154, 21, 70, 30]] {
            for dy in 0..row.px(h) {
                let start = (row.y + row.px(y) + dy) * width as i32 + row.x + row.px(x);
                pixels[start as usize..(start + row.px(w)) as usize].fill(0);
            }
        }
        let (_, changed) = scanner.scan(&engine, &pixels, width as usize, true, true).unwrap();
        assert_eq!(changed.hud, second.hud);
        assert!(changed.names[0].is_none());
        assert_eq!(changed.names[1].as_deref(), Some("Kayn"));
        let (_, recovered) = scanner.scan(&engine, &unoccluded, width as usize, true, true).unwrap();
        assert_eq!(recovered.hud, second.hud);
        let (_, first_miss) = scanner.scan(&engine, &pixels, width as usize, true, true).unwrap();
        assert_eq!(first_miss.hud, second.hud);
        let (_, missing_xp) = scanner.scan(&engine, &pixels, width as usize, true, true).unwrap();
        assert!(missing_xp.hud.is_none());
        pixels.fill(0);
        assert!(scanner.scan(&engine, &pixels, width as usize, true, true).is_none());

        // With no space left of the level box, suppress only the hint.
        let narrow = w + 20;
        let (pixels, _) = fixture(narrow, height);
        scanner.scan(&engine, &pixels, narrow as usize, true, true).unwrap();
        let (_, crowded) = scanner.scan(&engine, &pixels, narrow as usize, true, true).unwrap();
        assert!(crowded.hud.is_none());
        assert_eq!(crowded.names, second.names);
    }
}

// Unwind only across the optional shop boundary. Discard its thread-local
// state on failure rather than reusing a partially painted surface.
fn guarded<T>(work: impl FnOnce() -> T) -> Option<T> {
    static WARN: std::sync::Once = std::sync::Once::new();
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(work)).map_err(|_| {
        WARN.call_once(|| eprintln!("TFT vision failed. Skipping shop overlay."));
    }).ok()
}

#[derive(Default)]
pub(super) struct Live {
    vision: super::capture_mode::VisionGate,
    failed: bool,
    target: Option<(Bounds, (HWND, u32))>,
    requests: Option<mpsc::Sender<Job>>,
    results: Option<mpsc::Receiver<Update>>,
    pending: bool,
    sent: Option<Instant>,
    reading: Option<(Row, Reading)>,
    drawn: Option<Display>,
    layer: Option<Renderer>,
    cheat: Vec<super::cheat::Signal>,
    recap: Vec<recap::Frame>,
    recap_bought: Vec<Option<String>>,
    // Log findings waiting for the next job.
    bought: Vec<(Instant, Option<String>)>,
    observed: client_log::Observation,
    scan: bool,
    rescan: bool,
    scouting: bool,
    /// The frame in flight predates a buy: drop it.
    stale: bool,
    augment_names: Option<choice::Names>,
    augment_marks: augment::Live,
    pick_templates: Option<std::sync::Arc<pick::Templates>>,
    pick_build: Option<mpsc::Receiver<std::sync::Arc<pick::Templates>>>,
    pick_signature: (u32, usize),
    item_names: Option<choice::Names>,
    roster: Option<std::sync::Arc<Vec<String>>>,
    item_grades: armory::Live,
    scout_marks: scout::Live,
}

struct Job {
    epoch: u64,
    marks: bool,
    xp: bool,
    record: Option<(Recorder, corpus::Context)>,
    log: client_log::Observation,
    scan: bool,
    rescan: bool,
    scouting: bool,
    augment_names: Option<choice::Names>,
    pick_templates: Option<std::sync::Arc<pick::Templates>>,
    match_id: Option<String>,
    match_started_at: u64,
    item_names: Option<choice::Names>,
    roster: Option<std::sync::Arc<Vec<String>>>,
    scout: bool,
}

fn update_roster(scanner: &mut Scanner, roster: Option<std::sync::Arc<Vec<String>>>) {
    if scanner.roster.is_none() && roster.is_some() {
        scanner.cache[4..].fill(None);
    }
    scanner.roster = roster;
}

fn shop_ids<'a>(panel: &'a Panel, name: &str) -> Vec<&'a str> {
    let Some(c) = panel.catalog.as_ref() else { return Vec::new() };
    let names = c.assets.champions.iter().filter(|(id, _)| c.shop_champion(id))
        .map(|(id, a)| (id.as_str(), a.name.as_str())).collect::<Vec<_>>();
    offered_ids(&names, name)
}

fn read_frame(
    scanner: &mut Scanner,
    engine: &std::sync::OnceLock<Option<OcrEngine>>,
    strip: Bounds,
    pixels: &[u32],
    marks: bool,
    xp: bool,
) -> Option<(Row, Reading)> {
    let width = usize::try_from(strip.width).ok()?;
    if width.checked_mul(usize::try_from(strip.height).ok()?)? != pixels.len() { return None; }
    if engine.get().is_none() { Row::find(pixels, width)?; }
    let ocr = engine.get_or_init(|| OcrEngine::TryCreateFromUserProfileLanguages().ok());
    let (mut row, reading) = scanner.scan(ocr.as_ref()?, pixels, width, marks, xp)?;
    row.x += strip.x;
    row.y += strip.y;
    Some((row, reading))
}

pub(super) fn clear_of_panel(game: Bounds, layout: &super::Layout) -> bool {
    let strip = capture_strip(game);
    let bottom = layout.y + (layout.hit_h as f32 * layout.scale).ceil() as i32;
    // Include the left margin where the XP helper may extend beyond the strip.
    bottom <= strip.y || layout.x >= strip.x + strip.width
}

fn capture_strip(game: Bounds) -> Bounds {
    let width = (game.width * 84 / 100).min(game.height * 3 / 2);
    let height = game.height / 4;
    Bounds { x: game.x + (game.width - width) / 2, y: game.y + game.height - height, width, height }
}

#[derive(Clone, Copy)]
struct PickContext<'a> {
    match_id: Option<&'a str>,
    match_started_at: u64,
    scouting: bool,
    shop_readable: bool,
}

/// A level/XP strip alone does not prove the shop is uncovered.
fn shop_cards_readable(frame: bool, cards: bool) -> bool {
    frame && cards
}

/// Pause/observe decision for augment pick tracking, shared by `watch` and tests.
/// An offer anchored by "Choose One" is remembered even when the shop strip is
/// covered, while the HUD row is only read when the player's own shop is readable
/// and not scouting.
fn observe_pick<'a>(
    picker: &mut pick::Tracker,
    ctx: PickContext<'_>,
    offered: &[Option<String>; 3],
    crop: impl FnOnce() -> Option<&'a image::RgbImage>,
    templates: Option<&pick::Templates>,
) -> Option<String> {
    picker.sync_match(ctx.match_id, ctx.match_started_at);
    if ctx.scouting {
        picker.pause();
        return None;
    }
    let own_view = ctx.shop_readable;
    let has_offer = offered.iter().any(Option::is_some);
    if !has_offer && !own_view {
        picker.pause();
        return None;
    }
    let row_crop = if own_view { crop() } else { None };
    picker.observe(offered, row_crop, templates, own_view)
}

fn scene_trigger_reading(
    frame: Option<&(Row, Reading)>,
    marks: bool,
    xp: bool,
) -> Option<([Option<String>; 5], Option<Hud>)> {
    frame.map(|(_, reading)| (
        if marks { reading.names.clone() } else { Default::default() },
        if xp { reading.hud } else { None },
    ))
}

fn watch(
    game: Bounds,
    hwnd: HWND,
    pid: u32,
    jobs: mpsc::Receiver<Job>,
    tx: mpsc::Sender<Update>,
    vision: super::capture_mode::VisionGate,
) {
    unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
    let active = || unsafe { GetForegroundWindow() == hwnd } && super::bounds(hwnd, &[pid]) == Some(game);
    let strip = capture_strip(game);
    let mut scanner = Scanner {
        inset: strip.x - game.x,
        updates: Some(tx.clone()),
        ..Default::default()
    };
    let engine = std::sync::OnceLock::new();
    let debug = diagnostic::enabled();
    let mut detector = cheat::Detector::default();
    let mut augment_reader = choice::Reader::<3>::default();
    let mut augment_offer = augment::Offer::default();
    let mut picker = pick::Tracker::default();
    let mut item_reader = choice::Reader::<4>::default();
    let mut last_choices: Option<Instant> = None;
    let mut last_swords: Option<Instant> = None;
    let mut last_scene: Option<Instant> = None;
    let mut last_record: Option<Instant> = None;
    let mut delays = Vec::new();
    let mut last_reading = None;
    let mut scout_reader = scout::Reader::default();
    let mut last_scout: Option<Instant> = None;
    let mut last_epoch = 0;
    let mut last_recap_paused = false;
    let mut last_recap_round: Option<(u8, u8)> = None;
    while let Ok(Job {
        epoch, marks, xp, record, mut log, scan, rescan, scouting, augment_names, pick_templates,
        match_id, match_started_at, item_names, roster, scout,
    }) = jobs.recv() {
        let _ = (marks, xp);
        let Some(_read) = vision.read(epoch) else {
            if tx.send(Update::CapturePaused).is_err() { break; }
            continue;
        };
        let start = Instant::now();
        if epoch != last_epoch {
            last_epoch = epoch;
            detector.pause_shop(start);
            scanner = Scanner { inset: strip.x - game.x, updates: Some(tx.clone()), ..Default::default() };
            augment_reader.clear();
            item_reader.clear();
            augment_offer = augment::Offer::default();
            picker.pause();
            scout_reader = scout::Reader::default();
            last_choices = None;
            last_scout = None;
            last_scene = None;
            last_reading = None;
            delays.clear();
            if !last_recap_paused {
                last_recap_paused = true;
                last_recap_round = None;
                if tx.send(Update::Recap { epoch, frame: recap::Frame::paused() }).is_err() { break; }
            }
        }
        // Re-read every slot name after a buy, even if its pixels look unchanged.
        if rescan { scanner.cache[4..].fill(None); }
        update_roster(&mut scanner, roster);
        delays.append(&mut log.delays);
        if record.is_none() { delays.clear(); }
        // Another player's board and augments are on screen while scouting.
        if scouting {
            detector.pause_shop(start);
            augment_reader.clear();
            item_reader.clear();
            augment_offer = augment::Offer::default();
            picker.pause();
            last_choices = None;
            if !last_recap_paused {
                last_recap_paused = true;
                if tx.send(Update::Recap { epoch, frame: recap::Frame::paused() }).is_err() { break; }
            }
        }
        let captured = (|| {
            if !active() { return None; }
            let pixels = crate::overlay::capture::capture(strip.x, strip.y, strip.width, strip.height)?;
            if !active() { return None; }
            Some(pixels)
        })();
        let Some(pixels) = captured else {
            scanner.last = None;
            picker.pause();
            if !last_recap_paused {
                last_recap_paused = true;
                last_recap_round = None;
                if tx.send(Update::Recap { epoch, frame: recap::Frame::paused() }).is_err() { break; }
            }
            if tx.send(Update::Frame(None)).is_err() { break; }
            continue;
        };
        let shop_start = Instant::now();
        // Recap records names and gold even when shop marks or the XP helper are off.
        let mut frame = read_frame(&mut scanner, &engine, strip, &pixels, true, true);
        let shop_end = Instant::now();
        let focused = active();
        if !focused { frame = None; }
        if frame.is_none() { scanner.last = None; }
        let shop_readable = shop_cards_readable(frame.is_some(), scanner.last.is_some());
        let covered = scanner.held.filter(|_| frame.is_some() && scanner.last.is_none()).map(|(row, _)| row);
        // Look as soon as the shop or gold changes, so two actions rarely share
        // one capture, and as soon as a held action is final. Only fields the user
        // enabled trigger extra full-screen captures and Cheat Code samples.
        let reading = scene_trigger_reading(frame.as_ref(), marks, xp);
        let moved = reading != last_reading;
        last_reading = reading;
        let scene_rate = if log.choosing || augment_reader.active() || item_reader.active() {
            Duration::from_millis(120)
        } else { SCENE_POLL };
        let scene_due = !scouting && (scan || !log.buys.is_empty() || moved || detector.due(start)
            || last_scene.is_none_or(|last| start.duration_since(last) >= scene_rate));
        let record_due = record.is_some() && (scene_due
            || last_record.is_none_or(|last| start.duration_since(last) >= Duration::from_millis(120)));
        if debug {
            if let Some((_, reading)) = &frame {
                diagnostic::record(game, strip, &scanner, reading, &pixels);
            } else {
                eprintln!("TFT vision: no verified shop or OCR unavailable");
            }
        }
        let mut recording = record.filter(|_| focused && record_due)
            .map(|(recorder, context)| {
                let sample = corpus::Sample {
                    meta: corpus::Meta {
                        ms: 0,
                        game: [game.width, game.height],
                        shop: context.decide(frame.as_ref().map(|(_, reading)| reading)),
                        context,
                        hud_fields: frame.as_ref().and_then(|_| serde_json::to_value(&scanner.decision).ok()),
                        scene: None,
                        round: None,
                        log: Default::default(),
                        choices: Default::default(),
                        swords_origin: None,
                    },
                    shop: None,
                    scene: None,
                    choices: Default::default(),
                    item_row: None,
                    swords: None,
                };
                (recorder, sample)
            });
        let shop_names = frame.as_ref().map(|(_, reading)| reading.names.clone());
        // The shop result is ready before the augment and round work starts.
        if tx.send(Update::Frame(frame)).is_err() { break; }
        if !focused {
            picker.pause();
            if !last_recap_paused {
                last_recap_paused = true;
                if tx.send(Update::Recap { epoch, frame: recap::Frame::paused() }).is_err() { break; }
            }
            continue;
        }
        // The scoreboard stays on screen while scouting, so this does not pause.
        if scout && last_scout.is_none_or(|last| start.duration_since(last) >= SCENE_POLL) {
            last_scout = Some(start);
            let read = scout::capture(game).filter(|_| active()).and_then(|pixels| scout::read(game, &pixels));
            if tx.send(Update::Scout(scout_reader.observe(game, read))).is_err() { break; }
        }
        if scene_due {
            last_scene = Some(start);
            let cheat_start = Instant::now();
            if let Some(full) = crate::overlay::capture::capture(game.x, game.y, game.width, game.height).filter(|_| active())
            {
                let choices_due = (augment_names.is_some() || item_names.is_some()) && (scan
                    || last_choices.is_none_or(|last| start.duration_since(last) >= scene_rate));
                if let Some(ocr) = choices_due.then(|| engine.get_or_init(|| OcrEngine::TryCreateFromUserProfileLanguages().ok()).as_ref()).flatten() {
                    last_choices = Some(start);
                    if let Some((_, record)) = &mut recording { record.meta.choices = Some([None, None]); }
                    if let Some(names) = &augment_names {
                        let (offer, sample) = augment::observe(&mut augment_reader, ocr, game, &full, names, recording.is_some());
                        if let Some((_, record)) = &mut recording { record.choices[0] = sample; }
                        augment_offer = offer.clone();
                        if tx.send(Update::Augments(offer)).is_err() { break; }
                    }
                    if let Some(names) = &item_names {
                        let (offer, sample) = armory::observe(&mut item_reader, ocr, game, &full, names, recording.is_some());
                        if let Some((_, record)) = &mut recording {
                            record.item_row = sample.as_ref().and_then(|sample| armory::record_row(game, &full, sample));
                            record.choices[1] = sample;
                        }
                        if tx.send(Update::Armory(offer)).is_err() { break; }
                    }
                }
                if let Some((_, record)) = &mut recording {
                    if last_swords.is_none_or(|last| start.duration_since(last) >= Duration::from_secs(1)) {
                        last_swords = Some(start);
                        record.swords = swords::sample(game, &full);
                    }
                }
                let scene = cheat::Scene::sample(game, &full);
                if let Some(id) = observe_pick(
                    &mut picker,
                    PickContext {
                        match_id: match_id.as_deref(),
                        match_started_at,
                        scouting,
                        shop_readable,
                    },
                    &augment_offer.ids,
                    || scene.as_ref().and_then(|s| s.icons[0].as_ref()),
                    pick_templates.as_deref(),
                ) {
                    if tx.send(Update::AugmentPick {
                        id,
                        match_id: match_id.clone(),
                        started_at: match_started_at,
                    }).is_err() { break; }
                }
                let Some(scene) = scene else {
                    if !last_recap_paused {
                        last_recap_paused = true;
                        if tx.send(Update::Recap { epoch, frame: recap::Frame::paused() }).is_err() { break; }
                    }
                    continue;
                };
                let signal = detector.observe(&engine, game, &scene, strip, &pixels, &full, start, &log, shop_names.as_ref());
                let tap = detector.recap_tap();
                let recap_paused = !shop_readable && covered.is_none();
                let recap_hud = tap.hud.and_then(|(level, xp, goal, gold)| {
                    Some(recap::HudRead {
                        level: u8::try_from(level).ok()?,
                        xp,
                        goal,
                        gold: u16::try_from(gold).ok()?,
                    })
                });
                let recap_shop = tap
                    .slots
                    .filter(|_| shop_readable)
                    .map(|slots| recap::ShopRead {
                        slots,
                        names: shop_names.clone().unwrap_or_default(),
                    });
                let timed_actions = tap
                    .timed_actions
                    .into_iter()
                    .map(|entry| recap::TimedAction {
                        round: entry.round,
                        action: entry.action,
                        roll_shop: entry.roll_shop.map(|shop| recap::RollShop {
                            level: shop.level,
                            slots: shop.slots,
                            names: shop.names,
                            units: std::array::from_fn(|_| None),
                            free: shop.free,
                        }),
                    })
                    .collect::<Vec<_>>();
                let has_actions = !timed_actions.is_empty()
                    || tap.round_split
                    || tap.uncertain_round.is_some()
                    || tap.uncertain_ambiguous;
                let round_changed = tap.round != last_recap_round;
                let recap_frame = recap::Frame {
                    at_ms: 0,
                    round: tap.round,
                    raw_round: tap.raw_round,
                    round_split: tap.round_split,
                    has_pending: tap.has_pending,
                    hud: recap_hud,
                    shop: recap_shop,
                    timed_actions,
                    uncertain_round: tap.uncertain_round,
                    uncertain_ambiguous: tap.uncertain_ambiguous,
                    paused: recap_paused,
                };
                // Always deliver verified round labels and released actions even while the shop is hidden (carousel/combat).
                if !recap_paused || !last_recap_paused || round_changed || has_actions {
                    last_recap_paused = recap_paused;
                    last_recap_round = tap.round;
                    if tx.send(Update::Recap { epoch, frame: recap_frame }).is_err() { break; }
                }
                if debug {
                    let ms = |duration: Duration| duration.as_secs_f64() * 1000.;
                    eprintln!("TFT vision timing: capture={:.2}ms shop={:.2}ms scene={:.2}ms stage={:?} presence={:?}",
                        ms(shop_start - start), ms(shop_end - shop_start), ms(cheat_start.elapsed()),
                        signal.stage, signal.presence);
                }
                if let Some((_, sample)) = &mut recording {
                    sample.meta.scene = Some(signal.clone());
                    sample.meta.round = detector.round_label();
                    sample.meta.log = log.clone();
                    sample.scene = Some(corpus::mask_scene(game, scene, detector.verified_round()));
                }
                if tx.send(Update::Cheat { epoch, signal }).is_err() { break; }
            }
        }
        if let Some((recorder, mut sample)) = recording {
            last_record = Some(start);
            sample.meta.log.delays = std::mem::take(&mut delays);
            sample.shop = scanner.last.and_then(|row| corpus::masked_shop(game, strip, &pixels, row))
                .or_else(|| covered.and_then(|row| corpus::masked_hud(game, strip, &pixels, row)));
            recorder.submit(sample);
        }
    }
}

impl Live {
    pub(super) fn with_vision(vision: super::capture_mode::VisionGate) -> Self {
        Self { vision, ..Self::default() }
    }

    pub(super) fn poll(&mut self, target: Option<(Bounds, (HWND, u32))>, panel: &Panel, dirty: bool, show: bool, recorder: Option<&Recorder>, log: client_log::Update) {
        if !self.failed && guarded(|| self.poll_inner(target, panel, dirty, show, recorder, log)).is_none() {
            *self = Self { failed: true, ..Self::with_vision(self.vision.clone()) };
        }
    }

    pub(super) fn drain_cheat(&mut self) -> Vec<super::cheat::Signal> {
        std::mem::take(&mut self.cheat)
    }

    pub(super) fn drain_recap(&mut self) -> Vec<recap::Frame> {
        std::mem::take(&mut self.recap)
    }

    pub(super) fn drain_recap_bought(&mut self) -> Vec<Option<String>> {
        std::mem::take(&mut self.recap_bought)
    }

    fn poll_inner(&mut self, target: Option<(Bounds, (HWND, u32))>, panel: &Panel, dirty: bool, show: bool, recorder: Option<&Recorder>, update: client_log::Update) {
        let marks = panel.settings.shop_marks && !panel.units.is_empty();
        let xp = panel.settings.xp_helper;
        if self.target != target {
            if diagnostic::enabled() {
                eprintln!("TFT vision: active={} xp={} marks={}", target.is_some(), xp, marks);
            }
            *self = Self { target, ..Self::with_vision(self.vision.clone()) };
            let Some((game, (hwnd, pid))) = target else { return };
            let (requests, jobs) = mpsc::channel();
            let (tx, results) = mpsc::channel();
            self.requests = Some(requests);
            self.results = Some(results);
            let handle = hwnd as usize;
            let vision = self.vision.clone();
            if let Err(e) = std::thread::Builder::new().name("tft-shop".into()).spawn(move || {
                guarded(|| watch(game, handle as HWND, pid, jobs, tx, vision));
            }) {
                eprintln!("TFT shop worker: {e}");
            }
        }
        let (Some(requests), Some(results)) = (&self.requests, &self.results) else { return };
        let mut changed = dirty;
        if Renderer::discard_capture_invalid(&mut self.layer) {
            self.drawn = None;
            changed = true;
        }
        changed |= self.scouting != update.scouting;
        self.scouting = update.scouting;
        self.observed.choosing = update.choosing;
        if self.augment_names.is_none() {
            self.augment_names = augment::names(panel);
        }
        if let Some(build) = &self.pick_build {
            if let Ok(templates) = build.try_recv() {
                self.pick_templates = Some(templates);
                self.pick_build = None;
            }
        }
        let pick_signature = (
            panel.catalog.as_ref().map_or(0, |catalog| catalog.assets.set),
            panel.catalog.as_ref().map_or(0, |catalog| {
                catalog.assets.augments.keys()
                    .filter(|id| panel.icons.get(*id).is_some_and(Option::is_some))
                    .count()
            }),
        );
        if pick_signature != self.pick_signature {
            self.pick_signature = pick_signature;
            let entries = pick::Templates::snapshot(panel);
            if entries.is_empty() {
                self.pick_templates = None;
                self.pick_build = None;
            } else {
                let (tx, rx) = mpsc::channel();
                self.pick_build = Some(rx);
                if std::thread::Builder::new().name("tft-pick-templates".into()).spawn(move || {
                    let _ = tx.send(pick::Templates::from_icons(entries));
                }).is_err() {
                    self.pick_build = None;
                }
            }
        }
        if self.item_names.is_none() { self.item_names = armory::names(panel); }
        if self.roster.is_none() {
            self.roster = panel.catalog.as_ref().and_then(|c| {
                let mut names = Vec::new();
                for (id, asset) in &c.assets.champions {
                    if c.shop_champion(id) && !names.contains(&asset.name) {
                        names.push(asset.name.clone());
                    }
                }
                (!names.is_empty()).then(|| std::sync::Arc::new(names))
            });
        }
        self.observed.delays.extend(update.delays);
        self.scan |= update.scan_scene;
        for purchase in update.purchases {
            let unit_id = purchase.unit.as_ref()
                .and_then(|raw| panel.catalog.as_ref().and_then(|c| canonical_unit_id(raw, c)))
                .filter(|id| panel.catalog.as_ref().is_some_and(|c| c.shop_champion(id)));
            self.bought.push((purchase.when, unit_id.clone()));
            self.recap_bought.push(unit_id.clone());
            self.rescan = true;
            self.stale |= self.pending;
            if let (Some((_, reading)), Some(unit)) = (&mut self.reading, unit_id.as_deref()) {
                // Which copy was bought is unknown: clear them all, the rescan restores the rest.
                for name in &mut reading.names {
                    if name.as_deref().is_some_and(|name| shop_ids(panel, name).contains(&unit)) {
                        *name = None;
                        changed = true;
                    }
                }
            }
        }
        let disconnected = loop {
            let update = match results.try_recv() {
                Ok(update) => update,
                Err(mpsc::TryRecvError::Empty) => break false,
                Err(mpsc::TryRecvError::Disconnected) => break true,
            };
            let mut mark_changed = true;
            match update {
                Update::Clear(slots) => {
                    if let Some((_, reading)) = &mut self.reading {
                        for (name, clear) in reading.names.iter_mut().zip(slots) {
                            if clear { *name = None; }
                        }
                    }
                }
                Update::Frame(result) => {
                    self.pending = false;
                    if !std::mem::take(&mut self.stale) || result.is_none() { self.reading = result; }
                }
                Update::CapturePaused => {
                    self.pending = false;
                    self.stale = false;
                }
                Update::Cheat { epoch, signal } => {
                    if epoch == self.vision.epoch() { self.cheat.push(signal); }
                }
                Update::Recap { epoch, frame } => {
                    if epoch == self.vision.epoch() { self.recap.push(frame); }
                    mark_changed = false;
                }
                Update::Augments(offer) => self.augment_marks.update(offer),
                Update::AugmentPick { id, match_id, started_at } => {
                    if let Some(account) = crate::tft::augment_picks::active_account() {
                        crate::tft::augment_picks::record(&account, match_id.as_deref(), started_at, &id);
                    }
                }
                Update::Armory(offer) => self.item_grades.update(offer),
                Update::Scout(marks) => self.scout_marks.update(marks),
            }
            changed |= mark_changed;
        };
        if disconnected {
            changed |= self.reading.take().is_some();
        } else if !self.pending && (self.rescan || !self.bought.is_empty()
            || self.sent.is_none_or(|t| t.elapsed() >= SHOP_POLL))
        {
            let record = recorder.map(|r| (r.clone(), corpus::Context::from_panel(panel, show)));
            self.bought.retain(|(when, _)| when.elapsed() <= client_log::MAX_BUY_AGE);
            let (buys, purchase_units) = self.bought.drain(..)
                .map(|(when, unit)| (when.elapsed().as_millis() as u32, unit)).unzip();
            let log = client_log::Observation {
                buys,
                purchase_units,
                ..std::mem::take(&mut self.observed)
            };
            let (scan, rescan, scouting) = (std::mem::take(&mut self.scan), std::mem::take(&mut self.rescan), self.scouting);
            let augment_names = self.augment_names.clone();
            let pick_templates = self.pick_templates.clone();
            let match_id = panel.match_id.clone();
            let match_started_at = panel.match_started_at;
            let item_names = self.item_names.clone();
            let roster = self.roster.clone();
            let scout = panel.settings.opponent_marks;
            self.pending = requests.send(Job {
                epoch: self.vision.epoch(), marks, xp, record, log, scan, rescan, scouting, augment_names, pick_templates,
                match_id, match_started_at, item_names, roster, scout,
            }).is_ok();
            self.sent = Some(Instant::now());
        }
        if let Some((game, _)) = target {
            if let Err(e) = self.augment_marks.poll(game, panel, self.scouting || disconnected) {
                eprintln!("TFT augment layer: {e}");
                self.augment_marks = augment::Live::default();
            }
            if let Err(e) = self.item_grades.poll(game, panel, self.scouting || disconnected) {
                eprintln!("TFT item choice layer: {e}");
                self.item_grades = armory::Live::default();
            }
            if let Err(e) = self.scout_marks.poll(game, !panel.settings.opponent_marks || disconnected) {
                eprintln!("TFT opponent marks layer: {e}");
                self.scout_marks = scout::Live::default();
            }
        }
        if !show {
            if let Some(layer) = &mut self.layer { layer.hide(); }
            self.drawn = None;
            return;
        }
        if !changed { return; }
        let next = self.reading.as_ref().filter(|_| !self.scouting)
            .and_then(|(row, reading)| Display::new(*row, reading, panel));
        if next == self.drawn { return; }
        if diagnostic::enabled() {
            eprintln!("TFT vision: layer xp={} marks={:?}", next.is_some_and(|d| d.hint.is_some()), next.map(|d| d.marks));
        }
        self.drawn = next;
        if let Some(display) = next {
            if let Err(e) = display.show(&mut self.layer, panel) {
                self.layer = None;
                self.drawn = None;
                eprintln!("TFT shop layer: {e}");
            }
        } else if let Some(layer) = &mut self.layer {
            layer.hide();
        }
    }
}

#[test]
fn live_retains_xp_during_slow_reads_and_clears_on_fresh_absence() {
    let (requests, _jobs) = mpsc::channel();
    let (tx, results) = mpsc::channel();
    let row = Row { x: 200, y: 860, span: 837 };
    let hud = Hud { level: 4, xp: 2, goal: 10, gold: 3, buy: true };
    let mut live = Live {
        requests: Some(requests),
        results: Some(results),
        pending: true,
        sent: Some(Instant::now() - Duration::from_secs(2)),
        reading: Some((row, Reading { hud: Some(hud), ..Default::default() })),
        ..Default::default()
    };
    let panel = Panel::default();
    live.poll_inner(None, &panel, false, false, None, Default::default());
    let (row, reading) = live.reading.as_ref().unwrap();
    assert_eq!(Display::new(*row, reading, &panel).unwrap().hint, Some(Hint { cost: 8, gold: 3 }));
    tx.send(Update::Frame(None)).unwrap();
    live.poll_inner(None, &panel, false, false, None, Default::default());
    assert!(live.reading.is_none());
}

#[test]
fn the_xp_hint_survives_the_sell_panel_while_dragging() {
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let (pixels, _) = fixture(2150, 1440);
    let mut scanner = Scanner::default();
    let mut scan = |pixels: &[u32]| scanner.scan(&engine, pixels, 2150, true, true).map(|(_, reading)| reading);
    scan(&pixels).unwrap();
    let shop = scan(&pixels).unwrap().hud;
    assert_eq!(shop.and_then(Hud::cost), Some(8));

    // Only the level and XP strip stays; the sell panel hides the rest.
    let row = Row::find(&pixels, 2150).unwrap();
    let mut drag = vec![0; pixels.len()];
    for [x, y, w, h] in [LEVEL, XP] {
        for dy in 0..row.px(h) {
            let start = ((row.y + row.px(y) + dy) * 2150 + row.x + row.px(x)) as usize;
            let end = start + row.px(w) as usize;
            drag[start..end].copy_from_slice(&pixels[start..end]);
        }
    }
    assert!(Row::find(&drag, 2150).is_none());
    for _ in 0..3 {
        let held = scan(&drag).unwrap();
        assert_eq!(held.hud, shop);
        assert!(held.names.iter().all(Option::is_none));
    }
    // Strip gone too (scouting, carousel, end of game).
    assert!(scan(&vec![0; pixels.len()]).is_none());
}

#[test]
fn a_logged_buy_clears_the_pin_and_scouting_reaches_the_worker() {
    let (requests, jobs) = mpsc::channel();
    let (tx, results) = mpsc::channel();
    let panel = pin_fixture_panel();
    let row = Row { x: 200, y: 860, span: 837 };
    let names = ["Zoe", "Kayn", "Zoe", "Olaf", "Katarina"].map(|n| Some(n.to_string()));
    let reading = Reading { names, hud: None };
    let mut live = Live {
        requests: Some(requests),
        results: Some(results),
        pending: true,
        sent: Some(Instant::now()),
        reading: Some((row, reading.clone())),
        ..Default::default()
    };
    // The catalog id is what the log names.
    let mut panel = panel;
    let zoe = panel.catalog.as_mut().unwrap().assets.champions.remove("zoe").unwrap();
    panel.catalog.as_mut().unwrap().assets.champions.insert("DA_Zoe19".into(), zoe);
    panel.catalog.as_mut().unwrap().assets.champion_costs.insert("DA_Zoe19".into(), 1);
    let traits = panel.catalog.as_ref().unwrap().champion_traits["zoe"].clone();
    panel.catalog.as_mut().unwrap().champion_traits.insert("DA_Zoe19".into(), traits);

    let bought = client_log::ClientLog::fake(&[client_log::line(0, &client_log::buy("DA_Zoe19"))]).poll();
    live.poll_inner(None, &panel, false, false, None, bought);
    let cleared = [None, Some("Kayn"), None, Some("Olaf"), Some("Katarina")];
    assert_eq!(live.reading.as_ref().unwrap().1.names.each_ref().map(|n| n.as_deref()), cleared);
    assert!(jobs.try_recv().is_err());

    // The frame captured before the buy must not restore the pins.
    tx.send(Update::Frame(Some((row, reading)))).unwrap();
    live.poll_inner(None, &panel, false, false, None, Default::default());
    assert_eq!(live.reading.as_ref().unwrap().1.names.each_ref().map(|n| n.as_deref()), cleared);
    let job = jobs.try_recv().unwrap();
    assert!(job.rescan && !job.scouting);
    assert_eq!(job.log.buys.len(), 1);

    live.pending = false;
    let scouting = client_log::ClientLog::fake(&[client_log::line(0, &client_log::augment([1, 0, 0, 0, 1, 0]))]).poll();
    live.sent = None;
    live.poll_inner(None, &panel, false, false, None, scouting);
    let job = jobs.try_recv().unwrap();
    assert!(job.scouting && !job.rescan && job.log.buys.is_empty());
}

#[test]
fn scene_trigger_reading_ignores_disabled_marks_and_xp() {
    let row = Row { x: 0, y: 0, span: 837 };
    let hud_a = Hud { level: 4, xp: 2, goal: 10, gold: 20, buy: true };
    let hud_b = Hud { gold: 18, ..hud_a };
    let a = (row, Reading { names: [Some("Zoe".into()), None, None, None, None], hud: Some(hud_a) });
    let b = (row, Reading { names: [Some("Kayn".into()), None, None, None, None], hud: Some(hud_b) });

    // Both off: name and HUD changes stay identical so no extra full-screen captures trigger.
    assert_eq!(scene_trigger_reading(Some(&a), false, false), scene_trigger_reading(Some(&b), false, false));
    assert_ne!(scene_trigger_reading(Some(&a), false, false), scene_trigger_reading(None, false, false));
    // Only marks on: names trigger, HUD does not.
    let hud_only = (row, Reading { names: a.1.names.clone(), hud: Some(hud_b) });
    assert_eq!(scene_trigger_reading(Some(&a), true, false), scene_trigger_reading(Some(&hud_only), true, false));
    assert_ne!(scene_trigger_reading(Some(&a), true, false), scene_trigger_reading(Some(&b), true, false));
    // Only XP on: HUD triggers, names do not.
    let name_only = (row, Reading { names: b.1.names.clone(), hud: Some(hud_a) });
    assert_eq!(scene_trigger_reading(Some(&a), false, true), scene_trigger_reading(Some(&name_only), false, true));
    assert_ne!(scene_trigger_reading(Some(&a), false, true), scene_trigger_reading(Some(&b), false, true));
}

#[test]
fn roster_arrival_clears_cached_titles() {
    let mut scanner = Scanner::default();
    scanner.cache[4] = Some((GrayImage::new(1, 1), Some("Zoe".into()), 1));
    let roster = std::sync::Arc::new(vec!["Zoe".to_string()]);
    update_roster(&mut scanner, Some(roster.clone()));
    assert!(scanner.roster.is_some());
    assert!(scanner.cache[4].is_none());
    scanner.cache[5] = Some((GrayImage::new(1, 1), Some("Zoe".into()), 1));
    update_roster(&mut scanner, Some(roster));
    assert!(scanner.cache[5].is_some());
}

#[test]
fn shared_name_akali_pins_any_version_and_clears_on_buy() {
    let make_panel = || {
        let mut panel = Panel::default();
        panel.settings.shop_veil = true;
        panel.act(Action::Add("other".into()), Some(1), false);
        panel.catalog = Some(serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": {
                    "DA_AkaliKDA19": {"name": "Akali"},
                    "DA_Akali_TrueDamage19": {"name": "Akali"},
                    "other": {"name": "Zoe"}
                },
                "champion_costs": {"DA_AkaliKDA19": 4, "DA_Akali_TrueDamage19": 4, "other": 1},
                "traits": {"t": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
            },
            "champion_traits": {"DA_AkaliKDA19": {"t": 1}, "DA_Akali_TrueDamage19": {"t": 1}, "other": {"t": 1}},
            "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
        })).unwrap());
        panel
    };
    let row = Row { x: 0, y: 0, span: 837 };
    let reading = Reading { names: [Some("Akali".into()), None, None, None, None], hud: None };
    let panel = make_panel();
    assert_eq!(Display::new(row, &reading, &panel).unwrap().marks[0], Mark::Veil);
    for id in ["DA_AkaliKDA19", "DA_Akali_TrueDamage19"] {
        let mut panel = make_panel();
        panel.act(Action::Add(id.into()), Some(1), false);
        assert_eq!(Display::new(row, &reading, &panel).unwrap().marks[0], Mark::Pin, "{id}");
    }

    let mut panel = make_panel();
    panel.act(Action::Add("DA_AkaliKDA19".into()), Some(1), false);
    let (requests, _jobs) = mpsc::channel();
    let (tx, results) = mpsc::channel();
    let names = [Some("Akali".to_string()), Some("Zoe".to_string()), None, None, None];
    let live_reading = Reading { names, hud: None };
    let mut live = Live {
        requests: Some(requests),
        results: Some(results),
        pending: true,
        sent: Some(Instant::now()),
        reading: Some((row, live_reading)),
        ..Default::default()
    };
    let bought = client_log::ClientLog::fake(&[client_log::line(0, &client_log::buy("DA_AkaliKDA19"))]).poll();
    live.poll_inner(None, &panel, false, false, None, bought);
    let names = live.reading.as_ref().unwrap().1.names.each_ref().map(|n| n.as_deref());
    assert_eq!(names, [None, Some("Zoe"), None, None, None]);
    drop(tx);
}

#[test]
fn observe_pick_remembers_offer_with_unreadable_shop_and_pauses_on_scouting() {
    let templates = pick::Templates::new(&pick::test_panel()).unwrap();
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let blank = pick::test_row_crop(game, &[]);
    let after = pick::test_row_crop(game, &[1]);
    let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
    let empty = [None, None, None];
    let mut tracker = pick::Tracker::default();
    let ctx = |scouting, shop_readable| PickContext {
        match_id: Some("match-1"),
        match_started_at: 1_000,
        scouting,
        shop_readable,
    };

    // Baseline captured while the player's own shop is readable.
    assert_eq!(observe_pick(&mut tracker, ctx(false, true), &empty, || Some(&blank), Some(&*templates)), None);
    // TFT covers the shop while the choice screen is open: the row crop must not be read.
    assert_eq!(observe_pick(&mut tracker, ctx(false, false), &offered, || panic!("must not read covered row"), Some(&*templates)), None);
    // Opponent choice screen while scouting must never be read or recorded.
    assert_eq!(observe_pick(&mut tracker, ctx(true, false), &offered, || panic!("must not read while scouting"), Some(&*templates)), None);
    // Choice closes, first own-view sample counts.
    assert_eq!(observe_pick(&mut tracker, ctx(false, true), &empty, || Some(&after), Some(&*templates)), None);
    // Player scouts right after picking: pause without losing the pending offer or baseline.
    assert_eq!(observe_pick(&mut tracker, ctx(true, true), &empty, || panic!("must not read while scouting"), Some(&*templates)), None);
    // Returning to own board still confirms the pick after two fresh reads.
    assert_eq!(observe_pick(&mut tracker, ctx(false, true), &empty, || Some(&after), Some(&*templates)), None);
    assert_eq!(observe_pick(&mut tracker, ctx(false, true), &empty, || Some(&after), Some(&*templates)), None);
    assert_eq!(
        observe_pick(&mut tracker, ctx(false, true), &empty, || Some(&after), Some(&*templates)).as_deref(),
        Some("DA_Diamond"),
    );

    // An offer seen only while scouting is never recorded.
    let mut opponent_only = pick::Tracker::default();
    assert_eq!(observe_pick(&mut opponent_only, ctx(false, true), &empty, || Some(&blank), Some(&*templates)), None);
    assert_eq!(observe_pick(&mut opponent_only, ctx(true, false), &offered, || panic!("must not read while scouting"), Some(&*templates)), None);
    for _ in 0..4 {
        assert_eq!(observe_pick(&mut opponent_only, ctx(false, true), &empty, || Some(&after), Some(&*templates)), None);
    }

    // Switching matches resets an unresolved offer.
    let mut switched = pick::Tracker::default();
    assert_eq!(observe_pick(&mut switched, ctx(false, true), &empty, || Some(&blank), Some(&*templates)), None);
    assert_eq!(observe_pick(&mut switched, ctx(false, false), &offered, || panic!("must not read covered row"), Some(&*templates)), None);
    let next = PickContext { match_id: Some("match-2"), match_started_at: 2_000, scouting: false, shop_readable: true };
    for _ in 0..4 {
        assert_eq!(observe_pick(&mut switched, next, &empty, || Some(&after), Some(&*templates)), None);
    }
}

#[test]
fn covered_cards_are_not_readable_for_pick_tracking() {
    assert!(shop_cards_readable(true, true));
    assert!(!shop_cards_readable(true, false));
    assert!(!shop_cards_readable(false, true));
    assert!(!shop_cards_readable(false, false));

    let templates = pick::Templates::new(&pick::test_panel()).unwrap();
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let blank = pick::test_row_crop(game, &[]);
    let offered = [Some("DA_Bar".into()), Some("DA_Diamond".into()), Some("DA_Dots".into())];
    let empty = [None, None, None];
    let mut tracker = pick::Tracker::default();
    let ctx = |shop_readable| PickContext {
        match_id: Some("match-1"),
        match_started_at: 1_000,
        scouting: false,
        shop_readable,
    };
    assert_eq!(observe_pick(&mut tracker, ctx(shop_cards_readable(true, true)), &empty, || Some(&blank), Some(&*templates)), None);
    assert_eq!(observe_pick(&mut tracker, ctx(shop_cards_readable(true, false)), &offered, || panic!("must not read while cards are covered"), Some(&*templates)), None);
    assert_eq!(observe_pick(&mut tracker, ctx(shop_cards_readable(true, false)), &empty, || panic!("must not read while cards are covered"), Some(&*templates)), None);
}

#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
struct Hint {
    cost: usize,
    gold: usize,
}

impl Hint {
    fn from_hud(hud: Hud) -> Option<Self> {
        let cost = hud.cost()?;
        Some(Self { cost, gold: hud.gold })
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Display {
    row: Row,
    marks: [Mark; 5],
    hint: Option<Hint>,
}

impl Display {
    fn new(row: Row, reading: &Reading, panel: &Panel) -> Option<Self> {
        let marks = reading.names.each_ref().map(|name| {
            let ids = name.as_ref().map_or(Vec::new(), |name| shop_ids(panel, name));
            mark(panel, &ids, None)
        });
        let hint = reading.hud.filter(|_| panel.settings.xp_helper).and_then(Hint::from_hud);
        (marks != [Mark::None; 5] || hint.is_some()).then_some(Self { row, marks, hint })
    }

    fn bounds(self) -> Bounds {
        let row = self.row;
        let hint_w = row.hint_space();
        Bounds {
            x: row.x - hint_w,
            y: row.y + row.px(10),
            width: row.px(1453) + hint_w,
            height: row.px(255) - row.px(10),
        }
    }

    fn paint(self, s: &super::Surface, panel: &Panel) -> Result<(), String> {
        let row = self.row;
        let hint_w = row.hint_space();
        unsafe { super::status(GdipGraphicsClear(s.graphics, 0))?; }
        for (i, mark) in self.marks.into_iter().enumerate() {
            let x = hint_w + row.px(258 + i as i32 * 240);
            match mark {
                Mark::None => (),
                Mark::Pin => {
                    // The native TFT badge can rise above the card's artwork.
                    let left = hint_w + row.px(256 + i as i32 * 240);
                    let top = row.px(67) - row.px(10);
                    let width = row.px(232);
                    let frame = [left, top, width, row.px(251) - row.px(67)];
                    let size = row.px(32);
                    let icon = [left + width - row.px(8) - size, row.px(73) - row.px(10), size, size];
                    hud::pin(s, frame, row.px(4), icon)?;
                }
                Mark::Veil => hud::veil(s, x + row.px(4), row.px(68), row.px(220), row.px(130))?,
            }
        }
        if let Some(hint) = self.hint {
            hud::xp(s, panel, hint_w + row.px(3), row.scale(), hint.cost, hint.gold)?;
        }
        Ok(())
    }

    fn show(self, layer: &mut Option<Renderer>, panel: &Panel) -> Result<(), String> {
        if layer.is_none() { *layer = Some(Renderer::new()?); }
        let r = layer.as_mut().ok_or("TFT shop window unavailable")?;
        let b = self.bounds();
        self.paint(super::layer_surface(r, b)?, panel)?;
        super::show_layer(r, b)
    }
}

#[cfg(test)]
fn fixture(width: u32, height: u32) -> (Vec<u32>, u32) {
    let img = image::load_from_memory(include_bytes!("shop.png")).unwrap();
    let w = 1460 * height / 1440;
    let h = 278 * height / 1440;
    let scaled = img.resize_exact(w, h, imageops::FilterType::Triangle).to_rgb8();
    let mut pixels = vec![0; (width * (height / 4)) as usize];
    for (x, y, p) in scaled.enumerate_pixels() {
        pixels[((height/4-h+y)*width+(width-w)/2+x) as usize] = u32::from_be_bytes([0,p[0],p[1],p[2]]);
    }
    (pixels, w)
}

#[test]
#[ignore = "Offline OCR and native paint latency under the worst polling phase"]
fn pin_latency() {
    let panel = pin_fixture_panel();
    let engine = std::sync::OnceLock::new();
    let strip = Bounds { x: -20000, y: -20000, width: 2150, height: 360 };
    let (original, _) = fixture(2150, 1440);
    let row = Row::find(&original, 2150).unwrap();
    let mut reroll = original.clone();
    let mut buy = original.clone();
    let hidden = vec![0; original.len()];
    for y in 214..245 {
        let start = (row.y + y) as usize * 2150 + row.x as usize + 262;
        for x in 0..178 { reroll.swap(start + x, start + 240 + x); }
        buy[start..start + 178].fill(0);
    }
    let mut renderer = Renderer::new().unwrap();
    for (scenario, before, after, pin) in [
        ("reroll", &original, &reroll, Some(1)),
        ("buy", &original, &buy, None),
        ("shop reopens", &hidden, &original, Some(0)),
    ] {
        for (legacy, interval) in [(true, Duration::from_millis(250)), (false, SHOP_POLL)] {
            let mut elapsed = Vec::new();
            for _ in 0..5 {
                let mut scanner = Scanner::default();
                let _ = read_frame(&mut scanner, &engine, strip, before, true, true);
                let mut previous = read_frame(&mut scanner, &engine, strip, before, true, true)
                    .map(|(_, reading)| reading.names).unwrap_or_default();
                let start = Instant::now();
                let mut corrected_at = None;
                for tick in 1..=3 {
                    std::thread::sleep((interval * tick).saturating_sub(start.elapsed()));
                    let (row, mut reading) = read_frame(&mut scanner, &engine, strip, after, true, true).unwrap();
                    if legacy {
                        // Main's former two-sample confirmation and 250 ms worker cadence.
                        reading.names = std::array::from_fn(|i| stable(&mut previous[i], reading.names[i].take()));
                    }
                    std::thread::sleep(Duration::from_millis(20));
                    let Some(display) = Display::new(row, &reading, &panel) else { continue; };
                    if (0..5).all(|i| (display.marks[i] == Mark::Pin) == (Some(i) == pin)) {
                        display.paint(super::layer_surface(&mut renderer, display.bounds()).unwrap(), &panel).unwrap();
                        corrected_at = Some(start.elapsed().as_secs_f64() * 1000.);
                        break;
                    }
                }
                elapsed.push(corrected_at.expect("correct marks painted"));
            }
            elapsed.sort_by(f64::total_cmp);
            println!("{scenario} {} worst-phase median {:.2}ms max {:.2}ms (5 runs)",
                if legacy { "legacy cadence and debounce" } else { "current" }, elapsed[2], elapsed[4]);
            if !legacy { assert!(elapsed[4] <= 150., "offline pin latency {elapsed:?}"); }
        }
    }
}

#[cfg(test)]
fn pin_fixture_panel() -> Panel {
    let mut panel = Panel::default();
    panel.act(Action::Add("zoe".into()), Some(1), false);
    panel.settings.shop_veil = true;
    panel.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19, "champions": {"zoe": {"name": "Zoe"}, "kayn": {"name": "Kayn"}, "olaf": {"name": "Olaf"}, "kat": {"name": "Katarina"}},
            "champion_costs": {"zoe": 1, "kayn": 1, "olaf": 1, "kat": 1},
            "traits": {"t": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
        },
        "champion_traits": {"zoe": {"t": 1}, "kayn": {"t": 1}, "olaf": {"t": 1}, "kat": {"t": 1}},
        "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
    })).unwrap());
    panel
}

#[test]
#[ignore = "Run alone for off-screen native panel and shop OCR measurements"]
fn shop_probe() {
    use crate::overlay::probe::cpu_ms;
    let mut panel = Renderer::create(true).unwrap();
    let game = Bounds { x: -20000, y: -20000, width: 2560, height: 1440 };
    super::present(&mut panel, &Panel::default(), &mut super::Input::default(), game).unwrap();
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let mut scanner = Scanner::default();
    let (pixels, _) = fixture(2150, 1440);
    let mut layer = None;
    scanner.scan(&engine, &pixels, 2150, true, true).unwrap();
    let (mut row, reading) = scanner.scan(&engine, &pixels, 2150, true, true).unwrap();
    row.x += game.x;
    row.y += game.y;
    Display {
        row,
        marks: [Mark::Pin, Mark::Veil, Mark::Pin, Mark::None, Mark::Veil],
        hint: reading.hud.and_then(Hint::from_hud),
    }.show(&mut layer, &Panel::default()).unwrap();
    let start = Instant::now();
    let before = cpu_ms();
    for _ in 0..10 {
        std::thread::sleep(Duration::from_millis(300));
        assert!(scanner.scan(&engine, &pixels, 2150, true, true).is_some());
    }
    let pct = (cpu_ms() - before) / start.elapsed().as_secs_f64() / 10.;
    println!("unchanged shop: {pct:.3}% of one core");
    crate::overlay::probe::measure("native panel + warm OCR + shop layer");
}

#[test]
fn framed_pins_preserve_the_card_labels_and_tft_badge() {
    let mut renderer = Renderer::new().unwrap();
    let panel = Panel::default();
    for (span, thickness, size) in [(837, 3, 24), (1116, 4, 32)] {
        let row = Row { x: 0, y: 0, span };
        let display = Display {
            row,
            marks: [Mark::Pin, Mark::Veil, Mark::None, Mark::None, Mark::Pin],
            hint: None,
        };
        let surface = super::layer_surface(&mut renderer, display.bounds()).unwrap();
        display.paint(surface, &panel).unwrap();
        let pixel = |x, y| {
            let mut color = 0;
            unsafe { super::status(GdipBitmapGetPixel(surface.image, x, y, &mut color)).unwrap(); }
            color
        };
        let left = row.hint_space() + row.px(256);
        let top = row.px(67) - row.px(10);
        let middle = row.px(148) - row.px(10);
        let sage = 0xffc5e39e;
        for offset in 0..thickness {
            assert_eq!(pixel(left + offset, middle), sage);
            assert_eq!(pixel(left + row.px(115), top + offset), sage);
        }
        assert_ne!(pixel(left + thickness, middle), sage);
        assert_eq!(pixel(left + row.px(12), row.px(74) - row.px(10)), 0);
        for x in [20, 200] {
            assert_eq!(pixel(left + row.px(x), row.px(230) - row.px(10)), 0);
        }
        let icon_right = left + row.px(232) - row.px(8);
        let icon_y = row.px(73) - row.px(10) + size / 2;
        assert_eq!(row.px(32), size);
        assert_eq!(pixel(icon_right - size - 1, icon_y), 0);
        assert_ne!(pixel(icon_right - size / 2, icon_y), 0);
        assert_eq!(pixel(icon_right, icon_y), 0);
        assert!((0..row.px(8)).any(|x| (0..row.px(8)).any(|y| {
            let alpha = pixel(left + x, top + y) >> 24;
            alpha > 0 && alpha < 255
        })), "rounded corner has partially covered pixels");

        assert_eq!(pixel(left + row.px(250), middle) >> 24, 142);
        let last_left = row.hint_space() + row.px(1216);
        assert_eq!(pixel(last_left + row.px(232) - 1, middle), sage);
        assert!(surface.width >= last_left + row.px(232) + thickness);
        assert_eq!(pixel(last_left + row.px(115), row.px(251) - row.px(10) - 1), sage);
    }
}

#[test]
fn xp_balance_requires_enough_gold() {
    let row = Row { x: 0, y: 0, span: 837 };
    let mut renderer = Renderer::new().unwrap();
    for gold in [20, 52] {
        let display = Display { row, marks: [Mark::None; 5], hint: Some(Hint { cost: 28, gold }) };
        let surface = super::layer_surface(&mut renderer, display.bounds()).unwrap();
        display.paint(surface, &Panel::default()).unwrap();
        let alpha = |y| {
            let mut color = 0;
            unsafe { super::status(GdipBitmapGetPixel(surface.image, 100, y, &mut color)).unwrap(); }
            color >> 24
        };
        assert!(alpha(15) > 0);
        assert_eq!(alpha(46) > 0, gold >= 28);
    }
}

#[test]
fn live_reader_skips_empty_truncated_and_odd_loading_frames() {
    let mut scanner = Scanner::default();
    let engine = std::sync::OnceLock::new();
    for (width, height) in [(0, 0), (1, 1), (801, 151), (1681, 291), (2151, 361)] {
        let strip = Bounds { x: -1800, y: -56, width, height };
        let mut pixels = vec![0; (width * height) as usize];
        for _ in 0..2 {
            assert!(read_frame(&mut scanner, &engine, strip, &pixels, true, true).is_none());
            pixels.pop();
        }
    }
    assert!(engine.get().is_none());
    assert!(guarded(|| panic!("injected shop failure")).is_none());
    assert_eq!(guarded(|| 42), Some(42));
}

#[test]
fn wide_hud_uses_full_client_margin_and_invalidates_only_rerolled_slot() {
    // The full-size shop leaves 110px in the capture but 270px in the client.
    let game = Bounds { x: -2100, y: 80, width: 2000, height: 1163 };
    let strip = capture_strip(game);
    let width = strip.width as usize;
    let (source, _) = fixture(strip.width as u32, 1440);
    let mut pixels = source[source.len() - width * strip.height as usize..].to_vec();
    let local = Row::find(&pixels, width).unwrap();
    assert!(local.x < local.hint_space());
    let (tx, rx) = mpsc::channel();
    let mut scanner = Scanner {
        inset: strip.x - game.x,
        updates: Some(tx),
        ..Default::default()
    };
    let engine = std::sync::OnceLock::new();
    let mut scan = |pixels: &[u32]| read_frame(&mut scanner, &engine, strip, pixels, true, true).unwrap();
    assert!(scan(&pixels).1.hud.is_none());
    let (row, reading) = scan(&pixels);
    assert_eq!(row.x, game.x + 270);
    assert_eq!(row.y, game.y + game.height - 278);
    assert!(row.x - row.hint_space() >= game.x);
    assert_eq!(reading.hud.and_then(Hud::cost), Some(8));
    assert!(rx.try_recv().is_err());

    // Replace Zoe with Kayn. The worker must clear slot 0 before sending a new reading.
    for y in 214..245 {
        let start = (local.y + y) as usize * width + local.x as usize + 262;
        pixels.copy_within(start + 240..start + 240 + 178, start);
    }
    let (_, changed) = scan(&pixels);
    assert!(matches!(rx.try_recv(), Ok(Update::Clear([true, false, false, false, false]))));
    assert_eq!(changed.names[0].as_deref(), Some("Kayn"));
    assert_eq!(changed.names[1].as_deref(), Some("Kayn"));
    assert_eq!(scan(&pixels).1.names[0].as_deref(), Some("Kayn"));
}
