use super::*;
use crate::overlay::TftSource;

pub(super) fn tier_order(tier: &str) -> usize {
    ["S+", "S", "A", "B", "C", "D", "X"]
        .iter()
        .position(|&t| t == tier)
        .unwrap_or(7)
}

pub(super) fn tone(tier: &str) -> u32 {
    [
        GOLD, 0xffff4444, 0xff6fd29a, 0xff74a9ff, 0xff9aaec4, 0xff9c8981, MUTED, MUTED,
    ][tier_order(tier)]
}

struct Ranked<'a> {
    tier: &'a str,
    id: &'a str,
    /// Position in the rarity or type buttons. Zero only shows under All.
    kind: u8,
}

fn augment_layout(counts: &[usize], room: i32) -> (usize, i32) {
    for cols in 8..=12 {
        let lines = counts.iter().map(|n| n.div_ceil(cols)).sum::<usize>().max(1);
        let pitch = room / lines as i32;
        if pitch >= 68 {
            return (cols, pitch.min(86));
        }
    }
    (10, room / (room / 76).max(1))
}

#[test]
fn overview_keeps_augment_captions_readable() {
    for room in [547, 716] {
        for (counts, fits) in [(&[91][..], true), (&[44, 219, 85, 3], false), (&[19, 106, 176, 52, 7], false)] {
            let (cols, pitch) = augment_layout(counts, room);
            let rows = counts.iter().map(|n| n.div_ceil(cols)).sum::<usize>();
            assert!(pitch >= 68);
            assert_eq!(rows as i32 * pitch <= room, fits);
        }
    }
}

impl Ranked<'_> {
    fn shown(&self, p: &Panel) -> bool {
        p.tier.as_ref().is_none_or(|t| t == self.tier)
            && p.kind.is_none_or(|k| k == self.kind)
            && (p.width() > WIDTH || matches_query(name(p, self.id), &p.query))
    }
}

