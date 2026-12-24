use super::*;
use crate::tft::model::Source;
use std::path::Path;

#[test]
#[ignore = "Render Smeech's native list and detail from cached guide/catalog data, offline"]
fn smeech_tool_preview() {
    use crate::tft::{model::{Catalog, Comp}, smeech::Unlock};
    use windows_sys::Win32::Graphics::GdiPlus::{GdipBitmapGetPixel, GdipFlush, FlushIntentionSync};
    let root = std::path::PathBuf::from(std::env::var_os("SWAPPER_SMEECH_CACHE").unwrap());
    let out = std::path::PathBuf::from(std::env::var_os("SWAPPER_SMEECH_OUT").unwrap());
    std::fs::create_dir_all(&out).unwrap();
    let data = |name| -> serde_json::Value {
        let value: serde_json::Value = serde_json::from_slice(&std::fs::read(root.join(name)).unwrap()).unwrap();
        value["data"].clone()
    };
    let catalog: Catalog = serde_json::from_value(data("tftacademy-assets-v4.json")).unwrap();
    let sources = ["tftacademy-comps.json", "lacasita-comps.json", "metatft-comps.json", "tfthandbook-comps.json", "bamboo-comps-v2.json"];
    let comps: Vec<Comp> = sources.into_iter().flat_map(|source| {
        let value = data(source);
        let list = if value.is_array() { value } else { value["comps"].clone() };
        serde_json::from_value::<Vec<Comp>>(list).unwrap()
    }).collect();
    let start = Instant::now();
    let mut unlock = Unlock::new(&catalog, &comps);
    println!("{} qualifying guides from {} in {:?}", unlock.rows.len(), comps.len(), start.elapsed());
    assert!(unlock.rows.iter().all(|row| row.units.len() <= 9 && row.traits.len() >= 9
        && !row.units.iter().any(|unit| unit.api_name == crate::tft::smeech::SMEECH)));
    let tally = |wanted: usize| unlock.rows.iter().filter(|row| row.emblems.len() == wanted).count();
    println!("boards by emblem count: {} / {} / {}", tally(0), tally(1), tally(2));
    // Prefer the longest note so the detail capture exercises wrapped note text.
    let row = unlock.rows.iter().filter(|row| row.note.is_some())
        .max_by_key(|row| row.note.as_deref().map_or(0, |note| note.chars().count()))
        .or_else(|| unlock.rows.iter().find(|row| !row.removed.is_empty() && !row.emblems.is_empty()))
        .or_else(|| unlock.rows.first()).unwrap().clone();
    unlock.rows.truncate(5);
    if !unlock.rows.iter().any(|shown| shown.id == row.id) { unlock.rows.push(row.clone()); }
    std::fs::write(out.join("smeech-preview.json"), serde_json::to_vec_pretty(&unlock).unwrap()).unwrap();
    let id = row.id.clone();
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let mut panel = Panel::default();
    panel.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    panel.act(Action::Open(Tab::Tools), None, false);
    panel.tools.sheet = tools::DATA.sheets.iter().position(|sheet| sheet.id == "smeech-unlock");
    panel.pin = Some(row.comp_id.clone());
    let dir = root.join("overlay-icons");
    for (id, asset) in catalog.assets.champions.iter().chain(&catalog.assets.traits).chain(&catalog.assets.items) {
        if let Some(img) = asset.icon_url.as_deref().and_then(|url| data::cached_tool_art(&dir, url)) {
            panel.icons.insert(id.clone(), Some(img));
        }
    }
    panel.catalog = Some(catalog);
    panel.tools.smeech = Some(unlock);
    panel.loaded = true;
    let mut render = Renderer::new().unwrap();
    let save = |r: &mut Renderer, p: &Panel, label: &str| {
        let l = layout(game, p);
        let b = l.window;
        let s = layer_surface(r, b).unwrap();
        let mut input = Input::default();
        paint_panel(paint::Target::Gdi(s), p, &mut input, &l).unwrap();
        unsafe { status(GdipFlush(s.graphics, FlushIntentionSync)).unwrap(); }
        let x0 = (l.x - b.x) as u32;
        let img = image::RgbaImage::from_fn((p.width() as f32 * l.scale).round() as u32, b.height as u32, |x, y| {
            let mut color = 0;
            unsafe { status(GdipBitmapGetPixel(s.image, (x + x0) as i32, y as i32, &mut color)).unwrap(); }
            let [a, r, g, b] = color.to_be_bytes();
            image::Rgba([r, g, b, a])
        });
        img.save(out.join(format!("smeech-overlay-{label}.png"))).unwrap();
        input
    };
    let input = save(&mut render, &panel, "list");
    let pick = input.hits.iter().find(|(_, action)| *action == Action::Tool(tools::Edit::Smeech(Some(id.clone())))).unwrap().1.clone();
    panel.act(pick, None, false);
    let input = save(&mut render, &panel, "detail");
    if let Some(note) = row.note.as_deref().filter(|note| !note.trim().is_empty()) {
        let lines = Type::new().unwrap().wrap(note, 13., 394.).unwrap();
        let y = 150 + 40 + row.traits.len().div_ceil(17) as i32 * 22 + 8
            + 26 * (row.removed.len() + row.added.len()) as i32 + 28 * row.emblems.len() as i32 + 8;
        let height = layout(game, &panel).height;
        let bottom = y + lines.len() as i32 * 18;
        println!("note lines={} bounds=[13,{y},394,{}] panel_height={height} bottom={bottom}",
            lines.len(), lines.len() as i32 * 18);
        assert!(bottom <= height);
    }
    assert!(input.hits.iter().any(|(_, action)| *action == Action::Tool(tools::Edit::Smeech(None))));
}

#[test]
fn vision_recording_stays_off_in_release_builds() {
    assert_eq!(crate::overlay::TftSettings::default().vision_recording, cfg!(debug_assertions));
    assert!(!super::vision_allowed(true, false));
    assert!(!super::vision_allowed(false, true));
    assert!(super::vision_allowed(true, true));
    assert_eq!(super::vision_allowed(true, cfg!(debug_assertions)), cfg!(debug_assertions));
}

#[test]
fn settings_snapshot_keeps_live_cheat_banner() {
    let incoming = TftSettings {
        cheat_banner: Some([100, 200]),
        ..Default::default()
    };
    let live_settings = TftSettings { cheat_banner: Some([300, 400]), cheat_banner_collapsed: true, ..Default::default() };
    let live = super::keep_live_banner(incoming, live_settings);
    assert!(live.cheat_banner_collapsed);
    assert_eq!(live.cheat_banner, Some([300, 400]));
    let saved = super::keep_live_banner(incoming, TftSettings::default());
    assert_eq!(saved.cheat_banner, Some([100, 200]));
    let empty = TftSettings {
        cheat_banner: None,
        ..Default::default()
    };
    let from_live = super::keep_live_banner(empty, live_settings);
    assert_eq!(from_live.cheat_banner, Some([300, 400]));
}

#[test]
fn bare_tab_fold_ignores_win_key_chords() {
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    for win_key in [VK_LWIN, VK_RWIN] {
        let mut p = Panel::default();
        p.configure(TftSettings {
            enabled: true, opacity: 100, side: TftSide::Left, scale: 100,
            fold_key: 9, fold_alt: false, ..Default::default()
        });
        let mut input = Input::default();
        let hwnd = std::ptr::null_mut();
        input.poll_with(hwnd, &mut p, game, Instant::now(), |vk| {
            vk == win_key as i32 || vk == 9
        });
        assert!(!p.folded, "Win+Tab must not fold");
        input.poll_with(hwnd, &mut p, game, Instant::now(), |vk| vk == 9);
        assert!(p.folded, "bare Tab must still fold");
    }
}

#[test]
fn dock_numbers_follow_enabled_tabs_in_navigation() {
    let mut p = Panel::default();
    let mut input = Input::default();
    input.hits.push(([0; 4], Action::Open(Tab::Plan)));
    input.nav = Some(0);
    input.key(&mut p, 50);
    assert_eq!(p.tab, Tab::Comps);
    p.search = true;
    input.key(&mut p, 49);
    assert_eq!(p.query, "1");
    assert_eq!(p.tab, Tab::Comps);
}

#[test]
fn comp_detail_preserves_list_filters_and_scroll() {
    let mut p = Panel::default();
    p.act(Action::Open(Tab::Comps), None, false);
    p.query = "kayle".into();
    p.scroll(4, 20);
    p.act(Action::CompDetail(Some("guide".into())), None, false);
    assert_eq!(p.offsets[Tab::Comps as usize], 0);
    p.scroll(1, 3);
    p.act(Action::CompDetail(None), None, false);
    assert_eq!(p.offsets[Tab::Comps as usize], 4);
    assert_eq!(p.query, "kayle");
}

#[test]
fn overview_switches_are_independent() {
    let mut p = Panel::default();
    for (tab, wide) in [(Tab::Comps, false), (Tab::Augments, false), (Tab::Comps, true), (Tab::Augments, true)] {
        p.act(Action::Open(tab), None, false);
        assert_eq!(p.width() > WIDTH, wide);
        p.act(Action::Overview(!wide), None, false);
        assert_eq!(p.width() > WIDTH, !wide);
    }
}

#[test]
fn rank_sheet_preserves_results_and_retry_is_scoped() {
    use stats::{Edit, Picker};
    let mut p = Panel::default();
    p.act(Action::Open(Tab::Explorer), None, false);
    p.query = "bow".into();
    p.scroll(3, 10);
    for expected in [Some(Picker::Filter), None] {
        p.act(Action::Explore(Edit::Pick(Picker::Filter)), None, false);
        assert_eq!(p.stats.picker, expected);
        assert_eq!(p.query, "bow");
        assert_eq!(p.offsets[Tab::Explorer as usize], 3);
    }
    let mut input = Input::default();
    input.hits.push(([0; 4], Action::Explore(Edit::Retry)));
    p.stats.result = Some(Err(crate::tft::explorer::Failure::Offline));
    p.search = true;
    input.key(&mut p, 82);
    assert_eq!(p.query, "bowr");
    assert!(p.stats.result.is_some());
    p.search = false;
    input.nav = Some(0);
    input.key(&mut p, 82);
    assert!(p.stats.result.is_none());
}

#[test]
fn fits_above_shop() {
    for height in [720, 900, 1080, 1440, 2160] {
        for scale in [80, 100, 125, 150] {
            for side in [TftSide::Left, TftSide::Right] {
                let game = Bounds {
                    x: -2560,
                    y: 40,
                    width: height * 16 / 9,
                    height,
                };
                let mut p = Panel::default();
                p.settings.scale = scale;
                p.settings.side = side;
                p.tab = Tab::Comps;
                p.overview = true;
                let l = layout(game, &p);
                let (b, h) = (l.window, l.height);
                assert!(h >= 501 && b.x >= game.x && b.x + b.width <= game.x + game.width);
                assert!(b.y + b.height <= game.y + height * 85 / 100);
            }
        }
    }
}

fn click(r: &Renderer, input: &mut Input, p: &mut Panel, game: Bounds, a: Action) {
    let l = layout(game, p);
    let (b, s) = (l.window, l.scale);
    let [x, y, w, h] = input
        .hits
        .iter()
        .rev()
        .find(|(_, act)| *act == a)
        .unwrap_or_else(|| panic!("Missing control {a:?}"))
        .0;
    let x = ((x + l.offset + w / 2) as f32 * s) as isize;
    let y = ((y + h / 2) as f32 * s) as isize;
    assert!(x < b.width as isize && y < b.height as isize);
    unsafe {
        for msg in [WM_LBUTTONDOWN, WM_LBUTTONUP] {
            assert_ne!(PostMessageW(r.hwnd, msg, 0, x | (y << 16)), 0);
        }
    }
    assert!(input.poll(r.hwnd, p, game));
}

// Both windows are outside the virtual screen. Composite only our two DIBs,
// never a desktop DC, so even a failed test cannot save another app's pixels.
fn shot(path: &Path, game: Bounds, bg: &Renderer, r: &Renderer, p: &Panel) {
    let b = layout(game, p).window;
    let s = bg.surface.as_ref().unwrap();
    let mut output = vec![0u8; (game.width * game.height * 4) as usize];
    unsafe {
        let copy = Surface::new(game.width, game.height).unwrap();
        assert_ne!(
            BitBlt(copy.dc, 0, 0, game.width, game.height, s.dc, 0, 0, SRCCOPY),
            0
        );
        let alpha = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        assert_ne!(
            AlphaBlend(
                copy.dc,
                b.x - game.x,
                b.y - game.y,
                b.width,
                b.height,
                r.surface.as_ref().unwrap().dc,
                0,
                0,
                b.width,
                b.height,
                alpha
            ),
            0
        );
        GdiFlush();
        assert_ne!(
            GetBitmapBits(copy.bitmap, output.len() as i32, output.as_mut_ptr().cast()),
            0
        );
    }
    for px in output.chunks_exact_mut(4) {
        px.swap(0, 2);
        px[3] = 255;
    }
    image::save_buffer(
        path,
        &output,
        game.width as u32,
        game.height as u32,
        image::ColorType::Rgba8,
    )
    .unwrap();
}

fn backdrop(game: Bounds) -> Renderer {
    stand_in_background(game, None)
}

pub(super) fn stand_in_background(game: Bounds, panel: Option<&Panel>) -> Renderer {
    let mut bg = Renderer::create(false).unwrap();
    let surface = Surface::new(game.width, game.height).unwrap();
    let w = game.width;
    let h = game.height;
    unsafe {
        status(GdipGraphicsClear(surface.graphics, 0xff293334)).unwrap();
        for row in 0..28 {
            for col in 0..46 {
                let color = [0xff395b51, 0xffa77e47, 0xff635a75, 0xff40556f, 0xff876862]
                    [(row * 17 + col * 13 + row * col) % 5];
                surface
                    .with_brush(color, |brush| {
                        GdipFillEllipseI(
                            surface.graphics,
                            brush,
                            col as i32 * w / 46,
                            row as i32 * h / 28,
                            w / 40,
                            h / 24,
                        )
                    })
                    .unwrap();
            }
        }
        for (x, y, width, height, label) in [
            (w / 4, h / 7, w / 2, h * 51 / 100, "Board"),
            (w / 4, h * 69 / 100, w / 2, h / 12, "Bench"),
            (w * 42 / 100, 10, w * 16 / 100, h / 20, "Stage 3-2"),
            (w / 4, h * 85 / 100, w / 2, h * 15 / 100, "Shop"),
        ] {
            surface
                .with_brush(0xff3d4949, |brush| {
                    GdipFillRectangleI(surface.graphics, brush, x, y, width, height)
                })
                .unwrap();
            surface
                .text(
                    RectF {
                        X: x as f32,
                        Y: y as f32,
                        Width: width as f32,
                        Height: height as f32,
                    },
                    label,
                    surface.medium,
                    0xffb6b6be,
                )
                .unwrap();
        }
        if let Some(p) = panel {
            let mut icons = p.icons.values().flatten();
            for y in (0..h - 48).step_by(50) {
                for x in (0..w - 198).step_by(200) {
                    let Some(art) = icons.next() else { break };
                    let mut bitmap = null_mut();
                    status(GdipCreateBitmapFromScan0(64, 64, 256, 0x0026200A,
                        art.as_ptr().cast_mut(), &mut bitmap)).unwrap();
                    status(GdipDrawImageRect(surface.graphics, bitmap.cast(), x as f32, y as f32, 46., 46.)).unwrap();
                    GdipDisposeImage(bitmap.cast());
                    surface.text(RectF { X: (x+48) as f32, Y: y as f32, Width: 150., Height: 46. },
                        "Settings  ON", surface.medium, 0xffffffff).unwrap();
                }
            }
            assert_ne!(SetWindowDisplayAffinity(bg.hwnd, WDA_NONE), 0);
        }
        GdipFlush(surface.graphics, FlushIntentionSync);
        let alpha = BLENDFUNCTION {
            BlendOp: 0,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        assert_ne!(
            UpdateLayeredWindow(
                bg.hwnd,
                null_mut(),
                &POINT {
                    x: game.x,
                    y: game.y
                },
                &SIZE { cx: w, cy: h },
                surface.dc,
                &POINT::default(),
                0,
                &alpha,
                ULW_ALPHA
            ),
            0
        );
        ShowWindow(bg.hwnd, SW_SHOWNOACTIVATE);
    }
    bg.surface = Some(surface);
    bg
}

#[test]
#[ignore = "Isolated native overlay exercise with public provider data and an explicit scratch directory"]
fn stand_in() {
    let root = std::env::var_os("SWAPPER_DATA_DIR")
        .expect("Set SWAPPER_DATA_DIR to the test output folder");
    let dir = Path::new(&root).join("shots");
    assert_eq!(crate::vault::data_root().unwrap(), Path::new(&root));
    assert!(
        crate::tft::tft_pinned_comp_get().unwrap().is_none(),
        "Use a scratch data folder"
    );
    std::fs::create_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    let comps = runtime
        .block_on(crate::tft::tft_comps(Some(Source::TftAcademy)))
        .unwrap();
    let guide = comps
        .into_iter()
        .find(|g| g.name == "Lucky Kayle")
        .or_else(|| {
            p.comps
                .iter()
                .find(|g| !g.stage_tips.is_empty() && g.units.len() >= 7)
                .cloned()
        });
    assert!(guide.is_some());
    println!(
        "icons={} items={} ratings={}",
        p.icons.len(),
        p.items.len(),
        p.augments.len()
    );
    let show = |r: &mut Renderer, p: &mut Panel, input: &mut Input, game: Bounds| {
        present(r, p, input, game).unwrap();
        assert!(r.surface.as_ref().unwrap().tft_text.is_some());
        let height = layout(game, p).height;
        let width = p.width();
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= width && y + h <= height,
                "clipped {action:?} at {x},{y} ({w}x{h})"
            );
        }
    };
    for height in [1080, 1440] {
        let game = Bounds {
            x: -20000,
            y: -20000,
            width: height * 16 / 9,
            height,
        };
        let bg = backdrop(game);
        let mut r = Renderer::create_window(true, false, false).unwrap();
        let mut input = Input::default();
        p.configure(TftSettings {
            enabled: true,
            opacity: 100,
            ..Default::default()
        });
        p.act(Action::Open(Tab::Plan), None, false);
        p.guide = guide.clone();
        p.restore();
        show(&mut r, &mut p, &mut input, game);
        let save = |label: &str, r: &Renderer, p: &Panel| {
            shot(&dir.join(format!("{height}-{label}.png")), game, &bg, r, p)
        };
        save("planner", &r, &p);
        for label in ["unlock", "trait"] {
            input.hover = input
                .hits
                .iter()
                .find(|(_, a)| match a {
                    Action::Add(id) if label == "unlock" => p
                        .catalog
                        .as_ref()
                        .unwrap()
                        .assets
                        .champion_cards
                        .get(id)
                        .is_some_and(|c| c.unlock.is_some()),
                    Action::Detail(_) => label == "trait",
                    _ => false,
                })
                .map(|h| h.1.clone());
            show(&mut r, &mut p, &mut input, game);
            save(label, &r, &p);
        }
        input.hover = None;
        let mut pool = std::collections::BTreeSet::new();
        for row in 0..=input.scroll_limit {
            p.offsets[Tab::Plan as usize] = row;
            show(&mut r, &mut p, &mut input, game);
            for (_, action) in &input.hits {
                if let Action::Add(id) = action { pool.insert(id.clone()); }
            }
        }
        p.offsets[Tab::Plan as usize] = 0;
        show(&mut r, &mut p, &mut input, game);
        assert_eq!(
            pool.len(),
            p.catalog
                .as_ref()
                .unwrap()
                .assets
                .champions
                .keys()
                .filter(|id| p.catalog.as_ref().unwrap().shop_champion(id))
                .count()
        );
        let roster = |input: &Input| {
            input
                .hits
                .iter()
                .filter(|(_, a)| matches!(a, Action::Add(_)))
                .cloned()
                .collect::<Vec<_>>()
        };
        let before = roster(&input);
        let source = before
            .iter()
            .find(|(_, a)| matches!(a,Action::Add(id) if !p.units.iter().any(|u|&u.api_name==id)))
            .unwrap();
        let target = (0..28).find(|i| p.at(*i).is_none()).unwrap();
        let ([x, y, w, h], _) = input
            .hits
            .iter()
            .find(|(_, a)| *a == Action::Cell(target))
            .unwrap()
            .clone();
        input.pressed = Some(source.1.clone());
        input.origin = (source.0[0], source.0[1]);
        input.hover = Some(Action::Cell(target));
        assert!(input.move_drag(&p, x + w / 2, y + h / 2));
        show(&mut r, &mut p, &mut input, game);
        save("drag", &r, &p);
        input.pressed = None;
        input.hover = None;
        input.drag = None;
        p.query = "rock".into();
        show(&mut r, &mut p, &mut input, game);
        assert_eq!(roster(&input), before);
        save("search", &r, &p);
        p.query.clear();
        let cell = p.units[0].board_index.unwrap();
        click(&r, &mut input, &mut p, game, Action::Cell(cell));
        show(&mut r, &mut p, &mut input, game);
        save("targets", &r, &p);
        p.configure(TftSettings {
            scale: 80,
            ..p.settings
        });
        show(&mut r, &mut p, &mut input, game);
        save("planner-80", &r, &p);
        p.configure(TftSettings {
            scale: 100,
            ..p.settings
        });
        show(&mut r, &mut p, &mut input, game);
        for (action, label) in [
            (Action::Guide(true), "guide"),
            (Action::Fold, "folded"),
            (Action::Open(Tab::Plan), "reopened"),
            (Action::Guide(false), "grid"),
            (Action::Clear, "confirm"),
            (Action::Clear, "empty"),
        ] {
            click(&r, &mut input, &mut p, game, action);
            show(&mut r, &mut p, &mut input, game);
            save(label, &r, &p);
        }
        assert!(p.units.is_empty());
        let choices: Vec<_> = input
            .hits
            .iter()
            .filter_map(|(_, a)| matches!(a, Action::Add(_)).then_some(a.clone()))
            .take(4)
            .collect();
        for a in choices {
            click(&r, &mut input, &mut p, game, a);
            show(&mut r, &mut p, &mut input, game);
        }
        assert_eq!(p.units.len(), 4);
        p.configure(TftSettings {
            scale: 125,
            opacity: 100,
            side: TftSide::Right,
            ..p.settings
        });
        show(&mut r, &mut p, &mut input, game);
        save("custom", &r, &p);
        p.guide = guide.clone();
        p.restore();
        show(&mut r, &mut p, &mut input, game);
        save("planner-125", &r, &p);
        click(&r, &mut input, &mut p, game, Action::Guide(true));
        show(&mut r, &mut p, &mut input, game);
        save("guide-125", &r, &p);
        assert!(input.scroll_limit > 0);
        unsafe {
            PostMessageW(r.hwnd, WM_MOUSEWHEEL, (0xff88usize) << 16, 0);
        }
        assert!(input.poll(r.hwnd, &mut p, game));
        assert_eq!(p.offsets[Tab::Plan as usize], 1);
        p.scroll(1000, input.scroll_limit);
        show(&mut r, &mut p, &mut input, game);
        save("tips-125", &r, &p);
        p.offsets[Tab::Plan as usize] = 0;
        for (scale, opacity) in [(100, 100), (125, 100), (100, 85)] {
            p.configure(TftSettings {
                scale,
                opacity,
                side: if scale == 100 {
                    TftSide::Left
                } else {
                    TftSide::Right
                },
                ..p.settings
            });
            for (action, label) in [
                (Action::Open(Tab::Plan), "plan"),
                (Action::Guide(true), "plan-guide"),
                (Action::Fold, "strip"),
                (Action::Open(Tab::Comps), "comps"),
                (Action::Provider(Source::TftAcademy), "academy"),
                (Action::Overview(true), "overview"),
                (Action::Provider(Source::LaCasita), "casita"),
                (Action::Provider(Source::MetaTft), "meta"),
                (Action::Provider(Source::TftHandbook), "handbook"),
                (Action::Overview(false), "list"),
                (Action::Open(Tab::Items), "items"),
                (Action::Recipes(false), "tiers"),
                (Action::Kind(Some(2)), "artifacts"),
                (Action::Open(Tab::Augments), "augments"),
                (Action::Kind(Some(1)), "silver"),
                (Action::Provider(Source::MetaTft), "aug-meta"),
                (Action::Provider(Source::TftHandbook), "aug-handbook"),
                (Action::Kind(None), "all-rarities"),
                (Action::Overview(true), "grid-handbook"),
                (Action::Provider(Source::TftAcademy), "grid-academy"),
                (Action::Provider(Source::MetaTft), "grid-meta"),
                (Action::Overview(false), "aug-list"),
            ] {
                p.act(action, None, false);
                input.hover = None;
                show(&mut r, &mut p, &mut input, game);
                if p.tab == Tab::Comps && p.overview {
                    let source = p.comp_source.unwrap_or(Source::TftAcademy);
                    let count = p.comps.iter().filter(|c| c.source == source).count();
                    assert!(count > 0);
                    let mut seen = std::collections::BTreeSet::new();
                    loop {
                        for (_, action) in &input.hits {
                            if let Action::Pin(id) = action { seen.insert(id.clone()); }
                        }
                        if p.offsets[Tab::Comps as usize] >= input.scroll_limit { break; }
                        p.scroll(1, input.scroll_limit);
                        show(&mut r, &mut p, &mut input, game);
                    }
                    assert_eq!(seen.len(), count);
                    p.offsets[Tab::Comps as usize] = 0;
                    show(&mut r, &mut p, &mut input, game);
                }
                if matches!(label, "comps" | "tiers" | "augments" | "items" | "meta" | "overview") {
                    if p.overview && p.tab == Tab::Comps {
                        save(&format!("{label}-grid-{scale}-{opacity}"), &r, &p);
                    }
                    input.hover = input
                        .hits
                        .iter()
                        .find(|(_, a)| matches!(a, Action::Pin(_) | Action::Detail(_)))
                        .map(|h| h.1.clone());
                    show(&mut r, &mut p, &mut input, game);
                }
                save(&format!("{label}-{scale}-{opacity}"), &r, &p);
                if label == "overview" || label == "grid-academy" {
                    input.hover = None;
                    p.query = if label == "overview" { "Kayle" } else { "Forge" }.into();
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("{label}-search-{scale}-{opacity}"), &r, &p);
                    p.query.clear();
                    show(&mut r, &mut p, &mut input, game);
                }
                if label.starts_with("grid-") {
                    let source = p.aug_source.unwrap();
                    let count = p.augments.iter().filter(|a| a.provider == source && a.tier.is_some()).count();
                    let tiles = input.hits.iter().filter(|(_, a)| matches!(a, Action::Detail(_))).count();
                    println!("{height} {scale}% {label}: {tiles}/{count} visible");
                    assert_eq!(tiles == count, input.scroll_limit == 0);
                    input.hover = input.hits.iter().find(|(_, a)| matches!(a, Action::Detail(_))).map(|h| h.1.clone());
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("{label}-hover-{scale}-{opacity}"), &r, &p);
                    input.hover = None;
                    if input.scroll_limit > 0 {
                        p.scroll(999, input.scroll_limit);
                        show(&mut r, &mut p, &mut input, game);
                        save(&format!("{label}-end-{scale}-{opacity}"), &r, &p);
                    }
                }
                if matches!(label, "comps" | "augments") {
                    input.hover = Some(Action::Provider(Source::TftAcademy));
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("source-{label}-{scale}-{opacity}"), &r, &p);
                }
            }
            use stats::{Edit, Picker, View};
            p.act(Action::Open(Tab::Plan), None, false);
            show(&mut r, &mut p, &mut input, game);
            click(&r, &mut input, &mut p, game, Action::Open(Tab::Explorer));
            assert_eq!(p.tab, Tab::Explorer);
            p.act(Action::Explore(Edit::Reset), None, false);
            input.hover = None;
            show(&mut r, &mut p, &mut input, game);
            save(&format!("empty-{scale}-{opacity}"), &r, &p);
            let unit = "DA_Kayle19".to_owned();
            p.query = "kayle".into();
            show(&mut r, &mut p, &mut input, game);
            click(&r, &mut input, &mut p, game, Action::Explore(Edit::AddUnit(unit.clone(), Some(2))));
            assert_eq!(p.stats.question.units.first().map(|u| u.id.as_str()), Some(unit.as_str()));
            input.hover = None;
            show(&mut r, &mut p, &mut input, game);
            save(&format!("picked-{scale}-{opacity}"), &r, &p);
            for (edit, label) in [
                (Edit::View(View::Items), "explorer"),
                (Edit::View(View::Builds), "builds"),
                (Edit::View(View::Units), "units"),
                (Edit::View(View::Teams), "teams"),
                (Edit::Pick(Picker::Filter), "filter"),
                (Edit::Pick(Picker::ReplaceUnit(0)), "pick-unit"),
                (Edit::Pick(Picker::Item(0)), "pick-item"),
            ] {
                p.act(Action::Explore(edit), None, false);
                p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
                input.hover = None;
                show(&mut r, &mut p, &mut input, game);
                save(&format!("{label}-{scale}-{opacity}"), &r, &p);
                if label == "explorer" {
                    assert!(input.scroll_limit > 0);
                    input.hover = input.hits.iter().find(|(_, a)| matches!(a, Action::Explore(Edit::AddItems(..)))).map(|h| h.1.clone());
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("hover-{scale}-{opacity}"), &r, &p);
                    input.hover = None;
                    p.scroll(999, input.scroll_limit);
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("small-{scale}-{opacity}"), &r, &p);
                }
            }
            p.act(Action::Explore(Edit::View(View::Builds)), None, false);
            p.act(Action::Explore(Edit::AddItems(0, vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()])), None, false);
            p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
            show(&mut r, &mut p, &mut input, game);
            save(&format!("two-items-{scale}-{opacity}"), &r, &p);
            let exclude = input.hits.iter().find(|(_, a)| matches!(a, Action::Explore(Edit::Exclude(stats::Exclusion::Item(..))))).unwrap().1.clone();
            click(&r, &mut input, &mut p, game, exclude);
            p.stats.result = None;
            show(&mut r, &mut p, &mut input, game);
            save(&format!("loading-{scale}-{opacity}"), &r, &p);
            use crate::tft::explorer::Failure;
            for (failure, label) in [
                (Failure::Offline, "offline"), (Failure::Refused, "refused"),
                (Failure::Changed, "changed"), (Failure::Invalid, "invalid"),
                (Failure::Cancelled, "cancelled"),
            ] {
                p.stats.result = Some(Err(failure));
                show(&mut r, &mut p, &mut input, game);
                save(&format!("{label}-{scale}-{opacity}"), &r, &p);
            }
            p.stats.result = Some(Ok(stats::Report {
                games: 0, avg: 0., ranks_used: None, fetched_at: 0, stale: false, rows: vec![],
                places: [0; 8],
            }));
            show(&mut r, &mut p, &mut input, game);
            save(&format!("no-results-{scale}-{opacity}"), &r, &p);
            click(&r, &mut input, &mut p, game, Action::Explore(Edit::Undo));
            assert!(p.stats.question.exclusions.is_empty());
            p.act(Action::Open(Tab::Items), None, false);
            p.act(Action::Recipes(true), None, false);
            show(&mut r, &mut p, &mut input, game);
            p.act(Action::Open(Tab::Tools), None, false);
            input.hover = None;
            show(&mut r, &mut p, &mut input, game);
            save(&format!("tools-{scale}-{opacity}"), &r, &p);
            p.scroll(999, input.scroll_limit);
            show(&mut r, &mut p, &mut input, game);
            save(&format!("tools-loot-{scale}-{opacity}"), &r, &p);
            for (i, sheet) in tools::DATA.sheets.iter().enumerate() {
                p.act(Action::Tool(tools::Edit::Open(Some(i))), None, false);
                show(&mut r, &mut p, &mut input, game);
                if opacity == 100 {
                    save(&format!("sheet-{}-{scale}", sheet.id), &r, &p);
                }
                if sheet.id == "player-damage" {
                    input.hover = Some(Action::Credits);
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("credit-{scale}-{opacity}"), &r, &p);
                    input.hover = None;
                }
                if sheet.id == "shop" {
                    click(&r, &mut input, &mut p, game, Action::Tool(tools::Edit::Calculator(true)));
                    if let Some(unit) = p.units.iter().find(|u| u.api_name == "DA_Kayle19") {
                        p.tools.edit(tools::Edit::Unit(unit.api_name.clone()));
                    }
                    p.tools.inputs = [8, 3, 46];
                    show(&mut r, &mut p, &mut input, game);
                    save(&format!("roll-{scale}-{opacity}"), &r, &p);
                }
                if sheet.id == "augment-odds" {
                    click(&r, &mut input, &mut p, game, Action::Tool(tools::Edit::Odds(0, 1)));
                    show(&mut r, &mut p, &mut input, game);
                    p.tools.edit(tools::Edit::Odds(0, 0));
                    p.tools.edit(tools::Edit::Odds(1, 1));
                }
            }
            p.comp_source = None;
            p.aug_source = None;
        }
        // Dragged away from its side, with a card, then before any icon has loaded.
        for (position, overview, label) in [
            ([7_500, 2_000], false, "moved"),
            ([2_500, 1_000], true, "moved-overview"),
        ] {
            p.settings.position = Some(position);
            p.act(Action::Open(Tab::Comps), None, false);
            p.act(Action::Overview(overview), None, false);
            input.hover = None;
            show(&mut r, &mut p, &mut input, game);
            input.hover = input
                .hits
                .iter()
                .find(|(_, a)| matches!(a, Action::Pin(_)))
                .map(|h| h.1.clone());
            show(&mut r, &mut p, &mut input, game);
            save(label, &r, &p);
        }
        input.hover = None;
        p.act(Action::Overview(false), None, false);
        p.settings.position = None;
        let icons = std::mem::take(&mut p.icons);
        p.act(Action::Open(Tab::Augments), None, false);
        show(&mut r, &mut p, &mut input, game);
        save("cold", &r, &p);
        p.icons = icons;
        p.act(Action::Open(Tab::Comps), None, false);
        show(&mut r, &mut p, &mut input, game);
        click(&r, &mut input, &mut p, game, Action::Overview(true));
        show(&mut r, &mut p, &mut input, game);
        let pin = input
            .hits
            .iter()
            .find_map(|(_, a)| match a {
                Action::Pin(id) => Some(id.clone()),
                _ => None,
            })
            .unwrap();
        click(&r, &mut input, &mut p, game, Action::Pin(pin.clone()));
        assert_eq!(p.tab, Tab::Plan);
        p.pin = crate::tft::tft_pinned_comp_get().unwrap();
        assert_eq!(p.pin.as_ref(), Some(&pin));
        p.act(Action::Open(Tab::Comps), None, false);
        input.hover = None;
        show(&mut r, &mut p, &mut input, game);
        save("pinned-100", &r, &p);
        p.act(Action::Overview(false), None, false);
        p.act(Action::Open(Tab::Plan), None, false);
        let (tx, rx) = mpsc::channel();
        runtime.block_on(data::guide(tx, pin));
        p.receive(rx.recv().unwrap());
        assert!(!p.units.is_empty());
        show(&mut r, &mut p, &mut input, game);
        click(&r, &mut input, &mut p, game, Action::Clear);
        click(&r, &mut input, &mut p, game, Action::Clear);
        assert!(crate::tft::tft_pinned_comp_get().unwrap().is_none());
        let start = Instant::now();
        let cpu = crate::overlay::probe::cpu_ms();
        let mut redraws = 0;
        let owner = std::process::id();
        let mut window = GameWindow {
            verified: Some((bg.hwnd, owner)),
            rejected: None,
            ended: false,
        };
        assert!(window.active(r.hwnd).is_none());
        for _ in 0..500 {
            assert!(window.active(bg.hwnd).is_some());
            std::thread::sleep(Duration::from_millis(20));
            if input.poll(r.hwnd, &mut p, game) {
                show(&mut r, &mut p, &mut input, game);
                redraws += 1;
            }
        }
        println!(
            "{height}: {:.2} ms CPU in {:.3}s, {redraws} redraws",
            crate::overlay::probe::cpu_ms() - cpu,
            start.elapsed().as_secs_f64()
        );
        let hwnd = bg.hwnd;
        drop(bg);
        assert_eq!(unsafe { IsWindow(hwnd) }, 0);
        assert!(window.active(hwnd).is_none());
        assert!(window.verified.is_none());
        r.hide();
        assert_eq!(unsafe { IsWindowVisible(r.hwnd) }, 0);
    }
}

