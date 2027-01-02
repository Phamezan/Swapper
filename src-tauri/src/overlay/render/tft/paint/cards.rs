use super::*;
use super::super::data::STAT_ICONS;
use std::collections::BTreeMap;

/// Logical width of the portrait-wall hover board preview (fits the 390px large hex board + padding).
pub(in super::super) const WALL_PREVIEW_W: i32 = 430;
const WALL_PREVIEW_GAP: i32 = 10;
const MAX_VERSION_ROWS: usize = 3;

/// Place the comps portrait-wall hover board beside the panel when the game window has room;
/// otherwise over the half of the panel away from the cursor, never covering the hovered tile.
pub(super) fn wall_preview_rect(
    trigger: Box2,
    panel_w: i32,
    height: i32,
    offset: i32,
    gutter: i32,
    w: i32,
    h: i32,
) -> Box2 {
    let min_y = 52;
    let max_y = (height - h - 4).max(min_y);
    let y = (trigger[1] + trigger[3] / 2 - h / 2).clamp(min_y, max_y);
    let right = panel_w + WALL_PREVIEW_GAP;
    if right + w + 4 <= panel_w + gutter - offset {
        return [right, y, w, h];
    }
    let left = -(w + WALL_PREVIEW_GAP);
    if left >= 4 - offset {
        return [left, y, w, h];
    }
    let cursor_x = trigger[0] + trigger[2] / 2;
    let x = if cursor_x < panel_w / 2 {
        (panel_w - w - 12).max(panel_w / 2 + 4).min((panel_w - w - 4).max(4))
    } else {
        12.min((panel_w - w - 4).max(4))
    };
    [x, y, w, h]
}

fn format_stat_value(value: f32, percent: bool) -> String {
    let num = if value.fract() == 0.0 {
        format!("{}", value as i64)
    } else {
        format!("{value}")
    };
    if percent { format!("{num}%") } else { num }
}

pub(super) fn stat_chips(stats: &BTreeMap<String, f32>) -> Vec<(&'static str, String)> {
    STAT_ICONS
        .iter()
        .filter_map(|meta| {
            let &value = stats.get(meta.key)?;
            if value == 0.0 {
                return None;
            }
            Some((meta.icon_id, format_stat_value(value, meta.percent)))
        })
        .collect()
}

/// Card height before wrapped description lines. The users section reserves its
/// height while loading so the card does not jump.
pub(super) fn item_card_base_height(
    meta_height: i32,
    callout: i32,
    items_h: i32,
    users: Option<super::super::item_users::HoverView<'_>>,
    hint: bool,
) -> i32 {
    60 + meta_height
        + callout
        + items_h
        + if users.is_some() { super::super::item_users::CARD_SECTION_H } else { 0 }
        + if hint { 30 } else { 0 }
}

#[test]
fn item_card_height_matches_while_users_load() {
    use super::super::item_users::{HoverView, UserRow};
    let rows = [UserRow {
        id: "DA_Qiyana19".into(),
        games: 8011,
        avg: 3.4,
        thin: false,
    }];
    let loading = item_card_base_height(28, 0, 0, Some(HoverView::Loading), false);
    let loaded = item_card_base_height(28, 0, 0, Some(HoverView::Loaded(&rows)), false);
    assert_eq!(loading, loaded);
    assert!(loaded > item_card_base_height(28, 0, 0, None, false));
}

#[test]
fn stat_chips_follow_canonical_order_and_format_values_without_plus() {
    let mut stats = BTreeMap::new();
    stats.insert("crit".into(), 35.0);
    stats.insert("ad".into(), 45.0);
    stats.insert("hp".into(), 300.0);
    stats.insert("manaRegen".into(), 1.5);
    stats.insert("ar".into(), 0.0);
    stats.insert("unknown".into(), 99.0);
    assert_eq!(
        stat_chips(&stats),
        vec![
            ("stat:hp", "300".into()),
            ("stat:ad", "45%".into()),
            ("stat:crit", "35%".into()),
            ("stat:manaRegen", "1.5".into()),
        ]
    );
}

fn unlock_condition(text: &str) -> String {
    text.split_whitespace().map(|word| {
        let digits = word.trim_end_matches(|c: char| !c.is_ascii_digit());
        match digits.parse::<u64>() {
            Ok(n) if n >= 1000 => format!("{}{}", explorer::count(n), &word[digits.len()..]),
            _ => word.to_owned(),
        }
    }).collect::<Vec<_>>().join(" ")
}

#[test]
fn unlock_numbers_preserve_stars_and_punctuation() {
    assert_eq!(unlock_condition("Deal 25000 damage with a 2-star unit."), "Deal 25,000 damage with a 2-star unit.");
    assert_eq!(unlock_condition("Earn 1000+ or 2,500."), "Earn 1,000+ or 2,500.");
}

// Place a card next to its trigger: prefer the right side, then left, then
// below/above, always clamped inside the overlay window.
pub(super) fn flyout(trigger: Box2, panel: i32, height: i32, offset: i32, gutter: i32, w: i32, h: i32) -> Box2 {
    let [tx, ty, tw, th] = trigger;
    let min_x = 4 - offset;
    let max_x = (panel + gutter - offset - w - 4).max(min_x);
    let max_y = (height - h - 2).max(2);
    let gap = 6;
    let top = ty.clamp(2, max_y);
    let right = tx + tw + gap;
    let left = tx - gap - w;
    let (x, y) = if right >= min_x && right <= max_x {
        (right, top)
    } else if left >= min_x && left <= max_x {
        (left, top)
    } else {
        let x = tx.clamp(min_x, max_x);
        let below = ty + th + gap;
        let above = ty - gap - h;
        if below <= max_y {
            (x, below)
        } else if above >= 2 {
            (x, above)
        } else {
            (x, top)
        }
    };
    [x.clamp(min_x, max_x), y.clamp(2, max_y), w, h]
}

/// Prefer the outside of the strip. If space runs out, callers use the panel for the card.
fn past_side_strip(strip: Box2, trigger_y: i32, height: i32, offset: i32, gutter: i32, panel: i32, w: i32, h: i32) -> Option<Box2> {
    let [x, _, width, _] = strip;
    let left = x < 0;
    let card_x = if left { x - w - 6 } else { x + width + 6 };
    let fits = card_x >= 4 - offset && card_x + w + 4 <= panel + gutter - offset;
    let y = trigger_y.clamp(2, (height - h - 2).max(2));
    fits.then_some([card_x, y, w, h])
}

/// The trigger rect of a selected (sticky) detail card in the current layout.
pub(super) fn detail_trigger(hits: &[Hit], id: &str) -> Option<Box2> {
    hits.iter().find(|(_, a)| matches!(a, Detail(d) if d == id)).map(|(b, _)| *b)
}

// Place a planner pool card outside the panel, level with its row, never over the pool
// while any gutter or room above the grid exists. It only records the gutter for hit_region.
pub(super) fn pool_flyout(
    trigger: Box2,
    pool: Box2,
    panel: i32,
    height: i32,
    offset: i32,
    gutter: i32,
    w: i32,
    h: i32,
) -> Box2 {
    let gap = 6;
    let max_y = (height - h - 2).max(2);
    let top = trigger[1].clamp(2, max_y);
    let right = panel + gap;
    if right + w + 4 <= panel + gutter - offset {
        return [right, top, w, h];
    }
    let left = -(w + gap);
    if left >= 4 - offset {
        return [left, top, w, h];
    }
    let min_x = 4 - offset;
    let max_x = (panel + gutter - offset - w - 4).max(min_x);
    let x = (pool[0] + (pool[2] - w) / 2).clamp(min_x, max_x);
    let y = (pool[1] - gap - h).clamp(2, max_y);
    [x, y, w, h]
}

