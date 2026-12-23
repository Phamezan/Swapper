use super::{corpus, *};
use image::{DynamicImage, Rgba, RgbaImage};
use std::{fs, path::{Path, PathBuf}, sync::OnceLock};
use super::super::cheat::{Signal, Tracker, View};

const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/src/overlay/render/tft/shop/fixtures/corpus");

#[test]
#[ignore = "Export the planner's segments and filters from an offline fixture"]
fn planner_filter_replay() {
    let path = PathBuf::from(std::env::var_os("SWAPPER_PLANNER_REPLAY").unwrap());
    let mut panel = pin_fixture_panel();
    let catalog = panel.catalog.as_mut().unwrap();
    for (n, cost) in [1, 2, 3, 4, 5, 7].into_iter().enumerate() {
        let id = format!("fixture{n}");
        catalog.assets.champions.insert(id.clone(), serde_json::from_value(serde_json::json!({"name": id})).unwrap());
        catalog.assets.champion_costs.insert(id.clone(), cost);
        catalog.champion_traits.insert(id, [("t".into(), 1)].into());
    }
    panel.guide = Some(serde_json::from_value(serde_json::json!({
        "id":"fixture","name":"Planner fixture","source":"TFTAcademy","source_url":"",
        "units":[],"carousel":["DA_BFSword"],"augments":["fixture"]
    })).unwrap());
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let l = super::super::layout(game, &panel);
    let mut r = Renderer::new().unwrap();
    let s = super::super::layer_surface(&mut r, l.window).unwrap();
    let mut input = super::super::Input::default();
    super::super::paint_panel(super::super::paint::Target::Gdi(s), &panel, &mut input, &l).unwrap();
    let y = input.hits.iter().find(|(_, a)| *a == Action::CompAugments).unwrap().0[1];
    let origin = l.x - l.window.x;
    let x = origin as u32;
    let y = (y as f32 * l.scale).round() as u32;
    let w = (l.hit_w as f32 * l.scale).round() as u32;
    let h = (36. * l.scale).round() as u32;
    imageops::crop_imm(&pixels(s), x, y, w, h).to_image().save(path).unwrap();
}

#[test]
fn folded_planner_dims_only_reached_portraits() {
    let mut panel = pin_fixture_panel();
    panel.folded = true;
    panel.units[0].stars = Some(3);
    panel.icons.insert("zoe".into(), Some(RgbaImage::from_pixel(64, 64, Rgba([180, 190, 220, 255]))));
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let l = super::super::layout(game, &panel);
    let mut r = Renderer::new().unwrap();
    let mut snapshot = |panel: &Panel| {
        let s = super::super::layer_surface(&mut r, l.window).unwrap();
        super::super::paint_panel(super::super::paint::Target::Gdi(s), panel,
            &mut super::super::Input::default(), &l).unwrap();
        let x = (l.x - l.window.x) as u32;
        imageops::crop_imm(&pixels(s), x, 0, (l.hit_w as f32 * l.scale).round() as u32, l.window.height as u32).to_image()
    };
    panel.log_stars(false, &[("zoe".into(), 2)]);
    let before = snapshot(&panel);
    assert!(!panel.reached(&panel.units[0]));
    panel.log_stars(false, &[("zoe".into(), 3)]);
    let after = snapshot(&panel);
    assert!(panel.reached(&panel.units[0]));
    let x = (32. * l.scale).round() as u32;
    let y = (84. * l.scale).round() as u32;
    assert!(after.get_pixel(x, y)[0] < before.get_pixel(x, y)[0]);
    if let Some(out) = std::env::var_os("SWAPPER_FOLDED_REPLAY") {
        let out = PathBuf::from(out);
        fs::create_dir_all(&out).unwrap();
        before.save(out.join("planner-folded-before.png")).unwrap();
        after.save(out.join("planner-folded-after.png")).unwrap();
    }
}

fn image(dir: &Path, name: &str) -> Option<DynamicImage> {
    let path = dir.join(format!("{name}.png"));
    path.is_file().then(|| image::open(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display())))
}

