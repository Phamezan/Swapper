use super::*;

impl Canvas<'_> {
    pub(super) fn dock(&mut self) -> Result<(), String> {
        let p = self.panel;
        let width = p.width();
        let b = [1, 1, width - 2, self.height - 2];
        self.pane(b, 8, 0xff101119, Some(0xff50606b))?;
        self.pane([2, 2, width - 4, 41], 7, BASE, None)?;
        self.pane([2, 34, width - 4, 10], 0, BASE, None)?;
        self.glyph([13, 13, 17, 17], Glyph::Brand, INK)?;
        self.text([36, 2, 106, 40], "Swapper", 15, true, INK, false)?;
        for (i, tab) in Tab::enabled(p.settings).enumerate() {
            let x = width - WIDTH + 149 + i as i32 * 46;
            let on = tab == p.tab;
            let hot = self.hit([x, 1, 46, 42], Open(tab));
            self.fill([x, 2, 1, 41], 0x18ffffff)?;
            if on {
                self.fill([x, 2, 46, 41], 0x20ffffff)?;
            } else if hot {
                self.pane([x, 2, 46, 41], 0, HOVER, None)?;
            }
            #[cfg(feature = "d2d")]
            if let Target::Gpu(g) = self.surface {
                g.feedback(self.rect([x, 2, 46, 41]), &Open(tab))?;
            }
            if on {
                #[cfg(feature = "d2d")]
                let x = match self.surface { Target::Gpu(g) => width - WIDTH + g.tab_x(), _ => x };
                self.fill([x, 1, 46, 2], INK)?;
            }
            let glyph = match tab {
                Tab::Plan => Glyph::Team,
                Tab::Comps => Glyph::Group,
                Tab::Items => Glyph::Bag,
                Tab::Augments => Glyph::Crystal,
                Tab::Explorer => Glyph::Chart,
                Tab::Tools => Glyph::Die,
            };
            self.glyph([x + 13, 12, 20, 20], glyph, if on { INK } else { MUTED })?;
        }
        self.fill([2, 43, width - 4, 1], LINE)?;
        Ok(())
    }

    pub(super) fn dock_hint(&self) -> Result<(), String> {
        let Some(([x, 1, w, _], Open(tab))) = self.focus.and_then(|i| self.hits.get(i))
            .or_else(|| self.hits.iter().find(|(_, a)| self.hover.as_ref() == Some(a))) else {
            return Ok(());
        };
        let width = if *tab == Tab::Explorer { 126 } else { 84 };
        let b = [(x + w / 2 - width / 2).min(self.panel.width() - width - 6), 46, width, 28];
        self.flush()?;
        self.popover(b, WELL, LINE)?;
        self.fill([b[0]+1, b[1], width-2, 2], SAGE)?;
        let number = Tab::enabled(self.panel.settings).position(|t| t == *tab).unwrap_or_default() + 1;
        self.label(b, &format!("{}  {number}", tab.title()), 13, INK, true)
    }

    pub(super) fn wash(&self, b: Box2, from: u32, to: u32, horizontal: bool) -> Result<(), String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            return g.gradient(self.rect(b), from, to, horizontal);
        }
        let _ = (to, horizontal);
        self.fill(b, from)
    }

    fn control(&mut self, b: Box2, a: Action) -> Result<bool, String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &a)?;
        }
        Ok(self.hit(b, a))
    }

    pub(super) fn choice(&mut self, b: Box2, label: &str, a: Action, on: bool, ink: u32) -> Result<(), String> {
        self.slab(b, 2, if on { SAGE } else { 0x09ffffff }, Some(0x24ffffff))?;
        self.control(b, a)?;
        self.text(b, label, 13, true, if on { RAIL } else { ink }, true)
    }

    pub(super) fn segment(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.control(b, a)?;
        if on {
            self.fill([b[0]+3, b[1]+b[3]-2, b[2]-6, 2], SAGE)?;
        }
        self.text(b, t, 13, on, if on { SAGE } else if hot { INK } else { MUTED }, true)
    }

    pub(super) fn switch_cell(&mut self, b: Box2, a: Action, on: bool) -> Result<(), String> {
        self.slab(b, 2, if on { 0x20ffffff } else { 0 }, Some(LINE))?;
        self.control(b, a)?;
        Ok(())
    }

    pub(super) fn filter_tab(&mut self, b: Box2, label: &str, a: Action, color: Option<u32>, on: bool) -> Result<(), String> {
        let hot = self.control(b, a)?;
        let line = if on { 2 } else { 1 };
        self.fill([b[0], b[1] + b[3] - line, b[2], line], if on { INK } else { LINE })?;
        let ink = color.unwrap_or(if hot || on { INK } else { MUTED });
        self.text(b, label, 13, on || color.is_some(), ink, true)
    }

    pub(super) fn filter_chip(&mut self, b: Box2, t: &str, a: Action, color: Option<u32>, on: bool) -> Result<(), String> {
        let fill = color.map_or(if on { 0x20ffffff } else { 0x10ffffff }, |c| {
            (c & 0xffffff) | if on { 0x47000000 } else { 0x28000000 }
        });
        self.slab(b, 3, fill, on.then_some(color.unwrap_or(0x66ffffff)))?;
        let hot = self.control(b, a)?;
        let ink = color.unwrap_or(if hot || on { INK } else { MUTED });
        self.text(b, t, 13, true, ink, true)
    }

    pub(super) fn action(&mut self, b: Box2, g: Glyph, a: Action) -> Result<(), String> {
        let hot = self.control(b, a)?;
        if hot {
            self.pane(b, 4, HOVER, None)?;
        }
        self.glyph(inset(b, 7), g, if hot { SAGE } else { INK })
    }
    pub(super) fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a.clone());
        self.pane(
            b,
            4,
            if hot {
                HOVER
            } else if on {
                WELL
            } else {
                BASE
            },
            Some(LINE),
        )?;
        if on {
            self.fill([b[0] + 1, b[1] + b[3] - 2, b[2] - 2, 2], SAGE)?;
        }
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            g.feedback(self.rect(b), &a)?;
        }
        self.label(b, t, if b[3] < 30 { 12 } else { 14 }, if on { SAGE } else { INK }, true)
    }
    pub(super) fn search(&mut self, y: i32, width: i32) -> Result<(), String> {
        self.search_at([self.panel.width() - width - 13, y, width, 32])
    }
    pub(super) fn search_at(&mut self, b: Box2) -> Result<(), String> {
        let p = self.panel;
        let [_, y, width, _] = b;
        let hot = self.hit(b, Search);
        let clear = (!p.query.is_empty() && width >= 96)
            .then_some([b[0] + width - 28, y + 4, 24, 24]);
        let clear_hot = clear.is_some_and(|box2| self.hit(box2, ClearSearch));
        self.pane(
            b,
            4,
            RAIL,
            Some(if hot || clear_hot || p.search { SAGE } else { LINE }),
        )?;
        self.glyph([b[0] + 7, y + 7, 18, 18], Glyph::Glass, MUTED)?;
        let hint = match p.tab {
            Tab::Plan => "Highlight unit or trait",
            Tab::Comps => "Find a comp, unit or trait",
            Tab::Items if p.quick.is_some() => "Find a unit",
            Tab::Items => "Find item",
            Tab::Explorer if p.stats.question.is_empty() => "Find a unit, trait or item",
            Tab::Explorer => match &p.stats.picker {
                Some(stats::Picker::Add) => "Find a unit, trait or item",
                Some(stats::Picker::ReplaceUnit(_)) => "Find champion",
                Some(stats::Picker::Item(_)) => "Find item",
                Some(stats::Picker::AssignItem(_)) => "Pick a unit",
                None | Some(stats::Picker::Filter) if p.stats.question.view == stats::View::Teams => {
                    "Find a team"
                }
                None | Some(stats::Picker::Filter) => "Find a result",
            },
            Tab::Tools => "Search tools",
            Tab::Augments => "Search augments",
        };
        let text_w = if clear.is_some() { width - 60 } else { width - 34 };
        let selected = p.search && p.search_selected && !p.query.is_empty() && !p.search_failed;
        if selected {
            let query_w = self
                .font()?
                .measure(&p.query, self.px(13), false)
                .map_err(|e| e.to_string())?;
            let sel_w = ((query_w / self.scale).ceil() as i32 + 4).clamp(6, text_w + 2);
            self.slab([b[0] + 28, y + 6, sel_w, 20], 3, 0x52c5e39e, None)?;
        }
        let text = if p.search_failed {
            "Keys unavailable".into()
        } else if selected {
            p.query.clone()
        } else if p.search {
            format!("{}|", p.query)
        } else if p.query.is_empty() {
            hint.into()
        } else {
            p.query.clone()
        };
        self.label(
            [b[0] + 30, y, text_w, 32],
            &text,
            13,
            if p.query.is_empty() && !p.search {
                MUTED
            } else {
                INK
            },
            false,
        )?;
        if let Some(cb) = clear {
            if clear_hot {
                self.slab(cb, 3, HOVER, None)?;
            }
            #[cfg(feature = "d2d")]
            if let Target::Gpu(g) = self.surface {
                g.feedback(self.rect(cb), &ClearSearch)?;
            }
            self.glyph(inset(cb, 6), Glyph::Cross, if clear_hot { SAGE } else { MUTED })?;
        }
        Ok(())
    }
}
