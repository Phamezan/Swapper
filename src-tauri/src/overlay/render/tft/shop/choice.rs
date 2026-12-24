//! The choice heading anchors either layout. Only exact catalog matches can paint.
use super::{field, field_at, high_contrast_field, normalize, Bounds, GrayImage};
use image::{imageops, Luma};
use std::{collections::BTreeMap, sync::Arc};
use windows::Media::Ocr::OcrEngine;

pub(super) const REFERENCE_HEIGHT: i32 = 1440;
pub(super) type Rect = [i32; 4];
pub(super) type Names = Arc<BTreeMap<String, Option<String>>>;

pub(super) fn names<'a>(entries: impl Iterator<Item = (&'a String, &'a crate::tft::model::Asset)>) -> Names {
    let mut names: BTreeMap<String, Option<String>> = BTreeMap::new();
    for (id, asset) in entries {
        for key in [Some(normalize(&asset.name)), cased_key(&asset.name), ocr_key(&asset.name)].into_iter().flatten() {
            // Two different entries under one key prove nothing.
            names.entry(key).and_modify(|previous| if previous.as_ref() != Some(id) { *previous = None; })
                .or_insert_with(|| Some(id.clone()));
        }
    }
    Arc::new(names)
}

pub(super) fn match_title<'a>(names: &'a Names, text: &str) -> Option<&'a str> {
    [cased_key(text), Some(normalize(text)), ocr_key(text)].into_iter().flatten()
        .find_map(|key| names.get(&key)?.as_deref())
}

/// "TONS of Stats!" (Prismatic) and "Tons of Stats!" (Gold) differ only in the case of the first word.
fn cased_key(text: &str) -> Option<String> {
    let first = text.split_whitespace().next()?;
    Some(format!("={first}{}", normalize(text).trim_start_matches(|c: char| c != ' ')))
}

/// Folds what Windows OCR mixes up in the title font: "II" reads as "Il" or "11", "K/DA" as "KIDA",
/// and apostrophes vanish. Every stroke and plus sign still counts, so tiers never mix.
fn ocr_key(text: &str) -> Option<String> {
    let key: String = normalize(text).chars().filter_map(|c| match c {
        'i' | 'l' | '1' | '|' | '!' | '/' => Some('i'),
        'o' | '0' => Some('o'),
        '+' => Some('+'),
        c => c.is_ascii_alphanumeric().then_some(c),
    }).collect();
    (!key.is_empty()).then(|| format!("~{key}"))
}

pub(super) fn px(height: i32, n: i32) -> i32 {
    (n * height + n.signum() * (REFERENCE_HEIGHT / 2)) / REFERENCE_HEIGHT
}

pub(super) fn crop(game: Bounds, pixels: &[u32], [x, y, w, h]: Rect) -> Option<GrayImage> {
    if x < 0 || y < 0 || w < 1 || h < 1 || x + w > game.width || y + h > game.height
        || pixels.len() != game.width as usize * game.height as usize { return None; }
    Some(GrayImage::from_fn(w as u32, h as u32, |dx, dy| {
        Luma([(pixels[(y as usize + dy as usize) * game.width as usize + x as usize + dx as usize] >> 8) as u8])
    }))
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) struct Anchor { pub x: i32, pub y: i32 }

#[derive(Clone, Copy)]
pub(super) enum Layout { Augment, Armory }

impl Layout {
    fn heading_rect(self, game: Bounds) -> Rect {
        let p = |n| px(game.height, n);
        let (y, h) = match self { Self::Augment => (223, 118), Self::Armory => (1058, 130) };
        [game.width / 2 - p(250), p(y), p(500), p(h)]
    }

    pub(super) fn heading(self, engine: &OcrEngine, game: Bounds, pixels: &[u32]) -> Option<Anchor> {
        let rect @ [x, y, _, _] = self.heading_rect(game);
        let mut img = crop(game, pixels, rect)?;
        img.as_raw().iter().filter(|&&v| v >= 185).nth(29)?;
        for p in img.as_mut() { *p = 255 - *p; }
        for threshold in [false, true] {
            if threshold {
                for p in img.as_mut() { *p = if *p <= 89 { 0 } else { 255 }; }
            }
            let Ok(result) = super::super::vision::recognize(engine, &img) else { continue };
            for line in result.Lines().ok()? {
                if normalize(&line.Text().ok()?.to_string()) != "choose one" { continue; }
                let words = line.Words().ok()?;
                let first = words.GetAt(0).ok()?.BoundingRect().ok()?;
                let last = words.GetAt(words.Size().ok()?.checked_sub(1)?).ok()?.BoundingRect().ok()?;
                return Some(Anchor {
                    x: x + ((first.X + last.X + last.Width) / 2.).round() as i32,
                    y: y + ((first.Y + last.Y + last.Height) / 2.).round() as i32,
                });
            }
        }
        None
    }