#[test]
fn search_only_edits_after_activation() {
    let mut p = Panel::default();
    let mut input = Input::default();
    input.key(&mut p, 65);
    assert!(p.query.is_empty());
    p.act(Action::Search, None, false);
    for k in [65, 66, 8, 27, 67] {
        input.key(&mut p, k);
    }
    assert_eq!(p.query, "a");
    assert!(!p.search);
}

#[test]
fn late_pin_response_cannot_overwrite_a_newer_plan() {
    let mut p = Panel::default();
    p.pin = Some("new".into());
    p.act(Action::Add("a".into()), Some(3), false);
    p.receive(data::Update::Guide("old".into(), None));
    assert_eq!(p.at(3).unwrap().api_name, "a");
    p.receive(data::Update::Guide("new".into(), None));
    assert_eq!(p.at(3).unwrap().api_name, "a");
}

#[test]
fn dragging_tracks_cursor_and_previews_actual_drop() {
    let mut p = Panel::default();
    p.act(Action::Add("a".into()), Some(3), false);
    let mut input = Input::default();
    input.origin = (100, 100);
    input.pressed = Some(Action::Add("b".into()));
    input.hover = Some(Action::Cell(3));
    assert!(!input.move_drag(&p, 102, 100));
    assert!(input.move_drag(&p, 117, 129));
    let drag = input.drag.as_ref().unwrap();
    assert_eq!((drag.x, drag.y), (117, 129));
    let predicted = drag.target.unwrap();
    assert_ne!(predicted, 3);
    p.act(input.pressed.take().unwrap(), Some(3), false);
    assert_eq!(p.at(predicted).unwrap().api_name, "b");
    assert!(input.move_drag(&p, 117, 129));
    assert!(input.drag.is_none());
    input.pressed = Some(Action::Cell(3));
    input.hover = Some(Action::Cell(17));
    assert!(input.move_drag(&p, 140, 130));
    assert_eq!(input.drag.as_ref().unwrap().target, Some(17));
}

const GAME: Bounds = Bounds {
    x: -1920,
    y: 40,
    width: 1920,
    height: 1080,
};

#[test]
fn work_area_constrains_both_docks_on_each_monitor() {
    let mut p = Panel::default();
    p.folded = false;
    for game in [GAME, Bounds { x: 0, y: -320, ..GAME }] {
        let work = Bounds { x: game.x + 60, y: game.y + 64, width: game.width - 120, height: game.height - 96 };
        for side in [TftSide::Left, TftSide::Right] {
            p.settings.side = side;
            let l = layout_on(game, &p, |x, y| {
                assert!((game.x..game.x + game.width).contains(&x));
                assert!((game.y..game.y + game.height).contains(&y));
                Some(work)
            });
            assert_eq!(l.offset, if side == TftSide::Left { 0 } else { CARD });
            let b = l.window;
            assert!(b.x >= work.x && b.x + b.width <= work.x + work.width);
            assert!(b.y >= work.y && b.y + b.height <= work.y + work.height);
        }
    }
}

#[test]
fn item_row_pixel_boundaries_match_drawing_at_scale_80() {
    use crate::tft::model::ItemTier;
    let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
    let mut p = Panel::default();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 80, ..Default::default() });
    let items: serde_json::Map<String, serde_json::Value> = (0..20)
        .map(|i| (format!("i{i}"), serde_json::json!({"name": format!("Item {i}")})))
        .collect();
    p.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {"set": 19, "champions": {}, "items": items, "traits": {}, "augments": {}, "wisps": {}},
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
    })).unwrap());
    p.items = (0..20).map(|i| ItemTier {
        item_api_name: format!("i{i}"),
        category: "craftables".into(),
        tier: "S".into(),
        provider: Source::TftAcademy,
        source_url: String::new(),
    }).collect();
    p.act(Action::Open(Tab::Items), None, false);
    p.act(Action::Recipes(false), None, false);
    let _running = Renderer::create(false).unwrap();
    for offset in [0usize, 3] {
        p.offsets[Tab::Items as usize] = offset;
        let l = layout(game, &p);
        assert!(l.scale < 1.0);
        let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: l.scale,
            offset: l.offset,
            gutter: l.gutter,
            height: l.height,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        canvas.draw().unwrap();
        let mut input = Input::default();
        input.hits = canvas.hits;
        let click = |px: i32, py: i32| -> Option<Action> {
            let x = hit_coord(px, l.scale) - l.offset;
            let y = hit_coord(py, l.scale);
            input.hit_index(x, y).map(|i| input.hits[i].1.clone())
        };
        let px = ((100 + l.offset) as f32 * l.scale).round() as i32;
        for j in 1..4 {
            let edge = (((172 + j * 44) as f32) * l.scale).round() as i32;
            assert_eq!(click(px, edge), Some(Action::Detail(format!("i{}", offset + j))), "offset {offset}, boundary {j}");
            assert_eq!(click(px, edge - 1), Some(Action::Detail(format!("i{}", offset + j - 1))), "offset {offset}, above {j}");
        }
    }
}

#[test]
fn repeated_actions_anchor_to_the_hit_row() {
    let mut input = Input::default();
    for y in [20, 200] { input.hits.push(([10,y,40,30], Action::Detail("item".into()))); }
    assert_eq!(input.hit_index(12, 210), Some(1));
    assert_eq!(input.hit_index(12, 25), Some(0));
}

#[test]
fn moved_panel_stays_in_the_game_and_above_the_shop() {
    let mut p = Panel::default();
    for (tab, overview) in [(Tab::Plan, false), (Tab::Comps, true)] {
        (p.tab, p.overview) = (tab, overview);
        for folded in [false, true] {
            p.folded = folded;
            for spot in [[0, 0], [10_000, 10_000], [0, 10_000], [5_000, 9_000]] {
                p.settings.position = Some(spot);
                let l = layout(GAME, &p);
                let b = l.window;
                assert!(b.x >= GAME.x - 1 && b.x + b.width <= GAME.x + GAME.width + 1);
                let floor = if folded { 100 } else { 85 };
                assert!(b.y >= GAME.y && b.y + b.height <= GAME.y + GAME.height * floor / 100);
                assert!(folded || l.gutter > 0);
            }
        }
    }
    // Cards open on the side with room. The setting only picks the start.
    (p.tab, p.folded) = (Tab::Plan, false);
    p.settings.position = Some([100, 400]);
    assert_eq!(
        (layout(GAME, &p).offset, layout(GAME, &p).gutter),
        (0, CARD)
    );
    p.settings.position = Some([9_000, 400]);
    assert_eq!(layout(GAME, &p).offset, CARD);
    p.settings.position = None;
    let left = layout(GAME, &p);
    p.settings.side = TftSide::Right;
    let right = layout(GAME, &p);
    assert_eq!((left.offset, right.offset), (0, CARD));
    assert_eq!(left.x - GAME.x, 14);
    assert_eq!(right.x, -14 - WIDTH);
}

#[test]
fn dragging_the_bar_moves_and_a_double_click_resets() {
    let mut p = Panel::default();
    let mut input = Input::default();
    let start = layout(GAME, &p);
    let panel = (start.x, start.y);
    let from = (panel.0 + 60, panel.1 + 20);
    assert!(!input.press_bar(&mut p, 1_000, from, panel));
    assert!(!input.move_panel(&mut p, GAME, (from.0 + 2, from.1)));
    assert_eq!(p.settings.position, None);
    assert!(input.move_panel(&mut p, GAME, (from.0 + 300, from.1 + 10)));
    let moved = layout(GAME, &p);
    assert!((moved.x - start.x - 300).abs() <= 1 && (moved.y - start.y - 10).abs() <= 1);
    // The same part of the window at another resolution.
    let large = layout(
        Bounds {
            x: 0,
            y: 0,
            width: 2560,
            height: 1440,
        },
        &p,
    );
    assert!((large.x * 3 - (moved.x - GAME.x) * 4).abs() <= 4);
    // Past an edge the saved spot is the visible one.
    assert!(input.move_panel(&mut p, GAME, (from.0 - 5_000, from.1 - 5_000)));
    assert_eq!(p.settings.position, Some([0, 0]));
    input.moving = None;
    // A press after a drag is not a double-click. Two still ones are.
    assert!(!input.press_bar(&mut p, 1_050, from, panel));
    assert!(input.press_bar(&mut p, 1_100, from, panel));
    assert_eq!(p.settings.position, None);
}

#[test]
fn r19a_brand_socket_click_toggles_puck_and_drag_moves_without_toggling() {
    let mut p = Panel::default();
    let mut input = Input::default();
    p.folded = false;
    p.tab = Tab::Comps;

    // 1. Click (< 4px) on bar brand socket collapses to puck, keeping open tab state.
    let start = layout(GAME, &p);
    let from = (start.x + 20, start.y + 20);
    input.press_socket(from, (start.x, start.y));
    assert!(!input.move_panel(&mut p, GAME, (from.0 + 3, from.1 + 2)));
    assert_eq!(input.finish_move(&mut p, (from.0 + 3, from.1 + 2)), (false, true));
    assert!(p.minimized);
    assert!(!p.folded);
    assert_eq!(p.tab, Tab::Comps);
    assert_eq!(p.settings.position, None);

    // 2. Idle puck shrinks window & hit region to 36x36; hover widens hit region to 52x36.
    let idle = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    assert_eq!((idle.window.width, idle.window.height), (PUCK_IDLE, PUCK_HEIGHT));
    assert_eq!((idle.hit_w, idle.hit_h), (PUCK_IDLE, PUCK_HEIGHT));
    input.hover = Some(Action::ToggleMini);
    assert!(input.puck_expanded(&p));
    let hovered = layout_on_mode(GAME, &p, input.puck_expanded(&p), |_, _| Some(GAME));
    assert_eq!((hovered.hit_w, hovered.hit_h), (PUCK_HOVER, PUCK_HEIGHT));
    assert!(hovered.window.height > PUCK_HEIGHT);

    // 3. Drag (>= 4px) on puck moves without restoring.
    let puck_origin = (idle.x + 18, idle.y + 18);
    input.press_socket(puck_origin, (idle.x, idle.y));
    assert!(input.move_panel(&mut p, GAME, (puck_origin.0 + 120, puck_origin.1 + 40)));
    assert_eq!(
        input.finish_move(&mut p, (puck_origin.0 + 120, puck_origin.1 + 40)),
        (true, false)
    );
    assert!(p.minimized);
    assert!(p.settings.position.is_some());

    // 4. Click (< 4px) on puck restores exact previous open panel + tab.
    let moved = layout(GAME, &p);
    input.press_socket((moved.x + 18, moved.y + 18), (moved.x, moved.y));
    assert_eq!(
        input.finish_move(&mut p, (moved.x + 20, moved.y + 19)),
        (false, true)
    );
    assert!(!p.minimized);
    assert!(!p.folded);
    assert_eq!(p.tab, Tab::Comps);

    // 5. Drag (>= 4px) on bar brand socket moves bar without collapsing.
    let before_drag = p.settings.position;
    let bar = layout(GAME, &p);
    input.press_socket((bar.x + 20, bar.y + 20), (bar.x, bar.y));
    assert!(input.move_panel(&mut p, GAME, (bar.x + 100, bar.y + 40)));
    assert_eq!(
        input.finish_move(&mut p, (bar.x + 100, bar.y + 40)),
        (true, false)
    );
    assert!(!p.minimized);
    assert_ne!(p.settings.position, before_drag);

    // 6. Folded bar -> puck -> restores exact folded bar + tab.
    p.folded = true;
    p.tab = Tab::Items;
    p.act(Action::ToggleMini, None, false);
    assert!(p.minimized);
    p.act(Action::ToggleMini, None, false);
    assert!(!p.minimized);
    assert!(p.folded);
    assert_eq!(p.tab, Tab::Items);

    // 7. Paint verifies brand socket & puck hit targets on GDI surface.
    let bar_layout = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    let mut bar_surface = Surface::new(bar_layout.window.width, bar_layout.window.height).unwrap();
    bar_surface.tft_text = Some(Type::new().unwrap());
    paint_panel(paint::Target::Gdi(&bar_surface), &p, &mut input, &bar_layout).unwrap();
    assert_eq!(input.hit_index(20, 20).map(|i| &input.hits[i].1), Some(&Action::ToggleMini));

    p.minimized = true;
    let puck_layout = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    let mut puck_surface = Surface::new(puck_layout.window.width, puck_layout.window.height).unwrap();
    puck_surface.tft_text = Some(Type::new().unwrap());
    input.hover = None;
    paint_panel(paint::Target::Gdi(&puck_surface), &p, &mut input, &puck_layout).unwrap();
    assert_eq!(input.hit_index(18, 18).map(|i| &input.hits[i].1), Some(&Action::ToggleMini));

    input.hover = Some(Action::ToggleMini);
    let hover_layout = layout_on_mode(GAME, &p, true, |_, _| Some(GAME));
    let mut hover_surface = Surface::new(hover_layout.window.width, hover_layout.window.height).unwrap();
    hover_surface.tft_text = Some(Type::new().unwrap());
    paint_panel(paint::Target::Gdi(&hover_surface), &p, &mut input, &hover_layout).unwrap();
    assert_eq!(input.hit_index(40, 18).map(|i| &input.hits[i].1), Some(&Action::ToggleMini));
    assert_eq!(input.hit_index(40, PUCK_HEIGHT + 10), None);
}

