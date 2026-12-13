use super::*;
use tools::{Edit, Level, Sheet, DATA};

enum Line<'a> {
    Note(String),
    Header(usize, &'a str),
    Payout(String, &'a str),
    Icons(Vec<&'a str>),
    Level(&'a Level),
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
                        || g.rows.iter().any(|r| matches_query(&r.label, &p.query))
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
        let n = ((self.height - 142) / 41) as usize;
        let start = self.scroll_start(136, rows.len(), n);
        for (j, (i, heading)) in rows.into_iter().skip(start).take(n).enumerate() {
            let s = &DATA.sheets[i];
            let y = 136 + j as i32 * 41;
            let b = [2, y, 416, 41];
            if heading {
                self.pane(b, 0, RAISED, None)?;
                self.label([13, y, 390, 41], &s.category, 13, MUTED, false)?;
                continue;
            }
            if self.hit(b, Tool(Edit::Open(Some(i)))) {
                self.pane(b, 0, HOVER, None)?;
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
                    "player-damage" => Glyph::Team,
                    "augment-odds" => Glyph::Crystal,
                    "pve" => Glyph::Bag,
                    "orbs" => Glyph::Carousel,
                    _ => Glyph::Gem,
                };
                self.glyph([16, y + 10, 21, 21], g, MUTED)?;
            }
            self.label([55, y, 327, 41], &s.title, 14, INK, false)?;
            self.glyph([391, y + 12, 16, 16], Glyph::Next, MUTED)?;
            self.fill([2, y + 40, 416, 1], LINE)?;
        }
        Ok(())
    }

    fn sheet(&mut self, s: &Sheet) -> Result<(), String> {
        let p = self.panel;
        let mut top = 96;
        let mut lines = vec![];
        match s.id.as_str() {
            "shop" => {
                self.button(
                    [13, top, 400, 34],
                    "Calculate roll chance →",
                    Tool(Edit::Calculator(true)),
                    false,
                )?;
                top += 44;
            }
            "augment-odds" => {
                self.tier_odds(top)?;
                top += 132;
            }
            _ => {
                for line in self.wrap(&s.blurb, 394, 14)? {
                    lines.push(Line::Note(line));
                }
            }
        }
        for (i, g) in s.groups.iter().enumerate() {
            lines.push(Line::Header(i, &g.title));
            if !p.tools.expanded.contains(&i) {
                continue;
            }
            if s.id == "shop" {
                lines.extend(DATA.levels.iter().map(Line::Level));
            }
            for r in &g.rows {
                let icons: Vec<_> = r
                    .icons
                    .iter()
                    .filter(|id| asset(p, id).is_some())
                    .map(String::as_str)
                    .collect();
                if !icons.is_empty() {
                    lines.push(Line::Icons(icons));
                }
                let width = if r.value.is_empty() {
                    396
                } else if r.value.len() > 12 {
                    204
                } else {
                    291
                };
                let parts = self.wrap(&r.label, width, 14)?;
                for (j, pair) in parts.chunks(2).enumerate() {
                    lines.push(Line::Payout(
                        pair.join("\n"),
                        if j == 0 { &r.value } else { "" },
                    ));
                }
            }
        }
        lines.push(Line::Note(s.sources.clone()));
        let mut heights = Vec::new();
        for line in &lines {
            heights.push(match line {
                Line::Note(_) => 25,
                Line::Header(..) => 42,
                Line::Icons(_) => 32,
                Line::Payout(text, _) if text.contains('\n') => 46,
                _ => 38,
            });
        }
        let mut left = self.height - top - 8;
        let mut visible = 0;
        for h in heights.iter().rev() {
            if left < *h {
                break;
            }
            visible += 1;
            left -= h;
        }
        let start = self.scroll_start(top, lines.len(), visible);
        let mut y = top;
        for (line, h) in lines.into_iter().zip(heights).skip(start) {
            if y + h > self.height - 8 {
                break;
            }
            let b = [2, y, 416, h];
            match line {
                Line::Note(text) => self.label([13, y, 396, h], &text, 14, MUTED, false)?,
                Line::Header(i, title) => {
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
                        [390, y + 12, 18, 18],
                        if on { Glyph::Down } else { Glyph::Next },
                        MUTED,
                    )?;
                }
                Line::Payout(text, value) => {
                    let w = if value.is_empty() {
                        0
                    } else if value.len() > 12 {
                        189
                    } else {
                        100
                    };
                    for (i, line) in text.lines().enumerate() {
                        let line_h = if h == 46 { 20 } else { h };
                        self.label(
                            [
                                13,
                                y + i as i32 * 20 + if h == 46 { 3 } else { 0 },
                                400 - w,
                                line_h,
                            ],
                            line,
                            14,
                            INK,
                            false,
                        )?;
                    }
                    if w > 0 {
                        self.label([413 - w, y, w, h], value, 13, INK, true)?;
                    }
                    self.fill([13, y + h - 1, 400, 1], LINE)?;
                }
                Line::Icons(ids) => {
                    for (j, id) in ids.into_iter().take(12).enumerate() {
                        let b = [13 + 32 * j as i32, y + 3, 26, 26];
                        self.hit(b, Detail(id.into()));
                        self.icon(b, id)?;
                    }
                }
                Line::Level(level) => self.level_row(y, h, level, false)?,
            }
            y += h;
        }
        Ok(())
    }

    fn tier_odds(&mut self, top: i32) -> Result<(), String> {
        let [a, b] = self.panel.tools.tiers;
        let second = &DATA.odds[a].next;
        for (i, opts) in [&DATA.odds, second, &second[b].next]
            .into_iter()
            .enumerate()
        {
            let y = top + i as i32 * 44;
            self.label([13, y, 43, 36], ["2-1", "3-2", "4-2"][i], 14, MUTED, false)?;
            let pitch = 360 / opts.len() as i32;
            for (j, o) in opts.iter().enumerate() {
                let b = [56 + j as i32 * pitch, y, pitch - 4, 36];
                let text = format!("{}  {}%", o.tier, o.percent);
                if i == 2 {
                    self.label(b, &text, 14, INK, true)?;
                } else {
                    self.button(
                        b,
                        &text,
                        Tool(Edit::Odds(i, j)),
                        self.panel.tools.tiers[i] == j,
                    )?;
                }
            }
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
        self.label(
            [13, y, 78, h],
            &format!("Lv. {}", r.level),
            14,
            if on { SAGE } else { INK },
            false,
        )?;
        for (i, n) in r.odds.iter().enumerate() {
            self.label(
                [106 + i as i32 * 64, y, 51, h],
                &format!("{}%", n.unwrap_or(0)),
                14,
                [0xff9ba3ad, 0xff3cc47c, 0xff3a8ff0, 0xffca65ed, 0xfff5c04a][i],
                true,
            )?;
        }
        Ok(())
    }

    fn rolls(&mut self) -> Result<(), String> {
        let p = self.panel;
        let state = &p.tools;
        let Some(unit) = p
            .units
            .iter()
            .find(|u| Some(&u.api_name) == state.unit.as_ref())
            .or_else(|| p.units.first())
        else {
            self.label([13, 96, 226, 38], "No units planned", 14, MUTED, false)?;
            if p.settings.team_planner {
                self.button([250, 96, 163, 36], "Plan team", Open(Tab::Plan), false)?;
            }
            return Ok(());
        };
        let id = &unit.api_name;
        let cost = p
            .catalog
            .as_ref()
            .and_then(|c| c.assets.champion_costs.get(id))
            .copied()
            .unwrap_or_default() as usize;
        self.icon([13, 96, 30, 30], id)?;
        self.label([53, 96, 260, 30], name(p, id), 16, INK, false)?;
        self.label([318, 96, 94, 30], &format!("{cost} gold"), 14, MUTED, true)?;
        let cols = if p.units.len() > 10 { 14 } else { 10 };
        let pitch = 400 / cols;
        for (i, u) in p.units.iter().enumerate() {
            let b = [
                13 + i as i32 % cols * pitch,
                136 + i as i32 / cols * pitch,
                pitch - 4,
                pitch - 4,
            ];
            let hot = self.hit(b, Tool(Edit::Unit(u.api_name.clone())));
            if hot || u.api_name == *id {
                self.slab(inset(b, -2), 4, SAGE, None)?;
            }
            self.icon(b, &u.api_name)?;
        }
        let y = 144 + p.units.len().div_ceil(cols as usize) as i32 * pitch;
        let Some(pool) = DATA
            .pools
            .iter()
            .find(|r| r.cost == cost && (1..=5).contains(&cost))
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
            ("Level", 10),
            ("Copies held", pool.copies),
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
        let y = y + 68;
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
        let pitch = ((self.height - y - 6) / 8).min(36);
        for (j, r) in DATA.levels[2..10].iter().enumerate() {
            self.level_row(y + j as i32 * pitch, pitch, r, true)?;
        }
        Ok(())
    }
}
