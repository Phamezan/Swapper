use super::*;
use crate::tft::model::Source;
use std::path::Path;

#[cfg(feature = "d2d")]
fn flash_pixel(rgba: &mut [u8], width: i32, x: i32, y: i32, color: [u8; 4]) {
    if width <= 0 || x < 0 || y < 0 || x >= width {
        return;
    }
    let height = rgba.len() as i32 / (width * 4);
    if y >= height {
        return;
    }
    let i = ((y * width + x) * 4) as usize;
    rgba[i..i + 4].copy_from_slice(&color);
}

#[cfg(feature = "d2d")]
pub(super) fn composite(pixels: &[u8], win_w: usize, win_h: usize, x0: usize, out_w: usize) -> Vec<u8> {
    let mut rgba = vec![0u8; out_w * win_h * 4];
    for row in 0..win_h {
        for col in 0..out_w {
            let src = (row * win_w + x0 + col) * 4;
            let dst = (row * out_w + col) * 4;
            let a = u16::from(pixels[src + 3]);
            let bg = [0x10u16, 0x11, 0x19];
            rgba[dst] = pixels[src + 2].saturating_add(((255 - a) * bg[0] / 255) as u8);
            rgba[dst + 1] = pixels[src + 1].saturating_add(((255 - a) * bg[1] / 255) as u8);
            rgba[dst + 2] = pixels[src].saturating_add(((255 - a) * bg[2] / 255) as u8);
            rgba[dst + 3] = 255;
        }
    }
    rgba
}

#[cfg(feature = "d2d")]
fn save_shot(
    out_dir: &Path,
    name: &str,
    r: &Renderer,
    p: &Panel,
    l: &Layout,
    strip_w: i32,
    whole_window: bool,
    outline: bool,
) {
    if std::env::var("SWAPPER_PREVIEW_ONLY").ok()
        .is_some_and(|pattern| !regex::Regex::new(&pattern).expect("Invalid SWAPPER_PREVIEW_ONLY").is_match(name))
    {
        return;
    }
    let pixels = r.gpu.as_ref().unwrap().pixels().unwrap();
    let win_w = l.window.width;
    let win_h = l.window.height;
    let panel_w = (p.width() as f32 * l.scale).round() as i32;
    let left = (l.x - l.window.x).max(0);
    let strip = (strip_w.min(l.gutter) as f32 * l.scale).round() as i32;
    let (x0, out_w) = if whole_window {
        (0, win_w)
    } else {
        let x0 = if l.offset > 0 { left.saturating_sub(strip) } else { left };
        (x0, (panel_w + strip).min(win_w - x0))
    };
    assert!(out_w > 0 && win_h > 0, "{name}: empty overlay layout");
    let mut rgba = composite(&pixels, win_w as usize, win_h as usize, x0 as usize, out_w as usize);
    if outline {
        let bx = l.x - l.window.x - x0;
        let bw = (l.hit_w as f32 * l.scale).round() as i32;
        let bh = (l.hit_h as f32 * l.scale).round() as i32;
        let edge = [0xff, 0x40, 0x40, 0xff];
        for x in bx.max(0)..(bx + bw).min(out_w) {
            flash_pixel(&mut rgba, out_w, x, 0, edge);
            flash_pixel(&mut rgba, out_w, x, bh - 1, edge);
        }
        for y in 0..bh.min(win_h) {
            flash_pixel(&mut rgba, out_w, bx, y, edge);
            flash_pixel(&mut rgba, out_w, bx + bw - 1, y, edge);
        }
    }
    let path = out_dir.join(format!("{name}.png"));
    image::save_buffer(
        &path,
        &rgba,
        out_w as u32,
        win_h as u32,
        image::ColorType::Rgba8,
    )
    .unwrap();
    println!("saved {} ({out_w}x{win_h})", path.display());
}

