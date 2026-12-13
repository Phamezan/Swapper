use super::*;
use stats::{Edit, Entry, Picker, Rank, SearchHit, SearchKind, Verdict, View};

pub(super) fn count(n: u64) -> String {
    if n < 1000 {
        n.to_string()
    } else {
        format!("{},{:03}", count(n / 1000), n % 1000)
    }
}

impl Canvas<'_> {
    fn rank_crest(&self, b: Box2, rank: Rank, dimmed: bool) -> Result<(), String> {
        let loaded = rank
            .icon_key()
            .filter(|k| self.panel.icons.get(*k).is_some_and(Option::is_some));
        if let Some(key) = loaded {
            self.icon(b, key)?;
            if dimmed {
                self.slab(b, 3, 0x8c0c0c0f, None)?;
            }
            Ok(())
        } else {
            let tone = if dimmed {
                stats::dim_color(rank.accent())
            } else {
                rank.accent()
            };
            self.glyph(inset(b, 1), Glyph::Crest, tone)
        }
    }

    fn draw_search_hits(&mut self, y_start: i32, hits: &[SearchHit], empty_msg: &str) -> Result<(), String> {
        let p = self.panel;
        let q = &p.stats.question;
        if hits.is_empty() {
            return self.label([13, y_start, 400, 38], empty_msg, 14, TEXT_3, false);
        }
        let visible = ((self.height - y_start - 6) / 38).max(1) as usize;
        let start = self.scroll_start(y_start, hits.len(), visible);
        let mut y = y_start;
        for hit in hits.iter().skip(start).take(visible) {
            let edit = match hit.kind {
                SearchKind::Unit => Edit::AddUnit(
                    hit.id.clone(),
                    q.is_empty().then_some(2),
                ),
                SearchKind::Trait => Edit::AddTrait(hit.id.clone()),
                SearchKind::Item => {
                    if q.units.is_empty() {
                        Edit::AddBoardItem(hit.id.clone())
                    } else if q.units.len() == 1 {
                        Edit::AddItems(0, vec![hit.id.clone()])
                    } else {
                        Edit::Pick(Picker::AssignItem(hit.id.clone()))
                    }
                }
            };
            if self.hit([13, y, 400, 38], Explore(edit)) {
                self.pane([13, y, 400, 38], 4, HOVER, None)?;
            }
            let icon_b = [18, y + 5, 28, 28];
            match hit.kind {
                SearchKind::Unit => {
                    self.slab(inset(icon_b, -1), 4, self.cost(&hit.id), None)?;
                    self.icon(icon_b, &hit.id)?;
                }
                SearchKind::Trait => {
                    self.slab(icon_b, 4, MUTED, None)?;
                    self.icon(inset(icon_b, 3), &hit.id)?;
                }
                SearchKind::Item => {
                    self.icon(icon_b, &hit.id)?;
                }
            }
            let color = if hit.kind == SearchKind::Unit {
                self.cost(&hit.id)
            } else {
                INK
            };
            self.label([56, y, 276, 38], &hit.name, 14, color, false)?;
            let tag = match hit.kind {
                SearchKind::Unit => "Unit",
                SearchKind::Trait => "Trait",
                SearchKind::Item => "Item",
            };
            self.label([338, y, 68, 38], tag, 12, TEXT_3, true)?;
            y += 38;
        }
        Ok(())
    }

    fn explorer_start(&mut self) -> Result<(), String> {
        let p = self.panel;
        if !p.stats.history.is_empty() {
            self.button([310, 49, 64, 32], "Undo", Explore(Edit::Undo), false)?;
        }
        self.search(98, 400)?;
        #[cfg(feature = "d2d-spike")]
        if let Target::Gpu(g) = self.surface {
            g.miso(self.rect([189, 130 + gpu::ui::HEADING_GAP, 48, 52]))?;
        }
        let Some(c) = &p.catalog else {
            return if p.query.trim().is_empty() {
                Ok(())
            } else {
                self.empty(146)
            };
        };
        if p.query.trim().is_empty() {
            return Ok(());
        }
        let hits = stats::search_catalog(c, &p.query);
        self.draw_search_hits(138, &hits, "No matching unit, trait or item")
    }

    pub(super) fn explorer(&mut self) -> Result<(), String> {
        let p = self.panel;
        let s = &p.stats;
        let q = &s.question;
        if q.is_empty() {
            return self.explorer_start();
        }
        self.button(
            [172, 49, 66, 32],
            "+ Add",
            Explore(Edit::Pick(Picker::Add)),
            s.picker == Some(Picker::Add),
        )?;
        if !s.history.is_empty() {
            self.button([244, 49, 60, 32], "Undo", Explore(Edit::Undo), false)?;
        }
        self.button([310, 49, 64, 32], "Reset", Explore(Edit::Reset), false)?;
        let Some(c) = &p.catalog else {
            return self.empty(130);
        };

        let mut y = 94;
        for (idx, u) in q.units.iter().enumerate() {
            let focused = idx == q.active;
            let card = [13, y, 400, 50];
            self.pane(
                card,
                6,
                RAISED,
                Some(if focused && q.units.len() > 1 {
                    SAGE_BORDER
                } else {
                    LINE
                }),
            )?;
            if focused && q.units.len() > 1 {
                self.fill([14, y + 6, 2, 38], SAGE)?;
            }
            let portrait_action = if focused {
                Explore(Edit::Pick(Picker::ReplaceUnit(idx)))
            } else {
                Explore(Edit::FocusUnit(idx))
            };
            let portrait_hot = self.hit([20, y + 6, 38, 38], portrait_action);
            let replacing = s.picker == Some(Picker::ReplaceUnit(idx));
            let edge = if portrait_hot || replacing {
                SAGE
            } else {
                self.cost(&u.id)
            };
            self.slab([19, y + 5, 40, 40], 4, edge, None)?;
            self.icon([20, y + 6, 38, 38], &u.id)?;

            let name_box = [66, y + 4, 198, 20];
            let name_hot = self.hit(name_box, Explore(Edit::FocusUnit(idx)));
            self.label(
                name_box,
                name(p, &u.id),
                14,
                if name_hot && !focused { SAGE } else { self.cost(&u.id) },
                false,
            )?;

            // Per-unit hairline-joined star level selector (1★ 2★ 3★).
            self.pane([66, y + 25, 102, 20], 3, DEEP_WELL, Some(LINE))?;
            for n in 1u8..=3 {
                let bx = 66 + (n as i32 - 1) * 34;
                let sb = [bx, y + 25, 34, 20];
                let hot = self.hit(sb, Explore(Edit::Stars(idx, n)));
                let on = u.stars == Some(n);
                if n > 1 {
                    self.fill([bx, y + 26, 1, 18], SLAB_LINE)?;
                }
                if on {
                    self.slab(sb, 3, SAGE_FILL, Some(SAGE_BORDER))?;
                } else if hot {
                    self.pane(inset(sb, 1), 2, HOVER, None)?;
                }
                self.label(
                    [bx + 3, y + 25, 14, 20],
                    &n.to_string(),
                    12,
                    if on {
                        SAGE_INK
                    } else if hot {
                        INK
                    } else {
                        MUTED
                    },
                    true,
                )?;
                self.glyph(
                    [bx + 17, y + 30, 10, 10],
                    Glyph::Star,
                    if on { GOLD } else { stats::dim_color(GOLD) },
                )?;
            }

            // Per-unit 3 item sockets: filled slots remove on click, empty slots open item picker for this unit.
            let picking_here = s.picker == Some(Picker::Item(idx));
            for slot in 0..stats::MAX_ITEMS {
                let sb = [272 + slot as i32 * 34, y + 10, 30, 30];
                if let Some(item_id) = u.items.get(slot) {
                    let hot = self.hit(sb, Explore(Edit::RemoveItem(idx, slot)));
                    self.slab(inset(sb, -1), 4, if hot { SAGE } else { SLAB_LINE }, None)?;
                    self.icon(sb, item_id)?;
                    if hot {
                        self.slab(sb, 3, 0x990b0b0d, None)?;
                        self.glyph(inset(sb, 8), Glyph::Cross, INK)?;
                    }
                } else {
                    let hot = self.hit(sb, Explore(Edit::Pick(Picker::Item(idx))));
                    self.pane(
                        sb,
                        4,
                        if hot { HOVER } else { DEEP_WELL },
                        Some(if hot || (picking_here && slot == u.items.len()) {
                            SAGE_BORDER
                        } else {
                            SLAB_LINE
                        }),
                    )?;
                    if slot == u.items.len() {
                        self.glyph(
                            inset(sb, 8),
                            Glyph::Plus,
                            if hot || picking_here { SAGE } else { TEXT_3 },
                        )?;
                    }
                }
            }

            let rm = [382, y + 14, 22, 22];
            let rm_hot = self.hit(rm, Explore(Edit::RemoveUnit(idx)));
            if rm_hot {
                self.pane(rm, 4, HOVER, None)?;
            }
            self.glyph(inset(rm, 5), Glyph::Cross, if rm_hot { SAGE } else { TEXT_3 })?;
            y += 55;
        }

        // Trait and standalone board-item filter chips.
        let mut chip_index = 0usize;
        for (i, id) in q.traits.iter().enumerate() {
            let b = [13 + 203 * (chip_index % 2) as i32, y, 197, 26];
            let hot = self.hit(b, Explore(Edit::RemoveTrait(i)));
            self.pane(b, 4, if hot { HOVER } else { RAISED }, Some(LINE))?;
            self.slab([b[0] + 5, b[1] + 4, 18, 18], 3, MUTED, None)?;
            self.icon([b[0] + 7, b[1] + 6, 14, 14], id)?;
            self.label([b[0] + 28, b[1], 146, 26], name(p, id), 12, INK, false)?;
            self.glyph(
                [b[0] + 178, b[1] + 7, 12, 12],
                Glyph::Cross,
                if hot { SAGE } else { MUTED },
            )?;
            chip_index += 1;
            if chip_index % 2 == 0 {
                y += 30;
            }
        }
        for (i, id) in q.board_items.iter().enumerate() {
            let b = [13 + 203 * (chip_index % 2) as i32, y, 197, 26];
            let hot = self.hit(b, Explore(Edit::RemoveBoardItem(i)));
            self.pane(b, 4, if hot { HOVER } else { RAISED }, Some(LINE))?;
            self.icon([b[0] + 5, b[1] + 4, 18, 18], id)?;
            self.label([b[0] + 28, b[1], 146, 26], name(p, id), 12, INK, false)?;
            self.glyph(
                [b[0] + 178, b[1] + 7, 12, 12],
                Glyph::Cross,
                if hot { SAGE } else { MUTED },
            )?;
            chip_index += 1;
            if chip_index % 2 == 0 {
                y += 30;
            }
        }
        if chip_index % 2 == 1 {
            y += 30;
        }

        if !q.exclusions.is_empty() {
            let h = 26 + q.exclusions.len() as i32 * 28;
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
            for (k, ex) in q.exclusions.iter().enumerate() {
                let row_y = y + 26 + k as i32 * 28;
                self.fill([14, row_y, 398, 1], LINE)?;
                self.icon([21, row_y + 4, 20, 20], &ex.id)?;
                let text = if !ex.is_unit && q.units.len() > 1 {
                    if let Some(owner) = &ex.on_unit {
                        format!("{} ({})", name(p, &ex.id), name(p, owner))
                    } else {
                        name(p, &ex.id).to_owned()
                    }
                } else {
                    name(p, &ex.id).to_owned()
                };
                self.label(
                    [49, row_y + 1, 328, 26],
                    &text,
                    13,
                    if ex.is_unit { self.cost(&ex.id) } else { INK },
                    false,
                )?;
                let rm = [384, row_y + 3, 22, 22];
                let rm_hot = self.hit(rm, Explore(Edit::ClearExclusion(k)));
                if rm_hot {
                    self.pane(rm, 4, HOVER, None)?;
                }
                self.glyph(inset(rm, 5), Glyph::Cross, if rm_hot { SAGE } else { MUTED })?;
            }
            y += h + 8;
        }

        // Inline pickers (Add unit/trait/item, Replace unit, Pick item on a chosen unit, Assign item to unit).
        match &s.picker {
            Some(Picker::AssignItem(item_id)) => {
                self.action([13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.icon([53, y + 2, 28, 28], item_id)?;
                self.label(
                    [89, y, 324, 32],
                    &format!("Put {} on", name(p, item_id)),
                    14,
                    INK,
                    false,
                )?;
                y += 40;
                for (idx, u) in q.units.iter().enumerate() {
                    let full = u.items.len() >= stats::MAX_ITEMS;
                    let row = [13, y, 400, 42];
                    let hot = !full
                        && self.hit(row, Explore(Edit::AddItems(idx, vec![item_id.clone()])));
                    self.pane(row, 4, if hot { HOVER } else { RAISED }, Some(LINE))?;
                    self.slab([18, y + 6, 30, 30], 4, self.cost(&u.id), None)?;
                    self.icon([19, y + 7, 28, 28], &u.id)?;
                    self.label(
                        [56, y, 250, 42],
                        name(p, &u.id),
                        14,
                        if full { TEXT_3 } else { self.cost(&u.id) },
                        false,
                    )?;
                    let slots_text = if full {
                        "Full (3/3)".into()
                    } else {
                        format!("{}/3 items", u.items.len())
                    };
                    self.label([312, y, 94, 42], &slots_text, 12, TEXT_3, true)?;
                    y += 46;
                }
                return Ok(());
            }
            Some(Picker::Add) => {
                self.action([13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.search(y, 358)?;
                y += 40;
                if p.query.trim().is_empty() {
                    return self.label(
                        [13, y, 400, 38],
                        "Type a unit, trait or item to add",
                        13,
                        TEXT_3,
                        false,
                    );
                }
                let hits = stats::search_catalog(c, &p.query);
                return self.draw_search_hits(y, &hits, "No matching unit, trait or item");
            }
            Some(Picker::ReplaceUnit(idx)) => {
                let idx = *idx;
                self.action([13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.search(y, 358)?;
                y += 40;
                let mut list: Vec<_> = c
                    .assets
                    .champion_costs
                    .iter()
                    .filter_map(|(id, &cost)| {
                        (cost > 0 || c.champion_traits.get(id).is_some_and(|t| !t.is_empty()))
                            .then_some(id)
                    })
                    .collect();
                list.retain(|id| matches_query(name(p, id), &p.query));
                list.sort_by_key(|id| name(p, id));
                if list.is_empty() {
                    return self.label([13, y, 400, 40], "No matches", 14, MUTED, false);
                }
                let visible = ((self.height - y - 6) / 38).max(1) as usize;
                let start = self.scroll_start(y, list.len(), visible);
                for id in list.into_iter().skip(start).take(visible) {
                    if self.hit([12, y, 400, 38], Explore(Edit::ReplaceUnit(idx, id.clone()))) {
                        self.pane([12, y, 400, 38], 4, HOVER, None)?;
                    }
                    self.icon([14, y + 5, 28, 28], id)?;
                    self.label([52, y, 355, 38], name(p, id), 14, self.cost(id), false)?;
                    y += 38;
                }
                return Ok(());
            }
            Some(Picker::Item(target_idx)) => {
                let target_idx = (*target_idx).min(q.units.len().saturating_sub(1));
                self.action([13, y, 32, 32], Glyph::Back, Explore(Edit::View(q.view)))?;
                self.search(y, 358)?;
                y += 40;
                // When 2+ units are in the filter, let the user switch which unit receives the item.
                if q.units.len() >= 2 {
                    self.label([13, y, 26, 26], "On", 12, TEXT_3, false)?;
                    let count_u = q.units.len() as i32;
                    let gap = 6;
                    let w = (368 - gap * (count_u - 1)) / count_u;
                    for (i, u) in q.units.iter().enumerate() {
                        let b = [45 + i as i32 * (w + gap), y, w, 26];
                        let full = u.items.len() >= stats::MAX_ITEMS;
                        let on = i == target_idx;
                        let hot = !full && self.hit(b, Explore(Edit::Pick(Picker::Item(i))));
                        self.pane(
                            b,
                            4,
                            if hot {
                                HOVER
                            } else if on {
                                WELL
                            } else {
                                SLAB
                            },
                            Some(if on { SAGE_BORDER } else { LINE }),
                        )?;
                        if on {
                            self.slab(b, 4, SAGE_FILL, Some(SAGE_BORDER))?;
                        }
                        self.icon([b[0] + 4, b[1] + 4, 18, 18], &u.id)?;
                        self.label(
                            [b[0] + 26, b[1], (w - 30).max(20), 26],
                            name(p, &u.id),
                            12,
                            if full {
                                TEXT_3
                            } else if on {
                                SAGE_INK
                            } else {
                                self.cost(&u.id)
                            },
                            false,
                        )?;
                    }
                    y += 34;
                }
                let mut list: Vec<_> = c
                    .assets
                    .items
                    .keys()
                    .filter(|id| stats::is_searchable_item(id))
                    .collect();
                list.retain(|id| matches_query(name(p, id), &p.query));
                list.sort_by_key(|id| name(p, id));
                if list.is_empty() {
                    return self.label([13, y, 400, 40], "No matches", 14, MUTED, false);
                }
                let visible = ((self.height - y - 6) / 38).max(1) as usize;
                let start = self.scroll_start(y, list.len(), visible);
                for id in list.into_iter().skip(start).take(visible) {
                    if self.hit(
                        [12, y, 400, 38],
                        Explore(Edit::AddItems(target_idx, vec![id.clone()])),
                    ) {
                        self.pane([12, y, 400, 38], 4, HOVER, None)?;
                    }
                    self.icon([14, y + 5, 28, 28], id)?;
                    self.label([52, y, 355, 38], name(p, id), 14, INK, false)?;
                    y += 38;
                }
                return Ok(());
            }
            None | Some(Picker::Filter) => {}
        }

        // ---------- Summary Strip + Rank Trigger + Days Segmented Toggle (docs/design.md) ----------
        let report = s.result.as_ref().and_then(|r| r.as_ref().ok());
        self.pane([2, y, 422, 60], 0, SLAB, None)?;
        self.fill([2, y, 422, 1], SLAB_LINE)?;
        self.fill([2, y + 59, 422, 1], SLAB_LINE)?;

        let games_text = report.map_or("–".into(), |r| count(r.games));
        let (avg_text, avg_color) = match report {
            Some(r) if r.games > 0 => (format!("{:.2}", r.avg), stats::place_color(r.avg)),
            _ => ("–".into(), TEXT_3),
        };
        // Label-above-value metric strip (docs/design.md §6 R2-02C).
        let caption = 12;
        #[cfg(feature = "d2d-spike")]
        let caption = match self.surface { Target::Gpu(_) => gpu::ui::CAPTION, _ => caption };
        self.label([13, y + 6, 74, 16], "Games", caption, TEXT_3, false)?;
        self.label([13, y + 23, 74, 30], &games_text, 20, INK, false)?;
        self.label([92, y + 6, 76, 16], "Avg place", caption, TEXT_3, false)?;
        self.label([92, y + 23, 76, 30], &avg_text, 20, avg_color, false)?;

        // Rank trigger styled after React RankPicker (.fa-rank-trigger) + Hairline Architect.
        let filter_open = s.picker == Some(Picker::Filter);
        let rank_box = [174, y + 6, 132, 28];
        let rank_hot = self.hit(rank_box, Explore(Edit::Pick(Picker::Filter)));
        let rank_accent = q.rank.accent();
        let rank_border = mix_rgb(
            rank_accent,
            LINE,
            if filter_open || rank_hot { 118 } else { 66 },
        );
        self.pane(
            rank_box,
            4,
            if rank_hot {
                HOVER
            } else if filter_open {
                WELL
            } else {
                BASE
            },
            Some(rank_border),
        )?;
        // Subtle metallic tier-accent hairline along bottom edge (.fa-rank-trigger::after).
        self.fill(
            [rank_box[0] + 18, rank_box[1] + rank_box[3] - 1, rank_box[2] - 36, 1],
            mix_rgb(rank_accent, SLAB, if filter_open || rank_hot { 210 } else { 115 }),
        )?;
        self.rank_crest([rank_box[0] + 7, rank_box[1] + 5, 18, 18], q.rank, false)?;
        self.label(
            [rank_box[0] + 30, rank_box[1], 82, rank_box[3]],
            q.rank.label(),
            13,
            INK,
            false,
        )?;
        self.glyph(
            [rank_box[0] + 114, rank_box[1] + 8, 12, 12],
            if filter_open { Glyph::Up } else { Glyph::Down },
            if filter_open { SAGE } else { TEXT_3 },
        )?;

        // Sample days: hairline-joined 3-segment toggle (docs/design.md §8).
        let seg_box = [312, y + 6, 101, 28];
        self.pane(seg_box, 3, DEEP_WELL, Some(LINE))?;
        let widths = [33, 34, 34];
        let mut sx = seg_box[0];
        for (i, &days) in stats::DAYS.iter().enumerate() {
            let w = widths[i];
            let sb = [sx, seg_box[1], w, seg_box[3]];
            let hot = self.hit(sb, Explore(Edit::Days(days)));
            let on = q.days == days;
            if i > 0 {
                self.fill([sx, seg_box[1] + 1, 1, seg_box[3] - 2], SLAB_LINE)?;
            }
            if on {
                self.slab(sb, 3, SAGE_FILL, Some(SAGE_BORDER))?;
            } else if hot {
                self.pane(inset(sb, 1), 2, HOVER, None)?;
            }
            let text = format!("{days}d");
            self.label(
                sb,
                &text,
                12,
                if on {
                    SAGE_INK
                } else if hot {
                    INK
                } else {
                    MUTED
                },
                true,
            )?;
            sx += w;
        }

        // Clean spaced metadata row — no middle-dot chains (docs/design.md §6).
        let patch_text = report
            .filter(|r| !r.patch.is_empty())
            .map(|r| format!("Patch {}", r.patch));
        let (status_text, status_color) = match report {
            Some(r) if r.ranks_used.is_some() => (
                Some(format!(
                    "Used {}",
                    stats::format_ranks_used(r.ranks_used.as_deref().unwrap_or_default())
                )),
                GOLD,
            ),
            Some(r) if r.stale => (Some("Cached".into()), GOLD),
            _ if q.active_unit().is_some_and(|u| u.full) => {
                (Some("3-item builds".into()), TEXT_3)
            }
            _ => (None, TEXT_3),
        };
        if let Some(patch) = patch_text {
            self.label([174, y + 38, 132, 18], &patch, 12, TEXT_3, false)?;
        }
        if let Some(status) = status_text {
            self.label([312, y + 38, 101, 18], &status, 12, status_color, false)?;
        }
        y += 66;

        // ---------- Crest Hardware Dock (docs/design.md §8 & Picker.tsx reference) ----------
        if filter_open {
            let dock = [13, y, 400, 130];
            self.popover(dock, SLAB, SLAB_LINE)?;
            self.fill([dock[0] + 8, dock[1] + 1, dock[2] - 16, 1], 0x12ffffff)?;

            // Recessed obsidian key well (#0c0c0f).
            let well = [21, y + 8, 384, 86];
            self.pane(well, 6, DEEP_WELL, Some(0xff08080a))?;
            self.fill([well[0] + 6, well[1] + well[3], well[2] - 12, 1], 0x0dffffff)?;

            let preview = match self.hover {
                Some(Explore(Edit::Rank(r))) => r,
                _ => q.rank,
            };

            // 3x2 pad of ranked brackets with official crests + full tier names (no abbreviations).
            for (i, rank) in Rank::ALL[1..].iter().copied().enumerate() {
                let col = (i % 3) as i32;
                let row = (i / 3) as i32;
                let b = [26 + col * 126, y + 14 + row * 38, 122, 34];
                self.hit(b, Explore(Edit::Rank(rank)));
                let is_preview = rank == preview;
                let is_selected = rank == q.rank;
                let excluded = preview != Rank::All && rank.order() < preview.order();
                if is_preview {
                    self.pane(
                        b,
                        4,
                        mix_rgb(rank.accent(), WELL, 56),
                        Some(mix_rgb(rank.accent(), LINE, 145)),
                    )?;
                    self.fill([b[0] + 6, b[1] + 1, b[2] - 12, 1], 0x18ffffff)?;
                } else if is_selected {
                    self.pane(b, 4, WELL, Some(mix_rgb(rank.accent(), LINE, 85)))?;
                }
                self.rank_crest([b[0] + 8, b[1] + 7, 20, 20], rank, excluded)?;
                let text_color = if is_preview || is_selected {
                    INK
                } else if excluded {
                    0xff62626c
                } else {
                    MUTED
                };
                let label = 13;
                #[cfg(feature = "d2d-spike")]
                let label = match self.surface { Target::Gpu(_) => gpu::ui::LABEL, _ => label };
                self.label([b[0] + 32, b[1], 86, 34], rank.label(), label, text_color, false)?;
            }

            // Dock footer: Hairline Architect "All ranks" key + live bracket range readout.
            let all_b = [21, y + 100, 108, 22];
            let all_hot = self.hit(all_b, Explore(Edit::Rank(Rank::All)));
            let all_on = q.rank == Rank::All;
            self.pane(
                all_b,
                3,
                if all_hot {
                    HOVER
                } else if all_on {
                    WELL
                } else {
                    DEEP_WELL
                },
                Some(if all_on {
                    SAGE_BORDER
                } else if all_hot {
                    LINE
                } else {
                    SLAB_LINE
                }),
            )?;
            if all_on {
                self.slab(all_b, 3, SAGE_FILL, Some(SAGE_BORDER))?;
            }
            self.rank_crest([all_b[0] + 7, all_b[1] + 4, 14, 14], Rank::All, false)?;
            self.label(
                [all_b[0] + 25, all_b[1], 78, 22],
                Rank::All.label(),
                12,
                if all_on { SAGE_INK } else if all_hot { INK } else { MUTED },
                false,
            )?;
            self.label([136, y + 100, 269, 22], preview.range_label(), 12, TEXT_3, false)?;
            y += 138;
        }

        let active_unit = q.active_unit();
        let active_full = active_unit.is_none_or(|u| u.items.len() >= stats::MAX_ITEMS);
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
            let disabled = (active_full && matches!(v, View::Items | View::Builds))
                || (q.units.is_empty() && v == View::Teams);
            if disabled {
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
        let unit_ids: Vec<String> = q.units.iter().map(|u| u.id.clone()).collect();
        let teams = stats::unit_teams(&p.comps, &unit_ids, &p.query, |id| name(p, id));
        if teams.is_empty() {
            let msg = if !p.comps_loaded {
                "Loading comps…"
            } else if !p.query.is_empty() {
                "No matching teams"
            } else {
                "No guide teams include these units"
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
                    unit_ids.contains(&u.api_name),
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
                let edge = if unit_ids.contains(&u.api_name) {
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
        let can_add_unit = q.units.len() < stats::MAX_UNITS;
        let can_exclude = q.exclusions.len() < stats::MAX_EXCLUSIONS;
        let edit = if unit {
            if q.is_holders_view() {
                Edit::AssignBoardItemsToUnit(id.clone())
            } else {
                Edit::AddUnit(id.clone(), None)
            }
        } else {
            Edit::AddItems(q.active, row.ids.clone())
        };
        if (!unit || can_add_unit) && self.hit([10, y, 378, 38], Explore(edit)) {
            self.pane([10, y, 378, 38], 3, HOVER, None)?;
        }
        self.fill([13, y + 37, 400, 1], LINE)?;
        let mut ids = row.ids.clone();
        if q.view == View::Builds {
            if let Some(u) = q.active_unit() {
                if u.items.len() == 1 {
                    ids.insert(0, u.items[0].clone());
                }
            }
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
            if can_exclude {
                let b = [389, y + 4, 24, 30];
                let hot = self.hit(b, Explore(Edit::Exclude(id.clone(), unit)));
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
