use super::*;
use crate::overlay::TftSource;
use crate::tft::items::ItemFamily;

const ITEM_KIND_FAMILIES: [ItemFamily; 4] = [
    ItemFamily::Completed,
    ItemFamily::Artifacts,
    ItemFamily::Radiant,
    ItemFamily::Emblems,
];
const ITEM_ALL_W: i32 = 34;
const ITEM_ICON_SIZE: i32 = 30;
const ITEM_FILTER_GAP: i32 = 6;
const ITEM_KINDS_W: i32 =
    ITEM_ALL_W + ITEM_KIND_FAMILIES.len() as i32 * (ITEM_ICON_SIZE + ITEM_FILTER_GAP);

pub(in super::super) fn tier_order(tier: &str) -> usize {
    ["S+", "S", "A", "B", "C", "D", "X"]
        .iter()
        .position(|&t| t == tier)
        .unwrap_or(7)
}

pub(super) fn tone(tier: &str) -> u32 {
    [
        GOLD, 0xffff9189, 0xff6fd29a, 0xff74a9ff, 0xff9aaec4, 0xff9c8981, 0xffaa998b, MUTED,
    ][tier_order(tier)]
}

struct Ranked<'a> {
    tier: &'a str,
    id: &'a str,
    /// Position in the rarity or type buttons. Zero only shows under All.
    kind: u8,
}

pub(super) fn kind_labels(tab: Tab) -> &'static [&'static str] {
    match tab {
        Tab::Augments => &["All", "Silver", "Gold", "Prismatic"],
        Tab::Items => &["All", "Core", "Artifact", "Radiant", "Emblem"],
        _ => &[],
    }
}

#[test]
fn bamboo_source_is_only_on_the_comps_tab() {
    assert_eq!(source_list(Tab::Comps).last(), Some(&Source::Bamboo));
    assert!(source_list(Tab::Comps).contains(&Source::Bamboo));
    assert!(!source_list(Tab::Augments).contains(&Source::Bamboo));
    assert!(!source_list(Tab::Items).contains(&Source::Bamboo));
    assert!(!source_list(Tab::Augments).contains(&Source::LaCasita));
    assert!(!source_list(Tab::Augments).contains(&Source::Experimental));
}

#[test]
fn combined_filters_keep_each_target_separate() {
    for (width, count) in [(166, 6), (209, 5), (213, 7), (162, 4), (294, 7), (471, 4)] {
        let boxes: Vec<_> = (0..count).map(|i| chip_box(13, 134, width, i, count)).collect();
        assert_eq!(boxes[0][0], 13);
        assert!(boxes.iter().all(|b| b[2] >= 22));
        assert!(boxes.windows(2).all(|pair| pair[0][0] + pair[0][2] + 6 == pair[1][0]));
        assert_eq!(boxes[count-1][0] + boxes[count-1][2], 13 + width);
    }
}