fn pool_hit_bounds(hits: &[Hit]) -> Option<Box2> {
    let mut bounds: Option<Box2> = None;
    for [x, y, w, h] in hits.iter().filter_map(|(b, a)| matches!(a, Add(_)).then_some(*b)) {
        bounds = Some(match bounds {
            None => [x, y, w, h],
            Some([bx, by, bw, bh]) => {
                let x0 = bx.min(x);
                let y0 = by.min(y);
                let x1 = (bx + bw).max(x + w);
                let y1 = (by + bh).max(y + h);
                [x0, y0, x1 - x0, y1 - y0]
            }
        });
    }
    bounds
}

/// Place a compact hover label below (or above) a row of buttons so it never covers
/// neighbouring controls in the same row. Returns `(rect, is_below)`.
pub(super) fn row_tip_rect(
    trigger: Box2,
    panel_w: i32,
    height: i32,
    w: i32,
    h: i32,
    prefer_below: bool,
) -> (Box2, bool) {
    let gap = 8;
    let min_x = 4;
    let max_x = (panel_w - w - 4).max(min_x);
    let x = (trigger[0] + (trigger[2] - w) / 2).clamp(min_x, max_x);
    let below = trigger[1] + trigger[3] + gap;
    let above = trigger[1] - gap - h;
    let max_y = (height - h - 4).max(4);
    let (y, is_below) = if prefer_below {
        if below <= max_y {
            (below, true)
        } else if above >= 4 {
            (above, false)
        } else {
            (below.clamp(4, max_y), true)
        }
    } else if above >= 4 {
        (above, false)
    } else {
        (below.clamp(4, max_y), true)
    };
    ([x, y, w, h], is_below)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct SourceTip {
    pub primary: String,
    pub primary_color: u32,
    pub age: Option<String>,
}

pub(super) fn source_tip(panel: &Panel, s: Source) -> SourceTip {
    use super::super::plan::LoadState;
    if panel.tab == Tab::Augments {
        let count = panel.augments.iter().filter(|r| r.provider == s).count();
        let meta = panel.augment_meta(s);
        let age = (count > 0)
            .then_some(meta)
            .flatten()
            .filter(|m| m.stale && m.fetched_at > 0)
            .map(|m| format!("saved {}", comps::data_age(m.fetched_at)));
        return match panel.augment_state(s) {
            LoadState::Loading if count == 0 => SourceTip {
                primary: "Loading…".into(),
                primary_color: MUTED,
                age: None,
            },
            LoadState::Failed => SourceTip {
                primary: comps::failure_copy(source(s), panel.augment_failure.get(&s).copied()),
                primary_color: GOLD,
                age,
            },
            _ => SourceTip {
                primary: if count == 1 {
                    "1 augment".into()
                } else {
                    format!("{count} augments")
                },
                primary_color: INK,
                age,
            },
        };
    }
    let count = panel.comps.iter().filter(|c| c.source == s).count();
    let count_text = if count == 1 {
        "1 comp".to_owned()
    } else {
        format!("{count} comps")
    };
    let state = panel.comp_state(s);
    let meta = panel.comp_meta(s);
    if state == LoadState::Loading && count == 0 {
        return SourceTip {
            primary: "Loading…".into(),
            primary_color: MUTED,
            age: None,
        };
    }
    if state == LoadState::Failed {
        let age = (count > 0)
            .then_some(meta)
            .flatten()
            .filter(|m| m.fetched_at > 0)
            .map(|m| format!("saved {}", comps::data_age(m.fetched_at)));
        return SourceTip {
            primary: comps::failure_copy(source(s), panel.comp_failure(s)),
            primary_color: GOLD,
            age,
        };
    }
    if let Some(meta) = meta {
        if meta.bundled {
            return SourceTip {
                primary: count_text,
                primary_color: INK,
                age: Some("bundled".into()),
            };
        }
        if meta.failure.is_some() {
            let age = (count > 0 && meta.fetched_at > 0)
                .then(|| format!("saved {}", comps::data_age(meta.fetched_at)));
            return SourceTip {
                primary: comps::failure_copy(source(s), meta.failure),
                primary_color: GOLD,
                age,
            };
        }
        if meta.stale {
            let age = (meta.fetched_at > 0)
                .then(|| format!("saved {}", comps::data_age(meta.fetched_at)));
            return SourceTip {
                primary: count_text,
                primary_color: INK,
                age,
            };
        }
        if meta.fetched_at > 0 {
            return SourceTip {
                primary: count_text,
                primary_color: INK,
                age: Some(format!("updated {}", comps::data_age(meta.fetched_at))),
            };
        }
    }
    SourceTip {
        primary: count_text,
        primary_color: INK,
        age: None,
    }
}

/// A card opened by hovering lets the cursor through, so it goes away with the hover and never
/// blocks what it covers. Only a card pinned open by a click holds the cursor.
pub(super) fn record_flyout(slot: &mut Option<Flyout>, trigger: Box2, rect: Box2, action: Option<Action>, pinned: bool) {
    if let Some(action) = action {
        *slot = Some(Flyout { trigger, rect, action, pass_through: !pinned });
    }
}

#[test]
fn selected_detail_keeps_its_trigger_rect() {
    let hits = vec![
        ([10, 20, 80, 30], Detail("a".into())),
        ([10, 60, 80, 30], Detail("b".into())),
    ];
    assert_eq!(detail_trigger(&hits, "b"), Some([10, 60, 80, 30]));
    assert_eq!(detail_trigger(&hits, "missing"), None);
}

#[test]
fn versions_on_the_comp_page_open_no_card() {
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(WIDTH + CARD, 600).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let mut p = Panel { tab: Tab::Comps, ..Default::default() };
    p.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {"set": 19, "champions": {}, "items": {}, "traits": {}, "augments": {}, "wisps": {}},
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [], "augment_tiers": {}
    })).unwrap());
    p.comps = vec![serde_json::from_value(serde_json::json!({
        "id": "a", "name": "A", "tier": "A", "source": "TFTAcademy", "source_url": "", "units": []
    })).unwrap()];
    for (open, shows) in [(None, true), (Some("a".to_owned()), false)] {
        p.comp_detail = open;
        let action = CompDetail(Some("a".into()));
        let mut canvas = Canvas {
            surface: Target::Gdi(&surface),
            panel: &p,
            hits: vec![([13, 92, 180, 28], action.clone())],
            scale: 1.,
            offset: 0,
            gutter: CARD,
            height: 600,
            focus: None,
            hover_index: Some(0),
            scrollbar: None, picker_hits: None,
            clip_y: None,
            hover: Some(action),
            drag: None,
            flyout: None,
            side_strip: None,
        };
        canvas.card().unwrap();
        assert_eq!(canvas.flyout.is_some(), shows);
    }
}

#[test]
fn sticky_detail_ignores_unrelated_hover_for_source_and_trigger() {
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(WIDTH + CARD, 600).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let mut p = Panel::default();
    p.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {"set": 19, "champions": {}, "items": {"item": {"name": "Item"}}, "traits": {}, "augments": {}, "wisps": {}},
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [], "augment_tiers": {}
    })).unwrap());
    p.detail = Some("item".into());
    let hits = vec![
        ([300, 10, 40, 40], Action::Fold),
        ([10, 60, 80, 30], Detail("item".into())),
    ];
    let mut canvas = Canvas {
        surface: Target::Gdi(&surface),
        panel: &p,
        hits,
        scale: 1.,
        offset: 0,
        gutter: CARD,
        height: 600,
        focus: None,
        hover_index: Some(0),
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: Some(Action::Fold),
        drag: None,
        flyout: None,
        side_strip: None,
    };
    canvas.card().unwrap();
    let flyout = canvas.flyout.expect("sticky detail flyout");
    assert_eq!(flyout.trigger, [10, 60, 80, 30]);
    assert_eq!(flyout.action, Detail("item".into()));
    assert_eq!(flyout.rect[0], 10 + 80 + 6);
    assert!(!flyout.pass_through);
}

