//! Offline shop experiments. A vanished offer cannot prove a purchase, and a
//! purchase cannot prove a merge. Only use direct, own-view star evidence.
use super::{
    plan::{Action, Panel},
    vision::{normalize, read, sample, stable},
};
use image::{imageops, GrayImage};
use windows::Media::Ocr::OcrEngine;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Mark {
    None,
    Pin,
    Veil,
}

fn mark(panel: &Panel, offer: Option<&str>, own_stars: Option<u8>) -> Mark {
    let Some(id) = offer else { return Mark::None };
    if !panel.settings.shop_marks || panel.units.is_empty() {
        return Mark::None;
    }
    if let Some(unit) = panel.units.iter().find(|u| u.api_name == id) {
        let target = if unit.stars == Some(3) { 3 } else { 2 };
        if !panel.done.contains(id) && !own_stars.is_some_and(|s| s >= target && s <= 3) {
            return Mark::Pin;
        }
    }
    if panel.settings.shop_veil {
        Mark::Veil
    } else {
        Mark::None
    }
}

fn identify<'a>(names: impl Iterator<Item = (&'a str, &'a str)>, text: &str) -> Option<&'a str> {
    let key = normalize(text);
    if key.is_empty() {
        return None;
    }
    let mut ids = names.filter(|(_, name)| normalize(name) == key);
    let id = ids.next()?.0;
    ids.next().is_none().then_some(id)
}

// Compare the entire star strip, including the spaces beside it. Templates
// must come from the same UI scale, theme and position on the player's HUD.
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

#[derive(Default)]
struct Ownership {
    previous: Option<(String, u8)>,
}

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
    p.settings.shop_veil = true;
    p.act(Action::Add("a".into()), Some(1), false);
    assert_eq!(mark(&p, None, None), Mark::None);
    assert_eq!(mark(&p, Some("a"), None), Mark::Pin);
    assert_eq!(mark(&p, Some("b"), None), Mark::Veil);
    assert_eq!(mark(&p, Some("a"), Some(2)), Mark::Veil);
    p.act(Action::Cell(1), None, false);
    assert_eq!(mark(&p, Some("a"), Some(2)), Mark::Pin);
    assert_eq!(mark(&p, Some("a"), Some(3)), Mark::Veil);
    p.act(Action::Done(1), None, false);
    assert_eq!(mark(&p, Some("a"), None), Mark::Veil);
    p.act(Action::Done(1), None, false);
    assert_eq!(mark(&p, Some("a"), None), Mark::Pin);
    p.settings.shop_marks = false;
    assert_eq!(mark(&p, Some("a"), None), Mark::None);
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

// Paint only inside a verified card's artwork. The caller excludes the name
// and price bar from this rectangle. Mark::None leaves every pixel transparent.
fn paint(mark: Mark, width: u32, height: u32) -> image::RgbaImage {
    let edge = (width / 90).max(2);
    let badge = width / 7;
    image::RgbaImage::from_fn(width, height, |x, y| {
        let color = match mark {
            Mark::None => [0; 4],
            Mark::Veil => [11, 11, 13, 142],
            Mark::Pin => {
                let frame = x < edge || y < edge || x + edge >= width || y + edge >= height;
                if x < badge && y < badge {
                    let u = x * 32 / badge;
                    let v = y * 32 / badge;
                    let pin = match v {
                        6..=8 => (10..=22).contains(&u),
                        9..=15 => (12..=20).contains(&u),
                        16..=19 => (8..=24).contains(&u),
                        20..=26 => (15..=17).contains(&u),
                        _ => false,
                    };
                    if pin {
                        [21, 32, 13, 255]
                    } else {
                        [197, 227, 158, 255]
                    }
                } else if frame {
                    [197, 227, 158, 255]
                } else {
                    [0; 4]
                }
            }
        };
        image::Rgba(color)
    })
}

#[test]
fn marks_only_touch_art() {
    for width in [192, 256, 320] {
        let pin = paint(Mark::Pin, width, 150);
        assert_eq!(pin.get_pixel(0, 0)[3], 255);
        assert_eq!(pin.get_pixel(width / 2, 75)[3], 0);
        assert!(paint(Mark::None, width, 150).pixels().all(|p| p[3] == 0));
        assert!(paint(Mark::Veil, width, 150).pixels().all(|p| p[3] == 142));
    }
}
