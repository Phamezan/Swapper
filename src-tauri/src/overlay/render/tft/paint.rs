mod cards;
mod comps;
mod planner;
mod reference;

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
    pub focus: Option<usize>,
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

fn matches_query(value: &str, query: &str) -> bool {
    if query.is_empty() {
        return true;
    }
    let normalize = |s: &str| {
        s.chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_lowercase())
            .collect::<String>()
    };
    normalize(value).contains(&normalize(query))
}

fn source(s: Source) -> &'static str {
    match s {
        Source::MetaTft => "MetaTFT",
        Source::TftAcademy => "TFTAcademy",
        Source::TftHandbook => "TFT Handbook",
        Source::LaCasita => "La Casita",
    }
}

impl Canvas<'_> {
    fn rect(&self, [x, y, w, h]: Box2) -> RectF {
        let x = x + self.panel.offset();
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
        if hot {
            self.slab(b, 4, HOVER, None)?;
        }
        self.glyph(inset(b, 7), g, if hot { SAGE } else { INK })
    }
    fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
        let hot = self.hit(b, a);
        self.slab(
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
        self.label(b, t, 14, if on { SAGE } else { INK }, true)
    }
    fn search(&mut self, y: i32, width: i32) -> Result<(), String> {
        let p = self.panel;
        let b = [self.panel.width() - width - 13, y, width, 32];
        let hot = self.hit(b, Search);
        self.slab(b, 4, RAIL, Some(if hot || p.search { SAGE } else { LINE }))?;
        self.glyph([b[0] + 7, y + 7, 18, 18], Glyph::Glass, MUTED)?;
        let hint = match p.tab {
            Tab::Plan => "Highlight unit or trait",
            Tab::Comps => "Find a comp, unit or trait",
            Tab::Items => "Find item",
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
            [b[0] + 30, y, width - 32, 32],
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
                self.action([102, y, 30, 30], Glyph::Back, Page(-1))?;
            }
            if page + 1 < pages {
                self.action([294, y, 30, 30], Glyph::Next, Page(1))?;
            }
            self.label(
                [139, y, 148, 30],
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
    fn empty(&self, y: i32) -> Result<(), String> {
        let text = if !self.panel.loaded {
            "Loading…"
        } else if !self.panel.query.is_empty() {
            "No matches"
        } else {
            "No data available"
        };
        self.label([13, y, 400, 42], text, 16, MUTED, true)
    }
    pub fn draw(&mut self) -> Result<(), String> {
        unsafe {
            status(GdipGraphicsClear(self.surface.graphics, 0))?;
        }
        let p = self.panel;
        let width = p.width();
        self.slab([1, 1, width - 2, self.height - 2], 8, BASE, Some(LINE))?;
        self.slab([2, 2, width - 4, 41], 7, RAIL, None)?;
        self.fill([2, 34, width - 4, 10], RAIL)?;
        self.glyph([13, 11, 22, 22], Glyph::Brand, INK)?;
        self.label([40, 2, 90, 40], "Swapper", 16, INK, false)?;
        for (i, tab) in Tab::enabled(p.settings).enumerate() {
            let x = 132 + i as i32 * 48;
            let on = tab == p.tab;
            let hot = self.hit([x, 1, 48, 42], Open(tab));
            if on || hot {
                self.fill([x, 2, 48, 41], if hot { HOVER } else { WELL })?;
            }
            if on {
                self.fill([x, 41, 48, 2], SAGE)?;
            }
            let glyph = match tab {
                Tab::Plan => Glyph::Team,
                Tab::Comps => Glyph::Group,
                Tab::Items => Glyph::Bag,
                Tab::Augments => Glyph::Crystal,
            };
            self.glyph([x + 14, 12, 20, 20], glyph, if on { SAGE } else { MUTED })?;
        }
        self.fill([2, 43, width - 4, 1], LINE)?;
        if p.folded {
            self.folded()?;
        } else {
            self.fill([2, 44, width - 4, 42], 0xff19191d)?;
            self.fill([2, 86, width - 4, 1], LINE)?;
            self.action(
                [width - 40, 49, 32, 32],
                if p.tab == Tab::Plan {
                    Glyph::Up
                } else {
                    Glyph::Cross
                },
                Fold,
            )?;
            if p.tab == Tab::Items && p.item_list {
                self.action([10, 49, 32, 32], Glyph::Back, Recipes(true))?;
                self.label([52, 44, 200, 42], "Item tiers", 16, INK, false)?;
            } else {
                self.label([12, 45, 196, 40], p.tab.title(), 16, INK, false)?;
            }
            match p.tab {
                Tab::Plan => self.planner()?,
                Tab::Comps => self.comps()?,
                Tab::Items if !p.item_list => self.recipes()?,
                _ => self.rankings()?,
            }
            if let Some(drag) = self.drag {
                let x = (drag.x + 7).clamp(2, WIDTH - 46);
                self.portrait(
                    [x, (drag.y - 42).clamp(2, self.height - 51), 44, 49],
                    &drag.id,
                    true,
                )?;
            } else {
                self.card()?;
            }
        }
        if let Some((b, _)) = self.focus.and_then(|i| self.hits.get(i)) {
            self.slab(inset(*b, 1), 4, 0, Some(SAGE))?;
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