#[test]
fn flyouts_open_beside_the_trigger_flip_and_clamp() {
    // Opens right next to the trigger, over the panel instead of at the edge.
    assert_eq!(flyout([12, 51, 24, 22], WIDTH, 780, 0, CARD, 110, 34), [42, 51, 110, 34]);
    // No room right: flips to the left of the trigger.
    assert_eq!(flyout([390, 100, 24, 24], WIDTH, 780, 0, 0, 320, 246), [64, 100, 320, 246]);
    // Clamps at the bottom after choosing the right side.
    assert_eq!(flyout([12, 752, 24, 20], WIDTH, 780, 0, CARD, 320, 246), [42, 532, 320, 246]);
    // Neither side fits: opens below, then above when below has no room.
    assert_eq!(flyout([150, 100, 40, 30], WIDTH, 780, 0, 0, 320, 100), [102, 136, 320, 100]);
    assert_eq!(flyout([150, 690, 40, 30], WIDTH, 780, 0, 0, 320, 100), [102, 584, 320, 100]);
    // Left gutter uses the same clamp bounds.
    assert_eq!(flyout([12, 51, 24, 22], WIDTH, 780, CARD, CARD, 110, 34), [42, 51, 110, 34]);
}

#[test]
fn side_strip_flyout_opens_past_the_strip_on_both_sides() {
    assert_eq!(
        past_side_strip([WIDTH, 87, 170, 200], 90, 700, 0, 500, WIDTH, 320, 200),
        Some([WIDTH + 176, 90, 320, 200])
    );
    assert_eq!(
        past_side_strip([-170, 87, 170, 200], 630, 700, 500, 500, WIDTH, 320, 200),
        Some([-496, 498, 320, 200])
    );
    assert_eq!(
        past_side_strip([WIDTH, 87, 170, 200], 90, 700, 0, 450, WIDTH, 320, 200),
        None
    );
}

#[test]
fn pool_flyout_uses_gutter_then_sits_above_the_grid() {
    let trigger = [53, 300, 40, 40];
    let pool = [13, 300, 400, 120];
    // Right gutter: starts just past the panel's right edge.
    assert_eq!(pool_flyout(trigger, pool, WIDTH, 780, 0, CARD, 320, 200), [432, 300, 320, 200]);
    // Left gutter: ends just before the panel's left edge.
    assert_eq!(pool_flyout(trigger, pool, WIDTH, 780, CARD, CARD, 320, 200), [-326, 300, 320, 200]);
    // No gutter: above the first pool row, centred over the grid.
    assert_eq!(pool_flyout(trigger, pool, WIDTH, 780, 0, 0, 320, 200), [53, 94, 320, 200]);
    // A gutter too narrow for the card also falls back above the grid.
    assert_eq!(pool_flyout(trigger, pool, WIDTH, 780, 0, 200, 320, 200), [53, 94, 320, 200]);
    // Not enough room above the row: clamp to the window top.
    assert_eq!(pool_flyout(trigger, [13, 150, 400, 120], WIDTH, 780, 0, 0, 320, 200), [53, 2, 320, 200]);
}

#[test]
fn only_a_pinned_card_holds_the_cursor() {
    let mut slot = None;
    let trigger = [53, 300, 40, 40];
    let rect = [432, 300, 320, 200];
    record_flyout(&mut slot, trigger, rect, Some(Add("a".into())), false);
    let flyout = slot.as_ref().expect("pool flyout recorded");
    assert_eq!(flyout.trigger, trigger);
    assert_eq!(flyout.rect, rect);
    assert_eq!(flyout.action, Add("a".into()));
    assert!(flyout.pass_through);
    record_flyout(&mut slot, trigger, rect, Some(Add("a".into())), true);
    assert!(!slot.unwrap().pass_through);
}

/// The card lists items to build, so a build that repeats one names it once.
fn distinct(items: &[String]) -> Vec<String> {
    let mut seen = std::collections::BTreeSet::new();
    items.iter().filter(|id| seen.insert(*id)).cloned().collect()
}

#[test]
fn best_items_name_a_repeated_item_once() {
    let items = ["steraks", "steraks", "crownguard", "helm"].map(String::from);
    assert_eq!(distinct(&items), ["steraks", "crownguard", "helm"]);
}

#[test]
fn wall_preview_stays_beside_panel_and_away_from_cursor() {
    let h = 300;
    // 16:9 1920x1080 and 2560x1440 (both 1160 logical panel width, 446 gutter).
    for col in 0..10 {
        let tx = 58 + (1086 * col) / 10;
        let trigger = [tx, 200, 108, 98];
        let right_side = wall_preview_rect(trigger, 1160, 846, 0, 446, WALL_PREVIEW_W, h);
        assert!(right_side[0] >= 1160 + WALL_PREVIEW_GAP, "16:9 left panel col {col}: {right_side:?}");
        let left_side = wall_preview_rect(trigger, 1160, 846, 446, 446, WALL_PREVIEW_W, h);
        assert!(left_side[0] + left_side[2] <= -WALL_PREVIEW_GAP, "16:9 right panel col {col}: {left_side:?}");
    }
    // 4:3 (1440x1080 -> gutter ~358) and narrow (1280x720 -> gutter ~0): opens on opposite half.
    for (gutter, offset) in [(358, 0), (358, 358), (0, 0)] {
        for col in 0..10 {
            let tx = 58 + (1086 * col) / 10;
            let trigger = [tx, 200, 108, 98];
            let card = wall_preview_rect(trigger, 1160, 846, offset, gutter, WALL_PREVIEW_W, h);
            assert!(card[0] >= 0 && card[0] + card[2] <= 1160, "fallback bounds col {col}: {card:?}");
            let overlap = card[0] < trigger[0] + trigger[2]
                && trigger[0] < card[0] + card[2]
                && card[1] < trigger[1] + trigger[3]
                && trigger[1] < card[1] + card[3];
            assert!(!overlap, "fallback overlaps hovered col {col} (gutter={gutter}): card={card:?} trigger={trigger:?}");
            let cursor_x = trigger[0] + trigger[2] / 2;
            if cursor_x < 580 {
                assert!(card[0] >= 580, "cursor left half -> card right half col {col}: {card:?}");
            } else {
                assert!(card[0] + card[2] <= 580, "cursor right half -> card left half col {col}: {card:?}");
            }
        }
    }
}

#[test]
fn source_card_never_overlaps_any_source_icon_and_takes_no_input() {
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(1160, 846).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    for (width, overview) in [(WIDTH, false), (1160, true)] {
        for s in super::super::plan::COMP_SOURCES {
            let mut p = Panel::default();
            p.tab = Tab::Comps;
            p.overview = overview;
            p.comp_state.insert(s, super::super::plan::LoadState::Loaded);
            p.comp_meta.insert(
                s,
                super::super::plan::FeedMeta {
                    fetched_at: now.saturating_sub(12 * 60 + 10),
                    ..Default::default()
                },
            );
            let mut hits = Vec::new();
            let mut x = 76;
            for src in super::reference::source_list(Tab::Comps) {
                hits.push(([x, 51, 30, 28], Provider(src)));
                x += 30;
            }
            let trigger = hits.iter().find(|(_, a)| *a == Provider(s)).unwrap().0;
            let (rect, is_below) = row_tip_rect(trigger, width, 780, 270, 58, true);
            assert!(is_below, "source card should open below the icon row");
            assert!(rect[0] >= 4 && rect[0] + rect[2] <= width - 4);
            for (icon_box, _) in &hits {
                let overlap = rect[0] < icon_box[0] + icon_box[2]
                    && icon_box[0] < rect[0] + rect[2]
                    && rect[1] < icon_box[1] + icon_box[3]
                    && icon_box[1] < rect[1] + rect[3];
                assert!(!overlap, "width={width} source={s:?}: {rect:?} overlaps {icon_box:?}");
            }
            let mut canvas = Canvas {
                surface: Target::Gdi(&surface),
                panel: &p,
                hits,
                scale: 1.,
                offset: 0,
                gutter: 0,
                height: 780,
                focus: None,
                hover_index: None,
                scrollbar: None,
                picker_hits: None,
                clip_y: None,
                hover: Some(Provider(s)),
                drag: None,
                flyout: None,
                side_strip: None,
            };
            canvas.card().unwrap();
            assert!(canvas.flyout.is_none(), "source card must not block mouse input");
        }
    }
}