#[test]
fn folded_overlay_shows_the_whole_strip_and_acts_only_on_controls() {
    let mut p = Panel::default();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    p.folded = true;
    p.units.clear();
    // GDI surfaces need GDI+ started, which the renderer does.
    let _running = Renderer::create(false).unwrap();
    let layout_and_hits = |p: &Panel| {
        let l = layout_on_mode(GAME, p, false, |_, _| Some(GAME));
        let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        let mut input = Input::default();
        paint_panel(paint::Target::Gdi(&surface), p, &mut input, &l).unwrap();
        let region = hit_region(&l, input.flyout.as_ref());
        (std::mem::take(&mut input.hits), region, l)
    };

    fn px(l: &Layout, x: i32) -> i32 { ((x + l.offset) as f32 * l.scale).round() as i32 }
    fn py(l: &Layout, y: i32) -> i32 { (y as f32 * l.scale).round() as i32 }
    let (hits, region, l) = layout_and_hits(&p);
    let button = hits
        .iter()
        // Skip the tab bar's own Planner tab (top 40 px).
        .find(|(b, a)| *a == Action::Open(Tab::Plan) && b[1] >= 40)
        .map(|(b, _)| *b)
        .expect("folded Open planner button");
    assert!(button[2] < WIDTH / 2, "button must be sized to its label: {button:?}");
    let bx = button[0] + button[2] / 2;
    let by = button[1] + button[3] / 2;
    assert!(region_contains(&region, px(&l, bx), py(&l, by)), "button center is in the folded region");
    assert!(window_region(&p, region.clone()).is_some(), "folded uses a window region");
    for (x, y) in [(300, 64), (230, 80), (380, 80), (250, 55)] {
        assert!(region_contains(&region, px(&l, x), py(&l, y)), "the strip is torn at ({x},{y})");
        assert!(!hits.iter().any(|(b, _)| in_box(b, x, y)), "folded gap at ({x},{y}) must not act");
    }
    // Drag bar, brand socket, shortcut chip and shrink-to-puck button keep working.
    assert!(region_contains(&region, px(&l, 200), py(&l, 20)));
    assert!(region_contains(&region, px(&l, 20), py(&l, 20)));
    assert!(region_contains(&region, px(&l, 350), py(&l, 64)), "shortcut chip stays in the folded region");
    assert!(region_contains(&region, px(&l, 405), py(&l, 64)));

    // The pinned folded bar acts on its unit and carousel items, not the gaps.
    p.units.push(crate::tft::model::Unit {
        api_name: "DA_Viego19".into(),
        items: vec![],
        stars: None,
        board_index: None,
    });
    let (hits, region, l) = layout_and_hits(&p);
    let unit = hits
        .iter()
        // Skip the tab bar's own Planner tab (top 40 px).
        .find(|(b, a)| *a == Action::Open(Tab::Plan) && b[1] >= 40)
        .map(|(b, _)| *b)
        .expect("pinned folded unit");
    assert!(unit[2] <= 42, "pinned fold must not register the whole strip: {unit:?}");
    let ux = unit[0] + unit[2] / 2;
    let uy = unit[1] + unit[3] / 2;
    assert!(region_contains(&region, px(&l, ux), py(&l, uy)));
    assert!(!hits.iter().any(|(b, _)| in_box(b, 300, 80)));
    // Stars sit above the unit's own box, so the box alone would cut them off.
    assert!(region_contains(&region, px(&l, unit[0] + unit[2] / 2), py(&l, unit[1] - 5)));
    assert!(region_contains(&region, px(&l, 300), py(&l, 80)));
}

#[test]
fn flyout_has_input_priority_and_bridges_the_trigger_gap() {
    let mut input = Input::default();
    input.hits = vec![
        ([10, 100, 180, 220], Action::Pin("a".into())),
        ([10, 100, 400, 320], Action::Pin("b".into())),
    ];
    let flyout = Flyout {
        trigger: [10, 100, 180, 220],
        rect: [196, 100, 320, 246],
        action: Action::Pin("a".into()),
        pass_through: false,
    };
    input.flyout = Some(flyout.clone());
    // Over the flyout, even where tile B is underneath, hover keeps the originating comp.
    assert_eq!(input.resolve_at(300, 150).1, Some(Action::Pin("a".into())));
    // Cross the narrow trigger-row gap between trigger and flyout.
    assert_eq!(input.resolve_at(193, 150).1, Some(Action::Pin("a".into())));
    // Below the trigger row the old full-height corridor would have swallowed tile B.
    assert_eq!(input.resolve_at(193, 330).1, Some(Action::Pin("b".into())));
    // Outside the flyout and gap, the underlying tile is still reachable.
    assert_eq!(input.resolve_at(20, 300).1, Some(Action::Pin("b".into())));
    // Clicks on the visible card are consumed; the gap never replays trigger A.
    let p = Panel::default();
    let l = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    let click_x = ((196 + l.offset + 10) as f32 * l.scale) as i32;
    let click_y = (110.0 * l.scale) as i32;
    assert_eq!(input.click_at(&l, click_x, click_y), (true, None));
    let gap_x = ((193 + l.offset) as f32 * l.scale) as i32;
    let gap_y = (150.0 * l.scale) as i32;
    assert_eq!(input.click_at(&l, gap_x, gap_y), (false, Some(Action::Pin("b".into()))));
    let region = hit_region(&l, Some(&flyout));
    let px = |n: i32| (n as f32 * l.scale).round() as i32;
    let py = |n: i32| (n as f32 * l.scale).round() as i32;
    assert!(region_contains(&region, px(l.offset + 480), py(150)), "flyout gutter is clickable");
    let panel = [px(l.offset), 0, px(l.offset + l.hit_w) - px(l.offset), py(l.hit_h)];
    let card = [px(l.offset + 196), py(100), px(l.offset + 516) - px(l.offset + 196), py(346) - py(100)];
    assert_eq!(window_region(&p, region), Some(vec![panel, card]));
    let closed = hit_region(&l, None);
    assert!(!region_contains(&closed, px(l.offset + 480), py(150)));
    assert_eq!(window_region(&p, closed), Some(vec![panel]));
}

#[test]
fn planner_pool_card_never_captures_hover_or_clicks() {
    let mut input = Input::default();
    input.hits = vec![
        ([13, 300, 40, 40], Action::Add("a".into())),
        ([93, 300, 40, 40], Action::Add("b".into())),
        ([333, 300, 40, 40], Action::Add("under".into())),
    ];
    let flyout = Flyout {
        trigger: [13, 300, 40, 40],
        rect: [432, 300, 320, 200],
        action: Action::Add("a".into()),
        pass_through: true,
    };
    // Without a gutter, a clamped card can still reach the first pool row.
    input.flyout = Some(Flyout { rect: [53, 130, 320, 200], ..flyout.clone() });
    // Over the card area, the champion beneath resolves to itself.
    assert_eq!(
        (input.resolve_at(350, 310).0, input.resolve_at(350, 310).1),
        (Some(2), Some(Action::Add("under".into())))
    );
    // A champion in the trigger row between trigger and card resolves to itself, not the trigger.
    assert_eq!(
        (input.resolve_at(100, 310).0, input.resolve_at(100, 310).1),
        (Some(1), Some(Action::Add("b".into())))
    );
    let p = Panel::default();
    let l = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    let at = |x: i32, y: i32| {
        (
            ((x + l.offset) as f32 * l.scale) as i32,
            (y as f32 * l.scale) as i32,
        )
    };
    // Clicks pass through to the champion in the gap row and to the one under the card.
    assert_eq!(input.click_at(&l, at(100, 310).0, at(100, 310).1), (false, Some(Action::Add("b".into()))));
    assert_eq!(input.click_at(&l, at(350, 310).0, at(350, 310).1), (false, Some(Action::Add("under".into()))));
    // The card still marks the gutter as part of the window region.
    let region = hit_region(&l, Some(&flyout));
    let px = |n: i32| (n as f32 * l.scale).round() as i32;
    let py = |n: i32| (n as f32 * l.scale).round() as i32;
    assert!(
        region_contains(&region, px(l.offset + 600), py(400)),
        "pass-through pool card in the gutter stays visible"
    );
}

#[test]
fn click_dispatch_uses_the_painted_layout_snapshot() {
    let mut input = Input::default();
    input.hits = vec![([100, 40, 80, 30], Action::Detail("x".into()))];
    let mut painted = layout_on_mode(GAME, &Panel::default(), false, |_, _| Some(GAME));
    painted.scale = 1.0;
    painted.offset = 0;
    let mut fresh = painted;
    fresh.scale = 2.0;
    assert_eq!(input.click_at(&painted, 140, 55), (false, Some(Action::Detail("x".into()))));
    assert_eq!(input.click_at(&fresh, 140, 55), (false, None), "a fresh layout would miss the painted control");

    let fake = std::ptr::null_mut::<std::ffi::c_void>();
    set_painted(fake, painted, vec![[100, 40, 80, 30]]);
    let snapshot = painted_for(fake).expect("painted snapshot");
    assert_eq!(snapshot.layout, painted);
    assert_eq!(input.click_at(&snapshot.layout, 140, 55), (false, Some(Action::Detail("x".into()))));
    clear_painted(fake);
    assert!(painted_for(fake).is_none());
}

const EXPLORER_FIXTURE_UNIT: &str = "DA_Kayle19";

#[test]
#[ignore = "Live MetaTFT: patch switch and Slayer Emblem + Viego screenshots. Needs SWAPPER_DATA_DIR."]
fn explorer_patch_live_probe() {
    use stats::{Edit, View};
    let root = std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch data folder");
    let dir = Path::new(&root).join("shots");
    std::fs::create_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let bg = backdrop(game);
    let mut r = Renderer::create_window(true, false, false).unwrap();
    let mut input = Input::default();
    p.configure(TftSettings { enabled: true, opacity: 100, ..Default::default() });
    p.act(Action::Open(Tab::Explorer), None, false);
    let mut save = |p: &mut Panel, label: &str| {
        let started = Instant::now();
        p.stats.sync(true);
        while p.stats.result.is_none() || p.stats.patches.is_empty() {
            assert!(started.elapsed() < Duration::from_secs(60), "no MetaTFT answer for {label}");
            std::thread::sleep(Duration::from_millis(100));
            p.stats.sync(true);
        }
        present(&mut r, p, &mut input, game).unwrap();
        let report = p.stats.result.as_ref().unwrap().as_ref().unwrap();
        let viego = report.rows.iter().find(|row| row.ids[0] == "DA_Viego19").map(|row| (row.games, row.avg));
        println!("{label}: patches={:?} games={} rows={} viego={viego:?}", p.stats.patches, report.games, report.rows.len());
        shot(&dir.join(format!("{label}.png")), game, &bg, &r, p);
    };
    p.act(Action::Explore(Edit::AddBoardItem("DA_Mosher19_Emblem".into())), None, false);
    save(&mut p, "holders-current");
    p.act(Action::Explore(Edit::View(View::Units)), None, false);
    p.query = "vieg".into();
    save(&mut p, "units-viego-current");
    let past = p.stats.patches[1].clone();
    p.act(Action::Explore(Edit::Patch(Some(past))), None, false);
    save(&mut p, "units-viego-previous");
    r.hide();
}

#[test]
#[ignore = "Live providers: comp search across a source switch. Needs SWAPPER_DATA_DIR."]
fn comp_search_live_probe() {
    let root = std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch data folder");
    let dir = Path::new(&root).join("shots");
    std::fs::create_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let bg = backdrop(game);
    let mut r = Renderer::create_window(true, false, false).unwrap();
    let mut input = Input::default();
    p.configure(TftSettings { enabled: true, opacity: 100, ..Default::default() });
    p.act(Action::Open(Tab::Comps), None, false);
    let mut save = |p: &mut Panel, label: &str| {
        present(&mut r, p, &mut input, game).unwrap();
        shot(&dir.join(format!("{label}.png")), game, &bg, &r, p);
    };
    p.act(Action::Provider(Source::LaCasita), None, false);
    p.query = "heartsteel".into();
    save(&mut p, "casita-heartsteel");
    p.act(Action::Provider(Source::Experimental), None, false);
    p.query = "heartsteel".into();
    save(&mut p, "experimental-heartsteel");
    p.act(Action::Provider(Source::LaCasita), None, false);
    assert_eq!(p.query, "heartsteel");
    save(&mut p, "casita-after-experimental");
    p.act(Action::Overview(true), None, false);
    save(&mut p, "casita-heartsteel-grid");
    r.hide();
}