pub(super) fn replay_choice<const N: usize>(
    reader: &mut choice::Reader<N>, engine: Option<&OcrEngine>, game: Bounds, layout: choice::Layout,
    decision: Option<&choice::Decision>, names: Option<&choice::Names>, crop: Option<&DynamicImage>,
) -> Option<choice::Decision> {
    let (Some(d), Some(engine), Some(names), Some(crop)) = (decision, engine, names, crop) else {
        reader.clear();
        return None;
    };
    let rects: [choice::Rect; N] = d.rects.clone().try_into().ok()?;
    if !rects.iter().all(|&rect| layout.permits(game, rect)) { return None; }
    let img = crop.to_luma8();
    if rects.iter().map(|r| r[2]).sum::<i32>() != img.width() as i32
        || rects.iter().any(|r| r[3] != img.height() as i32) { return None; }
    let mut x = 0;
    let seen = std::array::from_fn(|i| {
        let w = rects[i][2] as u32;
        let title = imageops::crop_imm(&img, x, 0, w, img.height()).to_image();
        x += w;
        choice::read_title(engine, &title, names)
    });
    let confirmed = reader.confirm(d.anchor, seen.clone());
    Some(choice::Decision { anchor: d.anchor, rects: rects.to_vec(), seen: seen.to_vec(), confirmed: confirmed.to_vec() })
}

fn packed(img: &image::RgbImage) -> Vec<u32> {
    img.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect()
}

pub(super) fn pixels(s: &super::super::Surface) -> RgbaImage {
    unsafe { super::super::status(GdipFlush(s.graphics, FlushIntentionSync)).unwrap(); }
    RgbaImage::from_fn(s.width as u32, s.height as u32, |x, y| {
        let mut color = 0;
        unsafe { super::super::status(GdipBitmapGetPixel(s.image, x as i32, y as i32, &mut color)).unwrap(); }
        let [a, r, g, b] = color.to_be_bytes();
        Rgba([r, g, b, a])
    })
}

fn paint_shop(r: &mut Renderer, shop: &RgbaImage, strip: Bounds, display: Display) -> RgbaImage {
    let b = display.bounds();
    let surface = super::super::layer_surface(r, b).unwrap();
    display.paint(surface, &Panel::default()).unwrap();
    let mut painted = shop.clone();
    imageops::overlay(&mut painted, &pixels(surface), (b.x - strip.x) as i64, (b.y - strip.y) as i64);
    painted
}