#[test]
fn tiers_apply_source_rarity_family_and_query_filters() {
    use crate::tft::model::{AugmentRating, ItemTier};

    let mut p = Panel::default();
    p.catalog = Some(serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19, "champions": {}, "items": {"item-a": {"name": "Radiant Bow"}},
            "traits": {}, "augments": {"aug-a": {"name": "Extra Roll"}}, "wisps": {}
        },
        "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {},
        "augment_tiers": {"aug-a": 3, "aug-b": 2}, "legends": []
    })).unwrap());
    p.augments = [
        ("aug-a", Source::TftAcademy, Some("A")),
        ("aug-b", Source::TftAcademy, Some("S")),
        ("unrated", Source::TftAcademy, None),
        ("aug-a", Source::MetaTft, Some("B")),
    ].map(|(id, provider, tier)| AugmentRating {
        augment_api_name: id.into(), provider, tier: tier.map(str::to_owned),
        source_url: String::new(), avg_placement: None, pick_rate: None,
    }).into();
    p.items = [("item-a", "radiants", "A"), ("item-b", "craftables", "S+")]
        .map(|(id, category, tier)| ItemTier {
            item_api_name: id.into(), category: category.into(), tier: tier.into(),
            provider: Source::TftAcademy, source_url: String::new(),
        }).into();

    let shown = |p: &Panel| ranked(p).into_iter().filter(|r| r.shown(p))
        .map(|r| (r.id.to_owned(), r.tier.to_owned())).collect::<Vec<_>>();
    for (tab, kind, query, all, filtered) in [
        (Tab::Augments, 3, "extra-roll", ["aug-b", "aug-a"], ("aug-a", "A")),
        (Tab::Items, 3, "radiant bow", ["item-b", "item-a"], ("item-a", "A")),
    ] {
        p.act(Open(tab), None, false);
        assert_eq!(shown(&p).into_iter().map(|(id, _)| id).collect::<Vec<_>>(), all);
        p.act(Kind(Some(kind)), None, false);
        p.query = query.into();
        p.act(Tier(Some("S".into())), None, false);
        assert!(shown(&p).is_empty());
        p.act(Tier(None), None, false);
        assert_eq!(shown(&p), [(filtered.0.to_owned(), filtered.1.to_owned())]);
    }
    p.act(Open(Tab::Augments), None, false);
    p.act(Provider(Source::MetaTft), None, false);
    assert_eq!(shown(&p), [("aug-a".into(), "B".into())]);
}

fn chip_box(x: i32, y: i32, width: i32, index: usize, count: usize) -> Box2 {
    let edge = |i: usize| (width + 6) * i as i32 / count as i32;
    [x + edge(index), y, edge(index + 1) - edge(index) - 6, 30]
}

fn item_kind_boxes(left: i32, y: i32) -> [Box2; 5] {
    let mut boxes = [[0; 4]; 5];
    boxes[0] = [left, y, ITEM_ALL_W, ITEM_ICON_SIZE];
    let mut x = left + ITEM_ALL_W + ITEM_FILTER_GAP;
    for slot in &mut boxes[1..] {
        *slot = [x, y, ITEM_ICON_SIZE, ITEM_ICON_SIZE];
        x += ITEM_ICON_SIZE + ITEM_FILTER_GAP;
    }
    boxes
}

impl Ranked<'_> {
    fn shown(&self, p: &Panel) -> bool {
        p.tier.as_ref().is_none_or(|t| t == self.tier)
            && p.kind.is_none_or(|k| k == self.kind)
            && matches_query(name(p, self.id), &p.query)
    }
}

pub(super) fn augment_rarity(p: &Panel, id: &str) -> u8 {
    p.catalog
        .as_ref()
        .and_then(|catalog| {
            catalog.augment_tiers.get(id).copied().or_else(|| {
                catalog.assets.augments.get(id).and_then(|asset| asset.tier)
            })
        })
        .unwrap_or(0)
}

fn augment_effect(asset: Option<&crate::tft::model::Asset>) -> String {
    let raw = asset.and_then(|asset| asset.description.as_deref()).unwrap_or("");
    let plain = crate::runes::patch_notes::strip_tags(raw);
    plain.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Mirrors `augmentIdentity` in `src/full-app/tft/compAugments.ts`.
fn augment_identity(p: &Panel, id: &str) -> (String, String, u8, String) {
    let asset = p.catalog.as_ref().and_then(|catalog| catalog.assets.augments.get(id));
    let art = asset
        .and_then(|asset| asset.icon_url.clone())
        .filter(|url| !url.is_empty())
        .unwrap_or_else(|| format!("missing:{id}"));
    (
        name(p, id).trim().to_lowercase(),
        art,
        augment_rarity(p, id),
        augment_effect(asset),
    )
}

/// The open tier list, best tier first.
fn ranked(p: &Panel) -> Vec<Ranked<'_>> {
    let mut rows: Vec<_> = if p.tab == Tab::Augments {
        let provider = p.augment_source();
        let rarity = p.catalog.as_ref().map(|c| &c.augment_tiers);
        let mut seen = std::collections::BTreeSet::new();
        p.augments
            .iter()
            .filter(|r| r.provider == provider)
            .filter_map(|r| {
                let tier = r.tier.as_deref()?;
                let id = &r.augment_api_name;
                if !seen.insert(augment_identity(p, id)) {
                    return None;
                }
                Some(Ranked {
                    tier,
                    id,
                    kind: rarity
                        .and_then(|m| m.get(id))
                        .copied()
                        .unwrap_or(0),
                })
            })
            .collect()
    } else {
        p.items
            .iter()
            .map(|r| Ranked {
                tier: &r.tier,
                id: &r.item_api_name,
                kind: match r.category.as_str() {
                    "craftables" => 1,
                    "ornns" => 2,
                    "radiants" => 3,
                    "emblems" => 4,
                    _ => 0,
                },
            })
            .collect()
    };
    rows.sort_by_key(|r| tier_order(r.tier));
    rows
}

