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

impl Canvas<'_> {
    pub(super) fn sources(&mut self, current: Source) -> Result<(), String> {
        let p = self.panel;
        let mut x = 13;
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
            let b = [x, 96, 38, 34];
            if p.tab != Tab::Items {
                self.button(b, "", Provider(s), current == s)?;
            }
            if s == Source::TftAcademy {
                self.glyph(inset(b, 5), Glyph::Academy, INK)?;
            } else {
                self.icon([x + 9, 103, 20, 20], source(s))?;
            }
            x += 46;
        }
        let left = if p.width() > WIDTH || p.tab == Tab::Items {
            x
        } else {
            279
        };
        self.label([left, 96, 134, 34], source(current), 14, INK, false)
    }

    pub(super) fn filters(&mut self, tiers: impl Iterator<Item = String>) -> Result<(), String> {
        let mut choices: Vec<_> = tiers.collect();
        choices.sort_by_key(|s| tier_order(s));
        choices.dedup();
        let pitch = 408 / (choices.len() + 1) as i32;
        self.button(
            [13, 186, pitch - 8, 32],
            "All",
            Tier(None),
            self.panel.tier.is_none(),
        )?;
        for (i, t) in choices.into_iter().enumerate() {
            let b = [13 + (i as i32 + 1) * pitch, 186, pitch - 8, 32];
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

    pub(super) fn rankings(&mut self) -> Result<(), String> {
        let p = self.panel;
        let mut rows = Vec::new();
        if p.tab == Tab::Augments {
            let provider = p.aug_source.unwrap_or(match p.settings.augment_source {
                TftSource::MetaTft => Source::MetaTft,
                TftSource::TftAcademy => Source::TftAcademy,
                TftSource::TftHandbook => Source::TftHandbook,
            });
            self.sources(provider)?;
            for r in &p.augments {
                if r.provider == provider {
                    if let Some(t) = &r.tier {
                        rows.push((t, &r.augment_api_name));
                    }
                }
            }
        } else {
            self.sources(Source::TftAcademy)?;
            rows.extend(p.items.iter().map(|r| (&r.tier, &r.item_api_name)));
        }
        self.search(146, 400)?;
        self.filters(rows.iter().map(|(t, _)| (*t).clone()))?;
        rows.retain(|(t, id)| {
            p.tier.as_ref().is_none_or(|v| v == *t) && matches_query(name(p, id), &p.query)
        });
        rows.sort_by_key(|(t, _)| tier_order(t));
        if rows.is_empty() {
            return self.empty(246);
        }
        let per = ((self.height - 270) / 46) as usize;
        let start = self.pager(rows.len(), per)?;
        for (j, (tier, id)) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = 226 + j as i32 * 46;
            let b = [2, y, 422, 46];
            let hot = self.hit(b, Detail(id.clone()));
            let on = p.detail.as_ref() == Some(id);
            if hot || on {
                self.fill(b, WELL)?;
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

    pub(super) fn recipes(&mut self) -> Result<(), String> {
        self.button([13, 95, 400, 34], "Item tiers", Recipes(false), false)?;
        let p = self.panel;
        let Some(c) = &p.catalog else {
            return self.empty(160);
        };
        let items = &c.assets.items;
        let parts: Vec<_> = [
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
        .filter(|id| items.contains_key(id))
        .collect();
        let Some(first) = parts.first() else {
            return self.empty(160);
        };
        let selected = p.component.as_ref().unwrap_or(first);
        self.fill([2, 138, 422, 48], RAIL)?;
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
            if self.hit(b, Detail(id.clone())) {
                self.fill(b, WELL)?;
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