#[test]
#[ignore = "Explorer stand-in probe saving screenshots at 1080p and 1440p"]
fn explorer_probe() {
    use stats::{Edit, Picker, View};
    let root = std::env::var_os("SWAPPER_DATA_DIR")
        .expect("Set SWAPPER_DATA_DIR to a scratch data folder");
    let dir = std::env::var_os("SWX_OUT_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| Path::new(&root).join("shots"));
    std::fs::create_dir_all(&dir).unwrap();
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    let guide = p
        .comps
        .iter()
        .find(|g| g.name == "Lucky Kayle")
        .or_else(|| p.comps.iter().find(|g| g.units.len() >= 7))
        .cloned();
    p.guide = guide;
    p.restore();

    let show = |r: &mut Renderer, p: &mut Panel, input: &mut Input, game: Bounds| {
        present(r, p, input, game).unwrap();
        assert!(r.surface.as_ref().unwrap().tft_text.is_some());
        let height = layout(game, p).height;
        let width = p.width();
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= width && y + h <= height,
                "clipped {action:?} at {x},{y} ({w}x{h}) in {width}x{height}"
            );
        }
    };

    for height in [1080, 1440] {
        let game = Bounds {
            x: -20000,
            y: -20000,
            width: height * 16 / 9,
            height,
        };
        let bg = backdrop(game);
        let mut r = Renderer::create_window(true, false, false).unwrap();
        let mut input = Input::default();
        p.configure(TftSettings {
            enabled: true,
            opacity: 100,
            ..Default::default()
        });
        let save = |label: &str, r: &Renderer, p: &Panel| {
            shot(&dir.join(format!("{height}-{label}.png")), game, &bg, r, p)
        };

        // 1. Start view: search bar only (no unit grid).
        p.act(Action::Open(Tab::Explorer), None, false);
        p.act(Action::Explore(Edit::Reset), None, false);
        p.query.clear();
        input.hover = None;
        show(&mut r, &mut p, &mut input, game);
        save("start-empty", &r, &p);

        // 1b. Start view with typed search matching units, traits & items.
        p.query = "j".into();
        show(&mut r, &mut p, &mut input, game);
        save("start-search", &r, &p);
        p.query.clear();

        // 2. Pick Kayle and capture Items view + Crest Hardware Dock open + hover.
        p.act(Action::Explore(Edit::AddUnit(EXPLORER_FIXTURE_UNIT.into(), Some(2))), None, false);
        p.act(Action::Explore(Edit::View(View::Items)), None, false);
        p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
        input.hover = None;
        show(&mut r, &mut p, &mut input, game);
        save("view-items", &r, &p);

        p.act(Action::Explore(Edit::Pick(Picker::Filter)), None, false);
        show(&mut r, &mut p, &mut input, game);
        save("rank-dock-open", &r, &p);

        input.hover = Some(Action::Explore(Edit::Rank(stats::Rank::MasterPlus)));
        show(&mut r, &mut p, &mut input, game);
        save("rank-dock-hover", &r, &p);
        input.hover = None;
        p.act(Action::Explore(Edit::Pick(Picker::Filter)), None, false);

        // 3. Multi-unit filter: 2 units each with their own star level and items.
        p.act(
            Action::Explore(Edit::AddItems(
                0,
                vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()],
            )),
            None,
            false,
        );
        p.act(Action::Explore(Edit::AddUnit("DA_Sona19".into(), Some(2))), None, false);
        p.act(
            Action::Explore(Edit::AddItems(1, vec!["DA_SpearOfShojin".into()])),
            None,
            false,
        );
        p.act(Action::Explore(Edit::Stars(1, Some(stats::Step::exact(3)))), None, false);
        p.act(Action::Explore(Edit::View(View::Items)), None, false);
        p.stats.result = Some(Ok(stats::fixture(&stats::Question::for_unit("DA_Kayle19", Some(2)))));
        show(&mut r, &mut p, &mut input, game);
        save("multi-unit-items-stars", &r, &p);

        // 4. Item picker with 2+ units showing the unit-target switcher ("On: Kayle | Sona").
        p.act(Action::Explore(Edit::Pick(Picker::Item(1))), None, false);
        show(&mut r, &mut p, &mut input, game);
        save("item-picker-unit-choice", &r, &p);
        p.act(Action::Explore(Edit::View(View::Builds)), None, false);

        r.hide();
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Release comparison with public provider data. Requires a scratch SWAPPER_DATA_DIR."]
fn compositor_probe() {
    use stats::{Edit, Picker, View};
    let root = std::path::PathBuf::from(std::env::var_os("SWAPPER_DATA_DIR").unwrap());
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    runtime.block_on(data::load(tx));
    for update in rx { p.receive(update); }
    drop(runtime);
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    p.act(Action::Open(Tab::Comps), None, false);
    p.comp_source = Some([Source::TftAcademy, Source::MetaTft, Source::TftHandbook, Source::LaCasita]
        .into_iter().max_by_key(|s| p.comps.iter().filter(|c| c.source == *s).count()).unwrap());
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    present(&mut r, &p, &mut input, game).unwrap();
    println!("icons={} comps={} source={:?} limit={} context5={}", p.icons.len(), p.comps.len(),
        p.comp_source, input.scroll_limit, r.gpu.as_ref().is_some_and(|g| g.svg()));
    assert!(input.scroll_limit > 0);
    // Exercise both list and sheet on a coloured rarity even when the feed starts with silver.
    let hover_augment = |r: &mut Renderer, p: &mut Panel, input: &mut Input, game| {
        loop {
            present(r, p, input, game).unwrap();
            let tiers = &p.catalog.as_ref().unwrap().augment_tiers;
            input.hover = input.hits.iter().find_map(|(_, a)| match a {
                Action::Detail(id) if matches!(tiers.get(id), Some(2 | 3)) => Some(a.clone()),
                _ => None,
            });
            if input.hover.is_some() || p.offsets[Tab::Augments as usize] >= input.scroll_limit { break; }
            p.scroll(4, input.scroll_limit);
        }
    };
    if let Ok(x) = std::env::var("SWX_STAND_X") {
        let game = Bounds { x: x.parse().unwrap(), y: 100, ..game };
        let area = Bounds { width: 820, height: 860, ..game };
        let _stand = stand_in_background(area, Some(&p));
        p.comp_source = Some(Source::TftAcademy);
        p.settings.opacity = 85;
        unsafe {
            let mut affinity = 0;
            assert_ne!(GetWindowDisplayAffinity(r.hwnd, &mut affinity), 0);
            assert_eq!(affinity, WDA_EXCLUDEFROMCAPTURE);
            r.hide();
            assert_ne!(SetWindowDisplayAffinity(r.hwnd, WDA_NONE), 0);
            for name in ["background", "comps", "augments"] {
                if name == "augments" {
                    p.act(Action::Open(Tab::Augments), None, false);
                    hover_augment(&mut r, &mut p, &mut input, game);
                }
                if name != "background" {
                    present(&mut r, &p, &mut input, game).unwrap();
                }
                for _ in 0..18 {
                    r.pump();
                    std::thread::sleep(Duration::from_millis(20));
                }
                windows_sys::Win32::Graphics::Dwm::DwmFlush();
                assert_ne!(GetForegroundWindow(), r.hwnd);
                let copy = Surface::new(area.width, area.height).unwrap();
                let dc = GetDC(null_mut());
                assert_ne!(BitBlt(copy.dc, 0, 0, area.width, area.height, dc, area.x, area.y, SRCCOPY | CAPTUREBLT), 0);
                ReleaseDC(null_mut(), dc);
                GdiFlush();
                let mut bytes = vec![0u8; (area.width * area.height * 4) as usize];
                assert_ne!(GetBitmapBits(copy.bitmap, bytes.len() as i32, bytes.as_mut_ptr().cast()), 0);
                for px in bytes.chunks_exact_mut(4) { px.swap(0, 2); px[3] = 255; }
                image::save_buffer(root.join(format!("stand-{name}.png")), &bytes,
                    area.width as u32, area.height as u32, image::ColorType::Rgba8).unwrap();
            }
            println!("nonactivating, frost={}", r.gpu.as_ref().is_some_and(|g| g.frost));
            assert_ne!(SetWindowDisplayAffinity(r.hwnd, affinity), 0);
        }
        return;
    }
    if std::env::var_os("SWX_BENCH").is_some() {
        for phase in ["idle", "scroll", "animate"] {
            if phase == "animate" { p.act(Action::Open(Tab::Explorer), None, false); }
            present(&mut r, &p, &mut input, game).unwrap();
            println!("phase {phase} pid={}", std::process::id());
            let start = Instant::now();
            let mut frames = 0;
            let mut next = 0;
            while start.elapsed().as_secs() < 22 {
                let ms = start.elapsed().as_millis();
                let mut dirty = input.poll(r.hwnd, &mut p, game);
                if phase != "idle" && ms >= next {
                    if phase == "scroll" {
                        let step = if (next / 100 / input.scroll_limit as u128) % 2 == 0 { 1 } else { -1 };
                        p.scroll(step, input.scroll_limit);
                        next += 100;
                    } else {
                        input.hover = (next % 1000 == 0).then_some(Action::Open(Tab::Comps));
                        next += 500;
                    }
                    dirty = true;
                }
                dirty |= r.gpu.as_ref().is_some_and(|g| g.animating());
                if dirty {
                    present(&mut r, &p, &mut input, game).unwrap();
                    frames += 1;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            println!("{phase} frames={frames}");
        }
        return;
    }
    let matte = std::env::var_os("SWX_MATTE").is_some();
    if matte {
        if let Some(g) = r.gpu.as_mut() { g.disable_backdrop(); }
        p.settings.opacity = 65;
    }
    for height in [1080, 1440] {
        let game = Bounds { width: height * 16 / 9, height, ..game };
        let scale = height;
        p.folded = false;
        p.act(Action::Open(Tab::Comps), None, false);
        p.act(Action::Explore(Edit::Reset), None, false);
        input.hover = None;
        let save = |r: &mut Renderer, view: &str, p: &Panel, input: &mut Input| {
            // A centered panel on a narrow board makes the hover card cover actual rows.
            let game = if view == "overlap" {
                Bounds { width: 800, ..game }
            } else { game };
            present(r, p, input, game).unwrap();
            std::thread::sleep(Duration::from_millis(150));
            present(r, p, input, game).unwrap();
            let b = layout(game, p).window;
            let backend = if r.gpu.is_some() { "d2d" } else { "gdi" };
            let mut pixels = if let Some(g) = &r.gpu {
                g.pixels().unwrap()
            } else {
                let mut bytes = vec![0; (b.width * b.height * 4) as usize];
                unsafe {
                    GdiFlush();
                    assert_ne!(GetBitmapBits(r.surface.as_ref().unwrap().bitmap, bytes.len() as i32, bytes.as_mut_ptr().cast()), 0);
                }
                bytes
            };
            // Use only our off-screen stand-in for the no-host-brush regression.
            let mut background = Vec::new();
            if matte && p.width() == WIDTH && !p.folded {
                let bg = stand_in_background(b, Some(p));
                background.resize(pixels.len(), 0u8);
                unsafe {
                    GdiFlush();
                    assert_ne!(GetBitmapBits(bg.surface.as_ref().unwrap().bitmap, background.len() as i32,
                        background.as_mut_ptr().cast()), 0);
                }
                if matches!(view, "hover" | "locked") {
                    let x = (550 * height / 1080) as usize;
                    let solid = pixels.chunks_exact(b.width as usize * 4).filter(|line| line[4*x+3] == 255).count();
                    assert!(solid >= (145 * height / 1080) as usize, "see-through {view}: {solid} opaque pixels");
                }
            }
            for (j, px) in pixels.chunks_exact_mut(4).enumerate() {
                px.swap(0, 2);
                for i in 0..3 {
                    let bg = background.get(4*j + 2-i).copied().unwrap_or([41, 51, 52][i]);
                    px[i] = px[i].saturating_add(((255 - px[3] as u16) * bg as u16 / 255) as u8);
                }
                px[3] = 255;
            }
            image::save_buffer(root.join(format!("{backend}-{scale}-{view}.png")), &pixels,
                b.width as u32, b.height as u32, image::ColorType::Rgba8).unwrap();
        };
        p.act(Action::Open(Tab::Plan), None, false);
        p.guide = p.comps.iter().filter(|g| g.units.len() <= 10)
            .max_by_key(|g| (g.name == "Vayne Graves", g.units.iter().filter(|u| u.items.len() >= 3).count().min(3),
                !g.carousel.is_empty(), !g.stage_tips.is_empty(), g.units.len() == 8)).cloned();
        p.restore();
        let guide = p.guide.take();
        p.restore();
        let c = p.catalog.as_ref().unwrap();
        let mut ids: Vec<_> = c.assets.champion_cards.iter()
            .filter(|(id, card)| c.shop_champion(id) && card.recommended.len() >= 3)
            .map(|(id, _)| id.clone()).collect();
        ids.sort_by_key(|id| c.assets.champion_costs[id]);
        assert!(ids.len() >= 28);
        for n in 0..10 {
            let id = ids[n * ids.len() / 10].clone();
            p.act(Action::Add(id), Some(n as u8), false);
            p.units[n].stars = Some(if n % 3 == 0 { 3 } else { 2 });
            assert_eq!(p.units[n].items.len(), 3);
            assert_eq!(p.units[n].board_index, Some(n as u8));
        }
        save(&mut r, "full-board", &p, &mut input);
        for u in &mut p.units { u.items.clear(); }
        save(&mut r, "no-items", &p, &mut input);
        p.guide = guide;
        p.restore();
        present(&mut r, &p, &mut input, game).unwrap();
        input.hover = input.hits.iter().find_map(|(_, a)| match a {
            Action::Detail(id) if p.catalog.as_ref().unwrap().trait_breakpoints.contains_key(id) => Some(a.clone()),
            _ => None,
        });
        save(&mut r, "trait", &p, &mut input);
        input.hover = p.units.first().and_then(|u| u.board_index).map(Action::Cell);
        save(&mut r, "placed", &p, &mut input);
        for (view, unit) in [("samira", "Samira"), ("qiyana", "Qiyana")] {
            let Some((id, _)) = p.catalog.as_ref().unwrap().assets.champions.iter()
                .find(|(_, a)| a.name == unit) else { continue };
            input.hover = Some(Action::Add(id.clone()));
            p.query = unit.into();
            p.offsets[Tab::Plan as usize] = p.search_offset();
            save(&mut r, view, &p, &mut input);
            assert!(input.hits.iter().any(|(_, a)| Some(a) == input.hover.as_ref()));
        }
        input.hover = None;
        p.query.clear();
        p.offsets[Tab::Plan as usize] = 0;
        save(&mut r, "planner", &p, &mut input);
        p.act(Action::Clear, None, false);
        save(&mut r, "confirm", &p, &mut input);
        let slot = input.hits.iter().rev().find_map(|(_,a)| match a {
            Action::ItemSlot(Some((cell,0))) => Some(*cell), _ => None,
        }).unwrap();
        p.act(Action::ItemSlot(Some((slot,0))), None, false);
        p.query = "emblem".into();
        save(&mut r, "planner-picker", &p, &mut input);
        let emblem = input.hits.iter().find_map(|(_,a)| match a {
            Action::Equip(Some(id)) if p.catalog.as_ref().unwrap().item_traits.contains_key(id) => Some(id.clone()), _ => None,
        }).unwrap();
        p.act(Action::Equip(Some(emblem.clone())), None, false);
        assert_eq!(p.at(slot).unwrap().items[0], emblem);
        save(&mut r, "equipped", &p, &mut input);
        p.restore();
        present(&mut r, &p, &mut input, game).unwrap();
        if input.hits.iter().any(|(_,a)| *a == Action::Cost(Some(7))) {
            p.cost = Some(7);
            save(&mut r, "seven", &p, &mut input);
            assert!(input.hits.iter().any(|(_,a)| matches!(a, Action::Add(_))));
            p.cost = None;
            present(&mut r, &p, &mut input, game).unwrap();
        }
        let pool = |input: &Input| input.hits.iter().filter_map(|(b, a)| {
            if let Action::Add(id) = a { Some((*b, id.clone())) } else { None }
        }).collect::<Vec<_>>();
        let first = pool(&input);
        assert_eq!(first.iter().take_while(|(b, _)| b[1] == first[0].0[1]).count(), 10);
        assert_eq!(first[0].0[2], 40);
        assert!(input.scroll_limit > 0);
        p.scroll(1, input.scroll_limit);
        save(&mut r, "pool-scroll", &p, &mut input);
        assert_eq!(pool(&input)[0].1, first[10].1);
        p.scroll(999, input.scroll_limit);
        present(&mut r, &p, &mut input, game).unwrap();
        let last = pool(&input).pop().unwrap().1;
        p.query = p.catalog.as_ref().unwrap().assets.champions[&last].name.clone();
        p.offsets[Tab::Plan as usize] = p.search_offset();
        present(&mut r, &p, &mut input, game).unwrap();
        assert!(pool(&input).iter().any(|(_, id)| id == &last));
        p.query.clear();
        click(&r, &mut input, &mut p, game, Action::Cost(Some(3)));
        save(&mut r, "cost", &p, &mut input);
        let costs = &p.catalog.as_ref().unwrap().assets.champion_costs;
        assert!(input.hits.iter().any(|(_, a)| matches!(a, Action::Add(_))));
        for (_, a) in &input.hits {
            if let Action::Add(id) = a { assert_eq!(costs[id], 3); }
        }
        click(&r, &mut input, &mut p, game, Action::Cost(None));
        p.folded = true;
        save(&mut r, "folded", &p, &mut input);
        p.units.clear();
        input.hover = Some(Action::Open(Tab::Comps));
        save(&mut r, "dock", &p, &mut input);
        input.hover = None;
        p.act(Action::Open(Tab::Comps), None, false);
        p.comp_source = Some(Source::TftAcademy);
        let both = |r: &mut Renderer, view: &str, p: &mut Panel, input: &mut Input| {
            let side = p.settings.side;
            for (dock, name) in [(TftSide::Left, "left"), (TftSide::Right, "right")] {
                p.settings.side = dock;
                save(r, &format!("{view}-{name}"), p, input);
            }
            p.settings.side = side;
        };
        input.hover = Some(Action::Provider(Source::LaCasita));
        both(&mut r, "provider", &mut p, &mut input);
        assert!(input.hits.iter().any(|(_,a)| Some(a) == input.hover.as_ref()));
        input.hover = None;
        save(&mut r, "comps", &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Overview(true));
        save(&mut r, "comps-wide", &p, &mut input);
        let tier = input.hits.iter().find_map(|(_, a)| match a {
            Action::Tier(Some(t)) => Some(t.clone()), _ => None,
        }).unwrap();
        click(&r, &mut input, &mut p, game, Action::Tier(Some(tier.clone())));
        save(&mut r, "comps-tier", &p, &mut input);
        assert!(input.hits.iter().all(|(_, a)| match a {
            Action::Pin(id) => p.comps.iter().any(|c| &c.id == id && c.tier.as_deref().unwrap_or("X") == tier),
            _ => true,
        }));
        click(&r, &mut input, &mut p, game, Action::Tier(None));
        present(&mut r, &p, &mut input, game).unwrap();
        click(&r, &mut input, &mut p, game, Action::Overview(false));
        present(&mut r, &p, &mut input, game).unwrap();
        input.hover = input.hits.iter().find(|(_, a)| matches!(a, Action::Pin(_))).map(|(_,a)| a.clone());
        assert!(input.hover.is_some());
        save(&mut r, "hover", &p, &mut input);
        both(&mut r, "hover", &mut p, &mut input);
        p.settings.position = Some([2300, 400]);
        save(&mut r, "overlap", &p, &mut input);
        p.settings.position = None;
        input.hover = None;
        present(&mut r, &p, &mut input, game).unwrap();
        let detail = input.hits.iter().find_map(|(_, a)| match a {
            Action::CompDetail(Some(id)) => Some(id.clone()), _ => None,
        }).unwrap();
        click(&r, &mut input, &mut p, game, Action::CompDetail(Some(detail.clone())));
        save(&mut r, "detail", &p, &mut input);
        p.load_pin(Some(detail.clone()));
        assert!(!p.units.is_empty());
        p.receive(data::Update::Guide(detail.clone(), None));
        assert!(!p.units.is_empty());
        save(&mut r, "pinned-detail", &p, &mut input);
        assert!(!input.hits.iter().any(|(_,a)| matches!(a, Action::Pin(_))));
        p.pin = None;
        present(&mut r, &p, &mut input, game).unwrap();
        input.hover = input.hits.iter().find_map(|(_,a)| match a {
            Action::Detail(id) if p.catalog.as_ref().unwrap().assets.augments.contains_key(id) => Some(a.clone()),
            _ => None,
        });
        save(&mut r, "guide-augment", &p, &mut input);
        input.hover = None;
        assert!(input.hits.iter().any(|(_, a)| a == &Action::Pin(detail.clone())));
        click(&r, &mut input, &mut p, game, Action::CompDetail(None));
        p.act(Action::Open(Tab::Items), None, false);
        p.act(Action::Recipes(true), None, false);
        p.component = Some("DA_Component_RecurveBow".into());
        save(&mut r, "recipes", &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Recipes(false));
        save(&mut r, "item-tiers", &p, &mut input);
        assert!(!input.hits.iter().any(|(_,a)| matches!(a, Action::Provider(_))));
        input.hover = input.hits.iter().find(|(_, a)| matches!(a, Action::Detail(_))).map(|(_,a)| a.clone());
        save(&mut r, "item-card", &p, &mut input);
        input.hover = None;
        p.act(Action::Open(Tab::Plan), None, false);
        let locked = p.catalog.as_ref().unwrap().assets.champion_cards.iter()
            .filter(|(id, card)| p.catalog.as_ref().unwrap().shop_champion(id) && card.unlock.is_some())
            .max_by_key(|(_, card)| card.unlock.as_deref().is_some_and(|s| s.contains("25000")))
            .map(|(id, _)| id.clone()).unwrap();
        p.query = p.catalog.as_ref().unwrap().assets.champions[&locked].name.clone();
        input.hover = Some(Action::Add(locked));
        save(&mut r, "locked", &p, &mut input);
        both(&mut r, "locked", &mut p, &mut input);
        assert!(input.hits.iter().any(|(_, a)| Some(a) == input.hover.as_ref()));
        input.hover = None;
        p.query.clear();
        p.act(Action::Open(Tab::Augments), None, false);
        save(&mut r, "augments", &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Overview(true));
        p.query = "Golden Egg".into();
        save(&mut r, "grid-search", &p, &mut input);
        p.query.clear();
        save(&mut r, "augments-wide", &p, &mut input);
        assert!(input.scroll_limit > 0);
        p.scroll(999, input.scroll_limit);
        save(&mut r, "augments-end", &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Kind(Some(2)));
        save(&mut r, "augments-gold", &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Kind(None));
        present(&mut r, &p, &mut input, game).unwrap();
        click(&r, &mut input, &mut p, game, Action::Overview(false));
        present(&mut r, &p, &mut input, game).unwrap();
        hover_augment(&mut r, &mut p, &mut input, game);
        assert!(input.hover.is_some());
        save(&mut r, "augment-hover", &p, &mut input);
        input.hover = None;
        click(&r, &mut input, &mut p, game, Action::Kind(Some(3)));
        present(&mut r, &p, &mut input, game).unwrap();
        input.hover = input.hits.iter().find_map(|(_, a)| matches!(a, Action::Detail(_)).then(|| a.clone()));
        save(&mut r, "prismatic", &p, &mut input);
        input.hover = None;
        p.act(Action::Open(Tab::Explorer), None, false);
        save(&mut r, "miso", &p, &mut input);
        p.query = "kay".into();
        p.search = true;
        save(&mut r, "search", &p, &mut input);
        let unit = EXPLORER_FIXTURE_UNIT.to_owned();
        p.act(Action::Explore(Edit::AddUnit(unit, Some(2))), None, false);
        p.act(Action::Explore(Edit::View(View::Items)), None, false);
        p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
        p.act(Action::Explore(Edit::Pick(Picker::Filter)), None, false);
        save(&mut r, "stats", &p, &mut input);
        input.hover = Some(Action::Open(Tab::Comps));
        save(&mut r, "rank-dock", &p, &mut input);
        input.hover = None;
        both(&mut r, "stats", &mut p, &mut input);
        assert!(input.hits.iter().any(|(_,a)| matches!(a, Action::Explore(Edit::Rank(_)))));
        assert!(!input.hits.iter().any(|(_,a)| matches!(a, Action::Explore(Edit::AddItems(..)))));
        p.act(Action::Explore(Edit::Pick(Picker::Filter)), None, false);
        p.stats.result.as_mut().unwrap().as_mut().unwrap().games = 164_810;
        save(&mut r, "results", &p, &mut input);
        let original = p.stats.question.clone();
        let scale_setting = p.settings.scale;
        p.settings.scale = 125;
        let q = &mut p.stats.question;
        let c = p.catalog.as_ref().unwrap();
        for id in c.assets.champions.keys().filter(|id| c.shop_champion(id) && **id != EXPLORER_FIXTURE_UNIT).take(10) {
            if q.units.len() < stats::MAX_UNITS {
                let mut unit = q.units[0].clone();
                unit.id = id.clone();
                q.units.push(unit);
            } else {
                q.exclusions.push(stats::Exclusion::Unit(stats::UnitTerm::new(id.clone(), None, false)));
            }
        }
        save(&mut r, "stack", &p, &mut input);
        assert!(input.hits.iter().filter(|(_,a)| matches!(a, Action::Explore(Edit::AddItems(0,_)))).count() >= 4);
        p.stats.picker = Some(Picker::Add);
        p.query = "sona".into();
        save(&mut r, "unit-cap", &p, &mut input);
        assert!(!input.hits.iter().any(|(_,a)| matches!(a, Action::Explore(Edit::AddUnit(..)))));
        p.stats.picker = None;
        p.query.clear();
        p.settings.scale = scale_setting;
        p.stats.question = original;
        present(&mut r, &p, &mut input, game).unwrap();
        assert!(input.hits.iter().any(|(_,a)| matches!(a, Action::Explore(Edit::AddItems(..)))));
        p.act(Action::Explore(Edit::Pick(Picker::Item(0))), None, false);
        p.query = "emblem".into();
        save(&mut r, "item-target", &p, &mut input);
        both(&mut r, "item-target", &mut p, &mut input);
        let emblem = input.hits.iter().find_map(|(_,a)| match a {
            Action::Explore(Edit::AddBoardItem(id)) => Some(id.clone()), _ => None,
        }).unwrap();
        click(&r, &mut input, &mut p, game, Action::Explore(Edit::Target(stats::ItemTarget::Unit(0))));
        assert_eq!(p.query, "emblem");
        present(&mut r, &p, &mut input, game).unwrap();
        assert!(input.hits.iter().any(|(_, a)| *a == Action::Explore(Edit::AddItems(0, vec![emblem.clone()]))));
        click(&r, &mut input, &mut p, game, Action::Explore(Edit::Target(stats::ItemTarget::Any)));
        present(&mut r, &p, &mut input, game).unwrap();
        click(&r, &mut input, &mut p, game, Action::Explore(Edit::AddBoardItem(emblem.clone())));
        assert_eq!(p.stats.question.board_items, [emblem]);
        save(&mut r, "board-emblem", &p, &mut input);
        p.act(Action::Explore(Edit::Undo), None, false);
        p.act(Action::Explore(Edit::Pick(Picker::Add)), None, false);
        p.query = "emblem".into();
        present(&mut r, &p, &mut input, game).unwrap();
        assert!(input.hits.iter().any(|(_,a)| matches!(a, Action::Explore(Edit::AddBoardItem(_)))));
        p.act(Action::Explore(Edit::View(View::Items)), None, false);
        p.query = "zzzzzz".into();
        save(&mut r, "empty", &p, &mut input);
        p.search = true;
        p.query = "radiant guinsoos rageblade".into();
        save(&mut r, "long-search", &p, &mut input);
        p.search = false;
        p.query.clear();
        p.stats.result = Some(Err(crate::tft::explorer::Failure::Offline));
        save(&mut r, "offline", &p, &mut input);
        p.stats.stop();
        p.act(Action::Explore(Edit::AddItems(0, vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()])), None, false);
        p.act(Action::Explore(Edit::AddUnit("DA_Zac19".into(), Some(2))), None, false);
        save(&mut r, "units", &p, &mut input);
        p.act(Action::Explore(Edit::View(View::Teams)), None, false);
        save(&mut r, "teams", &p, &mut input);
        p.act(Action::Open(Tab::Tools), None, false);
        if height == 1440 { assert!(p.tools.calculator); }
        p.act(Action::Tool(tools::Edit::Open(None)), None, false);
        present(&mut r, &p, &mut input, game).unwrap();
        p.scroll(999, input.scroll_limit);
        let i = tools::DATA.sheets.iter().position(|s| s.id == "eight-bit").unwrap();
        let open = Action::Tool(tools::Edit::Open(Some(i)));
        input.hover = Some(open.clone());
        save(&mut r, "tools", &p, &mut input);
        click(&r, &mut input, &mut p, game, open);
        input.hover = Some(Action::Credits);
        save(&mut r, "scores", &p, &mut input);
        input.hover = None;
        p.act(Action::Tool(tools::Edit::Open(None)), None, false);
        p.act(Action::Open(Tab::Tools), None, false);
        for id in ["encounters", "augment-odds", "cheat-code", "pve", "prismatic", "expected-unexpectedness"] {
            let i = tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
            p.act(Action::Tool(tools::Edit::Open(Some(i))), None, false);
            save(&mut r, id, &p, &mut input);
        }
        let shop = tools::DATA.sheets.iter().position(|s| s.id == "shop").unwrap();
        p.act(Action::Tool(tools::Edit::Open(Some(shop))), None, false);
        p.units.clear();
        p.act(Action::Tool(tools::Edit::Calculator(true)), None, false);
        save(&mut r, "empty-rolls", &p, &mut input);
        assert!(input.hits.iter().any(|(_,a)| *a == Action::Tool(tools::Edit::Level(11))));
        p.units = p.guide.as_ref().unwrap().units.clone();
        let mut prop = p.units[0].clone();
        prop.api_name = "TFT19_Maracas".into();
        p.tools.unit = Some(prop.api_name.clone());
        p.units.insert(0, prop);
        p.act(Action::Tool(tools::Edit::Calculator(true)), None, false);
        save(&mut r, "rolls", &p, &mut input);
        assert!(p.catalog.as_ref().unwrap().shop_champion(p.tools.unit.as_ref().unwrap()));
        assert!(input.hits.iter().all(|(_, a)| !matches!(a, Action::Tool(tools::Edit::Unit(id)) if id == "TFT19_Maracas")));
        p.act(Action::Open(Tab::Comps), None, false);
        let comps = std::mem::take(&mut p.comps);
        p.comps_loaded = false;
        save(&mut r, "loading", &p, &mut input);
        p.comps_loaded = true;
        p.comps = comps;
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Briefly foregrounds an isolated stand-in. Only posts messages to the probe."]
fn compositor_window() {
    unsafe {
        let game = Bounds { x: 60, y: 60, width: 900, height: 1080 };
        let class = wide("SwapperD2DStandIn");
        let instance = GetModuleHandleW(null());
        let wc = WNDCLASSW {
            lpfnWndProc: Some(DefWindowProcW),
            hInstance: instance,
            lpszClassName: class.as_ptr(),
            hbrBackground: GetStockObject(WHITE_BRUSH).cast(),
            ..Default::default()
        };
        assert_ne!(RegisterClassW(&wc), 0);
        let stand = CreateWindowExW(WS_EX_TOPMOST, class.as_ptr(), wide("TFT stand-in").as_ptr(),
            WS_POPUP | WS_VISIBLE, game.x, game.y, 840, 220, null_mut(), null_mut(), null_mut(), null());
        assert!(!stand.is_null());
        SetForegroundWindow(stand);
        let mut r = Renderer::create(true).unwrap();
        let mut p = Panel::default();
        p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
        p.act(Action::Open(Tab::Comps), None, false);
        let mut input = Input::default();
        present(&mut r, &p, &mut input, game).unwrap();
        let l = layout(game, &p);
        let settle = || {
            for _ in 0..15 {
                r.pump();
                std::thread::sleep(Duration::from_millis(10));
            }
            windows_sys::Win32::Graphics::Dwm::DwmFlush();
        };
        settle();
        let read = |x, y| {
            let dc = GetDC(null_mut());
            let pixel = GetPixel(dc, x, y);
            ReleaseDC(null_mut(), dc);
            pixel
        };
        let mut affinity = 0;
        assert_ne!(GetWindowDisplayAffinity(r.hwnd, &mut affinity), 0);
        let excluded = read(l.x + 5, l.y + 15);
        assert_ne!(SetWindowDisplayAffinity(r.hwnd, WDA_NONE), 0);
        settle();
        let visible = read(l.x + 5, l.y + 15);
        assert_ne!(SetWindowDisplayAffinity(r.hwnd, WDA_EXCLUDEFROMCAPTURE), 0);
        let gutter = POINT { x: l.x + WIDTH + 50, y: l.y + 15 };
        let body = POINT { x: l.x + 20, y: l.y + 15 };
        let hit = |pt: POINT| SendMessageW(r.hwnd, WM_NCHITTEST, 0, (pt.x | (pt.y << 16)) as isize);
        println!("dpi={} affinity={affinity:x} excluded={excluded:06x} visible={visible:06x} gutter={} body={} through={} client={}",
            GetDpiForWindow(r.hwnd), hit(gutter), hit(body), WindowFromPoint(gutter) == stand, WindowFromPoint(body) == r.hwnd);
        assert_eq!(WindowFromPoint(gutter), stand);
        assert_eq!(WindowFromPoint(body), r.hwnd);
        let foreground = GetForegroundWindow();
        assert_ne!(foreground, r.hwnd);
        assert!(!foreground.is_null());
        println!("stand-in foreground={} backdrop={}", foreground == stand, r.gpu.as_ref().is_some_and(|g| g.backdrop_active()));
        let start = Instant::now();
        let mut lost = Duration::ZERO;
        let mut last = start;
        let mut sample = || {
            let now = Instant::now();
            if GetForegroundWindow() != foreground { lost += now - last; }
            last = now;
        };
        assert_eq!(SendMessageW(r.hwnd, WM_MOUSEACTIVATE, stand as usize, 0), MA_NOACTIVATE as isize);
        click(&r, &mut input, &mut p, game, Action::Search);
        sample();
        assert!(p.search);
        assert!(input.keys.contains(&75));
        assert_ne!(PostMessageW(null_mut(), WM_HOTKEY, 75, (75 << 16) as isize), 0);
        input.poll(r.hwnd, &mut p, game);
        assert_eq!(p.query, "k", "active={} registered={} mouse={:?}", p.search, input.keys.len(),
            [GetAsyncKeyState(1), GetAsyncKeyState(2)]);
        input.release();
        sample();
        input.scroll_limit = 5;
        assert_ne!(PostMessageW(r.hwnd, WM_MOUSEWHEEL, (0xff88u32 << 16) as usize, 0), 0);
        input.poll(r.hwnd, &mut p, game);
        assert_eq!(p.offsets[Tab::Comps as usize], 1);
        sample();
        assert!(!input.press_bar(&mut p, 1, (body.x, body.y), (l.x, l.y)));
        SetCapture(r.hwnd);
        assert!(input.move_panel(&mut p, game, (body.x + 44, body.y)));
        let moved = layout(game, &p);
        assert_eq!(moved.x, l.x + 44);
        SetWindowPos(r.hwnd, null_mut(), moved.window.x, moved.window.y, 0, 0,
            SWP_NOACTIVATE | SWP_NOSIZE | SWP_NOZORDER);
        sample();
        ReleaseCapture();
        input.moving = None;
        for _ in 0..100 {
            std::thread::sleep(Duration::from_millis(1));
            sample();
        }
        println!("focus lost={lost:?} elapsed={:?}", start.elapsed());
        assert_eq!(lost, Duration::ZERO);
        assert_eq!(affinity, WDA_EXCLUDEFROMCAPTURE);
        assert_ne!(excluded, visible);

        drop(r);
        DestroyWindow(stand);
        UnregisterClassW(class.as_ptr(), instance);
    }
}

#[test]
fn search_selection_replace_and_delete() {
    let mut p = Panel::default();
    let mut input = Input::default();
    p.act(Action::Search, None, false);
    for k in [75, 65, 89, 76, 69] {
        input.key(&mut p, k);
    }
    assert_eq!(p.query, "kayle");
    assert!(!p.search_selected);

    // Ctrl+A selects all; Backspace clears entire selection.
    input.key(&mut p, KEY_CTRL_A);
    assert!(p.search_selected);
    input.key(&mut p, KEY_BACK);
    assert_eq!(p.query, "");
    assert!(!p.search_selected);

    // Ctrl+A on empty query stays unselected.
    input.key(&mut p, KEY_CTRL_A);
    assert!(!p.search_selected);

    // Delete does nothing when nothing is selected; clears when selected.
    for k in [83, 79, 78, 65] {
        input.key(&mut p, k);
    }
    input.key(&mut p, KEY_DELETE);
    assert_eq!(p.query, "sona");
    input.key(&mut p, KEY_CTRL_A);
    assert!(p.search_selected);
    input.key(&mut p, KEY_DELETE);
    assert_eq!(p.query, "");
    assert!(!p.search_selected);

    // Typing replaces selected text even at max query length.
    p.query = "a".repeat(QUERY_MAX);
    input.key(&mut p, KEY_CTRL_A);
    assert!(p.search_selected);
    input.key(&mut p, 90);
    assert_eq!(p.query, "z");
    assert!(!p.search_selected);

    // Escape ends editing, drops selection highlight, preserves query.
    input.key(&mut p, KEY_CTRL_A);
    assert!(p.search_selected);
    input.key(&mut p, KEY_ESC);
    assert!(!p.search);
    assert!(!p.search_selected);
    assert_eq!(p.query, "z");
}

#[test]
fn search_ctrl_backspace_deletes_prev_word() {
    let mut s = String::from("lucky kayle");
    delete_prev_word(&mut s);
    assert_eq!(s, "lucky ");
    delete_prev_word(&mut s);
    assert_eq!(s, "");
    delete_prev_word(&mut s);
    assert_eq!(s, "");

    let mut s = String::from("a  b   ");
    delete_prev_word(&mut s);
    assert_eq!(s, "a  ");
    delete_prev_word(&mut s);
    assert_eq!(s, "");

    let mut s = String::from("   ");
    delete_prev_word(&mut s);
    assert_eq!(s, "");

    let mut p = Panel::default();
    let mut input = Input::default();
    p.act(Action::Search, None, false);
    p.query = "lucky kayle".into();
    input.key(&mut p, KEY_CTRL_BACK);
    assert_eq!(p.query, "lucky ");
    input.key(&mut p, KEY_CTRL_A);
    input.key(&mut p, KEY_CTRL_BACK);
    assert_eq!(p.query, "");
    assert!(!p.search_selected);
}

#[test]
fn search_repeat_timing_state() {
    assert_eq!(
        RepeatRate::from_spi(0, 31),
        RepeatRate {
            delay: Duration::from_millis(250),
            interval: Duration::from_millis(33),
        }
    );
    assert_eq!(
        RepeatRate::from_spi(1, 0),
        RepeatRate {
            delay: Duration::from_millis(500),
            interval: Duration::from_millis(400),
        }
    );
    assert_eq!(
        RepeatRate::from_spi(3, 15),
        RepeatRate {
            delay: Duration::from_millis(1000),
            interval: Duration::from_millis(63),
        }
    );
    assert_eq!(
        RepeatRate::from_spi(99, 99),
        RepeatRate {
            delay: Duration::from_millis(1000),
            interval: Duration::from_millis(33),
        }
    );

    let rate = RepeatRate::from_spi(0, 31);
    let t0 = Instant::now();
    let mut p = Panel::default();
    let mut input = Input::default();
    p.act(Action::Search, None, false);
    p.query = "kayle".into();

    input.key_at(&mut p, KEY_BACK, t0, rate, || None);
    assert_eq!(p.query, "kayl");
    assert!(input.repeat.is_some());

    // Not yet past initial repeat delay.
    assert!(!input.tick_repeat(&mut p, t0 + Duration::from_millis(249), |vk| vk == KEY_BACK as i32));
    assert_eq!(p.query, "kayl");

    // Initial delay elapsed -> deletes 1 char.
    assert!(input.tick_repeat(&mut p, t0 + Duration::from_millis(250), |vk| vk == KEY_BACK as i32));
    assert_eq!(p.query, "kay");

    // Next repeat interval elapsed -> deletes 1 more char.
    assert!(input.tick_repeat(&mut p, t0 + Duration::from_millis(283), |vk| vk == KEY_BACK as i32));
    assert_eq!(p.query, "ka");

    // Releasing Backspace stops repeat immediately.
    assert!(!input.tick_repeat(&mut p, t0 + Duration::from_millis(500), |_| false));
    assert!(input.repeat.is_none());
    assert_eq!(p.query, "ka");

    // Ctrl+Backspace repeats while both Ctrl and Backspace are held, stops if Ctrl released.
    p.query = "one two three".into();
    input.key_at(&mut p, KEY_CTRL_BACK, t0, rate, || None);
    assert_eq!(p.query, "one two ");
    assert!(input.tick_repeat(
        &mut p,
        t0 + Duration::from_millis(250),
        |vk| vk == KEY_BACK as i32 || vk == VK_CONTROL as i32,
    ));
    assert_eq!(p.query, "one ");
    assert!(!input.tick_repeat(&mut p, t0 + Duration::from_millis(300), |vk| vk == KEY_BACK as i32));
    assert!(input.repeat.is_none());
    assert_eq!(p.query, "one ");

    // Holding Backspace until empty clears repeat state.
    p.query = "ab".into();
    input.key_at(&mut p, KEY_BACK, t0, rate, || None);
    assert_eq!(p.query, "a");
    assert!(input.tick_repeat(&mut p, t0 + Duration::from_millis(250), |vk| vk == KEY_BACK as i32));
    assert_eq!(p.query, "");
    assert!(input.repeat.is_none());
}

#[test]
fn search_paste_sanitizes_single_line_trimmed_and_capped() {
    assert_eq!(
        sanitize_paste("\n  Lucky\tKayle \r\nSecond line\x07", QUERY_MAX),
        "Lucky Kayle"
    );
    assert_eq!(sanitize_paste("   \r\n  ", QUERY_MAX), "");
    assert_eq!(sanitize_paste(&"x".repeat(50), QUERY_MAX).len(), QUERY_MAX);

    let mut p = Panel::default();
    let mut input = Input::default();
    let rate = RepeatRate::from_spi(0, 31);
    let now = Instant::now();
    p.act(Action::Search, None, false);
    p.query = "old".into();
    input.key_at(&mut p, KEY_CTRL_A, now, rate, || None);
    // Empty paste does not wipe selected text.
    input.key_at(&mut p, KEY_CTRL_V, now, rate, || Some("  \n ".into()));
    assert_eq!(p.query, "old");
    assert!(p.search_selected);
    // Non-empty paste replaces selected text and clears selection.
    input.key_at(&mut p, KEY_CTRL_V, now, rate, || Some("  Kayle\r\nExtra ".into()));
    assert_eq!(p.query, "Kayle");
    assert!(!p.search_selected);
    // Appends up to QUERY_MAX when not selected.
    input.key_at(&mut p, KEY_CTRL_V, now, rate, || Some("x".repeat(40)));
    assert_eq!(p.query.chars().count(), QUERY_MAX);
    assert!(p.query.starts_with("Kayle"));
}

#[test]
fn search_clear_action_resets_query_and_offset() {
    let mut p = Panel::default();
    p.act(Action::Open(Tab::Explorer), None, false);
    p.query = "kayle".into();
    p.search_selected = true;
    p.offsets[Tab::Explorer as usize] = 4;
    p.act(Action::ClearSearch, None, false);
    assert_eq!(p.query, "");
    assert!(!p.search_selected);
    assert_eq!(p.offsets[Tab::Explorer as usize], 0);
}

#[test]
fn comp_search_survives_a_source_switch() {
    let mut p = Panel::default();
    p.act(Action::Open(Tab::Comps), None, false);
    p.query = "heartsteel".into();
    p.offsets[Tab::Comps as usize] = 4;
    let switch = Action::Provider(Source::LaCasita);
    assert!(keeps_search(&p, &switch), "typing must carry on after the click");
    p.act(switch, None, false);
    assert_eq!((p.query.as_str(), p.comp_source), ("heartsteel", Some(Source::LaCasita)));
    assert_eq!(p.offsets[Tab::Comps as usize], 0);
    // Augments keeps its old behaviour.
    p.act(Action::Open(Tab::Augments), None, false);
    p.query = "gold".into();
    let switch = Action::Provider(Source::TftAcademy);
    assert!(!keeps_search(&p, &switch));
    p.act(switch, None, false);
    assert_eq!(p.query, "");
}

#[test]
#[ignore = "Isolated off-screen overlay input probe: hold-Backspace repeat, Ctrl+A + Backspace, 0 ms focus loss, selection screenshot"]
fn input_probe() {
    unsafe {
        let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
        let mut r = Renderer::create(true).unwrap();
        let mut p = Panel::default();
        p.configure(TftSettings {
            enabled: true,
            opacity: 100,
            side: TftSide::Left,
            scale: 100,
            ..Default::default()
        });
        p.act(Action::Open(Tab::Explorer), None, false);
        let mut input = Input::default();
        present(&mut r, &p, &mut input, game).unwrap();

        let hwnd = r.hwnd;
        let foreground = GetForegroundWindow();
        assert_ne!(foreground, hwnd);
        let start = Instant::now();
        let mut lost = Duration::ZERO;
        let mut last = start;
        let mut sample = || {
            let now = Instant::now();
            let cur = GetForegroundWindow();
            assert_ne!(cur, hwnd, "overlay stole focus");
            if !foreground.is_null() && cur != foreground {
                lost += now - last;
            }
            last = now;
        };
        assert_eq!(
            SendMessageW(hwnd, WM_MOUSEACTIVATE, foreground as usize, 0),
            MA_NOACTIVATE as isize
        );

        // Helper to click a control without reading live user mouse buttons.
        let click_at = |input: &mut Input, p: &mut Panel, a: Action| {
            let l = layout(game, p);
            let s = l.scale;
            let [x, y, w, h] = input
                .hits
                .iter()
                .rev()
                .find(|(_, act)| *act == a)
                .unwrap_or_else(|| panic!("Missing control {a:?}"))
                .0;
            let x = ((x + l.offset + w / 2) as f32 * s) as isize;
            let y = ((y + h / 2) as f32 * s) as isize;
            for msg in [WM_LBUTTONDOWN, WM_LBUTTONUP] {
                assert_ne!(PostMessageW(hwnd, msg, 0, x | (y << 16)), 0);
            }
            assert!(input.poll_with(hwnd, p, game, Instant::now(), |_| false));
        };

        // Activate search via click and confirm all edit hotkeys registered.
        click_at(&mut input, &mut p, Action::Search);
        sample();
        assert!(p.search);
        for id in [KEY_BACK, KEY_DELETE, KEY_CTRL_A, KEY_CTRL_BACK, KEY_CTRL_V] {
            assert!(input.keys.contains(&id), "missing hotkey {id:#x}");
        }

        // Type "lucky kayle" via WM_HOTKEY.
        let type_str = |input: &mut Input, p: &mut Panel, s: &str| {
            for b in s.bytes() {
                let vk = b.to_ascii_uppercase() as usize;
                assert_ne!(PostMessageW(null_mut(), WM_HOTKEY, vk, (vk << 16) as isize), 0);
            }
            assert!(input.poll_with(hwnd, p, game, Instant::now(), |_| false));
        };
        type_str(&mut input, &mut p, "lucky kayle");
        assert_eq!(p.query, "lucky kayle");
        sample();

        // Hold Backspace: initial WM_HOTKEY deletes 1 char, then poll_with repeats at system delay/rate.
        let rate = RepeatRate::system();
        let t0 = Instant::now();
        assert_ne!(PostMessageW(null_mut(), WM_HOTKEY, KEY_BACK as usize, (KEY_BACK << 16) as isize), 0);
        assert!(input.poll_with(hwnd, &mut p, game, t0, |vk| vk == KEY_BACK as i32));
        assert_eq!(p.query, "lucky kayl");
        assert!(input.repeat.is_some());
        let mut t = t0 + rate.delay;
        for expected in ["lucky kay", "lucky ka", "lucky k", "lucky "] {
            std::thread::sleep(Duration::from_millis(5));
            sample();
            assert!(input.poll_with(hwnd, &mut p, game, t, |vk| vk == KEY_BACK as i32));
            assert_eq!(p.query, expected);
            t += rate.interval;
        }
        assert!(!input.poll_with(hwnd, &mut p, game, t, |_| false));
        assert!(input.repeat.is_none());

        // Ctrl+Backspace deletes previous word.
        assert_ne!(
            PostMessageW(null_mut(), WM_HOTKEY, KEY_CTRL_BACK as usize, ((KEY_BACK << 16) | MOD_CONTROL) as isize),
            0
        );
        assert!(input.poll_with(hwnd, &mut p, game, Instant::now(), |_| false));
        assert_eq!(p.query, "");
        sample();

        // Type "kayle", Ctrl+A selects all, render & save screenshot under .research/overlay-input/.
        type_str(&mut input, &mut p, "kayle");
        assert_ne!(
            PostMessageW(null_mut(), WM_HOTKEY, KEY_CTRL_A as usize, ((65 << 16) | MOD_CONTROL) as isize),
            0
        );
        assert!(input.poll_with(hwnd, &mut p, game, Instant::now(), |_| false));
        assert!(p.search && p.search_selected);
        present(&mut r, &p, &mut input, game).unwrap();
        assert!(input.hits.iter().any(|(_, a)| *a == Action::ClearSearch));
        sample();

        let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join(".research")
            .join("overlay-input");
        std::fs::create_dir_all(&out_dir).unwrap();
        let b = layout(game, &p).window;
        let mut pixels = {
            #[cfg(feature = "d2d")]
            if let Some(g) = &r.gpu {
                g.pixels().unwrap()
            } else {
                let mut bytes = vec![0; (b.width * b.height * 4) as usize];
                GdiFlush();
                assert_ne!(
                    GetBitmapBits(r.surface.as_ref().unwrap().bitmap, bytes.len() as i32, bytes.as_mut_ptr().cast()),
                    0
                );
                bytes
            }
            #[cfg(not(feature = "d2d"))]
            {
                let mut bytes = vec![0; (b.width * b.height * 4) as usize];
                GdiFlush();
                assert_ne!(
                    GetBitmapBits(r.surface.as_ref().unwrap().bitmap, bytes.len() as i32, bytes.as_mut_ptr().cast()),
                    0
                );
                bytes
            }
        };
        for px in pixels.chunks_exact_mut(4) {
            px.swap(0, 2);
            for i in 0..3 {
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * [41, 51, 52][i] / 255) as u8);
            }
            px[3] = 255;
        }
        let shot_path = out_dir.join("explorer-selection.png");
        image::save_buffer(&shot_path, &pixels, b.width as u32, b.height as u32, image::ColorType::Rgba8).unwrap();

        // Ctrl+A + Backspace clears completely.
        assert_ne!(PostMessageW(null_mut(), WM_HOTKEY, KEY_BACK as usize, (KEY_BACK << 16) as isize), 0);
        assert!(input.poll_with(hwnd, &mut p, game, Instant::now(), |_| false));
        assert_eq!(p.query, "");
        assert!(!p.search_selected);
        sample();

        // Clear button (x) clears text and stays in edit mode when already editing.
        type_str(&mut input, &mut p, "sona");
        present(&mut r, &p, &mut input, game).unwrap();
        click_at(&mut input, &mut p, Action::ClearSearch);
        assert_eq!(p.query, "");
        assert!(p.search);
        sample();

        // Escape exits edit mode and releases all hotkeys.
        assert_ne!(PostMessageW(null_mut(), WM_HOTKEY, KEY_ESC as usize, (KEY_ESC << 16) as isize), 0);
        assert!(input.poll_with(hwnd, &mut p, game, Instant::now(), |_| false));
        assert!(!p.search);
        assert!(input.keys.is_empty());
        sample();

        println!(
            "input_probe ok: delay={:?} interval={:?} focus_lost={:?} shot={}",
            rate.delay,
            rate.interval,
            lost,
            shot_path.display()
        );
        assert_eq!(lost, Duration::ZERO);
        drop(r);
    }
}

#[test]
fn shift_and_punctuation_survive_a_hotkey_conflict() {
    let mut input = Input::default();
    let mut p = Panel::default();
    p.search = true;
    assert!(input.register_keys(&p, |id, _, _| id != 66));
    assert!(!input.keys.contains(&66));
    for id in [TEXT_KEY | 75, 65, 73, TEXT_KEY | 39, TEXT_KEY | 83, 65, TEXT_KEY | 45,
               TEXT_KEY | 47, TEXT_KEY | 43, TEXT_KEY | 46] {
        assert!(input.keys.contains(&id));
        input.key(&mut p, id);
    }
    input.keys.clear();
    assert_eq!(p.query, "Kai'Sa-/+.");
}

#[test]
fn backspace_leaves_comp_detail_in_navigation() {
    let mut p = Panel::default();
    p.comp_detail = Some("comp".into());
    let mut input = Input::default();
    input.nav = Some(0);
    input.hits.push(([0;4],Action::CompDetail(None)));
    input.key(&mut p, KEY_BACK);
    assert!(p.comp_detail.is_none());
}

#[test]
fn comp_detail_back_restores_originating_nav_action() {
    let origin = Action::CompDetail(Some("guide".into()));
    let list = vec![
        ([0; 4], Action::CompDetail(Some("other".into()))),
        ([0; 4], origin.clone()),
    ];
    let mut p = Panel::default();
    let mut input = Input::default();
    for back_key in [KEY_BACK, KEY_ENTER] {
        input.hits = list.clone();
        input.nav = Some(1);
        input.key(&mut p, KEY_ENTER);
        assert_eq!(p.comp_detail.as_deref(), Some("guide"));
        assert_eq!(input.nav, Some(0), "detail focuses Back first");
        input.hits = vec![([0; 4], Action::CompDetail(None))];
        input.nav = Some(0);
        input.key(&mut p, back_key);
        assert_eq!(p.comp_detail, None);
        assert_eq!(input.nav, Some(1), "Back returns to the originating comp action for key {back_key}");
        assert_eq!(input.hover, Some(origin.clone()));
    }
}

#[test]
fn planner_slots_replace_remove_and_preserve_other_items() {
    let mut p = Panel::default();
    p.act(Action::Add("a".into()), Some(2), false);
    for (j,id) in [(0,Some("a")), (1,Some("b")), (0,Some("c")), (1,None)] {
        p.act(Action::ItemSlot(Some((2,j))), None, false);
        p.act(Action::Equip(id.map(str::to_owned)), None, false);
    }
    assert_eq!(p.at(2).unwrap().items, ["c"]);
    assert!(p.edited && p.item_slot.is_none());
}

#[test]
fn plan_item_picker_fits_the_narrow_panel() {
    let mut p = Panel::default();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    p.act(Action::Open(Tab::Plan), None, false);
    let items: serde_json::Map<String, serde_json::Value> = (0..20)
        .map(|i| (format!("DA_Item{i:02}"), serde_json::json!({ "name": format!("Item {i:02}") })))
        .collect();
    p.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19,
            "champions": {},
            "items": items,
            "traits": {},
            "augments": {},
            "wisps": {}
        },
        "champion_traits": {},
        "trait_breakpoints": {},
        "item_traits": {},
        "augment_tiers": {},
        "legends": []
    })).unwrap());
    p.item_slot = Some((0, 0));
    let _running = Renderer::create(false).unwrap();
    let l = layout_on_mode(GAME, &p, false, |_, _| Some(GAME));
    let mut surface = Surface::new(l.window.width, l.window.height).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let mut canvas = paint::Canvas {
        surface: paint::Target::Gdi(&surface),
        panel: &p,
        hits: vec![],
        scale: l.scale,
        offset: l.offset,
        gutter: l.gutter,
        height: l.height,
        focus: None,
        hover_index: None,
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: None,
        drag: None,
        flyout: None,
    };
    canvas.draw().unwrap();
    assert_eq!(p.width(), WIDTH);
    let rows: Vec<_> = canvas.hits.iter()
        .filter(|(_, a)| matches!(a, Action::Equip(Some(_))))
        .collect();
    assert!(!rows.is_empty());
    for ([x, _, w, _], action) in &rows {
        assert!(*x >= 0 && x + w <= WIDTH, "item picker row {action:?} escapes at {x} ({w})");
    }
    let (bar, _) = canvas.scrollbar.expect("item picker scrolls");
    assert!(bar[0] >= 0 && bar[0] + bar[2] <= WIDTH, "item picker scrollbar {bar:?} escapes panel");
}