#[test]
fn source_tip_copy_covers_fresh_stale_bundled_failed_and_loading() {
    use super::super::plan::{FeedMeta, LoadState};
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let comp = |id: &str, src: Source| -> Comp {
        serde_json::from_value(serde_json::json!({
            "id": id, "name": id, "tier": "S", "source": src, "source_url": "", "units": []
        }))
        .unwrap()
    };
    let mut p = Panel::default();
    p.tab = Tab::Comps;

    // Loading.
    let loading = source_tip(&p, Source::LaCasita);
    assert_eq!(loading.primary, "Loading…");
    assert_eq!(loading.age, None);

    // Fresh.
    p.comps = vec![comp("c1", Source::LaCasita), comp("c2", Source::LaCasita)];
    p.comp_state.insert(Source::LaCasita, LoadState::Loaded);
    p.comp_meta.insert(
        Source::LaCasita,
        FeedMeta { fetched_at: now.saturating_sub(12 * 60 + 10), ..Default::default() },
    );
    let fresh = source_tip(&p, Source::LaCasita);
    assert_eq!(fresh.primary, "2 comps");
    assert_eq!(fresh.primary_color, INK);
    assert_eq!(fresh.age.as_deref(), Some("updated 12 min ago"));

    // Stale (no failure).
    p.comp_meta.insert(
        Source::LaCasita,
        FeedMeta { fetched_at: now.saturating_sub(5 * 3600 + 10), stale: true, ..Default::default() },
    );
    let stale = source_tip(&p, Source::LaCasita);
    assert_eq!(stale.primary, "2 comps");
    assert_eq!(stale.primary_color, INK);
    assert_eq!(stale.age.as_deref(), Some("saved 5 h ago"));

    // Bundled.
    p.comps = vec![comp("e1", Source::Experimental)];
    p.comp_state.insert(Source::Experimental, LoadState::Loaded);
    p.comp_meta.insert(Source::Experimental, FeedMeta { bundled: true, ..Default::default() });
    let bundled = source_tip(&p, Source::Experimental);
    assert_eq!(bundled.primary, "1 comp");
    assert_eq!(bundled.age.as_deref(), Some("bundled"));

    // Failed without held rows.
    p.comp_state.insert(Source::TftHandbook, LoadState::Failed);
    p.comp_failure.insert(Source::TftHandbook, crate::tft::FailureKind::Offline);
    let failed_empty = source_tip(&p, Source::TftHandbook);
    assert_eq!(failed_empty.primary, "Can't reach TFT Handbook");
    assert_eq!(failed_empty.primary_color, GOLD);
    assert_eq!(failed_empty.age, None);

    // Failed with held rows.
    p.comps.push(comp("h1", Source::TftHandbook));
    p.comp_meta.insert(
        Source::TftHandbook,
        FeedMeta {
            fetched_at: now.saturating_sub(5 * 3600 + 10),
            stale: true,
            failure: Some(crate::tft::FailureKind::Offline),
            ..Default::default()
        },
    );
    let failed_held = source_tip(&p, Source::TftHandbook);
    assert_eq!(failed_held.primary, "Can't reach TFT Handbook");
    assert_eq!(failed_held.primary_color, GOLD);
    assert_eq!(failed_held.age.as_deref(), Some("saved 5 h ago"));

    for tip in [loading, fresh, stale, bundled, failed_empty, failed_held] {
        assert!(!tip.primary.contains('\u{00b7}'));
        if let Some(age) = tip.age {
            assert!(!age.contains('\u{00b7}'));
        }
    }
}

