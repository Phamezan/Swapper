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
    // Keep the widest tiles that leave space for two lines and the carry.
    let target = (height / rows(12)).min(72);
    let cols = (6..=12).find(|&n| rows(n) * target <= height).unwrap_or(12);
    (cols, (height / rows(cols)).min(96))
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
        self.view_switch(p.overview)?;
        self.comp_list(provider, width)
    }

    pub(super) fn view_switch(&mut self, overview: bool) -> Result<(), String> {
        let width = self.panel.width();
        for (i, all) in [false, true].into_iter().enumerate() {
            let x = width - 128 + i as i32 * 38;
            let on = overview == all;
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
        Ok(())
    }

    fn comp_list(&mut self, provider: Source, width: i32) -> Result<(), String> {
        let p = self.panel;
        if p.pin_failed {
            self.label([width - 124, 96, 111, 32], "Pin failed", 14, 0xffff7d76, true)?;
        }
        self.sources(provider)?;
        let mut rows: Vec<_> = p.comps.iter().filter(|c| c.source == provider).collect();
        rows.sort_by_key(|c| tier_order(grade(c)));
        if p.overview && !p.pin_failed {
            self.search_at([width - 622, 49, 480, 32])?;
        } else {
            self.search(96, width - if p.pin_failed { 148 } else { 26 })?;
        }
        if !p.overview {
            self.filters(rows.iter().map(|c| grade(c).to_owned()))?;
            rows.retain(|c| p.tier.as_ref().is_none_or(|t| grade(c) == t) && matches_comp(p, c));
        }
        if rows.is_empty() {
            if !p.comps_loaded {
                return self.label([13, 184, 400, 40], "Loading comps…", 16, MUTED, true);
            }
            return self.empty(184);
        }
        if p.overview {
            let groups: Vec<_> = rows.chunk_by(|a, b| grade(a) == grade(b)).collect();
            let counts: Vec<_> = groups.iter().map(|g| g.len()).collect();
            let first = if p.pin_failed { 138 } else { 94 };
            let (cols, pitch) = grid(&counts, self.height - first - 8);
            let mut y = first;
            for group in groups {
                let h = group.len().div_ceil(cols) as i32 * pitch;
                self.tier_group(grade(group[0]), y, h, y != first)?;
                for (i, c) in group.iter().enumerate() {
                    let top = y + (i / cols) as i32 * pitch;
                    let tile = self.tile_box(top, pitch, i % cols, cols);
                    self.comp_row(c, tile, true)?;
                }
                y += h;
            }
        } else {
            let per = ((self.height - 208) / 72) as usize;
            let start = self.scroll_start(202, rows.len(), per);
            let tier = grade(rows[start]);
            let count = rows.iter().filter(|c| grade(c) == tier).count();
            self.label([12, 176, 28, 26], tier, 16, tone(tier), false)?;
            self.label(
                [42, 176, 130, 26],
                &format!("{count} comps"),
                12,
                MUTED,
                false,
            )?;
            for (j, c) in rows.iter().skip(start).take(per).enumerate() {
                let y = 202 + j as i32 * 72;
                self.comp_row(c, [2, y, 422, 72], false)?;
                if grade(c) != tier {
                    self.label([354, y + 4, 62, 20], grade(c), 16, tone(grade(c)), true)?;
                }
            }
        }
        Ok(())
    }

    pub(super) fn tier_group(&self, tier: &str, y: i32, h: i32, divider: bool) -> Result<(), String> {
        if divider {
            self.fill([12, y - 1, self.panel.width() - 24, 1], LINE)?;
        }
        self.label([5, y, 35, h], tier, 20, tone(tier), true)
    }

    pub(super) fn tile_box(&self, y: i32, pitch: i32, i: usize, cols: usize) -> Box2 {
        let left = |col: usize| 40 + (self.panel.width() - 50) * col as i32 / cols as i32;
        [left(i) + 3, y + 3, left(i + 1) - left(i) - 6, pitch - 6]
    }

    /// Reserve the caption before sizing the artwork.
    pub(super) fn tile(&self, b: Box2, hot: bool, selected: bool, title: &str, matched: bool) -> Result<i32, String> {
        let [x, y, w, h] = b;
        self.pane(b, 5, if hot { HOVER } else { WELL }, None)?;
        if selected {
            self.rounded(self.rect(inset(b, 1)), 4. * self.scale, 0, Some((SAGE, 2. * self.scale)))?;
        }
        let color = if matched { INK } else { 0x48f2f2f4 };
        let lines = self.wrap(title, w - 10, 12)?;
        if h >= 52 && lines.len() > 1 {
            self.label([x + 4, y + h - 32, w - 8, 15], &lines[0], 12, color, true)?;
            self.label([x + 4, y + h - 17, w - 8, 15], &lines[1..].join(" "), 12, color, true)?;
            Ok(32)
        } else {
            self.label([x + 4, y + h - if h >= 52 { 26 } else { 19 }, w - 8, 17], title, 12, color, true)?;
            Ok(if h >= 52 { 32 } else { 19 })
        }
    }

    fn comp_row(&mut self, c: &Comp, b: Box2, compact: bool) -> Result<(), String> {
        let [x, y, w, h] = b;
        let hot = self.hit(b, Pin(c.id.clone()));
        let p = self.panel;
        let pinned = p.pin.as_ref() == Some(&c.id);
        let matched = !compact || matches_comp(p, c);
        let caption = if compact {
            // Keep distinguishing suffixes such as V1 and V2 visible.
            let title = c.name.strip_prefix("How to play ").unwrap_or(&c.name);
            self.tile(b, hot, pinned, title, matched)?
        } else {
            0
        };
        if !compact && (pinned || hot) {
            self.pane(b, 0, if hot { HOVER } else { WELL }, None)?;
            self.fill([x, y, 2, h], SAGE)?;
        }
        #[cfg(feature = "d2d-spike")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &Pin(c.id.clone()))?;
        }
        let mut units: Vec<_> = c.units.iter().collect();
        units.sort_by_key(|u| {
            std::cmp::Reverse((Some(&u.api_name) == c.main_champion.as_ref(), u.items.len()))
        });
        if let Some(lead) = units.first() {
            let d = if compact { (h - caption - 6).clamp(12, 54).min(w / 2) } else { 58 };
            let support = ((w - d - 14) / 2).min(d * 3 / 4);
            let left = if compact { x + (w - d - 2 * support - 6) / 2 } else { 13 };
            let top = if compact { y + 4 } else { y + 7 };
            self.socket([left, top, d, d], &lead.api_name)?;
            for (j, u) in units.iter().skip(1).take(2).enumerate() {
                let slot = if compact {
                    [left + d + 3 + j as i32 * (support + 3), top + (d - support) / 2, support, support]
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
            if !matched {
                self.slab(b, 5, 0xb70b0b0d, None)?;
            }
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
        self.icon(inset(b, if b[2] >= 32 { 2 } else { 1 }), id)
    }
}

#[test]
fn all_comps_fit_above_shop() {
    for height in [540, 691, 796] {
        let counts = [5, 15, 22, 13, 8, 9];
        let (cols, pitch) = grid(&counts, height - 148);
        let rows = counts.iter().map(|n| n.div_ceil(cols)).sum::<usize>();
        assert!(rows as i32 * pitch <= height - 148);
        assert!(pitch >= 43);
    }
}