#[test]
fn teams_detail_returns_without_pinning_and_tools_survive_switch() {
    let mut p = Panel::default();
    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(0))), None, false);
    p.act(Action::Open(Tab::Explorer), None, false);
    p.act(Action::Pin("demo".into()), None, true);
    assert_eq!(p.tab, Tab::Comps);
    assert!(p.pin.is_none());
    p.act(Action::CompDetail(None), None, false);
    assert_eq!(p.tab, Tab::Explorer);
    p.act(Action::Open(Tab::Tools), None, false);
    assert_eq!(p.tools.sheet, Some(0));
}

#[test]
fn enter_picks_first_visible_catalog_match() {
    let mut p = Panel::default();
    p.tab = Tab::Explorer;
    p.search = true;
    p.query = "kay".into();
    let mut input = Input::default();
    input.hits.push(([0;4], Action::Explore(stats::Edit::AddUnit("Kayn".into(),Some(2)))));
    input.picker_hits = Some(PickerHits { start: 0, end: 1, popup: None });
    input.picker_snapshot = Some(PickerSnapshot::of(&p));
    input.key(&mut p, KEY_ENTER);
    assert_eq!(p.stats.question.units[0].id, "Kayn");
    assert!(!p.search);
}

#[test]
fn enter_ignores_hits_painted_for_an_older_query() {
    let mut p = Panel::default();
    p.tab = Tab::Explorer;
    p.stats.picker = Some(stats::Picker::Add);
    p.search = true;
    p.query = "ka".into();
    let mut input = Input::default();
    input.hits.push(([0;4], Action::Explore(stats::Edit::AddUnit("Kayn".into(), Some(2)))));
    input.picker_hits = Some(PickerHits { start: 0, end: 1, popup: None });
    input.picker_snapshot = Some(PickerSnapshot::of(&p));
    p.query = "so".into();
    input.key(&mut p, KEY_ENTER);
    assert!(p.stats.question.units.is_empty());
    assert!(p.search, "stale Enter waits for the next paint");
    input.hits = vec![([0;4], Action::Explore(stats::Edit::AddUnit("Sona".into(), Some(2))))];
    input.picker_hits = Some(PickerHits { start: 0, end: 1, popup: None });
    input.picker_snapshot = Some(PickerSnapshot::of(&p));
    input.key(&mut p, KEY_ENTER);
    assert_eq!(p.stats.question.units[0].id, "Sona");
    assert!(!p.search);
}

#[test]
fn escape_dismisses_inline_pickers_and_rank_filter() {
    let mut p = Panel::default();
    let mut input = Input::default();
    p.tab = Tab::Explorer;
    for picker in [stats::Picker::Add, stats::Picker::Filter, stats::Picker::Item(0)] {
        p.stats.picker = Some(picker);
        p.query = "ab".into();
        p.search = true;
        input.key(&mut p, KEY_ESC);
        assert!(!p.picker_open() && !p.search && p.query.is_empty());
    }
    p.tab = Tab::Plan;
    p.item_slot = Some((1,0));
    input.key(&mut p, KEY_ESC);
    assert!(!p.picker_open());
}

#[test]
fn reward_tokens_render_real_data_and_register_hover_hits() {
    let mut p = Panel::default();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(WIDTH + CARD, 796).unwrap();
    surface.tft_text = Some(Type::new().unwrap());

    for id in [
        "orbs",
        "pve",
        "trait-ladder",
        "magic-roll",
        "eight-bit",
        "golden-egg",
        "cheat-code",
        "call-to-chaos",
        "true-damage",
        "prismatic",
        "encounters",
        "solo-1-costs",
        "backline-blueprint",
    ] {
        let idx = tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
        p.act(Action::Open(Tab::Tools), None, false);
        p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);
        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 796,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        canvas.draw().unwrap();

        for ([x, y, w, h], action) in &canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= 796,
                "clipped {action:?} in {id} at {x},{y} ({w}x{h})"
            );
        }
        let token_hits: Vec<_> = canvas
            .hits
            .iter()
            .filter(|(_, a)| matches!(a, Action::Tool(tools::Edit::Reward(_)) | Action::Detail(_)))
            .collect();
        if !matches!(id, "encounters" | "solo-1-costs" | "backline-blueprint") {
            assert!(!token_hits.is_empty(), "{id} should register reward token hits");
        }
        if id == "magic-roll" {
            assert!(
                token_hits
                    .iter()
                    .any(|(_, a)| *a == Action::Tool(tools::Edit::Reward("+250 HP per unit".into()))),
                "icon-less reward chip should register hover tooltip"
            );
            assert!(
                token_hits
                    .iter()
                    .any(|(_, a)| *a == Action::Tool(tools::Edit::Reward("4–6× Gold".into()))),
                "range badge reward should register hover tooltip"
            );
        }
        if id == "golden-egg" {
            assert!(
                token_hits
                    .iter()
                    .any(|(_, a)| *a == Action::Tool(tools::Edit::Reward("88× Gold".into()))),
                "golden-egg should register badged gold token"
            );
        }
        if id == "prismatic" {
            assert!(
                token_hits
                    .iter()
                    .any(|(_, a)| *a == Action::Tool(tools::Edit::Reward("7× Gold".into()))),
                "prismatic should register badged 7x Gold token"
            );
        }
    }

    // Verify Prismatic Tour fallback when quest/stage metadata is absent and unknown icon keys appear.
    let idx = tools::DATA.sheets.iter().position(|s| s.id == "prismatic").unwrap();
    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);
    p.tools.fixture = Some(prismatic_fallback_fixture());
    p.tools.expanded.insert(1);
    let mut canvas = paint::Canvas {
        surface: paint::Target::Gdi(&surface),
        panel: &p,
        hits: vec![],
        scale: 1.,
        offset: 0,
        gutter: CARD,
        height: 796,
        focus: None,
        hover_index: None,
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: None,
        drag: None,
        flyout: None,
    };
    canvas.draw().unwrap();
    for ([x, y, w, h], action) in &canvas.hits {
        assert!(
            *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= 796,
            "clipped {action:?} in prismatic fallback at {x},{y} ({w}x{h})"
        );
    }
    p.tools.fixture = None;
}