impl Canvas<'_> {
    /// Card copy with its numbers picked out.
    pub(super) fn rich_line(&self, mut x: i32, y: i32, h: i32, line: &str) -> Result<(), String> {
        for word in line.split_inclusive(' ') {
            let strong = word.contains(|c: char| c.is_ascii_digit());
            let w = self.font()?.measure(word, self.px(14), strong).map_err(|e| e.to_string())?;
            let width = (w / self.scale).round() as i32;
            self.text([x,y,width+3,h], word, 14, strong, if strong { GOLD } else { INK }, false)?;
            x += width;
        }
        Ok(())
    }

    /// Trait metals on the open comp or the planner board, counting the hovered unit in.
    fn trait_metals(&self, id: &str) -> Vec<(String, u32)> {
        let p = self.panel;
        let Some(c) = &p.catalog else { return vec![] };
        let guide = p.comp_detail.as_ref().filter(|_| p.tab == Tab::Comps).and_then(|open| p.comps.iter().find(|c| &c.id == open));
        let mut units: Vec<Unit> = guide.map_or_else(|| p.roll_units().cloned().collect(), |c| c.units.clone());
        if !units.iter().any(|u| u.api_name == id) {
            units.push(Unit { api_name: id.to_owned(), items: vec![], stars: None, board_index: None });
        }
        planner::active_traits(c, units.iter()).into_iter().map(|(_, _, id, color)| (id, color)).collect()
    }

    pub(super) fn anchor(&self) -> Option<&Hit> {
        self.hover_index.and_then(|i| self.hits.get(i))
            .filter(|(_, a)| self.hover.as_ref() == Some(a))
            .or_else(|| self.hits.iter().find(|(_, a)| self.hover.as_ref() == Some(a)))
    }

    pub(super) fn wrap(&self, text: &str, width: i32, size: i32) -> Result<Vec<String>, String> {
        self.font()?
            .wrap(text, self.px(size), width as f32 * self.scale)
            .map_err(|e| e.to_string())
    }

    fn row_tip_caret(&self, tip_x: i32, card: Box2, below: bool, edge: u32) -> Result<(), String> {
        let [x, y, w, h] = card;
        let cx = tip_x.clamp(x + 12, x + w - 12);
        let pt = |px: i32, py: i32| PointF {
            X: (px + self.offset) as f32 * self.scale,
            Y: py as f32 * self.scale,
        };
        let pts = if below {
            [pt(cx - 6, y + 1), pt(cx, y - 5), pt(cx + 6, y + 1)]
        } else {
            [pt(cx - 6, y + h - 1), pt(cx, y + h + 5), pt(cx + 6, y + h - 1)]
        };
        let fill = match self.surface {
            #[cfg(feature = "d2d")]
            Target::Gpu(_) => gpu::ui::POPOVER | 0xff00_0000,
            Target::Gdi(_) => self.tint(RAISED),
        };
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.path(&pts, fill, None)?;
            return g.path(&pts, edge, Some(self.scale.max(1.)));
        }
        #[allow(irrefutable_let_patterns)]
        if let Target::Gdi(s) = self.surface {
            s.with_brush(fill, |brush| unsafe {
                GdipFillPolygon(s.graphics, brush, pts.as_ptr(), 3, FillModeAlternate)
            })?;
            s.with_pen(edge, self.scale.max(1.), |pen| unsafe {
                GdipSetPenLineJoin(pen, LineJoinRound);
                GdipDrawLines(s.graphics, pen, pts.as_ptr(), 3)
            })?;
        }
        Ok(())
    }

    fn source_card(&self, s: Source, trigger: Box2) -> Result<(), String> {
        let p = self.panel;
        let tip = source_tip(p, s);
        let title = source(s);
        let title_w = self.measure_text(title, 15, true)?;
        let primary_w = self.measure_text(&tip.primary, 13, false)?;
        let age_w = tip
            .age
            .as_deref()
            .map(|a| self.measure_text(a, 13, false))
            .transpose()?
            .unwrap_or(0);
        let gap = if age_w > 0 { 6 } else { 0 };
        let max_w = (p.width() - 8).max(180);
        let chrome = 10 + 34 + 10 + 14;
        let avail_w = (max_w - chrome).max(80);
        let same_line = primary_w + gap + age_w <= avail_w;
        let (primary_lines, text_w, line2_h) = if same_line {
            (
                vec![tip.primary.clone()],
                title_w.max(primary_w + gap + age_w).min(avail_w),
                18,
            )
        } else {
            let lines = self.wrap(&tip.primary, avail_w, 13)?;
            let count = lines.len().max(1) as i32;
            (lines, avail_w, count * 18 + if age_w > 0 { 18 } else { 0 })
        };
        let w = (chrome + text_w).clamp(180.min(max_w), max_w);
        let h = 10 + 20 + line2_h + 10;
        let (b, is_below) = row_tip_rect(trigger, p.width(), self.height, w, h, true);
        let [x, y, _, _] = b;
        self.flush()?;
        self.popover(b, RAISED, LINE_2)?;
        self.row_tip_caret(trigger[0] + trigger[2] / 2, b, is_below, LINE_2)?;
        let tile = [x + 10, y + (h - 34) / 2, 34, 34];
        self.slab(tile, 6, DEEP_WELL, Some(LINE_1))?;
        self.icon(inset(tile, 5), source(s))?;
        let tx = x + 54;
        let ty = y + 10;
        self.text([tx, ty, text_w + 2, 20], title, 15, true, INK, false)?;
        if same_line {
            self.text([tx, ty + 20, primary_w + 2, 18], &tip.primary, 13, false, tip.primary_color, false)?;
            if let Some(age) = &tip.age {
                self.text([tx + primary_w + gap, ty + 20, age_w + 2, 18], age, 13, false, MUTED, false)?;
            }
        } else {
            let mut ly = ty + 20;
            for line in &primary_lines {
                self.text([tx, ly, text_w + 2, 18], line, 13, false, tip.primary_color, false)?;
                ly += 18;
            }
            if let Some(age) = &tip.age {
                self.text([tx, ly, text_w + 2, 18], age, 13, false, MUTED, false)?;
            }
        }
        Ok(())
    }

    fn card_position(&self, trigger: Box2, pool: Option<Box2>, w: i32, h: i32) -> Box2 {
        let panel = self.panel.width();
        let (offset, gutter) = if let Some(([x, y, _, strip_h], _)) = self.side_strip {
            let reach = self.panel.side_strip_reach();
            let strip = [if x < 0 { -reach } else { panel }, y, reach, strip_h];
            if let Some(card) = past_side_strip(strip, trigger[1], self.height, self.offset, self.gutter, panel, w, h) {
                return card;
            }
            (0, 0)
        } else {
            (self.offset, self.gutter)
        };
        match pool {
            Some(pool) => pool_flyout(trigger, pool, panel, self.height, offset, gutter, w, h),
            None => flyout(trigger, panel, self.height, offset, gutter, w, h),
        }
    }

    fn wall_comp_card(&mut self, c: &Comp, trigger: Box2, origin: Option<Action>) -> Result<(), String> {
        let p = self.panel;
        let Some(catalog) = &p.catalog else { return Ok(()) };
        let source_comps: Vec<&Comp> = p.comps.iter().filter(|other| other.source == c.source).collect();
        let versions = versions::Versions::new(&source_comps);
        let group = versions.of(&c.id);
        let pad_x = 20;
        let content_w = WALL_PREVIEW_W - pad_x * 2;
        let mut version_rows: Vec<Vec<(String, String, u32, bool, i32)>> = Vec::new();
        if group.len() > 1 {
            let mut row = Vec::new();
            let mut rx = 0;
            for v in group {
                let (badge, color) = comps::comp_badge_label(v).unwrap_or(("X", MUTED));
                let bw = self.measure_text(badge, 12, true)?;
                let nw = self.measure_text(&v.name, 13, v.id == c.id)?;
                let item_w = (bw + 5 + nw).min(content_w);
                if !row.is_empty() && rx + 12 + item_w > content_w {
                    version_rows.push(std::mem::take(&mut row));
                    rx = 0;
                } else if !row.is_empty() {
                    rx += 12;
                }
                row.push((badge.to_owned(), v.name.clone(), color, v.id == c.id, item_w));
                rx += item_w;
            }
            if !row.is_empty() {
                version_rows.push(row);
            }
        }
        // A long list must not push the board off a small window.
        let hidden: usize = version_rows.iter().skip(MAX_VERSION_ROWS).map(Vec::len).sum();
        version_rows.truncate(MAX_VERSION_ROWS);
        if let Some(row) = version_rows.last_mut().filter(|_| hidden > 0) {
            row.pop();
            row.push((format!("+{}", hidden + 1), String::new(), MUTED, false, 40));
        }
        let versions_h = if version_rows.is_empty() { 0 } else { 8 + version_rows.len() as i32 * 22 };
        let board_h = 198;
        let h = 16 + 28 + versions_h + 18 + board_h + 18;
        let b = wall_preview_rect(trigger, p.width(), self.height, self.offset, self.gutter, WALL_PREVIEW_W, h);
        let [x, y, w, _] = b;
        self.flush()?;
        self.popover(b, RAIL, LINE_2)?;
        // Always pass-through so the board vanishes the instant the cursor leaves the comp.
        record_flyout(&mut self.flyout, trigger, b, origin, false);
        let mut tx = x + pad_x;
        if let Some((badge, color)) = comps::comp_badge_label(c) {
            let bw = self.measure_text(badge, 22, true)?;
            self.text([tx, y + 14, bw + 4, 30], badge, 22, true, color, false)?;
            tx += bw + 10;
        }
        let mut team = c.units.clone();
        let estimated = team.iter().any(|u| u.board_index.is_none());
        let mut right = x + w - pad_x;
        if estimated {
            let label = "Estimated positions";
            right -= self.badge_width(label, None, 140, 20)?;
            self.badge([right, y + 20, 140, 20], label, None, MUTED)?;
            right -= 8;
        }
        if let Some(chip) = comps::change_chip(c.change.as_ref()) {
            right -= self.badge_width(&chip.label, chip.icon, 60, 20)?;
            self.badge([right, y + 20, 60, 20], &chip.label, chip.icon, chip.color)?;
            right -= 8;
        }
        self.text([tx, y + 14, (right - tx).max(60), 30], &c.name, 19, true, INK, false)?;
        let mut vy = y + 50;
        for row in version_rows {
            let mut vx = x + pad_x;
            for (badge, name, color, active, item_w) in row {
                let bw = self.measure_text(&badge, 12, true)?;
                self.text([vx, vy, bw + 2, 20], &badge, 12, true, color, false)?;
                self.text([vx + bw + 5, vy, (item_w - bw - 5).max(10), 20], &name, 13, active, if active { INK } else { MUTED }, false)?;
                if active {
                    self.fill([vx, vy + 20, item_w, 2], INK)?;
                }
                vx += item_w + 12;
            }
            vy += 22;
        }
        if estimated {
            crate::tft::auto_place(&mut team, c.main_champion.as_deref(), Some(catalog));
        }
        for unit in &mut team {
            unit.items.clear();
        }
        let board_y = y + 16 + 28 + versions_h + 18;
        self.board(x + w / 2, board_y, &team, false, false)?;
        Ok(())
    }

    pub(super) fn card(&mut self) -> Result<(), String> {
        if self.menu_open() { return Ok(()); }
        let p = self.panel;
        if p.tab == Tab::Items && p.item_page_open() && !matches!(self.hover, Some(HoverUser(_))) {
            return Ok(());
        }
        let hover_trigger = self.anchor().map(|(b, _)| *b)
            .unwrap_or([p.width() - 20, 90, 20, 20]);
        let hover_origin = self.hover.clone();
        let place_hover = |w, h| self.card_position(hover_trigger, None, w, h);
        if self.panel.side_strip_kind() == Some(plan::SideStrip::PlannerTraits)
            && self.side_strip.is_some_and(|(strip, _)| in_box(&strip, hover_trigger[0], hover_trigger[1]))
        {
            let collapsed = p.settings.planner_traits_collapsed;
            let tip = match &hover_origin {
                Some(Detail(id)) if collapsed && p.detail.as_ref() != Some(id) => Some(name(p, id)),
                _ => None,
            };
            if let Some(label) = tip {
                let width = (self.measure_text(label, 14, false)? + 22).clamp(72, p.width() - 8);
                let b = place_hover(width, 32);
                self.popover(b, WELL, LINE)?;
                record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone(), false);
                return self.label(b, label, 14, INK, true);
            }
        }
        let place_row_tip = |w, h| row_tip_rect(hover_trigger, p.width(), self.height, w, h, true).0;
        if matches!(hover_origin, Some(Explore(stats::Edit::Pick(stats::Picker::ItemCount(..) | stats::Picker::ReplaceUnit(_))))) {
            let label = if matches!(hover_origin, Some(Explore(stats::Edit::Pick(stats::Picker::ItemCount(..))))) { "Item count" } else { "Swap unit" };
            let b = place_row_tip(100, 32);
            self.popover(b, WELL, LINE)?;
            return self.label(b, label, 13, INK, true);
        }
        if let (Some(Credits), Some(i)) = (&self.hover, p.tools.sheet) {
            self.flush()?;
            let raw = if i == tools::TECH_VAULT {
                "Bamboo".to_owned()
            } else {
                active_sheet(p, i).sources.clone()
            };
            let w = if raw.len() <= 22 { 184 } else { 318 };
            let sources = self.wrap(&raw, 294, 12)?;
            let b = place_row_tip(w, 10 + sources.len() as i32 * 18);
            let [x,y,_,_] = b;
            self.popover(b, WELL, LINE)?;
            self.fill([x+8,y,w-16,2], SAGE)?;
            for (j, line) in sources.iter().enumerate() {
                self.label([x+6,y+5+j as i32*18,w-12,18], line, 12, INK, true)?;
            }
            return Ok(());
        }
        if let Some(Kind(Some(i))) = self.hover {
            if let Some(name) = reference::kind_labels(p.tab).get(i as usize) {
                let b = place_row_tip(110, 34);
                self.popover(b, WELL, LINE)?;
                return self.label(b, name, 14, INK, true);
            }
        }
        if let Some(Provider(s)) = self.hover {
            return self.source_card(s, hover_trigger);
        }
        if let Some(Family(family)) = self.hover {
            let b = place_row_tip(120, 34);
            self.popover(b, WELL, LINE)?;
            return self.label(b, family.label(), 14, INK, true);
        }
        if matches!(self.hover, Some(ItemStart(_))) {
            let b = place_row_tip(110, 34);
            self.popover(b, WELL, LINE)?;
            return self.label(b, "Item opener", 14, INK, true);
        }
        let Some(catalog) = &p.catalog else {
            return Ok(());
        };
        let mut placed = None;
        let mut sticky = false;
        let id = match &self.hover {
            // On the comp page the card would cover the other versions, and the page shows the board.
            Some(Pin(id) | CompDetail(Some(id))) if p.tab != Tab::Comps || p.comp_detail.is_none() => {
                let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                    return Ok(());
                };
                if matches!(self.hover, Some(Pin(_))) && p.tab == Tab::Comps && p.overview && p.comp_detail.is_none() {
                    return self.wall_comp_card(c, hover_trigger, hover_origin);
                }
                let source_comps: Vec<&Comp> = p.comps.iter().filter(|other| other.source == c.source).collect();
                let versions = versions::Versions::new(&source_comps);
                let others: Vec<_> = versions.of(id).iter().filter(|other| other.id != *id)
                    .map(|other| format!("{} ({})", other.name, other.tier.as_deref().unwrap_or("X")))
                    .collect();
                let others_h = if others.is_empty() { 0 } else { 26 };
                let b = place_hover(320, 246 + others_h);
                let [x,y,_,_] = b;
                self.popover(b, RAIL, LINE)?;
                record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone(), false);
                let tier = reference::tone(c.tier.as_deref().unwrap_or("X"));
                self.wash([x+3, y+3, 314, 35], (tier & 0xffffff) | 0x50000000, 0, true)?;
                self.fill([x+8, y, 304, 2], tier)?;
                let mut team = c.units.clone();
                let estimated = team.iter().any(|u| u.board_index.is_none());
                if estimated {
                    crate::tft::auto_place(&mut team, c.main_champion.as_deref(), Some(catalog));
                }
                self.label([x + 9, y + 3, 180, 30], &c.name, 16, INK, false)?;
                self.badge([x+190,y+7,124,22], if estimated { "Estimated positions" } else { "Final board" }, None, tier)?;
                self.board(x + 160, y + 52, &team, false, true)?;
                if !others.is_empty() {
                    let label = format!("Also: {}", others.join(", "));
                    self.text([x+12, y+214, 296, 20], &label, 13, false, INK, false)?;
                }
                let y = y + others_h;
                self.fill([x+1, y+215, 318, 1], LINE)?;
                let action = if matches!(self.hover, Some(CompDetail(_))) { "View details" }
                    else if p.overview || p.tab == Tab::Explorer { "Right-click details" } else { "Click to pin" };
                self.footer_hint([x+12, y+216, 129, 28], action)?;
                self.comp_badge([x+151, y+220, 160, 20], c)?;
                return Ok(());
            }
            Some(Overview(all)) => {
                let b = place_row_tip(110, 34);
                self.popover(b, WELL, LINE)?;
                return self.label(
                    b,
                    match (*all, p.tab) {
                        (false, _) => "List",
                        (_, Tab::Augments) => "All augments",
                        _ => "All comps",
                    },
                    14,
                    INK,
                    true,
                );
            }
            Some(ItemSlot(Some((cell,j)))) => {
                let Some(id) = p.at(*cell).and_then(|u| u.items.get(*j)) else { return Ok(()) };
                id
            }
            Some(Equip(Some(id)) | BuildItem(id, _)) => id,
            Some(ExplorerPortrait(idx, excluded)) => {
                let Some(u) = p.stats.question.card_unit(*idx, *excluded) else { return Ok(()) };
                &u.id
            }
            Some(Explore(stats::Edit::Target(stats::ItemTarget::Unit(i)))) => {
                let Some(u) = p.stats.question.units.get(*i) else { return Ok(()) };
                &u.id
            }
            Some(Explore(
                stats::Edit::AddUnit(id, _)
                | stats::Edit::AddUnitThreeItems(id, ..)
                | stats::Edit::ReplaceUnit(_, id)
                | stats::Edit::AddTrait(id, _)
                | stats::Edit::AddBoardItem(id)
                | stats::Edit::AssignBoardItemsToUnit(id)
                | stats::Edit::AddUnitRange(id, _),
            )) => id,
            Some(Explore(stats::Edit::Exclude(ex))) => ex.id(),
            Some(Explore(stats::Edit::ClearExclusion(i))) => {
                let Some(ex) = p.stats.question.exclusions.get(*i) else { return Ok(()) };
                ex.id()
            }
            Some(Explore(stats::Edit::RemoveTrait(i))) => {
                let Some((id, _)) = p.stats.question.traits.get(*i) else { return Ok(()) };
                id
            }
            Some(Explore(stats::Edit::RemoveBoardItem(i))) => {
                let Some(id) = p.stats.question.board_items.get(*i) else { return Ok(()) };
                id
            }
            Some(Explore(stats::Edit::AddItems(_, ids))) => {
                let Some(id) = ids.first() else { return Ok(()) };
                id
            }
            Some(Explore(stats::Edit::RemoveItem(u, i))) => {
                let Some(id) = p.stats.question.units.get(*u).and_then(|u| u.items.get(*i)) else { return Ok(()) };
                id
            }
            Some(Tool(tools::Edit::Unit(id))) => id,
            Some(HoverUser(id)) => id,
            Some(Add(id) | Detail(id) | Component(id)) => id,
            Some(Cell(i)) => {
                placed = p.at(*i);
                let Some(u) = placed else { return Ok(()) };
                &u.api_name
            }
            _ => {
                let Some(id) = &p.detail else { return Ok(()) };
                sticky = true;
                id
            }
        };
        // Resting on a pinned card reads as hovering its trigger, so `sticky` alone misses it.
        let pinned = p.detail.as_deref() == Some(id);
        let trigger = if sticky {
            detail_trigger(&self.hits, id).unwrap_or([p.width() - 20, 90, 20, 20])
        } else {
            hover_trigger
        };
        let origin = if sticky {
            Some(Detail(id.to_owned()))
        } else {
            hover_origin.clone()
        };
        let pool = (matches!(self.hover, Some(Add(_))) && p.tab == Tab::Plan)
            .then(|| pool_hit_bounds(&self.hits))
            .flatten();
        let place = |w, h| self.card_position(trigger, pool, w, h);
        if catalog.assets.champions.contains_key(id) && !catalog.shop_champion(id) { return Ok(()); }
        let Some(asset) = asset(p, id) else {
            return Ok(());
        };
        let mut lines = Vec::new();
        let mut gear = asset.composition.clone();
        let item_card = catalog.assets.items.contains_key(id)
            && !catalog.assets.champions.contains_key(id)
            && !catalog.assets.augments.contains_key(id)
            && !catalog.assets.traits.contains_key(id);
        let item_header = item_card.then(|| self.item_header_layout(id, 296)).transpose()?;
        if let Some(header) = &item_header {
            lines = header.lines.clone();
        }
        let mut hint = String::new();
        let mut condition = Vec::new();
        let mut required = None;
        let champion = catalog.assets.champion_cards.get(id);
        let breaks = catalog.trait_breakpoints.get(id);
        let active_guide = match p.tab {
            Tab::Plan => p.guide.as_ref(),
            Tab::Comps => p.comp_detail.as_ref().and_then(|open| p.comps.iter().find(|c| &c.id == open)),
            _ => None,
        };
        let equipped = placed.filter(|u| !u.items.is_empty());
        let mut alt_gear = Vec::new();
        let mut traits = Vec::new();
        let mut meta_height = 0;
        if let Some(card) = champion {
            meta_height = 28;
            let mut left = 0;
            for (key, w) in self.trait_labels(id, 296)? {
                if left + w > 296 { left = 0; meta_height += 28; }
                traits.push((key, left, meta_height, w));
                left += w + 5;
            }
            if left > 0 { meta_height += 28; }
            if let Some(unlock) = &card.unlock {
                required = catalog.assets.champions.iter()
                    .filter(|(key, a)| *key != id && catalog.shop_champion(key) && !a.name.is_empty() && unlock.match_indices(&a.name).any(|(i, _)| {
                        !unlock[..i].ends_with(char::is_alphanumeric)
                            && !unlock[i+a.name.len()..].starts_with(char::is_alphanumeric)
                    }))
                    .max_by_key(|(_, a)| a.name.len()).map(|(key, _)| key);
                condition = self.wrap(&unlock_condition(unlock), if required.is_some() { 230 } else { 270 }, 14)?;
            }
            gear = equipped.map_or_else(|| distinct(&card.recommended), |u| u.items.clone());
            // The planner's own team has no comp behind it, but its units still have alt items.
            if active_guide.is_some() || p.tab == Tab::Plan {
                alt_gear = crate::tft::items::unit_alt_build(
                    active_guide,
                    id,
                    p.bamboo.guide.as_ref().map(|bamboo| &bamboo.champion_items),
                );
            }
            if placed.is_some() {
                hint = "Click to change stars. Right-click to remove.".into();
            } else if matches!(self.hover, Some(Add(_))) && p.tab == Tab::Plan {
                hint = if p.units.iter().any(|u| u.api_name == *id) {
                    "Click to remove from the board"
                } else if p.board_full() {
                    "Board full"
                } else {
                    "Click to add or drag onto a hex"
                }
                .into();
            }
        } else if let Some(values) = breaks {
            meta_height = 22 + values.len().div_ceil(8) as i32 * 28;
        } else if let Some(desc) = &asset.description {
            if item_header.is_none() {
                let plain = crate::runes::patch_notes::strip_tags(desc);
                lines = self.wrap(&plain, 284, 14)?;
            }
        }
        if catalog.assets.augments.contains_key(id) {
            let kind = catalog.augment_tiers.get(id).copied().or(asset.tier).unwrap_or_default();
            let rarity = match kind { 1 => "Silver", 2 => "Gold", 3 => "Prismatic", _ => "Augment" };
            let rating = |provider| p.augments.iter()
                .find(|r| r.augment_api_name == *id && r.provider == provider)
                .and_then(|r| r.tier.as_deref());
            let tier = rating(p.augment_source());
            let stale_sources: Vec<String> = [Source::TftAcademy, Source::MetaTft, Source::TftHandbook]
                .into_iter()
                .filter_map(|provider| {
                    let meta = p.augment_meta(provider)?;
                    (meta.stale && meta.fetched_at > 0 && rating(provider).is_some())
                        .then(|| format!("{} {}", source(provider), comps::data_age(meta.fetched_at)))
                })
                .collect();
            let stale_line = (!stale_sources.is_empty()).then(|| format!("Saved: {}", stale_sources.join(", ")));
            let extra_h = if stale_line.is_some() { 20 } else { 0 };
            lines.truncate(((self.height - 126 - extra_h) / 20) as usize);
            let h = 122 + extra_h + lines.len() as i32 * 20;
            let b = place(320, h);
            let [x,y,_,_] = b;
            self.popover(b, RAISED, LINE)?;
            record_flyout(&mut self.flyout, trigger, b, origin.clone(), pinned);
            self.rarity([x+8, y, 304, 3], kind)?;
            self.icon([x+14, y+15, 36, 36], id)?;
            self.label([x+60, y+10, 248, 24], &asset.name, 16, INK, false)?;
            let metal = [0,3,5,6].get(kind as usize).copied().unwrap_or_default();
            if metal != 0 { self.metal_hex([x+60,y+37,16,18], metal)?; }
            self.text([x+82,y+35,85,22], rarity, 13, true, planner::metal(metal).1, false)?;
            if let Some(t) = tier {
                self.badge([x+166,y+35,98,22], &format!("Tier {t}"), None, reference::tone(t))?;
            }
            self.fill([x+1, y+64, 318, 1], LINE)?;
            for (j, line) in lines.iter().enumerate() {
                self.rich_line(x+14, y+75+j as i32*20, 20, line)?;
            }
            let bottom = y + h - 34 - extra_h;
            self.fill([x+1, bottom, 318, 1], LINE)?;
            for (i, provider) in [Source::TftAcademy, Source::MetaTft, Source::TftHandbook].into_iter().enumerate() {
                let left = x+2+i as i32*106;
                let icon = [left+29, bottom+9, 16, 16];
                self.icon(icon, source(provider))?;
                let tier = rating(provider).unwrap_or("–");
                self.badge([left+52, bottom+6, 32, 22], tier, None, reference::tone(tier))?;
            }
            if let Some(line) = stale_line {
                self.label([x+12, bottom+34, 296, 18], &line, 12, GOLD, false)?;
            }
            return Ok(());
        }
        match self.hover {
            Some(Explore(stats::Edit::Exclude(..))) => hint = "Exclude from this question".into(),
            Some(Explore(stats::Edit::AddUnit(..) | stats::Edit::AddUnitRange(..) | stats::Edit::AddUnitThreeItems(..))) => hint = "Add to filter".into(),
            Some(Explore(stats::Edit::AddBoardItem(_))) => hint = "Add to board for any unit".into(),
            Some(Explore(stats::Edit::AddItems(i, _))) => {
                if let Some(unit) = p.stats.question.units.get(i) {
                    hint = format!("Add to {}", name(p, &unit.id));
                }
            }
            Some(Explore(
                stats::Edit::RemoveItem(..)
                | stats::Edit::ClearExclusion(_)
                | stats::Edit::RemoveTrait(_)
                | stats::Edit::RemoveBoardItem(_),
            )) => {
                hint = "Click to remove".into()
            }
            Some(ItemSlot(Some(_))) => hint = "Click to change item".into(),
            Some(Equip(Some(_))) => hint = "Click to equip".into(),
            Some(BuildItem(..)) => hint = "Click to hold this item".into(),
            _ => (),
        }
        let stats = stat_chips(&asset.stats);
        let mut stat_layout = Vec::with_capacity(stats.len());
        let mut stat_rows = 0;
        if let Some(header) = &item_header {
            stat_rows = header.stat_rows;
        } else if !stats.is_empty() {
            let (mut sx, mut sy) = (0, 0);
            stat_rows = 1;
            for (icon_id, value) in &stats {
                let tw = (self.font()?.measure(value, self.px(13), true).map_err(|e| e.to_string())?
                    / self.scale)
                    .ceil() as i32;
                let w = (25 + tw + 9).max(56).min(296);
                if sx > 0 && sx + w > 296 {
                    sx = 0;
                    sy += 28;
                    stat_rows += 1;
                }
                stat_layout.push((*icon_id, value.as_str(), sx, sy, w));
                sx += w + 6;
            }
        }
        meta_height += stat_rows * 28;
        let locked = !condition.is_empty();
        let callout = if locked { (condition.len() as i32 * 19).max(34) + 18 } else { 0 };
        let items_h = if gear.is_empty() { 0 } else { 26 + gear.len().min(3) as i32 * 30 };
        let alt_h = if alt_gear.is_empty() { 0 } else { 26 + alt_gear.len().min(3) as i32 * 30 };
        let users_view = if item_card && matches!(self.hover, Some(Detail(_))) && p.tab == Tab::Items {
            p.item_users.hover_view(id)
        } else {
            None
        };
        let base = item_card_base_height(meta_height, callout, items_h + alt_h, users_view, !hint.is_empty());
        lines.truncate(((self.height - base - 6).max(0) / 20) as usize);
        let h = base + lines.len() as i32 * 20;
        let b = place(320, h);
        let [x,y,_,_] = b;
        self.popover(b, RAISED, LINE)?;
        record_flyout(&mut self.flyout, trigger, b, origin.clone(), pinned);
        let mut top = y + 51;
        if let Some(header) = &item_header {
            self.draw_item_header(x, y, id, 296, header, &lines)?;
            top += header.meta_height() + lines.len() as i32 * 20;
        } else {
            let icon = [x + 12, y + 10, 34, 34];
            if catalog.assets.traits.contains_key(id) {
                self.slab(icon, 4, MUTED, None)?;
            }
            let ink = if champion.is_some() {
                self.cost_slot(icon, id)?;
                self.cost(id)
            } else {
                self.icon(icon, id)?;
                INK
            };
            let unlock_label = "Unlock condition";
            let unlock_w = (self.measure_text(unlock_label, 13, true)? + 31).min(180);
            let name_w = if locked { (308 - unlock_w - 58).max(64) } else { 256 };
            self.label([x + 54, y + 9, name_w, 36], &asset.name, 16, ink, false)?;
            if locked {
                let bx = x + 308 - unlock_w;
                self.slab([bx, y + 15, unlock_w, 24], 4, 0x22f0b45a, Some(0x66f0b45a))?;
                self.glyph([bx + 6, y + 19, 16, 16], Glyph::Lock, GOLD)?;
                self.text([bx + 25, y + 15, unlock_w - 31, 24], unlock_label, 13, true, GOLD, false)?;
            }
            if let Some(card) = champion {
                self.unit_badges(x+12, top, id, card.role.as_deref(), placed.and_then(|u| u.stars))?;
                let metals = self.trait_metals(id);
                for (key, left, row, w) in traits {
                    let color = metals.iter().find(|(id, _)| id == key).map_or(TEXT_3, |(_, color)| *color);
                    self.trait_chip([x+12+left,top+row,w,22], key, name(p,key), None, color, false)?;
                }
            } else if let Some(values) = breaks {
                self.text([x+12,top,296,20], "Breakpoints", 12, true, MUTED, false)?;
                for (i, n) in values.iter().enumerate() {
                    let tone = catalog.assets.trait_colors.get(id).and_then(|v| v.get(i)).copied()
                        .unwrap_or([1,3,5,6][i.min(3)]);
                    let b = [x+12+(i%8) as i32*37,top+22+(i/8) as i32*28,32,23];
                    self.slab(b, 4, planner::metal(tone).1, None)?;
                    self.text(b, &n.to_string(), 13, true, RAIL, true)?;
                }
            }
            for (icon_id, value, sx, sy, w) in stat_layout {
                let b = [x + 12 + sx, top + sy, w, 24];
                self.slab(b, 4, WELL, Some(LINE))?;
                self.icon([b[0] + 7, b[1] + 5, 14, 14], icon_id)?;
                self.text([b[0] + 25, b[1], b[2] - 31, b[3]], value, 13, true, INK, false)?;
            }
            top += meta_height;
            for line in lines {
                self.rich_line(x + 12, top, 20, &line)?;
                top += 20;
            }
        }
        if locked {
            self.slab([x+12,top+2,296,callout-6], 4, 0x16f0b45a, None)?;
            self.fill([x+12,top+2,2,callout-6], GOLD)?;
            let mut left = x + 23;
            if let Some(unit) = required {
                self.cost_slot([left,top+callout/2-17,32,32], unit)?;
                left += 41;
            }
            let mut y = top + (callout - condition.len() as i32 * 19) / 2 - 1;
            for line in condition {
                self.rich_line(left, y, 19, &line)?;
                y += 19;
            }
            top += callout;
        }
        if !gear.is_empty() {
            let title = if equipped.is_some() { "Equipped items" } else if champion.is_some() { "Best items" } else { "Components" };
            self.fill([x+12,top+3,296,1], LINE)?;
            self.text([x+12,top+6,296,20], title, 12, true, MUTED, false)?;
            for (i, item) in gear.iter().take(3).enumerate() {
                let row = top+26+i as i32*30;
                self.icon([x+12,row+2,26,26], item)?;
                self.label([x+46,row,262,30], name(p,item), 13, INK, false)?;
            }
            top += items_h;
        }
        if !alt_gear.is_empty() {
            self.fill([x+12,top+3,296,1], LINE)?;
            self.text([x+12,top+6,296,20], "Alt build", 12, true, MUTED, false)?;
            for (i, item) in alt_gear.iter().take(3).enumerate() {
                let row = top+26+i as i32*30;
                self.icon([x+12,row+2,26,26], item)?;
                self.label([x+46,row,262,30], name(p,item), 13, INK, false)?;
            }
            top += alt_h;
        }
        if let Some(view) = users_view {
            self.draw_item_users(x, top, view)?;
        }
        if !hint.is_empty() {
            self.fill([x+1,y+h-33,318,1], LINE)?;
            self.footer_hint([x+12,y+h-33,296,32], &hint)?;
        }
        Ok(())
    }
}
