use super::*;

fn fit<'a>(held: &[String], parts: impl Iterator<Item = &'a String>) -> usize {
    let mut needed: Vec<_> = parts.collect();
    held.iter()
        .filter(|part| {
            let Some(index) = needed.iter().position(|id| id == part) else {
                return false;
            };
            needed.swap_remove(index);
            true
        })
        .count()
}

impl Canvas<'_> {
    pub(super) fn quick_builds(&mut self) -> Result<(), String> {
        let p = self.panel;
        let (Some(q), Some(c)) = (&p.quick, &p.catalog) else {
            return self.empty(130);
        };
        let Some(unit) = q.primary_unit() else {
            return self.pick_unit();
        };
        let report = p.stats.result.as_ref().and_then(|r| r.as_ref().ok());
        self.hit([13, 96, 44, 44], Detail(unit.id.clone()));
        self.cost_slot([13, 96, 44, 44], &unit.id)?;
        self.label([65, 96, if report.is_some_and(|r| r.stale) { 130 } else { 190 }, 22], name(p, &unit.id), 16, self.cost(&unit.id), false)?;
        let traits = self.trait_labels(&unit.id, 240)?;
        let compact = traits.iter().map(|(_, w)| w+4).sum::<i32>() > 244;
        let mut x = 65;
        for (key, w) in traits {
            let w = if compact { 22 } else { w };
            let b = [x,120,w,21];
            let hot = self.hit(b, Detail(key.to_owned()));
            self.trait_chip(b, key, if compact { "" } else { name(p,key) }, planner::metal(3).1, hot)?;
            x += w+4;
        }
        let stars = unit.stars.unwrap_or(2);
        self.hit([265,96,44,21], QuickStars);
        self.badge([265,96,44,21], &stars.to_string(), Some(Glyph::Star), GOLD)?;
        if let Some(r) = report {
            let rank = r.ranks_used.as_deref().map(stats::format_ranks_used)
                .unwrap_or_else(|| q.rank.label().to_owned());
            self.badge([311,96,103,21], &rank, Some(Glyph::Crest),
                if r.ranks_used.is_some() { GOLD } else { q.rank.accent() })?;
            if !r.patch.is_empty() {
                self.badge([311,120,103,21], &format!("Patch {}", r.patch), None, MUTED)?;
            }
            if r.stale { self.badge([201,96,60,21], "Cached", None, GOLD)?; }
        }
        self.fill([2, 146, 422, 1], LINE)?;
        self.label([13, 148, 48, 36], "Held", 13, MUTED, false)?;
        for (i, id) in p.held.iter().enumerate() {
            let b = [63 + i as i32 * 33, 153, 26, 26];
            self.hit(inset(b, -3), Unhold(Some(i)));
            self.icon(b, id)?;
        }
        self.button([358, 153, 55, 26], "Clear", Unhold(None), false)?;
        self.pane([2, 188, 422, 44], 0, RAIL, None)?;
        for (i, id) in reference::components(c).iter().enumerate() {
            let b = [18 + i as i32 * 40, 195, 30, 30];
            if self.hit(inset(b, -4), Hold(id.clone())) {
                self.slab(inset(b, -2), 4, SAGE, None)?;
            }
            self.icon(b, id)?;
        }
        for (x, w, title) in [
            (13, 192, "Items"),
            (218, 60, "Fit"),
            (278, 77, "Avg place"),
            (355, 58, "Games"),
        ] {
            self.label([x, 232, w, 28], title, 12, MUTED, x != 13)?;
        }
        let pitch = ((self.height - 394) / 4).clamp(28, 44);
        if let Some(report) = report {
            let items = &c.assets.items;
            let mut rows: Vec<_> = report
                .rows
                .iter()
                .filter(|r| r.ids.iter().all(|id| items.contains_key(id)))
                .map(|r| {
                    (
                        fit(&p.held, r.ids.iter().flat_map(|id| &items[id].composition)),
                        r,
                    )
                })
                .collect();
            rows.sort_by(|(a, x), (b, y)| b.cmp(a)
                .then_with(|| x.avg.total_cmp(&y.avg))
                .then_with(|| y.games.cmp(&x.games)));
            if rows.is_empty() {
                self.label(
                    [13, 275, 400, 40],
                    "No builds for this unit",
                    14,
                    MUTED,
                    false,
                )?;
            }
            for (i, (score, row)) in rows.into_iter().take(4).enumerate() {
                let y = 260 + i as i32 * pitch;
                self.fill([13, y, 400, 1], LINE)?;
                let size = 30.min(pitch - 4);
                for (j, id) in row.ids.iter().enumerate() {
                    let b = [13 + j as i32 * 38, y + (pitch - size) / 2, size, size];
                    self.hit(b, Detail(id.clone()));
                    self.icon(b, id)?;
                }
                let score = if p.held.is_empty() {
                    "–".into()
                } else {
                    format!("{score}/{}", p.held.len())
                };
                self.label([218, y, 60, pitch], &score, 16, if p.held.is_empty() { MUTED } else { SAGE }, true)?;
                self.label(
                    [278, y, 77, pitch],
                    &format!("{:.2}", row.avg),
                    16,
                    stats::place_color(row.avg),
                    true,
                )?;
                self.label(
                    [355, y, 58, pitch],
                    &explorer::count(row.games),
                    14,
                    INK,
                    true,
                )?;
            }
        } else {
            self.stats_status(275)?;
        }
        self.roster(268 + pitch * 4, Some(&unit.id))
    }
}

#[test]
fn each_held_component_counts_once() {
    let parts = ["bow".into(), "rod".into(), "rod".into(), "tear".into()];
    assert_eq!(
        fit(&["bow".into(), "bow".into(), "rod".into()], parts.iter()),
        2
    );
    assert_eq!(fit(&["rod".into(), "rod".into()], parts.iter()), 2);
    assert_eq!(fit(&[], parts.iter()), 0);
}