    pub(super) fn permits(self, game: Bounds, [x, y, w, h]: Rect) -> bool {
        let p = |n| px(game.height, n);
        let (half, top, bottom, max_height) = match self {
            Self::Augment => (850, 620, 865, 53),
            Self::Armory => (800, 1230, 1425, 58),
        };
        x >= (game.width / 2 - p(half)).max(game.width / 12)
            && x + w <= (game.width / 2 + p(half)).min(game.width * 11 / 12)
            && y >= p(top) && y + h <= p(bottom) && w > 0 && h > 0 && h <= p(max_height)
    }
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub(super) struct Decision {
    pub anchor: Anchor,
    pub rects: Vec<Rect>,
    pub seen: Vec<Option<String>>,
    pub confirmed: Vec<Option<String>>,
}

pub(super) struct Sample {
    pub decision: Decision,
    pub titles: GrayImage,
    pub names: Names,
}

pub(super) struct Reader<const N: usize> {
    last: Option<(Anchor, [Option<String>; N])>,
    fields: [Option<(GrayImage, Option<String>)>; N],
}

impl<const N: usize> Default for Reader<N> {
    fn default() -> Self { Self { last: None, fields: std::array::from_fn(|_| None) } }
}

impl<const N: usize> Reader<N> {
    pub(super) fn clear(&mut self) {
        self.last = None;
        self.fields.fill(None);
    }

    pub(super) fn active(&self) -> bool { self.last.is_some() }

    pub(super) fn observe(&mut self, engine: &OcrEngine, game: Bounds, pixels: &[u32], names: &Names,
        layout: Layout, anchor: Anchor, rects: [Rect; N], record: bool,
    ) -> ([Option<String>; N], Option<Sample>) {
        if !rects.iter().all(|&rect| layout.permits(game, rect)) {
            self.clear();
            return (std::array::from_fn(|_| None), None);
        }
        let seen: [Option<String>; N] = std::array::from_fn(|i| {
            let img = crop(game, pixels, rects[i])?;
            if let Some((previous, id)) = &self.fields[i] {
                if img == *previous { return id.clone(); }
            }
            let id = read_title(engine, &img, names);
            self.fields[i] = Some((img, id.clone()));
            id
        });
        let confirmed = self.confirm(anchor, seen.clone());
        // The exact on-screen heading and fixed title wells authorize only these fields.
        let sample = record.then(|| {
            let mut titles = GrayImage::new(rects.iter().map(|r| r[2] as u32).sum(), rects[0][3] as u32);
            let mut x = 0;
            for (i, &rect) in rects.iter().enumerate() {
                if let Some((img, _)) = &self.fields[i] {
                    imageops::replace(&mut titles, img, x, 0);
                }
                x += i64::from(rect[2]);
            }
            Sample { decision: Decision { anchor, rects: rects.to_vec(), seen: seen.to_vec(), confirmed: confirmed.to_vec() },
                titles, names: names.clone() }
        });
        (confirmed, sample)
    }

    pub(super) fn confirm(&mut self, anchor: Anchor, seen: [Option<String>; N]) -> [Option<String>; N] {
        let confirmed = std::array::from_fn(|i| {
            let (last, previous) = self.last.as_ref()?;
            (last.x.abs_diff(anchor.x) <= 5 && last.y.abs_diff(anchor.y) <= 5 && previous[i] == seen[i])
                .then(|| seen[i].clone()).flatten()
        });
        self.last = Some((anchor, seen));
        confirmed
    }
}

pub(super) fn read_title(engine: &OcrEngine, img: &GrayImage, names: &Names) -> Option<String> {
    img.as_raw().iter().any(|&v| v >= 155).then_some(())?;
    field(engine, img).and_then(|text| match_title(names, &text))
        .or_else(|| field_at(engine, img, 96).and_then(|text| match_title(names, &text)))
        .or_else(|| high_contrast_field(engine, img).and_then(|text| match_title(names, &text)))
        .map(str::to_owned)
}

/// Every Set 19 augment title, drawn in the game's font on its card at 1080p to 2160p, then read by Windows
/// OCR in Danish and English. Each line is a title and one way it was read.
#[test]
fn every_augment_title_survives_its_known_ocr_reads() {
    let reads: Vec<(&str, &str)> = include_str!("fixtures/augment-ocr-reads.tsv").lines()
        .map(|line| line.split_once('\t').unwrap()).collect();
    let assets: BTreeMap<String, crate::tft::model::Asset> = reads.iter()
        .map(|(name, _)| (name.to_string(), serde_json::from_value(serde_json::json!({ "name": name })).unwrap())).collect();
    assert!(assets.len() > 350);
    let names = names(assets.iter());
    for (name, read) in reads {
        assert_eq!(match_title(&names, read), Some(name), "{read}");
    }
    for unknown in ["The Drop III", "The Drop I", "The Drap II", "Beltsmith II+", ""] {
        assert_eq!(match_title(&names, unknown), None, "{unknown}");
    }
}