#[test]
fn prismatic_all_five_expanded_scrolls_to_bottom_without_dead_space() {
    let mut p = Panel::default();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let _running = Renderer::create(false).unwrap();
    let idx = tools::DATA.sheets.iter().position(|s| s.id == "prismatic").unwrap();
    let sheet = &tools::DATA.sheets[idx];
    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);

    // 1. All 5 traits expanded across multiple panel heights (100%, 125%, 150%).
    for g in 0..5 {
        p.tools.expanded.insert(g);
    }
    for height in [796, 691, 576] {
        let mut surface = Surface::new(WIDTH + CARD, height).unwrap();
        surface.tft_text = Some(Type::new().unwrap());
        p.offsets[Tab::Tools as usize] = 0;

        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        let (heights, content_h) = canvas.prismatic_measure(sheet).unwrap();
        assert_eq!(heights.len(), 5);
        let sum_h: i32 = heights.iter().sum();
        assert!(
            content_h >= sum_h,
            "content_h {content_h} must be >= sum of card heights {sum_h}"
        );
        assert_eq!(content_h, sum_h + 4 * 8);

        canvas.draw().unwrap();
        let (_, limit) = canvas.scrollbar.expect("all 5 expanded must need scrolling");
        assert!(limit > 0);
        // Every hit box stays inside viewport and never leaks into header or past bottom.
        for ([x, y, w, h], action) in &canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= height,
                "clipped {action:?} at top height={height}: {x},{y} ({w}x{h})"
            );
        }

        // Scroll all the way to the bottom and verify Pentakill + True Damage + last card bottom.
        p.scroll(999, limit);
        assert_eq!(p.offsets[Tab::Tools as usize], limit);
        let mut bottom_canvas = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        bottom_canvas.draw().unwrap();
        let (thumb, bottom_limit) = bottom_canvas.scrollbar.expect("scrollbar at bottom");
        assert_eq!(bottom_limit, limit);
        assert_eq!(thumb[1] + thumb[3], height - 8, "thumb must reach track bottom");

        let pentakill_hdr = bottom_canvas
            .hits
            .iter()
            .find(|(_, a)| *a == Action::Tool(tools::Edit::Group(3)))
            .map(|(b, _)| *b);
        let true_dmg_hdr = bottom_canvas
            .hits
            .iter()
            .find(|(_, a)| *a == Action::Tool(tools::Edit::Group(4)))
            .map(|(b, _)| *b)
            .expect("True Damage header must be visible at bottom");
        // Short windows may scroll Pentakill's header out above the last card.
        assert!(pentakill_hdr.is_none_or(|hdr| true_dmg_hdr[1] > hdr[1]));
        // Last card's bottom (header top + True Damage full height) lands flush at viewport bottom.
        let last_card_bottom = true_dmg_hdr[1] + heights[4];
        assert_eq!(
            last_card_bottom,
            height - 8,
            "last card bottom must land flush at viewport bottom (no dead space)"
        );
        // Last card's reward token (True Damage 2x Gold) must be clickable and inside viewport.
        let last_reward = bottom_canvas
            .hits
            .iter()
            .rev()
            .find(|(_, a)| *a == Action::Tool(tools::Edit::Reward("2× Gold".into())))
            .map(|(b, _)| *b)
            .expect("True Damage 2x Gold reward hit must be present at bottom");
        assert!(last_reward[1] >= true_dmg_hdr[1] && last_reward[1] + last_reward[3] <= height - 8);
        // Heartsteel (card 0) must not leak an invisible hit box into keyboard nav or header.
        assert!(
            !bottom_canvas
                .hits
                .iter()
                .any(|(_, a)| *a == Action::Tool(tools::Edit::Group(0))),
            "scrolled-out Heartsteel header must not register a hit box"
        );
        for ([x, y, w, h], action) in &bottom_canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= height,
                "clipped {action:?} at bottom height={height}: {x},{y} ({w}x{h})"
            );
        }
    }

    // 2. Every mix of open and closed cards (all 32 combinations) reaches the last card at bottom.
    let mut surface = Surface::new(WIDTH + CARD, 796).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    for mask in 0u8..32 {
        p.tools.expanded.clear();
        for g in 0..5 {
            if (mask & (1 << g)) != 0 {
                p.tools.expanded.insert(g);
            }
        }
        p.offsets[Tab::Tools as usize] = 0;
        let mut c0 = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 796,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        let (heights, content_h) = c0.prismatic_measure(sheet).unwrap();
        c0.draw().unwrap();
        let limit = c0.scrollbar.map_or(0, |(_, l)| l);
        p.offsets[Tab::Tools as usize] = limit;
        let mut c1 = paint::Canvas {
            surface: paint::Target::Gdi(&surface),
            panel: &p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 796,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        c1.draw().unwrap();
        let last_hdr = c1
            .hits
            .iter()
            .find(|(_, a)| *a == Action::Tool(tools::Edit::Group(4)))
            .map(|(b, _)| *b)
            .unwrap_or_else(|| panic!("True Damage unreachable for mask={mask:#07b}"));
        if content_h > 796 - 94 - 8 {
            assert_eq!(last_hdr[1] + heights[4], 796 - 8, "dead space for mask={mask:#07b}");
        }
    }
}

fn prismatic_fallback_fixture() -> tools::Sheet {
    serde_json::from_str(
        r#"{
            "id": "prismatic",
            "category": "Set 19",
            "title": "Prismatic Tour",
            "tier": null,
            "sources": "TFTAcademy / MetaTFT / Riot",
            "image": "DA_19_KDAPrismaticTour",
            "groups": [
                {
                    "title": "Heartsteel",
                    "rows": [
                        {"label": "Legacy quest blurb without quest object.", "value": "", "icons": []},
                        {
                            "label": "2-1 Base, 7 gold",
                            "value": "",
                            "icons": ["assistgivegold"],
                            "rewards": [{"icon": "assistgivegold", "qty": "7", "name": "Gold"}]
                        }
                    ]
                },
                {
                    "title": "Unknown Icon Test",
                    "rows": [
                        {
                            "label": "Unknown icon test",
                            "value": "",
                            "icons": [],
                            "quest": {
                                "title": "Field 7 Units",
                                "goals": [
                                    {"qty": "10", "icon": "nonexistent-key", "text": "qty + text only"},
                                    {"qty": "7", "icon": "gold", "text": "gold icon goal"}
                                ]
                            }
                        },
                        {
                            "label": "3-2 Plus",
                            "value": "",
                            "icons": [],
                            "stage": "3-2",
                            "kind": "plus",
                            "rewards": [{"icon": null, "qty": null, "name": "Sources disagree on the rest"}]
                        }
                    ]
                }
            ]
        }"#,
    )
    .expect("valid fallback prismatic fixture")
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D screenshots for tools reward tokens under .research/tools-tokens/"]
fn tools_tokens_probe() {
    let stage = std::env::var("SWX_STAGE").unwrap_or_else(|_| "after".into());
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".research")
        .join("tools-tokens");
    std::fs::create_dir_all(&out_dir).unwrap();

    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    drop(runtime);
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };

    let save = |r: &mut Renderer, name: &str, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let b = layout(game, p).window;
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for px in pixels.chunks_exact_mut(4) {
            px.swap(0, 2);
            for i in 0..3 {
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * [41, 51, 52][i] / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out_dir.join(format!("{stage}-{name}.png"));
        image::save_buffer(
            &path,
            &pixels,
            b.width as u32,
            b.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    };

    p.act(Action::Open(Tab::Tools), None, false);
    for id in [
        "orbs",
        "pve",
        "trait-ladder",
        "magic-roll",
        "eight-bit",
        "golden-egg",
    ] {
        let i = tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
        p.act(Action::Tool(tools::Edit::Open(Some(i))), None, false);
        input.hover = None;
        save(&mut r, id, &p, &mut input);
        if stage == "after" && id == "golden-egg" {
            input.hover = input
                .hits
                .iter()
                .find_map(|(_, a)| matches!(a, Action::Tool(tools::Edit::Reward(_))).then(|| a.clone()));
            save(&mut r, "golden-egg-hover", &p, &mut input);
            input.hover = None;
        }
        if stage == "after" && id == "magic-roll" {
            input.hover = Some(Action::Tool(tools::Edit::Reward("4–6× Gold".into())));
            save(&mut r, "magic-roll-hover", &p, &mut input);
            input.hover = None;
        }
    }

    if stage == "after" {
        let i = tools::DATA.sheets.iter().position(|s| s.id == "pve").unwrap();
        p.act(Action::Tool(tools::Edit::Open(Some(i))), None, false);
        p.act(Action::Tool(tools::Edit::Group(1)), None, false);
        p.act(Action::Tool(tools::Edit::Group(2)), None, false);
        present(&mut r, &p, &mut input, game).unwrap();
        let cpu0 = crate::overlay::probe::cpu_ms();
        let t0 = Instant::now();
        let mut frames = 0usize;
        while t0.elapsed() < Duration::from_secs(2) {
            let step = if (frames / 5) % 2 == 0 { 1 } else { -1 };
            p.scroll(step, input.scroll_limit);
            present(&mut r, &p, &mut input, game).unwrap();
            frames += 1;
            std::thread::sleep(Duration::from_millis(100));
        }
        let cpu_ms = crate::overlay::probe::cpu_ms() - cpu0;
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let cores = std::thread::available_parallelism().map_or(1, std::num::NonZeroUsize::get) as f64;
        println!(
            "scroll_perf: frames={frames} cpu={cpu_ms:.2}ms elapsed={elapsed_ms:.0}ms total_cpu_pct={:.2}% single_core_pct={:.2}%",
            cpu_ms / (elapsed_ms * cores) * 100.0,
            cpu_ms / elapsed_ms * 100.0,
        );
    }

    drop(r);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D probe for Prismatic Tour R13-A screenshots + idle/scroll CPU & RAM"]
fn prismatic_probe() {
    let stage = std::env::var("SWX_STAGE").unwrap_or_else(|_| "after".into());
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".research")
        .join("prismatic-r13a");
    std::fs::create_dir_all(&out_dir).unwrap();

    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    drop(runtime);
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };

    let idx = tools::DATA.sheets.iter().position(|s| s.id == "prismatic").unwrap();
    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);

    // Build one busy stand-in backdrop (colour mosaic + game blocks + tiled icons + text).
    let win = layout(game, &p).window;
    let bg = stand_in_background(win, Some(&p));
    let mut bg_bytes = vec![0u8; (win.width * win.height * 4) as usize];
    unsafe {
        GdiFlush();
        assert_ne!(
            GetBitmapBits(
                bg.surface.as_ref().unwrap().bitmap,
                bg_bytes.len() as i32,
                bg_bytes.as_mut_ptr().cast(),
            ),
            0
        );
    }
    drop(bg);

    let save = |r: &mut Renderer, name: &str, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let b = l.window;
        assert_eq!((b.width, b.height), (win.width, win.height));
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for (j, px) in pixels.chunks_exact_mut(4).enumerate() {
            px.swap(0, 2);
            for i in 0..3 {
                let back = bg_bytes[4 * j + (2 - i)] as u16;
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * back / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out_dir.join(format!("{stage}-{name}.png"));
        image::save_buffer(
            &path,
            &pixels,
            b.width as u32,
            b.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    };

    if stage == "before" {
        input.hover = None;
        save(&mut r, "heartsteel", &p, &mut input);
        p.act(Action::Tool(tools::Edit::Group(0)), None, false);
        p.act(Action::Tool(tools::Edit::Group(1)), None, false);
        p.act(Action::Tool(tools::Edit::Group(2)), None, false);
        save(&mut r, "ionic-kda", &p, &mut input);
        drop(r);
        return;
    }

    // 1. Real tools.json: Heartsteel expanded + 4 collapsed + hover tooltip on 7x Gold.
    p.tools.fixture = None;
    p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);
    present(&mut r, &p, &mut input, game).unwrap();
    input.hover = Some(Action::Tool(tools::Edit::Reward("7× Gold".into())));
    save(&mut r, "heartsteel", &p, &mut input);

    // 2. Real tools.json: Ionic Spark + K/DA expanded, Heartsteel collapsed.
    input.hover = None;
    p.act(Action::Tool(tools::Edit::Group(0)), None, false);
    p.act(Action::Tool(tools::Edit::Group(1)), None, false);
    p.act(Action::Tool(tools::Edit::Group(2)), None, false);
    save(&mut r, "ionic-kda", &p, &mut input);

    // 3. Real tools.json: Pentakill + True Damage expanded.
    p.act(Action::Tool(tools::Edit::Group(1)), None, false);
    p.act(Action::Tool(tools::Edit::Group(2)), None, false);
    p.act(Action::Tool(tools::Edit::Group(3)), None, false);
    p.act(Action::Tool(tools::Edit::Group(4)), None, false);
    save(&mut r, "pentakill-truedamage", &p, &mut input);

    // 4. All 5 traits expanded, scrolled all the way to the bottom over busy backdrop.
    for g in 0..5 {
        p.tools.expanded.insert(g);
    }
    p.offsets[Tab::Tools as usize] = 0;
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(input.scroll_limit > 0, "all 5 expanded prismatic cards should scroll");
    p.scroll(999, input.scroll_limit);
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(
        input.hits.iter().any(|(_, a)| *a == Action::Tool(tools::Edit::Group(3))),
        "Pentakill must be reachable at scroll bottom"
    );
    assert!(
        input.hits.iter().any(|(_, a)| *a == Action::Tool(tools::Edit::Group(4))),
        "True Damage must be reachable at scroll bottom"
    );
    input.hover = Some(Action::Tool(tools::Edit::Reward("2× Gold".into())));
    save(&mut r, "all-expanded-bottom", &p, &mut input);
    input.hover = None;
    drop(bg_bytes);

    // 5. Measure idle CPU (2s, 20ms poll, no redraws) and scroll CPU (2s, all 5 groups expanded).
    let cores = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get) as f64;
    // Start and complete the hover-exit transition before measuring steady-state idle.
    present(&mut r, &p, &mut input, game).unwrap();
    std::thread::sleep(Duration::from_millis(200));
    present(&mut r, &p, &mut input, game).unwrap();
    let idle_cpu0 = crate::overlay::probe::cpu_ms();
    let idle_t0 = Instant::now();
    let mut idle_redraws = 0usize;
    while idle_t0.elapsed() < Duration::from_secs(2) {
        let dirty = input.poll(r.hwnd, &mut p, game)
            || r.gpu.as_ref().is_some_and(|g| g.animating());
        if dirty {
            present(&mut r, &p, &mut input, game).unwrap();
            idle_redraws += 1;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let idle_cpu_ms = crate::overlay::probe::cpu_ms() - idle_cpu0;
    let idle_elapsed_ms = idle_t0.elapsed().as_secs_f64() * 1000.0;
    let idle_total_pct = idle_cpu_ms / (idle_elapsed_ms * cores) * 100.0;
    let idle_core_pct = idle_cpu_ms / idle_elapsed_ms * 100.0;

    for g in 0..5 {
        p.tools.expanded.insert(g);
    }
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(input.scroll_limit > 0, "all 5 expanded prismatic cards should scroll");
    let scroll_cpu0 = crate::overlay::probe::cpu_ms();
    let scroll_t0 = Instant::now();
    let mut scroll_frames = 0usize;
    while scroll_t0.elapsed() < Duration::from_secs(2) {
        let step = if (scroll_frames / 3) % 2 == 0 { 1 } else { -1 };
        p.scroll(step, input.scroll_limit);
        present(&mut r, &p, &mut input, game).unwrap();
        scroll_frames += 1;
        std::thread::sleep(Duration::from_millis(100));
    }
    let scroll_cpu_ms = crate::overlay::probe::cpu_ms() - scroll_cpu0;
    let scroll_elapsed_ms = scroll_t0.elapsed().as_secs_f64() * 1000.0;
    let scroll_total_pct = scroll_cpu_ms / (scroll_elapsed_ms * cores) * 100.0;
    let scroll_core_pct = scroll_cpu_ms / scroll_elapsed_ms * 100.0;

    let mut sys = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        false,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    let ram_mib = sys.process(pid).unwrap().memory() as f64 / (1024.0 * 1024.0);

    println!(
        "prismatic_perf: ram={ram_mib:.1}MiB idle_cpu={idle_total_pct:.3}% (1core={idle_core_pct:.3}%, redraws={idle_redraws}) scroll_cpu={scroll_total_pct:.3}% (1core={scroll_core_pct:.3}%, frames={scroll_frames})"
    );
    assert!(ram_mib <= 105.0, "RAM budget exceeded: {ram_mib:.1} MiB > 105 MiB");
    assert!(idle_total_pct <= 0.1, "Idle CPU budget exceeded: {idle_total_pct:.3}% > 0.1%");
    assert!(scroll_total_pct <= 1.5, "Scroll CPU budget exceeded: {scroll_total_pct:.3}% > 1.5%");

    drop(r);
}

#[test]
fn r14_pattern_a_and_b_sheets_flatten_and_persist_selection() {
    let mut p = Panel::default();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(WIDTH + CARD, 796).unwrap();
    surface.tft_text = Some(Type::new().unwrap());

    let sheet_idx = |id: &str| tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
    let draw = |p: &Panel, surface: &Surface| -> Vec<Hit> {
        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(surface),
            panel: p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 796,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            hover: None,
            drag: None,
            clip_y: None,
            flyout: None,
        };
        canvas.draw().unwrap();
        for ([x, y, w, h], action) in &canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= 796,
                "clipped {action:?} at {x},{y} ({w}x{h})"
            );
        }
        canvas.hits
    };

    // Pattern A: zero accordion Group hits; all rows render inline with reward token hits.
    p.act(Action::Open(Tab::Tools), None, false);
    for id in ["true-damage", "expected-unexpectedness", "solo-1-costs", "encounters"] {
        p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx(id)))), None, false);
        let hits = draw(&p, &surface);
        assert!(
            !hits.iter().any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Group(_)))),
            "Pattern A sheet {id} must not render accordion Group hits"
        );
        if id != "encounters" {
            assert!(
                hits.iter()
                    .any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Reward(_)) | Action::Detail(_))),
                "Pattern A sheet {id} must register token hover hits"
            );
        }
    }

    // Pattern B: orbs chip strip + stage pills, keyboard Enter navigation, per-sheet persistence.
    let orbs = sheet_idx("orbs");
    let pve = sheet_idx("pve");
    let cheat = sheet_idx("cheat-code");
    let prismatic = sheet_idx("prismatic");

    p.act(Action::Tool(tools::Edit::Open(Some(orbs))), None, false);
    let hits = draw(&p, &surface);
    assert!(!hits.iter().any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Group(_)))));
    assert_eq!(
        hits.iter()
            .filter(|(_, a)| matches!(a, Action::Tool(tools::Edit::Orb(_))))
            .count(),
        4,
        "orbs should render 4 orb art chips"
    );

    // Use keyboard nav + Enter to select Gold orb (Orb(1)), then Stage 4+ (Select(2)).
    let mut input = Input::default();
    input.hits = hits;
    let gold_idx = input
        .hits
        .iter()
        .position(|(_, a)| *a == Action::Tool(tools::Edit::Orb(1)))
        .unwrap();
    input.nav = Some(gold_idx);
    input.key(&mut p, KEY_ENTER);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[orbs]), 1);

    input.hits = draw(&p, &surface);
    let stage4_idx = input
        .hits
        .iter()
        .position(|(_, a)| *a == Action::Tool(tools::Edit::Select(2)))
        .unwrap();
    input.nav = Some(stage4_idx);
    input.key(&mut p, KEY_ENTER);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[orbs]), 2);

    // Switch to pve and cheat-code, select non-default stages, verify no Group hits.
    p.act(Action::Tool(tools::Edit::Open(Some(pve))), None, false);
    let hits = draw(&p, &surface);
    assert!(!hits.iter().any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Group(_)))));
    p.act(Action::Tool(tools::Edit::Select(3)), None, false);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[pve]), 3);

    p.act(Action::Tool(tools::Edit::Open(Some(cheat))), None, false);
    let hits = draw(&p, &surface);
    assert!(!hits.iter().any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Group(_)))));
    p.act(Action::Tool(tools::Edit::Select(1)), None, false);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[cheat]), 1);

    // Close and reopen sheets: selections persist per sheet.
    p.act(Action::Tool(tools::Edit::Open(None)), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(orbs))), None, false);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[orbs]), 2);
    p.act(Action::Tool(tools::Edit::Open(Some(pve))), None, false);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[pve]), 3);
    p.act(Action::Tool(tools::Edit::Open(Some(cheat))), None, false);
    assert_eq!(p.tools.selected_group(&tools::DATA.sheets[cheat]), 1);

    // Prismatic Tour stays on R13-A dossier accordions.
    p.act(Action::Tool(tools::Edit::Open(Some(prismatic))), None, false);
    let hits = draw(&p, &surface);
    assert_eq!(
        hits.iter()
            .filter(|(_, a)| matches!(a, Action::Tool(tools::Edit::Group(_))))
            .count(),
        5,
        "prismatic must stay on its R13-A dossier accordions"
    );
}

#[test]
fn encounters_scroll_clips_rows_keeps_selection_visible_and_reflows_retry_strip() {
    use crate::tft::model::{BambooGuide, BambooTip};

    let mut p = Panel::default();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let _running = Renderer::create(false).unwrap();
    let height = 796;
    let mut surface = Surface::new(WIDTH + CARD, height).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let idx = tools::DATA.sheets.iter().position(|s| s.id == "encounters").unwrap();
    let rows: Vec<&tools::Row> = tools::DATA.sheets[idx]
        .groups
        .iter()
        .flat_map(|group| &group.rows)
        .collect();
    let last = rows.len() - 1;
    let host = rows[last].host.clone().expect("last encounter has a host");
    let tip: BambooTip = serde_json::from_value(serde_json::json!({
        "category": "Encounters",
        "text": "A long opening note that needs many wrapped lines. ".repeat(80),
        "subject": host,
        "kind": "unit",
        "date": "2026-12-19T16:30:50Z"
    }))
    .unwrap();
    let draw = |p: &Panel, surface: &Surface| -> (Vec<Hit>, Option<([i32; 4], usize)>) {
        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(surface),
            panel: p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: None,
            drag: None,
            flyout: None,
        };
        canvas.draw().unwrap();
        for ([x, y, w, h], action) in &canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= height,
                "clipped {action:?} at {x},{y} ({w}x{h})"
            );
        }
        (canvas.hits, canvas.scrollbar)
    };

    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);

    // Failed guide shows the retry strip and starts rows at 145.
    p.bamboo.set_status(bamboo::GuideStatus::Failed);
    p.offsets[Tab::Tools as usize] = 0;
    let (hits, _) = draw(&p, &surface);
    assert!(hits.iter().any(|(_, action)| *action == Action::BambooGuideRetry));
    let first_row_y = |hits: &[Hit]| -> i32 {
        hits.iter()
            .filter(|(_, action)| matches!(action, Action::Tool(tools::Edit::Encounter(_))))
            .map(|(b, _)| b[1])
            .min()
            .expect("encounter rows are visible")
    };
    assert_eq!(first_row_y(&hits), 145);

    // Ready guide removes the retry strip and starts rows at 115.
    p.bamboo.set_guide(BambooGuide { tips: vec![tip], champion_items: Default::default(), ..Default::default() });
    p.offsets[Tab::Tools as usize] = 0;
    let (hits, _) = draw(&p, &surface);
    assert!(!hits.iter().any(|(_, action)| *action == Action::BambooGuideRetry));
    assert_eq!(first_row_y(&hits), 115);

    // Selecting a bottom row expands a note taller than the viewport; the row
    // still renders clipped, stays in view, and its hit box can toggle it off.
    p.act(Action::Tool(tools::Edit::Encounter(last)), None, false);
    let (hits, scrollbar) = draw(&p, &surface);
    let (selected, _) = hits
        .iter()
        .find(|(_, action)| *action == Action::Tool(tools::Edit::Encounter(last)))
        .expect("selected row is visible");
    assert_eq!(selected[1], 115, "selected row scrolls into the top of the viewport");
    assert!(selected[1] + selected[3] <= height - 6, "selected row stays inside the clipped viewport");
    let (_, limit) = scrollbar.expect("a tall selected note scrolls");
    assert!(limit > 0);
    p.scroll(999, limit);
    let (bottom_hits, _) = draw(&p, &surface);
    assert!(
        bottom_hits.iter().any(|(_, action)| *action == Action::Tool(tools::Edit::Encounter(last))),
        "scrolling reads the rest of a row taller than the viewport"
    );
    p.act(Action::Tool(tools::Edit::Encounter(last)), None, false);
    assert_eq!(p.tools.encounter_selected, None);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D probe for R14 Pattern A & B sheets screenshots + idle/scroll CPU & RAM"]