impl Panel {
    pub(in super::super) fn augment_source(&self) -> Source {
        self.aug_source
            .unwrap_or(match self.settings.augment_source {
                TftSource::MetaTft => Source::MetaTft,
                TftSource::TftAcademy => Source::TftAcademy,
                TftSource::TftHandbook => Source::TftHandbook,
            })
    }
}

pub(super) fn components(c: &crate::tft::model::Catalog) -> Vec<String> {
    [
        "BFSword",
        "RecurveBow",
        "NeedlesslyLargeRod",
        "TearOfTheGoddess",
        "ChainVest",
        "NegatronCloak",
        "GiantsBelt",
        "SparringGloves",
        "Spatula",
        "FryingPan",
    ]
    .map(|part| format!("DA_Component_{part}"))
    .into_iter()
    .filter(|id| c.assets.items.contains_key(id))
    .collect()
}

/// Guide sources shown on each tab. Bamboo guides exist only on Comps.
pub(super) fn source_list(tab: Tab) -> Vec<Source> {
    let mut list = vec![
        Source::TftAcademy,
        Source::LaCasita,
        Source::MetaTft,
        Source::TftHandbook,
        Source::Experimental,
    ];
    if tab == Tab::Comps {
        list.push(Source::Bamboo);
    }
    if tab == Tab::Augments {
        list.retain(|s| !matches!(s, Source::LaCasita | Source::Experimental));
    }
    list
}

