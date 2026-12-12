use super::{
    native::Glyph,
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
    pub drag: Option<&'a Drag>,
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
                s.tft_font.as_ref().map_or(s.family, |f| f.family),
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
    fn icon(&self, b: Box2, id: &str) -> Result<(), String> {
        let Some(pixels) = self.panel.icons.get(id) else {
            if let Some(url) = asset(self.panel, id).and_then(|a| a.icon_url.as_ref()) {
                self.missing.borrow_mut().insert(id.into(), url.clone());
            }
            return self.glyph(
                b,
                Glyph::Gem,
                match asset(self.panel, id).and_then(|a| a.tier) {
                    Some(2) => GOLD,
                    Some(3) => 0xffcfe9f2,
                    _ => MUTED,
                },
            );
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
    fn slab(&self, b: Box2, r: i32, fill: u32, edge: Option<u32>) -> Result<(), String> {
        self.surface.rounded(
            self.rect(b),
            r as f32 * self.scale,
            fill,
            edge.map(|c| (c, self.scale.max(1.))),
        )
    }
    fn action(&mut self, b: Box2, g: Glyph, a: Action) -> Result<(), String> {
        let hot = self.hit(b, a);
        self.slab(
            b,
            7,
            if hot { HOVER } else { WELL },
            Some(if hot { SAGE } else { LINE }),
        )?;
        self.glyph(inset(b, 7), g, if hot { SAGE } else { INK })
    }
    fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a);
        if hot || on {
            self.slab(
                b,
                6,
                if hot { HOVER } else { WELL },
                Some(if hot { SAGE } else { LINE }),
            )?;
        }
        self.label(b, t, 14, if hot || on { INK } else { MUTED }, true)
    }
    fn search(&mut self, y: i32, width: i32) -> Result<(), String> {
        let p = self.panel;
        let b = [96, y, width, 34];
        let hot = self.hit(b, Search);
        self.slab(b, 8, RAIL, Some(if hot || p.search { SAGE } else { LINE }))?;
        self.glyph([105, y + 8, 18, 18], Glyph::Glass, MUTED)?;
        let hint = match p.tab {
            Tab::Plan => "Search units",
            Tab::Items => "Search items",
            _ => "Search augments",
        };
        let text = if p.search_failed {
            "Keys unavailable".into()
        } else if p.search {
            format!("{}|", p.query)
        } else if p.query.is_empty() {
            hint.into()
        } else {
            p.query.clone()
        };
        self.label(
            [128, y, width - 36, 34],
            &text,
            15,
            if p.query.is_empty() && !p.search {
                MUTED
            } else {
                INK
            },
            false,
        )
    }
    fn pager(&mut self, count: usize, per: usize) -> Result<usize, String> {
        self.pager_at(count, per, self.height - 43)
    }
    fn pager_at(&mut self, count: usize, per: usize, y: i32) -> Result<usize, String> {
        let pages = count.div_ceil(per).max(1);
        let page = self.panel.page.min(pages - 1);
        if pages > 1 {
            if page > 0 {
                self.action([185, y, 30, 30], Glyph::Back, Page(-1))?;
            }
            if page + 1 < pages {
                self.action([370, y, 30, 30], Glyph::Next, Page(1))?;
            }
            self.label(
                [219, y, 148, 30],
                &format!("{} / {}", page + 1, pages),
                14,
                MUTED,
                true,
            )?;
        }
        Ok(page * per)
    }
    fn cost(&self, id: &str) -> u32 {
        match self
            .panel
            .catalog
            .as_ref()
            .and_then(|c| c.assets.champion_costs.get(id))
        {
            Some(1) => 0xff9ba3ad,
            Some(2) => 0xff3cc47c,
            Some(3) => 0xff3a8ff0,
            Some(4) => 0xffca65ed,
            Some(5) => 0xfff5c04a,
            Some(7) => 0xffff7ac8,
            _ => MUTED,
        }
    }
    fn polygon(&self, b: Box2, color: u32) -> Result<(), String> {
        let points = hex_points(self.rect(b));
        self.surface.with_brush(color, |brush| unsafe {
            GdipFillPolygon(
                self.surface.graphics,
                brush,
                points.as_ptr(),
                6,
                FillModeAlternate,
            )
        })
    }
    fn portrait(&self, b: Box2, id: &str, hot: bool) -> Result<(), String> {
        self.polygon(b, if hot { SAGE } else { self.cost(id) })?;
        let points = hex_points(self.rect(inset(b, 2)));
        let g = self.surface.graphics;
        unsafe {
            let mut path = null_mut();
            status(GdipCreatePath(FillModeAlternate, &mut path))?;
            GdipAddPathPolygon(path, points.as_ptr(), 6);
            GdipSetClipPath(g, path, CombineModeReplace);
            let result = self.icon(b, id);
            GdipResetClip(g);
            GdipDeletePath(path);
            result
        }
    }
    fn board(&mut self, y: i32, units: &[Unit], editable: bool, small: bool) -> Result<(), String> {
        let (w, h, step) = match (editable, small) {
            (true, true) => (38, 40, 38),
            (true, false) => (48, 52, 51),
            (false, true) => (38, 42, 37),
            (false, false) => (48, 54, 49),
        };
        let origin = 293 - (w + 3) * 15 / 4;
        self.slab(
            [96, y - 7, 394, h + step * 3 + 18],
            10,
            RAIL,
            Some(0xff28282e),
        )?;
        let cell = |i: u8| {
            let row = i as i32 / 7;
            [
                origin + (i as i32 % 7) * (w + 3) + (row % 2) * (w + 3) / 2,
                y + row * step,
                w,
                h,
            ]
        };
        // Finish the entire board before painting any item strips. Adjacent
        // rows must never paint over an item or star in the row above.
        for i in 0..28 {
            let b = cell(i);
            let u = units.iter().find(|u| u.board_index == Some(i));
            let hit = if editable {
                self.hit([b[0], b[1] + 2, w, step], Cell(i)) && self.drag.is_none()
            } else {
                u.is_some_and(|u| self.hit(b, Detail(u.api_name.clone())))
            };
            if let Some(u) = u {
                self.portrait(b, &u.api_name, hit)?;
            } else {
                self.polygon(b, if hit { 0xff3c4734 } else { 0xff212125 })?;
            }
        }
        for u in units {
            let Some(i) = u.board_index.filter(|i| *i < 28) else {
                continue;
            };
            let [x, y, _, _] = cell(i);
            if editable || u.stars == Some(3) {
                let (stars, color) = if u.stars == Some(3) {
                    (3, GOLD)
                } else {
                    (2, 0xffd5dce5)
                };
                let left = x + (w - stars * 11) / 2;
                let top = if editable { y + 3 } else { y - 2 };
                self.slab([left - 2, top, stars * 11 + 4, 12], 4, RAIL, None)?;
                for j in 0..stars {
                    let b = [left + j * 11, top, 11, 11];
                    if editable {
                        let r = self.rect(b);
                        let pts = [
                            (5, 0),
                            (6, 3),
                            (10, 4),
                            (7, 6),
                            (8, 10),
                            (5, 8),
                            (2, 10),
                            (3, 6),
                            (0, 4),
                            (4, 3),
                        ]
                        .map(|(x, y)| PointF {
                            X: r.X + r.Width * x as f32 / 10.,
                            Y: r.Y + r.Height * y as f32 / 10.,
                        });
                        self.surface.with_brush(color, |brush| unsafe {
                            GdipFillPolygon(
                                self.surface.graphics,
                                brush,
                                pts.as_ptr(),
                                10,
                                FillModeAlternate,
                            )
                        })?;
                    } else {
                        self.glyph(b, Glyph::Star, color)?;
                    }
                }
            }
            if editable {
                let done = self.panel.done.contains(&u.api_name);
                if done
                    || (self.drag.is_none()
                        && (self.hover == Some(Cell(i)) || self.hover == Some(Done(i))))
                {
                    let b = [x + w - 17, y + 12, 18, 18];
                    self.hit(b, Done(i));
                    self.slab(b, 6, RAIL, Some(SAGE))?;
                    self.glyph(inset(b, 2), Glyph::Check, if done { SAGE } else { INK })?;
                }
            }
            let size = if small { 13 } else { 16 };
            let left = x + (w - size * u.items.len().min(3) as i32) / 2;
            for (j, id) in u.items.iter().take(3).enumerate() {
                let slot = [left + j as i32 * size, y + h - size - 1, size, size];
                self.fill(inset(slot, -1), RAIL)?;
                self.icon(slot, id)?;
                if !editable {
                    self.hit(slot, Detail(id.clone()));
                }
            }
        }
        if editable && self.drag.is_some() {
            if let Some(i) = self.drag.and_then(|d| d.target) {
                let b = cell(i);
                let points = hex_points(self.rect(b));
                self.surface.with_pen(SAGE, 3. * self.scale, |pen| unsafe {
                    GdipDrawPolygon(self.surface.graphics, pen, points.as_ptr(), 6)
                })?;
                if self.panel.at(i).is_none() {
                    self.glyph(inset(b, 10), Glyph::Down, SAGE)?;
                }
            }
        } else if units.is_empty() {
            let mid = y + step * 2 - 30;
            self.slab([141, mid, 304, 68], 10, BASE, Some(LINE))?;
            self.label([145, mid + 6, 296, 26], "Plan your team", 17, INK, true)?;
            self.label(
                [145, mid + 31, 296, 28],
                "Pick a unit below or pin a comp",
                15,
                MUTED,
                true,
            )?;
        }
        Ok(())
    }
    fn traits(&mut self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let Some(c) = &p.catalog else { return Ok(()) };
        let mut totals = BTreeMap::new();
        for u in &p.units {
            if let Some(rows) = c.champion_traits.get(&u.api_name) {
                for (id, n) in rows {
                    *totals.entry(id).or_insert(0u16) += *n as u16;
                }
            }
        }
        let mut rows: Vec<_> = totals
            .into_iter()
            .map(|(id, n)| {
                let mut reached = 0;
                let mut tone = 0;
                for (i, &need) in c
                    .trait_breakpoints
                    .get(id)
                    .into_iter()
                    .flatten()
                    .enumerate()
                {
                    if need > reached && need as u16 <= n {
                        reached = need;
                        tone = c
                            .assets
                            .trait_colors
                            .get(id)
                            .and_then(|v| v.get(i))
                            .copied()
                            .unwrap_or([1, 3, 5, 6][i.min(3)]);
                    }
                }
                let (rank, color) = match tone {
                    1 => (2, 0xffb68a60),
                    3 => (3, 0xffb9c3cc),
                    4 => (1, 0xffe0855a),
                    5 => (4, 0xffe8c25a),
                    6 => (5, 0xffcfe9f2),
                    _ => (0, 0xff73737f),
                };
                (rank, n, id, color)
            })
            .collect();
        rows.sort_by_key(|&(rank, n, _, _)| std::cmp::Reverse((rank, n)));
        for (j, (rank, n, id, color)) in rows.into_iter().take(6).enumerate() {
            let x = 96 + j as i32 % 3 * 133;
            let y = y + j as i32 / 3 * 27;
            let hot = self.hit([x, y, 130, 26], Detail(id.clone()));
            self.polygon([x, y + 1, 22, 24], color)?;
            self.icon([x + 3, y + 5, 16, 16], id)?;
            self.label(
                [x + 23, y, 20, 26],
                &n.to_string(),
                16,
                if hot { SAGE } else { INK },
                true,
            )?;
            self.label(
                [x + 43, y, 89, 26],
                name(p, id),
                14,
                if rank == 0 { MUTED } else { INK },
                false,
            )?;
        }
        Ok(())
    }
    fn planner(&mut self) -> Result<(), String> {
        let p = self.panel;
        let short = self.height < 706 && !p.compact;
        self.action([368, 13, 34, 34], Glyph::Trash, Clear)?;
        self.action(
            [410, 13, 34, 34],
            if p.compact { Glyph::Down } else { Glyph::Up },
            Grid,
        )?;
        self.board(87, &p.units, true, short)?;
        let y = if short { 256 } else { 307 };
        self.traits(y)?;
        if p.compact {
            return Ok(());
        }
        let bar = if short { 315 } else { 378 };
        self.fill([96, bar - 9, 394, 1], LINE)?;
        self.search(bar, 193)?;
        self.slab([298, bar, 192, 34], 8, RAIL, None)?;
        for (i, t) in ["Cost", "Name", "Trait"].iter().enumerate() {
            self.button(
                [301 + i as i32 * 62, bar + 3, 62, 28],
                t,
                Sort(i),
                p.sort == i,
            )?;
        }
        let Some(c) = &p.catalog else {
            return self.empty(bar + 55);
        };
        let q = p.query.to_lowercase();
        let mut list: Vec<_> = c
            .assets
            .champion_costs
            .iter()
            .filter_map(|(id, &cost)| {
                let traits = c.champion_traits.get(id);
                if cost == 0 && !traits.is_some_and(|t| !t.is_empty()) {
                    return None;
                }
                let n = name(p, id);
                let names = traits
                    .into_iter()
                    .flat_map(|m| m.keys())
                    .map(|s| name(p, s))
                    .collect::<Vec<_>>()
                    .join(" ");
                let matched = n.to_lowercase().contains(&q) || names.to_lowercase().contains(&q);
                Some((id, cost, n, names, matched))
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
            return self.empty(bar + 55);
        }
        let top = bar + 45;
        let (cols, pitch) = roster_grid(self.height - top - 11, list.len());
        let left = 293 - cols * pitch / 2;
        let matches = list.iter().filter(|row| row.4).count();
        for (j, (id, _, _, _, matched)) in list.into_iter().enumerate() {
            let x = left + j as i32 % cols * pitch;
            let y = top + j as i32 / cols * pitch;
            let hot = self.hit([x, y, pitch, pitch], Add(id.clone()));
            let selected = p.units.iter().any(|u| &u.api_name == id);
            let b = [x + 1, y + 1, pitch - 3, pitch - 3];
            let highlighted = !q.is_empty() && matched;
            if highlighted {
                self.slab(inset(b, -1), 6, SAGE, None)?;
            }
            self.slab(
                b,
                5,
                RAIL,
                Some(if hot || highlighted {
                    SAGE
                } else {
                    self.cost(id)
                }),
            )?;
            self.icon(inset(b, 2), id)?;
            if selected {
                self.slab([x, y, 16, 16], 4, 0xff15200d, Some(SAGE))?;
                self.glyph([x + 1, y + 1, 14, 14], Glyph::Check, SAGE)?;
            }
            if !matched && !hot {
                self.slab(b, 5, 0xb70b0b0d, None)?;
            }
        }
        if !q.is_empty() {
            self.fill([381, 48, 109, 26], BASE)?;
            self.label(
                [381, 48, 109, 26],
                &format!("{matches} found"),
                14,
                if matches > 0 { SAGE } else { MUTED },
                true,
            )?;
        }

        Ok(())
    }
    fn empty(&self, y: i32) -> Result<(), String> {
        let text = if !self.panel.loaded {
            "Loading…"
        } else if !self.panel.query.is_empty() {
            "No matches"
        } else {
            "No data available"
        };
        self.label([96, y, 394, 42], text, 16, MUTED, true)
    }
    fn reference(&mut self) -> Result<(), String> {
        let p = self.panel;
        let aug = p.tab == Tab::Augments;
        let provider = if aug && p.settings.augment_source == crate::overlay::TftSource::MetaTft {
            Source::MetaTft
        } else {
            Source::TftAcademy
        };
        self.label([282, 13, 151, 34], source(provider), 14, MUTED, true)?;
        self.search(59, 394)?;
        let mut rows = Vec::new();
        if aug {
            for r in &p.augments {
                if r.provider == provider {
                    if let Some(t) = &r.tier {
                        rows.push((t.as_str(), &r.augment_api_name));
                    }
                }
            }
        } else {
            for r in &p.items {
                rows.push((r.tier.as_str(), &r.item_api_name));
            }
        }
        let q = p.query.to_lowercase();
        rows.retain(|(_, id)| name(p, id).to_lowercase().contains(&q));
        rows.sort_by(|a, b| name(p, a.1).cmp(name(p, b.1)));
        let tiers: Vec<_> = [
            ("S+", GOLD),
            ("S", 0xffb98cff),
            ("A", 0xff6fd29a),
            ("B", 0xff74a9ff),
            ("C", 0xff9aaec4),
            ("D", 0xffe08f8a),
        ]
        .into_iter()
        .filter(|(t, _)| rows.iter().any(|(s, _)| s == t))
        .collect();
        if tiers.is_empty() {
            return self.empty(130);
        }
        let selected = p
            .tier
            .as_deref()
            .filter(|s| tiers.iter().any(|(t, _)| t == s));
        let step = 394 / (tiers.len() + 1) as i32;
        self.button(
            [96, 106, step - 4, 36],
            "All",
            Tier(None),
            selected.is_none(),
        )?;
        for (i, &(tier, color)) in tiers.iter().enumerate() {
            let x = 96 + (i as i32 + 1) * step;
            let b = [x, 106, step - 4, 36];
            let hot = self.hit(b, Tier(Some(tier.into())));
            if hot || selected == Some(tier) {
                self.slab(b, 7, WELL, Some(color))?;
            }
            let count = rows.iter().filter(|(t, _)| t == &tier).count();
            self.label([x, 106, step / 2, 36], tier, 19, color, true)?;
            self.label(
                [x + step / 2 - 4, 106, step / 2, 36],
                &count.to_string(),
                13,
                MUTED,
                true,
            )?;
        }
        let bottom = self.height - 83;
        if let Some(t) = selected {
            rows.retain(|(tier, _)| *tier == t);
            let per = ((bottom - 206) / 43).max(1) as usize * 9;
            let start = self.pager_at(rows.len(), per, bottom - 39)?;
            for (j, (_, id)) in rows.into_iter().skip(start).take(per).enumerate() {
                self.tile(
                    [99 + j as i32 % 9 * 43, 157 + j as i32 / 9 * 43, 40, 40],
                    id,
                )?;
            }
        } else {
            let band = (bottom - 153) / tiers.len() as i32;
            for (i, &(tier, color)) in tiers.iter().enumerate() {
                let y = 153 + i as i32 * band;
                let group: Vec<_> = rows.iter().filter(|(t, _)| *t == tier).collect();
                self.fill([96, y, 394, 1], LINE)?;
                let action = Tier(Some(tier.into()));
                let hot = self.hit([96, y, 48, band], action.clone());
                self.label([96, y + 5, 46, 38], tier, 26, color, true)?;
                self.glyph(
                    [111, y + 42, 16, 16],
                    Glyph::Next,
                    if hot { SAGE } else { MUTED },
                )?;
                let nrows = ((band - 12) / 38).max(1);
                let pitch = ((band - 12) / nrows).min(38);
                let cap = nrows as usize * 9;
                for (j, (_, id)) in group.iter().take(cap).enumerate() {
                    let b = [
                        146 + j as i32 % 9 * 38,
                        y + 7 + j as i32 / 9 * pitch,
                        35,
                        pitch - 3,
                    ];
                    if j + 1 == cap && group.len() > cap {
                        let more = self.hit(b, action.clone());
                        self.slab(b, 5, WELL, Some(if more { SAGE } else { LINE }))?;
                        self.glyph(inset(b, 7), Glyph::Next, color)?;
                    } else {
                        self.tile(b, id)?;
                    }
                }
            }
        }
        self.slab([96, bottom, 394, 70], 8, RAIL, Some(LINE))?;
        let detail = match &self.hover {
            Some(Detail(id)) => Some(id),
            _ => p.detail.as_ref(),
        };
        if let Some(id) = detail {
            self.icon([103, bottom + 12, 44, 44], id)?;
            self.label([154, bottom + 4, 330, 24], name(p, id), 16, INK, false)?;
            if let Some(desc) = asset(p, id).and_then(|a| a.description.as_deref()) {
                self.label([154, bottom + 25, 330, 43], desc, 13, MUTED, false)?;
            }
        } else {
            self.glyph(
                [110, bottom + 22, 26, 26],
                if aug { Glyph::Star } else { Glyph::Bag },
                MUTED,
            )?;
            self.label(
                [149, bottom + 8, 332, 25],
                "Pick a tier to see every icon",
                16,
                INK,
                false,
            )?;
            self.label(
                [149, bottom + 34, 332, 24],
                "Hover for details or search by name",
                14,
                MUTED,
                false,
            )?;
        }
        Ok(())
    }
    fn tile(&mut self, b: Box2, id: &str) -> Result<(), String> {
        let hot = self.hit(b, Detail(id.into()));
        self.slab(
            b,
            5,
            if hot { HOVER } else { 0xff1d1d21 },
            Some(if hot { SAGE } else { 0xff2b2b30 }),
        )?;
        let size = b[2].min(b[3]) - 4;
        self.icon(
            [
                b[0] + (b[2] - size) / 2,
                b[1] + (b[3] - size) / 2,
                size,
                size,
            ],
            id,
        )
    }
    fn guide(&mut self) -> Result<(), String> {
        let p = self.panel;
        let Some(g) = &p.guide else {
            self.glyph([270, 145, 46, 46], Glyph::Pin, MUTED)?;
            return self.label(
                [96, 207, 394, 50],
                if p.pin.is_none() {
                    "Pin a comp on the Comps page"
                } else {
                    "Waiting for the pinned guide"
                },
                16,
                INK,
                true,
            );
        };
        let carry = g
            .main_champion
            .as_deref()
            .or_else(|| g.units.first().map(|u| u.api_name.as_str()));
        self.slab([96, 59, 394, 66], 9, RAIL, Some(LINE))?;
        if let Some(id) = carry {
            self.portrait([106, 65, 48, 54], id, false)?;
        }
        self.label([165, 64, 313, 28], &g.name, 20, INK, false)?;
        let sub = [Some(source(g.source)), g.style.as_deref()]
            .into_iter()
            .flatten()
            .collect::<Vec<_>>()
            .join("   ·   ");
        self.label([165, 92, 313, 25], &sub, 14, MUTED, false)?;
        if p.tab == Tab::Tips {
            return self.tips(g);
        }
        if p.settings.team_planner {
            self.button([295, 13, 146, 34], "Restore team", Restore, true)?;
        }
        let mut y = 143;
        let mut sections = Vec::new();
        for (title, units, small) in [
            ("Final board", &g.units, false),
            ("Early game", &g.early_units, true),
        ] {
            if !units.is_empty() {
                sections.push((title, Some(units), if small { 211 } else { 259 }));
            }
        }
        for _ in g.augments.chunks(10) {
            sections.push(("Augments", None, 78));
        }
        for _ in g.alt_builds.chunks(2) {
            sections.push(("Other builds", None, 87));
        }
        let mut page = 0;
        let mut aug = 0;
        let mut alt = 0;
        let mut layout = Vec::new();
        for (title, units, h) in sections {
            if y + h > self.height - 46 && y > 143 {
                page += 1;
                y = 143;
            }
            layout.push((page, y, title, units, aug, alt));
            y += h;
            if title == "Augments" {
                aug += 10;
            }
            if title == "Other builds" {
                alt += 2;
            }
        }
        let current = self.pager(page + 1, 1)?;
        for (index, y, title, units, aug, alt) in layout {
            if index != current {
                continue;
            }
            self.label([96, y, 194, 24], title, 17, INK, false)?;
            if let Some(units) = units {
                let mut team = units.to_vec();
                let suggested = team.iter().any(|u| u.board_index.is_none());
                crate::tft::auto_place(&mut team, None, p.catalog.as_ref());
                if suggested {
                    self.label([285, y, 205, 24], "Suggested positions", 13, MUTED, true)?;
                }
                self.board(y + 36, &team, false, title == "Early game")?;
            } else if title == "Augments" {
                for (j, id) in g.augments.iter().skip(aug).take(10).enumerate() {
                    self.tile([97 + j as i32 * 39, y + 30, 35, 35], id)?;
                }
            } else {
                for (j, u) in g.alt_builds.iter().skip(alt).take(2).enumerate() {
                    let x = 96 + j as i32 * 200;
                    self.portrait([x, y + 29, 42, 47], &u.api_name, false)?;
                    self.hit([x, y + 29, 42, 47], Detail(u.api_name.clone()));
                    for (k, id) in u.items.iter().take(3).enumerate() {
                        self.tile([x + 51 + k as i32 * 41, y + 34, 36, 36], id)?;
                    }
                }
            }
        }
        Ok(())
    }
    fn tips(&mut self, g: &Comp) -> Result<(), String> {
        if g.stage_tips.is_empty() {
            return self.empty(158);
        }
        let mut lines = Vec::new();
        for tip in &g.stage_tips {
            let mut line = String::new();
            let mut first = true;
            for word in tip.tip.split_whitespace() {
                if !line.is_empty() && line.chars().count() + word.chars().count() > 37 {
                    lines.push((first, &tip.stage, std::mem::take(&mut line)));
                    first = false;
                }
                if !line.is_empty() {
                    line.push(' ');
                }
                line.push_str(word);
            }
            if !line.is_empty() {
                lines.push((first, &tip.stage, line));
            }
        }
        let mut page = 0;
        let mut y = 151;
        let mut layout = Vec::new();
        for (first, stage, line) in lines {
            if y + if first { 84 } else { 26 } > self.height - 46 {
                page += 1;
                y = 151;
            }
            let heading = first || y == 151;
            layout.push((page, y, heading, stage, line));
            y += if heading { 78 } else { 25 };
        }
        let current = self.pager(page + 1, 1)?;
        let mut prev = None;
        for (index, y, heading, stage, line) in layout {
            if index != current {
                continue;
            }
            if heading {
                if let Some(last) = prev {
                    self.fill([113, last, 2, y + 7 - last], LINE)?;
                }
                self.polygon([100, y + 6, 28, 32], 0xff30332e)?;
                self.glyph([105, y + 13, 18, 18], Glyph::Clock, SAGE)?;
                self.label([142, y + 6, 285, 32], stage, 19, INK, false)?;
                self.fill([142, y + 41, 346, 1], LINE)?;
                prev = Some(y + 38);
            }
            self.label(
                [142, if heading { y + 53 } else { y }, 348, 25],
                &line,
                15,
                INK,
                false,
            )?;
        }
        Ok(())
    }
    fn brand(&self, x: i32, y: i32, d: i32) -> Result<(), String> {
        self.slab([x, y, d, d], d / 4, 0xff141a1b, Some(0xff738d67))?;
        self.glyph([x, y, d, d], Glyph::Brand, SAGE)
    }
    fn folded(&mut self) -> Result<(), String> {
        let hot = self.hit([0, 0, 46, 126], Fold);
        self.slab(
            [1, 1, 44, 124],
            10,
            RAIL,
            Some(if hot { SAGE } else { LINE }),
        )?;
        self.fill([1, 35, 3, 56], SAGE)?;
        self.brand(11, 11, 24)?;
        if let Some(id) = self
            .panel
            .guide
            .as_ref()
            .and_then(|g| g.main_champion.as_ref())
            .or_else(|| self.panel.units.first().map(|u| &u.api_name))
        {
            self.portrait([7, 46, 32, 36], id, false)?;
        } else {
            self.glyph([11, 52, 24, 24], Glyph::Team, INK)?;
        }
        self.glyph(
            [12, 94, 22, 22],
            if self.panel.settings.side == TftSide::Left {
                Glyph::Next
            } else {
                Glyph::Back
            },
            MUTED,
        )
    }
    pub fn draw(&mut self) -> Result<(), String> {
        unsafe {
            status(GdipGraphicsClear(self.surface.graphics, 0))?;
        }
        let p = self.panel;
        if p.folded {
            return self.folded();
        }
        self.slab([1, 1, 502, self.height - 2], 13, BASE, Some(LINE))?;
        self.slab([2, 2, 79, self.height - 4], 12, RAIL, None)?;
        self.fill([69, 2, 12, self.height - 4], RAIL)?;
        self.fill([81, 2, 1, self.height - 4], LINE)?;
        self.brand(27, 16, 29)?;
        for (i, t) in Tab::enabled(p.settings).enumerate() {
            let y = 59 + i as i32 * 63;
            let on = t == p.tab;
            let hot = self.hit([3, y, 76, 59], Open(t));
            if on || hot {
                self.slab(
                    [6, y, 71, 58],
                    9,
                    if hot { HOVER } else { WELL },
                    Some(LINE),
                )?;
            }
            if on {
                self.slab([2, y + 10, 3, 38], 1, SAGE, None)?;
            }
            let glyph = match t {
                Tab::Plan => Glyph::Team,
                Tab::Guide => Glyph::Pin,
                Tab::Augments => Glyph::Star,
                Tab::Items => Glyph::Bag,
                Tab::Tips => Glyph::Clock,
            };
            self.glyph([31, y + 7, 21, 21], glyph, if on { SAGE } else { MUTED })?;
            self.label(
                [2, y + 29, 79, 24],
                if t == Tab::Tips { "Stages" } else { t.title() },
                13,
                if on || hot { INK } else { MUTED },
                true,
            )?;
        }
        self.action([456, 13, 34, 34], Glyph::Cross, Fold)?;
        let title = match p.tab {
            Tab::Plan => "Team planner",
            Tab::Augments => "Augment tiers",
            Tab::Guide => "Pinned guide",
            Tab::Items => "Item tiers",
            Tab::Tips => "Stage tips",
        };
        self.label([95, 11, 196, 38], title, 21, INK, false)?;
        match p.tab {
            Tab::Plan => {
                let key = p.settings.planner_key;
                let code = if (112..=123).contains(&key) {
                    format!("F{}", key - 111)
                } else {
                    (key as u8 as char).to_string()
                };
                let label = if p.settings.planner_alt {
                    format!("Alt+{code}")
                } else {
                    code
                };
                self.slab([249, 17, 66, 26], 6, RAIL, Some(LINE))?;
                self.label([249, 17, 66, 26], &label, 14, MUTED, true)?;
                self.glyph([97, 53, 17, 17], Glyph::Pin, MUTED)?;
                let comp =
                    p.guide
                        .as_ref()
                        .map(|g| g.name.as_str())
                        .unwrap_or(if p.pin.is_some() {
                            "Pinned guide unavailable"
                        } else {
                            "No comp pinned"
                        });
                self.label([119, 48, 262, 26], comp, 15, MUTED, false)?;
                self.label(
                    [397, 48, 93, 26],
                    &format!("{} units", p.units.len()),
                    14,
                    MUTED,
                    true,
                )?;
                self.planner()?;
                if let Some(drag) = self.drag {
                    let x = if drag.x > 450 {
                        drag.x - 51
                    } else {
                        drag.x + 7
                    };
                    self.portrait([x, drag.y - 42, 44, 49], &drag.id, true)?;
                    return Ok(());
                }
            }
            Tab::Guide | Tab::Tips => self.guide()?,
            _ => self.reference()?,
        }
        if !matches!(p.tab, Tab::Augments | Tab::Items) {
            let text = match &self.hover {
                Some(Add(id) | Detail(id)) => Some(name(p, id)),
                Some(Cell(i)) => p.at(*i).map(|u| name(p, &u.api_name)),
                Some(Done(_)) => Some("Toggle done"),
                Some(Clear) => Some("Clear planner"),
                Some(Grid) => Some(if p.compact { "Show units" } else { "Fold grid" }),
                _ => p.detail.as_ref().map(|id| name(p, id)),
            };
            if let Some(t) = text {
                self.slab([95, 47, 266, 27], 5, WELL, Some(LINE))?;
                self.label([101, 47, 255, 27], t, 14, SAGE, false)?;
            }
        }
        Ok(())
    }
}

use crate::tft::model::{Comp, Unit};
const LINE: u32 = 0xff343438;
fn inset([x, y, w, h]: Box2, n: i32) -> Box2 {
    [x + n, y + n, w - 2 * n, h - 2 * n]
}
fn hex_points(r: RectF) -> [PointF; 6] {
    [
        (0.5, 0.),
        (1., 0.25),
        (1., 0.75),
        (0.5, 1.),
        (0., 0.75),
        (0., 0.25),
    ]
    .map(|(x, y)| PointF {
        X: r.X + x * r.Width,
        Y: r.Y + y * r.Height,
    })
}
fn roster_grid(height: i32, count: usize) -> (i32, i32) {
    (10..=20)
        .map(|cols| {
            let rows = ((count as i32 + cols - 1) / cols).max(1);
            (cols, (394 / cols).min(height / rows))
        })
        .max_by_key(|&(cols, pitch)| (pitch, -cols))
        .unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn full_roster_fits_without_paging() {
        for height in [502, 576, 691, 706, 830] {
            let available = height - if height < 706 { 371 } else { 434 };
            for count in [1, 75, 94, 100, 120] {
                let (cols, pitch) = roster_grid(available, count);
                let rows = (count as i32 + cols - 1) / cols;
                assert!(cols * pitch <= 394 && rows * pitch <= available);
                assert!(pitch >= 18);
            }
        }
    }
}
