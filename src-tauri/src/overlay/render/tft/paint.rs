mod cards;
mod comps;
mod planner;
mod explorer;
mod quick;
mod reference;
mod sheets;

use super::{
    native::Glyph,
    plan::{Action::*, Tab},
    *,
};
use crate::tft::model::{Asset, Source};
use std::collections::BTreeMap;
use std::result::Result::Ok;

#[cfg(feature = "d2d-spike")]
use gpu::ui::{
    SURFACE_0 as RAIL, SURFACE_1 as BASE, SURFACE_2 as RAISED, SURFACE_3 as WELL,
    SURFACE_HOVER as HOVER, TEXT_1 as INK, TEXT_2 as MUTED, TEXT_3, BRAND as SAGE,
};

// Native equivalents of theme.css surface, text, brand and tier tokens.
#[cfg(not(feature = "d2d-spike"))]
const RAIL: u32 = 0xff0b0b0d;
const DEEP_WELL: u32 = 0xff0c0c0f;
#[cfg(not(feature = "d2d-spike"))]
const BASE: u32 = 0xff131316;
const SLAB: u32 = 0xff16161a;
#[cfg(not(feature = "d2d-spike"))]
const RAISED: u32 = 0xff19191d;
#[cfg(not(feature = "d2d-spike"))]
const WELL: u32 = 0xff202025;
#[cfg(not(feature = "d2d-spike"))]
const HOVER: u32 = 0xff28282e;
const SLAB_LINE: u32 = 0xff25252b;
#[cfg(not(feature = "d2d-spike"))]
const INK: u32 = 0xfff2f2f4;
#[cfg(not(feature = "d2d-spike"))]
const MUTED: u32 = 0xffb6b6be;
#[cfg(not(feature = "d2d-spike"))]
const TEXT_3: u32 = 0xff8d8d97;
#[cfg(not(feature = "d2d-spike"))]
const SAGE: u32 = 0xffc5e39e;
const SAGE_INK: u32 = 0xffd6eeb5;
const SAGE_FILL: u32 = 0x21c5e39e;
const SAGE_BORDER: u32 = 0x99c5e39e;
const GOLD: u32 = 0xfff0b45a;

/// Blends `fg` over `bg` by `weight` in `0..=255`, returning an opaque ARGB colour.
fn mix_rgb(fg: u32, bg: u32, weight: u8) -> u32 {
    let w = u16::from(weight);
    let inv = 255 - w;
    let ch = |shift: u32| -> u32 {
        let a = u16::from(((fg >> shift) & 0xff) as u8);
        let b = u16::from(((bg >> shift) & 0xff) as u8);
        u32::from(((a * w + b * inv) / 255) as u8) << shift
    };
    0xff00_0000 | ch(16) | ch(8) | ch(0)
}

