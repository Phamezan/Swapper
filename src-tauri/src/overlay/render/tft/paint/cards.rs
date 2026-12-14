use super::*;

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
            self.flush()?;
            let sources = self.wrap(&tools::DATA.sheets[i].sources, 294, 12)?;
            let w = if tools::DATA.sheets[i].sources.len() <= 22 { 184 } else { 318 };
            let x = WIDTH - w - 12;
            self.popover([x,82,w,10 + sources.len() as i32 * 18], WELL, LINE)?;
            self.fill([x+1,82,w-2,2], SAGE)?;
            for (j, line) in sources.iter().enumerate() {
                self.label([x+6,87+j as i32*18,w-12,18], line, 12, INK, true)?;
            }
            return Ok(());
        }
        if let Some(Kind(Some(i))) = self.hover {
            if let Some(name) = reference::kind_labels(p.tab).get(i as usize) {
                self.popover([x, y, 110, 34], WELL, LINE)?;
                return self.label([x, y, 110, 34], name, 14, INK, true);
            }
        }
        if let Some(Provider(s)) = self.hover {
            self.popover([x, y, 134, 34], WELL, LINE)?;
            return self.label([x, y, 134, 34], source(s), 14, INK, true);
        }
        let Some(catalog) = &p.catalog else {
            return Ok(());
        };
        let mut placed = None;
        let id = match &self.hover {
            Some(Pin(id) | CompDetail(Some(id))) => {
                let Some(c) = p.comps.iter().find(|c| &c.id == id) else {
                    return Ok(());
                };
                let y = y.min(self.height - 250);
                self.popover([x, y, 320, 246], RAIL, LINE)?;
                let tier = reference::tone(c.tier.as_deref().unwrap_or("X"));
                self.wash([x+1, y+2, 318, 36], (tier & 0xffffff) | 0x50000000, 0, true)?;
                self.fill([x+3, y, 314, 2], tier)?;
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
                self.board(x + 160, y + 52, &team, false, true)?;
                self.fill([x+1, y+215, 318, 1], LINE)?;
                let action = if matches!(self.hover, Some(CompDetail(_))) { "View details" } else { "Click to pin" };
                self.label([x+12, y+216, 129, 28], action, 12, MUTED, false)?;
                let style = c.style.clone().unwrap_or_else(|| format!("{} units", team.len()));
                self.text([x+151, y+216, 160, 28], &style, 13, true, INK, true)?;
                return Ok(());
            }
            Some(Overview(all)) => {
                self.popover([x, y, 110, 34], WELL, LINE)?;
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
            Some(BuildItem(id, _)) => id,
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
        let mut condition = Vec::new();
        let mut required = None;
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
                required = catalog.assets.champions.iter()
                    .filter(|(key, a)| *key != id && catalog.shop_champion(key) && !a.name.is_empty() && unlock.match_indices(&a.name).any(|(i, _)| {
                        !unlock[..i].ends_with(char::is_alphanumeric)
                            && !unlock[i+a.name.len()..].starts_with(char::is_alphanumeric)
                    }))
                    .max_by_key(|(_, a)| a.name.len()).map(|(key, _)| key);
                condition = self.wrap(&unlock_condition(unlock), if required.is_some() { 230 } else { 270 }, 14)?;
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
        if p.tab == Tab::Augments && catalog.assets.augments.contains_key(id) {
            let kind = catalog.augment_tiers.get(id).copied().or(asset.tier).unwrap_or_default();
            let rarity = match kind { 1 => "Silver", 2 => "Gold", 3 => "Prismatic", _ => "Augment" };
            let rating = |provider| p.augments.iter()
                .find(|r| r.augment_api_name == *id && r.provider == provider)
                .and_then(|r| r.tier.as_deref());
            let subtitle = rating(p.augment_source()).map_or_else(|| rarity.to_owned(),
                |tier| format!("{rarity}    {tier} tier"));
            lines.truncate(((self.height - 126) / 20) as usize);
            let h = 122 + lines.len() as i32 * 20;
            let y = y.min(self.height - h - 4);
            self.popover([x, y, 320, h], RAISED, LINE)?;
            self.rarity([x+3, y, 314, 3], kind)?;
            self.icon([x+14, y+15, 36, 36], id)?;
            self.label([x+60, y+10, 248, 24], &asset.name, 16, INK, false)?;
            self.label([x+60, y+34, 248, 20], &subtitle, 12, MUTED, false)?;
            self.fill([x+1, y+64, 318, 1], LINE)?;
            for (j, line) in lines.iter().enumerate() {
                self.label([x+14, y+75+j as i32*20, 292, 20], line, 14, MUTED, false)?;
            }
            let bottom = y+h-34;
            self.fill([x+1, bottom, 318, 1], LINE)?;
            for (i, provider) in [Source::TftAcademy, Source::MetaTft, Source::TftHandbook].into_iter().enumerate() {
                let left = x+2+i as i32*106;
                let icon = [left+29, bottom+9, 16, 16];
                if provider == Source::TftAcademy { self.glyph(icon, Glyph::Academy, INK)?; }
                else { self.icon(icon, source(provider))?; }
                let tier = rating(provider).unwrap_or("–");
                self.text([left+48, bottom, 30, 34], tier, 14, true, reference::tone(tier), true)?;
            }
            return Ok(());
        }
        match self.hover {
            Some(Explore(stats::Edit::Exclude(..))) => hint = "Exclude from this question".into(),
            Some(Explore(stats::Edit::AddUnit(..))) => hint = "Add to filter".into(),
            Some(Explore(stats::Edit::AddBoardItem(_))) => hint = "Add to board · Any unit".into(),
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
            ) | Unhold(Some(_))) => {
                hint = "Click to remove".into()
            }
            Some(BuildItem(..)) => hint = "Click to use this build".into(),
            _ => (),
        }
        let locked = !condition.is_empty();
        let callout = if locked { (condition.len() as i32 * 19).max(34) + 18 } else { 0 };
        let base = 62 + callout + if gear.is_empty() { 0 } else { 38 } + if hint.is_empty() { 0 } else { 24 };
        lines.truncate(((self.height - base - 6).max(0) / 20) as usize);
        let h = base + lines.len() as i32 * 20;
        let y = y.min(self.height - h - 3);
        self.popover([x, y, 320, h], RAISED, LINE)?;
        let icon = [x + 12, y + 10, 34, 34];
        if catalog.assets.traits.contains_key(id) {
            self.slab(icon, 4, MUTED, None)?;
        }
        self.icon(icon, id)?;
        self.label([x + 54, y + 9, if locked { 168 } else { 256 }, 36], &asset.name, 16, INK, false)?;
        if locked {
            self.slab([x+226,y+15,82,24], 4, 0x22f0b45a, Some(0x66f0b45a))?;
            self.glyph([x+232,y+19,16,16], Glyph::Lock, GOLD)?;
            self.text([x+251,y+15,54,24], "Locked", 13, true, GOLD, false)?;
        }
        let mut top = y + 51;
        for line in lines {
            self.label([x + 12, top, 296, 20], &line, 14, MUTED, false)?;
            top += 20;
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
                let mut x = left;
                for word in line.split_inclusive(' ') {
                    let strong = word.starts_with(|c: char| c.is_ascii_digit());
                    let w = self.font()?.measure(word, self.px(14), strong).map_err(|e| e.to_string())?;
                    let width = (w / self.scale).round() as i32;
                    self.text([x,y,width+3,19], word, 14, strong, if strong { GOLD } else { INK }, false)?;
                    x += width;
                }
                y += 19;
            }
            top += callout;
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
