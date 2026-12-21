use super::*;
use super::super::data::STAT_ICONS;
use std::collections::BTreeMap;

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

/// The trigger rect of a selected (sticky) detail card in the current layout.
pub(super) fn detail_trigger(hits: &[Hit], id: &str) -> Option<Box2> {
    hits.iter().find(|(_, a)| matches!(a, Detail(d) if d == id)).map(|(b, _)| *b)
}

fn card_trigger(anchor: Option<Box2>, detail: Option<&str>, hits: &[Hit], width: i32) -> Box2 {
    anchor
        .or_else(|| detail.and_then(|id| detail_trigger(hits, id)))
        .unwrap_or([width - 20, 90, 20, 20])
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

pub(super) fn record_flyout(slot: &mut Option<Flyout>, trigger: Box2, rect: Box2, action: Option<Action>) {
    if let Some(action) = action {
        *slot = Some(Flyout { trigger, rect, action, pass_through: false });
    }
}

pub(super) fn record_pass_flyout(slot: &mut Option<Flyout>, trigger: Box2, rect: Box2, action: Option<Action>) {
    if let Some(action) = action {
        *slot = Some(Flyout { trigger, rect, action, pass_through: true });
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
    // A sticky detail resolves its current hit instead of the right-edge fallback.
    assert_eq!(card_trigger(None, Some("b"), &hits, WIDTH), [10, 60, 80, 30]);
    assert_eq!(card_trigger(None, Some("missing"), &hits, WIDTH), [WIDTH - 20, 90, 20, 20]);
    assert_eq!(card_trigger(Some([1, 2, 3, 4]), Some("b"), &hits, WIDTH), [1, 2, 3, 4]);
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
    };
    canvas.card().unwrap();
    let flyout = canvas.flyout.expect("sticky detail flyout");
    assert_eq!(flyout.trigger, [10, 60, 80, 30]);
    assert_eq!(flyout.action, Detail("item".into()));
    assert_eq!(flyout.rect[0], 10 + 80 + 6);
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
fn pool_flyout_is_recorded_as_pass_through() {
    let mut slot = None;
    let trigger = [53, 300, 40, 40];
    let rect = [432, 300, 320, 200];
    record_pass_flyout(&mut slot, trigger, rect, Some(Add("a".into())));
    let flyout = slot.as_ref().expect("pool flyout recorded");
    assert_eq!(flyout.trigger, trigger);
    assert_eq!(flyout.rect, rect);
    assert_eq!(flyout.action, Add("a".into()));
    assert!(flyout.pass_through);
    record_flyout(&mut slot, trigger, rect, Some(Add("a".into())));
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

    pub(super) fn card(&mut self) -> Result<(), String> {
        if self.explorer_menu_open() { return Ok(()); }
        let p = self.panel;
        if p.tab == Tab::Items && p.item_page_open() && !matches!(self.hover, Some(HoverUser(_))) {
            return Ok(());
        }
        let hover_trigger = self.anchor().map(|(b, _)| *b)
            .unwrap_or([p.width() - 20, 90, 20, 20]);
        let hover_origin = self.hover.clone();
        let place_hover = |w, h| flyout(hover_trigger, p.width(), self.height, self.offset, self.gutter, w, h);
        if let (Some(Credits), Some(i)) = (&self.hover, p.tools.sheet) {
            self.flush()?;
            let raw = if i == tools::TECH_VAULT {
                "Bamboo".to_owned()
            } else {
                active_sheet(p, i).sources.clone()
            };
            let w = if raw.len() <= 22 { 184 } else { 318 };
            let sources = self.wrap(&raw, 294, 12)?;
            let b = place_hover(w, 10 + sources.len() as i32 * 18);
            let [x,y,_,_] = b;
            self.popover(b, WELL, LINE)?;
            record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
            self.fill([x+8,y,w-16,2], SAGE)?;
            for (j, line) in sources.iter().enumerate() {
                self.label([x+6,y+5+j as i32*18,w-12,18], line, 12, INK, true)?;
            }
            return Ok(());
        }
        if let Some(Kind(Some(i))) = self.hover {
            if let Some(name) = reference::kind_labels(p.tab).get(i as usize) {
                let b = place_hover(110, 34);
                self.popover(b, WELL, LINE)?;
                record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
                return self.label(b, name, 14, INK, true);
            }
        }
        if let Some(Provider(s)) = self.hover {
            let b = place_hover(134, 34);
            self.popover(b, WELL, LINE)?;
            record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
            return self.label(b, source(s), 14, INK, true);
        }
        if let Some(Family(family)) = self.hover {
            let b = place_hover(120, 34);
            self.popover(b, WELL, LINE)?;
            record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
            return self.label(b, family.label(), 14, INK, true);
        }
        if matches!(self.hover, Some(ItemStart(_))) {
            let b = place_hover(110, 34);
            self.popover(b, WELL, LINE)?;
            record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
            return self.label(b, "Item start", 14, INK, true);
        }
        let Some(catalog) = &p.catalog else {
            return Ok(());
        };
        let mut placed = None;
        let mut sticky = false;
        let id = match &self.hover {
            Some(Pin(id) | CompDetail(Some(id))) => {
                let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                    return Ok(());
                };
                let b = place_hover(320, 246);
                let [x,y,_,_] = b;
                self.popover(b, RAIL, LINE)?;
                record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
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
                self.fill([x+1, y+215, 318, 1], LINE)?;
                let action = if matches!(self.hover, Some(CompDetail(_))) { "View details" }
                    else if p.overview || p.tab == Tab::Explorer { "Right-click details" } else { "Click to pin" };
                self.footer_hint([x+12, y+216, 129, 28], action)?;
                self.comp_badge([x+151, y+220, 160, 20], c)?;
                return Ok(());
            }
            Some(Overview(all)) => {
                let b = place_hover(110, 34);
                self.popover(b, WELL, LINE)?;
                record_flyout(&mut self.flyout, hover_trigger, b, hover_origin.clone());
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
            Some(Explore(stats::Edit::Pick(stats::Picker::ReplaceUnit(i)))) => {
                let Some(u) = p.stats.question.units.get(*i) else { return Ok(()) };
                &u.id
            }
            Some(Explore(stats::Edit::FocusUnit(i) | stats::Edit::Target(stats::ItemTarget::Unit(i)))) => {
                let Some(u) = p.stats.question.units.get(*i) else { return Ok(()) };
                &u.id
            }
            Some(Explore(
                stats::Edit::AddUnit(id, _)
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
        let trigger = if sticky {
            card_trigger(None, Some(id), &self.hits, p.width())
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
        let place = |w, h| match pool {
            Some(pool) => pool_flyout(trigger, pool, p.width(), self.height, self.offset, self.gutter, w, h),
            None => flyout(trigger, p.width(), self.height, self.offset, self.gutter, w, h),
        };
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
            gear = placed.map_or_else(|| distinct(&card.recommended), |u| u.items.clone());
            if let Some(guide) = active_guide {
                alt_gear = crate::tft::items::unit_alt_build(
                    guide,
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
                let mut in_tag = false;
                let plain: String = desc
                    .chars()
                    .filter(|&ch| match ch {
                        '<' => {
                            in_tag = true;
                            false
                        }
                        '>' => {
                            in_tag = false;
                            false
                        }
                        _ => !in_tag,
                    })
                    .collect();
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
            lines.truncate(((self.height - 126) / 20) as usize);
            let h = 122 + lines.len() as i32 * 20;
            let b = place(320, h);
            let [x,y,_,_] = b;
            self.popover(b, RAISED, LINE)?;
            record_flyout(&mut self.flyout, trigger, b, origin.clone());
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
            let bottom = y+h-34;
            self.fill([x+1, bottom, 318, 1], LINE)?;
            for (i, provider) in [Source::TftAcademy, Source::MetaTft, Source::TftHandbook].into_iter().enumerate() {
                let left = x+2+i as i32*106;
                let icon = [left+29, bottom+9, 16, 16];
                self.icon(icon, source_icon(provider))?;
                let tier = rating(provider).unwrap_or("–");
                self.badge([left+52, bottom+6, 32, 22], tier, None, reference::tone(tier))?;
            }
            return Ok(());
        }
        match self.hover {
            Some(Explore(stats::Edit::Exclude(..))) => hint = "Exclude from this question".into(),
            Some(Explore(stats::Edit::AddUnit(..))) => hint = "Add to filter".into(),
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
        if pool.is_some() {
            record_pass_flyout(&mut self.flyout, trigger, b, origin.clone());
        } else {
            record_flyout(&mut self.flyout, trigger, b, origin.clone());
        }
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
            let title = if placed.is_some() { "Equipped items" } else if champion.is_some() { "Best items" } else { "Components" };
            self.fill([x+12,top+3,296,1], LINE)?;
            self.text([x+12,top+6,296,20], title, 12, true, MUTED, false)?;
            // The flyout keeps its trigger active and blocks hits beneath it.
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
