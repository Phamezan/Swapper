use super::*;
use crate::tft::model::Source;
use std::path::Path;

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
                let (b, _, h) = layout(game, &p);
                assert!(h >= 501 && b.x >= game.x && b.x + b.width <= game.x + game.width);
                assert!(b.y + b.height <= game.y + height * 85 / 100);
            }
        }
    }
}

fn click(r: &Renderer, input: &mut Input, p: &mut Panel, game: Bounds, a: Action) {
    let (b, s, _) = layout(game, p);
    let [x, y, w, h] = input
        .hits
        .iter()
        .rev()
        .find(|(_, act)| *act == a)
        .unwrap_or_else(|| panic!("Missing control {a:?}"))
        .0;
    let x = ((x + p.offset() + w / 2) as f32 * s) as isize;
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
    let (b, _, _) = layout(game, p);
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
            SourceConstantAlpha: (p.settings.opacity as u16 * 255 / 100) as u8,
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
    let dir = Path::new(&root).join("slice1");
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
    let mut requested = std::collections::BTreeSet::new();
    let mut show = |r: &mut Renderer, p: &mut Panel, input: &mut Input, game: Bounds| {
        present(r, p, input, game).unwrap();
        assert!(r.surface.as_ref().unwrap().tft_font.is_some());
        let (_, _, height) = layout(game, p);
        let width = p.width();
        for ([x, y, w, h], action) in &input.hits {
            assert!(
                *x >= 0 && *y >= 0 && x + w <= width && y + h <= height,
                "clipped {action:?} at {x},{y} ({w}x{h})"
            );
        }
        let icons: Vec<_> = std::mem::take(&mut input.missing)
            .into_iter()
            .filter(|(id, _)| requested.insert(id.clone()))
            .collect();
        if !icons.is_empty() {
            let (tx, rx) = mpsc::channel();
            runtime.block_on(data::art(tx, icons));
            for update in rx {
                p.receive(update);
            }
            present(r, p, input, game).unwrap();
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
        let mut r = Renderer::create(true).unwrap();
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
        assert_eq!(
            input
                .hits
                .iter()
                .filter(|(_, a)| matches!(a, Action::Add(_)))
                .count(),
            p.catalog
                .as_ref()
                .unwrap()
                .assets
                .champion_costs
                .iter()
                .filter(|(id, cost)| **cost > 0
                    || p.catalog
                        .as_ref()
                        .unwrap()
                        .champion_traits
                        .get(*id)
                        .is_some_and(|t| !t.is_empty()))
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
        for scale in [100, 125] {
            p.configure(TftSettings {
                scale,
                side: if scale == 100 {
                    TftSide::Left
                } else {
                    TftSide::Right
                },
                ..p.settings
            });
            for (action, label) in [
                (Action::Open(Tab::Comps), "comps"),
                (Action::Overview(true), "overview"),
                (Action::Provider(Source::LaCasita), "casita"),
                (Action::Provider(Source::MetaTft), "meta"),
                (Action::Provider(Source::TftHandbook), "handbook"),
                (Action::Overview(false), "list"),
                (Action::Open(Tab::Items), "items"),
                (Action::Recipes(false), "tiers"),
                (Action::Open(Tab::Augments), "augments"),
                (Action::Provider(Source::MetaTft), "aug-meta"),
                (Action::Provider(Source::TftHandbook), "aug-handbook"),
            ] {
                p.act(action, None, false);
                input.hover = None;
                show(&mut r, &mut p, &mut input, game);
                if p.tab == Tab::Comps && p.overview {
                    let source = p.comp_source.unwrap_or(Source::TftAcademy);
                    let count = p.comps.iter().filter(|c| c.source == source).count();
                    assert!(count > 0);
                    assert_eq!(
                        input
                            .hits
                            .iter()
                            .filter(|(_, a)| matches!(a, Action::Pin(_)))
                            .count(),
                        count
                    );
                }
                if matches!(label, "comps" | "tiers" | "augments" | "items" | "meta") {
                    input.hover = input
                        .hits
                        .iter()
                        .find(|(_, a)| matches!(a, Action::Pin(_) | Action::Detail(_)))
                        .map(|h| h.1.clone());
                    show(&mut r, &mut p, &mut input, game);
                }
                save(&format!("{label}-{scale}"), &r, &p);
            }
            p.act(Action::Recipes(true), None, false);
            p.comp_source = None;
            p.aug_source = None;
        }
        p.act(Action::Open(Tab::Comps), None, false);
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
        let (tx, rx) = mpsc::channel();
        runtime.block_on(data::guide(tx, pin));
        p.receive(rx.recv().unwrap());
        assert!(!p.units.is_empty());
        show(&mut r, &mut p, &mut input, game);
        click(&r, &mut input, &mut p, game, Action::Clear);
        assert!(crate::tft::tft_pinned_comp_get().unwrap().is_none());
        let start = Instant::now();
        let cpu = crate::overlay::probe::cpu_ms();
        let mut redraws = 0;
        let owner = std::process::id();
        let mut window = GameWindow {
            verified: Some((bg.hwnd, owner)),
            rejected: None,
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
