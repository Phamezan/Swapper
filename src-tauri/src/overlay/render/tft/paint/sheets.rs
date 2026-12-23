use super::super::bamboo;
use super::guide::format_tip_date;
use super::*;
use controls::{reward_row_height, reward_rows_height, REWARD_GAP, REWARD_ICON, REWARD_ROW_GAP};
use tools::{cheat_beats, cheat_steps, Edit, Level, Sheet, DATA, TECH_VAULT};

enum Content<'a> {
            Tokens(Vec<Vec<(usize, i32, i32, i32)>>),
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

fn stage_display(st: &str) -> String {
    st.to_string()
}

fn cheat_action(step: &str) -> (&'static str, Option<&'static str>, u32) {
    match step.to_ascii_lowercase().as_str() {
        "buy" => ("Buy", Some("cheat_buy"), 0xff74a9ff),
        "xp" => ("XP", Some("cheat_xp"), 0xffff7ac8),
        "roll" => ("Roll", Some("cheat_roll"), 0xff6fd29a),
        "sell" => ("Sell", None, LOSS),
        _ => ("?", None, MUTED),
    }
}

fn split_pve_title(title: &str) -> (&str, &str) {
    let rest = title
        .strip_prefix("Stages ")
        .or_else(|| title.strip_prefix("Stage "))
        .unwrap_or(title)
        .trim();
    rest.split_once(' ').unwrap_or((rest, ""))
}

fn smeech_match(panel: &Panel, row: &crate::tft::smeech::Row) -> bool {
    panel.query.split_whitespace().all(|word| {
        matches_query(&row.title, word)
            || row.units.iter().any(|u| matches_query(name(panel, &u.api_name), word))
            || row.traits.iter().any(|t| matches_query(name(panel, &t.id), word))
            || row.emblems.iter().any(|e| matches_query(name(panel, &e.item), word))
    })
}

/// Mirrors showOdds in src/full-app/tft/TftReferenceTables.tsx and scripts/build-tft-overlay-tools.mjs.
/// Owner's choice (2026-12-18): Expected Unexpectedness ("Sum unknown") hides Odds despite its 3% Jackpot rows.
fn has_odds(s: &Sheet) -> bool {
    let rows: Vec<_> = s.groups.iter().flat_map(|g| &g.rows).collect();
    !rows.is_empty() && rows.iter().all(|r| !r.value.trim().is_empty())
}

fn flat_bundle_heads(s: &Sheet) -> (&'static str, &'static str, &'static str) {
    match s.id.as_str() {
        "true-damage" => ("Bling", "Cashout options", "Equal odds per row"),
        "expected-unexpectedness" if has_odds(s) => ("Stage", "Options & chance", "Jackpot = 3%"),
        "expected-unexpectedness" => ("Stage", "Options", ""),
        "solo-1-costs" => {
            let all_anywhere = s
                .groups
                .iter()
                .flat_map(|g| &g.rows)
                .filter(|r| !r.value.trim().is_empty())
                .all(|r| r.value.eq_ignore_ascii_case("Anywhere"));
            ("Round", "1★ itemless clears", if all_anywhere { "Position: Anywhere" } else { "" })
        }
        _ => ("", "Options", ""),
    }
}

