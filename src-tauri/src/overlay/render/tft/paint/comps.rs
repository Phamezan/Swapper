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
        if let Some(id) = &p.comp_detail {
            self.action([10, 50, 30, 30], Glyph::Back, CompDetail(None))?;
            let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                return self.empty(100);
            };
            self.text([42, 44, 26, 42], grade(c), 17, true, tone(grade(c)), true)?;
            self.text([72, 44, 177, 42], &c.name, 16, true, INK, false)?;
            let action = if p.pin_failed { "Retry pin" } else if p.settings.team_planner { "Pin to planner" } else { "Pin" };
            self.choice([254, 52, 124, 26], action,
                Pin(c.id.clone()), true, INK)?;
            return self.guide(c, 96);
        }
        if !p.comps_loaded && p.comps.is_empty() {
            let top = (self.height - 404) / 2 + 87;
            self.status_message(top, Miso::Busy, "Loading comps", "Syncing tier lists and boards")?;
            for i in 0..3 {
                let y = self.height - 146 + i * 48;
                self.fill([2, y, width-4, 1], LINE)?;
                self.slab([13,y+9,30,30], 3, 0x15ffffff, None)?;
                self.fill([53,y+13,230-i*17,8], 0x14ffffff)?;
                self.fill([53,y+27,166,8], 0x0dffffff)?;
            }
            return Ok(());
        }
        self.view_switch(p.overview)?;
        self.comp_list(provider, width)
    }

    pub(super) fn view_switch(&mut self, overview: bool) -> Result<(), String> {
        let width = self.panel.width();
        for (i, all) in [false, true].into_iter().enumerate() {
            let x = width - 102 + i as i32 * 30;
            let on = overview == all;
            self.choice([x, 51, 30, 28], "", Overview(all), on, MUTED)?;
            let color = if on { RAIL } else { MUTED };
            if all {
                for j in 0..4 {
                    self.slab(
                        [x + 8 + j % 2 * 9, 57 + j / 2 * 9, 6, 6],
                        1,
                        0,
                        Some(color),
                    )?;
                }
            } else {
                for j in 0..3 {
                    self.fill([x + 7, 59 + j * 5, 2, 2], color)?;
                    self.fill([x + 12, 59 + j * 5, 11, 2], color)?;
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
            self.search(93, width - if p.pin_failed { 148 } else { 26 })?;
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
            let per = ((self.height - 168) / 68) as usize;
            let start = self.scroll_start(168, rows.len(), per);
            let mut last = None;
            for (j, c) in rows.iter().skip(start).take(per).enumerate() {
                let y = 168 + j as i32 * 68;
                let tier = grade(c);
                self.tier_edge(y, 68, tier, last != Some(tier))?;
                self.comp_row(c, [2, y, 422, 68], false)?;
                last = Some(tier);
            }
        }
        Ok(())
    }

    pub(super) fn tier_edge(&self, y: i32, h: i32, tier: &str, first: bool) -> Result<(), String> {
        let color = tone(tier);
        self.fill([2, y, 3, h], color)?;
        self.fill([5, y, 32, h], (color & 0xffffff) | 0x18000000)?;
        self.wash([37, y, self.panel.width() - 42, h], (color & 0xffffff) | 0x0d000000, 0, true)?;
        if first {
            let b = [8, y + (h - 26) / 2, 26, 26];
            self.slab(b, 3, color, None)?;
            self.text(b, tier, 17, true, RAIL, true)?;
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
        let mut units: Vec<_> = c.units.iter().collect();
        units.sort_by_key(|u| {
            std::cmp::Reverse((Some(&u.api_name) == c.main_champion.as_ref(), u.items.len()))
        });
        if compact {
            let matched = matches_comp(p, c);
            let title = c.name.strip_prefix("How to play ").unwrap_or(&c.name);
            let caption = self.tile(b, hot, pinned, title, matched)?;
            let d = (h - caption - 6).clamp(12, 54).min(w / 2);
            let support = ((w - d - 14) / 2).min(d * 3 / 4);
            let left = x + (w - d - 2 * support - 6) / 2;
            if let Some(lead) = units.first() {
                self.socket([left, y + 4, d, d], &lead.api_name)?;
            }
            for (j, u) in units.iter().skip(1).take(2).enumerate() {
                self.socket([left + d + 3 + j as i32 * (support + 3), y + 4 + (d - support) / 2,
                    support, support], &u.api_name)?;
            }
            if !matched { self.slab(b, 5, 0xb70b0b0d, None)?; }
            return Ok(());
        }
        if pinned || hot {
            self.wash(b, 0x292f9aaf, 0x162f9aaf, true)?;
        }
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &Pin(c.id.clone()))?;
        }
        self.fill([x, y, w, 1], 0x20ffffff)?;
        if let Some(lead) = units.first() {
            self.cost_slot([41, y+12, 44, 44], &lead.api_name)?;
            for (j, id) in lead.items.iter().take(3).enumerate() {
                self.icon([95+j as i32*17, y+45, 15, 15], id)?;
            }
        }
        for (j, u) in units.iter().skip(1).take(2).enumerate() {
            self.cost_slot([284 + j as i32*35, y+18, 31, 31], &u.api_name)?;
        }
        self.text([95, y+6, 184, 20], &c.name, 14, true, if pinned { SAGE } else { INK }, false)?;
        self.label([95, y+25, 184, 18], c.style.as_deref().filter(|s| !s.trim().is_empty())
            .unwrap_or(&format!("{} units", c.units.len())), 12, MUTED, false)?;
        if pinned || hot {
            if !pinned { self.glyph([357, y+11, 14, 14], Glyph::Pin, SAGE)?; }
            self.text([if pinned { 353 } else { 360 }, y+5, 59, 26], if pinned { "Pinned" } else { "Pin" }, 12, true, SAGE, true)?;
        }
        self.action([363, y+31, 39, 31], Glyph::Next, CompDetail(Some(c.id.clone())))
    }

    pub(super) fn cost_slot(&self, b: Box2, id: &str) -> Result<(), String> {
        self.icon(b, id)?;
        self.fill([b[0], b[1]+b[3]-2, b[2], 2], self.cost(id))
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