#[derive(Clone, Copy)]
pub(super) enum Target<'a> {
    Gdi(&'a Surface),
    #[cfg(feature = "d2d-spike")]
    Gpu(&'a gpu::Gpu),
}

// Keep the existing paint functions and hit boxes identical for the two backends.
macro_rules! gdi {
    ($canvas:expr, $gpu:ident => $draw:expr) => {
        match $canvas.surface {
            Target::Gdi(s) => s,
            #[cfg(feature = "d2d-spike")]
            Target::Gpu($gpu) => return $draw,
        }
    };
}
pub(super) use gdi;

pub(super) struct Canvas<'a> {
    pub surface: Target<'a>,
    pub panel: &'a Panel,
    pub hits: Vec<Hit>,
    pub scale: f32,
    /// Room for hover cards on the panel's left, and on either side.
    pub offset: i32,
    pub gutter: i32,
    pub height: i32,
    pub focus: Option<usize>,
    pub scrollbar: Option<(Box2, usize)>,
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

fn cost_color(cost: usize) -> u32 {
    match cost {
        1 => 0xff9ba3ad,
        2 => 0xff3cc47c,
        3 => 0xff3a8ff0,
        4 => 0xffca65ed,
        5 => 0xfff5c04a,
        7 => 0xffff7ac8,
        _ => MUTED,
    }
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
        let x = x + self.offset;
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
        let s = gdi!(self, g => g.rounded(r, 0., c, None));
        s.with_brush(c, |brush| unsafe {
            GdipFillRectangle(s.graphics, brush, r.X, r.Y, r.Width, r.Height)
        })
    }
    fn label(&self, b: Box2, text: &str, size: i32, c: u32, center: bool) -> Result<(), String> {
        self.text(b, text, size, size >= 16, c, center)
    }
    fn text(
        &self,
        b: Box2,
        text: &str,
        size: i32,
        strong: bool,
        c: u32,
        center: bool,
    ) -> Result<(), String> {
        let r = self.rect(b);
        self.font()?
            .line(
                [r.X, r.Y, r.Width, r.Height],
                text,
                self.px(size),
                strong,
                center,
                c,
            )
            .map_err(|e| e.to_string())
    }
    fn px(&self, size: i32) -> f32 {
        (size as f32 * self.scale).max(12.)
    }
    fn font(&self) -> Result<&Type, String> {
        gdi!(self, g => Ok(&g.font))
            .tft_text
            .as_ref()
            .ok_or("TFT text is unavailable".into())
    }
    /// Puts the text so far on the panel. Anything drawn after covers it.
    fn flush(&self) -> Result<(), String> {
        let s = gdi!(self, g => g.flush());
        unsafe { status(GdipFlush(s.graphics, FlushIntentionSync))? };
        self.font()?
            .flush(s.dc, s.width, s.height)
            .map_err(|e| e.to_string())
    }
    fn hit(&mut self, b: Box2, a: Action) -> bool {
        let hot = self.hover.as_ref() == Some(&a);
        self.hits.push((b, a));
        hot
    }
    fn icon(&self, b: Box2, id: &str) -> Result<(), String> {
        let found = asset(self.panel, id);
        let pixels = match self.panel.icons.get(id) {
            Some(Some(pixels)) => pixels,
            None if found.is_some_and(|a| a.icon_url.is_some()) => {
                return self.slab(b, 4, 0x14ffffff, None);
            }
            _ => {
                let color = match found.and_then(|a| a.tier) {
                    Some(2) => GOLD,
                    Some(3) => 0xffcfe9f2,
                    _ => MUTED,
                };
                return self.glyph(b, Glyph::Gem, color);
            }
        };
        let r = self.rect(b);
        let s = gdi!(self, g => g.icon(r, id, pixels));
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
                s.graphics,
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
        self.rounded(self.rect(b),
            r as f32 * self.scale,
            fill,
            edge.map(|c| (c, self.scale.max(1.))),
        )
    }
    fn rounded(&self, r: RectF, radius: f32, c: u32, edge: Option<(u32, f32)>) -> Result<(), String> {
        gdi!(self, g => g.rounded(r, radius, c, edge)).rounded(r, radius, c, edge)
    }
    fn tint(&self, color: u32) -> u32 {
        (self.panel.settings.opacity as u32 * 255 / 100) << 24 | color & 0xffffff
    }
    /// Overwrites pixels, so a surface on a surface keeps the same opacity.
    /// Never smoothed: GDI+ would make the edge pixels see-through.
    fn replace(&self, draw: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        let g = gdi!(self, gpu => gpu.replace(draw)).graphics;
        unsafe {
            GdipSetCompositingMode(g, CompositingModeSourceCopy);
            GdipSetSmoothingMode(g, SmoothingModeNone);
            let result = draw();
            GdipSetCompositingMode(g, CompositingModeSourceOver);
            GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
            result
        }
    }
    /// A panel surface. Only surfaces follow the opacity setting; everything
    /// drawn with `fill`, `slab`, `icon`, `glyph` or `label` stays solid.
    fn pane(&self, b: Box2, r: i32, color: u32, edge: Option<u32>) -> Result<(), String> {
        let color = self.tint(color);
        if r == 0 {
            return self.replace(|| self.fill(b, color));
        }
        let (rect, radius) = (self.rect(b), r as f32 * self.scale);
        let s = gdi!(self, g => g.replace(|| g.rounded(rect, radius, color, edge.map(|c| (c, self.scale.max(1.))))));
        s.rounded(rect, radius, color, None)?;
        self.replace(|| s.rounded(shrink(rect), radius - 1., color, None))?;
        edge.map_or(Ok(()), |c| self.slab(b, r, 0, Some(c)))
    }
    fn hex_pane(&self, b: Box2, color: u32) -> Result<(), String> {
        let (r, color) = (self.rect(b), self.tint(color));
        self.polygon(r, color)?;
        self.replace(|| self.polygon(shrink(r), color))
    }
    fn action(&mut self, b: Box2, g: Glyph, a: Action) -> Result<(), String> {
        let hot = self.hit(b, a);
        if hot {
            self.pane(b, 4, HOVER, None)?;
        }
        self.glyph(inset(b, 7), g, if hot { SAGE } else { INK })
    }
    fn button(&mut self, b: Box2, t: &str, a: Action, on: bool) -> Result<(), String> {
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
        self.label(b, t, 14, if on { SAGE } else { INK }, true)
    }
    fn search(&mut self, y: i32, width: i32) -> Result<(), String> {
        self.search_at([self.panel.width() - width - 13, y, width, 32])
    }
    fn search_at(&mut self, b: Box2) -> Result<(), String> {
        let p = self.panel;
        let [_, y, width, _] = b;
        let hot = self.hit(b, Search);
        self.pane(b, 4, RAIL, Some(if hot || p.search { SAGE } else { LINE }))?;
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
    fn scroll_start(&mut self, top: i32, count: usize, visible: usize) -> usize {
        let limit = count.saturating_sub(visible);
        let start = self.panel.offsets[self.panel.tab as usize].min(limit);
        if limit != 0 {
            let track = self.height - top - 8;
            let h = (track * visible as i32 / count as i32).max(22);
            let y = top + (track - h) * start as i32 / limit as i32;
            self.scrollbar = Some(([self.panel.width() - 7, y, 4, h], limit));
        }
        start
    }

    fn cost(&self, id: &str) -> u32 {
        cost_color(self.panel.catalog.as_ref()
            .and_then(|c| c.assets.champion_costs.get(id)).copied().unwrap_or_default() as usize)
    }

    fn polygon(&self, r: RectF, color: u32) -> Result<(), String> {
        let points = hex_points(r);
        let s = gdi!(self, g => g.path(&points, color, None));
        s.with_brush(color, |brush| unsafe {
            GdipFillPolygon(
                s.graphics,
                brush,
                points.as_ptr(),
                6,
                FillModeAlternate,
            )
        })
    }
    fn portrait(&self, b: Box2, id: &str, hot: bool) -> Result<(), String> {
        self.polygon(self.rect(b), if hot { SAGE } else { self.cost(id) })?;
        let points = hex_points(self.rect(inset(b, 2)));
        let g = gdi!(self, gpu => gpu.clip(&points, || self.icon(b, id))).graphics;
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
    fn popover(&self, b: Box2, fill: u32, edge: u32) -> Result<(), String> {
        #[cfg(feature = "d2d-spike")]
        if let Target::Gpu(g) = self.surface {
            return g.popover(self.rect(b), self.scale);
        }
        self.pane(b, 8, fill, Some(edge))
    }

    fn empty(&self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let text = if !p.loaded {
            "Loading…"
        } else if !p.query.is_empty() || p.tier.is_some() || p.kind.is_some() {
            "No matches"
        } else {
            "No data available"
        };
        self.label([13, y, 400, 42], text, 16, MUTED, true)
    }
    pub fn draw(&mut self) -> Result<(), String> {
        #[allow(irrefutable_let_patterns)]
        if let Target::Gdi(s) = self.surface {
            unsafe { status(GdipGraphicsClear(s.graphics, 0))?; }
        }
        let p = self.panel;
        let width = p.width();
        self.pane([1, 1, width - 2, self.height - 2], 8, BASE, Some(LINE))?;
        self.pane([2, 2, width - 4, 41], 7, RAIL, None)?;
        self.pane([2, 34, width - 4, 10], 0, RAIL, None)?;
        self.glyph([13, 11, 22, 22], Glyph::Brand, INK)?;
        self.label([40, 2, 90, 40], "Swapper", 16, INK, false)?;
        for (i, tab) in Tab::enabled(p.settings).enumerate() {
            let x = 132 + i as i32 * 48;
            let on = tab == p.tab;
            let hot = self.hit([x, 1, 48, 42], Open(tab));
            if on || hot {
                self.pane([x, 2, 48, 41], 0, if hot { HOVER } else { WELL }, None)?;
            }
            #[cfg(feature = "d2d-spike")]
            if let Target::Gpu(g) = self.surface {
                g.feedback(self.rect([x, 2, 48, 41]), &Open(tab))?;
            }
            if on {
                #[cfg(feature = "d2d-spike")]
                let x = match self.surface { Target::Gpu(g) => g.tab_x(), _ => x };
                self.fill([x, 41, 48, 2], SAGE)?;
            }
            let glyph = match tab {
                Tab::Plan => Glyph::Team,
                Tab::Comps => Glyph::Group,
                Tab::Items => Glyph::Bag,
                Tab::Augments => Glyph::Crystal,
                Tab::Explorer => Glyph::Chart,
                Tab::Tools => Glyph::Die,
            };
            self.glyph([x + 14, 12, 20, 20], glyph, if on { SAGE } else { MUTED })?;
        }
        self.fill([2, 43, width - 4, 1], LINE)?;
        if p.folded {
            self.folded()?;
        } else {
            self.pane([2, 44, width - 4, 42], 0, RAISED, None)?;
            #[cfg(feature = "d2d-spike")]
            if let Target::Gpu(g) = self.surface {
                g.gradient(self.rect([2, 44, width - 4, 42]))?;
            }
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
            if let Some(i) = p.tools.sheet.filter(|_| p.tab == Tab::Tools) {
                let (title, back) = if p.tools.calculator {
                    ("Roll odds", tools::Edit::Calculator(false))
                } else {
                    (tools::DATA.sheets[i].title.as_str(), tools::Edit::Open(None))
                };
                self.action([10, 49, 32, 32], Glyph::Back, Tool(back))?;
                let left = if let Some(tier) = tools::DATA.sheets[i].tier {
                    self.metal_hex([51, 56, 16, 18], [3, 5, 6][tier as usize - 1])?;
                    75
                } else {
                    52
                };
                self.label([left, 44, 344 - left, 42], title, 16, INK, false)?;
                let color = if self.hit([348,49,32,32], Credits) { SAGE } else { MUTED };
                self.slab([355,56,18,18],9,0,Some(color))?;
                self.text([355,55,18,19], "i", 13, true, color, true)?;
            } else if p.tab == Tab::Items && (p.item_list || p.quick.is_some()) {
                self.action([10, 49, 32, 32], Glyph::Back, Recipes(true))?;
                self.label([52, 44, 200, 42], if p.item_list { "Item tiers" } else { "Quick builds" }, 16, INK, false)?;
            } else {
                self.label([12, 45, 196, 40], p.tab.title(), 16, INK, false)?;
            }
            match p.tab {
                Tab::Plan => self.planner()?,
                Tab::Explorer => self.explorer()?,
                Tab::Tools => self.sheets()?,
                Tab::Comps => self.comps()?,
                Tab::Items if p.quick.is_some() => self.quick_builds()?,
                Tab::Items if !p.item_list => self.recipes()?,
                _ => self.rankings()?,
            }
            if let Some((thumb, _)) = self.scrollbar {
                self.slab(thumb, 2, 0xff696970, None)?;
            }
            // Both can cover the panel itself.
            if self.drag.is_some() || self.gutter < CARD {
                self.flush()?;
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
        self.flush()
    }
}

use crate::tft::model::{Comp, Unit};
const LINE: u32 = 0xff343438;
fn inset([x, y, w, h]: Box2, n: i32) -> Box2 {
    [x + n, y + n, w - 2 * n, h - 2 * n]
}
fn shrink(r: RectF) -> RectF {
    RectF {
        X: r.X + 1.,
        Y: r.Y + 1.,
        Width: r.Width - 2.,
        Height: r.Height - 2.,
    }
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

#[test]
fn opacity_fades_only_surfaces() {
    let mut p = Panel::default();
    p.settings.opacity = 60;
    let art = image::RgbaImage::from_pixel(64, 64, image::Rgba([9, 9, 9, 255]));
    p.icons.insert("art".into(), Some(art));
    // Keeps GDI+ running for the surface.
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(200, 100).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let canvas = Canvas {
        surface: Target::Gdi(&surface),
        panel: &p,
        hits: vec![],
        scale: 1.,
        offset: 0,
        gutter: 0,
        height: 100,
        focus: None,
        scrollbar: None,
        hover: None,
        drag: None,
    };
    unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
    canvas.pane([0, 0, 200, 100], 8, BASE, Some(LINE)).unwrap();
    canvas.pane([10, 10, 40, 40], 4, WELL, None).unwrap();
    canvas.pane([60, 10, 40, 40], 0, RAIL, None).unwrap();
    canvas.hex_pane([110, 10, 40, 40], RAISED).unwrap();
    canvas.fill([160, 10, 20, 20], SAGE).unwrap();
    canvas.icon([160, 40, 20, 20], "art").unwrap();
    canvas
        .label([10, 55, 140, 40], "HHH", 40, INK, false)
        .unwrap();
    canvas.flush().unwrap();
    let mut pixels = vec![0u8; 200 * 100 * 4];
    unsafe {
        GdiFlush();
        GetBitmapBits(surface.bitmap, 80_000, pixels.as_mut_ptr().cast());
    }
    let alpha = |x: usize, y: usize| pixels[(y * 200 + x) * 4 + 3];
    for (x, y) in [(5, 50), (30, 30), (80, 30), (130, 30)] {
        assert_eq!(alpha(x, y), 153, "surface at {x},{y}");
    }
    assert_eq!((alpha(170, 20), alpha(170, 50)), (255, 255));
    assert_eq!((10..60).map(|x| alpha(x, 70)).max(), Some(255));
}
