//! Input is a tightly cropped HUD field, never an entire board.
#[cfg(test)]
use crate::tft::model::{AugmentRating, Catalog, Source};
use image::GrayImage;
use windows::{
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::{OcrEngine, OcrResult},
    Storage::Streams::DataWriter,
};

pub(super) fn read(engine: &OcrEngine, crop: &GrayImage) -> windows::core::Result<String> {
    Ok(recognize(engine, crop)?.Text()?.to_string())
}

pub(super) fn recognize(engine: &OcrEngine, crop: &GrayImage) -> windows::core::Result<OcrResult> {
    let (w, h) = crop.dimensions();
    let writer = DataWriter::new()?;
    writer.WriteBytes(crop.as_raw())?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &writer.DetachBuffer()?,
        BitmapPixelFormat::Gray8,
        w as i32,
        h as i32,
    )?;
    engine.RecognizeAsync(&bitmap)?.get()
}

pub(super) fn normalize(text: &str) -> String {
    // Preserve plus signs, numerals and word boundaries. Different tiers often
    // differ by just one of these. Do not select the closest spelling.
    text.replace('’', "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

#[cfg(test)]
pub(super) fn stable<T: PartialEq + Clone>(
    previous: &mut Option<T>,
    current: Option<T>,
) -> Option<T> {
    let agreed = (*previous == current).then(|| current.clone()).flatten();
    *previous = current;
    agreed
}

#[cfg(test)]
fn card<'a>(c: &Catalog, rows: &'a [AugmentRating], text: &str) -> Vec<(Source, &'a str)> {
    let key = normalize(text);
    let mut ids = c
        .assets
        .augments
        .iter()
        .filter(|(_, a)| normalize(&a.name) == key);
    let Some((id, _)) = ids.next() else {
        return vec![];
    };
    if ids.next().is_some()
        || c.legends.contains(&id.to_ascii_lowercase())
        || id.to_ascii_lowercase().starts_with("tft9_legend_augment_")
    {
        return vec![];
    }
    let mut out = vec![];
    for row in rows.iter().filter(|r| &r.augment_api_name == id) {
        if let Some(tier) = row
            .tier
            .as_deref()
            .filter(|t| matches!(*t, "S+" | "S" | "A" | "B" | "C" | "D"))
        {
            out.push((row.provider, tier));
        }
    }
    out
}

#[cfg(test)]
#[derive(Default)]
struct Stages {
    previous: Option<u8>,
    last: u8,
}

#[cfg(test)]
impl Stages {
    fn observe(&mut self, label: &str) -> Option<u8> {
        let stage = match label.trim() {
            "2-1" => Some(2),
            "3-1" => Some(3),
            "4-1" => Some(4),
            _ => None,
        };
        let now = stable(&mut self.previous, stage)?;
        if now <= self.last {
            return None;
        }
        self.last = now;
        Some(now)
    }
}

#[test]
fn reroll_and_stage_debounce() {
    let mut prev = None;
    assert_eq!(stable(&mut prev, Some("A")), None);
    assert_eq!(stable(&mut prev, Some("A")), Some("A"));
    assert_eq!(stable(&mut prev, Some("B")), None);
    assert_eq!(stable(&mut prev, None), None);
    assert_eq!(stable(&mut prev, Some("B")), None);
    assert_ne!(normalize("Branching Out+"), normalize("Branching Out"));
    let mut stages = Stages::default();
    let seen: Vec<_> = [
        "2-1", "2-1", "2-1", "", "2-1", "2-1", "3-1", "3-I", "4-1", "4-1",
    ]
    .into_iter()
    .filter_map(|s| stages.observe(s))
    .collect();
    assert_eq!(seen, vec![2, 4]);
}

#[cfg(test)]
pub(super) fn sample(file: &str) -> GrayImage {
    let root = std::env::var_os("TFT_CAPTURE_DIR").expect("Folder of isolated reference crops");
    image::open(std::path::Path::new(&root).join(file))
        .unwrap()
        .to_luma8()
}

#[test]
#[ignore = "Requires the original 1679x816 three-card crop, Windows OCR and isolated provider cache"]
fn augment_crop() {
    assert!(std::env::var_os("SWAPPER_DATA_DIR").is_some());
    let img = sample("04.png");
    assert_eq!(img.dimensions(), (1679, 816));
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let catalog = runtime.block_on(crate::tft::overlay_catalog()).unwrap();
    let ratings = runtime.block_on(crate::tft::tft_augment_ratings()).unwrap();
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let mut exact = 0;
    for (x, expected) in [
        (104, "World Tour"),
        (677, "He's Electric"),
        (1251, "Bundle o' Shrooms"),
    ] {
        let title = image::imageops::crop_imm(&img, x, 355, 340, 58).to_image();
        let text = read(&engine, &title).unwrap();
        let tiers = card(&catalog, &ratings, &text);
        println!("{expected} => {text:?} {tiers:?}");
        if normalize(&text) == normalize(expected) {
            exact += 1;
        } else {
            assert!(tiers.is_empty());
        }
    }
    println!("Exact titles {exact}/3");
}
