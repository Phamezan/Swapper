use super::{
    plan::{Action::*, Tab},
    *,
};
use crate::tft::model::{Asset, Source};
use std::collections::BTreeMap;
use std::result::Result::Ok;

// Native equivalents of theme.css surface, text, brand and tier tokens.
const RAIL: u32 = 0xff0b0b0d;
const BASE: u32 = 0xff131316;
const WELL: u32 = 0xff202025;
const HOVER: u32 = 0xff28282e;
const INK: u32 = 0xfff2f2f4;
const MUTED: u32 = 0xffb6b6be;
const SAGE: u32 = 0xffc5e39e;
const GOLD: u32 = 0xfff0b45a;

pub(super) struct Canvas<'a> {
    pub surface: &'a Surface,
    pub panel: &'a Panel,
    pub hits: Vec<Hit>,
    pub missing: std::cell::RefCell<BTreeMap<String, String>>,
    pub scale: f32,
    pub height: i32,
    pub hover: Option<Action>,
}

fn asset<'a>(p: &'a Panel, id: &str) -> Option<&'a Asset> {
    let a = &p.catalog.as_ref()?.assets;
    a.champions
        .get(id)
        .or_else(|| a.items.get(id))
        .or_else(|| a.augments.get(id))
        .or_else(|| a.traits.get(id))
}

fn name<'a>(p: &'a Panel, id: &'a str) -> &'a str {
    asset(p, id).map_or(id, |a| a.name.as_str())
}

fn source(s: Source) -> &'static str {
    match s {
        Source::MetaTft => "MetaTFT",
        Source::TftAcademy => "TFT Academy",
        Source::TftHandbook => "TFT Handbook",
        Source::LaCasita => "La Casita",
    }
}

