use super::*;
use stats::{Edit, Entry, Verdict, View};

pub(super) fn count(n: u64) -> String {
    if n < 1000 {
        n.to_string()
    } else {
        format!("{},{:03}", count(n / 1000), n % 1000)
    }
}

impl Canvas<'_> {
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
        let hot = self.hit([13, 96, 48, 48], Explore(Edit::Pick(true)));
        let edge = if hot || s.picker == Some(true) { SAGE } else { self.cost(&q.unit) };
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
            self.button([x, 102, 92, 36], "+ Add item", Explore(Edit::Pick(false)), s.picker == Some(false))?;
        }
        let mut y = 152;
        for (i, (id, _, exclude)) in q.conditions.iter().enumerate() {
            let b = [13 + 203 * (i % 2) as i32, y, 197, 28];
            self.button(
                b,
                &format!(
                    "{} {} ×",
                    if *exclude { "Without" } else { "With" },
                    name(p, id)
                ),
                Explore(Edit::Clear(i)),
                false,
            )?;
            if i % 2 == 1 || i + 1 == q.conditions.len() {
                y += 32;
            }
        }
        if let Some(unit) = s.picker {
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
        if let Some(r) = report {
            self.pane([2, y, 422, 58], 0, RAIL, None)?;
            for (x, title, value) in [
                (12, "Games", count(r.games)),
                (123, "Avg place", if r.games > 0 { format!("{:.2}", r.avg) } else { "–".into() }),
            ] {
                self.label([x, y + 4, 102, 18], title, 12, MUTED, false)?;
                self.label([x, y + 21, 102, 31], &value, 21, INK, false)?;
            }
            let rank = if r.adjusted { "Other ranks" } else { "Diamond+" };
            let patch = if r.patch.is_empty() { String::new() } else { format!("   ·   {}", r.patch) };
            self.label([222, y + 6, 190, 22], &format!("{rank}   ·   3 days{patch}"), 12, MUTED, true)?;
            let text = if r.stale { "3-item builds   ·   Cached" } else { "3-item builds" };
            self.label([222, y + 28, 190, 22], text, 12, if r.stale { GOLD } else { MUTED }, true)?;
            y += 68;
        }
        for (i, (v, title)) in [
            (View::Items, "Items"),
            (View::Builds, "Builds"),
            (View::Units, "Units"),
        ]
        .into_iter()
        .enumerate()
        {
            let b = [13 + 56 * i as i32, y, 56, 32];
            if q.items.len() == 3 && v != View::Units {
                self.label(b, title, 13, MUTED, true)?;
            } else {
                self.button(b, title, Explore(Edit::View(v)), q.view == v)?;
            }
        }
        self.search(y, 222)?;
        y += 44;
        let Some(r) = report else {
            return self.stats_status(y);
        };
        let mut list = Vec::new();
        let mut group = None;
        for row in &r.rows {
            let assets = if q.view == View::Units {
                &c.assets.champions
            } else {
                &c.assets.items
            };
            if !row.ids.iter().all(|id| assets.contains_key(id))
                || !row
                    .ids
                    .iter()
                    .any(|id| matches_query(name(p, id), &p.query))
            {
                continue;
            }
            if group != Some(row.verdict) {
                list.push((row, true));
                group = Some(row.verdict);
            }
            list.push((row, false));
        }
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
            self.label([x, y, w, 31], title, 12, MUTED, true)?;
        }
        y += 31;
        let visible = ((self.height - y - 5) / 38) as usize;
        let start = self.scroll_start(y, list.len(), visible);
        for (index, (row, header)) in list.into_iter().skip(start).take(visible).enumerate() {
            let (title, color) = match row.verdict {
                Verdict::Better => ("Better", 0xff52d7c1),
                Verdict::Even => ("No clear difference", INK),
                Verdict::Worse => ("Worse", 0xffff8078),
                Verdict::Thin => ("Small samples", MUTED),
            };
            if header {
                self.pane([2, y, 416, 38], 0, RAISED, None)?;
                self.label([13, y, 400, 38], title, 13, MUTED, false)?;
            } else {
                if index == 0 {
                    self.label([13, y - 31, 145, 31], title, 13, MUTED, false)?;
                }
                self.stat_row(y, row, color)?;
            }
            y += 38;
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
        }
        if ids.len() == 1 {
            let title = match row.copy {
                2 => format!("2nd {}", name(p, id)),
                3 => format!("3rd {}", name(p, id)),
                _ => name(p, id).to_owned(),
            };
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
                    if unit { self.cost(id) } else { INK },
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
        self.label([160, y, 46, 38], &format!("{:.2}", row.avg), 14, INK, true)?;
        self.label(
            [206, y, 58, 38],
            &row.rest.map_or("–".into(), |v| format!("{v:.2}")),
            14,
            MUTED,
            true,
        )?;
        if row.verdict != Verdict::Thin {
            self.label(
                [264, y, 73, 38],
                &row.change.map_or("–".into(), |v| format!("{v:+.2}")),
                17,
                color,
                true,
            )?;
        }
        self.label([337, y, 52, 38], &count(row.games), 13, INK, true)
    }
}
