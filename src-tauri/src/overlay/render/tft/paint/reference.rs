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
        GOLD, 0xffff9189, 0xff6fd29a, 0xff74a9ff, 0xff9aaec4, 0xff9c8981, MUTED, MUTED,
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
    pub(super) fn augment_source(&self) -> Source {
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
            _ => 254,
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
            let b = [x, 51, 30, 28];
            self.choice(b, "", Provider(s), current == s, INK)?;
            if s == Source::TftAcademy {
                self.glyph(inset(b, 5), Glyph::Academy, if current == s { RAIL } else { INK })?;
            } else {
                self.icon([x + 7, 57, 16, 16], source(s))?;
            }
            x += 30;
        }
        Ok(())
    }

    pub(super) fn filters(&mut self, tiers: impl Iterator<Item = String>) -> Result<(), String> {
        let mut choices: Vec<_> = tiers.collect();
        choices.sort_by_key(|s| tier_order(s));
        choices.dedup();
        let y = if self.panel.width() > WIDTH { 96 } else { 132 };
        let count = (choices.len() + 1) as i32;
        for (i, t) in std::iter::once(None).chain(choices.into_iter().map(Some)).enumerate() {
            let left = i as i32 * 400 / count;
            let b = [13 + left, y, (i as i32+1)*400/count-left, 28];
            let label = t.as_deref().unwrap_or("All");
            self.choice(b, label, Tier(t.clone()), self.panel.tier == t, tone(label))?;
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

    fn kinds(&mut self) -> Result<(), String> {
        let aug = self.panel.tab == Tab::Augments;
        let kinds: &[&str] = if aug {
            &["All", "Silver", "Gold", "Prismatic"]
        } else {
            &["All", "Normal", "Artifact", "Radiant", "Emblem"]
        };
        let (left, top) = if self.panel.width() > WIDTH { (429, 96) } else { (13, 166) };
        let pitch = 400 / kinds.len() as i32;
        for (i, name) in kinds.iter().enumerate() {
            let b = [left + i as i32 * pitch, top, pitch, 28];
            let kind = (i > 0).then_some(i as u8);
            self.choice(b, name, Kind(kind), self.panel.kind == kind, MUTED)?;
            if aug { self.rarity([b[0]+8, top+8, 3, 12], i as u8)?; }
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
        if p.tab == Tab::Augments { self.sources(p.augment_source())?; }
        let mut rows = ranked(p);
        if p.tab == Tab::Augments {
            self.view_switch(p.aug_overview)?;
        }
        if p.width() > WIDTH {
            self.search(96, p.width() - 858)?;
        } else {
            self.search(93, 400)?;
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
        let per = ((self.height - 202) / 44) as usize;
        let start = self.scroll_start(202, rows.len(), per);
        let mut last = None;
        for (j, Ranked { tier, id, kind }) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = 202 + j as i32 * 44;
            let b = [2, y, 422, 44];
            let hot = self.hit(b, Detail(id.to_owned()));
            if hot || p.detail.as_deref() == Some(id) {
                self.wash(b, 0x453cb994, 0x10111b28, true)?;
            }
            self.fill([2, y, 422, 1], 0x20ffffff)?;
            self.tier_edge(y, 44, tier, last != Some(tier))?;
            last = Some(tier);
            if p.tab == Tab::Augments { self.rarity([43, y+11, 3, 22], kind)?; }
            self.slab([55, y+8, 28, 28], 3, 0x18ffffff, Some(0x24ffffff))?;
            self.icon([56, y + 9, 26, 26], id)?;
            self.text([94, y, 292, 44], name(p, id), 14, true, INK, false)?;
            self.glyph([394, y + 15, 14, 14], Glyph::Next, MUTED)?;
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
        self.wash([2, 131, 422, 36], 0x66356574, 0, true)?;
        self.label([13, 131, 254, 36], name(p, selected), 16, INK, false)?;
        self.label([276, 131, 136, 36], &format!("{} combinations", recipes.len()), 12, MUTED, true)?;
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