impl Canvas<'_> {
    pub(super) fn sources(&mut self, current: Source) -> Result<(), String> {
        let p = self.panel;
        let mut x = if p.tab == Tab::Comps { 76 } else { 99 };
        for s in source_list(p.tab) {
            let b = [x, 51, 30, 28];
            self.switch_cell(b, Provider(s), current == s)?;
            self.icon([x + 7, 57, 16, 16], source(s))?;
            x += 30;
        }
        Ok(())
    }

    pub(super) fn filters(&mut self, tiers: impl Iterator<Item = String>, active: Option<&str>) -> Result<(), String> {
        let mut choices: Vec<_> = tiers.collect();
        choices.sort_by_key(|s| tier_order(s));
        choices.dedup();
        let p = self.panel;
        let wide = p.width() > WIDTH;
        let kinds = kind_labels(p.tab);
        let y = if wide { 97 } else { 134 };
        let width = match (wide, p.tab) {
            (true, Tab::Comps) => 448,
            (true, _) => 294,
            (false, Tab::Augments) => 213,
            (false, Tab::Items) => 413 - 38 - ITEM_KINDS_W,
            _ => 400,
        };
        let count = choices.len() + 1;
        for (i, t) in std::iter::once(None).chain(choices.into_iter().map(Some)).enumerate() {
            let b = chip_box(13, y, width, i, count);
            let label = t.as_deref().unwrap_or("All");
            self.filter_chip(b, label, Tier(t.clone()), t.as_deref().map(tone), active == t.as_deref())?;
        }
        if kinds.is_empty() { return Ok(()); }
        self.fill([25 + width, y, 1, 30], LINE)?;
        let left = 38 + width;
        if p.tab == Tab::Items {
            let boxes = item_kind_boxes(left, y);
            self.filter_chip(boxes[0], "All", Kind(None), None, p.kind.is_none())?;
            for (i, family) in ITEM_KIND_FAMILIES.into_iter().enumerate() {
                let kind = Some((i + 1) as u8);
                self.icon_toggle(boxes[i + 1], family.icon_id(), Kind(kind), p.kind == kind)?;
            }
            return Ok(());
        }
        let end = if wide { p.width() - 357 } else { 413 };
        for (i, name) in kinds.iter().enumerate() {
            let b = chip_box(left, y, end - left, i, kinds.len());
            let kind = (i > 0).then_some(i as u8);
            let gem = p.tab == Tab::Augments && i > 0;
            let label = if gem { "" } else { name };
            self.filter_chip(b, label, Kind(kind), None, p.kind == kind)?;
            if gem {
                let w = if wide { [0, 35, 29, 59][i] } else { 0 };
                let x = b[0] + (b[2] - 16 - w - if wide { 6 } else { 0 }) / 2;
                self.metal_hex([x, y + 6, 16, 18], [0, 3, 5, 6][i])?;
                if wide {
                    self.text([x+22, y, w+6, 30], name, 13, false, if p.kind == kind { INK } else { MUTED }, false)?;
                }
            }
        }
        Ok(())
    }

    pub(super) fn rarity(&self, b: Box2, kind: u8) -> Result<(), String> {
        match kind {
            1 => self.fill(b, 0xffd5dee6),
            2 => self.fill(b, GOLD),
            3 => self.wash(b, 0xffff91d8, 0xff71d4ff, b[2] > b[3]),
            _ => Ok(()),
        }
    }

    /// The trait chips' metals. Prismatic blends so it never reads as silver.
    pub(super) fn metal_hex(&self, b: Box2, tone: u8) -> Result<(), String> {
        let (_, color) = super::planner::metal(tone);
        if tone != 6 {
            return self.polygon(self.rect(b), color);
        }
        let r = self.rect(b);
        let points = hex_points(r);
        let s = gdi!(self, g => g.clip(&points, || g.gradient(r, 0xffff91d8, 0xff71d4ff, true)));
        unsafe {
            let mut brush = null_mut();
            status(GdipCreateLineBrushFromRect(
                &r,
                0xffff9ec8,
                0xff7dd3fc,
                LinearGradientModeHorizontal,
                WrapModeTileFlipXY,
                &mut brush,
            ))?;
            let result = status(GdipFillPolygon(
                s.graphics,
                brush.cast(),
                points.as_ptr(),
                6,
                FillModeAlternate,
            ));
            GdipDeleteBrush(brush.cast());
            result
        }
    }

    pub(super) fn rankings(&mut self) -> Result<(), String> {
        let p = self.panel;
        let augment_provider = p.augment_source();
        if p.tab == Tab::Augments { self.sources(p.augment_source())?; }
        let mut rows = ranked(p);
        if p.tab == Tab::Augments {
            self.view_switch(p.aug_overview)?;
        }
        if p.width() > WIDTH {
            self.search(96, 320)?;
        } else {
            self.search(93, 400)?;
        }
        self.filters(rows.iter().map(|r| r.tier.to_owned()), p.tier.as_deref())?;
        if p.tab == Tab::Augments && p.augment_unavailable(augment_provider) {
            return self.feed_failed(
                230,
                "Augment tiers are unavailable",
                "",
                RetryTarget::Ratings(augment_provider),
            );
        }
        if p.tab == Tab::Items && p.items_unavailable() {
            return self.feed_failed(230, "Item tiers are unavailable", "", RetryTarget::Items);
        }
        let status_note = if p.tab == Tab::Augments {
            comps::feed_status_note(source(augment_provider), p.augment_meta(augment_provider))
        } else {
            comps::feed_status_note("TFTAcademy", p.items_meta())
        };
        let status_meta = if p.tab == Tab::Augments {
            p.augment_meta(augment_provider)
        } else {
            p.items_meta()
        };
        let wide = p.width() > WIDTH;
        let note_y = if wide { 134 } else { 172 };
        let mut list_top = if wide { 137 } else { 172 };
        if let Some((note, color)) = &status_note {
            let show_retry = status_meta.is_some_and(|meta| meta.stale);
            let target = if p.tab == Tab::Augments {
                RetryTarget::Ratings(augment_provider)
            } else {
                RetryTarget::Items
            };
            let retry_w = if show_retry { 62 } else { 0 };
            let note_w = p.width() - 26 - if show_retry { retry_w + 8 } else { 0 };
            self.label([13, note_y, note_w.max(80), 24], note, 12, *color, false)?;
            if show_retry {
                let b = [p.width() - 13 - retry_w, note_y, retry_w, 24];
                if p.retry_available(target) {
                    self.button(b, "Retry", RetryFeed(target), false)?;
                } else {
                    self.slab(b, 4, WELL, Some(LINE))?;
                    self.label(b, "Retry", 12, TEXT_3, true)?;
                }
            }
            list_top = note_y + 28;
        }
        rows.retain(|r| r.shown(p));
        if rows.is_empty() {
            return self.empty(list_top.max(230));
        }
        if wide {
            return self.augment_grid(list_top, &rows);
        }
        let per = ((self.height - list_top) / 44) as usize;
        let start = self.scroll_start(list_top, rows.len(), per);
        let mut last = None;
        for (j, Ranked { tier, id, .. }) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = list_top + j as i32 * 44;
            let b = [2, y, 422, 44];
            let hot = self.hit(b, Detail(id.to_owned()));
            if hot || p.detail.as_deref() == Some(id) {
                self.fill(b, HOVER)?;
                self.fill([420,y,3,44], SAGE)?;
            }
            self.fill([2, y, 422, 1], 0x20ffffff)?;
            self.tier_edge(y, 44, tier, last != Some(tier))?;
            last = Some(tier);
            self.slab([43, y+8, 28, 28], 3, 0x18ffffff, Some(0x24ffffff))?;
            self.icon([44, y + 9, 26, 26], id)?;
            let opens = p.item_page_for(id);
            self.text([82, y, if opens { 304 } else { 330 }, 44], name(p, id), 14, true, INK, false)?;
            if opens {
                self.glyph([394, y + 15, 14, 14], Glyph::Next, MUTED)?;
            }
        }
        Ok(())
    }

    fn augment_grid(&mut self, top_y: i32, rows: &[Ranked<'_>]) -> Result<(), String> {
        let p = self.panel;
        self.overview_at(top_y, rows, |row| row.tier, |canvas, row, b| {
            let [x, y, w, h] = b;
            let hot = canvas.hit(b, Detail(row.id.to_owned()));
            let title = name(p, row.id);
            canvas.tile(b, hot, p.detail.as_deref() == Some(row.id), title)?;
            let d = (h - 44).min(32);
            canvas.icon([x + (w-d)/2, y + (h-34-d)/2, d, d], row.id)?;
            Ok(())
        })
    }

    pub(super) fn recipes(&mut self) -> Result<(), String> {
        let p = self.panel;
        let Some(c) = &p.catalog else {
            if p.loaded && p.catalog_failed() {
                return self.feed_failed(
                    160,
                    "TFT assets are unavailable",
                    "",
                    RetryTarget::Catalog,
                );
            }
            return self.empty(160);
        };
        let items = &c.assets.items;
        let parts = components(c);
        let Some(first) = parts.first() else {
            return self.empty(160);
        };
        let selected = p.component.as_ref().unwrap_or(first);
        for (j, part) in parts.iter().enumerate() {
            let x = 3 + j as i32 * 42;
            self.hit([x, 87, 42, 44], Component(part.clone()));
            self.fill([x, 87, 1, 44], 0x20ffffff)?;
            if part == selected {
                self.wash([x, 87, 42, 44], 0x42c5e39e, 0, false)?;
                self.fill([x, 87, 42, 2], SAGE)?;
            }
            self.icon([x+7, 95, 28, 28], part)?;
        }
        let recipes: Vec<_> = parts.iter().filter_map(|part| {
            items.iter().find(|(_, a)| matches!(a.composition.as_slice(),
                [x,z] if (x==selected && z==part) || (x==part && z==selected)))
                .map(|(id, _)| (part, id))
        }).collect();
        self.fill([2, 131, 422, 36], RAISED)?;
        self.label([13, 131, 254, 36], name(p, selected), 16, INK, false)?;
        self.badge([276, 138, 136, 22], &format!("{} combinations", recipes.len()), Some(Glyph::Box), INK)?;
        let pitch = ((self.height - 168) / 10).min(41);
        for (i, (part, id)) in recipes.into_iter().enumerate() {
            let y = 167 + i as i32 * pitch;
            let b = [2, y, 422, pitch];
            if self.hit(b, Detail(id.to_owned())) {
                self.wash(b, 0x483a8564, 0, true)?;
                self.fill([2, y, 3, pitch], SAGE)?;
            }
            self.fill([2, y, 422, 1], LINE)?;
            self.label([10, y, 14, pitch], "+", 14, INK, true)?;
            self.icon([29, y + pitch / 2 - 11, 22, 22], part)?;
            self.label([57, y + 1, 125, pitch - 2], name(p, part), 12, MUTED, false)?;
            self.glyph([184, y + pitch / 2 - 7, 14, 14], Glyph::Next, MUTED)?;
            let d = 30.min(pitch - 4);
            self.icon([204, y + (pitch - d) / 2, d, d], id)?;
            self.text([241, y + 2, 174, pitch - 4], name(p, id), 13, true, INK, false)?;
        }
        Ok(())
    }
}