#[cfg(feature = "d2d")]
#[allow(clippy::too_many_arguments)]
fn shot(
    out_dir: &Path,
    name: &str,
    r: &mut Renderer,
    p: &Panel,
    input: &mut Input,
    game: Bounds,
    whole_window: bool,
    outline: bool,
) {
    present(r, p, input, game).unwrap();
    let l = layout(game, p);
    let strip_w = input.side_strip.map(|(b, _)| b[2]).unwrap_or(0);
    save_shot(out_dir, name, r, p, &l, strip_w, whole_window, outline);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Render the TFT overlay screenshot set into SWAPPER_PREVIEW_OUT (needs a scratch SWAPPER_DATA_DIR with cached provider data)"]
fn overlay_screenshots() {
    capture_overlay_screenshots(false);
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Render only the native Planner screenshots into SWAPPER_PREVIEW_OUT"]
fn overlay_planner_screenshots() {
    capture_overlay_screenshots(true);
}

#[cfg(feature = "d2d")]
fn capture_overlay_screenshots(planner_only: bool) {
    std::thread::Builder::new()
        .stack_size(32 * 1024 * 1024)
        .spawn(move || render_overlay_screenshots(planner_only))
        .unwrap()
        .join()
        .unwrap();
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Render the stale augment list screenshots in narrow and wide layouts"]
fn overlay_screenshots_stale_augments() {
    std::thread::Builder::new()
        .stack_size(32 * 1024 * 1024)
        .spawn(|| {
            let out = std::path::PathBuf::from(std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"));
            std::fs::create_dir_all(&out).unwrap();
            let mut p = probe::loaded_probe_panel();
            p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
            let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
            let mut r = Renderer::create(true).unwrap();
            let mut input = Input::default();
            p.act(Action::Open(Tab::Augments), None, false);
            p.act(Action::Kind(None), None, false);
            p.act(Action::Tier(None), None, false);
            p.query.clear();
            p.augment_meta.insert(
                p.augment_source(),
                plan::FeedMeta {
                    fetched_at: (chrono::Utc::now().timestamp() - 3 * 86400) as u64,
                    stale: true,
                    failure: Some(crate::tft::FailureKind::Offline),
                    ..Default::default()
                },
            );
            p.act(Action::Overview(false), None, false);
            shot(&out, "overlay-augments-stale-narrow", &mut r, &p, &mut input, game, false, false);
            p.act(Action::Overview(true), None, false);
            shot(&out, "overlay-augments-stale-wide", &mut r, &p, &mut input, game, false, false);
        })
        .unwrap()
        .join()
        .unwrap();
}

#[cfg(feature = "d2d")]
#[test]
#[ignore = "Render the Explorer filter parity screenshots in isolation"]
fn overlay_screenshots_explorer() {
    std::thread::Builder::new()
        .stack_size(32 * 1024 * 1024)
        .spawn(render_explorer_parity)
        .unwrap()
        .join()
        .unwrap();
}

#[cfg(feature = "d2d")]
fn render_explorer_parity() {
    use stats::{Edit, View};
    let out = std::path::PathBuf::from(std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"));
    std::fs::create_dir_all(&out).unwrap();
    let mut p = probe::loaded_probe_panel();
    p.configure(TftSettings { enabled: true, opacity: 100, side: TftSide::Left, scale: 100, ..Default::default() });
    let game = Bounds { x: -20000, y: -20000, width: 1920, height: 1080 };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();
    p.act(Action::Open(Tab::Explorer), None, false);
    {
        use stats::{Edit, Picker, Step};
        let flickerblades = "DA_Artifact_NavoriFlickerblade";
        p.stats.edit(Edit::AddBoardItem(flickerblades.into()));
        p.stats.edit(Edit::AddUnit("DA_Kayle19".into(), None));
        assert_eq!(p.stats.question.units[0].items, [flickerblades]);
        assert_eq!(p.stats.question.units[0].stars, None);
        shot(&out, "overlay-stats-flickerblades-any", &mut r, &p, &mut input, game, false, false);
        input.hover = Some(Action::ExplorerPortrait(0, false));
        shot(&out, "overlay-stats-champion-tooltip", &mut r, &p, &mut input, game, false, false);
        assert!(input.flyout.as_ref().is_some_and(|card| Some(&card.action) == input.hover.as_ref()));
        input.hover = None;
        present(&mut r, &p, &mut input, game).unwrap();
        for stars in [Some(Step::exact(2)), Some(Step { at: 2, up: true })] {
            let edit = Action::Explore(Edit::Stars(0, stars));
            let b = input.hits.iter().find(|(_, action)| *action == edit).unwrap().0;
            p.act(input.resolve_at(b[0] + b[2] / 2, b[1] + b[3] / 2).1.unwrap(), None, false);
            present(&mut r, &p, &mut input, game).unwrap();
        }
        shot(&out, "overlay-stats-flickerblades-stars", &mut r, &p, &mut input, game, false, false);
        p.stats.edit(Edit::Pick(Picker::ItemCount(0, false)));
        shot(&out, "overlay-stats-flickerblades-count", &mut r, &p, &mut input, game, false, false);
        p.stats.edit(Edit::Reset);
        p.stats.edit(Edit::AddBoardItem(flickerblades.into()));
        p.act(Action::Explore(Edit::Pick(Picker::Exclude)), None, false);
        p.query = "kayle 2+ 3 items".into();
        shot(&out, "overlay-stats-typed-exclusion", &mut r, &p, &mut input, game, false, false);
        assert!(input.hits.iter().any(|(_, action)| matches!(action,
            Action::Explore(Edit::Exclude(stats::Exclusion::Unit(unit)))
            if unit.counts == &[3] && unit.stars == Some(Step { at: 2, up: true })
        )));
        p.act(Action::Explore(Edit::Reset), None, false);
    }
    p.stats.edit(Edit::Rank(stats::Rank::PlatinumPlus));
    p.stats.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    {
        let asked = stats::Question { view: View::Units, ..p.stats.question.clone() };
        let usual = stats::Question { rank: asked.rank, days: asked.days, view: View::Units, ..Default::default() };
        let sample = |q: &stats::Question| (stats::fixture_answer(q.request(true)), stats::fixture_answer(q.request(false)));
        let (asked_total, asked_rows) = sample(&asked);
        let (usual_total, usual_rows) = sample(&usual);
        p.stats.suggestions = stats::suggested_filters((&asked_total, &asked_rows), (&usual_total, &usual_rows), &["DA_Kayle19".into()], 5);
        assert!(!p.stats.suggestions.is_empty());
        p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
        shot(&out, "overlay-stats-placement-suggestions", &mut r, &p, &mut input, game, false, false);
        p.stats.suggestions.clear();
    }
    // Explorer rail parity comparison states (before/after shots).
    {
        p.act(Action::Explore(Edit::Reset), None, false);
        p.stats.edit(Edit::Rank(stats::Rank::PlatinumPlus));
        p.stats.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
        let base_q = stats::Question { view: View::Units, ..p.stats.question.clone() };
        let usual_q = stats::Question { rank: base_q.rank, days: base_q.days, view: View::Units, ..Default::default() };
        let sample = |q: &stats::Question| (stats::fixture_answer(q.request(true)), stats::fixture_answer(q.request(false)));
        let (asked_total, asked_rows) = sample(&base_q);
        let (usual_total, usual_rows) = sample(&usual_q);
        let report = stats::fixture(&base_q);
        let suggestions = stats::suggested_filters((&asked_total, &asked_rows), (&usual_total, &usual_rows), &["DA_Kayle19".into()], 5);
        assert!(!suggestions.is_empty());
        p.stats.edit(Edit::AddItems(0, vec!["DA_GuinsoosRageblade".into()]));
        p.stats.edit(Edit::View(View::Units));
        p.stats.result = Some(Ok(stats::fixture(&base_q)));
        p.stats.suggestions = suggestions.clone();
        shot(&out, "explorer-rail-overlay-one", &mut r, &p, &mut input, game, false, false);
        // Two champions plus one excluded champion, Units tab with results visible.
        p.stats.edit(Edit::AddUnit("DA_Taric19".into(), None));
        p.stats.edit(Edit::Exclude(stats::Exclusion::Unit(stats::UnitTerm::new("DA_Braum19".into(), None, false))));
        p.stats.edit(Edit::View(View::Units));
        p.stats.result = Some(Ok(report));
        p.stats.suggestions = suggestions;
        shot(&out, "explorer-rail-overlay-two", &mut r, &p, &mut input, game, false, false);
    }
}

// Check the actual Win32 region, independent of the overlay's WM_NCHITTEST.
#[cfg(feature = "d2d")]
fn window_contains(hwnd: HWND, x: i32, y: i32) -> bool {
    use windows_sys::Win32::Graphics::Gdi::{CreateRectRgn, DeleteObject, GetWindowRgn, PtInRegion};
    unsafe {
        let region = CreateRectRgn(0, 0, 0, 0);
        assert!(!region.is_null());
        let kind = GetWindowRgn(hwnd, region);
        let inside = PtInRegion(region, x, y) != 0;
        DeleteObject(region);
        assert_ne!(kind, 0, "missing window region");
        inside
    }
}

#[cfg(feature = "d2d")]
fn render_overlay_screenshots(planner_only: bool) {
    let out = std::path::PathBuf::from(
        std::env::var_os("SWAPPER_PREVIEW_OUT").expect("Set SWAPPER_PREVIEW_OUT"),
    );
    std::fs::create_dir_all(&out).unwrap();
    let mut p = probe::loaded_probe_panel();
    p.configure(TftSettings {
        enabled: true,
        opacity: 100,
        side: TftSide::Left,
        scale: 100,
        ..Default::default()
    });
    let game = Bounds {
        x: -20000,
        y: -20000,
        width: 1920,
        height: 1080,
    };
    let mut r = Renderer::create(true).unwrap();
    let mut input = Input::default();

    p.act(Action::Open(Tab::Plan), None, false);
    input.hover = None;
    shot(&out, "overlay-planner", &mut r, &p, &mut input, game, false, false);
    if planner_only {
        planner_screenshots(&out, &mut r, &mut p, &mut input, game);
        return;
    }

    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Overview(true), None, false);
    input.hover = None;
    shot(&out, "overlay-comps", &mut r, &p, &mut input, game, false, false);
    p.act(Action::CompPlan(Some("2-cost reroll".into())), None, false);
    shot(&out, "overlay-comps-plan", &mut r, &p, &mut input, game, false, false);
    p.act(Action::CompPlan(None), None, false);
    let pinned_prev = p.pin.clone();
    p.pin = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "JAXDD").map(|c| c.id.clone());
    input.hover = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Vayne Graves").map(|c| Action::Pin(c.id.clone()));
    shot(&out, "overlay-comps-hover", &mut r, &p, &mut input, game, true, false);
    p.pin = pinned_prev;
    // The portrait-wall hover board opens beside the panel and never covers tiles at 16:9.
    let card = input.flyout.clone().unwrap();
    assert!(card.rect[0] >= p.width(), "expected hover board beside panel, got {:?}", card.rect);
    assert!(card.pass_through);
    // 2560x1440 (16:9, scale 1.333) shots for portrait wall and hover board.
    let game_1440p = Bounds { x: -20000, y: -20000, width: 2560, height: 1440 };
    input.hover = None;
    shot(&out, "overlay-comps-1440p", &mut r, &p, &mut input, game_1440p, false, false);
    input.hover = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Vayne Graves").map(|c| Action::Pin(c.id.clone()));
    shot(&out, "overlay-comps-hover-1440p", &mut r, &p, &mut input, game_1440p, true, false);
    let card_1440p = input.flyout.clone().unwrap();
    assert!(card_1440p.rect[0] >= p.width(), "expected hover board beside panel at 1440p, got {:?}", card_1440p.rect);
    // 1440x1080 (4:3, no room beside panel): opens over the opposite half of the panel.
    let game_4x3 = Bounds { x: -20000, y: -20000, width: 1440, height: 1080 };
    input.hover = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Vayne Graves").map(|c| Action::Pin(c.id.clone()));
    shot(&out, "overlay-comps-hover-4x3", &mut r, &p, &mut input, game_4x3, true, false);
    let card_4x3 = input.flyout.clone().unwrap();
    let overlap_4x3 = card_4x3.rect[0] < card_4x3.trigger[0] + card_4x3.trigger[2]
        && card_4x3.trigger[0] < card_4x3.rect[0] + card_4x3.rect[2]
        && card_4x3.rect[1] < card_4x3.trigger[1] + card_4x3.trigger[3]
        && card_4x3.trigger[1] < card_4x3.rect[1] + card_4x3.rect[3];
    assert!(!overlap_4x3, "4:3 hover board overlapped hovered tile: {:?}", card_4x3);
    input.hover = None;
    // The smallest 16:9 window widens the header text most; the filters must leave room for both.
    p.pin_failed = true;
    shot(&out, "overlay-comps-720p", &mut r, &p, &mut input, Bounds { x: -20000, y: -20000, width: 1280, height: 720 }, false, false);
    p.pin_failed = false;
    p.act(Action::ItemStart(true), None, false);
    shot(&out, "overlay-comps-opener", &mut r, &p, &mut input, game, false, false);
    let held = input.hits.iter().find_map(|(_, a)| match a { Action::HoldItem(id) => Some(id.clone()), _ => None });
    p.act(Action::HoldItem(held.expect("the opener lists items in the overview")), None, false);
    shot(&out, "overlay-comps-opener-held", &mut r, &p, &mut input, game, false, false);
    p.act(Action::ClearHeld, None, false);
    p.act(Action::ItemStart(false), None, false);
    let kayle_id = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Swiftstriker Kayle").map(|c| c.id.clone());
    if let Some(id) = kayle_id.clone() {
        p.act(Action::CompDetail(Some(id)), None, false);
        shot(&out, "overlay-comp-versions", &mut r, &p, &mut input, game, false, false);
        p.act(Action::CompVersionsMenu(true), None, false);
        shot(&out, "overlay-comp-versions-menu", &mut r, &p, &mut input, game, false, false);
        p.act(Action::CompDetail(None), None, false);
    }
    let beach = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Beach Beats").map(|c| c.id.clone());
    let graves = p.comps.iter().find(|c| c.source == Source::TftAcademy && c.name == "Swiftstriker Graves").map(|c| c.id.clone());
    if let Some(id) = beach {
        let prev_pin = p.pin.clone();
        p.pin = Some(id.clone());
        p.act(Action::CompDetail(Some(id.clone())), None, false);
        p.act(Action::CompVersionsMenu(true), None, false);
        shot(&out, "overlay-comp-versions-menu-4", &mut r, &p, &mut input, game, false, false);
        if let Some(gid) = graves {
            p.act(Action::CompDetail(Some(gid)), None, false);
            p.act(Action::CompVersionsMenu(true), None, false);
        }
        shot(
            &out,
            "overlay-comp-versions-menu-4-720p",
            &mut r,
            &p,
            &mut input,
            Bounds { x: -20000, y: -20000, width: 1280, height: 720 },
            false,
            false,
        );
        p.act(Action::CompVersionsMenu(false), None, false);
        p.act(Action::CompDetail(Some(id)), None, false);
        shot(&out, "overlay-comp-pinned", &mut r, &p, &mut input, game, false, false);
        p.pin = prev_pin;
        p.act(Action::CompDetail(None), None, false);
    }
    if let Some(kayle) = kayle_id {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        if let Ok(guide) = rt.block_on(crate::tft::tft_bamboo_tips(None)) {
            p.bamboo.set_guide(guide);
        }
        drop(rt);
        p.act(Action::CompDetail(Some(kayle)), None, false);
        p.act(Action::CompTabTo(plan::CompTab::Items), None, false);
        shot(&out, "overlay-comp-items", &mut r, &p, &mut input, game, false, false);
        p.act(Action::CompDetail(None), None, false);
    }
    p.query = "graves".into();
    shot(&out, "overlay-comps-search", &mut r, &p, &mut input, game, false, false);
    p.query.clear();
    for (source, name) in [
        (Source::MetaTft, "overlay-comps-metatft"),
        (Source::LaCasita, "overlay-comps-lacasita"),
        (Source::Bamboo, "overlay-comps-bamboo"),
    ] {
        p.act(Action::Provider(source), None, false);
        shot(&out, name, &mut r, &p, &mut input, game, false, false);
    }
    p.act(Action::Provider(Source::TftAcademy), None, false);
    p.act(Action::Overview(false), None, false);
    shot(&out, "overlay-comps-list", &mut r, &p, &mut input, game, false, false);

    let comp = p
        .comps
        .iter()
        .filter(|c| c.source == Source::TftAcademy)
        .max_by_key(|c| (c.units.len(), !c.stage_tips.is_empty()))
        .map(|c| c.id.clone())
        .expect("fixture needs a TftAcademy comp for overlay-comp-detail");
    p.act(Action::CompDetail(Some(comp)), None, false);
    input.hover = None;
    shot(&out, "overlay-comp-detail", &mut r, &p, &mut input, game, false, false);
    p.act(Action::CompDetail(None), None, false);

    // Comp guide side strip shots (JAXDD when present, otherwise richest comp with both sections).
    let jax_id = p
        .comps
        .iter()
        .find(|c| c.source == Source::TftAcademy && c.name == "JAXDD")
        .or_else(|| {
            p.comps
                .iter()
                .filter(|c| c.source == Source::TftAcademy)
                .max_by_key(|c| (!c.carousel.is_empty(), c.augments.len(), c.stage_tips.len()))
        })
        .map(|c| c.id.clone())
        .expect("fixture needs a TftAcademy comp for overlay-comp-guide-strip");
    let longest_id = p
        .comps
        .iter()
        .filter(|c| c.source == Source::TftAcademy)
        .max_by_key(|c| c.augments.len())
        .map(|c| c.id.clone())
        .expect("fixture needs a TftAcademy comp for overlay-comp-guide-strip-long");
    p.settings.comp_guide_collapsed = false;
    p.settings.side = TftSide::Left;
    p.side_strip_hot = false;
    p.act(Action::CompDetail(Some(jax_id.clone())), None, false);
    p.act(Action::CompTabTo(plan::CompTab::Guide), None, false);
    input.hover = None;
    shot(&out, "overlay-comp-guide-strip", &mut r, &p, &mut input, game, false, false);
    if let Some(catalog) = &p.catalog {
        let font = Type::new().unwrap();
        let mut widest: Option<(i32, &str)> = None;
        for c in p.comps.iter().filter(|c| c.source == Source::TftAcademy) {
            for aid in &c.augments {
                let nm = catalog.assets.augments.get(aid).map_or(aid.as_str(), |a| a.name.as_str());
                let w = (font.measure(nm, 12., false).unwrap()).ceil() as i32;
                if widest.is_none_or(|(best, _)| w > best) {
                    widest = Some((w, nm));
                }
            }
        }
        println!("widest augment name (12px): {widest:?}, text budget at {}px (no scroll / scroll) = {} / {}", Panel::COMP_GUIDE_STRIP_WIDTH, Panel::COMP_GUIDE_STRIP_WIDTH - 16 - 24 - 6, Panel::COMP_GUIDE_STRIP_WIDTH - 20 - 24 - 6);
    }
    p.act(Action::ToggleCompGuide, None, false);
    shot(&out, "overlay-comp-guide-strip-collapsed", &mut r, &p, &mut input, game, false, false);
    p.act(Action::ToggleCompGuide, None, false);
    p.settings.side = TftSide::Right;
    shot(&out, "overlay-comp-guide-strip-right-docked", &mut r, &p, &mut input, game, false, false);
    p.settings.side = TftSide::Left;
    p.act(Action::CompDetail(Some(longest_id)), None, false);
    p.act(Action::CompTabTo(plan::CompTab::Guide), None, false);
    shot(&out, "overlay-comp-guide-strip-long", &mut r, &p, &mut input, game, false, false);
    p.act(Action::CompDetail(Some(jax_id)), None, false);
    p.act(Action::CompTabTo(plan::CompTab::Guide), None, false);
    shot(
        &out,
        "overlay-comp-guide-strip-720p",
        &mut r,
        &p,
        &mut input,
        Bounds { x: -20000, y: -20000, width: 1280, height: 720 },
        false,
        false,
    );
    p.settings.comp_guide_collapsed = false;
    p.act(Action::CompDetail(None), None, false);

    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Overview(false), None, false);
    input.hover = None;
    present(&mut r, &p, &mut input, game).unwrap();
    let hovered = input
        .hits
        .iter()
        .find_map(|(_, action)| match action {
            Action::Pin(id) => Some(id.clone()),
            _ => None,
        })
        .expect("comps list needs a visible row for overlay-comp-board-hover");
    // This fixture has a right gutter and 1:1 client pixels.
    assert!(window_contains(r.hwnd, 20, 20));
    assert!(window_contains(r.hwnd, p.width() - 1, 200));
    assert!(!window_contains(r.hwnd, p.width(), 200));
    input.hover = Some(Action::Pin(hovered));
    shot(&out, "overlay-comp-board-hover", &mut r, &p, &mut input, game, true, false);
    let [x, y, w, h] = input.flyout.as_ref().unwrap().rect;
    let card_x = x + w - 1;
    assert!(card_x >= p.width());
    assert!(window_contains(r.hwnd, card_x, y + h / 2));
    assert!(!window_contains(r.hwnd, card_x, y - 1));
    assert!(!window_contains(r.hwnd, card_x, y + h));
    input.hover = None;
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(!window_contains(r.hwnd, card_x, y + h / 2));

    p.act(Action::Open(Tab::Items), None, false);
    p.act(Action::Recipes(true), None, false);
    input.hover = None;
    shot(&out, "overlay-items", &mut r, &p, &mut input, game, false, false);
    p.act(Action::Recipes(false), None, false);
    shot(&out, "overlay-items-tiers", &mut r, &p, &mut input, game, false, false);

    p.act(Action::Open(Tab::Augments), None, false);
    p.act(Action::Overview(false), None, false);
    p.act(Action::Kind(None), None, false);
    p.act(Action::Tier(None), None, false);
    p.query.clear();
    input.hover = None;
    shot(&out, "overlay-augments", &mut r, &p, &mut input, game, false, false);

    p.act(Action::Open(Tab::Explorer), None, false);
    p.act(Action::Explore(stats::Edit::Reset), None, false);
    let now = chrono::Utc::now().timestamp();
    p.stats.patches = vec![
        crate::tft::explorer::PatchInfo { patch: "19.2".into(), b_patch: String::new(), start: Some(now - 4 * 86400) },
        crate::tft::explorer::PatchInfo { patch: "19.1".into(), b_patch: "c".into(), start: Some(now - 7 * 86400) },
    ];
    assert_eq!(p.stats.date_label(), "Date");
    assert_eq!(p.stats.date_options(now), vec![1, 3, 7]);
    assert_eq!(p.stats.date_note(now), None);
    shot(&out, "overlay-stats-start", &mut r, &p, &mut input, game, false, false);
    p.act(Action::Explore(stats::Edit::Pick(stats::Picker::Patch)), None, false);
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(input.hits.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::Patch(Some(_))))));
    input.key(&mut p, KEY_ESC);
    p.act(Action::Search, None, false);
    p.query = "mi".into();
    shot(&out, "overlay-stats-start-search", &mut r, &p, &mut input, game, false, false);
    let search = input.hits.iter().find(|(_, a)| *a == Action::Search).unwrap().0;
    let PickerHits { start: first, end, .. } = input.picker_hits.unwrap();
    assert!(end > first);
    for (row, _) in &input.hits[first..end] {
        assert_eq!((row[0], row[2]), (search[0], search[2]));
        assert!(row[1] >= search[1] + search[3]);
    }
    p.act(
        Action::Explore(stats::Edit::Rank(stats::Rank::PlatinumPlus)),
        None,
        false,
    );
    p.act(
        Action::Explore(stats::Edit::AddUnit("DA_Kayle19".into(), Some(2))),
        None,
        false,
    );
    // Same Kayle answer as the desktop table scenes in scripts/screenshot-scenes.mjs.
    use stats::{SortColumn, View};
    for (view, column, file) in [
        (View::Items, SortColumn::Frequency, "overlay-stats-table-items"),
        (View::Units, SortColumn::Top4, "overlay-stats-table-units"),
        (View::Traits, SortColumn::Win, "overlay-stats-table-traits"),
        (View::Builds, SortColumn::Change, "overlay-stats-table-builds"),
    ] {
        p.act(Action::Explore(stats::Edit::View(view)), None, false);
        let report = stats::fixture(&p.stats.question);
        // Frequency is already the default sort; clicking it again would flip it ascending.
        if p.stats.sort.map(|s| s.column) != Some(column) {
            p.act(Action::Explore(stats::Edit::Sort(column)), None, false);
        }
        let mut rows: Vec<_> = report.rows.iter().collect();
        stats::sort_rows(&mut rows, p.stats.sort.unwrap());
        assert!(rows[0].games >= stats::THIN_FLOOR);
        if view == View::Items {
            let first = rows[0];
            assert_eq!(first.games, 11_305);
            assert_eq!(format!("{:.2}", first.avg), "4.09");
            assert_eq!(format!("{:.2}", first.change.unwrap()), "-0.01");
            assert_eq!(format!("{:.1}", first.top4 * 100.), "59.4");
            assert_eq!(format!("{:.1}", first.win * 100.), "8.8");
            assert_eq!(format!("{:.1}", stats::frequency_share(first.games, report.games) * 100.), "75.1");
        }
        p.stats.result = Some(Ok(report));
        shot(&out, file, &mut r, &p, &mut input, game, false, false);
        assert_eq!(input.hits.iter().filter(|(_, a)| matches!(a, Action::Explore(stats::Edit::Sort(_)))).count(), 5);
        if matches!(view, View::Items | View::Units) {
            let (toggle, expand) = input.hits.iter().find(|(_, a)| matches!(a, Action::Explore(stats::Edit::Expand(_)))).unwrap().clone();
            p.act(expand.clone(), None, false);
            shot(&out, &format!("{file}-expanded"), &mut r, &p, &mut input, game, false, false);
            let details_y = toggle[1] - 4 + stats::ROW_HEIGHT + 8;
            let controls: Vec<_> = input.hits.iter().filter(|(b, _)| b[1] == details_y && b[3] == 30).collect();
            assert_eq!(controls.len(), 2);
            assert!(controls.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::Exclude(_)))));
            assert!(controls.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::AddItems(..) | stats::Edit::AddUnit(..)))));
            for ([x, y, w, h], action) in controls {
                for px in [x + 2, x + w / 2, x + w - 3] {
                    let i = input.hit_index(px, y + h / 2).unwrap();
                    assert_eq!(&input.hits[i].1, action);
                }
            }
            p.act(expand, None, false);
        }
    }
    p.act(
        Action::Explore(stats::Edit::AddItems(
            0,
            vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()],
        )),
        None,
        false,
    );
    p.act(Action::Explore(stats::Edit::View(stats::View::Items)), None, false);
    p.stats.result = Some(Ok(stats::fixture(&p.stats.question)));
    p.act(Action::Explore(stats::Edit::Sort(stats::SortColumn::AvgPlace)), None, false);
    p.stats.expanded = p
        .stats
        .result
        .as_ref()
        .and_then(|result| result.as_ref().ok())
        .and_then(|report| {
            report
                .rows
                .iter()
                .find(|row| row.ids.iter().any(|id| id == "DA_Artifact_StatikkShiv"))
                .map(|row| stats::row_key(row))
        });
    input.hover = None;
    shot(&out, "overlay-stats-explorer", &mut r, &p, &mut input, game, false, false);
    for picker in [stats::Picker::Filter, stats::Picker::Patch, stats::Picker::Days] {
        let action = Action::Explore(stats::Edit::Pick(picker));
        let (rect, _) = input.hits.iter().find(|(_, a)| *a == action).unwrap();
        assert!(rect[2] > 50 && rect[2] < 200);
    }
    // One champion has nothing to switch to.
    assert!(!input.hits.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::FocusUnit(_)))));
    p.act(Action::Explore(stats::Edit::Pick(stats::Picker::Filter)), None, false);
    shot(&out, "overlay-stats-rank", &mut r, &p, &mut input, game, false, false);
    for rank in stats::Rank::ALL {
        assert!(input.hits.iter().any(|(_, a)| *a == Action::Explore(stats::Edit::Rank(rank))));
    }
    p.act(Action::Explore(stats::Edit::Pick(stats::Picker::Filter)), None, false);
    present(&mut r, &p, &mut input, game).unwrap();

    let l = layout(game, &p);
    let click = |input: &Input, x: i32, y: i32| {
        let px = |n: i32| (n as f32 * l.scale).round() as i32;
        input.click_at(&l, px(l.offset + x), px(y)).1
    };
    let emblems = stats::search_catalog(p.catalog.as_ref().unwrap(), "emblem");
    assert!(!emblems.is_empty());
    assert_eq!(p.stats.item_target(true), stats::ItemTarget::Any);
    assert!(emblems.iter().all(|hit| hit.kind == stats::SearchKind::Item));
    for (picker, file) in [(stats::Picker::Add, "overlay-stats-filter"), (stats::Picker::Exclude, "overlay-stats-exclude")] {
        p.act(Action::Explore(stats::Edit::Pick(picker)), None, false);
        assert!(p.search && p.query.is_empty());
        p.query = "f".into();
        shot(&out, file, &mut r, &p, &mut input, game, false, false);
        assert_eq!(input.hits.iter().filter(|(_, a)| *a == Action::ClearSearch).count(), 1);
        if file == "overlay-stats-exclude" {
            let rect = input.picker_hits.unwrap().popup.unwrap();
            assert!(click(&input, rect[0] + 2, rect[1] + 10).is_none());
            let first = input.hits[input.picker_hits.unwrap().start].1.clone();
            let offset = p.offsets[Tab::Explorer as usize];
            assert!(input.scroll_limit > 0);
            for step in [1, 100, 1, -100, -1] {
                assert!(input.scroll_at(&mut p, rect[0] + 10, rect[1] + 16, step));
                present(&mut r, &p, &mut input, game).unwrap();
                assert_eq!(p.offsets[Tab::Explorer as usize], offset);
                assert_eq!(input.hits[input.picker_hits.unwrap().start].1 == first, step < 0);
            }
            let (button, action) = input.hits.iter().find(|(_, a)| matches!(a, Action::Explore(stats::Edit::Expand(_)))).unwrap();
            assert_eq!(click(&input, button[0] + 4, button[1] + 4).as_ref(), Some(action));
            assert!(input.hits.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::Sort(_)))));
        }
    }
    p.act(Action::Search, None, false);
    assert!(p.stats.picker.is_none() && p.query.is_empty());
    p.query = "f".into();
    shot(&out, "overlay-stats-items", &mut r, &p, &mut input, game, false, false);
    let search = input.hits.iter().find(|(_, a)| *a == Action::Search).unwrap().0;
    let PickerHits { start: first, end, .. } = input.picker_hits.unwrap();
    assert!(end > first);
    let [x, y, _, _] = input.picker_hits.unwrap().popup.unwrap();
    // The popup bisects a family button. Only its exposed part can still be clicked.
    let (b, family) = input.hits.iter().find(|(b, a)| matches!(a, Action::Explore(stats::Edit::ItemFilter(..)))
        && b[0] < x && b[0] + b[2] > x + 2).unwrap();
    let mid = b[1] + b[3] / 2;
    assert_eq!(click(&input, x - 1, mid).as_ref(), Some(family));
    assert!(click(&input, x + 2, mid).is_none());
    assert!(click(&input, x + 10, y + 2).is_none());
    assert_eq!(click(&input, x + 10, y + 12), Some(input.hits[first].1.clone()));
    assert!(input.hits.iter().any(|(_, a)| matches!(a, Action::Explore(stats::Edit::Sort(_)))));
    for (row, action) in &input.hits[first..end] {
        assert!(row[1] > search[1] + search[3]);
        assert_eq!(row[0] + row[2] + 6, search[0] + search[2]);
        let Action::SearchItem(label) = action else { panic!("unexpected suggestion {action:?}") };
        assert!(p.catalog.as_ref().unwrap().assets.items.values().any(|a| a.name == *label));
    }
    assert!(end - first >= 2);
    assert!(input.register_keys(&p, |_, _, _| true));
    assert!(input.keys.contains(&KEY_UP) && input.keys.contains(&KEY_DOWN));
    input.keys.clear(); // The fake registrar acquired no system hotkeys.
    input.key(&mut p, KEY_DOWN);
    assert_eq!(input.nav, Some(first + 1));
    shot(&out, "overlay-stats-items-selected", &mut r, &p, &mut input, game, false, false);
    input.key(&mut p, KEY_UP);
    assert_eq!(input.nav, Some(first));
    input.key(&mut p, KEY_DOWN);
    let Action::SearchItem(expected) = input.hits[first + 1].1.clone() else { unreachable!() };
    input.key(&mut p, KEY_ENTER);
    assert_eq!(p.query, expected);
    assert!(!p.search && input.nav.is_none());
    p.query.clear();

    p.act(Action::Search, None, false);
    p.query = "zzzzzz".into();
    input.key(&mut p, KEY_ENTER);
    assert!(p.search && p.query == "zzzzzz", "never apply a match from a prior paint");
    shot(&out, "overlay-stats-items-empty", &mut r, &p, &mut input, game, false, false);
    let menu = input.picker_hits.unwrap();
    assert_eq!(menu.start, menu.end);
    let rect = menu.popup.unwrap();
    assert_eq!(rect[0] + rect[2], search[0] + search[2]);
    assert_eq!(rect[1], search[1] + search[3] + 6);
    assert!(input.resolve_at(rect[0] + 10, rect[1] + 20).1.is_none());
    input.key(&mut p, KEY_ENTER);
    assert!(p.search && p.query == "zzzzzz");
    input.key(&mut p, KEY_ESC);
    assert!(!p.search && p.query == "zzzzzz");
    present(&mut r, &p, &mut input, game).unwrap();
    assert!(input.picker_hits.is_none());
    p.query.clear();

    p.stats.item_use = stats::fixture(&p.stats.question).item_use();
    p.act(Action::Explore(stats::Edit::Pick(stats::Picker::Item(0))), None, false);
    shot(&out, "overlay-stats-item-list", &mut r, &p, &mut input, game, false, false);
    p.act(Action::Explore(stats::Edit::View(stats::View::Items)), None, false);

    let original = p.stats.question.clone();
    p.stats.edit(stats::Edit::AddUnit("DA_Taric19".into(), None));
    shot(&out, "overlay-stats-two-units", &mut r, &p, &mut input, game, false, false);
    for unit in 0..2 {
        assert!(input.hits.iter().any(|(_, a)| *a == Action::Explore(stats::Edit::FocusUnit(unit))));
    }
    use stats::{Edit, Picker};
    for (picker, choice, file) in [
        (Picker::ItemCount(1, false), Edit::ItemCount(1, p.stats.question.units[1].counts), "overlay-stats-item-count"),
        (Picker::Patch, Edit::Patch(None), "overlay-stats-patch"),
        (Picker::Days, Edit::Days(p.stats.question.days), "overlay-stats-days"),
        (Picker::Filter, Edit::Rank(p.stats.question.rank), "overlay-stats-rank-open"),
    ] {
        let trigger = Action::Explore(Edit::Pick(picker));
        let button = input.hits.iter().find(|(_, a)| *a == trigger).unwrap().0;
        let (tx, ty) = (button[0] + 8, button[1] + 8);
        p.offsets[Tab::Explorer as usize] = 2;
        for close in 0..4 {
            p.act(click(&input, tx, ty).unwrap(), None, false);
            if close == 0 {
                shot(&out, file, &mut r, &p, &mut input, game, false, false);
            } else {
                present(&mut r, &p, &mut input, game).unwrap();
            }
            let [x, y, w, h] = input.picker_hits.unwrap().popup.unwrap();
            assert!(click(&input, x + 2, y + 2).is_none());
            assert!(!input.dismiss_menu_at(&mut p, x + 2, y + 2));
            assert!(input.scroll_at(&mut p, x + w / 2, y + h / 2, 1));
            assert_eq!(p.offsets[Tab::Explorer as usize], 2);
            match close {
                0 => {
                    assert!(!input.dismiss_menu_at(&mut p, tx, ty));
                    p.act(click(&input, tx, ty).unwrap(), None, false);
                }
                1 => assert!(input.dismiss_menu_at(&mut p, 5, 65)),
                2 => input.key(&mut p, KEY_ESC),
                _ => {
                    let b = input.hits.iter().find(|(_, a)| *a == Action::Explore(choice.clone())).unwrap().0;
                    p.act(click(&input, b[0] + 8, b[1] + 8).unwrap(), None, false);
                }
            }
            assert!(p.stats.picker.is_none(), "{file} did not close on {close}");
            present(&mut r, &p, &mut input, game).unwrap();
        }
    }
    let stop = |input: &Input, value| input.hits.iter().find(|(_, a)| *a == Action::Explore(Edit::MinGames(value))).unwrap().0;
    let b = stop(&input, 50);
    p.act(click(&input, b[0] + 8, b[1] + 8).unwrap(), None, false);
    assert_eq!(p.stats.min_games, 50);
    shot(&out, "overlay-stats-min-games", &mut r, &p, &mut input, game, false, false);
    p.act(Action::Explore(Edit::MinGames(10)), None, false);
    // Exercise real picker actions as well as the request they produce.
    let exclude = Action::Explore(stats::Edit::Pick(stats::Picker::Exclude));
    p.act(exclude.clone(), None, false);
    p.query = "4 jaz".into();
    shot(&out, "overlay-stats-jazz", &mut r, &p, &mut input, game, false, false);
    let pick = input.hits[input.picker_hits.unwrap().start].1.clone();
    p.act(pick, None, false);
    assert!(p.stats.question.request(true).params.contains(&("trait".into(), "!DA_Jazz19_3".into())));
    p.act(exclude.clone(), None, false);
    p.query = "jg".into();
    present(&mut r, &p, &mut input, game).unwrap();
    assert_eq!(p.stats.menu_offset, 0);
    let first = input.picker_hits.unwrap().start;
    for (offset, expected) in [Some("DA_Kayle19"), Some("DA_Taric19"), None].into_iter().enumerate() {
        let Action::Explore(stats::Edit::Exclude(stats::Exclusion::Item(_, owner))) = &input.hits[first + offset].1 else { panic!("missing item target") };
        assert_eq!(owner.as_deref(), expected);
    }
    p.act(input.hits[first + 1].1.clone(), None, false);
    p.stats.edit(stats::Edit::Pick(stats::Picker::ExclusionHolder(1)));
    shot(&out, "overlay-stats-scope", &mut r, &p, &mut input, game, false, false);
    let any = Action::Explore(stats::Edit::ExclusionHolder(1, None));
    assert!(input.hits.iter().any(|(_, a)| *a == any));
    p.act(any, None, false);
    assert!(p.stats.question.request(true).params.contains(&("item_unique".into(), "!DA_JeweledGauntlet-1".into())));
    p.stats.edit(stats::Edit::ClearExclusions);
    p.act(exclude.clone(), None, false);
    p.query = "braum 3".into();
    present(&mut r, &p, &mut input, game).unwrap();
    p.act(input.hits[input.picker_hits.unwrap().start].1.clone(), None, false);
    assert!(p.stats.question.request(true).params.contains(&("unit_tier_numitems_unique".into(), "!DA_Braum19-1_3_.*".into())));
    p.act(Action::Explore(stats::Edit::Pick(stats::Picker::ExcludedItem(0))), None, false);
    p.query = "warmog".into();
    present(&mut r, &p, &mut input, game).unwrap();
    p.act(input.hits[input.picker_hits.unwrap().start].1.clone(), None, false);
    let params = p.stats.question.request(true).params;
    assert!(params.contains(&("sf[0][!and][0][unit_tier_numitems_unique]".into(), "DA_Braum19-1_3_.*".into())));
    assert!(params.contains(&("sf[0][!and][1][unit_item_unique]".into(), "DA_Braum19-1&DA_WarmogsArmor-1".into())));
    p.stats.edit(stats::Edit::Pick(stats::Picker::ItemCount(0, true)));
    present(&mut r, &p, &mut input, game).unwrap();
    let count = input.hits.iter().find(|(_, a)| matches!(a, Action::Explore(stats::Edit::RefineUnit(0, u)) if u.counts == &[2, 3])).unwrap().1.clone();
    p.act(count, None, false);
    assert!(p.stats.question.request(true).params.contains(&("sf[0][!and][0][unit_tier_numitems_unique]".into(), "DA_Braum19-1_3_2,DA_Braum19-1_3_3".into())));
    shot(&out, "overlay-stats-braum", &mut r, &p, &mut input, game, false, false);
    p.stats.edit(stats::Edit::ClearExclusions);
    p.act(exclude.clone(), None, false);
    p.query = "board".into();
    shot(&out, "overlay-stats-board", &mut r, &p, &mut input, game, false, false);
    p.stats.edit(stats::Edit::Pick(stats::Picker::Exclude));
    for (query, key, value) in [
        ("placement 1-4", "placement", "1,2,3,4"),
        ("emblems 1-3", "emblem_count", "1-3"),
        ("3-star units 2", "3_star_count", "2-2"),
        ("shred", "tags", "Shred_Item"),
        ("emblems 1 on Braum", "unit_itemtype_counts", "DA_Braum19-1|emblem_1"),
    ] {
        let hit = &stats::search_catalog(p.catalog.as_ref().unwrap(), query)[0];
        let stats::SearchKind::Board(field) = hit.kind else { panic!("{query}") };
        p.stats.edit(stats::Edit::AddBoard(hit.board_term(field)));
        assert!(p.stats.question.request(true).params.contains(&(key.into(), value.into())));
        p.stats.edit(stats::Edit::RemoveBoard(0));
        p.stats.edit(stats::Edit::Exclude(hit.exclusion(false, None)));
        assert!(p.stats.question.request(true).params.contains(&(key.into(), format!("!{value}"))));
    }
    p.stats.edit(stats::Edit::ClearExclusions);
    for id in ["DA_Zoe19", "DA_Ashe19", "DA_Syndra19"] {
        p.stats.edit(stats::Edit::AddUnit(id.into(), None));
    }
    p.stats.edit(stats::Edit::AddLevel(8));
    for id in ["DA_Graves19", "DA_Zac19", "DA_Vayne19", "DA_Renekton19", "DA_Alune19"] {
        p.stats.edit(stats::Edit::Exclude(stats::Exclusion::Unit(stats::UnitTerm::new(id.into(), None, false))));
    }
    present(&mut r, &p, &mut input, game).unwrap();
    let height = layout(game, &p).height;
    let rail = input.hits.iter().find(|(_, a)| matches!(a, Action::RailScroll(_))).unwrap().0;
    assert!(input.hits.iter().all(|(b, _)| b[1] + b[3] <= height));
    assert!(!input.hits.iter().any(|(_, a)| *a == exclude));
    let offset = p.offsets[p.tab as usize];
    assert!(input.scroll_at(&mut p, rail[0] + 5, rail[1] + 20, 40));
    assert_eq!(p.offsets[p.tab as usize], offset);
    shot(&out, "overlay-stats-rail", &mut r, &p, &mut input, game, false, false);
    let field = input.hits.iter().find(|(_, a)| *a == exclude).unwrap().0;
    assert!(field[1] + field[3] <= height && field[3] == 32);
    assert_eq!(input.resolve_at(field[0] + 6, field[1] + 16).1, Some(exclude.clone()));
    p.act(exclude, None, false);
    p.query = "f".into();
    shot(&out, "overlay-stats-rail-exclude", &mut r, &p, &mut input, game, false, false);
    let rect = input.picker_hits.unwrap().popup.unwrap();
    assert!(rect[1] + rect[3] < field[1]);
    // The left inset covers unit actions behind the upward-opening popup.
    assert!(click(&input, rect[0] + 2, rail[1] + 12).is_none());
    input.key(&mut p, KEY_ESC);
    assert!(p.stats.picker.is_none() && p.query.is_empty() && !p.search);
    p.stats.question = original;
    p.stats.rail_offset = 0;

    let tips: Vec<crate::tft::model::BambooTip> = serde_json::from_value(serde_json::json!([
        {"category":"Augments","text":"Bonus Gifts pairs with Pilfer when you can turn extra components into a carry item.","subject":"DA_BonusGift","kind":"augment","date":"2026-12-19T16:30:50Z"},
        {"category":"Encounters","text":"Cheaper Levels trims early hero options, so plan a cheaper level-up curve before committing to a fast 8.","subject":"DA_Janna19","kind":"unit","date":"2026-12-11T08:00:00Z"},
        {"category":"Traits","text":"Bodyguard survival depends on where the first enemy cast lands, so keep your tanks spread against the carry side.","subject":"DA_Bodyguard19","kind":"trait","date":"2026-12-10T10:00:00Z"},
        {"category":"Units","text":"Lulu's targeting tie-break picks the highest-damage ally first.","subject":"DA_Lulu19","kind":"unit","date":"2026-12-07T14:13:53Z"},
        {"category":"Augments","text":"Tier sequences point toward a Prismatic finale.","date":"2026-12-07T14:13:45Z"},
        {"category":"Items","text":"Silvermere Dawn holders need enough mana to cast early.","subject":"DA_SilvermereDawn","kind":"item","date":"2026-12-07T14:13:40Z"},
        {"category":"Encounters","text":"Item Forge removes some artifact and emblem options from later rewards.","subject":"DA_Alune19","kind":"unit","date":"2026-12-07T14:13:32Z"},
        {"category":"Encounters","text":"Reroll Subscription excludes several reroll augments from the pool.","subject":"DA_Teemo19","kind":"unit","date":"2026-12-07T14:13:31Z"},
        {"category":"Encounters","text":"Beat Drop rewards vary across gold, components and items.","subject":"DA_Braum19","kind":"unit","date":"2026-12-07T14:13:30Z"}
    ]))
    .unwrap();
    p.bamboo.set_guide(crate::tft::model::BambooGuide {
        tips,
        champion_items: std::collections::BTreeMap::new(),
        ..Default::default()
    });

    p.act(Action::Open(Tab::Tools), None, false);
    p.act(Action::Tool(tools::Edit::Open(None)), None, false);
    p.offsets[Tab::Tools as usize] = 0;
    input.hover = None;
    shot(&out, "overlay-tools", &mut r, &p, &mut input, game, false, false);

    p.act(Action::Tool(tools::Edit::Open(Some(tools::TECH_VAULT))), None, false);
    p.offsets[Tab::Tools as usize] = 0;
    input.hover = None;
    shot(&out, "overlay-tech-vault", &mut r, &p, &mut input, game, false, false);

    let encounters = tools::DATA.sheets.iter().position(|s| s.id == "encounters").unwrap();
    let janna = tools::DATA.sheets[encounters]
        .groups
        .iter()
        .flat_map(|group| &group.rows)
        .enumerate()
        .find(|(_, row)| row.host.as_deref() == Some("DA_Janna19"))
        .map(|(index, _)| index)
        .expect("encounter fixture needs a Janna host row");
    p.act(Action::Tool(tools::Edit::Open(Some(encounters))), None, false);
    p.act(Action::Tool(tools::Edit::Encounter(janna)), None, false);
    p.offsets[Tab::Tools as usize] = 0;
    input.hover = None;
    shot(&out, "overlay-encounters-note", &mut r, &p, &mut input, game, false, false);

    p.act(Action::Open(Tab::Plan), None, false);
    p.pin = None;
    p.guide = None;
    p.units.clear();
    p.edited = false;
    p.folded = false;
    p.act(Action::Fold, None, false);
    assert!(p.folded);
    input.hover = None;
    shot(&out, "overlay-folded", &mut r, &p, &mut input, game, true, true);
    assert!(window_contains(r.hwnd, 200, 20));
    assert!(window_contains(r.hwnd, 20, 64));
    // The region covers the whole painted panel, gaps included (`hit_region`).
    assert!(window_contains(r.hwnd, 230, 64));
    p.act(Action::Fold, None, false);

    p.act(Action::ToggleMini, None, false);
    assert!(p.minimized);
    input.hover = None;
    shot(&out, "overlay-minimized", &mut r, &p, &mut input, game, true, false);
    p.act(Action::ToggleMini, None, false);

    planner_screenshots(&out, &mut r, &mut p, &mut input, game);

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    p.act(Action::Open(Tab::Comps), None, false);
    p.act(Action::Overview(true), None, false);
    p.comp_state.insert(Source::LaCasita, plan::LoadState::Loaded);
    p.comp_meta.insert(
        Source::LaCasita,
        plan::FeedMeta {
            fetched_at: now.saturating_sub(12 * 60 + 10),
            ..Default::default()
        },
    );
    input.hover_index = None;
    input.hover = Some(Action::Provider(Source::LaCasita));
    shot(&out, "overlay-source-card-fresh", &mut r, &p, &mut input, game, false, false);
    assert!(input.flyout.is_none());
    p.comp_state.insert(Source::TftHandbook, plan::LoadState::Failed);
    p.comp_failure.insert(Source::TftHandbook, crate::tft::FailureKind::Offline);
    p.comp_meta.insert(
        Source::TftHandbook,
        plan::FeedMeta {
            fetched_at: now.saturating_sub(5 * 3600 + 10),
            stale: true,
            failure: Some(crate::tft::FailureKind::Offline),
            ..Default::default()
        },
    );
    input.hover_index = None;
    input.hover = Some(Action::Provider(Source::TftHandbook));
    shot(&out, "overlay-source-card-failed", &mut r, &p, &mut input, game, false, false);
    assert!(input.flyout.is_none());
}