fn r14_sheets_probe() {
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".research")
        .join("r14-sheets");
    std::fs::create_dir_all(&out_dir).unwrap();

    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    drop(runtime);
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };

    let sheet_idx = |id: &str| tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("true-damage")))), None, false);

    // Busy stand-in backdrop (colour mosaic + game blocks + tiled icons + text).
    let win = layout(game, &p).window;
    let bg = stand_in_background(win, Some(&p));
    let mut bg_bytes = vec![0u8; (win.width * win.height * 4) as usize];
    unsafe {
        GdiFlush();
        assert_ne!(
            GetBitmapBits(
                bg.surface.as_ref().unwrap().bitmap,
                bg_bytes.len() as i32,
                bg_bytes.as_mut_ptr().cast(),
            ),
            0
        );
    }
    drop(bg);

    let save = |r: &mut Renderer, name: &str, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let b = l.window;
        assert_eq!((b.width, b.height), (win.width, win.height));
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for (j, px) in pixels.chunks_exact_mut(4).enumerate() {
            px.swap(0, 2);
            for i in 0..3 {
                let back = bg_bytes[4 * j + (2 - i)] as u16;
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * back / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out_dir.join(format!("{name}.png"));
        image::save_buffer(
            &path,
            &pixels,
            b.width as u32,
            b.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    };

    // Pattern A: true-damage + expected-unexpectedness
    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("true-damage")))), None, false);
    input.hover = None;
    save(&mut r, "true-damage", &p, &mut input);

    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("expected-unexpectedness")))), None, false);
    input.hover = None;
    save(&mut r, "expected-unexpectedness", &p, &mut input);

    // Pattern B: orbs (Gold Stage 2-3 showing Pan+Spatula & stage pills), pve (Stage 3 Wolves), cheat-code (Stage 3 rounded 33.3%)
    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("orbs")))), None, false);
    p.act(Action::Tool(tools::Edit::Orb(1)), None, false);
    input.hover = None;
    save(&mut r, "orbs", &p, &mut input);

    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("pve")))), None, false);
    p.act(Action::Tool(tools::Edit::Select(2)), None, false);
    input.hover = None;
    save(&mut r, "pve", &p, &mut input);

    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("cheat-code")))), None, false);
    p.act(Action::Tool(tools::Edit::Select(1)), None, false);
    input.hover = None;
    save(&mut r, "cheat-code", &p, &mut input);

    // Measure idle CPU (2s, 20ms poll, no redraws) on Pattern B (orbs) and scroll CPU (2s) on Pattern A (true-damage).
    let cores = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get) as f64;
    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("orbs")))), None, false);
    std::thread::sleep(Duration::from_millis(200));
    present(&mut r, &p, &mut input, game).unwrap();
    let idle_cpu0 = crate::overlay::probe::cpu_ms();
    let idle_t0 = Instant::now();
    let mut idle_redraws = 0usize;
    while idle_t0.elapsed() < Duration::from_secs(2) {
        let dirty = input.poll(r.hwnd, &mut p, game)
            || r.gpu.as_ref().is_some_and(|g| g.animating());
        if dirty {
            present(&mut r, &p, &mut input, game).unwrap();
            idle_redraws += 1;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let idle_cpu_ms = crate::overlay::probe::cpu_ms() - idle_cpu0;
    let idle_elapsed_ms = idle_t0.elapsed().as_secs_f64() * 1000.0;
    let idle_total_pct = idle_cpu_ms / (idle_elapsed_ms * cores) * 100.0;
    let idle_core_pct = idle_cpu_ms / idle_elapsed_ms * 100.0;

    p.act(Action::Tool(tools::Edit::Open(Some(sheet_idx("true-damage")))), None, false);
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(input.scroll_limit > 0, "true-damage Pattern A should scroll");
    let scroll_cpu0 = crate::overlay::probe::cpu_ms();
    let scroll_t0 = Instant::now();
    let mut scroll_frames = 0usize;
    while scroll_t0.elapsed() < Duration::from_secs(2) {
        let step = if (scroll_frames / 3) % 2 == 0 { 1 } else { -1 };
        p.scroll(step, input.scroll_limit);
        present(&mut r, &p, &mut input, game).unwrap();
        scroll_frames += 1;
        std::thread::sleep(Duration::from_millis(100));
    }
    let scroll_cpu_ms = crate::overlay::probe::cpu_ms() - scroll_cpu0;
    let scroll_elapsed_ms = scroll_t0.elapsed().as_secs_f64() * 1000.0;
    let scroll_total_pct = scroll_cpu_ms / (scroll_elapsed_ms * cores) * 100.0;
    let scroll_core_pct = scroll_cpu_ms / scroll_elapsed_ms * 100.0;

    let mut sys = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        false,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    let ram_mib = sys.process(pid).unwrap().memory() as f64 / (1024.0 * 1024.0);

    println!(
        "r14_perf: ram={ram_mib:.1}MiB idle_cpu={idle_total_pct:.3}% (1core={idle_core_pct:.3}%, redraws={idle_redraws}) scroll_cpu={scroll_total_pct:.3}% (1core={scroll_core_pct:.3}%, frames={scroll_frames})"
    );
    assert!(ram_mib <= 105.0, "RAM budget exceeded: {ram_mib:.1} MiB > 105 MiB");
    assert!(idle_total_pct <= 0.1, "Idle CPU budget exceeded: {idle_total_pct:.3}% > 0.1%");
    assert!(scroll_total_pct <= 1.5, "Scroll CPU budget exceeded: {scroll_total_pct:.3}% > 1.5%");

    drop(r);
}

#[test]
fn r15_obsidian_socket_renders_tools_index_and_sheet_headers() {
    for s in &tools::DATA.sheets {
        assert!(
            s.image.as_deref().is_some_and(|id| !id.is_empty()),
            "sheet {} must define an icon for R15-1 Obsidian Socket",
            s.id
        );
    }
    let mut p = Panel::default();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(WIDTH + CARD, 796).unwrap();
    surface.tft_text = Some(Type::new().unwrap());

    let draw = |p: &Panel, surface: &Surface| -> (Vec<Hit>, usize) {
        let mut canvas = paint::Canvas {
            surface: paint::Target::Gdi(surface),
            panel: p,
            hits: vec![],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 796,
            focus: None,
            hover_index: None,
            scrollbar: None, picker_hits: None,
            hover: None,
            drag: None,
            clip_y: None,
            flyout: None,
        };
        canvas.draw().unwrap();
        for ([x, y, w, h], action) in &canvas.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= WIDTH && y + h <= 796,
                "clipped {action:?} at {x},{y} ({w}x{h})"
            );
        }
        (canvas.hits, canvas.scrollbar.map_or(0, |(_, limit)| limit))
    };

    // Tools index top & bottom
    p.act(Action::Open(Tab::Tools), None, false);
    let (hits_top, limit) = draw(&p, &surface);
    assert!(limit > 0, "Tools index should scroll at 796px height");
    assert!(hits_top.iter().any(|(_, a)| matches!(a, Action::Tool(tools::Edit::Open(Some(0))))));
    p.scroll(limit as isize, limit);
    let (hits_bot, _) = draw(&p, &surface);
    let last = tools::DATA.sheets.len() - 1;
    assert!(hits_bot.iter().any(|(_, a)| *a == Action::Tool(tools::Edit::Open(Some(last)))));

    // Sheet headers: Shop odds (neutral socket) + The Golden Egg (prismatic socket)
    for id in ["shop", "golden-egg"] {
        let idx = tools::DATA.sheets.iter().position(|s| s.id == id).unwrap();
        p.act(Action::Tool(tools::Edit::Open(Some(idx))), None, false);
        let (hits, _) = draw(&p, &surface);
        assert!(hits.iter().any(|(_, a)| *a == Action::Tool(tools::Edit::Open(None))));
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D probe for R15-1 Obsidian Socket screenshots + idle/scroll CPU & RAM"]
fn r15_icons_probe() {
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".research")
        .join("r15-icons");
    std::fs::create_dir_all(&out_dir).unwrap();

    let mut p = loaded_probe_panel();
    for s in &tools::DATA.sheets {
        let id = s.image.as_deref().expect("sheet image");
        assert!(
            p.icons.get(id).is_some_and(Option::is_some),
            "loaded icon missing for sheet {} ({id})",
            s.id
        );
    }
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };

    p.act(Action::Open(Tab::Tools), None, false);
    let win = layout(game, &p).window;
    let bg = stand_in_background(win, Some(&p));
    let mut bg_bytes = vec![0u8; (win.width * win.height * 4) as usize];
    unsafe {
        GdiFlush();
        assert_ne!(
            GetBitmapBits(
                bg.surface.as_ref().unwrap().bitmap,
                bg_bytes.len() as i32,
                bg_bytes.as_mut_ptr().cast(),
            ),
            0
        );
    }
    drop(bg);

    let save = |r: &mut Renderer, name: &str, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let b = l.window;
        assert_eq!(b.width, win.width);
        assert!(b.height <= win.height);
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for (j, px) in pixels.chunks_exact_mut(4).enumerate() {
            px.swap(0, 2);
            for i in 0..3 {
                let back = bg_bytes[4 * j + (2 - i)] as u16;
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * back / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out_dir.join(format!("{name}.png"));
        image::save_buffer(
            &path,
            &pixels,
            b.width as u32,
            b.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    };

    // 1. Tools index scrolled top (hover The Golden Egg for hover-row parity)
    p.act(Action::Open(Tab::Tools), None, false);
    p.offsets[Tab::Tools as usize] = 0;
    let egg_idx = tools::DATA.sheets.iter().position(|s| s.id == "golden-egg").unwrap();
    input.hover = Some(Action::Tool(tools::Edit::Open(Some(egg_idx))));
    save(&mut r, "tools-index-top", &p, &mut input);

    // 2. Tools index scrolled bottom
    input.hover = None;
    let limit = input.scroll_limit;
    assert!(limit > 0, "Tools index must scroll");
    p.scroll(limit as isize, limit);
    save(&mut r, "tools-index-bottom", &p, &mut input);

    // 3. Sheet header: Shop odds (neutral socket + reroll_default)
    let shop_idx = tools::DATA.sheets.iter().position(|s| s.id == "shop").unwrap();
    p.act(Action::Tool(tools::Edit::Open(Some(shop_idx))), None, false);
    save(&mut r, "header-shop", &p, &mut input);

    // 4. Sheet header: The Golden Egg (prismatic gradient rim socket + DA_GoldenEgg)
    p.act(Action::Tool(tools::Edit::Open(Some(egg_idx))), None, false);
    save(&mut r, "header-golden-egg", &p, &mut input);

    drop(bg_bytes);

    tools_performance("r15", &mut r, &mut p, &mut input, game);
}

#[cfg(feature = "d2d")]
pub(super) fn loaded_probe_panel() -> Panel {
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    drop(runtime);
    p
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen R16-C tab captures and process CPU/RAM budgets"]
fn r16c_tabs_probe() {
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.research/r16c-tabs");
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let tabs: Vec<_> = Tab::enabled(p.settings).collect();
    assert_eq!(tabs.len(), 6);
    // Measure the loaded overlay before allocating screenshot staging bitmaps.
    p.act(Action::Open(Tab::Tools), None, false);
    present(&mut r, &p, &mut input, game).unwrap();
    let start = Instant::now();
    let cpu = crate::overlay::probe::cpu_ms();
    let mut frames = 0;
    for &tab in &tabs {
        input.hover = Some(Action::Open(tab));
        p.act(Action::Open(tab), None, false);
        for _ in 0..12 {
            present(&mut r, &p, &mut input, game).unwrap();
            frames += 1;
            std::thread::sleep(Duration::from_millis(20));
            if !r.gpu.as_ref().unwrap().animating() { break; }
        }
    }
    let cores = std::thread::available_parallelism().unwrap().get() as f64;
    let pct = (crate::overlay::probe::cpu_ms()-cpu) / (start.elapsed().as_secs_f64()*10.*cores);
    println!("r16c switch_cpu={pct:.3}% frames={frames}");
    input.hover = None;
    tools_performance("r16c", &mut r, &mut p, &mut input, game);

    let w = WIDTH + 28;
    let h = 132;
    let bg = stand_in_background(Bounds { width: w, height: h, ..game }, Some(&p));
    let mut pixels = vec![0u8; (w*h*4) as usize];
    unsafe {
        GdiFlush();
        assert_ne!(GetBitmapBits(bg.surface.as_ref().unwrap().bitmap, pixels.len() as i32,
            pixels.as_mut_ptr().cast()), 0);
    }
    drop(bg);
    for (i, tab) in tabs.iter().copied().chain([Tab::Plan, Tab::Tools]).enumerate() {
        p.act(Action::Open(tab), None, false);
        input.hover = (i == 6).then_some(Action::Open(Tab::Items));
        present(&mut r, &p, &mut input, game).unwrap();
        let hits: Vec<_> = input.hits.iter().filter(|(_,a)| matches!(a, Action::Open(_))).collect();
        assert_eq!(hits.len(), 6);
        assert!(input.hit_index(22, 22).is_none());
        for (([x,y,width,height], action), expected) in hits.iter().copied().zip(Tab::enabled(p.settings)) {
            assert_eq!(action, &Action::Open(expected));
            assert_eq!((*y, *height), (5, 34));
            assert!((*width - hits[0].0[2]).abs() <= 1);
            assert_eq!(input.hits[input.hit_index(x+width/2, 22).unwrap()].1, *action);
        }
        let l = layout(game, &p);
        let fg = r.gpu.as_ref().unwrap().pixels().unwrap();
        let mut shot = pixels.clone();
        for (j, px) in shot.chunks_exact_mut(4).enumerate() {
            let x = j as i32 % w - 14;
            let y = j as i32 / w - 14;
            if (0..WIDTH).contains(&x) && (0..l.window.height).contains(&y) {
                let k = ((y*l.window.width + l.offset+x)*4) as usize;
                for c in 0..3 {
                    px[c] = fg[k+c].saturating_add(((255-fg[k+3] as u16)*px[c] as u16/255) as u8);
                }
            }
            px.swap(0,2);
            px[3] = 255;
        }
        let name = ["planner","comps","items","augments","stats","tools","hover","hidden"][i];
        image::save_buffer(out.join(format!("{name}.png")), &shot, w as u32, h as u32, image::ColorType::Rgba8).unwrap();
    }
}

#[cfg(feature = "d2d")]
fn tools_performance(name: &str, r: &mut Renderer, p: &mut Panel, input: &mut Input, game: Bounds) {
    // Measure idle CPU (2s, 20ms poll, 0 redraws) and scroll CPU (2s scrolling Tools index).
    let cores = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get) as f64;
    p.act(Action::Tool(tools::Edit::Open(None)), None, false);
    p.offsets[Tab::Tools as usize] = 0;
    std::thread::sleep(Duration::from_millis(200));
    present(r, p, input, game).unwrap();
    let idle_cpu0 = crate::overlay::probe::cpu_ms();
    let idle_t0 = Instant::now();
    let mut idle_redraws = 0usize;
    while idle_t0.elapsed() < Duration::from_secs(2) {
        let dirty = input.poll(r.hwnd, p, game)
            || r.gpu.as_ref().is_some_and(|g| g.animating());
        if dirty {
            present(r, p, input, game).unwrap();
            idle_redraws += 1;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let idle_cpu_ms = crate::overlay::probe::cpu_ms() - idle_cpu0;
    let idle_elapsed_ms = idle_t0.elapsed().as_secs_f64() * 1000.0;
    let idle_total_pct = idle_cpu_ms / (idle_elapsed_ms * cores) * 100.0;
    let idle_core_pct = idle_cpu_ms / idle_elapsed_ms * 100.0;

    assert!(input.scroll_limit > 0, "Tools index should scroll");
    let scroll_cpu0 = crate::overlay::probe::cpu_ms();
    let scroll_t0 = Instant::now();
    let mut scroll_frames = 0usize;
    while scroll_t0.elapsed() < Duration::from_secs(2) {
        let step = if (scroll_frames / 3) % 2 == 0 { 1 } else { -1 };
        p.scroll(step, input.scroll_limit);
        present(r, p, input, game).unwrap();
        scroll_frames += 1;
        std::thread::sleep(Duration::from_millis(100));
    }
    let scroll_cpu_ms = crate::overlay::probe::cpu_ms() - scroll_cpu0;
    let scroll_elapsed_ms = scroll_t0.elapsed().as_secs_f64() * 1000.0;
    let scroll_total_pct = scroll_cpu_ms / (scroll_elapsed_ms * cores) * 100.0;
    let scroll_core_pct = scroll_cpu_ms / scroll_elapsed_ms * 100.0;

    let mut sys = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        false,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    let ram_mib = sys.process(pid).unwrap().memory() as f64 / (1024.0 * 1024.0);

    println!(
        "{name}_perf: ram={ram_mib:.1}MiB idle_cpu={idle_total_pct:.3}% (1core={idle_core_pct:.3}%, redraws={idle_redraws}) scroll_cpu={scroll_total_pct:.3}% (1core={scroll_core_pct:.3}%, frames={scroll_frames})"
    );
    assert_eq!(idle_redraws, 0);
    assert!(ram_mib <= 105.0, "RAM budget exceeded: {ram_mib:.1} MiB > 105 MiB");
    assert!(idle_total_pct <= 0.1, "Idle CPU budget exceeded: {idle_total_pct:.3}% > 0.1%");
    assert!(scroll_total_pct <= 1.5, "Scroll CPU budget exceeded: {scroll_total_pct:.3}% > 1.5%");
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D probe for full-colour augment art before/after screenshots + idle/scroll CPU & RAM"]
fn silver_art_probe() {
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let out_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join(".research")
        .join("silver-art");
    std::fs::create_dir_all(&out_dir).unwrap();

    let mut p = Panel::default();
    let (tx, rx) = mpsc::channel();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    runtime.block_on(data::load(tx));
    for update in rx {
        p.receive(update);
    }
    drop(runtime);
    for s in &tools::DATA.sheets {
        let id = s.image.as_deref().expect("sheet image");
        assert!(
            p.icons.get(id).is_some_and(Option::is_some),
            "loaded icon missing for sheet {} ({id})",
            s.id
        );
    }
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };

    p.act(Action::Open(Tab::Tools), None, false);
    let win = layout(game, &p).window;
    let bg = stand_in_background(win, Some(&p));
    let mut bg_bytes = vec![0u8; (win.width * win.height * 4) as usize];
    unsafe {
        GdiFlush();
        assert_ne!(
            GetBitmapBits(
                bg.surface.as_ref().unwrap().bitmap,
                bg_bytes.len() as i32,
                bg_bytes.as_mut_ptr().cast(),
            ),
            0
        );
    }
    drop(bg);

    let save = |r: &mut Renderer, name: &str, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let b = l.window;
        assert_eq!(b.width, win.width);
        assert!(b.height <= win.height);
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for (j, px) in pixels.chunks_exact_mut(4).enumerate() {
            px.swap(0, 2);
            for i in 0..3 {
                let back = bg_bytes[4 * j + (2 - i)] as u16;
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * back / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out_dir.join(format!("{name}.png"));
        image::save_buffer(
            &path,
            &pixels,
            b.width as u32,
            b.height as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
        println!("saved {}", path.display());
    };

    // The "before" shots emulate the pre-fix loader: one flat rarity colour filled by art alpha.
    // SWAPPER_SILVER_PERF_ONLY skips the shots so their icon clones stay out of the RAM number.
    let shots = std::env::var_os("SWAPPER_SILVER_PERF_ONLY").is_none();
    let after_icons = if shots { p.icons.clone() } else { Default::default() };
    let flat_icons = if !shots { Default::default() } else {
        let catalog = p.catalog.as_ref().unwrap();
        let mut icons = after_icons.clone();
        for (id, icon) in &mut icons {
            let Some(asset) = catalog.assets.augments.get(id) else { continue };
            let tier = catalog.augment_tiers.get(id).copied().or(asset.tier);
            for (x, y, px) in icon.iter_mut().flat_map(|i| i.enumerate_pixels_mut()) {
                let [r, g, b] = match tier {
                    Some(2) => [248, 197, 62],
                    Some(3) => {
                        let t = (x + y).saturating_sub(32).min(64);
                        [(255 - 142 * t / 64) as u8, (145 + 67 * t / 64) as u8, (216 + 39 * t / 64) as u8]
                    }
                    _ => [213, 222, 230],
                };
                px.0 = [b, g, r, px[3]];
            }
        }
        icons
    };
    for (phase, icons) in [("before", flat_icons), ("after", after_icons.clone())] {
        if !shots {
            break;
        }
        p.icons = icons;
        // The GPU caches bitmaps by icon id, so each phase needs a fresh renderer.
        r = Renderer::create(true).unwrap();
        p.act(Action::Open(Tab::Augments), None, false);
        present(&mut r, &p, &mut input, game).unwrap();
        click(&r, &mut input, &mut p, game, Action::Kind(Some(1)));
        p.offsets[Tab::Augments as usize] = 0;
        save(&mut r, &format!("augments-silver-{phase}"), &p, &mut input);
        click(&r, &mut input, &mut p, game, Action::Kind(None));
        p.act(Action::Open(Tab::Tools), None, false);
        p.offsets[Tab::Tools as usize] = 0;
        save(&mut r, &format!("tools-index-{phase}"), &p, &mut input);
    }
    if shots {
        p.icons = after_icons;
        r = Renderer::create(true).unwrap();
    }
    p.act(Action::Open(Tab::Augments), None, false);
    present(&mut r, &p, &mut input, game).unwrap();
    click(&r, &mut input, &mut p, game, Action::Kind(Some(1)));
    p.offsets[Tab::Augments as usize] = 0;
    present(&mut r, &p, &mut input, game).unwrap();

    drop(bg_bytes);

    // Measure idle CPU (2s, 20ms poll, 0 redraws) and scroll CPU (2s scrolling Tools index).
    let cores = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get) as f64;
    std::thread::sleep(Duration::from_millis(200));
    present(&mut r, &p, &mut input, game).unwrap();
    let idle_cpu0 = crate::overlay::probe::cpu_ms();
    let idle_t0 = Instant::now();
    let mut idle_redraws = 0usize;
    while idle_t0.elapsed() < Duration::from_secs(2) {
        let dirty = input.poll(r.hwnd, &mut p, game)
            || r.gpu.as_ref().is_some_and(|g| g.animating());
        if dirty {
            present(&mut r, &p, &mut input, game).unwrap();
            idle_redraws += 1;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let idle_cpu_ms = crate::overlay::probe::cpu_ms() - idle_cpu0;
    let idle_elapsed_ms = idle_t0.elapsed().as_secs_f64() * 1000.0;
    let idle_total_pct = idle_cpu_ms / (idle_elapsed_ms * cores) * 100.0;
    let idle_core_pct = idle_cpu_ms / idle_elapsed_ms * 100.0;

    assert!(input.scroll_limit > 0, "Silver grid should scroll");
    let scroll_cpu0 = crate::overlay::probe::cpu_ms();
    let scroll_t0 = Instant::now();
    let mut scroll_frames = 0usize;
    while scroll_t0.elapsed() < Duration::from_secs(2) {
        let step = if (scroll_frames / 3) % 2 == 0 { 1 } else { -1 };
        p.scroll(step, input.scroll_limit);
        present(&mut r, &p, &mut input, game).unwrap();
        scroll_frames += 1;
        std::thread::sleep(Duration::from_millis(100));
    }
    let scroll_cpu_ms = crate::overlay::probe::cpu_ms() - scroll_cpu0;
    let scroll_elapsed_ms = scroll_t0.elapsed().as_secs_f64() * 1000.0;
    let scroll_total_pct = scroll_cpu_ms / (scroll_elapsed_ms * cores) * 100.0;
    let scroll_core_pct = scroll_cpu_ms / scroll_elapsed_ms * 100.0;

    let mut sys = sysinfo::System::new();
    let pid = sysinfo::Pid::from_u32(std::process::id());
    sys.refresh_processes_specifics(
        sysinfo::ProcessesToUpdate::Some(&[pid]),
        false,
        sysinfo::ProcessRefreshKind::nothing().with_memory(),
    );
    let ram_mib = sys.process(pid).unwrap().memory() as f64 / (1024.0 * 1024.0);

    println!(
        "silver_art_perf: ram={ram_mib:.1}MiB idle_cpu={idle_total_pct:.3}% (1core={idle_core_pct:.3}%, redraws={idle_redraws}) scroll_cpu={scroll_total_pct:.3}% (1core={scroll_core_pct:.3}%, frames={scroll_frames})"
    );
    assert!(shots || ram_mib <= 105.0, "RAM budget exceeded: {ram_mib:.1} MiB > 105 MiB");
    assert!(idle_total_pct <= 0.1, "Idle CPU budget exceeded: {idle_total_pct:.3}% > 0.1%");
    assert!(scroll_total_pct <= 1.5, "Scroll CPU budget exceeded: {scroll_total_pct:.3}% > 1.5%");

    drop(r);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of Comps tab with held items, square icon toggle, and family icon buttons"]
fn comp_row_fit_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::ItemStart(true), None, false);
    p.act(Action::HoldItem("DA_Component_BFSword".into()), None, false);
    p.act(Action::HoldItem("DA_Component_FryingPan".into()), None, false);
    for scale in [100u8, 80u8] {
        p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale, ..Default::default() });
        present(&mut r, &p, &mut input, game).unwrap();
        let l = layout(game, &p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let win_w = l.window.width as usize;
        let win_h = l.window.height as usize;
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                let bg = [0x10u16, 0x11u16, 0x19u16];
                rgba[dst] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
                rgba[dst + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
                rgba[dst + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
                rgba[dst + 3] = 255;
            }
        }
        image::save_buffer(
            out.join(format!("comps-held-{scale}.png")),
            &rgba,
            panel_w as u32,
            win_h as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of Items -> Item tiers tab with square loot-asset family icon buttons"]
fn item_tiers_filter_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.act(Action::Open(Tab::Items), None, false);
    p.act(Action::Recipes(false), None, false);
    p.act(Action::Kind(Some(2)), None, false);
    for scale in [100u8, 80u8] {
        p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale, ..Default::default() });
        present(&mut r, &p, &mut input, game).unwrap();
        let l = layout(game, &p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let win_w = l.window.width as usize;
        let win_h = l.window.height as usize;
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                let bg = [0x10u16, 0x11u16, 0x19u16];
                rgba[dst] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
                rgba[dst + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
                rgba[dst + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
                rgba[dst + 3] = 255;
            }
        }
        image::save_buffer(
            out.join(format!("items-tiers-{scale}.png")),
            &rgba,
            panel_w as u32,
            win_h as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of Planner item tooltip with neutral stat icon chips"]
fn item_tooltip_stats_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.act(Action::Open(Tab::Items), None, false);
    p.act(Action::Recipes(false), None, false);
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    for (slug, id) in [
        ("steraks", "DA_SteraksGage"), ("bloodthirster", "DA_Bloodthirster"), ("justice", "DA_HandOfJusticeRadiant"),
        ("garen", "DA_Garen19"), ("slot", "DA_Vayne19"),
        ("comps", ""), ("comp", ""),
    ] {
        if slug == "garen" {
            p.act(Action::Open(Tab::Plan), None, false);
            for unit in ["DA_Vayne19", "DA_19_Ahri", "DA_Alune19"] { p.act(Action::Add(unit.into()), None, false); }
            input.hover = Some(Action::Add(id.into()));
        } else if slug == "slot" {
            let cell = p.units.iter().find(|u| u.api_name == id).and_then(|u| u.board_index).unwrap();
            p.act(Action::ItemSlot(Some((cell, 1))), None, false);
            input.hover = None;
        } else if slug == "comps" {
            p.act(Action::Open(Tab::Comps), None, false);
        } else if slug == "comp" {
            let open = p.comps.iter().find(|c| c.source == Source::TftAcademy).unwrap().id.clone();
            p.act(Action::CompDetail(Some(open)), None, false);
        } else {
            input.hover = Some(Action::Detail(id.into()));
        }
        present(&mut r, &p, &mut input, game).unwrap();
        let l = layout(game, &p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let win_w = l.window.width as usize;
        let win_h = l.window.height as usize;
        let mut rgba = vec![0u8; win_w * win_h * 4];
        for i in 0..(win_w * win_h) {
            let src = i * 4;
            let a = pixels[src + 3] as u16;
            let bg = [0x10u16, 0x11u16, 0x19u16];
            rgba[src] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
            rgba[src + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
            rgba[src + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
            rgba[src + 3] = 255;
        }
        image::save_buffer(
            out.join(format!("item-tooltip-{slug}-100.png")),
            &rgba,
            win_w as u32,
            win_h as u32,
            image::ColorType::Rgba8,
        )
        .unwrap();
    }
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of Top users on the item hover card and the item page"]
fn item_users_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.act(Action::Open(Tab::Items), None, false);
    p.act(Action::Recipes(false), None, false);
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let catalog = p.catalog.as_ref().unwrap().clone();
    let item = "DA_HandOfJusticeRadiant";
    let all = item_users::fixture_rows(item, &catalog);
    assert!(!all.is_empty(), "fixture must parse users with the catalog");
    let mut top = all.clone();
    item_users::top_users(&mut top);
    assert_eq!(
        top.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(),
        ["DA_Qiyana19", "DA_Graves19", "DA_Jax19", "DA_Viego19", "DA_Akali_TrueDamage19"]
    );

    let save_card = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let mut rgba = vec![0u8; win_w * win_h * 4];
        for i in 0..(win_w * win_h) {
            let src = i * 4;
            let a = pixels[src + 3] as u16;
            let bg = [0x10u16, 0x11, 0x19];
            rgba[src] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
            rgba[src + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
            rgba[src + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
            rgba[src + 3] = 255;
        }
        let path = out.join(format!("{name}-100.png"));
        image::save_buffer(&path, &rgba, win_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    let save_page = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                let bg = [0x10u16, 0x11, 0x19];
                rgba[dst] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
                rgba[dst + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
                rgba[dst + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
                rgba[dst + 3] = 255;
            }
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &rgba, panel_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };

    // Hover card states, anchored at the default top row like the wireframe.
    input.hover = Some(Action::Detail(item.into()));
    p.item_users.set_hover(Some(item), false, top.clone());
    input.hits.clear();
    save_card("card-loaded", &mut r, &p, &mut input);

    input.hits.clear();
    p.item_users.set_hover(Some(item), true, vec![]);
    save_card("card-loading", &mut r, &p, &mut input);

    input.hits.clear();
    p.item_users.set_hover(Some(item), false, vec![]);
    save_card("card-no-users", &mut r, &p, &mut input);

    let long = catalog.assets.items.iter()
        .filter(|(id, _)| item_users::is_item_with_users(id, &catalog))
        .max_by_key(|(_, a)| a.description.as_deref().map_or(0, |d| d.len()))
        .map(|(id, _)| id.clone()).unwrap();
    p.item_users.set_hover(Some(&long), false, top.clone());
    input.hover = Some(Action::Detail(long));
    input.hits.clear();
    save_card("card-long-text", &mut r, &p, &mut input);
    input.hover = None;

    // Item page states.
    p.act(Action::Detail(item.into()), None, false);
    assert!(p.item_page_open());
    save_page("page-loading-100", &mut r, &p, &mut input);

    p.item_users.set_page(vec![], false, true);
    save_page("page-failed-100", &mut r, &p, &mut input);

    p.item_users.set_page(all.clone(), false, false);
    save_page("page-games-100", &mut r, &p, &mut input);
    assert!(input.scroll_limit > 0, "fixture users should scroll the page");
    p.scroll(12, input.scroll_limit);
    save_page("page-scrolled-100", &mut r, &p, &mut input);
    p.scroll(-12, input.scroll_limit);

    p.act(Action::SortUsers(item_users::Column::Avg), None, false);
    save_page("page-average-100", &mut r, &p, &mut input);
    p.act(Action::SortUsers(item_users::Column::Games), None, false);
    p.item_users.page.as_mut().unwrap().stale = true;
    save_page("page-cached-100", &mut r, &p, &mut input);
    p.item_users.page.as_mut().unwrap().stale = false;

    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 80, ..Default::default() });
    save_page("page-games-80", &mut r, &p, &mut input);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of Bamboo comps and the comp Items and tips tab"]
fn comp_items_tips_preview_probe() {
    use super::bamboo::{row_items, GuideStatus, ItemsTipsView, ROW_LABELS};
    use super::plan::CompTab;
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let root = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_DATA_DIR").expect("Set SWAPPER_DATA_DIR to a scratch dir"),
    );
    assert_eq!(crate::vault::data_root().unwrap(), root);
    let mut p = loaded_probe_panel();
    assert!(p.icons.get("Bamboo").is_some_and(Option::is_some), "Bamboo source icon");
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let guide = runtime
        .block_on(crate::tft::tft_bamboo_tips(None))
        .expect("real Bamboo guide from cached provider data");
    drop(runtime);
    p.bamboo.set_guide(guide);
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let save = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                let bg = [0x10u16, 0x11, 0x19];
                rgba[dst] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
                rgba[dst + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
                rgba[dst + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
                rgba[dst + 3] = 255;
            }
        }
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &rgba, panel_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    let wheel_down = |r: &mut Renderer, p: &mut Panel, input: &mut Input| {
        let before = p.offsets[Tab::Comps as usize];
        unsafe {
            assert_ne!(PostMessageW(r.hwnd, WM_MOUSEWHEEL, (0xff88u32 << 16) as usize, 0), 0);
        }
        assert!(input.poll(r.hwnd, p, game));
        present(r, p, input, game).unwrap();
        assert!(p.offsets[Tab::Comps as usize] > before);
    };
    let renderable = |view: &ItemsTipsView| {
        view.columns.iter().any(|column| {
            (0..ROW_LABELS.len()).any(|key| !row_items(column.items.as_ref(), key).is_empty())
        })
    };

    // Bamboo as the sixth source in the Comps tab, list and grid modes.
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Provider(Source::Bamboo), None, false);
    input.hover = None;
    save("comps-bamboo-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::Provider(Source::Bamboo)));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::BambooCredit));
    p.act(Action::Overview(true), None, false);
    input.hover = None;
    save("comps-bamboo-grid-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::BambooCredit));
    p.act(Action::Overview(false), None, false);

    // One Bamboo comp for loaded, scrolled, 80%, loading and failed states.
    let bamboo = p
        .comps
        .iter()
        .filter(|c| c.source == Source::Bamboo)
        .filter(|c| renderable(&p.items_tips_view(c)))
        .max_by_key(|c| {
            let view = p.items_tips_view(c);
            let rows: usize = view
                .columns
                .iter()
                .map(|column| {
                    (0..ROW_LABELS.len())
                        .filter(|&key| !row_items(column.items.as_ref(), key).is_empty())
                        .count()
                })
                .sum();
            view.columns.len() * 1000 + view.tips.len() * 100 + rows
        })
        .expect("a Bamboo comp with itemization rows")
        .clone();
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Provider(Source::Bamboo), None, false);
    p.act(Action::CompDetail(Some(bamboo.id.clone())), None, false);
    p.act(Action::CompTabTo(CompTab::Items), None, false);
    input.hover = None;
    save("comp-items-tips-bamboo-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompTabTo(CompTab::Guide)));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompTabTo(CompTab::Items)));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompDetail(None)));
    assert!(input.scroll_limit > 0, "Items and tips content should scroll");

    // Wheel input to the footer, then check the credit and final rows are hit-testable.
    let mut guard = 0;
    while p.offsets[Tab::Comps as usize] < input.scroll_limit && guard < 100 {
        wheel_down(&mut r, &mut p, &mut input);
        guard += 1;
    }
    assert_eq!(p.offsets[Tab::Comps as usize], input.scroll_limit);
    let view = p.items_tips_view(&bamboo);
    save("comp-items-tips-bamboo-scrolled-100", &mut r, &p, &mut input);
    assert!(p.offsets[Tab::Comps as usize] == input.scroll_limit);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::BambooCredit));
    if let Some(column) = view.columns.last() {
        if let Some(key) = (0..ROW_LABELS.len()).rev().find(|&key| !row_items(column.items.as_ref(), key).is_empty()) {
            if let Some(id) = row_items(column.items.as_ref(), key).last() {
                assert!(
                    input.hits.iter().any(|(_, a)| *a == Action::Detail(id.clone())),
                    "last row item {id} should be visible and hit-testable"
                );
            }
        }
    }
    if let Some(tip) = view.tips.last() {
        if let Some(subject) = tip.subject.as_deref().filter(|subject| !subject.is_empty()) {
            assert!(input.hits.iter().any(|(_, a)| *a == Action::Detail(subject.to_owned())));
        }
    }

    p.act(Action::CompTabTo(CompTab::Items), None, false);
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 80, ..Default::default() });
    input.hover = None;
    save("comp-items-tips-bamboo-80", &mut r, &p, &mut input);
    assert!(input.scroll_limit > 0, "Items and tips content should scroll at 80");
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompDetail(None)));

    // One non-Bamboo comp with the tab present.
    p.act(Action::CompTabTo(CompTab::Items), None, false);
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let academy = p
        .comps
        .iter()
        .filter(|c| c.source == Source::TftAcademy)
        .filter(|c| {
            let view = p.items_tips_view(c);
            view.visible && renderable(&view)
        })
        .max_by_key(|c| {
            let view = p.items_tips_view(c);
            view.columns.len() * 100 + view.tips.len() * 10
        })
        .expect("a TFT Academy comp with the Items and tips tab")
        .clone();
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Provider(Source::TftAcademy), None, false);
    p.act(Action::CompDetail(Some(academy.id.clone())), None, false);
    p.act(Action::CompTabTo(CompTab::Items), None, false);
    input.hover = None;
    save("comp-items-tips-academy-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompTabTo(CompTab::Guide)));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompDetail(None)));

    // Same Bamboo comp in loading and failed states.
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Provider(Source::Bamboo), None, false);
    p.act(Action::CompDetail(Some(bamboo.id.clone())), None, false);
    p.act(Action::CompTabTo(CompTab::Items), None, false);
    p.bamboo.set_status(GuideStatus::Loading);
    input.hover = None;
    save("comp-items-tips-bamboo-loading-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompTabTo(CompTab::Items)));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompDetail(None)));
    p.bamboo.set_status(GuideStatus::Failed);
    save("comp-items-tips-bamboo-failed-100", &mut r, &p, &mut input);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::BambooGuideRetry));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::CompTabTo(CompTab::Guide)));
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of the planner's Augments segment"]
fn planner_augments_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let save = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input, game: Bounds| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                for (i, bg) in [0x10u16, 0x11, 0x19].into_iter().enumerate() {
                    rgba[dst + i] = pixels[src + 2 - i].saturating_add(((255 - a) * bg / 255) as u8);
                }
                rgba[dst + 3] = 255;
            }
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &rgba, panel_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    let full = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let short = Bounds { x: -20000, y: -20000, width: 1280, height: 720 };
    p.act(Action::Open(Tab::Plan), None, false);
    p.load_pin(Some("tftacademy:set-19-vayne-graves".into()));
    assert!(p.guide.as_ref().is_some_and(|g| !g.augments.is_empty()));
    save("1-units", &mut r, &p, &mut input, full);
    click(&r, &mut input, &mut p, full, Action::Guide(true));
    save("2-guide", &mut r, &p, &mut input, full);
    click(&r, &mut input, &mut p, full, Action::CompAugments);
    save("3-augments", &mut r, &p, &mut input, full);
    click(&r, &mut input, &mut p, full, Action::Kind(Some(2)));
    save("4-augments-gold", &mut r, &p, &mut input, full);
    p.load_pin(Some("tftacademy:set-19-backstage-access".into()));
    p.act(Action::Kind(None), None, false);
    p.act(Action::CompAugments, None, false);
    save("5-augments-long", &mut r, &p, &mut input, full);
    assert!(input.scroll_limit > 0, "Long list should scroll");
    p.scroll(input.scroll_limit as isize, input.scroll_limit);
    save("6-augments-long-end", &mut r, &p, &mut input, full);
    p.scroll(-(input.scroll_limit as isize), input.scroll_limit);
    save("7-augments-short-screen", &mut r, &p, &mut input, short);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of the planner trait chips with gold, silver, bronze and inactive traits"]
fn planner_traits_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let save = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                for (i, bg) in [0x10u16, 0x11, 0x19].into_iter().enumerate() {
                    rgba[dst + i] = pixels[src + 2 - i].saturating_add(((255 - a) * bg / 255) as u8);
                }
                rgba[dst + 3] = 255;
            }
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &rgba, panel_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    p.act(Action::Open(Tab::Plan), None, false);
    let team = preview_plan_team(&p);
    assert!(!team.is_empty(), "preview team");
    p.units = team;
    p.guide = None;
    p.pin = None;
    p.edited = true;
    input.hover = None;
    save("planner-traits", &mut r, &p, &mut input);
    input.hover = input.hits.iter()
        .find(|(_, a)| matches!(a, Action::Detail(id) if p.catalog.as_ref().unwrap().trait_breakpoints.contains_key(id)))
        .map(|(_, a)| a.clone());
    save("planner-traits-hover", &mut r, &p, &mut input);
    input.hover = None;
    p.configure(TftSettings { scale: 150, ..p.settings });
    save("planner-traits-short", &mut r, &p, &mut input);
}

