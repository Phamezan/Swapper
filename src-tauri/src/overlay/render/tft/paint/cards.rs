use super::*;

impl Canvas<'_> {
    pub(super) fn wrap(&self, text: &str, width: i32, size: i32) -> Result<Vec<String>, String> {
        self.font()?
            .wrap(text, self.px(size), width as f32 * self.scale)
            .map_err(|e| e.to_string())
    }

    pub(super) fn card(&mut self) -> Result<(), String> {
        let p = self.panel;
        let x = if self.offset == 0 {
            p.width() + self.gutter - CARD + 6
        } else {
            4 - self.gutter
        };
        let anchor = self
            .hits
            .iter()
            .find(|(_, a)| self.hover.as_ref() == Some(a));
        let y = anchor.map_or(90, |(b, _)| b[1]);
        if let (Some(Credits), Some(i)) = (&self.hover, p.tools.sheet) {
            let sources = self.wrap(&tools::DATA.sheets[i].sources, 294, 14)?;
            self.pane([x, y, 318, 16 + sources.len() as i32 * 20], 5, WELL, Some(LINE))?;
            for (j, line) in sources.iter().enumerate() {
                self.label([x + 12, y + 8 + j as i32 * 20, 294, 20], line, 14, INK, true)?;
            }
            return Ok(());
        }
        if let Some(Provider(s)) = self.hover {
            self.pane([x, y, 134, 34], 4, WELL, Some(LINE))?;
            return self.label([x, y, 134, 34], source(s), 14, INK, true);
        }
        let Some(catalog) = &p.catalog else {
            return Ok(());
        };
        let mut placed = None;
        let id = match &self.hover {
            Some(Pin(id)) => {
                let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                    return Ok(());
                };
                let y = y.min(self.height - 211);
                self.pane([x, y, 320, 208], 8, RAIL, Some(LINE))?;
                let mut team = c.units.clone();
                let estimated = team.iter().any(|u| u.board_index.is_none());
                if estimated {
                    crate::tft::auto_place(&mut team, c.main_champion.as_deref(), Some(catalog));
                }
                self.label([x + 9, y + 3, 180, 30], &c.name, 16, INK, false)?;
                self.label(
                    [x + 191, y + 3, 124, 30],
                    if estimated {
                        "Estimated positions"
                    } else {
                        "Final board"
                    },
                    12,
                    MUTED,
                    true,
                )?;
                self.board(x + 160, y + 41, &team, false, true)?;
                return Ok(());
            }
            Some(Overview(all)) => {
                self.pane([x, y, 110, 34], 4, WELL, Some(LINE))?;
                return self.label(
                    [x, y, 110, 34],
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
            Some(Open(tab)) => {
                self.pane([x, 3, 118, 36], 4, WELL, Some(LINE))?;
                return self.label([x, 3, 118, 36], tab.title(), 14, INK, true);
            }
            Some(BuildItem(id, _)) => id,
            Some(Explore(stats::Edit::Pick(stats::Picker::ReplaceUnit(i)))) => {
                let Some(u) = p.stats.question.units.get(*i) else { return Ok(()) };
                &u.id
            }
            Some(Explore(stats::Edit::FocusUnit(i))) => {
                let Some(u) = p.stats.question.units.get(*i) else { return Ok(()) };
                &u.id
            }
            Some(Explore(stats::Edit::Pick(stats::Picker::AssignItem(id)))) => id,
            Some(Explore(
                stats::Edit::AddUnit(id, _)
                | stats::Edit::ReplaceUnit(_, id)
                | stats::Edit::AddTrait(id)
                | stats::Edit::AddBoardItem(id)
                | stats::Edit::AssignBoardItemsToUnit(id)
                | stats::Edit::Exclude(id, _),
            )) => id,
            Some(Explore(stats::Edit::ClearExclusion(i))) => {
                let Some(ex) = p.stats.question.exclusions.get(*i) else { return Ok(()) };
                &ex.id
            }
            Some(Explore(stats::Edit::RemoveTrait(i))) => {
                let Some(id) = p.stats.question.traits.get(*i) else { return Ok(()) };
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
            Some(Unhold(Some(i))) => {
                let Some(id) = p.held.get(*i) else { return Ok(()) };
                id
            }
            Some(Add(id) | Detail(id) | Component(id) | Hold(id)) => id,
            Some(Cell(i) | Done(i)) => {
                placed = p.at(*i);
                let Some(u) = placed else { return Ok(()) };
                &u.api_name
            }
            _ => {
                let Some(id) = &p.detail else { return Ok(()) };
                id
            }
        };
        let Some(asset) = asset(p, id) else {
            return Ok(());
        };
        let mut lines = Vec::new();
        let mut gear = &asset.composition;
        let mut hint = String::new();
        if let Some(card) = catalog.assets.champion_cards.get(id) {
            let mut role = card.role.clone().unwrap_or_default();
            if let Some(cost) = catalog.assets.champion_costs.get(id) {
                role.push_str(&format!("    {cost} gold"));
            }
            lines.push(role);
            if let Some(traits) = catalog.champion_traits.get(id) {
                lines.extend(
                    self.wrap(
                        &traits
                            .keys()
                            .map(|t| name(p, t))
                            .collect::<Vec<_>>()
                            .join(" / "),
                        290,
                        14,
                    )?,
                );
            }
            if let Some(unlock) = &card.unlock {
                lines.extend(self.wrap(&format!("Unlock — {unlock}"), 290, 14)?);
            }
            gear = placed.map_or(&card.recommended, |u| &u.items);
            if let Some(u) = placed {
                hint = format!(
                    "{}-star   Click for stars   Right-click to remove",
                    u.stars.unwrap_or(2)
                );
            } else if matches!(self.hover, Some(Add(_))) && p.tab == Tab::Plan {
                hint = "Click to add or drag onto a hex".into();
            }
        } else if let Some(breaks) = catalog.trait_breakpoints.get(id) {
            lines.push(
                breaks
                    .iter()
                    .map(u8::to_string)
                    .collect::<Vec<_>>()
                    .join(" / "),
            );
        } else if let Some(desc) = &asset.description {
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
            lines = self.wrap(&plain, 290, 14)?;
        }
        match self.hover {
            Some(Explore(stats::Edit::Exclude(..))) => hint = "Exclude from this question".into(),
            Some(Explore(stats::Edit::AddUnit(..))) => hint = "Add to filter".into(),
            Some(Explore(
                stats::Edit::RemoveItem(..)
                | stats::Edit::ClearExclusion(_)
                | stats::Edit::RemoveTrait(_)
                | stats::Edit::RemoveBoardItem(_),
            ) | Unhold(Some(_))) => {
                hint = "Click to remove".into()
            }
            Some(BuildItem(..)) => hint = "Click to use this build".into(),
            _ => (),
        }
        let base = 62 + if gear.is_empty() { 0 } else { 38 } + if hint.is_empty() { 0 } else { 24 };
        lines.truncate(((self.height - base - 6) / 20) as usize);
        let h = base + lines.len() as i32 * 20;
        let y = y.min(self.height - h - 3);
        self.pane([x, y, 320, h], 8, RAISED, Some(LINE))?;
        let icon = [x + 12, y + 10, 34, 34];
        if catalog.assets.traits.contains_key(id) {
            self.slab(icon, 4, MUTED, None)?;
        }
        self.icon(icon, id)?;
        self.label([x + 54, y + 9, 256, 36], &asset.name, 16, INK, false)?;
        let mut top = y + 51;
        for line in lines {
            self.label([x + 12, top, 296, 20], &line, 14, MUTED, false)?;
            top += 20;
        }
        for (i, item) in gear.iter().take(3).enumerate() {
            self.icon([x + 12 + i as i32 * 36, top + 4, 30, 30], item)?;
        }
        if !hint.is_empty() {
            self.label([x + 12, y + h - 30, 296, 22], &hint, 12, MUTED, false)?;
        }
        Ok(())
    }
}
