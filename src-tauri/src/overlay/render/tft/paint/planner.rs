use super::*;

pub(super) fn metal(tone: u8) -> (u8, u32) {
    match tone {
        6 => (5, 0xffcfe9f2),
        5 => (4, 0xffe8c25a),
        4 => (3, 0xffe0855a),
        3 => (2, 0xffd5dce5),
        _ => (1, 0xffbf8766),
    }
}

impl Canvas<'_> {
    fn lock(&self, [x, y, w, _]: Box2, id: &str) -> Result<(), String> {
        if self
            .panel
            .catalog
            .as_ref()
            .and_then(|c| c.assets.champion_cards.get(id))
            .is_some_and(|card| card.unlock.is_some())
        {
            self.slab([x + w - 15, y, 15, 15], 7, RAIL, None)?;
            self.glyph([x + w - 14, y + 1, 13, 13], Glyph::Lock, INK)?;
        }
        Ok(())
    }

    fn face(&mut self, b: Box2, u: &Unit, hot: bool, edit: bool) -> Result<(), String> {
        let [x, y, w, h] = b;
        self.portrait(b, &u.api_name, hot)?;
        let stars = if u.stars == Some(3) { 3 } else { 2 };
        let d = (w / 3).min(14);
        for j in 0..stars {
            self.glyph(
                [x + (w - stars * d) / 2 + j * d, y - d, d, d],
                Glyph::Star,
                0xffffd477,
            )?;
        }
        let size = (w / 3).min(16);
        let left = x + (w - size * u.items.len().min(3) as i32) / 2;
        for (j, id) in u.items.iter().take(3).enumerate() {
            let slot = [left + j as i32 * size, y + h - size, size, size];
            self.fill(inset(slot, -1), RAIL)?;
            self.icon(slot, id)?;
        }
        if edit {
            let i = u.board_index.unwrap_or_default();
            let done = self.panel.done.contains(&u.api_name);
            if done || hot || self.hover == Some(Done(i)) {
                let badge = [x, y + 10, 16, 16];
                self.hit(badge, Done(i));
                self.slab(badge, 6, RAIL, Some(SAGE))?;
                self.glyph(inset(badge, 1), Glyph::Check, if done { SAGE } else { INK })?;
            }
        }
        self.lock([x, y + 8, w, h], &u.api_name)
    }

    pub(super) fn board(
        &mut self,
        center: i32,
        y: i32,
        units: &[Unit],
        editable: bool,
        small: bool,
    ) -> Result<(), String> {
        let (w, h, step) = if small { (37, 36, 39) } else { (48, 48, 51) };
        let origin = center - (w + 3) * 15 / 4;
        let cell = |i: u8| {
            let row = i as i32 / 7;
            [
                origin + (i as i32 % 7) * (w + 3) + (row % 2) * (w + 3) / 2,
                y + row * step,
                w,
                h,
            ]
        };
        for i in 0..28 {
            let b = cell(i);
            let hot = editable && self.hit([b[0], b[1], w, step], Cell(i)) && self.drag.is_none();
            if let Some(u) = units.iter().find(|u| u.board_index == Some(i)) {
                self.face(b, u, hot, editable)?;
            } else {
                self.hex_pane(b, if hot { 0xff3c4734 } else { RAISED })?;
            }
        }
        if editable && self.drag.is_some() {
            if let Some(i) = self.drag.and_then(|d| d.target) {
                let b = cell(i);
                let points = hex_points(self.rect(b));
                self.surface.with_pen(SAGE, 3. * self.scale, |pen| unsafe {
                    GdipDrawPolygon(self.surface.graphics, pen, points.as_ptr(), 6)
                })?;
                if self.panel.at(i).is_none() {
                    self.glyph(inset(b, 10), Glyph::Down, SAGE)?;
                }
            }
        }
        Ok(())
    }

    fn traits(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let Some(c) = &p.catalog else { return Ok(()) };
        let mut totals = BTreeMap::new();
        for u in &p.units {
            let mut rows = c
                .champion_traits
                .get(&u.api_name)
                .cloned()
                .unwrap_or_default();
            for id in u.items.iter().filter_map(|id| c.item_traits.get(id)) {
                rows.entry(id.clone()).or_insert(1);
            }
            for (id, n) in rows {
                *totals.entry(id).or_insert(0u16) += n as u16;
            }
        }
        let mut rows: Vec<_> = totals
            .into_iter()
            .filter_map(|(id, n)| {
                let mut reached = 0;
                let mut tone = 0;
                for (i, &need) in c
                    .trait_breakpoints
                    .get(&id)
                    .into_iter()
                    .flatten()
                    .enumerate()
                {
                    if need > reached && need as u16 <= n {
                        reached = need;
                        tone = c
                            .assets
                            .trait_colors
                            .get(&id)
                            .and_then(|v| v.get(i))
                            .copied()
                            .unwrap_or([1, 3, 5, 6][i.min(3)]);
                    }
                }
                let (rank, color) = metal(tone);
                (reached > 0).then_some((rank, n, id, color))
            })
            .collect();
        rows.sort_by_key(|(rank, n, _, _)| std::cmp::Reverse((*rank, *n)));
        if rows.is_empty() {
            return self.label(
                [13, y, 400, 24],
                "Active traits appear here",
                12,
                MUTED,
                false,
            );
        }
        let pitch = (400 / rows.len() as i32).clamp(32, 48);
        for (j, (_, n, id, color)) in rows.into_iter().take(12).enumerate() {
            let x = 13 + j as i32 * pitch;
            let b = [x, y, pitch - 3, 24];
            let hot = self.hit(b, Detail(id.clone()));
            self.slab(b, 4, color, hot.then_some(SAGE))?;
            self.icon([x + 2, y + 4, 16, 16], &id)?;
            self.text(
                [x + 17, y, pitch - 20, 24],
                &n.to_string(),
                14,
                true,
                RAIL,
                true,
            )?;
        }
        Ok(())
    }

    pub(super) fn folded(&mut self) -> Result<(), String> {
        let p = self.panel;
        let open = if p.settings.team_planner {
            Open(Tab::Plan)
        } else {
            Fold
        };
        self.hit([2, 44, 422, self.height - 46], open);
        if p.units.is_empty() || !p.settings.team_planner {
            return self.label(
                [12, 45, 400, 38],
                if p.settings.team_planner {
                    "Open planner"
                } else {
                    "Open panel"
                },
                14,
                SAGE,
                false,
            );
        }
        for (i, row) in p.units.chunks(12).enumerate() {
            let pitch = (400 / row.len() as i32).min(50);
            for (j, u) in row.iter().enumerate() {
                let w = (pitch - 3).min(42);
                self.face(
                    [13 + j as i32 * pitch, 60 + i as i32 * 64, w, w + 1],
                    u,
                    false,
                    false,
                )?;
            }
        }
        let order = p.carousel();
        if !order.is_empty() {
            let y = self.height - 34;
            self.fill([2, y - 8, 422, 1], LINE)?;
            self.label([13, y, 65, 24], "Carousel", 14, MUTED, false)?;
            let pitch = (330 / order.len() as i32).min(44);
            for (j, id) in order.iter().enumerate() {
                let x = 82 + j as i32 * pitch;
                if j > 0 {
                    self.glyph([x - 15, y + 6, 12, 12], Glyph::Next, MUTED)?;
                }
                self.icon([x, y, 24, 24], id)?;
            }
        }
        Ok(())
    }

    pub(super) fn planner(&mut self) -> Result<(), String> {
        let p = self.panel;
        let short = self.height < 740;
        if p.pin_failed {
            self.label(
                [156, 49, 200, 32],
                "Could not reset pin",
                14,
                0xffff7d76,
                false,
            )?;
        }
        let title = p.guide.as_ref().map_or(
            if p.pin.is_some() {
                "Pinned team"
            } else {
                "Custom team"
            },
            |g| g.name.as_str(),
        );
        self.label([12, 90, 246, 40], title, 16, INK, false)?;
        self.label(
            [261, 90, 80, 40],
            &format!("{} units", p.units.len()),
            12,
            MUTED,
            true,
        )?;
        self.button([350, 94, 62, 32], "Reset", Clear, false)?;
        let y = if short { 310 } else { 358 };
        self.pane([2, 135, 422, y - 142], 0, RAIL, None)?;
        self.board(213, 150, &p.units, true, short)?;
        self.traits(y)?;
        let mut bar = y + 32;
        if let Some(g) = p.guide.as_ref().filter(|g| {
            p.settings.stage_tips
                && (!g.stage_tips.is_empty() || !g.carousel.is_empty() || !g.early_units.is_empty())
        }) {
            self.button([13, bar, 200, 32], "Units", Guide(false), !p.guide_open)?;
            self.button([213, bar, 200, 32], "Guide", Guide(true), p.guide_open)?;
            bar += 42;
            if p.guide_open {
                return self.guide(g, bar);
            }
        }
        self.roster(bar, None)
    }

    fn unit_choice(&self, id: &str) -> Action {
        if self.panel.tab == Tab::Explorer {
            Explore(stats::Edit::Unit(id.to_owned(), 2))
        } else {
            Add(id.to_owned())
        }
    }

    pub(super) fn pick_unit(&mut self) -> Result<(), String> {
        self.label([13, 96, 400, 36], "Pick a unit", 20, INK, false)?;
        self.roster(140, None)
    }

    pub(super) fn roster(&mut self, bar: i32, picked: Option<&str>) -> Result<(), String> {
        let p = self.panel;
        self.search(bar, 400)?;
        let Some(c) = &p.catalog else {
            return self.empty(bar + 55);
        };
        let q = p.query.to_lowercase();
        let mut list: Vec<_> = c
            .assets
            .champion_costs
            .iter()
            .filter_map(|(id, &cost)| {
                let traits = c.champion_traits.get(id);
                if cost == 0 && !traits.is_some_and(|t| !t.is_empty()) {
                    return None;
                }
                let n = name(p, id);
                let names = traits
                    .into_iter()
                    .flat_map(|m| m.keys())
                    .map(|s| name(p, s))
                    .collect::<Vec<_>>()
                    .join(" ");
                let matched = matches_query(n, &q) || matches_query(&names, &q);
                Some((id, cost, n, matched))
            })
            .collect();
        list.sort_by_key(|row| (row.1, row.2));
        if list.is_empty() {
            return self.empty(bar + 55);
        }
        let mut top = bar + 39;
        if p.tab != Tab::Plan && picked.is_none() && !p.units.is_empty() {
            let on_board = |id: &str| p.units.iter().any(|u| u.api_name == id);
            self.label([13, top, 400, 26], "On your board", 14, MUTED, false)?;
            top += 28;
            for (i, unit) in p.units.iter().enumerate() {
                let b = [16 + i as i32 % 10 * 39, top + i as i32 / 10 * 39, 36, 36];
                let id = &unit.api_name;
                let hot = self.hit(b, self.unit_choice(id));
                self.slab(b, 5, if hot { SAGE } else { self.cost(id) }, None)?;
                self.icon(inset(b, 2), id)?;
                if !hot && list.iter().any(|r| r.0 == id && !r.3) {
                    self.slab(b, 5, 0xb70b0b0d, None)?;
                }
            }
            top += p.units.len().div_ceil(10) as i32 * 39 + 6;
            list.retain(|row| !on_board(row.0));
            self.label([13, top, 400, 26], "Other champions", 14, MUTED, false)?;
            top += 28;
        }
        let (cols, pitch) = roster_grid(self.height - top - 11, list.len());
        let left = 213 - cols * pitch / 2;
        for (j, (id, _, _, matched)) in list.into_iter().enumerate() {
            let x = left + j as i32 % cols * pitch;
            let y = top + j as i32 / cols * pitch;
            let hot = self.hit([x, y, pitch, pitch], self.unit_choice(id));
            let selected = picked.map_or_else(|| p.units.iter().any(|u| &u.api_name == id), |unit| unit == id);
            let b = [x + 1, y + 1, pitch - 3, pitch - 3];
            let highlighted = !q.is_empty() && matched;
            if highlighted || selected {
                self.slab(inset(b, -1), 6, SAGE, None)?;
            }
            self.slab(
                b,
                5,
                RAIL,
                Some(if hot || selected || highlighted {
                    SAGE
                } else {
                    self.cost(id)
                }),
            )?;
            self.icon(inset(b, 2), id)?;
            self.lock(b, id)?;
            if !matched && !hot {
                self.slab(b, 5, 0xb70b0b0d, None)?;
            }
        }
        Ok(())
    }

    fn guide(&mut self, g: &Comp, y: i32) -> Result<(), String> {
        let early: Vec<_> = g.early_units.iter().map(|u| u.api_name.clone()).collect();
        let mut lines = Vec::new();
        for (title, ids, d) in [
            ("Early board", &early, 42),
            ("Item priority", &g.carousel, 34),
            ("Augments", &g.augments, 34),
        ] {
            if ids.is_empty() {
                continue;
            }
            lines.push((title.to_owned(), &[][..], 26, INK));
            for group in ids.chunks(408 / (d + 8)) {
                lines.push((String::new(), group, d as i32 + 8, INK));
            }
            lines.push((String::new(), &[], 8, INK));
        }
        for tip in &g.stage_tips {
            lines.push((tip.stage.clone(), &[], 26, INK));
            for line in self.wrap(&tip.tip, 390, 14)? {
                lines.push((line, &[], 20, MUTED));
            }
            lines.push((String::new(), &[], 16, INK));
        }
        let mut room = self.height - y - 6;
        let visible = lines
            .iter()
            .rev()
            .take_while(|(_, _, h, _)| {
                room -= *h;
                room >= 0
            })
            .count();
        let start = self.scroll_start(y, lines.len(), visible);
        let mut top = y;
        for (text, ids, h, color) in lines.into_iter().skip(start) {
            if top + h > self.height - 6 {
                break;
            }
            for (i, id) in ids.iter().enumerate() {
                let b = [13 + i as i32 * h, top, h - 8, h - 8];
                self.hit(b, Detail(id.clone()));
                self.icon(b, id)?;
            }
            if !text.is_empty() {
                self.text([12, top, 400, 20], &text, 14, color == INK, color, false)?;
            }
            top += h;
        }
        Ok(())
    }
}

fn roster_grid(height: i32, count: usize) -> (i32, i32) {
    (10..=20)
        .map(|cols| {
            let rows = ((count as i32 + cols - 1) / cols).max(1);
            (cols, (394 / cols).min(height / rows))
        })
        .max_by_key(|&(cols, pitch)| (pitch, -cols))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strongest_metal_first() {
        let mut tones = [1, 3, 4, 5, 6];
        tones.sort_by_key(|&t| std::cmp::Reverse(metal(t).0));
        assert_eq!(tones, [6, 5, 4, 3, 1]);
    }
    #[test]
    fn full_roster_fits_without_paging() {
        for height in [540, 576, 691, 740, 796] {
            let available = height - if height < 740 { 434 } else { 482 };
            for count in [1, 75, 94, 100, 120] {
                let (cols, pitch) = roster_grid(available, count);
                let rows = (count as i32 + cols - 1) / cols;
                assert!(cols * pitch <= 394 && rows * pitch <= available);
                assert!(pitch >= 17);
            }
        }
    }
}