// Mirrors the fielded-trait counting in paint/planner.rs `all_traits` to pick a preview team.
#[cfg(feature = "d2d")]
fn preview_plan_team(p: &Panel) -> Vec<crate::tft::model::Unit> {
    use std::collections::BTreeMap;
    let c = p.catalog.as_ref().expect("preview catalog");
    let states = |team: &[String]| -> Vec<(u16, u8)> {
        let mut totals: BTreeMap<&str, u16> = BTreeMap::new();
        for id in team {
            for (trait_id, n) in c.champion_traits.get(id).into_iter().flatten() {
                *totals.entry(trait_id.as_str()).or_insert(0) += u16::from(*n);
            }
        }
        totals
            .into_iter()
            .map(|(id, count)| {
                let breaks: &[u8] = c.trait_breakpoints.get(id).map_or(&[], Vec::as_slice);
                let colors: &[u8] = c.assets.trait_colors.get(id).map_or(&[], Vec::as_slice);
                let mut reached = 0u8;
                let mut tone = 0u8;
                for (i, &need) in breaks.iter().enumerate() {
                    if need > reached && u16::from(need) <= count {
                        reached = need;
                        tone = colors.get(i).copied().unwrap_or([1, 3, 5, 6][i.min(3)]);
                    }
                }
                (count, tone)
            })
            .collect()
    };
    let score = |team: &[String]| -> u8 {
        let rows = states(team);
        let has = |tone: u8| rows.iter().any(|&(_, t)| t == tone);
        u8::from(has(5) || has(4))
            + u8::from(has(3))
            + u8::from(has(1))
            + u8::from(rows.iter().any(|&(_, t)| t == 0))
    };
    let candidates: Vec<String> = c
        .assets
        .champion_costs
        .iter()
        .filter(|(id, _)| c.shop_champion(id) && p.playable(id))
        .map(|(id, _)| id.clone())
        .collect();
    let mut best: Vec<String> = Vec::new();
    let mut best_score = 0u8;
    let mut beam: Vec<Vec<String>> = vec![Vec::new()];
    'search: for _ in 0..9 {
        let mut next: Vec<(u8, Vec<String>)> = Vec::new();
        for team in &beam {
            for id in &candidates {
                if team.iter().any(|u| u == id) {
                    continue;
                }
                let mut trial = team.clone();
                trial.push(id.clone());
                trial.sort();
                let s = score(&trial);
                if s > best_score {
                    best_score = s;
                    best = trial.clone();
                }
                if s == 4 {
                    break 'search;
                }
                next.push((s, trial));
            }
        }
        next.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        next.dedup_by(|a, b| a.1 == b.1);
        next.truncate(24);
        beam = next.into_iter().map(|(_, team)| team).collect();
    }
    assert_eq!(best_score, 4, "need gold, silver, bronze and inactive traits");
    let mut team: Vec<crate::tft::model::Unit> = best
        .into_iter()
        .map(|api_name| crate::tft::model::Unit { api_name, stars: Some(2), items: vec![], board_index: None })
        .collect();
    crate::tft::auto_place(&mut team, None, Some(c));
    team
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen D2D preview of the planner's Smeech mode"]
fn smeech_planner_preview_probe() {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let save = |name: &str, r: &mut Renderer, p: &Panel, input: &mut Input| {
        present(r, p, input, game).unwrap();
        let l = layout(game, p);
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= p.width() && y + h <= l.height,
                "clipped {action:?} in {name} at {x},{y} ({w}x{h})"
            );
        }
        let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        let panel_w = (p.width() as f32 * l.scale).round() as usize;
        let (win_w, win_h) = (l.window.width as usize, l.window.height as usize);
        let left = (l.x - l.window.x).max(0) as usize;
        let mut rgba = vec![0u8; panel_w * win_h * 4];
        for row in 0..win_h {
            for col in 0..panel_w {
                let src = (row * win_w + left + col) * 4;
                let dst = (row * panel_w + col) * 4;
                let a = pixels[src + 3] as u16;
                for (i, bg) in [0x10u16, 0x11, 0x19].into_iter().enumerate() {
                    rgba[dst + i] = pixels[src + 2 - i].saturating_add(((255 - a) * bg / 255) as u8);
                }
                rgba[dst + 3] = 255;
            }
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &rgba, panel_w as u32, win_h as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    p.act(Action::Open(Tab::Plan), None, false);
    let comp = p.comps.iter().find(|comp| comp.units.iter().filter(|u| p.playable(&u.api_name)).count() >= 8)
        .or_else(|| p.comps.iter().find(|comp| !comp.units.is_empty()))
        .expect("a comp with units").id.clone();
    p.load_pin(Some(comp));
    assert!(!p.roll_units().next().is_none());
    assert!(p.tools.smeech.as_ref().is_some_and(|unlock| !unlock.rows.is_empty()), "Smeech rows");
    save("smeech-1-plan-switch", &mut r, &p, &mut input);
    click(&r, &mut input, &mut p, game, Action::SmeechMode(true));
    assert!(p.smeech_mode);
    save("smeech-2-list", &mut r, &p, &mut input);
    let first = input.hits.iter().find_map(|(_, action)| match action {
        Action::SmeechPick(id) => Some(id.clone()),
        _ => None,
    }).expect("a Smeech row");
    click(&r, &mut input, &mut p, game, Action::SmeechPick(first));
    assert!(p.smeech_pick.is_some());
    save("smeech-3-picked", &mut r, &p, &mut input);
    let before = p.units.clone();
    p.act(Action::SmeechClearPick, None, false);
    assert!(p.smeech_pick.is_none() && p.units == before, "clear pick keeps the plan");
    p.act(Action::SmeechPage(0), None, false);
    p.guide = None;
    p.pin = None;
    p.units.clear();
    p.edited = false;
    p.smeech_filter = 0;
    save("smeech-4-empty-plan", &mut r, &p, &mut input);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Off-screen planner screenshots before and after a simulated new match. Needs a scratch SWAPPER_DATA_DIR."]
fn new_match_probe() {
    let out = Path::new(env!("CARGO_MANIFEST_DIR")).join("../.research/new-match");
    std::fs::create_dir_all(&out).unwrap();
    let mut p = loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    let mut save = |name: &str, p: &Panel| {
        present(&mut r, p, &mut input, game).unwrap();
        let b = layout(game, p).window;
        let mut pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
        for px in pixels.chunks_exact_mut(4) {
            px.swap(0, 2);
            for i in 0..3 {
                px[i] = px[i].saturating_add(((255 - px[3] as u16) * [41, 51, 52][i] / 255) as u8);
            }
            px[3] = 255;
        }
        let path = out.join(format!("{name}.png"));
        image::save_buffer(&path, &pixels, b.width as u32, b.height as u32, image::ColorType::Rgba8).unwrap();
        println!("saved {}", path.display());
    };
    let join = |p: &mut Panel, id| {
        let log = shop::ClientLog::fake(&[shop::line(0, &shop::join(id))]).poll();
        p.log_match(log.seen.as_deref(), log.joined.as_deref(), &log.stars);
    };
    join(&mut p, 1);
    let comp = p.comps.iter().find(|c| c.source == Source::TftAcademy).expect("a comp").id.clone();
    crate::tft::tft_pinned_comp_set(Some(comp.clone())).unwrap();
    p.load_pin(Some(comp));
    p.act(Action::Open(Tab::Plan), None, false);
    assert!(!p.units.is_empty());
    save("1-before-new-match", &p);
    join(&mut p, 2);
    assert!(p.units.is_empty() && p.pin.is_none());
    save("2-after-new-match", &p);
}

#[test]
fn explorer_panel_hit_area_spans_narrow_wide_width() {
    let mut p = Panel::default();
    p.tab = Tab::Explorer;
    let l = layout(GAME, &p);
    assert_eq!(l.hit_w, super::EXPLORER_WIDTH);
    assert_eq!(l.hit_w, 728);
    assert_eq!(l.hit_h, 774);
    p.tab = Tab::Comps;
    p.overview = true;
    let wide = layout(GAME, &p);
    assert_eq!(wide.hit_w, 1160);
    assert_eq!(wide.hit_h, 846);
    p.tab = Tab::Explorer;
    let restored = layout(GAME, &p);
    assert_eq!((restored.hit_w, restored.hit_h), (728, 774));
    p.minimized = true;
    let puck = layout(GAME, &p);
    assert_eq!(puck.hit_w, PUCK_IDLE);
}
