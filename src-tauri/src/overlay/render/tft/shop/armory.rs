//! Four-item anvil choice. Each matched item can show its existing static grade.
use super::{choice::{self, Anchor, Layout, Names, Rect, px}, Bounds, Duration, Instant, Panel, Renderer};
use crate::tft::{items::{self, ItemFamily}, model::Source};
use windows::Media::Ocr::OcrEngine;

const CENTERS: [i32; 4] = [-478, -159, 159, 478];
const TITLE_Y: i32 = 211;

pub(super) fn names(panel: &Panel) -> Option<Names> {
    let catalog = panel.catalog.as_ref()?;
    Some(choice::names(catalog.assets.items.iter().filter(|(id, _)| items::item_family(id, catalog).is_some())))
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Offer {
    ids: [Option<String>; 4],
    anchor: Anchor,
}

fn title_rect(game: Bounds, i: usize, anchor: Anchor) -> Rect {
    let p = |n| px(game.height, n);
    [anchor.x + p(CENTERS[i] - 127), anchor.y + p(TITLE_Y - 27), p(254), p(54)]
}

pub(super) fn observe(reader: &mut choice::Reader<4>, engine: &OcrEngine, game: Bounds,
    pixels: &[u32], names: &Names, record: bool,
) -> (Offer, Option<choice::Sample>) {
    let layout = Layout::Armory;
    let Some(anchor) = layout.heading(engine, game, pixels) else {
        reader.clear();
        return (Offer::default(), None);
    };
    let rects = std::array::from_fn(|i| title_rect(game, i, anchor));
    let (ids, sample) = reader.observe(engine, game, pixels, names, layout, anchor, rects, record);
    // At least three choices must agree at the four-slot pitch. An anvil can
    // also offer three or five choices, with different slot centres.
    let ids = if ids.iter().flatten().count() >= 3 { ids } else { Default::default() };
    (Offer { ids, anchor }, sample)
}

pub(super) fn record_row(game: Bounds, pixels: &[u32], sample: &choice::Sample) -> Option<image::GrayImage> {
    let d = &sample.decision;
    if d.seen.iter().flatten().count() < 3 { return None; }
    let p = |n| px(game.height, n);
    let [left, _, _, _] = d.rects[0];
    let [right, _, w, _] = d.rects[3];
    let top = d.anchor.y + p(63);
    let mut row = image::GrayImage::new((right + w - left) as u32, p(179) as u32);
    for (i, &[x, y, w, h]) in d.rects.iter().enumerate() {
        if d.seen[i].is_none() { continue; }
        let icon = choice::crop(game, pixels, [x + (w - p(96)) / 2, top, p(96), p(96)])?;
        let title = image::imageops::crop_imm(&sample.titles, (i as i32 * w) as u32, 0, w as u32, h as u32);
        image::imageops::replace(&mut row, &icon, i64::from(x - left + (w - p(96)) / 2), 0);
        image::imageops::replace(&mut row, &*title, i64::from(x - left), i64::from(y - top));
    }
    Some(row)
}

type Grades = Vec<(Rect, String)>;

fn grades(panel: &Panel, game: Bounds, offer: &Offer) -> Grades {
    if !panel.settings.item_tiers { return Vec::new(); }
    let has_catalog = panel.catalog.as_ref();
    let p = |n| px(game.height, n);
    offer.ids.iter().enumerate().filter_map(|(i, id)| {
        let id = id.as_ref()?;
        // Components have recipes but no grades. Other ungraded items stay blank.
        items::item_family(id, has_catalog?).filter(|f| *f != ItemFamily::Components)?;
        let tier = &panel.items.iter().find(|row| row.item_api_name == *id && row.provider == Source::TftAcademy)?.tier;
        Some(([offer.anchor.x + p(CENTERS[i] + 52), offer.anchor.y + p(90), p(76), p(32)], tier.clone()))
    }).collect()
}

fn layer_bounds(game: Bounds, grades: &mut Grades) -> Bounds {
    let x = grades[0].0[0];
    let [last, y, w, h] = grades[grades.len()-1].0;
    for (rect, _) in grades { rect[0] -= x; rect[1] -= y; }
    Bounds { x: game.x + x, y: game.y + y, width: last + w - x, height: h }
}

#[derive(Default)]
pub(super) struct Live {
    layer: Option<Renderer>,
    offer: Offer,
    at: Option<Instant>,
    drawn: Option<(Bounds, Grades)>,
}

impl Live {
    pub(super) fn update(&mut self, offer: Offer) {
        self.offer = offer;
        self.at = Some(Instant::now());
    }

    pub(super) fn poll(&mut self, game: Bounds, panel: &Panel, hidden: bool) -> Result<(), String> {
        let mut grades = if hidden || self.at.is_none_or(|t| t.elapsed() > Duration::from_millis(650)) {
            Vec::new()
        } else { grades(panel, game, &self.offer) };
        if grades.is_empty() {
            if self.drawn.take().is_some() {
                if let Some(layer) = &mut self.layer { layer.hide(); }
            }
            return Ok(());
        }
        let b = layer_bounds(game, &mut grades);
        if self.drawn.as_ref().is_some_and(|(bounds, old)| *bounds == b && *old == grades) { return Ok(()); }
        if self.layer.is_none() { self.layer = Some(Renderer::new()?); }
        let layer = self.layer.as_mut().unwrap();
        let s = super::super::layer_surface(layer, b)?;
        super::super::paint::item_choice_layer(s, panel, b, &grades)?;
        super::super::show_layer(layer, b)?;
        self.drawn = Some((b, grades));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{imageops, Rgba, RgbaImage};
    use serde_json::json;

    const ITEMS: [(&str, &str, &str); 4] = [
        ("DA_Artifact_ZhonyasParadox", "Zhonya's Paradox", "S"),
        ("DA_Artifact_LightshieldCrest", "Lightshield Crest", "A"),
        ("DA_Artifact_TitanicHydra", "Titanic Hydra", "B"),
        ("DA_Artifact_BlightingJewel", "Blighting Jewel", "A"),
    ];

    fn fixture() -> Panel {
        let mut panel = Panel::default();
        let items: serde_json::Map<_, _> = ITEMS.iter().map(|(id,name,_)| (id.to_string(),json!({"name":name}))).collect();
        panel.catalog = serde_json::from_value(json!({
            "assets":{"set":19,"champions":{},"traits":{},"items":items,"wisps":{},"augments":{}},
            "champion_traits":{},"trait_breakpoints":{},"item_traits":{},"augment_tiers":{},"legends":[]
        })).unwrap();
        panel.items = ITEMS.map(|(id,_,tier)| serde_json::from_value(json!({
            "item_api_name":id,"category":"Artifacts","provider":"TFTAcademy","source_url":"","tier":tier
        })).unwrap()).into();
        panel
    }

    fn composite(game: Bounds) -> RgbaImage {
        let p = |n| px(game.height, n);
        let mut img = RgbaImage::from_pixel(game.width as u32, game.height as u32, Rgba([22,22,25,255]));
        let header = image::load_from_memory(include_bytes!("fixtures/armory-choose-heading.webp")).unwrap().to_rgba8();
        let header = imageops::resize(&header, p(172) as u32, p(28) as u32, imageops::FilterType::Triangle);
        imageops::replace(&mut img, &header, i64::from(game.width/2-p(86)), i64::from(p(1110)));
        for (i, bytes) in [
            &include_bytes!("fixtures/armory-offer-1.webp")[..], &include_bytes!("fixtures/armory-offer-2.webp")[..],
            &include_bytes!("fixtures/armory-offer-3.webp")[..], &include_bytes!("fixtures/armory-offer-4.webp")[..],
        ].into_iter().enumerate() {
            let card = image::load_from_memory(bytes).unwrap().to_rgba8();
            let card = imageops::resize(&card, p(270) as u32, p(244) as u32, imageops::FilterType::Triangle);
            imageops::replace(&mut img, &card, i64::from(game.width/2+p(CENTERS[i]-135)), i64::from(p(1185)));
        }
        img
    }

    fn packed(img: &RgbaImage) -> Vec<u32> {
        img.pixels().map(|c| u32::from_be_bytes([0,c[0],c[1],c[2]])).collect()
    }

    #[test]
    fn four_item_ocr_confirms_twice_and_uses_static_grades() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let mut panel = fixture();
        let names = names(&panel).unwrap();
        assert_eq!(choice::match_title(&names, "Zhonya’s Paradox"), Some(ITEMS[0].0));
        assert_eq!(choice::match_title(&names, "Lightshield Crests"), None);
        for (width, height) in [(1920,1080),(2560,1440)] {
            let game = Bounds { x: 140, y: 80, width, height };
            let mut frame = composite(game);
            let data = packed(&frame);
            let mut reader = choice::Reader::default();
            let (first, sample) = observe(&mut reader, &engine, game, &data, &names, true);
            assert!(first.ids.iter().all(Option::is_none));
            let sample = sample.expect("verified armory heading and bounded title crops");
            assert!(record_row(game, &data, &sample).is_some(), "{:?}", sample.decision);
            let (second, _) = observe(&mut reader, &engine, game, &data, &names, false);
            assert_eq!(second.ids.each_ref().map(Option::as_deref), ITEMS.map(|(id,_,_)| Some(id)));
            let mut replay = choice::Reader::<4>::default();
            let crop = image::DynamicImage::ImageLuma8(sample.titles);
            let recheck = |reader: &mut choice::Reader<4>| super::super::replay::replay_choice(
                reader, Some(&engine), game, Layout::Armory, Some(&sample.decision), Some(&names), Some(&crop)).unwrap();
            assert_eq!(recheck(&mut replay), sample.decision);
            assert_eq!(recheck(&mut replay).confirmed, second.ids);
            let tiers = grades(&panel, game, &second);
            assert_eq!(tiers.iter().map(|(_, tier)| tier.as_str()).collect::<Vec<_>>(), ITEMS.map(|(_,_,tier)| tier));
            for (i, ([x,y,w,h], _)) in tiers.iter().enumerate() {
                let center = second.anchor.x + px(height, CENTERS[i]);
                assert!(*x > center + px(height, 45) && x+w <= center + px(height, 135));
                assert!(y+h < title_rect(game, i, second.anchor)[1]);
            }
            panel.settings.item_tiers = false;
            assert!(grades(&panel, game, &second).is_empty());
            panel.settings.item_tiers = true;
            // Same item names without a verified armory heading are ordinary screen text.
            let heading = RgbaImage::new(width as u32, px(height, 1184) as u32);
            imageops::replace(&mut frame, &heading, 0, 0);
            assert_eq!(observe(&mut reader, &engine, game, &packed(&frame), &names, true).0, Offer::default());
        }
    }

    #[test]
    #[ignore = "Offline artifact anvil OCR and overlay paint at 1080p and 1440p"]
    fn armory_choice_replay() {
        let out = std::path::PathBuf::from(std::env::var_os("SWAPPER_TFT_REPLAY_OUT").unwrap());
        std::fs::create_dir_all(&out).unwrap();
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let panel = fixture();
        let names = names(&panel).unwrap();
        let mut renderer = Renderer::new().unwrap();
        for (width,height) in [(1920,1080),(2560,1440)] {
            let game = Bounds { x:0,y:0,width,height };
            let mut frame = composite(game);
            let data = packed(&frame);
            let mut reader = choice::Reader::default();
            observe(&mut reader,&engine,game,&data,&names,false);
            let (offer, sample) = observe(&mut reader,&engine,game,&data,&names,true);
            record_row(game, &data, &sample.unwrap()).unwrap().save(out.join(format!("armory-{height}p-recorded.png"))).unwrap();
            let mut grades = grades(&panel,game,&offer);
            let b = layer_bounds(game, &mut grades);
            let surface = super::super::super::layer_surface(&mut renderer,b).unwrap();
            super::super::super::paint::item_choice_layer(surface, &panel, b, &grades).unwrap();
            let p = |n| px(height,n);
            let save = |phase: &str, img: &RgbaImage| {
                imageops::crop_imm(img,(width/2-p(626)) as u32,p(1105) as u32,p(1252) as u32,(height-p(1105)) as u32)
                    .to_image().save(out.join(format!("armory-{height}p-{phase}.png"))).unwrap();
            };
            save("before", &frame);
            imageops::overlay(&mut frame,&super::super::replay::pixels(surface),b.x.into(),b.y.into());
            save("after", &frame);
        }
    }
}