impl Canvas<'_> {
    pub(super) fn sheets(&mut self) -> Result<(), String> {
        let p = self.panel;
        if p.tools.calculator {
            return self.rolls();
        }
        if let Some(i) = p.tools.sheet {
            if i == TECH_VAULT {
                return self.tech_vault();
            }
            return self.sheet(active_sheet(p, i));
        }
        self.search(96, 400)?;
        let mut rows = Vec::new();
        let mut category = "";
        for (i, s) in DATA.sheets.iter().enumerate() {
            let matched = matches_query(&s.title, &p.query)
                || matches_query(&s.category, &p.query)
                || (s.id == "shop" && matches_query("Roll odds calculator", &p.query))
                || (s.id == "smeech-unlock" && p.tools.smeech.as_ref().is_some_and(|unlock| {
                    unlock.rows.iter().any(|row| smeech_match(p, row))
                }))
                || s.groups.iter().any(|g| {
                    matches_query(&g.title, &p.query)
                        || g.rows.iter().any(|r| {
                            matches_query(&r.label, &p.query)
                                || matches_query(&r.condition, &p.query)
                                || r.stage.as_deref().is_some_and(|st| matches_query(st, &p.query))
                                || r.quest.as_ref().is_some_and(|q| {
                                    matches_query(&q.title, &p.query)
                                        || q.goals.iter().any(|g| matches_query(&g.text, &p.query))
                                })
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
        let vault_match = matches_query("Tech Vault", &p.query)
            || matches_query("Bamboo tips", &p.query)
            || matches_query("Set 19", &p.query);
        if vault_match {
            if category != "Set 19" {
                rows.push((TECH_VAULT, true));
            }
            rows.push((TECH_VAULT, false));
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
            let (title, image, tier, row_category) = if i == TECH_VAULT {
                ("Tech Vault", Some("Bamboo"), None, "Set 19")
            } else {
                let s = &DATA.sheets[i];
                (s.title.as_str(), s.image.as_deref(), s.tier, s.category.as_str())
            };
            let h = if heading { 28 } else { 40 };
            if y+h > self.height-6 { break; }
            let b = [2, y, 416, h];
            if heading {
                let n = rows[j+1..].iter().take_while(|(_, heading)| !heading).count();
                self.fill(b, 0x74090910)?;
                self.fill([2,y,416,1], LINE)?;
                self.text([13,y,350,h], row_category, 12, true, MUTED, false)?;
                self.badge([384,y+(h-18)/2,32,18], &n.to_string(), None, MUTED)?;
                y += h;
                continue;
            }
            let hot = self.hit(b, Tool(Edit::Open(Some(i))));
            if hot {
                self.wash(b, 0x574e963e, 0x1228603c, true)?;
                self.fill([2,y,3,h], SAGE)?;
            }
            self.icon_socket([13, y + 6, 28, 28], image, tier)?;
            self.text([50, y, 336, h], title, 14, true, if hot { SAGE } else { INK }, false)?;
            self.glyph([391, y + 12, 16, 16], Glyph::Next, MUTED)?;
            self.fill([2, y+h-1, 416, 1], LINE)?;
            y += h;
        }
        Ok(())
    }

    /// Tools Tech Vault: live Bamboo tips, newest first, with one long note expanded at a time.
    fn tech_vault(&mut self) -> Result<(), String> {
        const TOP: i32 = 136;
        const TEXT_X: i32 = 50;
        const TEXT_W: i32 = 362;
        const LINE_H: i32 = 18;
        const CREDIT_H: i32 = 40;

        self.search(96, 400)?;
        let p = self.panel;
        let status = p.bamboo.status;
        let tips: &[crate::tft::model::BambooTip] = p
            .bamboo
            .guide
            .as_ref()
            .map_or(&[], |guide| guide.tips.as_slice());
        let rows = bamboo::search_tech_vault(tips, &p.query);
        if rows.is_empty() {
            let y = TOP;
            match status {
                bamboo::GuideStatus::Failed => {
                    let msg = super::comps::failure_copy("Bamboo", p.bamboo.failure);
                    self.text([12, y, 350, 26], &msg, 13, false, MUTED, false)?;
                    let retry = [385, y + 1, 28, 24];
                    let hot = self.hit(retry, Action::BambooGuideRetry);
                    self.slab(retry, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
                    self.glyph(inset(retry, 6), Glyph::Retry, MUTED)?;
                }
                bamboo::GuideStatus::Loading | bamboo::GuideStatus::Idle => {
                    self.text([12, y, 400, 26], "Loading Tech Vault tips.", 13, false, MUTED, false)?;
                }
                bamboo::GuideStatus::Ready
                    if p.bamboo.guide.as_ref().is_some_and(|g| g.tips.is_empty() && g.stale) =>
                {
                    let guide = p.bamboo.guide.as_ref().unwrap();
                    let msg = match guide.failure.filter(|&k| k != crate::tft::FailureKind::BadData) {
                        Some(kind) => super::comps::failure_copy("Bamboo", Some(kind)),
                        None => "Bamboo's reply had no tips".into(),
                    };
                    self.text([12, y, 350, 26], &msg, 13, false, GOLD, false)?;
                    let retry = [385, y + 1, 28, 24];
                    let hot = self.hit(retry, Action::BambooGuideRetry);
                    self.slab(retry, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
                    self.glyph(inset(retry, 6), Glyph::Retry, MUTED)?;
                }
                bamboo::GuideStatus::Ready => {
                    let message = if p.query.trim().is_empty() {
                        "No Tech Vault tips yet."
                    } else {
                        "No Tech Vault tips match."
                    };
                    self.text([12, y, 400, 26], message, 13, false, MUTED, false)?;
                }
            }
            let credit_y = y + 40;
            if credit_y + CREDIT_H <= self.height - 8 {
                self.fill([12, credit_y, 400, 1], LINE)?;
                self.bamboo_credit(12, credit_y + 8)?;
            }
            return Ok(());
        }
        let mut list_top = TOP;
        if let Some(guide) = p.bamboo.guide.as_ref().filter(|g| g.stale) {
            // Mirrors TechVault notice in src/full-app/tft/TftTools.tsx.
            let lead = if guide.old_set {
                match guide.set {
                    Some(set) => format!("Saved Set {set} tips"),
                    None => "Saved old-set tips".into(),
                }
            } else if let Some(kind) = guide.failure.filter(|&k| k != crate::tft::FailureKind::BadData) {
                super::comps::failure_copy("Bamboo", Some(kind))
            } else {
                "Bamboo's reply had no tips".into()
            };
            let note = format!("{lead}. Saved {}", super::comps::data_age(guide.fetched_at));
            self.text([12, TOP, 366, 20], &note, 12, false, GOLD, false)?;
            let retry = [385, TOP - 1, 28, 22];
            let hot = self.hit(retry, Action::BambooGuideRetry);
            self.slab(retry, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
            self.glyph(inset(retry, 5), Glyph::Retry, MUTED)?;
            list_top += 24;
        }

        struct VaultRow {
            key: String,
            category: String,
            date: String,
            icon: Option<String>,
            label: Option<String>,
            lines: Vec<String>,
            h: i32,
        }
        let mut rows_view = Vec::with_capacity(rows.len());
        for tip in rows {
            let subject = tip.subject.as_deref().map(str::trim).filter(|s| !s.is_empty());
            let resolved = subject.filter(|id| {
                asset(p, *id).is_some() && p.icons.get(*id).is_some_and(Option::is_some)
            });
            let icon = resolved.map(str::to_owned);
            // Unresolved ids fall back to Bamboo's own label, then a de-prefixed id (mirrors `bambooTipSubject` in src/full-app/tft/bambooModel.ts).
            let label = subject.map(|id| match name(p, id) {
                n if n != id => n.to_owned(),
                _ => tip.subject_label.clone().filter(|l| !l.trim().is_empty())
                    .unwrap_or_else(|| id.rsplit('_').next().unwrap_or(id).to_owned()),
            });
            let key = format!(
                "{}\u{1f}{}\u{1f}{}",
                tip.date,
                tip.subject.as_deref().unwrap_or(""),
                tip.text
            );
            let wrapped = self.wrap(&tip.text, TEXT_W, 13)?;
            let expanded = p.tools.vault_expanded.as_deref() == Some(key.as_str());
            let lines = if wrapped.len() > 2 && !expanded {
                let mut lines = wrapped[..2].to_vec();
                if let Some(last) = lines.last_mut() {
                    last.push('…');
                }
                lines
            } else {
                wrapped
            };
            let text_y = if label.is_some() { 46 } else { 28 };
            let h = text_y + lines.len().max(1) as i32 * LINE_H + 10;
            rows_view.push(VaultRow {
                key,
                category: tip.category.clone(),
                date: format_tip_date(&tip.date),
                icon,
                label,
                lines,
                h,
            });
        }

        let content_h: i32 = rows_view.iter().map(|row| row.h).sum::<i32>() + CREDIT_H;
        let scroll_y = self.scroll_pixels(list_top, content_h, 44);
        let bottom = self.height - 8;
        self.clip_scroll(list_top, bottom, |canvas| {
            let mut y = list_top - scroll_y;
            for row in &rows_view {
                if y >= bottom {
                    break;
                }
                if y + row.h >= list_top {
                    let b = [2, y, 416, row.h];
                    let hot = canvas.hit(b, Tool(Edit::Vault(row.key.clone())));
                    if hot {
                        canvas.wash(b, 0x574e963e, 0x1228603c, true)?;
                        canvas.fill([2, y, 3, row.h], SAGE)?;
                    }
                    if let Some(id) = row.icon.as_deref() {
                        // Trait art is an alpha mask: tint it like trait chips instead of a dark socket.
                        if p.catalog.as_ref().is_some_and(|c| c.assets.traits.contains_key(id)) {
                            canvas.icon_tinted([14, y + 10, 24, 24], id, INK)?;
                        } else {
                            let tier = asset(p, id).and_then(|a| a.tier);
                            canvas.icon_socket([12, y + 8, 28, 28], Some(id), tier)?;
                        }
                    }
                    canvas.text([TEXT_X, y + 8, 220, 16], &row.category, 12, true, TEXT_3, false)?;
                    let date_w = (canvas
                        .font()?
                        .measure(&row.date, canvas.px(12), false)
                        .map_err(|e| e.to_string())?
                        / canvas.scale)
                        .ceil() as i32
                        + 4;
                    canvas.text([412 - date_w, y + 8, date_w, 16], &row.date, 12, false, MUTED, false)?;
                    let credit_w = (canvas
                        .font()?
                        .measure("Bamboo", canvas.px(12), true)
                        .map_err(|e| e.to_string())?
                        / canvas.scale)
                        .ceil() as i32
                        + 2;
                    canvas.text(
                        [412 - date_w - credit_w - 6, y + 9, credit_w, 14],
                        "Bamboo",
                        12,
                        true,
                        SAGE,
                        false,
                    )?;
                    if let Some(label) = row.label.as_deref() {
                        canvas.text([TEXT_X, y + 24, 330, 20], label, 14, true, INK, false)?;
                    }
                    let text_y = y + if row.label.is_some() { 46 } else { 28 };
                    for (index, line) in row.lines.iter().enumerate() {
                        canvas.text(
                            [TEXT_X, text_y + index as i32 * LINE_H, TEXT_W, LINE_H],
                            line,
                            13,
                            false,
                            INK,
                            false,
                        )?;
                    }
                    canvas.fill([12, y + row.h - 1, 400, 1], LINE)?;
                }
                y += row.h;
            }
            let credit_y = y.max(TOP - scroll_y);
            if credit_y < bottom {
                canvas.fill([12, credit_y, 400, 1], LINE)?;
                canvas.bamboo_credit(12, credit_y + 8)?;
            }
            Ok(())
        })
    }

    fn sheet(&mut self, s: &Sheet) -> Result<(), String> {
        match s.id.as_str() {
            "smeech-unlock" => self.smeech_sheet(),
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
            "prismatic" => self.prismatic(s),
            "true-damage" | "expected-unexpectedness" | "solo-1-costs" => self.flat_bundles(s),
            "encounters" => self.flat_encounters(s),
            "cheat-code" => self.cheat_code(s),
            "orbs" | "pve" => self.selector_sheet(s),
            _ => self.rewards(s),
        }
    }

    fn smeech_sheet(&mut self) -> Result<(), String> {
        let p = self.panel;
        let Some(unlock) = &p.tools.smeech else {
            return self.status_message(132, Miso::Busy, "Loading Smeech boards…", "");
        };
        if let Some(row) = p.tools.smeech_detail.as_ref().and_then(|id| unlock.rows.iter().find(|row| &row.id == id)) {
            self.text([13, 96, 394, 26], &row.title, 16, true, INK, false)?;
            self.label([13, 124, 394, 20], source(row.source), 12, MUTED, false)?;
            let mut y = self.smeech_board(row, 150, usize::MAX)? + 8;
            for (label, ids) in [("Out", &row.removed), ("In", &row.added)] {
                if ids.is_empty() { continue; }
                self.text([13, y, 44, 24], label, 13, true, MUTED, false)?;
                for id in ids {
                    self.portrait([58, y+1, 23, 23], id, false)?;
                    self.label([89,y,309,24], name(p, id), 13, INK, false)?;
                    y += 26;
                }
            }
            for emblem in &row.emblems {
                self.icon([13,y+1,22,22], &emblem.item)?;
                let label = format!("{} on {}", name(p, &emblem.item), name(p, &emblem.unit));
                self.label([42,y,357,24], &label, 13, INK, false)?;
                y += 28;
            }
            let note_y = y + 8;
            if let Some(note) = row.note.as_deref().filter(|note| !note.trim().is_empty()) {
                for (i, line) in self.wrap(note, 394, 13)?.into_iter().enumerate() {
                    self.label([13, note_y + i as i32 * 18, 394, 18], &line, 13, MUTED, false)?;
                }
                return Ok(());
            }
            let note = if !row.emblems.is_empty() { "Keep the emblem holders fielded for the unlock." }
                else if row.added.is_empty() { "This board already meets the trait requirement." }
                else { "Field the additions when you reach level 9." };
            return self.label([13, note_y, 394, 26], note, 13, MUTED, false);
        }
        self.label([13,91,394,22], "Level 9 and at least 9 active non-unique traits", 13, MUTED, false)?;
        self.search(121, 394)?;
        let mut rows: Vec<_> = unlock.rows.iter().filter(|row| smeech_match(p, row)).collect();
        rows.sort_by_key(|row| p.pin.as_deref() != Some(&row.comp_id));
        if rows.is_empty() { return self.empty(170); }
        let top = 166;
        let height = 88;
        let visible = ((self.height - top - 8) / height).max(1) as usize;
        let start = self.scroll_start(top, rows.len(), visible);
        for (i, row) in rows.into_iter().skip(start).take(visible).enumerate() {
            let y = top + i as i32 * height;
            let hot = self.hit([6,y,404,height], Tool(Edit::Smeech(Some(row.id.clone()))));
            if hot { self.slab([6,y,404,height-1], 4, RAISED, Some(LINE))?; }
            self.text([13,y,236,24], &row.title, 14, true, if hot { SAGE } else { INK }, false)?;
            if p.pin.as_deref() == Some(&row.comp_id) { self.label([253,y+2,46,20], "Pinned", 12, SAGE, false)?; }
            self.label([302,y+2,82,20], source(row.source), 12, MUTED, false)?;
            self.glyph([386,y+4,16,16], Glyph::Next, MUTED)?;
            self.smeech_board(row, y+26, 17)?;
            self.fill([13,y+height-1,388,1], LINE)?;
        }
        Ok(())
    }

    fn smeech_board(&self, row: &crate::tft::smeech::Row, y: i32, limit: usize) -> Result<i32, String> {
        for (i, unit) in row.units.iter().enumerate() {
            self.portrait([13+i as i32*42,y,35,35], &unit.api_name, false)?;
        }
        let count = row.traits.len().min(limit);
        for (i, trait_) in row.traits.iter().take(count).enumerate() {
            let x = 13 + (i % 17) as i32 * 22;
            let top = y + 40 + (i / 17) as i32 * 22;
            self.metal_hex([x,top,18,18], trait_.tone)?;
            self.icon([x+3,top+3,12,12], &trait_.id)?;
        }
        Ok(y + 40 + count.div_ceil(17) as i32 * 22)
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
            "magic-roll" => ("Roll", "Reward", "Chance"),
            "expected-unexpectedness" if has_odds(s) => ("Roll", "Reward", "Chance"),
            "expected-unexpectedness" => ("Roll", "Reward", ""),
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
                    let tokens_h = reward_rows_height(&token_rows);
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
                            let tokens_h = reward_rows_height(&token_rows);
                            let mut ty = y + (h - tokens_h) / 2;
                            for row in token_rows {
                                let row_h = reward_row_height(&row);
                                let mut tx = 13 + left;
                                for (idx, w, pill_w, chip_h) in row {
                                    self.reward_token(tx, ty, w, pill_w, chip_h, &r.rewards[idx])?;
                                    tx += w + REWARD_GAP;
                                }
                                ty += row_h + REWARD_ROW_GAP;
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

    fn text_right(
        &self,
        right_x: i32,
        y: i32,
        h: i32,
        text: &str,
        size: i32,
        strong: bool,
        c: u32,
    ) -> Result<(), String> {
        let w = (self
            .font()?
            .measure(text, self.px(size), strong)
            .map_err(|e| e.to_string())?
            / self.scale)
            .ceil() as i32
            + 2;
        self.text([right_x - w, y, w, h], text, size, strong, c, false)
    }

    /// Pattern A (Flatten): one row per group, bold tabular left key, wrapped boxed option bundles.
    fn flat_bundles(&mut self, s: &Sheet) -> Result<(), String> {
        const KEY_X: i32 = 12;
        const KEY_W: i32 = 62;
        const DIV_X: i32 = 74;
        const OPTS_X: i32 = 84;
        const OPTS_W: i32 = 328;
        const BUNDLE_PAD: i32 = 3;
        const TOKEN_GAP: i32 = 4;
        const BUNDLE_GAP: i32 = 5;
        const LINE_GAP: i32 = 5;
        const CAPTION_GAP: i32 = 2;
        const CAPTION_H: i32 = 15;
        const ROW_PAD_Y: i32 = 7;

        let bare = s.id == "solo-1-costs";
        let (head_l, head_m, head_r) = flat_bundle_heads(s);

        self.pane([2, 87, 422, 28], 0, RAIL, None)?;
        self.fill([2, 114, 422, 1], LINE)?;
        self.text([KEY_X, 87, KEY_W, 28], head_l, 12, false, TEXT_3, false)?;
        self.text([OPTS_X, 87, 176, 28], head_m, 12, false, TEXT_3, false)?;
        if !head_r.is_empty() {
            self.text_right(OPTS_X + OPTS_W, 87, 28, head_r, 12, false, TEXT_3)?;
        }

        struct Bundle<'a> {
            row: &'a tools::Row,
            token_rows: Vec<Vec<(usize, i32, i32, i32)>>,
            bw: i32,
            bh: i32,
            unit_w: i32,
        }
        struct FlatRow<'a> {
            key: &'a str,
            key_size: i32,
            show_captions: bool,
            bare: bool,
            bare_rows: Vec<Vec<(&'a tools::Reward, i32, i32, i32)>>,
            fallback: Option<&'a str>,
            bundle_lines: Vec<(Vec<Bundle<'a>>, i32)>,
            h: i32,
        }

        let mut rows = Vec::with_capacity(s.groups.len());
        for g in &s.groups {
            let key = if s.id == "true-damage" {
                g.title.split(", ").next().unwrap_or(&g.title).trim()
            } else {
                g.title.trim()
            };
            let key_size = if s.id == "expected-unexpectedness" { 14 } else { 15 };

            if bare {
                let mut bare_rows: Vec<Vec<(&tools::Reward, i32, i32, i32)>> = Vec::new();
                let mut cur: Vec<(&tools::Reward, i32, i32, i32)> = Vec::new();
                let mut used = 0;
                for r in &g.rows {
                    for reward in &r.rewards {
                        let (w, pill_w, h) = self.reward_token_size(reward, OPTS_W)?;
                        let next = if cur.is_empty() { w } else { used + REWARD_GAP + w };
                        if !cur.is_empty() && next > OPTS_W {
                            bare_rows.push(std::mem::take(&mut cur));
                            used = w;
                        } else {
                            used = next;
                        }
                        cur.push((reward, w, pill_w, h));
                    }
                }
                if !cur.is_empty() {
                    bare_rows.push(cur);
                }
                let fallback = bare_rows
                    .is_empty()
                    .then(|| g.rows.first().map(|r| r.label.as_str()).unwrap_or("None"));
                let content_h = if bare_rows.is_empty() {
                    24
                } else {
                    bare_rows
                        .iter()
                        .enumerate()
                        .map(|(i, row)| {
                            row.iter().map(|token| token.3).max().unwrap_or(REWARD_ICON)
                                + if i > 0 { REWARD_ROW_GAP } else { 0 }
                        })
                        .sum()
                };
                let h = (content_h + 2 * ROW_PAD_Y).max(50);
                rows.push(FlatRow {
                    key,
                    key_size,
                    show_captions: false,
                    bare: true,
                    bare_rows,
                    fallback,
                    bundle_lines: Vec::new(),
                    h,
                });
                continue;
            }

            let show_captions = {
                let mut first: Option<&str> = None;
                let mut differs = false;
                for r in &g.rows {
                    let v = r.value.trim();
                    if v.is_empty() {
                        continue;
                    }
                    match first {
                        None => first = Some(v),
                        Some(f) if f != v => {
                            differs = true;
                            break;
                        }
                        _ => {}
                    }
                }
                differs
            };

            let inner_max = OPTS_W - 2 * BUNDLE_PAD;
            let mut bundle_lines: Vec<(Vec<Bundle<'_>>, i32)> = Vec::new();
            let mut line: Vec<Bundle<'_>> = Vec::new();
            let mut line_w = 0;
            let mut line_h = 0;

            for r in &g.rows {
                if r.rewards.is_empty() {
                    continue;
                }
                let token_rows = self.reward_token_rows_gap(&r.rewards, inner_max, TOKEN_GAP)?;
                let content_w = token_rows
                    .iter()
                    .map(|tr| {
                        tr.iter().map(|&(_, w, _, _)| w).sum::<i32>()
                            + tr.len().saturating_sub(1) as i32 * TOKEN_GAP
                    })
                    .max()
                    .unwrap_or(REWARD_ICON);
                let inner_h = reward_rows_height(&token_rows);
                let bw = (content_w + 2 * BUNDLE_PAD).min(OPTS_W);
                let bh = inner_h + 2 * BUNDLE_PAD;
                let cap_w = if show_captions && !r.value.is_empty() {
                    (self
                        .font()?
                        .measure(&r.value, self.px(12), r.condition == "Jackpot")
                        .map_err(|e| e.to_string())?
                        / self.scale)
                        .ceil() as i32
                        + 4
                } else {
                    0
                };
                let unit_w = bw.max(cap_w).min(OPTS_W);
                let unit_h = bh + if show_captions { CAPTION_GAP + CAPTION_H } else { 0 };
                let next_w = if line.is_empty() {
                    unit_w
                } else {
                    line_w + BUNDLE_GAP + unit_w
                };
                if !line.is_empty() && next_w > OPTS_W {
                    bundle_lines.push((std::mem::take(&mut line), line_h));
                    line_w = unit_w;
                    line_h = unit_h;
                } else {
                    line_w = next_w;
                    line_h = line_h.max(unit_h);
                }
                line.push(Bundle {
                    row: r,
                    token_rows,
                    bw,
                    bh,
                    unit_w,
                });
            }
            if !line.is_empty() {
                bundle_lines.push((line, line_h));
            }
            let content_h: i32 = bundle_lines.iter().map(|(_, lh)| *lh).sum::<i32>()
                + bundle_lines.len().saturating_sub(1) as i32 * LINE_GAP;
            let h = (content_h + 2 * ROW_PAD_Y).max(50);
            rows.push(FlatRow {
                key,
                key_size,
                show_captions,
                bare: false,
                bare_rows: Vec::new(),
                fallback: None,
                bundle_lines,
                h,
            });
        }

        let top_y = 115;
        let mut room = self.height - top_y - 6;
        let visible = rows
            .iter()
            .rev()
            .take_while(|row| {
                room -= row.h;
                room >= 0
            })
            .count();
        let start = self.scroll_start(top_y, rows.len(), visible);
        let mut y = top_y;
        let last_idx = rows.len().saturating_sub(1);
        for (idx, row) in rows.into_iter().enumerate().skip(start) {
            if y + row.h > self.height - 6 {
                break;
            }
            self.fill([DIV_X, y + 6, 1, (row.h - 12).max(16)], SLAB_LINE)?;
            self.text(
                [KEY_X, y + ROW_PAD_Y, KEY_W - 6, 38],
                row.key,
                row.key_size,
                true,
                INK,
                false,
            )?;

            if row.bare {
                if let Some(msg) = row.fallback {
                    self.text([OPTS_X, y + ROW_PAD_Y, OPTS_W, 34], msg, 13, false, MUTED, false)?;
                } else {
                    let mut ty = y + ROW_PAD_Y;
                    for tr in row.bare_rows {
                        let mut tx = OPTS_X;
                        let row_h = tr.iter().map(|token| token.3).max().unwrap_or(REWARD_ICON);
                        for (reward, w, pill_w, chip_h) in tr {
                            self.reward_token(tx, ty, w, pill_w, chip_h, reward)?;
                            tx += w + REWARD_GAP;
                        }
                        ty += row_h + REWARD_ROW_GAP;
                    }
                }
            } else {
                let mut ly = y + ROW_PAD_Y;
                for (bundles, lh) in row.bundle_lines {
                    let mut ux = OPTS_X;
                    for b in bundles {
                        let jackpot = b.row.condition == "Jackpot";
                        let bx = ux + (b.unit_w - b.bw) / 2;
                        let border = if jackpot {
                            mix_rgb(GOLD, LINE, 140)
                        } else {
                            LINE
                        };
                        self.slab([bx, ly, b.bw, b.bh], 4, DEEP_WELL, Some(border))?;
                        let mut ty = ly + BUNDLE_PAD;
                        for tr in b.token_rows {
                            let mut tx = bx + BUNDLE_PAD;
                            let row_h = reward_row_height(&tr);
                            for (ri, w, pill_w, chip_h) in tr {
                                self.reward_token(tx, ty, w, pill_w, chip_h, &b.row.rewards[ri])?;
                                tx += w + TOKEN_GAP;
                            }
                            ty += row_h + REWARD_ROW_GAP;
                        }
                        if row.show_captions && !b.row.value.is_empty() {
                            self.text(
                                [ux, ly + b.bh + CAPTION_GAP, b.unit_w, CAPTION_H],
                                &b.row.value,
                                12,
                                jackpot,
                                if jackpot { GOLD } else { MUTED },
                                true,
                            )?;
                        }
                        ux += b.unit_w + BUNDLE_GAP;
                    }
                    ly += lh + LINE_GAP;
                }
            }

            if idx < last_idx {
                self.fill([12, y + row.h - 1, 400, 1], LINE)?;
            }
            y += row.h;
        }
        Ok(())
    }

    /// Pattern A (Flatten) for Opening encounters: flat scrollable list with inline odds %.
    fn flat_encounters(&mut self, s: &Sheet) -> Result<(), String> {
        self.pane([2, 87, 422, 28], 0, RAIL, None)?;
        self.fill([2, 114, 422, 1], LINE)?;
        self.text([12, 87, 320, 28], "Encounter", 12, false, TEXT_3, false)?;
        self.text_right(412, 87, 28, "Odds", 12, false, TEXT_3)?;
        let p = self.panel;
        let need_retry = p.bamboo.guide.is_none() && p.bamboo.status == bamboo::GuideStatus::Failed;
        if need_retry {
            self.text([12, 118, 350, 24], "Couldn't load Tech Vault notes.", 12, false, MUTED, false)?;
            let retry = [385, 118, 28, 24];
            let hot = self.hit(retry, Action::BambooGuideRetry);
            self.slab(retry, 4, if hot { HOVER } else { WELL }, Some(if hot { SAGE } else { LINE }))?;
            self.glyph(inset(retry, 6), Glyph::Retry, MUTED)?;
            self.fill([2, 144, 422, 1], LINE)?;
        }

        struct EncNote {
            date: String,
            lines: Vec<String>,
        }
        struct EncRow<'a> {
            row: &'a tools::Row,
            odds: &'a str,
            desc: Vec<String>,
            note: Option<EncNote>,
            h: i32,
        }
        let selected_idx = p.tools.encounter_selected;
        let tips: &[crate::tft::model::BambooTip] = p
            .bamboo
            .guide
            .as_ref()
            .map_or(&[], |guide| guide.tips.as_slice());
        let mut items = Vec::new();
        let mut index = 0usize;
        for g in &s.groups {
            for r in &g.rows {
                let desc = self.wrap(&r.value, 304, 12)?;
                let note = if selected_idx == Some(index) {
                    match r.host.as_deref().and_then(|host| bamboo::encounter_tip(tips, host)) {
                        Some(tip) => Some(EncNote {
                            date: format_tip_date(&tip.date),
                            lines: self.wrap(&tip.text, 304, 12)?,
                        }),
                        None => None,
                    }
                } else {
                    None
                };
                let note_h = note.as_ref().map_or(0, |note| 30 + note.lines.len() as i32 * 16);
                let text_h = 18 + desc.len() as i32 * 16 + note_h;
                let h = (text_h + 14).max(46);
                items.push(EncRow {
                    row: r,
                    odds: g.title.as_str(),
                    desc,
                    note,
                    h,
                });
                index += 1;
            }
        }

        let top_y = if need_retry { 145 } else { 115 };
        let bottom = self.height - 6;
        let view_h = (bottom - top_y).max(1);
        let content_h: i32 = items.iter().map(|item| item.h).sum();
        let mut scroll_y = self.scroll_pixels_between(top_y, bottom, content_h, 44);
        if let Some(idx) = selected_idx.filter(|&idx| idx < items.len()) {
            let sel_top: i32 = items[..idx].iter().map(|item| item.h).sum();
            let sel_bottom = sel_top + items[idx].h;
            let max_scroll = (content_h - view_h).max(0);
            let (low, high) = if items[idx].h > view_h {
                (sel_top, sel_bottom - view_h)
            } else {
                (sel_bottom - view_h, sel_top)
            };
            let clamped = scroll_y.clamp(
                low.clamp(0, max_scroll).min(high.clamp(0, max_scroll)),
                low.clamp(0, max_scroll).max(high.clamp(0, max_scroll)),
            );
            if clamped != scroll_y {
                scroll_y = clamped;
                if content_h > view_h {
                    if let Some((thumb, limit)) = self.scrollbar {
                        let thumb_y = top_y + (view_h - thumb[3]) * scroll_y / (content_h - view_h);
                        self.scrollbar = Some(([thumb[0], thumb_y, thumb[2], thumb[3]], limit));
                    }
                }
            }
        }
        let last_idx = items.len().saturating_sub(1);
        self.clip_scroll(top_y, bottom, |canvas| {
            let mut y = top_y - scroll_y;
            for (idx, item) in items.iter().enumerate() {
                if y >= bottom {
                    break;
                }
                if y + item.h > top_y {
                    let selected = selected_idx == Some(idx);
                    let row_hot = canvas.hit([6, y, 404, item.h], Tool(Edit::Encounter(idx)));
                    if selected {
                        canvas.fill([2, y, 416, item.h], 0x14c5e39e)?;
                        canvas.fill([2, y, 3, item.h], SAGE)?;
                    } else if row_hot {
                        canvas.wash([2, y, 416, item.h], 0x574e963e, 0x1228603c, true)?;
                    }
                    let ib = if item.note.is_some() {
                        [12, y + 8, 28, 28]
                    } else {
                        [12, y + (item.h - 28) / 2, 28, 28]
                    };
                    canvas.slab(ib, 4, DEEP_WELL, None)?;
                    if let Some(id) = item
                        .row
                        .icons
                        .first()
                        .filter(|id| p.icons.get(*id).is_some_and(Option::is_some))
                    {
                        let hot = if asset(p, id).is_some() {
                            canvas.hit(ib, Detail(id.clone()))
                        } else {
                            false
                        };
                        canvas.icon(ib, id)?;
                        canvas.slab(ib, 4, 0, Some(if hot { SAGE } else { 0x28ffffff }))?;
                    } else {
                        canvas.glyph(inset(ib, 5), Glyph::Gem, MUTED)?;
                        canvas.slab(ib, 4, 0, Some(0x28ffffff))?;
                    }
                    let text_h = 18 + item.desc.len() as i32 * 16
                        + item.note.as_ref().map_or(0, |note| 30 + note.lines.len() as i32 * 16);
                    let top = if item.note.is_some() { y + 12 } else { y + (item.h - text_h) / 2 };
                    canvas.text([49, top, 304, 18], &item.row.label, 13, true, INK, false)?;
                    for (j, line) in item.desc.iter().enumerate() {
                        canvas.text([49, top + 18 + j as i32 * 16, 304, 16], line, 12, false, MUTED, false)?;
                    }
                    if let Some(note) = &item.note {
                        let mut ny = top + 18 + item.desc.len() as i32 * 16 + 4;
                        canvas.fill([49, ny, 304, 1], LINE)?;
                        ny += 9;
                        // Mirrors the Bamboo tip date shown in src/full-app/tft/TftCompDetail.tsx.
                        canvas.text([49, ny, 304, 16], &format!("Bamboo, {}", note.date), 12, true, SAGE, false)?;
                        ny += 16;
                        for (j, line) in note.lines.iter().enumerate() {
                            canvas.text([49, ny + j as i32 * 16, 304, 16], line, 12, false, INK, false)?;
                        }
                    }
                    canvas.text_right(412, y, item.h, item.odds, 12, true, TEXT_3)?;
                    if idx < last_idx {
                        canvas.fill([12, y + item.h - 1, 400, 1], LINE)?;
                    }
                }
                y += item.h;
            }
            Ok(())
        })
    }

    /// R20-OB static Cheat Code sheet: stage + tier view filters, reward banner, fixed 4-step beats.
    fn cheat_code(&mut self, s: &Sheet) -> Result<(), String> {
        if s.groups.is_empty() {
            return Ok(());
        }
        let selected = self.panel.tools.selected_group(s);
        let group = &s.groups[selected];
        let tier = self.panel.tools.cheat_tier.min(2);
        let tier_labels = ["Silver", "Gold", "Prismatic"];
        let tier_icons = ["DA_CheatCode", "DA_CheatCodeGold", "DA_CheatCodePrismatic"];
        let tier_label = tier_labels[tier];

        let mut y = 87;
        self.pane([2, y, 422, 44], 0, BASE, None)?;
        self.fill([2, y + 44, 422, 1], LINE)?;
        let stage_y = y + 9;
        self.text([12, stage_y, 36, 26], "Stage", 12, false, TEXT_3, false)?;
        let mut px = 50;
        for (gi, g) in s.groups.iter().enumerate() {
            let stage_label = g
                .title
                .strip_prefix("Stages ")
                .or_else(|| g.title.strip_prefix("Stage "))
                .unwrap_or(&g.title)
                .trim();
            let tw = (self
                .font()?
                .measure(stage_label, self.px(12), gi == selected)
                .map_err(|e| e.to_string())?
                / self.scale)
                .ceil() as i32;
            let pw = (tw + 18).max(30);
            self.stage_pill(
                [px, stage_y, pw, 26],
                stage_label,
                Tool(Edit::Select(gi)),
                gi == selected,
            )?;
            px += pw + 6;
        }
        let codes: Vec<_> = group
            .rows
            .iter()
            .filter(|r| r.rewards.is_empty())
            .filter_map(|r| {
                let steps = cheat_steps(&r.label);
                (!steps.is_empty()).then_some((r, steps))
            })
            .collect();
        let meta = if codes.len() == 1 {
            "1 code".into()
        } else {
            format!("{} codes", codes.len())
        };
        self.text_right(414, stage_y, 26, &meta, 12, false, TEXT_3)?;
        y += 45;

        self.pane([2, y, 422, 42], 0, BASE, None)?;
        self.fill([2, y + 42, 422, 1], LINE)?;
        self.text([12, y + 7, 36, 28], "Tier", 12, false, TEXT_3, false)?;
        let chip_x = 50;
        let gap = 6;
        let chip_w = (414 - chip_x - gap * 2) / 3;
        for (i, label) in tier_labels.iter().enumerate() {
            let b = [chip_x + i as i32 * (chip_w + gap), y + 7, chip_w, 28];
            self.selector_chip(
                b,
                Some(tier_icons[i]),
                label,
                Tool(Edit::CheatTier(i)),
                i == tier,
            )?;
        }
        y += 43;

        let reward_row = group
            .rows
            .iter()
            .find(|r| !r.rewards.is_empty() && r.value.eq_ignore_ascii_case(tier_label));
        if let Some(row) = reward_row {
            let mut sizes = Vec::new();
            for reward in &row.rewards {
                sizes.push(self.reward_token_size(reward, 130)?);
            }
            let h = sizes.iter().map(|(_, _, h)| *h).max().unwrap_or(36).max(36);
            let tone = match tier {
                0 => 0xffd5dee6,
                1 => GOLD,
                _ => 0xffc084fc,
            };
            self.pane([2, y, 422, h], 0, BASE, None)?;
            self.fill([2, y, 3, h], tone)?;
            self.text([12, y, 130, h], &format!("{tier_label} reward"), 12, true, tone, false)?;
            let token_gap = 6;
            let total = sizes.iter().map(|(w, _, _)| *w).sum::<i32>()
                + token_gap * (sizes.len() as i32 - 1).max(0);
            let mut tx = (414 - total).max(140);
            for (i, (w, pill, h)) in sizes.into_iter().enumerate() {
                self.reward_token(tx, y + 1, w, pill, h, &row.rewards[i])?;
                tx += w + token_gap;
            }
            y += h + 1;
        } else {
            y += 1;
        }

        for (ci, (row, steps)) in codes.iter().enumerate() {
            let beats = cheat_beats(steps);
            let block_h = 26 + beats.len() as i32 * 37 + 6;
            if y + block_h > self.height - 6 {
                break;
            }
            self.pane([2, y, 422, block_h], 0, BASE, None)?;
            let name = if codes.len() > 1 {
                format!("Alt {}: {}", ci + 1, row.value)
            } else {
                format!("Code: {}", row.value)
            };
            self.text([12, y + 3, 300, 22], &name, 12, true, INK, false)?;
            let mut ry = y + 26;
            for (bi, beat) in beats.iter().enumerate() {
                let start = bi * 4 + 1;
                let end = start + beat.len() - 1;
                self.text([12, ry, 34, 32], &format!("{start}-{end}"), 12, false, TEXT_3, false)?;
                let cell_x = 51;
                let cell_gap = 5;
                let cell_w = (400 - 34 - 20) / 4;
                for (j, &(number, step)) in beat.iter().enumerate() {
                    let (label, icon, color) = cheat_action(step);
                    let x = cell_x + j as i32 * (cell_w + cell_gap);
                    let cell = [x, ry, cell_w, 32];
                    self.slab(
                        cell,
                        4,
                        (color & 0xffffff) | 0x1f000000,
                        Some((color & 0xffffff) | 0x66000000),
                    )?;
                    if let Some(icon) = icon {
                        self.icon([x + 6, ry + 8, 16, 16], icon)?;
                    } else {
                        self.glyph([x + 6, ry + 8, 16, 16], Glyph::Trash, LOSS)?;
                    }
                    self.text([x + 26, ry, cell_w - 48, 32], label, 12, true, INK, false)?;
                    self.text_right(x + cell_w - 5, ry, 32, &number.to_string(), 12, false, TEXT_3)?;
                }
                ry += 37;
            }
            self.fill([12, y + block_h - 1, 400, 1], LINE)?;
            y += block_h + 1;
        }
        Ok(())
    }

    /// Pattern B (Selector): chip/pill selector bar + ONE flat table of rows (no nested dropdowns).
    fn selector_sheet(&mut self, s: &Sheet) -> Result<(), String> {
        if s.groups.is_empty() {
            return Ok(());
        }
        let selected = self.panel.tools.selected_group(s);
        let group = &s.groups[selected];

        let mut y = 87;
        match s.id.as_str() {
            "orbs" => {
                let tiers = tools::orb_tiers(s);
                let active_tier = tiers
                    .iter()
                    .position(|t| t.groups.iter().any(|&(g, _)| g == selected))
                    .unwrap_or(0);
                self.pane([2, y, 422, 89], 0, BASE, None)?;
                self.fill([2, y + 89, 422, 1], LINE)?;

                let n = tiers.len().max(1) as i32;
                let chip_w = (402 - (n - 1) * 6) / n;
                for (ti, tier) in tiers.iter().enumerate() {
                    let b = [12 + ti as i32 * (chip_w + 6), y + 10, chip_w, 36];
                    self.selector_chip(
                        b,
                        tier.icon,
                        tier.name,
                        Tool(Edit::Orb(ti)),
                        ti == active_tier,
                    )?;
                }

                let stage_y = y + 54;
                self.text([12, stage_y, 38, 26], "Stage", 12, false, TEXT_3, false)?;
                let mut px = 52;
                if let Some(tier) = tiers.get(active_tier) {
                    for &(gi, stage_label) in &tier.groups {
                        let tw = (self
                            .font()?
                            .measure(stage_label, self.px(12), gi == selected)
                            .map_err(|e| e.to_string())?
                            / self.scale)
                            .ceil() as i32;
                        let pw = (tw + 20).max(34);
                        self.stage_pill(
                            [px, stage_y, pw, 26],
                            stage_label,
                            Tool(Edit::Select(gi)),
                            gi == selected,
                        )?;
                        px += pw + 6;
                    }
                }
                let count = format!("{} drops", group.rows.len());
                self.text_right(414, stage_y, 26, &count, 12, false, TEXT_3)?;
                y += 90;
            }
            "pve" => {
                self.pane([2, y, 422, 44], 0, BASE, None)?;
                self.fill([2, y + 44, 422, 1], LINE)?;
                let stage_y = y + 9;
                self.text([12, stage_y, 36, 26], "Stage", 12, false, TEXT_3, false)?;
                let mut px = 50;
                for (gi, g) in s.groups.iter().enumerate() {
                    let (stage_label, _) = split_pve_title(&g.title);
                    let tw = (self
                        .font()?
                        .measure(stage_label, self.px(12), gi == selected)
                        .map_err(|e| e.to_string())?
                        / self.scale)
                        .ceil() as i32;
                    let pw = (tw + 16).max(26);
                    self.stage_pill(
                        [px, stage_y, pw, 26],
                        stage_label,
                        Tool(Edit::Select(gi)),
                        gi == selected,
                    )?;
                    px += pw + 5;
                }
                let (_, boss) = split_pve_title(&group.title);
                let meta = if boss.is_empty() {
                    format!("{} drops", group.rows.len())
                } else {
                    boss.to_owned()
                };
                self.text_right(414, stage_y, 26, &meta, 12, false, TEXT_3)?;
                y += 45;
            }
            _ => {}
        }

        let (head_l, head_r) = ("Reward", if s.id == "pve" && group.title.contains("Dragon") { "Monster health" } else { "Chance" });
        self.pane([2, y, 422, 28], 0, RAIL, None)?;
        self.fill([2, y + 27, 422, 1], LINE)?;
        self.text([12, y, 260, 28], head_l, 12, false, TEXT_3, false)?;
        self.text_right(412, y, 28, head_r, 12, false, TEXT_3)?;
        y += 28;

        let right_w = 64;
        let reward_w = (400 - right_w - 8).max(REWARD_ICON);

        enum SelContent {
    Tokens(Vec<Vec<(usize, i32, i32, i32)>>),
            Code(Vec<String>),
        }
        let mut items = Vec::with_capacity(group.rows.len());
        for r in &group.rows {
            if !r.rewards.is_empty() {
                let token_rows = self.reward_token_rows(&r.rewards, reward_w)?;
                let tokens_h = reward_rows_height(&token_rows);
                items.push((r, SelContent::Tokens(token_rows), (tokens_h + 16).max(50)));
            } else {
                let parts = self.wrap(&r.label, reward_w, 13)?;
                let h = (parts.len() as i32 * 19 + 14).max(40);
                items.push((r, SelContent::Code(parts), h));
            }
        }

        let mut room = self.height - y - 6;
        let visible = items
            .iter()
            .rev()
            .take_while(|(_, _, h)| {
                room -= h;
                room >= 0
            })
            .count();
        let start = self.scroll_start(y, items.len(), visible);
        let last_idx = items.len().saturating_sub(1);
        for (idx, (r, content, h)) in items.into_iter().enumerate().skip(start) {
            if y + h > self.height - 6 {
                break;
            }
            match content {
                SelContent::Tokens(token_rows) => {
                    let tokens_h = reward_rows_height(&token_rows);
                    let mut ty = y + (h - tokens_h) / 2;
                    for row in token_rows {
                        let row_h = reward_row_height(&row);
                        let mut tx = 12;
                        for (ri, w, pill_w, chip_h) in row {
                            self.reward_token(tx, ty, w, pill_w, chip_h, &r.rewards[ri])?;
                            tx += w + REWARD_GAP;
                        }
                        ty += row_h + REWARD_ROW_GAP;
                    }
                }
                SelContent::Code(parts) => {
                    let top = y + (h - parts.len() as i32 * 19) / 2;
                    for (j, line) in parts.iter().enumerate() {
                        self.text([12, top + j as i32 * 19, reward_w, 19], line, 13, false, INK, false)?;
                    }
                }
            }
            if !r.value.is_empty() {
                let tone = rarity(&r.value);
                let (val_size, val_ink) = if let Some(t) = tone {
                    (14, rarity_ink(t))
                } else if r.value == "–" {
                    (15, TEXT_3)
                } else {
                    (15, INK)
                };
                self.text_right(412, y, h, &r.value, val_size, true, val_ink)?;
            }
            if idx < last_idx {
                self.fill([12, y + h - 1, 400, 1], LINE)?;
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

const PRISMATIC_CARD_X: i32 = 10;
const PRISMATIC_CARD_W: i32 = 404;
const PRISMATIC_INNER_X: i32 = 22;
const PRISMATIC_INNER_W: i32 = 380;
const PRISMATIC_GAP: i32 = 8;
const PRISMATIC_SCROLL_STEP: i32 = 44;
const PRISMATIC_COLLAPSED_H: i32 = 46;
const PRISMATIC_STAGE_W: i32 = 86;
const PRISMATIC_REWARD_X: i32 = PRISMATIC_INNER_X + PRISMATIC_STAGE_W;
const PRISMATIC_REWARD_W: i32 = PRISMATIC_INNER_W - PRISMATIC_STAGE_W;

#[derive(Clone, Copy)]
enum Emblem<'a> {
    Trait(&'a str),
    Icon(&'a str),
    Fallback,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum GoalVisual {
    Glyph(Glyph, u32),
    GoldIcon,
}

fn prismatic_accent(title: &str, idx: usize) -> u32 {
    match title {
        "Heartsteel" => 0xffd5dee6,
        "Ionic Spark" => 0xffe8a4ff,
        "K/DA" => 0xfff284c6,
        "Pentakill" => GOLD,
        "True Damage" => 0xff8fd0e6,
        _ => [0xffd5dee6, 0xffe8a4ff, 0xfff284c6, GOLD, 0xff8fd0e6][idx % 5],
    }
}

fn prismatic_emblem<'a>(p: &'a Panel, g: &'a tools::Group) -> Emblem<'a> {
    if let Some(id) = p.catalog.as_ref().and_then(|c| {
        c.assets
            .traits
            .iter()
            .find(|(_, a)| a.name.eq_ignore_ascii_case(&g.title))
            .map(|(id, _)| id.as_str())
    }) {
        if p.icons.get(id).is_some_and(Option::is_some) {
            return Emblem::Trait(id);
        }
    }
    for r in &g.rows {
        for id in r
            .rewards
            .iter()
            .filter_map(|item| item.icon.as_deref())
            .chain(r.icons.iter().map(String::as_str))
        {
            if p.icons.get(id).is_some_and(Option::is_some) {
                return Emblem::Icon(id);
            }
        }
    }
    Emblem::Fallback
}

fn goal_visual(key: Option<&str>, accent: u32) -> Option<GoalVisual> {
    match key?.trim() {
        "combat" => Some(GoalVisual::Glyph(Glyph::Swords, accent)),
        "damage-physical" => Some(GoalVisual::Glyph(Glyph::Bag, 0xffe06c4e)),
        "damage-magic" => Some(GoalVisual::Glyph(Glyph::Wand, 0xff4ea8de)),
        "mitigated" => Some(GoalVisual::Glyph(Glyph::Crest, 0xff5fcfb4)),
        "heal" => Some(GoalVisual::Glyph(Glyph::Heart, 0xff6fd29a)),
        "gold" => Some(GoalVisual::GoldIcon),
        "star" => Some(GoalVisual::Glyph(Glyph::Star, 0xffffd477)),
        "signature" => Some(GoalVisual::Glyph(Glyph::Crystal, 0xffe8a4ff)),
        "units" => Some(GoalVisual::Glyph(Glyph::Group, 0xff8fd0e6)),
        _ => None,
    }
}

fn goal_tone(key: Option<&str>, accent: u32) -> u32 {
    match goal_visual(key, accent) {
        Some(GoalVisual::Glyph(_, c)) => c,
        Some(GoalVisual::GoldIcon) => GOLD,
        None => accent,
    }
}

fn format_goal_qty(qty: Option<&str>, icon: Option<&str>) -> Option<String> {
    let raw = qty?.trim();
    if raw.is_empty() {
        return None;
    }
    if raw.ends_with('×') {
        return Some(raw.to_owned());
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 2
        && matches!(bytes[bytes.len() - 1], b'x' | b'X')
        && bytes[bytes.len() - 2].is_ascii_digit()
    {
        return Some(format!("{}×", &raw[..raw.len() - 1]));
    }
    if matches!(icon, Some("combat" | "gold" | "signature" | "units"))
        && raw.bytes().all(|b| b.is_ascii_digit())
    {
        Some(format!("{raw}×"))
    } else {
        Some(raw.to_owned())
    }
}

fn compact_qty(qty: &str) -> String {
    if let Some(prefix) = qty.strip_suffix(",000") {
        if !prefix.is_empty() && prefix.bytes().all(|b| b.is_ascii_digit()) {
            return format!("{prefix}k");
        }
    }
    qty.to_owned()
}

struct StackedGoal {
    qty: Option<String>,
    qty_w: i32,
    visual: Option<GoalVisual>,
    tone: u32,
    lines: Vec<String>,
    h: i32,
}

enum QuestWell<'a> {
    None,
    StatGrid { cols: usize, cell_h: i32, goals: &'a [tools::Goal], h: i32 },
    Stacked { goals: Vec<StackedGoal>, accent: u32, h: i32 },
    Text { lines: Vec<String>, h: i32 },
}

enum StageKind {
    Rail {
        stage_lines: Vec<String>,
        kind_label: Option<(&'static str, bool)>,
        tokens: Vec<Vec<(usize, i32, i32, i32)>>,
        fallback: Vec<String>,
    },
    Legacy {
        label_lines: Vec<String>,
        tokens: Vec<Vec<(usize, i32, i32, i32)>>,
    },
}

struct StageLayout<'a> {
    row: &'a tools::Row,
    kind: StageKind,
    h: i32,
}

struct PrismaticCard<'a> {
    index: usize,
    group: &'a tools::Group,
    accent: u32,
    expanded: bool,
    head_h: i32,
    sub_lines: Vec<String>,
    well: QuestWell<'a>,
    reward_lines: Vec<String>,
    reward_h: i32,
    stages: Vec<StageLayout<'a>>,
    h: i32,
}

fn prismatic_content_height(cards: &[PrismaticCard<'_>]) -> i32 {
    cards.iter().map(|c| c.h).sum::<i32>()
        + cards.len().saturating_sub(1) as i32 * PRISMATIC_GAP
}

impl Canvas<'_> {
    #[cfg(test)]
    pub(in crate::overlay::render::tft) fn prismatic_measure(
        &self,
        s: &Sheet,
    ) -> Result<(Vec<i32>, i32), String> {
        let mut cards = Vec::with_capacity(s.groups.len());
        for (i, g) in s.groups.iter().enumerate() {
            cards.push(self.measure_prismatic_card(i, g)?);
        }
        let content_h = prismatic_content_height(&cards);
        let heights = cards.into_iter().map(|c| c.h).collect();
        Ok((heights, content_h))
    }

    fn prismatic(&mut self, s: &Sheet) -> Result<(), String> {
        let top = 94;
        let bottom = self.height - 8;
        let mut cards = Vec::with_capacity(s.groups.len());
        for (i, g) in s.groups.iter().enumerate() {
            cards.push(self.measure_prismatic_card(i, g)?);
        }
        let content_h = prismatic_content_height(&cards);
        let scroll_y = self.scroll_pixels(top, content_h, PRISMATIC_SCROLL_STEP);
        self.clip_scroll(top, bottom, |this| {
            let mut y = top - scroll_y;
            for card in &cards {
                if y >= bottom {
                    break;
                }
                if y + card.h > top {
                    if card.expanded {
                        this.draw_prismatic_expanded(y, card)?;
                    } else {
                        this.draw_prismatic_collapsed(y, card)?;
                    }
                }
                y += card.h + PRISMATIC_GAP;
            }
            Ok(())
        })
    }

    fn measure_prismatic_card<'a>(
        &self,
        index: usize,
        group: &'a tools::Group,
    ) -> Result<PrismaticCard<'a>, String> {
        let accent = prismatic_accent(&group.title, index);
        let expanded = self.panel.tools.expanded.contains(&index);
        if !expanded {
            return Ok(PrismaticCard {
                index,
                group,
                accent,
                expanded: false,
                head_h: PRISMATIC_COLLAPSED_H,
                sub_lines: Vec::new(),
                well: QuestWell::None,
                reward_lines: Vec::new(),
                reward_h: 0,
                stages: Vec::new(),
                h: PRISMATIC_COLLAPSED_H,
            });
        }
        let quest_row = group.rows.first();
        let quest = quest_row.and_then(|r| r.quest.as_ref());
        let sub_lines = if let Some(q) = quest.filter(|q| !q.title.trim().is_empty() && !q.goals.is_empty()) {
            let mut lines = self.wrap(q.title.trim(), 302, 12)?;
            lines.truncate(2);
            lines
        } else {
            Vec::new()
        };
        let head_h = if sub_lines.is_empty() {
            54
        } else {
            (33 + sub_lines.len() as i32 * 16 + 7).max(56)
        };
        let well = if let Some(q) = quest.filter(|q| !q.goals.is_empty()) {
            let stat_grid = matches!(q.goals.len(), 3 | 4)
                && q.goals
                    .iter()
                    .all(|g| g.qty.as_deref().is_some_and(|s| !s.trim().is_empty()));
            if stat_grid {
                let cols = if q.goals.len() == 4 { 2 } else { 3 };
                let rows = q.goals.len().div_ceil(cols) as i32;
                let cell_h = if cols == 2 { 50 } else { 54 };
                QuestWell::StatGrid {
                    cols,
                    cell_h,
                    goals: &q.goals,
                    h: rows * cell_h,
                }
            } else {
                let mut stacked = Vec::with_capacity(q.goals.len());
                let mut total = 2;
                for goal in &q.goals {
                    let qty = format_goal_qty(goal.qty.as_deref(), goal.icon.as_deref());
                    let qty_w = if let Some(qs) = &qty {
                        let tw = self
                            .font()?
                            .width(qs, self.px(15))
                            .map_err(|e| e.to_string())?;
                        ((tw / self.scale).ceil() as i32 + 14).clamp(30, 116)
                    } else {
                        0
                    };
                    let visual = goal_visual(goal.icon.as_deref(), accent);
                    let tone = goal_tone(goal.icon.as_deref(), accent);
                    let prefix_w =
                        if qty_w > 0 { qty_w + 8 } else { 0 } + if visual.is_some() { 22 } else { 0 };
                    let text_w = (360 - prefix_w).max(60);
                    let lines = self.wrap(&goal.text, text_w, 13)?;
                    let h = (lines.len().max(1) as i32 * 18 + 14).max(38);
                    total += h;
                    stacked.push(StackedGoal {
                        qty,
                        qty_w,
                        visual,
                        tone,
                        lines,
                        h,
                    });
                }
                let primary = stacked.first().map_or(accent, |g| g.tone);
                QuestWell::Stacked {
                    goals: stacked,
                    accent: primary,
                    h: total,
                }
            }
        } else {
            let text = quest
                .map(|q| q.title.trim())
                .filter(|s| !s.is_empty())
                .or_else(|| quest_row.map(|r| r.label.trim()).filter(|s| !s.is_empty()));
            if let Some(text) = text {
                let lines = self.wrap(text, 360, 13)?;
                let h = (lines.len().max(1) as i32 * 18 + 16).max(36);
                QuestWell::Text { lines, h }
            } else {
                QuestWell::None
            }
        };
        let well_h = match &well {
            QuestWell::None => 0,
            QuestWell::StatGrid { h, .. }
            | QuestWell::Stacked { h, .. }
            | QuestWell::Text { h, .. } => *h,
        };
        let mut stages = Vec::new();
        let mut stages_h = 0;
        for row in group.rows.iter().skip(1) {
            let layout = if let Some(st) = row
                .stage
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let display = stage_display(st);
                let stage_lines = self.wrap(&display, 68, 13)?;
                let kind_label = match row.kind.as_deref().map(str::trim) {
                    Some("plus") => Some(("Plus", true)),
                    Some("base") => Some(("Base", false)),
                    _ => None,
                };
                let stage_h = stage_lines.len().max(1) as i32 * 17
                    + if kind_label.is_some() { 16 } else { 0 };
                let tokens = if !row.rewards.is_empty() {
                    self.reward_token_rows(&row.rewards, PRISMATIC_REWARD_W)?
                } else {
                    Vec::new()
                };
                let tokens_h = if tokens.is_empty() {
                    0
                } else {
                    reward_rows_height(&tokens)
                };
                let fallback = if tokens.is_empty() {
                    self.wrap(&row.label, PRISMATIC_REWARD_W, 13)?
                } else {
                    Vec::new()
                };
                let content_h = tokens_h.max(fallback.len() as i32 * 18);
                let h = stage_h.max(content_h) + 14;
                StageLayout {
                    row,
                    kind: StageKind::Rail {
                        stage_lines,
                        kind_label,
                        tokens,
                        fallback,
                    },
                    h: h.max(48),
                }
            } else {
                let label_lines = self.wrap(&row.label, PRISMATIC_INNER_W, 12)?;
                let tokens = if !row.rewards.is_empty() {
                    self.reward_token_rows(&row.rewards, PRISMATIC_INNER_W)?
                } else {
                    Vec::new()
                };
                let tokens_h = if tokens.is_empty() {
                    0
                } else {
                    reward_rows_height(&tokens)
                };
                let gap = if !label_lines.is_empty() && tokens_h > 0 { 6 } else { 0 };
                let h = 8 + label_lines.len() as i32 * 16 + gap + tokens_h + 8;
                StageLayout {
                    row,
                    kind: StageKind::Legacy {
                        label_lines,
                        tokens,
                    },
                    h: h.max(44),
                }
            };
            stages_h += layout.h;
            stages.push(layout);
        }
        let reward_lines = match quest.map(|q| q.reward.trim()).filter(|s| !s.is_empty()) {
            Some(text) => self.wrap(text, PRISMATIC_INNER_W - 20, 12)?,
            None => Vec::new(),
        };
        let reward_h = if reward_lines.is_empty() {
            0
        } else {
            8 + 16 + reward_lines.len() as i32 * 16 + 8
        };
        let h = head_h
            + if well_h > 0 { 10 + well_h } else { 0 }
            + if reward_h > 0 { 8 + reward_h } else { 0 }
            + if stages_h > 0 { 6 + stages_h } else { 0 }
            + 8;
        Ok(PrismaticCard {
            index,
            group,
            accent,
            expanded: true,
            head_h,
            sub_lines,
            well,
            reward_lines,
            reward_h,
            stages,
            h,
        })
    }

    fn draw_prismatic_emblem(
        &self,
        b: Box2,
        radius: i32,
        pad: i32,
        accent: u32,
        emblem: Emblem<'_>,
    ) -> Result<(), String> {
        match emblem {
            Emblem::Trait(id) => {
                self.slab(b, radius, accent, Some(0x52ffffff))?;
                self.icon(inset(b, pad), id)
            }
            Emblem::Icon(id) => {
                self.slab(b, radius, DEEP_WELL, Some((accent & 0xffffff) | 0x88000000))?;
                self.icon(inset(b, 2), id)
            }
            Emblem::Fallback => {
                self.slab(b, radius, DEEP_WELL, Some((accent & 0xffffff) | 0x88000000))?;
                self.glyph(inset(b, pad), Glyph::Crystal, accent)
            }
        }
    }

    fn draw_goal_visual(&self, b: Box2, vis: GoalVisual) -> Result<(), String> {
        match vis {
            GoalVisual::Glyph(g, color) => self.glyph(b, g, color),
            GoalVisual::GoldIcon => {
                if self.panel.icons.get("assistgivegold").is_some_and(Option::is_some) {
                    self.icon(b, "assistgivegold")
                } else {
                    self.glyph(b, Glyph::Coin, GOLD)
                }
            }
        }
    }

    fn draw_prismatic_collapsed(&mut self, y: i32, card: &PrismaticCard<'_>) -> Result<(), String> {
        let b = [PRISMATIC_CARD_X, y, PRISMATIC_CARD_W, card.h];
        let hot = self.hit(b, Tool(Edit::Group(card.index)));
        self.pane(
            b,
            6,
            if hot { HOVER } else { RAISED },
            Some(if hot { SAGE } else { SLAB_LINE }),
        )?;
        let emblem = prismatic_emblem(self.panel, card.group);
        self.draw_prismatic_emblem([PRISMATIC_CARD_X + 10, y + 10, 26, 26], 4, 4, card.accent, emblem)?;
        let title_w = ((self
            .font()?
            .width(&card.group.title, self.px(14))
            .map_err(|e| e.to_string())?
            / self.scale)
            .ceil() as i32
            + 6)
        .min(160);
        self.text(
            [PRISMATIC_CARD_X + 44, y, title_w, card.h],
            &card.group.title,
            14,
            true,
            if hot { SAGE } else { INK },
            false,
        )?;
        let peek_left = PRISMATIC_CARD_X + 44 + title_w + 8;
        let peek_right = PRISMATIC_CARD_X + PRISMATIC_CARD_W - 28;
        let max_peek = peek_right - peek_left;
        if let Some(q) = card
            .group
            .rows
            .first()
            .and_then(|r| r.quest.as_ref())
            .filter(|q| !q.goals.is_empty() && max_peek >= 80)
        {
            self.draw_prismatic_peek(y + 11, peek_right, max_peek, card.accent, &q.goals)?;
        }
        self.glyph(
            [PRISMATIC_CARD_X + PRISMATIC_CARD_W - 24, y + 15, 16, 16],
            Glyph::Next,
            if hot { SAGE } else { MUTED },
        )
    }

    fn draw_prismatic_peek(
        &self,
        y: i32,
        right: i32,
        max_w: i32,
        accent: u32,
        goals: &[tools::Goal],
    ) -> Result<(), String> {
        let all_qty = matches!(goals.len(), 3 | 4)
            && goals
                .iter()
                .all(|g| g.qty.as_deref().is_some_and(|s| !s.trim().is_empty()));
        if all_qty {
            let mut parts = Vec::with_capacity(goals.len());
            let mut total = 14;
            for (i, goal) in goals.iter().enumerate() {
                let qty = compact_qty(goal.qty.as_deref().unwrap_or("").trim());
                let vis = goal_visual(goal.icon.as_deref(), accent);
                let tone = goal_tone(goal.icon.as_deref(), accent);
                let qw = (self
                    .font()?
                    .width(&qty, self.px(12))
                    .map_err(|e| e.to_string())?
                    / self.scale)
                    .ceil() as i32
                    + 2;
                let iw = if vis.is_some() { 14 } else { 0 };
                let seg_w = iw + qw;
                if i > 0 {
                    total += 8;
                }
                total += seg_w;
                parts.push((qty, vis, tone, iw, qw));
            }
            if total <= max_w {
                let px = right - total;
                self.slab([px, y, total, 24], 4, DEEP_WELL, Some(0x22ffffff))?;
                let mut cx = px + 7;
                for (i, (qty, vis, tone, iw, qw)) in parts.into_iter().enumerate() {
                    if i > 0 {
                        cx += 8;
                    }
                    if let Some(v) = vis {
                        self.draw_goal_visual([cx, y + 6, 12, 12], v)?;
                    }
                    self.text([cx + iw, y, qw, 24], &qty, 12, true, tone, false)?;
                    cx += iw + qw;
                }
                return Ok(());
            }
        }
        let goal = &goals[0];
        let qty = format_goal_qty(goal.qty.as_deref(), goal.icon.as_deref());
        let vis = goal_visual(goal.icon.as_deref(), accent);
        let tone = goal_tone(goal.icon.as_deref(), accent);
        let qw = if let Some(qs) = &qty {
            (self
                .font()?
                .width(qs, self.px(12))
                .map_err(|e| e.to_string())?
                / self.scale)
                .ceil() as i32
                + 4
        } else {
            0
        };
        let iw = if vis.is_some() { 16 } else { 0 };
        let tw = (self
            .font()?
            .measure(&goal.text, self.px(12), false)
            .map_err(|e| e.to_string())?
            / self.scale)
            .ceil() as i32
            + 4;
        let w = (14 + qw + iw + tw).min(max_w);
        let px = right - w;
        self.slab([px, y, w, 24], 4, DEEP_WELL, Some(0x22ffffff))?;
        let mut cx = px + 7;
        if let Some(qs) = &qty {
            self.text([cx, y, qw, 24], qs, 12, true, tone, false)?;
            cx += qw;
        }
        if let Some(v) = vis {
            self.draw_goal_visual([cx, y + 6, 12, 12], v)?;
            cx += iw;
        }
        let rem = (right - 6 - cx).max(16);
        self.label([cx, y, rem, 24], &goal.text, 12, MUTED, false)
    }

    fn draw_prismatic_expanded(&mut self, y: i32, card: &PrismaticCard<'_>) -> Result<(), String> {
        let card_b = [PRISMATIC_CARD_X, y, PRISMATIC_CARD_W, card.h];
        self.pane(card_b, 6, RAISED, Some(0x38ffffff))?;
        self.wash(
            [PRISMATIC_CARD_X + 2, y + 1, PRISMATIC_CARD_W - 4, 2],
            0xfff284c6,
            0xff8fd0e6,
            true,
        )?;
        let head_b = [PRISMATIC_CARD_X, y, PRISMATIC_CARD_W, card.head_h];
        let hot = self.hit(head_b, Tool(Edit::Group(card.index)));
        self.wash(
            [PRISMATIC_CARD_X + 1, y + 3, 240, card.head_h - 3],
            (card.accent & 0xffffff) | 0x22000000,
            0,
            true,
        )?;
        if hot {
            self.fill(
                [PRISMATIC_CARD_X + 1, y + 3, PRISMATIC_CARD_W - 2, card.head_h - 4],
                0x10ffffff,
            )?;
        }
        let emblem = prismatic_emblem(self.panel, card.group);
        self.draw_prismatic_emblem(
            [PRISMATIC_INNER_X, y + (card.head_h - 40) / 2, 40, 40],
            6,
            6,
            card.accent,
            emblem,
        )?;
        let title_y = if card.sub_lines.is_empty() {
            y + (card.head_h - 22) / 2
        } else {
            y + 9
        };
        self.text(
            [PRISMATIC_INNER_X + 50, title_y, 302, 22],
            &card.group.title,
            16,
            true,
            if hot { SAGE } else { INK },
            false,
        )?;
        for (j, line) in card.sub_lines.iter().enumerate() {
            self.label(
                [PRISMATIC_INNER_X + 50, y + 32 + j as i32 * 16, 302, 16],
                line,
                12,
                MUTED,
                false,
            )?;
        }
        self.glyph(
            [
                PRISMATIC_CARD_X + PRISMATIC_CARD_W - 26,
                y + (card.head_h - 16) / 2,
                16,
                16,
            ],
            Glyph::Down,
            if hot { SAGE } else { MUTED },
        )?;
        self.fill(
            [PRISMATIC_CARD_X + 1, y + card.head_h - 1, PRISMATIC_CARD_W - 2, 1],
            0x18ffffff,
        )?;

        let mut cy = y + card.head_h;
        match &card.well {
            QuestWell::None => {}
            QuestWell::StatGrid {
                cols,
                cell_h,
                goals,
                h,
            } => {
                cy += 10;
                self.slab([PRISMATIC_INNER_X, cy, PRISMATIC_INNER_W, *h], 4, DEEP_WELL, Some(0x24ffffff))?;
                let cols_i = *cols as i32;
                let base_w = PRISMATIC_INNER_W / cols_i;
                for (idx, goal) in goals.iter().enumerate() {
                    let col = (idx % *cols) as i32;
                    let row = (idx / *cols) as i32;
                    let cx = PRISMATIC_INNER_X + col * base_w;
                    let cw = if col == cols_i - 1 {
                        PRISMATIC_INNER_X + PRISMATIC_INNER_W - cx
                    } else {
                        base_w
                    };
                    let ry = cy + row * cell_h;
                    let vis = goal_visual(goal.icon.as_deref(), card.accent);
                    let tone = goal_tone(goal.icon.as_deref(), card.accent);
                    if row > 0 {
                        self.fill([cx + 1, ry, cw - 2, 1], 0x18ffffff)?;
                    }
                    if col > 0 {
                        self.fill([cx, ry + 2, 1, cell_h - 4], 0x18ffffff)?;
                    }
                    self.fill([cx + 1, ry + 1, cw - 2, 2], (tone & 0xffffff) | 0xbb000000)?;
                    let mut lx = cx + 10;
                    if let Some(v) = vis {
                        self.draw_goal_visual([lx, ry + 9, 13, 13], v)?;
                        lx += 18;
                    }
                    self.label(
                        [lx, ry + 7, (cx + cw - 8 - lx).max(20), 17],
                        &goal.text,
                        12,
                        TEXT_3,
                        false,
                    )?;
                    self.text(
                        [cx + 10, ry + 25, cw - 18, 22],
                        goal.qty.as_deref().unwrap_or(""),
                        18,
                        true,
                        tone,
                        false,
                    )?;
                }
                cy += *h;
            }
            QuestWell::Stacked { goals, accent, h } => {
                cy += 10;
                self.slab([PRISMATIC_INNER_X, cy, PRISMATIC_INNER_W, *h], 4, DEEP_WELL, Some(0x24ffffff))?;
                self.fill(
                    [PRISMATIC_INNER_X + 1, cy + 1, PRISMATIC_INNER_W - 2, 2],
                    (*accent & 0xffffff) | 0xbb000000,
                )?;
                let mut gy = cy + 2;
                let single = goals.len() == 1;
                for (idx, item) in goals.iter().enumerate() {
                    if idx > 0 {
                        self.fill([PRISMATIC_INNER_X + 8, gy, PRISMATIC_INNER_W - 16, 1], 0x18ffffff)?;
                    }
                    let row_cy = gy + item.h / 2;
                    let mut gx = PRISMATIC_INNER_X + 10;
                    if let Some(qs) = &item.qty {
                        let pill = [gx, row_cy - 12, item.qty_w, 24];
                        self.slab(
                            pill,
                            4,
                            (item.tone & 0xffffff) | 0x22000000,
                            Some((item.tone & 0xffffff) | 0x66000000),
                        )?;
                        self.text(pill, qs, 15, true, item.tone, true)?;
                        gx += item.qty_w + 8;
                    }
                    if let Some(v) = item.visual {
                        self.draw_goal_visual([gx, row_cy - 8, 16, 16], v)?;
                        gx += 22;
                    }
                    let text_w = (PRISMATIC_INNER_X + PRISMATIC_INNER_W - 10 - gx).max(40);
                    let top = gy + (item.h - item.lines.len().max(1) as i32 * 18) / 2;
                    for (j, line) in item.lines.iter().enumerate() {
                        self.text(
                            [gx, top + j as i32 * 18, text_w, 18],
                            line,
                            13,
                            single,
                            INK,
                            false,
                        )?;
                    }
                    gy += item.h;
                }
                cy += *h;
            }
            QuestWell::Text { lines, h } => {
                cy += 10;
                self.slab([PRISMATIC_INNER_X, cy, PRISMATIC_INNER_W, *h], 4, DEEP_WELL, Some(0x24ffffff))?;
                self.fill(
                    [PRISMATIC_INNER_X + 1, cy + 1, PRISMATIC_INNER_W - 2, 2],
                    (card.accent & 0xffffff) | 0xbb000000,
                )?;
                let top = cy + (*h - lines.len().max(1) as i32 * 18) / 2;
                for (j, line) in lines.iter().enumerate() {
                    self.label(
                        [PRISMATIC_INNER_X + 10, top + j as i32 * 18, PRISMATIC_INNER_W - 20, 18],
                        line,
                        13,
                        INK,
                        false,
                    )?;
                }
                cy += *h;
            }
        }

        if card.reward_h > 0 {
            cy += 8;
            self.slab(
                [PRISMATIC_INNER_X, cy, PRISMATIC_INNER_W, card.reward_h],
                4,
                DEEP_WELL,
                Some(0x20ffffff),
            )?;
            self.label(
                [PRISMATIC_INNER_X + 10, cy + 7, PRISMATIC_INNER_W - 20, 16],
                "Completion reward",
                12,
                TEXT_3,
                false,
            )?;
            for (j, line) in card.reward_lines.iter().enumerate() {
                self.label(
                    [
                        PRISMATIC_INNER_X + 10,
                        cy + 23 + j as i32 * 16,
                        PRISMATIC_INNER_W - 20,
                        16,
                    ],
                    line,
                    12,
                    INK,
                    false,
                )?;
            }
            cy += card.reward_h;
        }

        if !card.stages.is_empty() {
            cy += 6;
            let count = card.stages.len();
            for (idx, stage) in card.stages.iter().enumerate() {
                if idx > 0 {
                    self.fill([PRISMATIC_INNER_X, cy, PRISMATIC_INNER_W, 1], 0x16ffffff)?;
                }
                match &stage.kind {
                    StageKind::Rail {
                        stage_lines,
                        kind_label,
                        tokens,
                        fallback,
                    } => {
                        let stage_h = stage_lines.len().max(1) as i32 * 17
                            + if kind_label.is_some() { 16 } else { 0 };
                        let st_top = cy + (stage.h - stage_h) / 2;
                        let node_cy = st_top + 8;
                        if idx + 1 < count {
                            let next = &card.stages[idx + 1];
                            let next_stage_h = match &next.kind {
                                StageKind::Rail { stage_lines, kind_label, .. } => {
                                    stage_lines.len().max(1) as i32 * 17
                                        + if kind_label.is_some() { 16 } else { 0 }
                                }
                                StageKind::Legacy { .. } => 0,
                            };
                            let next_cy = cy + stage.h + (next.h - next_stage_h) / 2 + 8;
                            self.fill(
                                [PRISMATIC_INNER_X + 4, node_cy + 6, 1, (next_cy - node_cy - 12).max(4)],
                                0x32ffffff,
                            )?;
                        }
                        if kind_label.is_some_and(|(_, plus)| plus) {
                            self.diamond([PRISMATIC_INNER_X, node_cy - 4, 9, 9], 0xffe8a4ff)?;
                        } else {
                            self.slab([PRISMATIC_INNER_X + 1, node_cy - 4, 7, 7], 4, MUTED, None)?;
                        }
                        for (j, line) in stage_lines.iter().enumerate() {
                            self.text(
                                [PRISMATIC_INNER_X + 14, st_top + j as i32 * 17, 68, 17],
                                line,
                                13,
                                true,
                                INK,
                                false,
                            )?;
                        }
                        if let Some((label, plus)) = kind_label {
                            self.text(
                                [
                                    PRISMATIC_INNER_X + 14,
                                    st_top + stage_lines.len().max(1) as i32 * 17,
                                    68,
                                    16,
                                ],
                                label,
                                12,
                                *plus,
                                if *plus { 0xffe8a4ff } else { TEXT_3 },
                                false,
                            )?;
                        }
                        if !tokens.is_empty() {
                            let tokens_h = reward_rows_height(&tokens);
                            let mut ty = cy + (stage.h - tokens_h) / 2;
                            for row in tokens {
                                let row_h = reward_row_height(&row);
                                let mut tx = PRISMATIC_REWARD_X;
                                for &(ri, w, pill_w, chip_h) in row {
                                    self.reward_token(tx, ty, w, pill_w, chip_h, &stage.row.rewards[ri])?;
                                    tx += w + REWARD_GAP;
                                }
                                ty += row_h + REWARD_ROW_GAP;
                            }
                        } else {
                            let top = cy + (stage.h - fallback.len().max(1) as i32 * 18) / 2;
                            for (j, line) in fallback.iter().enumerate() {
                                self.label(
                                    [PRISMATIC_REWARD_X, top + j as i32 * 18, PRISMATIC_REWARD_W, 18],
                                    line,
                                    13,
                                    MUTED,
                                    false,
                                )?;
                            }
                        }
                    }
                    StageKind::Legacy {
                        label_lines,
                        tokens,
                    } => {
                        let mut ry = cy + 8;
                        for line in label_lines {
                            self.label([PRISMATIC_INNER_X, ry, PRISMATIC_INNER_W, 16], line, 12, MUTED, false)?;
                            ry += 16;
                        }
                        if !label_lines.is_empty() && !tokens.is_empty() {
                            ry += 6;
                        }
                        for row in tokens {
                            let row_h = reward_row_height(&row);
                            let mut tx = PRISMATIC_INNER_X;
                            for &(ri, w, pill_w, chip_h) in row {
                                self.reward_token(tx, ry, w, pill_w, chip_h, &stage.row.rewards[ri])?;
                                tx += w + REWARD_GAP;
                            }
                            ry += row_h + REWARD_ROW_GAP;
                        }
                    }
                }
                cy += stage.h;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod loot_odds_tests {
    use super::*;

    fn sheet(id: &str) -> &'static Sheet {
        DATA.sheets.iter().find(|s| s.id == id).expect(id)
    }

    #[test]
    fn unknown_odds_drop_the_chance_column() {
        let expected = sheet("expected-unexpectedness");
        assert!(!has_odds(expected));
        assert!(expected.groups.iter().flat_map(|g| &g.rows).all(|r| r.value.is_empty()));
        assert_eq!(flat_bundle_heads(expected), ("Stage", "Options", ""));
        assert_eq!(
            flat_bundle_heads(sheet("true-damage")),
            ("Bling", "Cashout options", "Equal odds per row")
        );
        assert!(has_odds(sheet("magic-roll")));
        assert!(sheet("slightly-magic-roll")
            .groups
            .iter()
            .flat_map(|g| &g.rows)
            .all(|r| r.value.is_empty()));
    }
}

#[cfg(test)]
mod prismatic_tests {
    use super::*;

    #[test]
    fn goal_keys_and_qty_formatting_cover_schema_and_fallbacks() {
        assert_eq!(format_goal_qty(Some("10"), Some("combat")), Some("10×".into()));
        assert_eq!(format_goal_qty(Some("10"), Some("signature")), Some("10×".into()));
        assert_eq!(format_goal_qty(Some("10"), Some("units")), Some("10×".into()));
        assert_eq!(format_goal_qty(Some("7"), Some("gold")), Some("7×".into()));
        assert_eq!(format_goal_qty(Some("21"), Some("star")), Some("21".into()));
        assert_eq!(format_goal_qty(Some("125,000"), Some("damage-physical")), Some("125,000".into()));
        assert_eq!(format_goal_qty(Some("5x"), None), Some("5×".into()));
        assert_eq!(format_goal_qty(None, Some("combat")), None);
        assert_eq!(format_goal_qty(Some("  "), Some("combat")), None);

        assert_eq!(compact_qty("125,000"), "125k");
        assert_eq!(compact_qty("32,000"), "32k");
        assert_eq!(compact_qty("55"), "55");

        assert!(matches!(goal_visual(Some("combat"), INK), Some(GoalVisual::Glyph(Glyph::Swords, _))));
        assert!(matches!(goal_visual(Some("damage-physical"), INK), Some(GoalVisual::Glyph(Glyph::Bag, _))));
        assert!(matches!(goal_visual(Some("damage-magic"), INK), Some(GoalVisual::Glyph(Glyph::Wand, _))));
        assert!(matches!(goal_visual(Some("mitigated"), INK), Some(GoalVisual::Glyph(Glyph::Crest, _))));
        assert!(matches!(goal_visual(Some("heal"), INK), Some(GoalVisual::Glyph(Glyph::Heart, _))));
        assert_eq!(goal_visual(Some("gold"), INK), Some(GoalVisual::GoldIcon));
        assert!(matches!(goal_visual(Some("star"), INK), Some(GoalVisual::Glyph(Glyph::Star, _))));
        assert!(matches!(goal_visual(Some("signature"), INK), Some(GoalVisual::Glyph(Glyph::Crystal, _))));
        assert!(matches!(goal_visual(Some("units"), INK), Some(GoalVisual::Glyph(Glyph::Group, _))));
        assert_eq!(goal_visual(Some("unknown"), INK), None);
        assert_eq!(goal_visual(None, INK), None);
    }
}

#[cfg(test)]
mod stage_text_tests {
    use super::*;

    #[test]
    fn stage_text_keeps_commas_instead_of_middle_dots() {
        assert_eq!(stage_display("Tank, Fighter, Mage"), "Tank, Fighter, Mage");
        assert!(!stage_display("Tank, Fighter").contains('\u{00b7}'));
    }
}