#[test]
fn filters_combine() {
    let rating = |id: &str, tier: &str| serde_json::json!({"augment_api_name": id, "tier": tier, "provider": "TFTAcademy", "source_url": ""});
    let mut p = Panel {
        tab: Tab::Augments,
        catalog: Some(
            serde_json::from_value(serde_json::json!({
                "assets": {"set": 19, "champions": {}, "items": {}, "wisps": {}, "traits": {}, "augments": {
                    "a": {"name": "Aim High"}, "b": {"name": "Aim Low"}, "c": {"name": "Aim Far"}, "d": {"name": "Other"}
                }},
                "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [],
                "augment_tiers": {"a": 2, "b": 2, "c": 1, "d": 2}
            }))
            .unwrap(),
        ),
        augments: [("b", "A"), ("a", "S"), ("c", "S"), ("d", "S"), ("new", "S")]
            .map(|(id, tier)| serde_json::from_value(rating(id, tier)).unwrap())
            .into(),
        ..Default::default()
    };
    let ids = |p: &Panel| {
        let rows = ranked(p).into_iter().filter(|r| r.shown(p));
        rows.map(|r| r.id.to_owned()).collect::<Vec<_>>().join(" ")
    };
    assert_eq!(ids(&p), "a c d new b");
    p.act(Kind(Some(2)), None, false);
    assert_eq!(ids(&p), "a d b");
    p.act(Tier(Some("S".into())), None, false);
    assert_eq!(ids(&p), "a d");
    p.query = "aim".into();
    assert_eq!(ids(&p), "a");
    p.act(Overview(true), None, false);
    assert_eq!(ids(&p), "a");
    p.act(Overview(false), None, false);
    p.act(Kind(None), None, false);
    assert_eq!(ids(&p), "a c");
    p.act(Open(Tab::Augments), None, false);
    assert_eq!(ids(&p), "a c d new b");

    p.act(Open(Tab::Items), None, false);
    p.items = [("x", "craftables"), ("y", "ornns"), ("z", "unknown")]
        .map(|(id, category)| {
            serde_json::from_value(
                serde_json::json!({"item_api_name": id, "category": category,
                "tier": "S", "provider": "TFTAcademy", "source_url": ""}),
            )
            .unwrap()
        })
        .into();
    p.act(Kind(Some(2)), None, false);
    assert_eq!(ids(&p), "y");
    p.act(Kind(None), None, false);
    assert_eq!(ids(&p), "x y z");
}