/// The open tier list, best tier first.
fn ranked(p: &Panel) -> Vec<Ranked<'_>> {
    let mut rows: Vec<_> = if p.tab == Tab::Augments {
        let provider = p.augment_source();
        let rarity = p.catalog.as_ref().map(|c| &c.augment_tiers);
        p.augments
            .iter()
            .filter(|r| r.provider == provider)
            .filter_map(|r| {
                Some(Ranked {
                    tier: r.tier.as_deref()?,
                    id: &r.augment_api_name,
                    kind: rarity
                        .and_then(|m| m.get(&r.augment_api_name))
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
    fn augment_source(&self) -> Source {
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

impl Canvas<'_> {
    pub(super) fn sources(&mut self, current: Source) -> Result<(), String> {
        let p = self.panel;
        let mut x = match p.tab {
            Tab::Comps => 82,
            Tab::Augments => 110,
            _ => 138,
        };
        for s in [
            Source::TftAcademy,
            Source::LaCasita,
            Source::MetaTft,
            Source::TftHandbook,
        ] {
            if (p.tab == Tab::Augments && s == Source::LaCasita)
                || (p.tab == Tab::Items && s != Source::TftAcademy)
            {
                continue;
            }
            let b = [x, 49, 38, 32];
            self.button(b, "", Provider(s), current == s)?;
            if s == Source::TftAcademy {
                self.glyph(inset(b, 5), Glyph::Academy, INK)?;
            } else {
                self.icon([x + 9, 55, 20, 20], source(s))?;
            }
            x += 46;
        }
        Ok(())
    }

    pub(super) fn filters(&mut self, tiers: impl Iterator<Item = String>) -> Result<(), String> {
        let mut choices: Vec<_> = tiers.collect();
        choices.sort_by_key(|s| tier_order(s));
        choices.dedup();
        let y = if self.panel.width() > WIDTH { 96 } else { 136 };
        let pitch = 408 / (choices.len() + 1) as i32;
        self.button(
            [13, y, pitch - 8, 32],
            "All",
            Tier(None),
            self.panel.tier.is_none(),
        )?;
        for (i, t) in choices.into_iter().enumerate() {
            let b = [13 + (i as i32 + 1) * pitch, y, pitch - 8, 32];
            self.button(
                b,
                "",
                Tier(Some(t.clone())),
                self.panel.tier.as_ref() == Some(&t),
            )?;
            self.label(b, &t, 16, tone(&t), true)?;
        }
        Ok(())
    }

    fn kinds(&mut self) -> Result<(), String> {
        let kinds: &[&str] = if self.panel.tab == Tab::Augments {
            &["All", "Silver", "Gold", "Prismatic"]
        } else {
            &["All", "Normal", "Artifact", "Radiant", "Emblem"]
        };
        let pitch = 408 / kinds.len() as i32;
        for (i, name) in kinds.iter().enumerate() {
            let (left, top) = if self.panel.width() > WIDTH { (429, 96) } else { (13, 176) };
            let b = [left + i as i32 * pitch, top, pitch - 8, 32];
            let kind = (i > 0).then_some(i as u8);
            if kind.is_none() || self.panel.tab == Tab::Items {
                self.button(b, name, Kind(kind), self.panel.kind == kind)?;
                continue;
            }
            self.button(b, "", Kind(kind), self.panel.kind == kind)?;
            let [x, y, w, h] = b;
            self.metal_hex([x + 8, y + 9, 12, 14], [3, 5, 6][i - 1])?;
            let color = if self.panel.kind == kind { SAGE } else { INK };
            self.label([x + 20, y, w - 24, h], name, 14, color, true)?;
        }
        Ok(())
    }

    /// The trait chips' metals. Prismatic blends so it never reads as silver.
    pub(super) fn metal_hex(&self, b: Box2, tone: u8) -> Result<(), String> {
        let (_, color) = super::planner::metal(tone);
        if tone != 6 {
            return self.polygon(self.rect(b), color);
        }
        let r = self.rect(b);
        let points = hex_points(r);
        let s = gdi!(self, g => g.path(&points, color, None));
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
        self.sources(if p.tab == Tab::Augments {
            p.augment_source()
        } else {
            Source::TftAcademy
        })?;
        let mut rows = ranked(p);
        if p.tab == Tab::Augments {
            self.view_switch(p.aug_overview)?;
        }
        if p.width() > WIDTH {
            self.search(96, p.width() - 858)?;
        } else {
            self.search(96, 400)?;
        }
        self.filters(rows.iter().map(|r| r.tier.to_owned()))?;
        self.kinds()?;
        rows.retain(|r| r.shown(p));
        if rows.is_empty() {
            return self.empty(230);
        }
        if p.width() > WIDTH {
            return self.augment_grid(&rows);
        }
        let per = ((self.height - 222) / 46) as usize;
        let start = self.scroll_start(216, rows.len(), per);
        for (j, Ranked { tier, id, .. }) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = 216 + j as i32 * 46;
            let b = [2, y, 422, 46];
            let hot = self.hit(b, Detail(id.to_owned()));
            let on = p.detail.as_deref() == Some(id);
            if hot || on {
                self.pane(b, 0, WELL, None)?;
            }
            if on {
                self.fill([2, y, 2, 46], SAGE)?;
            }
            self.fill([2, y, 422, 1], LINE)?;
            self.label([6, y + 3, 28, 40], tier, 16, tone(tier), true)?;
            self.icon([42, y + 8, 30, 30], id)?;
            self.label([79, y + 3, 310, 40], name(p, id), 14, INK, false)?;
            self.glyph([394, y + 15, 16, 16], Glyph::Next, MUTED)?;
        }
        Ok(())
    }

    fn augment_grid(&mut self, rows: &[Ranked<'_>]) -> Result<(), String> {
        let p = self.panel;
        let groups = || rows.chunk_by(|a, b| a.tier == b.tier);
        let room = self.height - 144;
        let (cols, pitch) = augment_layout(&groups().map(|g| g.len()).collect::<Vec<_>>(), room);
        let lines: Vec<_> = groups().flat_map(|group| group.chunks(cols)).collect();
        let visible = (room / pitch) as usize;
        let start = self.scroll_start(136, lines.len(), visible);
        let mut y = 136;
        for group in lines[start..(start + visible).min(lines.len())]
            .chunk_by(|a, b| a[0].tier == b[0].tier)
        {
            self.tier_group(group[0][0].tier, y, group.len() as i32 * pitch, y != 136)?;
            for line in group {
                for (i, row) in line.iter().enumerate() {
                    let b = self.tile_box(y, pitch, i, cols);
                    let [x, top, w, h] = b;
                    let hot = self.hit(b, Detail(row.id.to_owned()));
                    let title = name(p, row.id);
                    let matched = matches_query(title, &p.query);
                    let caption = self.tile(b, hot, p.detail.as_deref() == Some(row.id), title, matched)?;
                    let d = (h - caption - 6).min(42);
                    self.icon([x + (w - d) / 2, top + 4, d, d], row.id)?;
                    if let Some(&metal) = [0, 3, 5, 6].get(row.kind as usize).filter(|&&m| m != 0) {
                        self.metal_hex([x + w - 17, top + 6, 11, 13], metal)?;
                    }
                    if !matched {
                        self.slab(b, 5, 0xb70b0b0d, None)?;
                    }
                }
                y += pitch;
            }
        }
        Ok(())
    }

    pub(super) fn recipes(&mut self) -> Result<(), String> {
        self.button([13, 95, 196, 34], "Item tiers", Recipes(false), false)?;
        self.button([217, 95, 196, 34], "Quick builds", Quick, false)?;
        let p = self.panel;
        let Some(c) = &p.catalog else {
            return self.empty(160);
        };
        let items = &c.assets.items;
        let parts = components(c);
        let Some(first) = parts.first() else {
            return self.empty(160);
        };
        let selected = p.component.as_ref().unwrap_or(first);
        self.pane([2, 138, 422, 48], 0, RAIL, None)?;
        for (j, part) in parts.iter().enumerate() {
            let b = [13 + j as i32 * 41, 147, 30, 30];
            self.hit(inset(b, -3), Component(part.clone()));
            if part == selected {
                self.slab(inset(b, -2), 4, SAGE, None)?;
            }
            self.icon(b, part)?;
        }
        self.icon([13, 194, 30, 30], selected)?;
        self.label([51, 190, 360, 38], name(p, selected), 16, INK, false)?;
        let pitch = ((self.height - 238) / 10).min(43);
        for (i, part) in parts.iter().enumerate() {
            let y = 230 + i as i32 * pitch;
            let Some((id, _)) = items.iter().find(|(_, a)| {
                matches!(a.composition.as_slice(),
                [x,z] if (x==selected && z==part) || (x==part && z==selected))
            }) else {
                continue;
            };
            let b = [2, y, 422, pitch];
            if self.hit(b, Detail(id.to_owned())) {
                self.pane(b, 0, WELL, None)?;
            }
            self.fill([2, y, 422, 1], LINE)?;
            self.label([10, y, 14, pitch], "+", 14, INK, true)?;
            self.icon([29, y + pitch / 2 - 11, 22, 22], part)?;
            self.label([57, y + 1, 125, pitch - 2], name(p, part), 12, MUTED, false)?;
            self.glyph([184, y + pitch / 2 - 7, 14, 14], Glyph::Next, MUTED)?;
            let d = 30.min(pitch - 4);
            self.icon([204, y + (pitch - d) / 2, d, d], id)?;
            self.label([241, y + 2, 174, pitch - 4], name(p, id), 14, INK, false)?;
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
    assert_eq!(ids(&p), "a d"); // Grid search dims non-matches in place.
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
