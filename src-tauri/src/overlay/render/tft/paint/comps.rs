use super::{
    reference::{tier_order, tone},
    *,
};

fn grade(c: &Comp) -> &str {
    c.tier.as_deref().unwrap_or("X")
}

fn grid(counts: &[usize], height: i32) -> (usize, i32) {
    let rows = |cols| {
        counts
            .iter()
            .map(|n| n.div_ceil(cols))
            .sum::<usize>()
            .max(1) as i32
    };
    let cols = (5..=12).find(|&n| rows(n) * 64 <= height).unwrap_or(12);
    (cols, (height / rows(cols)).min(64))
}

fn matches_comp(p: &Panel, c: &Comp) -> bool {
    let hit = |s: &str| matches_query(s, &p.query);
    hit(&c.name)
        || c.traits.iter().any(|t| hit(name(p, &t.api_name)))
        || c.units.iter().any(|u| {
            hit(name(p, &u.api_name))
                || p.catalog
                    .as_ref()
                    .and_then(|cat| cat.champion_traits.get(&u.api_name))
                    .is_some_and(|ts| ts.keys().any(|id| hit(name(p, id))))
        })
}

impl Canvas<'_> {
    pub(super) fn comps(&mut self) -> Result<(), String> {
        let p = self.panel;
        let width = p.width();
        let provider = p.comp_source.unwrap_or(Source::TftAcademy);
        for (i, all) in [false, true].into_iter().enumerate() {
            let x = width - 128 + i as i32 * 38;
            let on = p.overview == all;
            self.button([x, 49, 38, 32], "", Overview(all), on)?;
            let color = if on { SAGE } else { MUTED };
            if all {
                for j in 0..4 {
                    self.slab(
                        [x + 11 + j % 2 * 9, 57 + j / 2 * 9, 6, 6],
                        1,
                        0,
                        Some(color),
                    )?;
                }
            } else {
                for j in 0..3 {
                    self.fill([x + 11, 59 + j * 5, 2, 2], color)?;
                    self.fill([x + 16, 59 + j * 5, 11, 2], color)?;
                }
            }
        }
        if p.pin_failed {
            self.label([93, 49, 140, 32], "Pin failed", 14, 0xffff7d76, false)?;
        }
        self.sources(provider)?;
        let mut rows: Vec<_> = p.comps.iter().filter(|c| c.source == provider).collect();
        rows.sort_by_key(|c| tier_order(grade(c)));
        if p.overview {
            self.search(97, width - 300)?;
        } else {
            self.search(146, 400)?;
            self.filters(rows.iter().map(|c| grade(c).to_owned()))?;
            rows.retain(|c| p.tier.as_ref().is_none_or(|t| grade(c) == t) && matches_comp(p, c));
        }
        if rows.is_empty() {
            if !p.comps_loaded {
                return self.label([13, 234, 400, 40], "Loading comps…", 16, MUTED, true);
            }
            return self.empty(234);
        }
        if p.overview {
            let groups: Vec<_> = rows.chunk_by(|a, b| grade(a) == grade(b)).collect();
            let counts: Vec<_> = groups.iter().map(|g| g.len()).collect();
            let (cols, pitch) = grid(&counts, self.height - 148);
            let step = (width - 46) / cols as i32;
            let mut y = 138;
            for group in groups {
                let h = group.len().div_ceil(cols) as i32 * pitch;
                let tier = grade(group[0]);
                self.pane([2, y, 32, h - 2], 0, WELL, None)?;
                self.fill([2, y, 3, h - 2], tone(tier))?;
                self.label([4, y, 30, h - 2], tier, 16, tone(tier), true)?;
                for (i, c) in group.iter().enumerate() {
                    let x = 40 + (i % cols) as i32 * step;
                    let top = y + (i / cols) as i32 * pitch;
                    self.comp_row(c, [x, top, step - 2, pitch - 1], true)?;
                }
                y += h;
            }
        } else {
            let per = ((self.height - 258) / 72) as usize;
            let start = self.scroll_start(252, rows.len(), per);
            let tier = grade(rows[start]);
            let count = rows.iter().filter(|c| grade(c) == tier).count();
            self.label([12, 226, 28, 26], tier, 16, tone(tier), false)?;
            self.label(
                [42, 226, 130, 26],
                &format!("{count} comps"),
                12,
                MUTED,
                false,
            )?;
            for (j, c) in rows.iter().skip(start).take(per).enumerate() {
                let y = 252 + j as i32 * 72;
                self.comp_row(c, [2, y, 422, 72], false)?;
                if grade(c) != tier {
                    self.label([354, y + 4, 62, 20], grade(c), 16, tone(grade(c)), true)?;
                }
            }
        }
        Ok(())
    }

    fn comp_row(&mut self, c: &Comp, b: Box2, compact: bool) -> Result<(), String> {
        let [x, y, w, h] = b;
        let hot = self.hit(b, Pin(c.id.clone()));
        let p = self.panel;
        let pinned = p.pin.as_ref() == Some(&c.id);
        if pinned || hot {
            self.pane(b, 0, if hot { HOVER } else { WELL }, None)?;
            self.fill([x, y, 2, h], SAGE)?;
        }
        let mut units: Vec<_> = c.units.iter().collect();
        units.sort_by_key(|u| {
            std::cmp::Reverse((Some(&u.api_name) == c.main_champion.as_ref(), u.items.len()))
        });
        if let Some(lead) = units.first() {
            let d = if compact { (h - 19).min(42) } else { 58 };
            let left = if compact { x + 3 } else { 13 };
            let top = if compact { y + 1 } else { y + 7 };
            self.socket([left, top, d, d], &lead.api_name)?;
            for (j, u) in units.iter().skip(1).take(2).enumerate() {
                let size = (d - 2) / 2;
                let slot = if compact {
                    [left + d + 3, top + j as i32 * (size + 2), size, size]
                } else {
                    [263 + j as i32 * 45, y + 16, 40, 40]
                };
                self.socket(slot, &u.api_name)?;
            }
            if !compact {
                for (j, id) in lead.items.iter().take(3).enumerate() {
                    self.icon([79 + j as i32 * 20, y + 48, 18, 18], id)?;
                }
            }
        }
        if compact {
            let mut color = if pinned { SAGE } else { INK };
            if !matches_comp(p, c) {
                self.fill(b, 0xb70b0b0d)?;
                color &= 0x48ffffff;
            }
            self.label([x + 2, y + h - 18, w - 3, 18], &c.name, 12, color, false)?;
        } else {
            self.fill([x, y, w, 1], LINE)?;
            self.text(
                [79, y + 4, 180, 23],
                &c.name,
                14,
                true,
                if pinned { SAGE } else { INK },
                false,
            )?;
            self.label(
                [79, y + 26, 180, 20],
                c.style
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or(&format!("{} units", c.units.len())),
                12,
                MUTED,
                false,
            )?;
            if pinned || hot {
                self.glyph([355, y + 28, 16, 16], Glyph::Pin, SAGE)?;
                self.label(
                    [371, y + 25, 52, 22],
                    if pinned { "Pinned" } else { "Pin" },
                    12,
                    SAGE,
                    false,
                )?;
            }
        }
        Ok(())
    }

    fn socket(&self, b: Box2, id: &str) -> Result<(), String> {
        self.slab(b, 4, self.cost(id), None)?;
        self.icon(inset(b, 1), id)
    }
}

#[test]
fn all_comps_fit_above_shop() {
    for height in [540, 691, 796] {
        let counts = [5, 15, 23, 13, 9, 7];
        let (cols, pitch) = grid(&counts, height - 148);
        let rows = counts.iter().map(|n| n.div_ceil(cols)).sum::<usize>();
        assert!(rows as i32 * pitch <= height - 148);
        assert!(pitch >= 38);
    }
}