#[cfg(feature = "d2d")]
fn planner_screenshots(out: &Path, r: &mut Renderer, p: &mut Panel, input: &mut Input, game: Bounds) {
    p.act(Action::Open(Tab::Plan), None, false);
    let pin = p
        .comps
        .iter()
        .filter(|c| c.source == Source::TftAcademy && c.units.iter().any(|u| p.playable(&u.api_name)))
        .max_by_key(|c| {
            (
                c.units.iter().filter(|u| p.playable(&u.api_name)).count(),
                c.units
                    .iter()
                    .any(|u| u.stars.is_some_and(|s| s >= 2) && !u.items.is_empty()),
                c.units.len(),
            )
        })
        .map(|c| c.id.clone())
        .expect("fixture needs a pinnable TftAcademy comp for overlay-planner-pin");
    p.load_pin(Some(pin));
    assert!(p.guide.is_some(), "pinned comp guide must load");
    p.act(Action::Fold, None, false);
    assert!(p.folded);
    input.hover = None;
    shot(out, "overlay-planner-pin", r, p, input, game, true, false);
    p.act(Action::Fold, None, false);

    p.act(Action::Fold, None, false);
    assert!(p.folded);
    let mut strip_slots = p
        .units
        .iter()
        .enumerate()
        .filter(|(_, u)| p.playable(&u.api_name))
        .map(|(idx, u)| (u.board_index, idx));
    let strip_done = strip_slots.next().expect("pinned comp needs a playable unit");
    let strip_hover = strip_slots.next().unwrap_or(strip_done);
    p.act(Action::ToggleDone(strip_done.0, strip_done.1), None, false);
    input.hover_index = None;
    input.hover = Some(Action::ToggleDone(strip_hover.0, strip_hover.1));
    shot(out, "overlay-planner-pin-done", r, p, input, game, true, false);
    assert!(input.hits.iter().any(|(_, a)| *a == Action::ToggleDone(strip_hover.0, strip_hover.1)));
    p.act(Action::Fold, None, false);

    p.act(Action::Open(Tab::Plan), None, false);
    let board_hover = p
        .units
        .iter()
        .enumerate()
        .find(|(idx, u)| {
            p.playable(&u.api_name) && (u.board_index, *idx) != strip_done && u.board_index.is_some()
        })
        .map(|(idx, u)| (u.board_index, idx))
        .unwrap_or(strip_done);
    input.hover_index = None;
    input.hover = Some(Action::ToggleDone(board_hover.0, board_hover.1));
    shot(out, "overlay-planner-done", r, p, input, game, false, false);
    let ([x, y, w, _], _) = input.side_strip.expect("expanded trait strip");
    assert_eq!((x, w), (p.width(), 170));
    assert!(window_contains(r.hwnd, x + 5, y + 5));
    assert!(!window_contains(r.hwnd, x + 5, y - 5));
    assert!(!window_contains(r.hwnd, x + w + 5, y + 5));
    assert!(input.hits.iter().any(|(_, a)| *a == Action::ToggleDone(board_hover.0, board_hover.1)));
    p.act(Action::ToggleDone(strip_done.0, strip_done.1), None, false);

    input.hover = None;
    p.act(Action::TogglePlannerTraits, None, false);
    shot(out, "overlay-planner-collapsed", r, p, input, game, false, false);
    assert_eq!(input.side_strip.unwrap().0[2], 64);
    p.side_strip_hot = true;
    shot(out, "overlay-planner-collapsed-handle", r, p, input, game, false, false);
    p.act(Action::TogglePlannerTraits, None, false);
    shot(out, "overlay-planner-handle", r, p, input, game, false, false);
    p.settings.side = TftSide::Right;
    input.hover = Some(Action::TogglePlannerTraits);
    shot(out, "overlay-planner-right-docked-handle", r, p, input, game, false, false);
    input.hover = None;
    p.side_strip_hot = false;
    shot(out, "overlay-planner-right-docked", r, p, input, game, false, false);
    assert_eq!(input.side_strip.unwrap().0[0], -170);
    p.settings.side = TftSide::Left;

    p.units = probe::preview_plan_team(p);
    p.guide = None;
    p.pin = None;
    p.edited = true;
    shot(out, "overlay-planner-inactive-traits", r, p, input, game, false, false);

    // A comp with Main and Alt builds, so the ribbon switch and its item line show.
    let alt = p.comps.iter()
        .filter(|c| !crate::tft::items::alt_build_carries(c).is_empty())
        .min_by_key(|c| c.units.len().abs_diff(9))
        .map(|c| c.id.clone())
        .expect("fixture needs a comp with an Alt build for overlay-planner-comp");
    p.act(Action::Open(Tab::Plan), None, false);
    p.load_pin(Some(alt));
    input.hover_index = None;
    input.hover = None;
    shot(out, "overlay-planner-comp", r, p, input, game, false, false);

    // Hover cards: a placed unit without items, and a pool unit. Both name best and alt items.
    p.bamboo.set_guide(tauri::async_runtime::block_on(crate::tft::tft_bamboo_tips(None)).unwrap());
    let bare = p.units.iter()
        .find(|u| u.items.is_empty() && p.playable(&u.api_name))
        .and_then(|u| u.board_index)
        .expect("fixture comp needs a placed unit without items");
    for (name, action) in [
        ("overlay-planner-unit-card", Action::Cell(bare)),
        ("overlay-planner-pool-card", Action::Add("DA_Lux19".into())),
    ] {
        input.hover_index = None;
        input.hover = Some(action);
        shot(out, name, r, p, input, game, true, false);
        let ([x, _, w, _], _) = input.side_strip.unwrap();
        assert!(input.flyout.as_ref().unwrap().rect[0] >= x + w + 6);
    }
}
