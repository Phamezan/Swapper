//! Input is a tightly cropped HUD field, never an entire board.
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
#[test]
fn reroll_debounce_requires_two_reads() {
    let mut prev = None;
    assert_eq!(stable(&mut prev, Some("A")), None);
    assert_eq!(stable(&mut prev, Some("A")), Some("A"));
    assert_eq!(stable(&mut prev, Some("B")), None);
    assert_eq!(stable(&mut prev, None), None);
    assert_eq!(stable(&mut prev, Some("B")), None);
    assert_ne!(normalize("Branching Out+"), normalize("Branching Out"));
}
