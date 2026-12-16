//! R30-D2. The screen establishes the choice. The log can speed up sampling.
use super::{choice::{self, Anchor, Layout, Names, px}, Bounds, Duration, Instant, Panel, Renderer};
use crate::tft::model::Source;
use std::collections::BTreeSet;
use windows::Media::Ocr::OcrEngine;
use windows_sys::Win32::{Foundation::POINT, UI::WindowsAndMessaging::GetCursorPos};

pub(in super::super) const REFERENCE_HEIGHT: i32 = choice::REFERENCE_HEIGHT;
const CENTERS: [i32; 3] = [-573, 0, 574];
const TITLE_Y: i32 = 456;
const STRIP_Y: i32 = 812;
const REROLL_Y: i32 = 868;
const STRIP_HEIGHT: i32 = 42;
const CHIP_Y: i32 = 738;
const VISIBLE: usize = 5;

pub(super) fn names(panel: &Panel) -> Option<Names> {
    let c = panel.catalog.as_ref()?;
    Some(choice::names(c.assets.augments.iter().filter(|(id, _)| !c.legends.contains(&id.to_ascii_lowercase()))))
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct Offer {
    pub ids: [Option<String>; 3],
    anchor: Anchor,
}

pub(super) fn observe(reader: &mut choice::Reader<3>, engine: &OcrEngine, game: Bounds,
    pixels: &[u32], names: &Names, record: bool,
) -> (Offer, Option<choice::Sample>) {
    let layout = Layout::Augment;
    let Some(anchor) = layout.heading(engine, game, pixels) else {
        reader.clear();
        return (Offer::default(), None);
    };
    let rects = std::array::from_fn(|i| title_rect(game, i, anchor));
    let (ids, sample) = reader.observe(engine, game, pixels, names, layout, anchor, rects, record);
    (Offer { ids, anchor }, sample)
}

fn title_rect(game: Bounds, slot: usize, anchor: Anchor) -> [i32; 4] {
    let p = |n| px(game.height, n);
    [anchor.x + p(CENTERS[slot] - 197), anchor.y + p(TITLE_Y - 25), p(394), p(50)]
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(in super::super) struct Carry {
    pub id: String,
    pub tier: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(in super::super) struct Card {
    pub grade: Option<String>,
    pub carry: Vec<Carry>,
    pub guides: usize,
    pub chip: [i32; 4],
    pub strip: [i32; 4],
    pub popup: [i32; 4],
}

fn card(panel: &Panel, id: &str, game: Bounds, slot: usize, anchor: Anchor) -> Card {
    let grade = panel.settings.augment_tiers.then(|| panel.augment_grade(id, Source::TftAcademy)).flatten().map(str::to_owned);
    let mut guides = BTreeSet::new();
    let mut ordered: Vec<_> = panel.guide.iter().chain(panel.comps.iter())
        .filter(|guide| guide.augments.iter().any(|a| a == id) && guides.insert(guide.id.as_str())).collect();
    ordered.sort_by_key(|guide| (
        panel.pin.as_deref() != Some(guide.id.as_str()),
        super::super::paint::augment_tier_order(guide.tier.as_deref().unwrap_or("")),
    ));
    let mut seen = BTreeSet::new();
    let carry: Vec<_> = ordered.into_iter().filter_map(|guide| {
        let id = guide.guide_carries.as_ref().map_or_else(|| guide.main_champion.as_ref(), |ids| ids.first())?;
        (panel.playable(id) && seen.insert(id.as_str())).then(|| Carry { id: id.clone(), tier: guide.tier.clone() })
    }).collect();
    let p = |n| px(game.height, n);
    let center = anchor.x + p(CENTERS[slot]);
    let center_box = |width, y, h| [center - width / 2, anchor.y + p(y), width, p(h)];
    let count = carry.len().min(VISIBLE) as i32;
    let width = p(12 + 44 * count + if carry.len() > VISIBLE { 58 } else { 0 });
    let strip = center_box(width, STRIP_Y, STRIP_HEIGHT);
    debug_assert!(strip[1] + strip[3] <= anchor.y + p(REROLL_Y));
    let popup_w = p(496).min(game.width);
    let rows = carry.len().saturating_sub(VISIBLE).div_ceil(VISIBLE) as i32;
    let popup_bottom = strip[1] - p(9);
    let popup_h = (p(56) + rows * p(78)).min(popup_bottom);
    Card {
        grade, carry, guides: guides.len(),
        chip: center_box(p(104), CHIP_Y, 44),
        strip,
        popup: [(center - popup_w / 2).clamp(0, game.width - popup_w), popup_bottom - popup_h, popup_w, popup_h],
    }
}

fn cards(panel: &Panel, game: Bounds, offer: &Offer) -> [Option<Card>; 3] {
    std::array::from_fn(|i| {
        let card = card(panel, offer.ids[i].as_deref()?, game, i, offer.anchor);
        (card.grade.is_some() || !card.carry.is_empty()).then_some(card)
    })
}

#[derive(Default)]
pub(super) struct Live {
    layer: Option<Renderer>,
    offer: Offer,
    at: Option<Instant>,
    hover: Option<(usize, POINT, Instant)>,
    drawn: Option<(Bounds, [Option<Card>; 3], Option<usize>)>,
}

impl Live {
    pub(super) fn update(&mut self, offer: Offer) {
        if self.offer != offer { self.hover = None; }
        self.offer = offer;
        self.at = Some(Instant::now());
    }

    pub(super) fn poll(&mut self, game: Bounds, panel: &Panel, hidden: bool) -> Result<(), String> {
        let now = Instant::now();
        if hidden || self.at.is_none_or(|t| now.duration_since(t) > Duration::from_millis(650))
            || self.offer.ids.iter().all(Option::is_none)
        {
            self.hover = None;
            self.drawn = None;
            if let Some(layer) = &mut self.layer { layer.hide(); }
            return Ok(());
        }
        let cards = cards(panel, game, &self.offer);
        let mut pt = POINT::default();
        let on = if unsafe { GetCursorPos(&mut pt) } != 0 {
            cards.iter().position(|c| c.as_ref().is_some_and(|c| {
                let [x, y, w, h] = c.strip;
                c.carry.len() > VISIBLE && (x..x+w).contains(&(pt.x - game.x)) && (y..y+h).contains(&(pt.y - game.y))
            }))
        } else { None };
        let expanded = self.hover(on, pt, now);
        if self.drawn.as_ref().is_some_and(|(b, c, e)| *b == game && *c == cards && *e == expanded) { return Ok(()); }
        if cards.iter().all(Option::is_none) {
            if let Some(layer) = &mut self.layer { layer.hide(); }
        } else {
            if self.layer.is_none() { self.layer = Some(Renderer::new()?); }
            let layer = self.layer.as_mut().unwrap();
            let b = bounds(game, &cards, expanded);
            let s = super::super::layer_surface(layer, b)?;
            super::super::paint::augment_layer(s, panel, game, b, &cards, expanded)?;
            super::super::show_layer(layer, b)?;
        }
        self.drawn = Some((game, cards, expanded));
        Ok(())
    }

    fn hover(&mut self, on: Option<usize>, point: POINT, now: Instant) -> Option<usize> {
        self.hover = on.map(|i| match self.hover {
            Some((j, at, start)) if i == j && (at.x - point.x).abs() <= 2 && (at.y - point.y).abs() <= 2 => (j, at, start),
            Some((j, _, start)) if i == j && now.duration_since(start) >= Duration::from_millis(250)
                && self.drawn.as_ref().is_some_and(|(_, _, e)| *e == Some(i)) => (j, point, start),
            _ => (i, point, now),
        });
        self.hover.filter(|(_, _, start)| now.duration_since(*start) >= Duration::from_millis(250)).map(|(i, _, _)| i)
    }
}

pub(in super::super) fn bounds(game: Bounds, cards: &[Option<Card>; 3], expanded: Option<usize>) -> Bounds {
    let mut clip = [game.width, game.height, 0, 0];
    for (i, c) in cards.iter().enumerate() {
        let Some(c) = c else { continue };
        for (box_, show) in [(c.chip, c.grade.is_some()), (c.strip, !c.carry.is_empty()), (c.popup, Some(i) == expanded)] {
            if !show { continue; }
            let [x, y, w, h] = box_;
            clip = [clip[0].min(x), clip[1].min(y), clip[2].max(x+w), clip[3].max(y+h)];
        }
    }
    let [l,t,r,b] = clip;
    Bounds { x: game.x+l, y: game.y+t, width: r-l, height: b-t }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{imageops, Rgba, RgbaImage};
    use serde_json::json;

    fn fixture(count: usize) -> Panel {
        let mut panel = Panel::default();
        let roster = ["Vayne", "Xayah", "Twisted Fate", "Katarina", "Graves", "Aphelios", "Ahri", "Jinx",
            "Yone", "Viego", "Annie", "Akali", "Briar", "Draven", "Yasuo", "Amumu", "Kayn", "Lux", "Aurora", "Zoe"];
        let champions = serde_json::Map::from_iter(roster.iter().enumerate().map(|(i, name)| (format!("unit{i}"), json!({"name":name}))));
        let costs = serde_json::Map::from_iter((0..roster.len()).map(|i| (format!("unit{i}"), json!(1))));
        let traits = serde_json::Map::from_iter((0..roster.len()).map(|i| (format!("unit{i}"), json!({"trait":1}))));
        panel.catalog = Some(serde_json::from_value(json!({
            "assets":{"set":19,"champions":champions,"champion_costs":costs,"traits":{"trait":{"name":"Trait"}},
                "items":{},"wisps":{},"augments":{"royalties":{"name":"Royalties"},"urf":{"name":"Urf's Grab Bag"},
                "line":{"name":"Hold the Line"},"urf-plus":{"name":"Urf's Grab Bag+"}}},
            "champion_traits":traits,"trait_breakpoints":{},"item_traits":{},"augment_tiers":{},"legends":[]
        })).unwrap());
        panel.comps = (0..count).map(|i| serde_json::from_value(json!({
            "id":format!("guide{i}"),"name":format!("Guide {i}"),"tier":(["S","A","B","C","D"][i*5/20]),
            "source":"TFTAcademy","source_url":"","main_champion":format!("unit{i}"),"units":[],
            "augments":if i == 1 { vec!["urf","line"] } else { vec!["urf"] }
        })).unwrap()).collect();
        panel.pin = Some("guide0".into());
        panel.guide = panel.comps.first().cloned();
        panel.augments = [("royalties","A"),("urf","S"),("line","B")].map(|(id,tier)| serde_json::from_value(json!({
            "augment_api_name":id,"provider":"TFTAcademy","source_url":"","tier":tier
        })).unwrap()).into();
        panel
    }

    fn composite(game: Bounds) -> RgbaImage {
        let p = |n| px(game.height, n);
        let mut frame = RgbaImage::from_pixel(game.width as u32, game.height as u32, Rgba([22,22,25,255]));
        let heading = image::load_from_memory(include_bytes!("fixtures/augment-choose-heading.webp")).unwrap().to_rgba8();
        let heading = imageops::resize(&heading, p(320) as u32, p(52) as u32, imageops::FilterType::Triangle);
        imageops::replace(&mut frame, &heading, (game.width/2 - p(160)).into(), p(249).into());
        for (i, bytes) in [
            &include_bytes!("fixtures/augment-offer-1.webp")[..],
            &include_bytes!("fixtures/augment-offer-2.webp")[..],
            &include_bytes!("fixtures/augment-offer-3.webp")[..],
        ].into_iter().enumerate() {
            let crop = image::load_from_memory(bytes).unwrap().to_rgba8();
            let crop = imageops::resize(&crop, p(520) as u32, p(864) as u32, imageops::FilterType::Triangle);
            imageops::replace(&mut frame, &crop, (game.width/2 + p(CENTERS[i] - 260)).into(), p(360).into());
        }
        frame
    }

    fn packed(frame: &RgbaImage) -> Vec<u32> {
        frame.pixels().map(|p| u32::from_be_bytes([0,p[0],p[1],p[2]])).collect()
    }

    #[test]
    fn augment_ocr_confirms_twice_and_clears_on_reroll_and_close() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let catalog = names(&fixture(8)).unwrap();
        let line = super::super::client_log::augment([1, 0, 0, 0, 0, 0]);
        let phase = super::super::client_log::ClientLog::fake(&[super::super::client_log::line(0, &line)]).poll();
        assert!(!phase.choosing);
        use choice::match_title;
        assert_eq!(match_title(&catalog, "Urf’s  Grab Bag"), Some("urf"));
        assert_eq!(match_title(&catalog, "Urf's Grab Bag+"), Some("urf-plus"));
        assert_eq!(match_title(&catalog, "Urf's Grab Bac"), None);
        assert_eq!(match_title(&catalog, "Urf s Grab Bag"), None);
        for (width, height) in [(1920,1080),(2560,1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            let mut frame = composite(game);
            let data = packed(&frame);
            let mut reader = choice::Reader::default();
            let (first, sample) = observe(&mut reader, &engine, game, &data, &catalog, true);
            assert!(first.ids.iter().all(Option::is_none));
            assert!(sample.is_some());
            let (seen, _) = observe(&mut reader, &engine, game, &data, &catalog, false);
            assert_eq!(seen.ids, [Some("royalties".into()),Some("urf".into()),Some("line".into())]);
            let [x,y,w,h] = title_rect(game,1,seen.anchor);
            let empty = RgbaImage::from_pixel(w as u32,h as u32,Rgba([22,22,25,255]));
            imageops::replace(&mut frame,&empty,x.into(),y.into());
            let (changed, _) = observe(&mut reader,&engine,game,&packed(&frame),&catalog,true);
            assert_eq!(changed.ids, [Some("royalties".into()),None,Some("line".into())]);
            assert!(observe(&mut reader,&engine,game,&data,&catalog,true).0.ids[1].is_none());
            assert_eq!(observe(&mut reader,&engine,game,&data,&catalog,true).0,seen);
            assert_eq!(observe(&mut reader,&engine,game,&vec![0;data.len()],&catalog,false).0,Offer::default());
            reader.clear();
            let unknown = packed(&frame);
            observe(&mut reader,&engine,game,&unknown,&catalog,true);
            assert_eq!(observe(&mut reader,&engine,game,&unknown,&catalog,true).0.ids, changed.ids);
        }
    }

    #[test]
    fn guide_order_coverage_hover_and_geometry() {
        let mut panel = fixture(20);
        panel.pin = Some("guide5".into());
        panel.guide = Some(panel.comps[5].clone());
        let mut duplicate_carry = panel.comps[0].clone();
        duplicate_carry.id = "duplicate".into();
        panel.comps.push(duplicate_carry);
        let mut live = Live::default();
        let now = Instant::now();
        let cursor = POINT { x: 42, y: 18 };
        assert_eq!(live.hover(Some(1), cursor, now), None);
        assert_eq!(live.hover(Some(1), cursor, now + Duration::from_millis(249)), None);
        assert_eq!(live.hover(Some(1), cursor, now + Duration::from_millis(250)), Some(1));
        assert_eq!(live.hover(None, cursor, now + Duration::from_millis(251)), None);
        for (width,height) in [(1920,1080),(2560,1440)] {
            let game = Bounds { x:-2100,y:80,width,height };
            let anchor = Anchor { x: width / 2, y: px(height, 280) };
            let c = card(&panel,"urf",game,1,anchor);
            assert_eq!(c.carry.len(),20);
            assert_eq!(c.guides,21);
            assert_eq!(c.carry[0].id,"unit5");
            assert_eq!(c.carry[1].id,"unit0");
            assert_eq!(c.grade.as_deref(),Some("S"));
            assert!(c.popup[1]+c.popup[3] < c.strip[1]);
            assert!(c.strip[1]+c.strip[3] <= anchor.y + px(game.height,REROLL_Y));
            assert_eq!(card(&panel,"royalties",game,0,anchor).carry.len(),0);
            assert_eq!(card(&panel,"line",game,2,anchor).carry.len(),1);
        }
        panel.settings.augment_tiers = false;
        let game = Bounds {x:0,y:0,width:1920,height:1080};
        let anchor = Anchor { x: 960, y: 210 };
        assert!(card(&panel,"urf",game,1,anchor).grade.is_none());
        assert_eq!(card(&panel,"urf",game,1,anchor).carry.len(),20);
    }

    #[test]
    #[ignore = "Offline OCR and native paint of R30-D2 contact sheets"]
    fn augment_choice_replay() {
        let out = std::path::PathBuf::from(std::env::var_os("SWAPPER_AUGMENT_REPLAY_OUT").unwrap());
        std::fs::create_dir_all(&out).unwrap();
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let atlas = image::load_from_memory(include_bytes!("fixtures/augment-carries.webp")).unwrap().to_rgba8();
        let mut renderer = Renderer::new().unwrap();
        for (width,height) in [(1920,1080),(2560,1440)] {
            let game = Bounds { x:0,y:0,width,height };
            let source = composite(game);
            let data = packed(&source);
            for (count, expanded, label) in [(20,None,"collapsed"),(20,Some(1),"expanded"),(8,Some(1),"eight-guides")] {
                let mut panel = fixture(count);
                for i in 0..20 {
                    let mut tile = imageops::crop_imm(&atlas,(i%5)*64,(i/5)*64,64,64).to_image();
                    for pixel in tile.pixels_mut() { pixel.0.swap(0,2); }
                    panel.icons.insert(format!("unit{i}"),Some(tile));
                }
                let catalog = names(&panel).unwrap();
                let mut reader = choice::Reader::default();
                observe(&mut reader,&engine,game,&data,&catalog,false);
                let (offer, _) = observe(&mut reader,&engine,game,&data,&catalog,false);
                assert!(offer.ids.iter().all(Option::is_some));
                let cards = cards(&panel,game,&offer);
                let b = bounds(game,&cards,expanded);
                let s = super::super::super::layer_surface(&mut renderer,b).unwrap();
                super::super::super::paint::augment_layer(s,&panel,game,b,&cards,expanded).unwrap();
                let mut layer = source.clone();
                imageops::overlay(&mut layer,&super::super::replay::pixels(s),b.x.into(),b.y.into());
                let p = |n| px(game.height,n);
                let crop = imageops::crop_imm(&layer, (width/2-p(850)) as u32, p(310) as u32, p(1700) as u32, p(900) as u32);
                if label == "collapsed" {
                    imageops::crop_imm(&source, (width/2-p(850)) as u32, p(310) as u32, p(1700) as u32, p(900) as u32)
                        .to_image().save(out.join(format!("augments-{height}p-before.png"))).unwrap();
                }
                let path = out.join(format!("augments-{height}p-{label}.png"));
                crop.to_image().save(&path).unwrap();
                println!("{}",path.display());
                if label == "collapsed" && height == 1440 {
                    let mut edge_cases = RgbaImage::from_pixel(1072, 900, Rgba([22,22,25,255]));
                    for (dst, slot) in [(0, 0), (552, 2)] {
                        let x = width / 2 + CENTERS[slot] - 260;
                        imageops::replace(&mut edge_cases, &imageops::crop_imm(&layer, x as u32, 310, 520, 900).to_image(), dst, 0);
                    }
                    edge_cases.save(out.join("augments-1440p-zero-one-guides.png")).unwrap();
                }
            }
        }
    }
}