#[test]
fn ranked_augments_dedupe_identical_name_art_rarity_and_effect() {
    let rating = |id: &str, tier: &str| serde_json::json!({
        "augment_api_name": id, "tier": tier, "provider": "TFTAcademy", "source_url": ""
    });
    let p = Panel {
        tab: Tab::Augments,
        catalog: Some(
            serde_json::from_value(serde_json::json!({
                "assets": {"set": 19, "champions": {}, "items": {}, "wisps": {}, "traits": {}, "augments": {
                    "same1": {"name": "Branching Out", "icon_url": "https://example/out.webp", "tier": 2, "description": "Gain 1 gold."},
                    "same2": {"name": "Branching Out", "icon_url": "https://example/out.webp", "tier": 2, "description": "Gain 1 gold."},
                    "effect": {"name": "Branching Out", "icon_url": "https://example/out.webp", "tier": 2, "description": "Gain 2 gold."},
                    "rarity": {"name": "Branching Out", "icon_url": "https://example/out.webp", "tier": 3, "description": "Gain 1 gold."},
                    "missing1": {"name": "No Art", "icon_url": null, "tier": 2, "description": "Same text."},
                    "missing2": {"name": "No Art", "icon_url": null, "tier": 2, "description": "Same text."},
                    "art": {"name": "Branching Out", "icon_url": "https://example/other.webp", "tier": 2, "description": "Gain 1 gold."}
                }},
                "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "legends": [],
                "augment_tiers": {"same1": 2, "same2": 2, "effect": 2, "rarity": 3, "missing1": 2, "missing2": 2, "art": 2}
            }))
            .unwrap(),
        ),
        augments: [
            ("same1", "S"),
            ("same2", "A"),
            ("effect", "S"),
            ("rarity", "S"),
            ("missing1", "S"),
            ("missing2", "S"),
            ("art", "S"),
        ]
        .into_iter()
        .map(|(id, tier)| serde_json::from_value(rating(id, tier)).unwrap())
        .collect(),
        ..Default::default()
    };
    let ids: Vec<_> = ranked(&p).into_iter().map(|r| r.id.to_owned()).collect();
    assert!(ids.contains(&"same1".to_owned()), "{ids:?}");
    assert!(!ids.contains(&"same2".to_owned()), "rating grade must not split identical records: {ids:?}");
    assert!(ids.contains(&"effect".to_owned()), "effect text distinguishes variants: {ids:?}");
    assert!(ids.contains(&"rarity".to_owned()), "rarity distinguishes variants: {ids:?}");
    assert!(ids.contains(&"missing1".to_owned()) && ids.contains(&"missing2".to_owned()), "missing art fallback is ID-specific: {ids:?}");
    assert!(ids.contains(&"art".to_owned()), "art distinguishes variants: {ids:?}");
    assert_eq!(ids.len(), 6);
}

#[test]
fn item_kind_buttons_are_square_non_overlapping_and_flush() {
    let tier_w = 413 - 38 - ITEM_KINDS_W;
    let left = 38 + tier_w;
    let boxes = item_kind_boxes(left, 134);
    assert_eq!(boxes[0], [left, 134, ITEM_ALL_W, ITEM_ICON_SIZE]);
    for b in &boxes[1..] {
        assert_eq!(b[2], b[3]);
        assert_eq!(b[2], ITEM_ICON_SIZE);
    }
    assert!(boxes.windows(2).all(|pair| pair[0][0] + pair[0][2] + ITEM_FILTER_GAP == pair[1][0]));
    assert_eq!(boxes[4][0] + boxes[4][2], 413);
    assert_eq!(
        ITEM_KIND_FAMILIES.map(ItemFamily::icon_id),
        [
            "DA_RandomCompletedItem",
            "DA_AnvilArtifact",
            "DA_RandomRadiantItem",
            "DA_RandomEmblem",
        ]
    );
}