fn contact_sheet(
    r: &mut Renderer, out: &Path, label: &str, meta: &corpus::Meta,
    decided: &corpus::ShopDecision, signal: Option<&Signal>, shop: &RgbaImage,
    scene: Option<&cheat::Scene>, strip: Bounds, row: Option<Row>, banner: Option<&View>,
) {
    let panel = Panel::default();
    let painted = row.map_or_else(|| shop.clone(), |row| {
        paint_shop(r, shop, strip, Display { row, marks: decided.marks, hint: decided.hint })
    });

    let w = 1280;
    let h = 530;
    let surface = super::super::layer_surface(r, Bounds { x: 0, y: 0, width: w, height: h }).unwrap();
    unsafe { super::super::status(GdipGraphicsClear(surface.graphics, 0xff131316)).unwrap(); }
    let font = surface.tft_text.as_ref().unwrap();
    let line = |x, y, text: &str, strong| {
        font.line([x, y, (w - x as i32) as f32 - 20., 24.], text, 15., strong, false, 0xfff2f2f4).unwrap();
    };
    line(16., 12., &format!("Frame {label}   {} ms   {} × {}", meta.ms, meta.game[0], meta.game[1]), true);
    line(16., 38., "Masked shop input", true);
    line(650., 38., "Replayed shop layer", true);
    line(16., 206., &format!("Offers  {}", decided.offers.iter().map(|id| id.as_deref().unwrap_or("—")).collect::<Vec<_>>().join("   ")), false);
    line(16., 231., &format!("Recorded   {:?}   {:?}", meta.shop.marks, meta.shop.hint), false);
    line(16., 256., &format!("Replayed   {:?}   {:?}", decided.marks, decided.hint), false);
    if let Some(signal) = signal {
        line(16., 281., &format!("Round stage {:?}   {:?}   Actions {:?}   Ambiguous {}", signal.stage, signal.presence, signal.actions, signal.uncertain), false);
        for (x, label) in [(16., "Round"), (108., "Bench grid"), (300., "Board icon"), (455., "Panel icon")] {
            line(x, 308., label, true);
        }
    }
    font.flush(surface.dc, surface.width, surface.height).unwrap();
    let mut sheet = pixels(surface);
    for (x, src) in [(16, shop), (650, &painted)] {
        let fitted = imageops::resize(src, 614, 142, imageops::FilterType::Triangle);
        imageops::overlay(&mut sheet, &fitted, x, 62);
    }
    if let Some(scene) = scene {
        if let Some(img) = &scene.round {
            imageops::overlay(&mut sheet, &DynamicImage::ImageLuma8(img.clone()).to_rgba8(), 16, 334);
        }
        let bench = imageops::resize(&scene.bench, 160, 60, imageops::FilterType::Nearest);
        imageops::overlay(&mut sheet, &DynamicImage::ImageLuma8(bench).to_rgba8(), 108, 334);
        for (x, crop) in [300, 455].into_iter().zip(&scene.icons) {
            if let Some(img) = crop {
                let fit_h = img.height().min(180);
                let fit_w = img.width() * fit_h / img.height();
                let img = imageops::resize(img, fit_w, fit_h, imageops::FilterType::Triangle);
                imageops::overlay(&mut sheet, &DynamicImage::ImageRgb8(img).to_rgba8(), x, 334);
            }
        }
    }
    if let Some(view) = banner {
        let b = Bounds { x: 0, y: 0, width: 426, height: super::super::cheat::banner_height(view) };
        let s = super::super::layer_surface(r, b).unwrap();
        super::super::paint::cheat_layer(super::super::paint::Target::Gdi(s), &panel, view, 1., Instant::now(), true).unwrap();
        imageops::overlay(&mut sheet, &pixels(s), 650, 330);
    }
    sheet.save(out.join(format!("{label}.png"))).unwrap();
}

