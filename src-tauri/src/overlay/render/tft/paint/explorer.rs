use super::*;
use stats::{Edit, Entry, Picker, Rank, Verdict, View};

pub(super) fn count(n: u64) -> String {
    if n < 1000 {
        n.to_string()
    } else {
        format!("{},{:03}", count(n / 1000), n % 1000)
    }
}

impl Canvas<'_> {
    fn chip_button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a);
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
        self.label(b, t, 12, if on { SAGE } else { INK }, true)
    }

    pub(super) fn explorer(&mut self) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        if q.unit.is_empty() {
            return self.pick_unit();
        }
        if !s.history.is_empty() {
            self.button([244, 49, 60, 32], "Undo", Explore(Edit::Undo), false)?;
        }
        self.button([310, 49, 64, 32], "Reset", Explore(Edit::Reset), false)?;
        let Some(c) = &p.catalog else {
            return self.empty(130);
        };
        let hot = self.hit([13, 96, 48, 48], Explore(Edit::Pick(Picker::Unit)));
        let edge = if hot || s.picker == Some(Picker::Unit) {
            SAGE
        } else {
            self.cost(&q.unit)
        };
        self.slab([11, 94, 52, 52], 5, edge, None)?;
        self.icon([13, 96, 48, 48], &q.unit)?;
        self.label([71, 94, 159, 24], name(p, &q.unit), 16, self.cost(&q.unit), false)?;
        for n in 1..=3 {
            let b = [69 + (n - 1) * 35, 120, 31, 24];
            self.button(b, "", Explore(Edit::Stars(n as u8)), q.stars == n as u8)?;
            self.label([b[0] + 3, 120, 12, 24], &n.to_string(), 13, INK, true)?;
            self.glyph([b[0] + 15, 126, 12, 12], Glyph::Star, GOLD)?;
        }
        let add = q.items.len() < 3;
        let mut x = 413 - q.items.len() as i32 * 42 - if add { 92 } else { 0 };
        for (i, id) in q.items.iter().enumerate() {
            let b = [x, 102, 36, 36];
            self.hit(b, Explore(Edit::Remove(i)));
            self.icon(b, id)?;
            x += 42;
        }
        if add {
            self.button(
                [x, 102, 92, 36],
                "+ Add item",
                Explore(Edit::Pick(Picker::Item)),
                s.picker == Some(Picker::Item),
            )?;
        }
        let mut y = 152;
        let included: Vec<_> = q
            .conditions
            .iter()
            .enumerate()
            .filter(|(_, (_, _, exclude))| !*exclude)
            .collect();
        for (k, &(i, (id, is_unit, _))) in included.iter().enumerate() {
            let b = [13 + 203 * (k % 2) as i32, y, 197, 26];
            let hot = self.hit(b, Explore(Edit::Clear(i)));
            self.pane(b, 4, if hot { HOVER } else { RAISED }, Some(LINE))?;
            self.icon([b[0] + 5, b[1] + 4, 18, 18], id)?;
            self.label(
                [b[0] + 28, b[1], 146, 26],
                &format!("With {}", name(p, id)),
                12,
                if *is_unit { self.cost(id) } else { INK },
                false,
            )?;
            self.glyph(
                [b[0] + 178, b[1] + 7, 12, 12],
                Glyph::Cross,
                if hot { SAGE } else { MUTED },
            )?;
            if k % 2 == 1 || k + 1 == included.len() {
                y += 30;
            }
        }
        let excluded: Vec<_> = q
            .conditions
            .iter()
            .enumerate()
            .filter(|(_, (_, _, exclude))| *exclude)
            .collect();
        if !excluded.is_empty() {
            let h = 26 + excluded.len() as i32 * 28;
            self.pane([13, y, 400, h], 6, RAISED, Some(LINE))?;
            self.label([22, y + 1, 280, 24], "Exclude", 12, MUTED, false)?;
            let clear_box = [342, y + 2, 66, 22];
            let clear_hot = self.hit(clear_box, Explore(Edit::ClearExclusions));
            if clear_hot {
                self.pane(clear_box, 4, HOVER, None)?;
            }
            self.label(
                clear_box,
                "Clear all",
                12,
                if clear_hot { SAGE } else { MUTED },
                true,
            )?;
            for (k, &(i, (id, is_unit, _))) in excluded.iter().enumerate() {
                let row_y = y + 26 + k as i32 * 28;
                self.fill([14, row_y, 398, 1], LINE)?;
                self.icon([21, row_y + 4, 20, 20], id)?;
                self.label(
                    [49, row_y + 1, 328, 26],
                    name(p, id),
                    13,
                    if *is_unit { self.cost(id) } else { INK },
                    false,
                )?;
                let rm = [384, row_y + 3, 22, 22];
                let rm_hot = self.hit(rm, Explore(Edit::Clear(i)));
                if rm_hot {
                    self.pane(rm, 4, HOVER, None)?;
                }
                self.glyph(inset(rm, 5), Glyph::Cross, if rm_hot { SAGE } else { MUTED })?;
            }
            y += h + 8;
        }
        if matches!(s.picker, Some(Picker::Unit | Picker::Item)) {
            let unit = s.picker == Some(Picker::Unit);
            self.action([13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
            self.search(y, 358)?;
            y += 40;
            let mut list: Vec<_> = if unit {
                c.assets
                    .champion_costs
                    .iter()
                    .filter_map(|(id, &cost)| {
                        (cost > 0 || c.champion_traits.get(id).is_some_and(|t| !t.is_empty()))
                            .then_some(id)
                    })
                    .collect()
            } else {
                c.assets
                    .items
                    .keys()
                    .filter(|id| !id.starts_with("DA_Component_"))
                    .collect()
            };
            list.retain(|id| matches_query(name(p, id), &p.query));
            list.sort_by_key(|id| name(p, id));
            if list.is_empty() {
                return self.label([13, y, 400, 40], "No matches", 14, MUTED, false);
            }
            let visible = ((self.height - y - 6) / 38) as usize;
            let start = self.scroll_start(y, list.len(), visible);
            for id in list.into_iter().skip(start).take(visible) {
                let edit = if unit {
                    Edit::Unit(id.clone(), 2)
                } else {
                    Edit::Add(vec![id.clone()])
                };
                if self.hit([12, y, 400, 38], Explore(edit)) {
                    self.pane([12, y, 400, 38], 4, HOVER, None)?;
                }
                self.icon([14, y + 5, 28, 28], id)?;
                let color = if unit { self.cost(id) } else { INK };
                self.label([52, y, 355, 38], name(p, id), 14, color, false)?;
                y += 38;
            }
            return Ok(());
        }
        let report = s.result.as_ref().and_then(|r| r.as_ref().ok());
        self.pane([2, y, 422, 58], 0, RAIL, None)?;
        let games_text = report.map_or("–".into(), |r| count(r.games));
        let (avg_text, avg_color) = match report {
            Some(r) if r.games > 0 => (format!("{:.2}", r.avg), stats::place_color(r.avg)),
            _ => ("–".into(), MUTED),
        };
        self.label([12, y + 4, 94, 18], "Games", 12, MUTED, false)?;
        self.label([12, y + 21, 94, 31], &games_text, 21, INK, false)?;
        self.label([112, y + 4, 94, 18], "Avg place", 12, MUTED, false)?;
        self.label([112, y + 21, 94, 31], &avg_text, 21, avg_color, false)?;

        let filter_open = s.picker == Some(Picker::Filter);
        let filter_box = [212, y + 5, 201, 26];
        let filter_hot = self.hit(filter_box, Explore(Edit::Pick(Picker::Filter)));
        self.pane(
            filter_box,
            4,
            if filter_hot {
                HOVER
            } else if filter_open {
                WELL
            } else {
                BASE
            },
            Some(if filter_open { SAGE } else { LINE }),
        )?;
        if filter_open {
            self.fill(
                [filter_box[0] + 1, filter_box[1] + filter_box[3] - 2, filter_box[2] - 2, 2],
                SAGE,
            )?;
        }
        let days_label = if q.days == 1 { "1 day".into() } else { format!("{} days", q.days) };
        self.label(
            [filter_box[0] + 8, filter_box[1], 172, filter_box[3]],
            &format!("{}  ·  {}", q.rank.label(), days_label),
            12,
            if filter_open { SAGE } else { INK },
            false,
        )?;
        self.glyph(
            [filter_box[0] + 182, filter_box[1] + 6, 14, 14],
            if filter_open { Glyph::Up } else { Glyph::Down },
            if filter_open { SAGE } else { MUTED },
        )?;

        let (note, note_color) = match report {
            Some(r) if r.ranks_used.is_some() => (
                format!("Used {}", stats::format_ranks_used(r.ranks_used.as_deref().unwrap_or_default())),
                GOLD,
            ),
            Some(r) if r.stale => {
                let text = if r.patch.is_empty() {
                    "Cached".into()
                } else {
                    format!("Patch {}  ·  Cached", r.patch)
                };
                (text, GOLD)
            }
            Some(r) => {
                let text = if r.patch.is_empty() {
                    "3-item builds".into()
                } else {
                    format!("Patch {}  ·  3-item builds", r.patch)
                };
                (text, MUTED)
            }
            None => ("3-item builds".into(), MUTED),
        };
        self.label([214, y + 34, 199, 20], &note, 12, note_color, false)?;
        y += 64;

        if filter_open {
            self.pane([13, y, 400, 126], 6, RAISED, Some(LINE))?;
            self.label([21, y + 5, 100, 20], "Rank", 12, MUTED, false)?;
            let done_box = [364, y + 4, 42, 20];
            let done_hot = self.hit(done_box, Explore(Edit::Pick(Picker::Filter)));
            self.label(done_box, "Done", 12, if done_hot { SAGE } else { MUTED }, true)?;
            for (i, rank) in Rank::ALL[..4].iter().copied().enumerate() {
                let b = [21 + i as i32 * 97, y + 28, 93, 26];
                self.chip_button(b, rank.label(), Explore(Edit::Rank(rank)), q.rank == rank)?;
            }
            for (i, rank) in Rank::ALL[4..].iter().copied().enumerate() {
                let b = [21 + i as i32 * 129, y + 58, 125, 26];
                self.chip_button(b, rank.label(), Explore(Edit::Rank(rank)), q.rank == rank)?;
            }
            self.label([21, y + 92, 62, 26], "Sample", 12, MUTED, false)?;
            for (i, days) in stats::DAYS.iter().copied().enumerate() {
                let b = [87 + i as i32 * 107, y + 92, 103, 26];
                let text = if days == 1 { "1 day".into() } else { format!("{days} days") };
                self.chip_button(b, &text, Explore(Edit::Days(days)), q.days == days)?;
            }
            y += 134;
        }

        for (i, (v, title)) in [
            (View::Items, "Items"),
            (View::Builds, "Builds"),
            (View::Units, "Units"),
            (View::Teams, "Teams"),
        ]
        .into_iter()
        .enumerate()
        {
            let b = [13 + 52 * i as i32, y, 52, 32];
            if q.items.len() == 3 && matches!(v, View::Items | View::Builds) {
                self.label(b, title, 13, MUTED, true)?;
            } else {
                let hot = self.hit(b, Explore(Edit::View(v)));
                let on = q.view == v;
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
                self.label(b, title, 13, if on { SAGE } else { INK }, true)?;
            }
        }
        self.search(y, 184)?;
        y += 40;

        if q.view == View::Teams {
            return self.explorer_teams(y);
        }

        let Some(r) = report else {
            return self.stats_status(y);
        };
        let list: Vec<_> = r
            .rows
            .iter()
            .filter(|row| {
                let assets = if q.view == View::Units {
                    &c.assets.champions
                } else {
                    &c.assets.items
                };
                row.ids.iter().all(|id| assets.contains_key(id))
                    && row
                        .ids
                        .iter()
                        .any(|id| matches_query(name(p, id), &p.query))
            })
            .collect();
        if list.is_empty() {
            return self.label(
                [13, y, 400, 44],
                if r.games == 0 {
                    "No games for this question"
                } else {
                    "No matching results"
                },
                14,
                MUTED,
                false,
            );
        }
        for (x, w, title) in [
            (160, 46, "With"),
            (206, 58, "Without"),
            (264, 73, "Change"),
            (337, 52, "Games"),
        ] {
            self.label([x, y, w, 28], title, 12, MUTED, true)?;
        }
        y += 28;
        let visible = ((self.height - y - 5) / 38).max(1) as usize;
        let start = self.scroll_start(y, list.len(), visible);
        for row in list.into_iter().skip(start).take(visible) {
            let color = match row.verdict {
                Verdict::Better => stats::BETTER_COLOR,
                Verdict::Even => INK,
                Verdict::Worse => stats::WORSE_COLOR,
                Verdict::Thin => stats::dim_color(MUTED),
            };
            self.stat_row(y, row, color)?;
            y += 38;
        }
        Ok(())
    }

    fn explorer_teams(&mut self, mut y: i32) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        let teams = stats::unit_teams(&p.comps, &q.unit, &p.query, |id| name(p, id));
        if teams.is_empty() {
            let msg = if !p.comps_loaded {
                "Loading comps…"
            } else if !p.query.is_empty() {
                "No matching teams"
            } else {
                "No guide teams include this unit"
            };
            return self.label([13, y, 400, 44], msg, 14, MUTED, false);
        }
        let row_h = 84;
        let visible = ((self.height - y - 5) / row_h).max(1) as usize;
        let start = self.scroll_start(y, teams.len(), visible);
        for comp in teams.into_iter().skip(start).take(visible) {
            let b = [2, y, 422, row_h];
            let hot = self.hit(b, Pin(comp.id.clone()));
            let pinned = p.pin.as_ref() == Some(&comp.id);
            if pinned || hot {
                self.pane(b, 0, if hot { HOVER } else { WELL }, None)?;
                self.fill([2, y, 2, row_h], SAGE)?;
            }
            self.fill([13, y, 400, 1], LINE)?;
            let mut name_x = 13;
            if let Some(tier) = comp.tier.as_deref() {
                self.text([13, y + 5, 24, 20], tier, 14, true, reference::tone(tier), false)?;
                name_x = 39;
            }
            self.text(
                [name_x, y + 5, 294 - name_x, 20],
                &comp.name,
                14,
                true,
                if pinned { SAGE } else { INK },
                false,
            )?;
            self.label([300, y + 5, 113, 20], source(comp.source), 12, MUTED, true)?;

            let mut units: Vec<_> = comp.units.iter().collect();
            units.sort_by_key(|u| {
                let cost = p
                    .catalog
                    .as_ref()
                    .and_then(|c| c.assets.champion_costs.get(&u.api_name))
                    .copied()
                    .unwrap_or_default();
                std::cmp::Reverse((
                    u.api_name == q.unit,
                    Some(&u.api_name) == comp.main_champion.as_ref(),
                    u.items.len(),
                    cost,
                ))
            });
            for (idx, u) in units.into_iter().take(9).enumerate() {
                let ux = 13 + idx as i32 * 44;
                let uy = y + 36;
                if u.stars == Some(3) {
                    for s in 0..3 {
                        self.glyph([ux + 3 + s * 9, uy - 9, 8, 8], Glyph::Star, GOLD)?;
                    }
                }
                let frame = [ux, uy, 34, 34];
                let edge = if u.api_name == q.unit {
                    SAGE
                } else {
                    self.cost(&u.api_name)
                };
                self.slab(frame, 4, edge, None)?;
                self.icon(inset(frame, 2), &u.api_name)?;
                for (k, item) in u.items.iter().take(3).enumerate() {
                    let slot = [ux + 1 + k as i32 * 11, uy + 24, 11, 11];
                    self.fill(inset(slot, -1), RAIL)?;
                    self.icon(slot, item)?;
                }
            }
            y += row_h;
        }
        Ok(())
    }

    pub(super) fn stats_status(&mut self, y: i32) -> Result<(), String> {
        use crate::tft::explorer::Failure;
        let msg = match &self.panel.stats.result {
            Some(Err(Failure::Offline)) => "MetaTFT is offline or timed out",
            Some(Err(Failure::Refused)) => "MetaTFT refused this request",
            Some(Err(_)) => "Could not read matching samples",
            _ => return self.label([13, y, 400, 40], "Loading MetaTFT data…", 14, MUTED, false),
        };
        self.label([13, y, 310, 40], msg, 14, MUTED, false)?;
        self.button([337, y + 4, 76, 32], "Retry", Explore(Edit::Retry), false)
    }

    fn stat_row(&mut self, y: i32, row: &Entry, color: u32) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        let id = &row.ids[0];
        let unit = q.view == View::Units;
        let thin = row.verdict == Verdict::Thin;
        let can_filter = q.conditions.len() < 6;
        let edit = if unit {
            Edit::Condition(id.clone(), false)
        } else {
            Edit::Add(row.ids.clone())
        };
        if (!unit || can_filter) && self.hit([10, y, 378, 38], Explore(edit)) {
            self.pane([10, y, 378, 38], 3, HOVER, None)?;
        }
        self.fill([13, y + 37, 400, 1], LINE)?;
        let mut ids = row.ids.clone();
        if q.view == View::Builds && q.items.len() == 1 {
            ids.insert(0, q.items[0].clone());
        }
        for (i, item) in ids.iter().enumerate() {
            let b = [13 + i as i32 * 30, y + 7, 24, 24];
            if ids.len() > 1 {
                self.hit(b, BuildItem(item.clone(), row.ids.clone()));
            }
            self.icon(b, item)?;
            if thin {
                self.slab(b, 3, 0x660b0b0d, None)?;
            }
        }
        if ids.len() == 1 {
            let title = match row.copy {
                2 => format!("2nd {}", name(p, id)),
                3 => format!("3rd {}", name(p, id)),
                _ => name(p, id).to_owned(),
            };
            let base_color = if unit { self.cost(id) } else { INK };
            let text_color = if thin { stats::dim_color(base_color) } else { base_color };
            let lines = self.wrap(&title, 116, 12)?;
            for (i, line) in lines.iter().take(2).enumerate() {
                self.label(
                    [
                        43,
                        y + if lines.len() == 1 {
                            0
                        } else {
                            3 + 16 * i as i32
                        },
                        116,
                        if lines.len() == 1 { 38 } else { 16 },
                    ],
                    line,
                    12,
                    text_color,
                    false,
                )?;
            }
            if can_filter {
                let b = [389, y + 4, 24, 30];
                let hot = self.hit(b, Explore(Edit::Condition(id.clone(), true)));
                self.pane(b, 4, if hot { HOVER } else { RAISED }, None)?;
                self.glyph([392, y + 10, 18, 18], Glyph::Exclude, MUTED)?;
            }
        }
        let avg_color = if thin {
            stats::dim_color(stats::place_color(row.avg))
        } else {
            stats::place_color(row.avg)
        };
        let rest_color = row.rest.map_or(
            if thin { stats::dim_color(MUTED) } else { MUTED },
            |v| {
                if thin {
                    stats::dim_color(stats::place_color(v))
                } else {
                    stats::place_color(v)
                }
            },
        );
        self.label([160, y, 46, 38], &format!("{:.2}", row.avg), 14, avg_color, true)?;
        self.label(
            [206, y, 58, 38],
            &row.rest.map_or("–".into(), |v| format!("{v:.2}")),
            14,
            rest_color,
            true,
        )?;
        if !thin {
            self.label(
                [264, y, 73, 38],
                &row.change.map_or("–".into(), |v| format!("{v:+.2}")),
                17,
                color,
                true,
            )?;
        }
        self.label(
            [337, y, 52, 38],
            &count(row.games),
            13,
            if thin { stats::dim_color(INK) } else { INK },
            true,
        )
    }
}
