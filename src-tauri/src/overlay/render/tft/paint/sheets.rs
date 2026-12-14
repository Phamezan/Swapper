use super::*;
use controls::{REWARD_GAP, REWARD_ICON, REWARD_ROW_GAP};
use tools::{Edit, Level, Sheet, DATA};

enum Content<'a> {
    Tokens(Vec<Vec<(usize, i32, i32)>>),
    Legacy(Vec<String>, Vec<&'a str>),
}

enum Line<'a> {
    Header(usize, &'a str),
    Payout(&'a tools::Row, Content<'a>, Vec<String>, i32),
}

fn rarity_ink(tone: u8) -> u32 {
    if tone == 6 { 0xffe8a4ff } else { planner::metal(tone).1 }
}

fn rarity(tier: &str) -> Option<u8> {
    match tier {
        "Silver" => Some(3),
        "Gold" => Some(5),
        "Prismatic" => Some(6),
        _ => None,
    }
}

impl Canvas<'_> {
    pub(super) fn sheets(&mut self) -> Result<(), String> {
        let p = self.panel;
        if p.tools.calculator {
            return self.rolls();
        }
        if let Some(i) = p.tools.sheet {
            return self.sheet(&DATA.sheets[i]);
        }
        self.search(96, 400)?;
        let mut rows = Vec::new();
        let mut category = "";
        for (i, s) in DATA.sheets.iter().enumerate() {
            let matched = matches_query(&s.title, &p.query)
                || matches_query(&s.category, &p.query)
                || (s.id == "shop" && matches_query("Roll odds calculator", &p.query))
                || s.groups.iter().any(|g| {
                    matches_query(&g.title, &p.query)
                        || g.rows.iter().any(|r| {
                            matches_query(&r.label, &p.query)
                                || matches_query(&r.condition, &p.query)
                                || r.rewards.iter().any(|item| matches_query(&item.name, &p.query))
                        })
                });
            if !matched {
                continue;
            }
            if category != s.category {
                category = &s.category;
                rows.push((i, true));
            }
            rows.push((i, false));
        }
        if rows.is_empty() {
            return self.empty(150);
        }
        let mut room = self.height - 142;
        let visible = rows.iter().rev().take_while(|(_, heading)| {
            room -= if *heading { 28 } else { 40 };
            room >= 0
        }).count();
        let start = self.scroll_start(136, rows.len(), visible);
        let mut y = 136;
        for (j, &(i, heading)) in rows.iter().enumerate().skip(start) {
            let s = &DATA.sheets[i];
            let h = if heading { 28 } else { 40 };
            if y+h > self.height-6 { break; }
            let b = [2, y, 416, h];
            if heading {
                let n = rows[j+1..].iter().take_while(|(_, heading)| !heading).count();
                self.fill(b, 0x74090910)?;
                self.fill([2,y,416,1], LINE)?;
                self.text([13,y,350,h], &s.category, 12, true, MUTED, false)?;
                self.badge([384,y+(h-18)/2,32,18], &n.to_string(), None, MUTED)?;
                y += h;
                continue;
            }
            let hot = self.hit(b, Tool(Edit::Open(Some(i))));
            if hot {
                self.wash(b, 0x574e963e, 0x1228603c, true)?;
                self.fill([2,y,3,h], SAGE)?;
            }
            if let Some(id) = s
                .image
                .as_ref()
                .filter(|id| p.icons.get(*id).is_some_and(Option::is_some))
            {
                self.icon([13, y + 7, 27, 27], id)?;
            } else {
                let g = match s.id.as_str() {
                    "shop" => Glyph::Die,
                    "pool" => Glyph::Group,
                    "xp" => Glyph::Up,
                    "player-damage" => Glyph::Heart,
                    "augment-odds" => Glyph::Crystal,
                    "pve" => Glyph::Box,
                    _ => Glyph::Gem,
                };
                self.glyph([16, y + 10, 21, 21], g, MUTED)?;
            }
            self.text([48, y, 324, h], &s.title, 14, true, if hot { SAGE } else { INK }, false)?;
            if let Some(tier) = s.tier {
                self.metal_hex([369,y+12,16,18], [3,5,6][tier as usize - 1])?;
            }
            self.glyph([391, y + 12, 16, 16], Glyph::Next, MUTED)?;
            self.fill([2, y+h-1, 416, 1], LINE)?;
            y += h;
        }
        Ok(())
    }

    fn sheet(&mut self, s: &Sheet) -> Result<(), String> {
        match s.id.as_str() {
            "pool" => self.numbers(
                &["Cost", "Copies per champion"],
                DATA.pools.iter().map(|p| [p.cost, p.copies]),
                true,
            ),
            "xp" => self.numbers(&["Level", "XP", "Total"], DATA.xp.iter().copied(), false),
            "player-damage" => {
                self.numbers(
                    &["Stage", "Damage"],
                    DATA.damage.iter().enumerate().map(|(i, &n)| [i + 1, n]),
                    false,
                )?;
                self.label(
                    [13, self.height - 36, 400, 28],
                    &format!("+{} per surviving enemy unit", DATA.survivor),
                    14,
                    MUTED,
                    false,
                )
            }
            "augment-odds" => self.tier_odds(),
            "shop" => {
                self.button(
                    [13, 95, 400, 32],
                    "Calculate roll chance →",
                    Tool(Edit::Calculator(true)),
                    false,
                )?;
                self.label([13, 133, 78, 28], "Level", 12, MUTED, false)?;
                for i in 0..5 {
                    self.label(
                        [106 + i * 64, 133, 51, 28],
                        &format!("{}-cost", i + 1),
                        12,
                        cost_color(i as usize + 1),
                        true,
                    )?;
                }
                let pitch = ((self.height - 170) / DATA.levels.len() as i32).min(38);
                for (i, r) in DATA.levels.iter().enumerate() {
                    self.level_row(161 + i as i32 * pitch, pitch, r, false)?;
                }
                Ok(())
            }
            _ => self.rewards(s),
        }
    }

    fn numbers<const N: usize>(
        &self,
        titles: &[&str; N],
        rows: impl Iterator<Item = [usize; N]>,
        costs: bool,
    ) -> Result<(), String> {
        let width = 400 / N as i32;
        for (i, title) in titles.iter().enumerate() {
            self.label(
                [13 + i as i32 * width, 89, width, 30],
                title,
                13,
                MUTED,
                true,
            )?;
        }
        for (j, row) in rows.enumerate() {
            let y = 120 + j as i32 * 44;
            self.fill([13, y, 400, 1], LINE)?;
            if !costs {
                self.fill([13, y + 1, width - 2, 43], 0x28090910)?;
                self.fill([13 + width - 1, y + 10, 1, 24], LINE)?;
            }
            for (i, n) in row.into_iter().enumerate() {
                let x = 13 + i as i32 * width;
                if costs && i == 0 {
                    self.polygon(
                        self.rect([x + width / 2 - 14, y + 6, 28, 32]),
                        cost_color(n),
                    )?;
                    self.label([x, y, width, 44], &n.to_string(), 16, RAIL, true)?;
                } else {
                    self.text(
                        [x, y, width, 44],
                        &n.to_string(),
                        if i == 0 { 17 } else { 18 },
                        true,
                        INK,
                        true,
                    )?;
                }
            }
        }
        Ok(())
    }

    fn tier_odds(&mut self) -> Result<(), String> {
        let [a, b] = self.panel.tools.tiers;
        let second = &DATA.odds[a].next;
        for (j, o) in DATA.odds.iter().enumerate() {
            let tone = rarity(&o.tier).unwrap_or(3);
            let x = 76 + j as i32 * 114;
            self.metal_hex([x + 9, 99, 13, 15], tone)?;
            self.label(
                [x + 25, 90, 88, 32],
                &o.tier,
                14,
                rarity_ink(tone),
                true,
            )?;
            for (i, opts) in [&DATA.odds, second, &second[b].next]
                .into_iter()
                .enumerate()
            {
                let y = 122 + i as i32 * 56;
                if j == 0 {
                    self.text([13, y, 60, 49], ["2-1 Pick", "3-2 Pick", "4-2 Odds"][i], 13, true, INK, false)?;
                }
                let cell = [x, y, 110, 49];
                let percent = opts
                    .iter()
                    .find(|r| r.tier == o.tier)
                    .map_or(0, |r| r.percent);
                let selected = i < 2 && self.panel.tools.tiers[i] == j;
                if i < 2 {
                    let hot = self.hit(cell, Tool(Edit::Odds(i,j)));
                    self.pane(cell, 4, if selected { SAGE } else if hot { HOVER } else { BASE }, Some(LINE))?;
                } else {
                    self.pane(cell, 4, RAIL, Some(LINE))?;
                }
                self.label(
                    cell,
                    &format!("{percent}%"),
                    18,
                    if selected { RAIL } else if percent == 0 {
                        MUTED
                    } else {
                        rarity_ink(tone)
                    },
                    true,
                )?;
            }
        }
        Ok(())
    }

    fn rewards(&mut self, s: &Sheet) -> Result<(), String> {
        let p = self.panel;
        let scores = s.id == "eight-bit";
        let use_tokens = !matches!(
            s.id.as_str(),
            "encounters" | "solo-1-costs" | "backline-blueprint" | "frontline-foundation"
        );
        let size = if scores { 13 } else { 14 };
        let (first, title, last) = match s.id.as_str() {
            "solo-1-costs" => ("", "Unit", "Position"),
            "cheat-code" => ("", "Code and reward", "Odds or tier"),
            "magic-roll" | "expected-unexpectedness" => ("Roll", "Reward", "Chance"),
            "slightly-magic-roll" => ("Roll", "Reward", ""),
            "trait-ladder" => ("Traits", "Reward", "Chance"),
            "expedition" => ("Trigger", "Reward", "Chance"),
            "frontline-foundation" | "backline-blueprint" => ("Unit", "Emblem", ""),
            "encounters" => ("", "Encounter", ""),
            "prismatic" => ("", "", ""),
            "eight-bit" => ("Score", "Reward", ""),
            _ => ("", "Reward", "Chance"),
        };
        let left = match first {
            "" => 0,
            "Unit" => 170,
            "Trigger" => 124,
            "Roll" if !last.is_empty() => 116,
            _ => 78,
        };
        let right = if last.is_empty() {
            0
        } else if last == "Position" {
            114
        } else {
            85
        };
        let mut y = 94;
        if !title.is_empty() {
            if left > 0 {
                self.label([13, y, left, 28], first, 12, MUTED, scores)?;
            }
            self.label(
                [13 + left, y, 400 - left - right, 28],
                title,
                12,
                MUTED,
                false,
            )?;
            if right > 0 {
                self.label([413 - right, y, right, 28], last, 12, MUTED, true)?;
            }
            y += 28;
        }
        let mut lines = vec![];
        for (i, g) in s.groups.iter().enumerate() {
            if s.groups.len() > 1 {
                lines.push((Line::Header(i, &g.title), 38));
                if !p.tools.expanded.contains(&i) {
                    continue;
                }
            }
            for r in &g.rows {
                let (condition, cond_size) = if scores || r.condition.is_empty() || r.unit.is_some() || left == 0 {
                    (Vec::new(), 13)
                } else {
                    let key_w = left - 14;
                    let wide = self
                        .font()?
                        .width(&r.condition, self.px(16))
                        .map_err(|e| e.to_string())?
                        / self.scale;
                    if r.condition.chars().count() <= 6 && wide <= key_w as f32 {
                        (vec![r.condition.clone()], 16)
                    } else {
                        (self.wrap(&r.condition, (key_w - 4).max(24), 13)?, 13)
                    }
                };
                let cond_line_h = if cond_size >= 16 { 22 } else { 18 };
                if use_tokens && !r.rewards.is_empty() {
                    let right_pad = if right > 0 { 4 } else { 0 };
                    let reward_w = (400 - left - right - right_pad).max(REWARD_ICON);
                    let token_rows = self.reward_token_rows(&r.rewards, reward_w)?;
                    let tokens_h = token_rows.len() as i32 * REWARD_ICON
                        + token_rows.len().saturating_sub(1) as i32 * REWARD_ROW_GAP;
                    let h = tokens_h.max(condition.len() as i32 * cond_line_h);
                    lines.push((
                        Line::Payout(r, Content::Tokens(token_rows), condition, cond_size),
                        (h + 12).max(if scores { 48 } else { 46 }),
                    ));
                    continue;
                }
                let icons: Vec<_> = r
                    .icons
                    .iter()
                    .filter(|id| p.icons.get(*id).is_some_and(Option::is_some))
                    .map(String::as_str)
                    .collect();
                let stacked = icons.len() > 2;
                let indent = if stacked { 0 } else { icons.len() as i32 * 30 };
                let mut parts = self.wrap(&r.label, 394 - left - right - indent, size)?;
                if s.id == "encounters" {
                    parts.extend(self.wrap(&r.value, 394-indent, 13)?);
                }
                let h = (parts.len() as i32 * 19 + if stacked { 32 } else { 0 })
                    .max(condition.len() as i32 * cond_line_h);
                lines.push((
                    Line::Payout(r, Content::Legacy(parts, icons), condition, cond_size),
                    (h + 10).max(if scores { 45 } else { 40 }),
                ));
            }
        }
        let mut room = self.height - y - 8;
        let visible = lines
            .iter()
            .rev()
            .take_while(|(_, h)| {
                room -= h;
                room >= 0
            })
            .count();
        let start = self.scroll_start(y, lines.len(), visible);
        for (index, (line, h)) in lines.into_iter().enumerate().skip(start) {
            if y + h > self.height - 8 {
                break;
            }
            match line {
                Line::Header(i, title) => {
                    let b = [2, y, 416, h];
                    let on = p.tools.expanded.contains(&i);
                    let hot = self.hit(b, Tool(Edit::Group(i)));
                    self.pane(
                        b,
                        0,
                        if hot {
                            HOVER
                        } else if on {
                            WELL
                        } else {
                            RAISED
                        },
                        None,
                    )?;
                    if on {
                        self.fill([2, y, 2, h], SAGE)?;
                    }
                    self.label([13, y, 367, h], title, 14, INK, false)?;
                    self.glyph(
                        [390, y + 10, 18, 18],
                        if on { Glyph::Down } else { Glyph::Next },
                        MUTED,
                    )?;
                }
                Line::Payout(r, content, condition, cond_size) => {
                    if scores {
                        let tone = cost_color([1, 1, 2, 2, 3, 4, 5, 7][index.min(7)]);
                        let score_ink = if index < 2 { INK } else { tone };
                        self.wash([5,y,190,h], (tone & 0xffffff) | 0x37000000, 0, true)?;
                        self.fill([2,y,3,h], tone)?;
                        self.fill([82,y+7,1,h-14], LINE)?;
                        self.text([10,y,68,h], &r.condition, 18, true, score_ink, true)?;
                    } else if let Some(id) = &r.unit {
                        let b = [13, y + (h - 26) / 2, 26, 26];
                        self.hit(b, Detail(id.clone()));
                        self.icon(b, id)?;
                        self.text([46, y, 96, h], &r.condition, 14, true, self.cost(id), false)?;
                        for j in 0..r.stars.unwrap_or_default() {
                            self.glyph(
                                [143 + j as i32 * 13, y + h / 2 - 6, 12, 12],
                                Glyph::Star,
                                GOLD,
                            )?;
                        }
                    } else if left > 0 {
                        self.fill([13 + left - 8, y + 7, 1, h - 14], LINE)?;
                        let line_h = if cond_size >= 16 { 22 } else { 18 };
                        let key_ink = match r.condition.as_str() {
                            "–" | "—" => TEXT_3,
                            "Jackpot" => GOLD,
                            _ => INK,
                        };
                        let top = y + (h - condition.len() as i32 * line_h) / 2;
                        for (j, line) in condition.iter().enumerate() {
                            self.text(
                                [13, top + j as i32 * line_h, left - 14, line_h],
                                line,
                                cond_size,
                                true,
                                key_ink,
                                false,
                            )?;
                        }
                    }
                    match content {
                        Content::Tokens(token_rows) => {
                            let tokens_h = token_rows.len() as i32 * REWARD_ICON
                                + token_rows.len().saturating_sub(1) as i32 * REWARD_ROW_GAP;
                            let mut ty = y + (h - tokens_h) / 2;
                            for row in token_rows {
                                let mut tx = 13 + left;
                                for (idx, w, pill_w) in row {
                                    self.reward_token(tx, ty, w, pill_w, &r.rewards[idx])?;
                                    tx += w + REWARD_GAP;
                                }
                                ty += REWARD_ICON + REWARD_ROW_GAP;
                            }
                        }
                        Content::Legacy(text, icons) => {
                            let stacked = icons.len() > 2;
                            let mut x = 13 + left;
                            let color = if s.id == "solo-1-costs" {
                                r.icons.first().map_or(INK, |id| self.cost(id))
                            } else {
                                INK
                            };
                            for id in icons {
                                let b = [x, if stacked { y + 5 } else { y + (h - 25) / 2 }, 25, 25];
                                if asset(p, id).is_some() {
                                    self.hit(b, Detail(id.into()));
                                }
                                self.icon(b, id)?;
                                x += 30;
                            }
                            if stacked {
                                x = 13 + left;
                            }
                            let top = y + (h - text.len() as i32 * 19) / 2 + if stacked { 16 } else { 0 };
                            for (j, line) in text.iter().enumerate() {
                                self.label(
                                    [x, top + j as i32 * 19, 413 - right - x, 19],
                                    line,
                                    if s.id == "encounters" && j > 0 { 13 } else { size },
                                    if s.id == "encounters" && j > 0 { MUTED } else { color },
                                    false,
                                )?;
                            }
                        }
                    }
                    if s.id != "encounters" && !r.value.is_empty() {
                        let tone = rarity(&r.value);
                        self.label(
                            [413 - right, y, right, h],
                            &r.value,
                            if tone.is_some() || last == "Position" {
                                14
                            } else {
                                16
                            },
                            tone.map_or(INK, rarity_ink),
                            true,
                        )?;
                    }
                    self.fill([13, y + h - 1, 400, 1], LINE)?;
                }
            }
            y += h;
        }
        Ok(())
    }

    fn level_row(&mut self, y: i32, h: i32, r: &Level, select: bool) -> Result<(), String> {
        let b = [2, y, 416, h];
        let on = select && self.panel.tools.inputs[0] == r.level;
        if select && (self.hit(b, Tool(Edit::Level(r.level))) || on) {
            self.pane(b, 0, WELL, None)?;
        }
        if on {
            self.fill([2, y, 2, h], SAGE)?;
        }
        self.text(
            [13, y, 78, h],
            &if select {
                format!("Lv. {}", r.level)
            } else {
                r.level.to_string()
            },
            15,
            true,
            if on { SAGE } else { INK },
            false,
        )?;
        for (i, n) in r.odds.iter().enumerate() {
            self.label(
                [106 + i as i32 * 64, y, 51, h],
                &format!("{}%", n.unwrap_or(0)),
                14,
                cost_color(i + 1),
                true,
            )?;
        }
        Ok(())
    }

    fn rolls(&mut self) -> Result<(), String> {
        let p = self.panel;
        let state = &p.tools;
        let units: Vec<_> = p.roll_units().collect();
        let unit = units.iter().find(|u| Some(&u.api_name) == state.unit.as_ref()).or_else(|| units.first());
        let id = unit.filter(|_| state.cost.is_none()).map(|u| &u.api_name);
        let cost = state.cost.or_else(|| p.catalog.as_ref()?.assets.champion_costs.get(id?).map(|&n| n as usize)).unwrap_or(1);
        if let Some(id) = id {
            self.icon([13,96,30,30], id)?;
            self.label([48,96,140,30], name(p,id), 14, self.cost(id), false)?;
        } else {
            self.gold_badge(13,100,cost as u8)?;
        }
        for (i,pool) in DATA.pools.iter().filter(|pool| pool.pool > 0).enumerate() {
            self.filter_chip([193+i as i32*44,97,40,28], &pool.cost.to_string(), Tool(Edit::Cost(pool.cost)),
                Some(cost_color(pool.cost)), pool.cost == cost)?;
        }
        let cols = if units.len() > 10 { 14 } else { 10 };
        let pitch = 400 / cols;
        for (i, u) in units.iter().enumerate() {
            let b = [
                13 + i as i32 % cols * pitch,
                136 + i as i32 / cols * pitch,
                pitch - 4,
                pitch - 4,
            ];
            let hot = self.hit(b, Tool(Edit::Unit(u.api_name.clone())));
            if hot || Some(&u.api_name) == id {
                self.slab(inset(b, -2), 4, SAGE, None)?;
            }
            self.icon(b, &u.api_name)?;
        }
        let y = 144 + units.len().div_ceil(cols as usize) as i32 * pitch;
        let Some(pool) = DATA
            .pools
            .iter()
            .find(|r| r.cost == cost && r.pool > 0)
        else {
            return self.label(
                [13, y, 400, 44],
                "No standard shop odds for this cost",
                14,
                MUTED,
                false,
            );
        };
        let values = state.inputs;
        for (i, (label, max)) in [
            ("Level", DATA.levels.len()),
            ("Copies out of pool", pool.copies),
            ("Roll gold", 200),
        ]
        .into_iter()
        .enumerate()
        {
            let x = 13 + i as i32 * 136;
            self.label([x, y, 128, 26], label, 14, MUTED, false)?;
            self.label(
                [x + 34, y + 26, 60, 34],
                &values[i].to_string(),
                15,
                INK,
                true,
            )?;
            for (dx, sign, n) in [(0, "−", -1), (94, "+", 1)] {
                self.button(
                    [x + dx, y + 26, 34, 34],
                    sign,
                    Tool(Edit::Step(i, n * if i == 2 { 2 } else { 1 }, max)),
                    false,
                )?;
            }
        }
        let y = y + 66;
        self.label([13,y,117,26], "Roll gold", 12, MUTED, false)?;
        for (i,gold) in [10,20,30,50].into_iter().enumerate() {
            self.button([138+i as i32*69,y,66,26], &format!("{gold}g"), Tool(Edit::Gold(gold)), values[2]==gold)?;
        }
        let y = y + 32;
        self.pane([2, y, 422, 68], 0, RAIL, None)?;
        for (i, odds) in tools::chances(pool, values).into_iter().enumerate() {
            let x = 13 + i as i32 * 136;
            self.label(
                [x, y + 3, 128, 24],
                &format!("{}+ copies", i + 1),
                12,
                MUTED,
                true,
            )?;
            self.label([x, y + 26, 128, 35], &format!("{odds}%"), 23, INK, true)?;
        }
        let y = y + 72;
        let levels = &DATA.levels[2..];
        let pitch = ((self.height - y - 6) / levels.len() as i32).min(36);
        for (j, r) in levels.iter().enumerate() {
            self.level_row(y + j as i32 * pitch, pitch, r, true)?;
        }
        Ok(())
    }
}