fn run(root: &Path, out: Option<&Path>) -> Vec<serde_json::Value> {
    let mut dirs = fs::read_dir(root).unwrap_or_else(|e| panic!("{}: {e}", root.display()))
        .flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())
            && e.file_name().to_str().is_some_and(|s| s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit())))
        .map(|e| e.path()).collect::<Vec<_>>();
    dirs.sort();
    assert!(!dirs.is_empty(), "No vision samples under {}", root.display());
    let mut renderer = out.map(|_| Renderer::new().unwrap());
    let engine = OnceLock::new();
    let zero = Instant::now();
    let mut scanner = Scanner::default();
    let mut detector = cheat::Detector::default();
    let mut tracker = Tracker::default();
    let mut last_size = None;
    let mut augments = choice::Reader::<3>::default();
    let mut armory = choice::Reader::<4>::default();
    let choice_images = ["augment-titles", "armory-titles"];
    let names = choice_images.map(|name| fs::read(root.join(format!("{name}-catalog.json"))).ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).map(std::sync::Arc::new));
    let mut last_choice = None;
    let mut report = Vec::new();
    for dir in dirs {
        let label = dir.file_name().unwrap().to_string_lossy();
        let meta: corpus::Meta = serde_json::from_slice(&fs::read(dir.join("decision.json")).unwrap()).unwrap();
        let [width, height] = meta.game;
        assert!((800..=7680).contains(&width) && (600..=4320).contains(&height));
        let game = Bounds { x: 0, y: 0, width, height };
        let strip = capture_strip(game);
        if last_size != Some(meta.game) {
            scanner = Scanner { inset: strip.x, ..Default::default() };
            detector = cheat::Detector::default();
            augments.clear();
            armory.clear();
            last_size = Some(meta.game);
        }
        let mut roster = Vec::new();
        for (_, name) in &meta.context.roster {
            if !roster.contains(name) { roster.push(name.clone()); }
        }
        super::update_roster(&mut scanner, (!roster.is_empty()).then(|| std::sync::Arc::new(roster)));
        let shop = image(&dir, "shop").map_or_else(
            || image::RgbImage::new(strip.width as u32, strip.height as u32), |img| img.to_rgb8());
        assert_eq!(shop.dimensions(), (strip.width as u32, strip.height as u32));
        let packed = packed(&shop);
        let read = read_frame(&mut scanner, &engine, strip, &packed, true, true);
        let shop_result = meta.context.decide(read.as_ref().map(|(_, reading)| reading));
        let now = zero + Duration::from_millis(meta.ms);
        let scene = meta.scene.as_ref().map(|_| {
            let bench = image(&dir, "bench").expect("bench grid").to_luma8();
            assert_eq!(bench.dimensions(), (16, 6));
            let icons = ["board", "panel"].map(|name| image(&dir, name).map(|img| img.to_rgb8()));
            let round = image(&dir, "round").map(|img| img.to_luma8());
            cheat::Scene { bench, icons, round }
        });
        let signal = scene.as_ref().map(|scene| Signal {
            // The tooltip itself is never recorded, only the code it gave.
            code: meta.scene.as_ref().and_then(|scene| scene.code.clone()),
            ..detector.observe(&engine, game, scene, strip, &packed, &[], now, &meta.log, None)
        });
        let round = scene.as_ref().and_then(|_| detector.round_label());
        if let Some(signal) = &signal { tracker.observe(signal.clone(), now); }
        tracker.expire(now);
        let banner = tracker.view(now);
        let mut choices = None;
        let crops = choice_images.map(|name| image(&dir, name));
        if let Some(recorded) = &meta.choices {
            if last_choice.is_none_or(|last| meta.ms.saturating_sub(last) > 650) {
                augments.clear();
                armory.clear();
            }
            last_choice = Some(meta.ms);
            let engine = engine.get_or_init(|| OcrEngine::TryCreateFromUserProfileLanguages().ok()).as_ref();
            let aug = replay_choice(&mut augments, engine, game, choice::Layout::Augment,
                recorded[0].as_ref(), names[0].as_ref(), crops[0].as_ref());
            let items = replay_choice(&mut armory, engine, game, choice::Layout::Armory,
                recorded[1].as_ref(), names[1].as_ref(), crops[1].as_ref());
            choices = Some([aug, items]);
        }
        if let Some(out) = out {
            for (name, crop) in choice_images.into_iter().zip(crops).chain(
                ["armory-choices", "scoreboard-swords"].map(|name| (name, image(&dir, name)))) {
                if let Some(crop) = crop { crop.save(out.join(format!("{label}-{name}.png"))).unwrap(); }
            }
        }
        if let (Some(r), Some(out)) = (&mut renderer, out) {
            contact_sheet(r, out, &label, &meta, &shop_result, signal.as_ref(),
                &DynamicImage::ImageRgb8(shop).to_rgba8(), scene.as_ref(), strip,
                read.as_ref().map(|(row, _)| *row), banner.as_ref());
        }
        report.push(serde_json::json!({
            "frame": label, "ms": meta.ms,
            "matches": shop_result == meta.shop && signal == meta.scene && round == meta.round && choices == meta.choices,
            "recorded_shop": meta.shop, "replayed_shop": shop_result,
            "recorded_scene": meta.scene, "replayed_scene": signal,
            "recorded_round": meta.round, "replayed_round": round,
            "recorded_choices": meta.choices, "replayed_choices": choices,
            "swords_origin": meta.swords_origin,
            "recorded_hud_fields": meta.hud_fields, "banner": banner.map(|view| format!("{:?}", view.mode)),
        }));
    }
    report
}

#[test]
fn labelled_corpus_replays_shop_xp_stage_and_cheat_code() {
    let report = run(Path::new(FIXTURE), None);
    for row in &report { assert_eq!(row["matches"], true, "{row}"); }
    assert!(report.iter().any(|row| row["banner"].is_string()));
}