impl Canvas<'_> {
    fn rect(&self, [x, y, w, h]: Box2) -> RectF {
        let f = |n: i32| (n as f32 * self.scale).round();
        RectF {
            X: f(x),
            Y: f(y),
            Width: f(x + w) - f(x),
            Height: f(y + h) - f(y),
        }
    }
    fn fill(&self, b: Box2, c: u32) -> Result<(), String> {
        let r = self.rect(b);
        self.surface.with_brush(c, |brush| unsafe {
            GdipFillRectangle(self.surface.graphics, brush, r.X, r.Y, r.Width, r.Height)
        })
    }
    fn label(&self, b: Box2, text: &str, size: i32, c: u32, center: bool) -> Result<(), String> {
        let s = self.surface;
        unsafe {
            let mut font = null_mut();
            status(GdipCreateFont(
                s.family,
                (size as f32 * self.scale).max(12.),
                if size >= 16 {
                    FontStyleBold
                } else {
                    FontStyleRegular
                },
                UnitPixel,
                &mut font,
            ))?;
            GdipSetStringFormatAlign(
                s.format,
                if center {
                    StringAlignmentCenter
                } else {
                    StringAlignmentNear
                },
            );
            GdipSetStringFormatTrimming(s.format, StringTrimmingEllipsisCharacter);
            GdipSetStringFormatFlags(
                s.format,
                if b[3] <= 40 {
                    StringFormatFlagsNoWrap
                } else {
                    0
                },
            );
            let result = s.text(self.rect(b), text, font, c);
            GdipDeleteFont(font);
            result
        }
    }
    fn hit(&mut self, b: Box2, a: Action) -> bool {
        let hot = self.hover.as_ref() == Some(&a);
        self.hits.push((b, a));
        hot
    }
    fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a);
        self.fill(
            b,
            if hot {
                HOVER
            } else if on {
                0xff293025
            } else {
                WELL
            },
        )?;
        if on || hot {
            self.fill([b[0], b[1] + b[3] - 2, b[2], 2], SAGE)?;
        }
        self.label(b, t, 14, if on || hot { SAGE } else { INK }, true)
    }
    fn icon(&self, b: Box2, id: &str) -> Result<(), String> {
        let Some(pixels) = self.panel.icons.get(id) else {
            if let Some(url) = asset(self.panel, id).and_then(|a| a.icon_url.as_ref()) {
                self.missing.borrow_mut().insert(id.into(), url.clone());
            }
            self.fill(b, WELL)?;
            let short: String = name(self.panel, id)
                .chars()
                .take(if b[2] < 24 { 1 } else { 4 })
                .collect();
            return self.label(b, &short, 12, INK, true);
        };
        let r = self.rect(b);
        unsafe {
            let mut bitmap = null_mut();
            status(GdipCreateBitmapFromScan0(
                64,
                64,
                256,
                0x0026200A,
                pixels.as_ptr().cast_mut(),
                &mut bitmap,
            ))?;
            let result = status(GdipDrawImageRect(
                self.surface.graphics,
                bitmap.cast(),
                r.X,
                r.Y,
                r.Width,
                r.Height,
            ));
            GdipDisposeImage(bitmap.cast());
            result
        }
    }
    fn hex(&mut self, i: u8) -> Result<(), String> {
        let row = i as i32 / 7;
        let x = 96 + (i as i32 % 7) * 46 + (row % 2) * 23;
        let y = 81 + row * 41;
        let b = [x, y, 44, 50];
        let hot = self.hit([x, y + 4, 44, 41], Cell(i));
        let points =
            [(22, 0), (44, 12), (44, 38), (22, 50), (0, 38), (0, 12)].map(|(dx, dy)| PointF {
                X: (x + dx) as f32 * self.scale,
                Y: (y + dy) as f32 * self.scale,
            });
        let g = self.surface.graphics;
        self.surface
            .with_brush(if hot { HOVER } else { WELL }, |brush| unsafe {
                GdipFillPolygon(g, brush, points.as_ptr(), 6, FillModeAlternate)
            })?;
        let Some(u) = self.panel.at(i) else {
            return Ok(());
        };
        let id = &u.api_name;
        unsafe {
            let mut path = null_mut();
            status(GdipCreatePath(FillModeAlternate, &mut path))?;
            GdipAddPathPolygon(path, points.as_ptr(), 6);
            GdipSetClipPath(g, path, CombineModeReplace);
            let result = self.icon(b, id);
            GdipResetClip(g);
            GdipDeletePath(path);
            result?;
        }
        let done = self.panel.done.contains(id);
        if u.stars == Some(3) {
            self.fill([x + 6, y, 32, 14], RAIL)?;
            self.label([x + 3, y - 2, 38, 18], "★★★", 12, GOLD, true)?;
        }
        if done || hot || self.hover == Some(Done(i)) {
            self.hit([x + 26, y + 12, 18, 18], Done(i));
            self.fill([x + 26, y + 12, 18, 18], RAIL)?;
            self.label(
                [x + 26, y + 12, 18, 18],
                "✓",
                14,
                if done { SAGE } else { MUTED },
                true,
            )?;
        }
        for (j, item) in u.items.iter().take(3).enumerate() {
            let slot = [x + 1 + j as i32 * 14, y + 33, 14, 14];
            self.fill(slot, RAIL)?;
            self.icon(slot, item)?;
        }
        Ok(())
    }
    fn pager(&mut self, count: usize, per: usize) -> Result<usize, String> {
        let pages = count.div_ceil(per).max(1);
        let page = self.panel.page.min(pages - 1);
        let y = self.height - 34;
        if page > 0 {
            self.button([92, y, 70, 26], "Back", Page(-1), false)?;
        }
        if page + 1 < pages {
            self.button([374, y, 70, 26], "Next", Page(1), false)?;
        }
        self.label(
            [164, y, 208, 26],
            &format!("{} / {}", page + 1, pages),
            13,
            MUTED,
            true,
        )?;
        Ok(page * per)
    }
    fn search(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let text = if p.search_failed {
            "Search keys unavailable".into()
        } else if p.search {
            format!("{}│   Esc to exit", p.query)
        } else if p.query.is_empty() {
            "Search".into()
        } else {
            p.query.clone()
        };
        self.button([92, y, 352, 30], &text, Search, p.search)
    }
    fn planner(&mut self) -> Result<(), String> {
        let p = self.panel;
        self.button([246, 10, 62, 28], "Reset", Clear, false)?;
        self.button(
            [314, 10, 78, 28],
            if p.compact { "Expand" } else { "Fold grid" },
            Grid,
            false,
        )?;
        for i in 0..28 {
            self.hex(i)?;
        }
        if p.units.is_empty() {
            self.fill([126, 138, 284, 52], BASE)?;
            self.label(
                [126, 138, 284, 52],
                "Pick a unit or pin a comp",
                15,
                INK,
                true,
            )?;
        }
        let mut traits = BTreeMap::new();
        if let Some(c) = &p.catalog {
            for u in &p.units {
                if let Some(rows) = c.champion_traits.get(&u.api_name) {
                    for (id, n) in rows {
                        *traits.entry(id).or_insert(0u16) += *n as u16;
                    }
                }
            }
        }
        let mut traits: Vec<_> = traits.into_iter().collect();
        traits.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
        for (j, (id, n)) in traits.iter().take(6).enumerate() {
            self.label(
                [92 + j as i32 % 3 * 118, 261 + j as i32 / 3 * 20, 116, 20],
                &format!("{n}  {}", name(p, id)),
                13,
                MUTED,
                false,
            )?;
        }
        self.label(
            [92, 305, 352, 24],
            "Click for 3★    Right-click removes    ✓ Done",
            13,
            MUTED,
            false,
        )?;
        if p.compact {
            return Ok(());
        }
        self.search(338)?;
        for (i, t) in ["Cost", "Name", "Trait"].iter().enumerate() {
            self.button([92 + i as i32 * 118, 376, 114, 26], t, Sort(i), p.sort == i)?;
        }
        let Some(c) = &p.catalog else {
            return self.empty();
        };
        let a = &c.assets;
        let q = p.query.to_lowercase();
        let mut list: Vec<_> = a
            .champion_costs
            .iter()
            .filter_map(|(id, &cost)| {
                if cost == 0 && !c.champion_traits.get(id).is_some_and(|t| !t.is_empty()) {
                    return None;
                }
                let n = name(p, id);
                let traits = c
                    .champion_traits
                    .get(id)
                    .into_iter()
                    .flat_map(|m| m.keys())
                    .map(|s| name(p, s))
                    .collect::<Vec<_>>()
                    .join(" ");
                (n.to_lowercase().contains(&q) || traits.to_lowercase().contains(&q))
                    .then_some((id, cost, n, traits))
            })
            .collect();
        list.sort_by(|a, b| {
            match p.sort {
                0 => a.1.cmp(&b.1),
                2 => a.3.cmp(&b.3),
                _ => std::cmp::Ordering::Equal,
            }
            .then(a.2.cmp(b.2))
        });
        if list.is_empty() {
            return self.label([92, 411, 352, 32], "No matching units", 14, MUTED, true);
        }
        let per = ((self.height - 451) / 39).max(1) as usize * 9;
        let start = self.pager(list.len(), per)?;
        for (j, (id, cost, _, _)) in list.into_iter().skip(start).take(per).enumerate() {
            let x = 92 + j as i32 % 9 * 39;
            let y = 411 + j as i32 / 9 * 39;
            let hot = self.hit([x, y, 38, 38], Add(id.clone()));
            let selected = p.units.iter().any(|u| &u.api_name == id);
            let color =
                [WELL, MUTED, 0xff6fd29a, 0xff74a9ff, 0xffb98cff, GOLD][cost.min(5) as usize];
            self.fill([x, y, 37, 37], if hot || selected { SAGE } else { color })?;
            self.icon([x + 2, y + 2, 33, 33], id)?;
            if selected {
                self.fill([x, y, 14, 16], RAIL)?;
                self.label([x, y, 14, 16], "✓", 12, SAGE, true)?;
            }
        }
        Ok(())
    }
    fn empty(&self) -> Result<(), String> {
        self.label(
            [92, 130, 352, 44],
            if self.panel.loaded {
                "No data available"
            } else {
                "Loading…"
            },
            15,
            MUTED,
            true,
        )
    }
    fn reference(&mut self) -> Result<(), String> {
        let p = self.panel;
        self.search(90)?;
        let mut rows = vec![];
        if p.tab == Tab::Augments {
            let provider = match p.settings.augment_source {
                crate::overlay::TftSource::TftAcademy => Source::TftAcademy,
                crate::overlay::TftSource::MetaTft => Source::MetaTft,
            };
            for r in &p.augments {
                if r.provider == provider {
                    if let Some(t) = &r.tier {
                        rows.push((t.as_str(), &r.augment_api_name, source(r.provider)));
                    }
                }
            }
        } else {
            for r in &p.items {
                rows.push((r.tier.as_str(), &r.item_api_name, r.category.as_str()));
            }
        }
        let q = p.query.to_lowercase();
        rows.retain(|(_, id, _)| name(p, id).to_lowercase().contains(&q));
        let tiers = ["S+", "S", "A", "B", "C", "D"];
        let rank = |s: &str| tiers.iter().position(|&t| t == s).unwrap_or(6);
        rows.sort_by(|a, b| (rank(a.0), name(p, a.1)).cmp(&(rank(b.0), name(p, b.1))));
        if rows.is_empty() {
            return self.empty();
        }
        let per = ((self.height - 170) / 44).max(1) as usize;
        let start = self.pager(rows.len(), per)?;
        for (i, (tier, id, tag)) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = 130 + i as i32 * 44;
            let hot = self.hit([92, y, 352, 42], Detail(id.clone()));
            self.fill([92, y, 352, 42], if hot { HOVER } else { WELL })?;
            self.label(
                [94, y, 40, 42],
                tier,
                19,
                [
                    GOLD, 0xffb98cff, 0xff6fd29a, 0xff74a9ff, 0xff9aaec4, 0xffe08f8a, MUTED,
                ][rank(tier)],
                true,
            )?;
            self.icon([136, y + 4, 34, 34], id)?;
            self.label([176, y, 264, 22], name(p, id), 15, INK, false)?;
            self.label([176, y + 20, 264, 20], tag, 12, MUTED, false)?;
        }
        Ok(())
    }
    fn guide(&mut self) -> Result<(), String> {
        let p = self.panel;
        let Some(g) = &p.guide else {
            return self.label(
                [94, 124, 348, 64],
                if p.pin.is_none() {
                    "Pin a comp on the Comps page"
                } else {
                    "Waiting for the pinned guide"
                },
                15,
                MUTED,
                true,
            );
        };
        let mut rows = vec![];
        if p.tab == Tab::Guide {
            if p.settings.team_planner {
                self.button([250, 10, 142, 28], "Restore team", Restore, false)?;
            }
            for (title, units) in [
                ("Final team", &g.units),
                ("Early game", &g.early_units),
                ("Other builds", &g.alt_builds),
            ] {
                if units.is_empty() {
                    continue;
                }
                rows.push((title.to_owned(), None));
                for u in units {
                    rows.push((name(p, &u.api_name).to_string(), Some(u)));
                }
            }
            if !g.augments.is_empty() {
                rows.push(("Augments".into(), None));
                rows.extend(g.augments.iter().map(|a| (name(p, a).to_string(), None)));
            }
        } else {
            for tip in &g.stage_tips {
                rows.push((tip.stage.clone(), None));
                let mut line = String::new();
                for word in tip.tip.split_whitespace() {
                    if line.chars().count() + word.chars().count() > 38 && !line.is_empty() {
                        rows.push((std::mem::take(&mut line), None));
                    }
                    line.push_str(word);
                    line.push(' ');
                }
                rows.push((line, None));
            }
        }
        if rows.is_empty() {
            return self.empty();
        }
        let step = if p.tab == Tab::Guide { 44 } else { 30 };
        let per = ((self.height - 136) / step).max(1) as usize;
        let start = self.pager(rows.len(), per)?;
        for (i, (text, u)) in rows.into_iter().skip(start).take(per).enumerate() {
            let y = 90 + i as i32 * step;
            if let Some(u) = u {
                self.icon([94, y, 38, 38], &u.api_name)?;
                self.label([140, y, 178, 38], &text, 15, INK, false)?;
                for (j, id) in u.items.iter().take(3).enumerate() {
                    let b = [328 + j as i32 * 38, y + 2, 34, 34];
                    self.hit(b, Detail(id.clone()));
                    self.icon(b, id)?;
                }
            } else {
                self.label(
                    [94, y, 350, step],
                    &text,
                    14,
                    if text.ends_with(' ') { INK } else { SAGE },
                    false,
                )?;
            }
        }
        Ok(())
    }
    pub fn draw(&mut self) -> Result<(), String> {
        let p = self.panel;
        self.fill([0, 0, 456, self.height], BASE)?;
        if p.folded {
            return self.button([0, 0, 48, 54], "TFT", Fold, true);
        }
        self.fill([0, 0, 80, self.height], RAIL)?;
        for (i, t) in Tab::enabled(p.settings).enumerate() {
            self.button(
                [2, 10 + i as i32 * 50, 76, 46],
                t.title(),
                Open(t),
                t == p.tab,
            )?;
        }
        self.button([400, 10, 44, 28], "×", Fold, false)?;
        self.label([92, 8, 152, 32], p.tab.title(), 18, INK, false)?;
        let sub = p
            .guide
            .as_ref()
            .map(|g| format!("{}   ·   {}", g.name, source(g.source)))
            .unwrap_or_else(|| {
                if p.pin.is_some() {
                    "Pinned guide unavailable".into()
                } else {
                    "No comp pinned".into()
                }
            });
        self.label([92, 44, 352, 28], &sub, 14, MUTED, false)?;
        match p.tab {
            Tab::Plan => self.planner()?,
            Tab::Guide | Tab::Tips => self.guide()?,
            _ => self.reference()?,
        }
        let id = match &self.hover {
            Some(Add(id) | Detail(id)) => Some(id),
            Some(Cell(i)) => p.at(*i).map(|u| &u.api_name),
            _ => p.detail.as_ref(),
        };
        if let Some(id) = id {
            self.fill([90, 42, 358, 32], WELL)?;
            self.label([96, 42, 342, 32], name(p, id), 15, SAGE, false)?;
        }
        Ok(())
    }
}