#[test]
#[ignore = "Offline replay. Set SWAPPER_TFT_CORPUS to a recorded timestamp folder, or use the bundled fixture."]
fn corpus_replay() {
    let root = std::env::var_os("SWAPPER_TFT_CORPUS").map_or_else(|| PathBuf::from(FIXTURE), PathBuf::from);
    let out = std::env::var_os("SWAPPER_TFT_REPLAY_OUT").map_or_else(
        || std::env::temp_dir().join(format!("swapper-tft-replay-{}", uuid::Uuid::new_v4())), PathBuf::from);
    fs::create_dir_all(&out).unwrap();
    let images = std::env::var_os("SWAPPER_TFT_REPLAY_REPORT_ONLY").is_none();
    let report = run(&root, images.then_some(out.as_path()));
    fs::write(out.join("report.json"), serde_json::to_vec_pretty(&report).unwrap()).unwrap();
    let matches = report.iter().filter(|row| row["matches"] == true).count();
    println!("{matches}/{} frames reproduced. Output in {}", report.len(), out.display());
}

#[test]
#[ignore = "Render the isolated shop reference with the native pin layer at 1080p and 1440p"]
fn shop_pin_replay() {
    let out = std::env::var_os("SWAPPER_TFT_REPLAY_OUT").map_or_else(
        || std::env::temp_dir().join(format!("swapper-shop-pin-{}", uuid::Uuid::new_v4())), PathBuf::from);
    fs::create_dir_all(&out).unwrap();
    let mut renderer = Renderer::new().unwrap();
    let engine = OnceLock::new();
    for (width, height) in [(1920, 1080), (2560, 1440)] {
        let strip = capture_strip(Bounds { x: 0, y: 0, width, height });
        let (source, _) = fixture(strip.width as u32, height as u32);
        let shop = RgbaImage::from_fn(strip.width as u32, strip.height as u32, |x, y| {
            let [_, r, g, b] = source[(y * strip.width as u32 + x) as usize].to_be_bytes();
            Rgba([r, g, b, 255])
        });
        let mut scanner = Scanner::default();
        let (row, reading) = read_frame(&mut scanner, &engine, strip, &source, true, false).unwrap();
        let mut panel = pin_fixture_panel();
        panel.units.clear();
        for (i, id) in ["kayn", "olaf", "kat"].into_iter().enumerate() {
            panel.act(Action::Add(id.into()), Some(i as u8), false);
        }
        let mut layers = vec![shop.clone()];
        for veil in [false, true] {
            panel.settings.shop_veil = veil;
            let display = Display::new(row, &reading, &panel).unwrap();
            assert_eq!(display.marks, [if veil { Mark::Veil } else { Mark::None }, Mark::Pin, Mark::Pin, Mark::None, Mark::Pin]);
            layers.push(paint_shop(&mut renderer, &shop, strip, display));
        }

        let left = (row.x - strip.x) as u32;
        let top = (row.y - strip.y + row.px(55)) as u32;
        let w = row.px(1460) as u32;
        let h = row.px(205) as u32;
        let sheet = Bounds { x: 0, y: 0, width: w as i32 + 32, height: (h as i32 + 40) * 3 + 16 };
        let s = super::super::layer_surface(&mut renderer, sheet).unwrap();
        unsafe { super::super::status(GdipGraphicsClear(s.graphics, 0xff131316)).unwrap(); }
        let font = s.tft_text.as_ref().unwrap();
        for (i, label) in ["Shop fixture", "Framed pins, Veil off", "Framed pins, Veil on"].into_iter().enumerate() {
            let y = (h + 40) * i as u32 + 8;
            font.line([16., y as f32, w as f32, 24.], &format!("{height}p, {label}"), 16., true, false, 0xfff2f2f4).unwrap();
        }
        font.flush(s.dc, s.width, s.height).unwrap();
        let mut contact = pixels(s);
        for (i, layer) in layers.iter().enumerate() {
            let crop = imageops::crop_imm(layer, left, top, w, h).to_image();
            imageops::overlay(&mut contact, &crop, 16, i as i64 * i64::from(h + 40) + 32);
        }
        let path = out.join(format!("shop-pin-{height}p.png"));
        contact.save(&path).unwrap();
        println!("{}", path.display());
    }
}
