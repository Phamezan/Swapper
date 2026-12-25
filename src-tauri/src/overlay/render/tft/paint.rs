mod cards;
mod augment;
pub(super) mod banner;
pub(super) mod hud;
pub(super) use augment::{augment_layer, item_choice_layer};
pub(super) use reference::tier_order as augment_tier_order;
mod controls;
mod comps;
mod guide;
mod planner;
mod planner_smeech;
mod explorer;
mod item;
mod reference;
mod sheets;
mod versions;

#[cfg(feature = "d2d")]
pub(super) const MISO: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/miso.bgra"));

#[derive(Clone, Copy)]
pub(super) enum Miso { Sit = 0, Loaf = 2, Sad = 6, Busy = 7 }

#[cfg(feature = "d2d")]
impl Miso {
    // Cumulative timings from dashboardEmptyModel.ts. Columns 6 and 7 are blank.
    pub(super) fn frame(self, ms: u128) -> usize {
        let ends = match self {
            Self::Sit => [1500, 1600, 1730, 2050, 2270, 3000],
            Self::Busy => [160, 290, 450, 610, 740, 900],
            Self::Loaf | Self::Sad => return 0,
        };
        let t = ms % ends[5];
        ends.partition_point(|&end| end <= t)
    }
}

#[cfg(all(test, feature = "d2d"))]
#[test]
fn miso_skips_blank_atlas_cells() {
    for pose in [Miso::Sit, Miso::Busy, Miso::Loaf, Miso::Sad] {
        let mut last = None;
        for ms in 0..=3000 {
            let frame = pose.frame(ms);
            if last == Some(frame) { continue; }
            last = Some(frame);
            assert!(frame < 6);
            let start = (pose as usize * 104 * 768 + frame * 96) * 4;
            assert!(MISO[start..].chunks(768 * 4).take(104)
                .any(|line| line[..96 * 4].chunks_exact(4).any(|px| px[3] == 255)));
        }
    }
}

use super::{
    native::Glyph,
    plan::{Action::*, RetryTarget, Tab},
    *,
};
use crate::tft::model::{Asset, Source};
use std::collections::BTreeMap;
use std::result::Result::Ok;

#[cfg(feature = "d2d")]
use gpu::ui::{
    BRAND as SAGE, BRAND_INK, HIGHLIGHT, LINE_1, LINE_2, LINE_3, LOSS,
    SURFACE_0 as RAIL, SURFACE_1 as BASE, SURFACE_2 as RAISED, SURFACE_3 as WELL,
    SURFACE_HOVER as HOVER, TEXT_1 as INK, TEXT_2 as MUTED, TEXT_3,
};

#[cfg(feature = "d2d")]
pub(super) use gpu::ui::WELL_DEEP as DEEP_WELL;

// Native equivalents of theme.css surface, text, brand and tier tokens.
#[cfg(not(feature = "d2d"))]
const RAIL: u32 = 0xff0b0b0d;
#[cfg(not(feature = "d2d"))]
const LINE_1: u32 = 0x12ffffff;
#[cfg(not(feature = "d2d"))]
const LINE_2: u32 = 0x1cffffff;
#[cfg(not(feature = "d2d"))]
const LINE_3: u32 = 0x2effffff;
#[cfg(not(feature = "d2d"))]
const HIGHLIGHT: u32 = 0x0fffffff;
#[cfg(not(feature = "d2d"))]
pub(super) const DEEP_WELL: u32 = 0xff0c0c0f;
#[cfg(not(feature = "d2d"))]
const BASE: u32 = 0xff131316;
const SLAB: u32 = 0xff16161a;
#[cfg(not(feature = "d2d"))]
const RAISED: u32 = 0xff19191d;
#[cfg(not(feature = "d2d"))]
const WELL: u32 = 0xff202025;
#[cfg(not(feature = "d2d"))]
const HOVER: u32 = 0xff28282e;
const SLAB_LINE: u32 = 0xff25252b;
#[cfg(not(feature = "d2d"))]
const INK: u32 = 0xfff2f2f4;
#[cfg(not(feature = "d2d"))]
const MUTED: u32 = 0xffb6b6be;
#[cfg(not(feature = "d2d"))]
const TEXT_3: u32 = 0xff8d8d97;
#[cfg(not(feature = "d2d"))]
const SAGE: u32 = 0xffc5e39e;
#[cfg(not(feature = "d2d"))]
const BRAND_INK: u32 = 0xff15200d;

const SAGE_INK: u32 = 0xffd6eeb5;
const SAGE_FILL: u32 = 0x21c5e39e;
const SAGE_BORDER: u32 = 0x99c5e39e;
const GOLD: u32 = 0xfff0b45a;
const WIN: u32 = 0xff5fcfb4;
#[cfg(not(feature = "d2d"))]
const LOSS: u32 = 0xffef8f89;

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
    #[cfg(feature = "d2d")]
    Gpu(&'a gpu::Gpu),
}

// Keep the existing paint functions and hit boxes identical for the two backends.
macro_rules! gdi {
    ($canvas:expr, $gpu:ident => $draw:expr) => {
        match $canvas.surface {
            Target::Gdi(s) => s,
            #[cfg(feature = "d2d")]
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
    pub hover_index: Option<usize>,
    pub scrollbar: Option<(Box2, usize)>,
    /// Hit index range of the active picker's result list, if one is open.
    pub picker_hits: Option<PickerHits>,
    pub clip_y: Option<(i32, i32)>,
    pub hover: Option<Action>,
    pub drag: Option<&'a Drag>,
    pub flyout: Option<Flyout>,
}

fn active_sheet<'a>(_p: &'a Panel, i: usize) -> &'a tools::Sheet {
    #[cfg(test)]
    if let Some(s) = &_p.tools.fixture {
        return s;
    }
    &tools::DATA.sheets[i]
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
    #[cfg(feature = "d2d")]
    {
        use gpu::ui::*;
        match cost {
            1 => TFT_COST_1, 2 => TFT_COST_2, 3 => TFT_COST_3,
            4 => TFT_COST_4, 5 => TFT_COST_5, 7 => TFT_COST_7,
            _ => MUTED,
        }
    }
    #[cfg(not(feature = "d2d"))]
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
        Source::Experimental => "Experimental",
        Source::Bamboo => "Bamboo",
    }
}

/// Provider art id for each guide source, loaded from the bundled PNGs in `data.rs`.
/// Mirrors `SOURCE_ICONS` in `src/full-app/tft/model.ts`.
pub(super) fn source_icon(s: Source) -> &'static str {
    match s {
        Source::TftAcademy => "TFTAcademy",
        Source::LaCasita => "La Casita",
        Source::MetaTft => "MetaTFT",
        Source::TftHandbook => "TFT Handbook",
        Source::Experimental => "Experimental",
        Source::Bamboo => "Bamboo",
    }
}

#[test]
fn source_icon_covers_every_source() {
    let all = [
        Source::TftAcademy,
        Source::LaCasita,
        Source::MetaTft,
        Source::TftHandbook,
        Source::Experimental,
        Source::Bamboo,
    ];
    let mut ids = std::collections::BTreeSet::new();
    for s in all {
        let id = source_icon(s);
        assert!(!id.is_empty());
        assert!(ids.insert(id), "duplicate source icon id for {s:?}");
    }
    assert_eq!(source_icon(Source::TftAcademy), "TFTAcademy");
    assert_eq!(source_icon(Source::Experimental), "Experimental");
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
    fn explorer_menu_open(&self) -> bool {
        !self.panel.folded && self.panel.tab == Tab::Explorer
            && self.panel.stats.picker.as_ref().is_some_and(stats::Picker::is_menu)
    }

    fn hit(&mut self, b: Box2, a: Action) -> bool {
        let b = if let Some((min_y, max_y)) = self.clip_y {
            let y0 = b[1].max(min_y);
            let y1 = (b[1] + b[3]).min(max_y);
            if y1 - y0 < 4 {
                return false;
            }
            [b[0], y0, b[2], y1 - y0]
        } else {
            b
        };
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
        Self::bitmap(s, r, pixels.as_raw(), 64, 64, 256)
    }

    /// Draws an alpha-mask icon tinted to `tint`, keeping the mask alpha.
    fn icon_tinted(&self, b: Box2, id: &str, tint: u32) -> Result<(), String> {
        let Some(Some(pixels)) = self.panel.icons.get(id) else {
            return self.icon(b, id);
        };
        let mut tinted = (*pixels).clone();
        for px in tinted.pixels_mut() {
            px.0[0] = (tint & 0xff) as u8;
            px.0[1] = ((tint >> 8) & 0xff) as u8;
            px.0[2] = ((tint >> 16) & 0xff) as u8;
        }
        let r = self.rect(b);
        let key = format!("{id}:{tint:08x}");
        let s = gdi!(self, g => g.icon(r, &key, &tinted));
        Self::bitmap(s, r, tinted.as_raw(), 64, 64, 256)
    }

    fn bitmap(s: &Surface, r: RectF, pixels: &[u8], w: i32, h: i32, stride: i32) -> Result<(), String> {
        assert!(pixels.len() >= (h * stride) as usize);
        unsafe {
            let mut bitmap = null_mut();
            status(GdipCreateBitmapFromScan0(
                w,
                h,
                stride,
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
    fn clip_rounded(&self, b: Box2, r: i32, draw: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            return g.clip_rounded(self.rect(b), r as f32 * self.scale, draw);
        }
        let _ = (b, r);
        draw()
    }
    fn rounded_gradient_edge(&self, r: RectF, radius: f32, from: u32, to: u32, width: f32) -> Result<(), String> {
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            return g.rounded_gradient_edge(r, radius, from, to, width);
        }
        let _ = to;
        self.rounded(r, radius, 0, Some((from, width)))
    }
    fn tint(&self, color: u32) -> u32 {
        let alpha = self.panel.settings.opacity as u32 * 255 / 100;
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            if g.frost { return alpha.min(240) << 24 | color & 0xffffff; }
        }
        // Composite the 94% matte over a solid base. Even 6% live text is legible.
        mix_rgb(color, BASE, alpha.max(240) as u8)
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
    fn scroll_start(&mut self, top: i32, count: usize, visible: usize) -> usize {
        let x = self.panel.width() - 7;
        self.scroll_start_at(top, count, visible, x)
    }

    fn scroll_start_at(&mut self, top: i32, count: usize, visible: usize, x: i32) -> usize {
        let limit = count.saturating_sub(visible);
        let start = self.panel.offsets[self.panel.tab as usize].min(limit);
        if limit != 0 {
            let track = self.height - top - 8;
            let h = (track * visible as i32 / count as i32).max(22);
            let y = top + (track - h) * start as i32 / limit as i32;
            self.scrollbar = Some(([x, y, 4, h], limit));
        }
        start
    }

    /// Pixel-offset scrolling for variable-height content, clamped so the last
    /// step lands flush with the viewport bottom (zero dead space at the end).
    fn scroll_pixels(&mut self, top: i32, content_h: i32, step: i32) -> i32 {
        self.scroll_pixels_between(top, self.height - 8, content_h, step)
    }

    fn scroll_pixels_between(&mut self, top: i32, bottom: i32, content_h: i32, step: i32) -> i32 {
        let view_h = (bottom - top).max(1);
        let overflow = (content_h - view_h).max(0);
        if overflow == 0 {
            return 0;
        }
        let step = step.max(1);
        let limit = (overflow as usize).div_ceil(step as usize);
        let pos = self.panel.offsets[self.panel.tab as usize].min(limit);
        let thumb_h = (view_h * view_h / content_h.max(view_h)).max(22).min(view_h);
        let thumb_y = top + (view_h - thumb_h) * pos as i32 / limit as i32;
        self.scrollbar = Some(([self.panel.width() - 7, thumb_y, 4, thumb_h], limit));
        if pos == limit {
            overflow
        } else {
            (pos as i32 * step).min(overflow)
        }
    }

    fn clip_scroll(
        &mut self,
        top: i32,
        bottom: i32,
        draw: impl FnOnce(&mut Self) -> Result<(), String>,
    ) -> Result<(), String> {
        self.flush()?;
        let r = self.rect([2, top, self.panel.width() - 4, (bottom - top).max(0)]);
        let prev = self.clip_y.replace((top, bottom));
        match self.surface {
            #[cfg(feature = "d2d")]
            Target::Gpu(g) => {
                g.push_clip(r);
                let result = draw(self);
                self.clip_y = prev;
                let flushed = g.flush();
                g.pop_clip();
                result?;
                flushed
            }
            Target::Gdi(s) => {
                unsafe {
                    status(GdipSetClipRect(
                        s.graphics,
                        r.X,
                        r.Y,
                        r.Width,
                        r.Height,
                        CombineModeReplace,
                    ))?;
                }
                let result = draw(self);
                self.clip_y = prev;
                let gdi_res = unsafe {
                    let flushed = status(GdipFlush(s.graphics, FlushIntentionSync));
                    GdipResetClip(s.graphics);
                    flushed
                };
                let text_res = self
                    .font()?
                    .flush_clipped(s.dc, s.width, s.height, Some([r.X, r.Y, r.Width, r.Height]))
                    .map_err(|e| e.to_string());
                result?;
                gdi_res?;
                text_res
            }
        }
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
    fn diamond(&self, b: Box2, color: u32) -> Result<(), String> {
        let r = self.rect(b);
        let points = [
            PointF { X: r.X + r.Width * 0.5, Y: r.Y },
            PointF { X: r.X + r.Width, Y: r.Y + r.Height * 0.5 },
            PointF { X: r.X + r.Width * 0.5, Y: r.Y + r.Height },
            PointF { X: r.X, Y: r.Y + r.Height * 0.5 },
        ];
        let s = gdi!(self, g => g.path(&points, color, None));
        s.with_brush(color, |brush| unsafe {
            GdipFillPolygon(
                s.graphics,
                brush,
                points.as_ptr(),
                4,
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
        #[cfg(feature = "d2d")]
        if let Target::Gpu(g) = self.surface {
            return g.popover(self.rect(b), self.scale);
        }
        self.pane(b, 8, fill, Some(edge))
    }

    fn miso(&self, y: i32, pose: Miso) -> Result<(), String> {
        let x = self.panel.width() / 2;
        if !matches!(pose, Miso::Sit) {
            for b in [[x-60,y,10,1], [x-60,y,1,10], [x+51,y+109,10,1], [x+60,y+100,1,10]] {
                self.fill(b, 0x40ffffff)?;
            }
        }
        #[cfg(feature = "d2d")]
        {
            let r = self.rect([x - 48, y + 3, 96, 104]);
            let s = gdi!(self, g => g.miso(r, pose));
            let offset = pose as usize * 104 * 768 * 4;
            return Self::bitmap(s, r, &MISO[offset..], 96, 104, 768 * 4);
        }
        #[cfg(not(feature = "d2d"))]
        Ok(())
    }

    fn status_message(&self, y: i32, pose: Miso, title: &str, subtitle: &str) -> Result<(), String> {
        let w = self.panel.width() - 26;
        let mut top = y;
        if self.height - y >= 172 {
            self.miso(y, pose)?;
            top += 114;
        }
        self.text([13, top, w, 26], title, 15, true, INK, true)?;
        self.label([13, top+26, w, 24], subtitle, 12, MUTED, true)
    }

    fn feed_failed(
        &mut self,
        y: i32,
        title: &str,
        subtitle: &str,
        target: RetryTarget,
    ) -> Result<(), String> {
        let y = y + ((self.height - y - 216) / 3).max(0);
        self.status_message(y, Miso::Sad, title, subtitle)?;
        let b = [181, y + 174, 64, 28];
        if self.panel.retry_available(target) {
            self.button(b, "Retry", RetryFeed(target), false)
        } else {
            self.slab(b, 4, WELL, Some(LINE))?;
            self.label(b, "Retry", 12, TEXT_3, true)
        }
    }

    fn empty(&self, y: i32) -> Result<(), String> {
        let p = self.panel;
        let y = y + ((self.height - y - 164) / 3).max(0);
        if !p.loaded {
            self.status_message(y, Miso::Busy, "Loading…", "")
        } else if !p.query.is_empty() || p.tier.is_some() || p.kind.is_some() {
            self.status_message(y, Miso::Loaf, "No matches", "Try another search or clear a filter")
        } else {
            self.status_message(y, Miso::Sad, "No data available", "")
        }
    }

    pub fn draw(&mut self) -> Result<(), String> {
        #[allow(irrefutable_let_patterns)]
        if let Target::Gdi(s) = self.surface {
            unsafe { status(GdipGraphicsClear(s.graphics, 0))?; }
        }
        let p = self.panel;
        if p.minimized {
            self.puck()?;
            return self.flush();
        }
        let width = p.width();
        self.dock()?;
        if p.folded {
            self.folded()?;
        } else {
            self.pane([2, 44, width - 4, 42], 0, if p.tab == Tab::Explorer { 0xff17181c } else { RAISED }, None)?;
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
                let vault = i == tools::TECH_VAULT;
                let sheet = (!vault).then(|| active_sheet(p, i));
                let (title, back) = if p.tools.calculator {
                    ("Roll odds", tools::Edit::Calculator(false))
                } else if !vault && sheet.is_some_and(|s| s.id == "smeech-unlock") && p.tools.smeech_detail.is_some() {
                    (sheet.unwrap().title.as_str(), tools::Edit::Smeech(None))
                } else if vault {
                    ("Tech Vault", tools::Edit::Open(None))
                } else {
                    (sheet.unwrap().title.as_str(), tools::Edit::Open(None))
                };
                self.action([10, 49, 32, 32], Glyph::Back, Tool(back))?;
                let image = if vault { Some("Bamboo") } else { sheet.and_then(|s| s.image.as_deref()) };
                let tier = if vault { None } else { sheet.and_then(|s| s.tier) };
                let left = if !p.tools.calculator && image.is_some() {
                    self.icon_socket([48, 51, 28, 28], image, tier)?;
                    84
                } else {
                    52
                };
                self.label([left, 44, 344 - left, 42], title, 16, INK, false)?;
                let color = if self.hit([348,49,32,32], Credits) { SAGE } else { MUTED };
                self.slab([355,56,18,18],9,0,Some(color))?;
                self.text([355,55,18,19], "i", 13, true, color, true)?;
            } else if p.tab == Tab::Items {
                self.item_header()?;
            } else if p.tab != Tab::Plan && !(p.tab == Tab::Comps && p.comp_detail.is_some()) {
                self.label([12, 45, 196, 40], p.tab.title(), 16, INK, false)?;
                if p.tab == Tab::Explorer {
                    self.explorer_header()?;
                }
            }
            match p.tab {
                Tab::Plan => self.planner()?,
                Tab::Explorer => self.explorer()?,
                Tab::Tools => self.sheets()?,
                Tab::Comps => self.comps()?,
                Tab::Items => self.items()?,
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
        if !self.explorer_menu_open() {
            self.dock_hint()?;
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
fn matte_floor_applies_only_to_surfaces() {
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
        hover_index: None,
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: None,
        drag: None,
        flyout: None,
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
        assert_eq!(alpha(x, y), 255, "surface at {x},{y}");
    }
    assert_eq!((alpha(170, 20), alpha(170, 50)), (255, 255));
    assert_eq!((10..60).map(|x| alpha(x, 70)).max(), Some(255));
}

#[test]
fn full_colour_augment_art_renders_untinted_over_the_backdrop() {
    // Semi-transparent edge pixel and opaque body, as in shaded Academy art.
    let mut src = image::RgbaImage::from_pixel(64, 64, image::Rgba([181, 154, 132, 255]));
    for y in 0..32 {
        for x in 0..64 {
            src.put_pixel(x, y, image::Rgba([181, 154, 132, 128]));
        }
    }
    // Real art has transparent corners; a fully opaque tile would count as baked.
    src.put_pixel(0, 63, image::Rgba([0, 0, 0, 0]));
    let mut png = std::io::Cursor::new(vec![]);
    src.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let job = super::data::Job::augment(
        "DA_Test".into(),
        "https://assets.tftacademy.com/augments/DA_Test.webp".into(),
        Some(1),
    );
    let art = job.decode(&job.urls[0], png.get_ref()).unwrap();
    let mut p = Panel::default();
    p.icons.insert("DA_Test".into(), Some(art));
    let _running = Renderer::create(false).unwrap();
    let mut surface = Surface::new(64, 64).unwrap();
    surface.tft_text = Some(Type::new().unwrap());
    let canvas = Canvas {
        surface: Target::Gdi(&surface),
        panel: &p,
        hits: vec![],
        scale: 1.,
        offset: 0,
        gutter: 0,
        height: 64,
        focus: None,
        hover_index: None,
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: None,
        drag: None,
        flyout: None,
    };
    const BACKDROP: u32 = 0xff202428;
    unsafe { status(GdipGraphicsClear(surface.graphics, 0)).unwrap() };
    canvas.fill([0, 0, 64, 64], BACKDROP).unwrap();
    canvas.icon([0, 0, 64, 64], "DA_Test").unwrap();
    canvas.flush().unwrap();
    let mut pixels = vec![0u8; 64 * 64 * 4];
    unsafe {
        GdiFlush();
        GetBitmapBits(surface.bitmap, pixels.len() as i32, pixels.as_mut_ptr().cast());
    }
    let back = [BACKDROP & 0xff, BACKDROP >> 8 & 0xff, BACKDROP >> 16 & 0xff]; // B, G, R
    let source = [132u32, 154, 181]; // B, G, R
    for (y, alpha) in [(48usize, 255u32), (16, 128)] {
        let at = (y * 64 + 32) * 4;
        for c in 0..3 {
            let want = (source[c] * alpha + back[c] * (255 - alpha)) / 255;
            let got = u32::from(pixels[at + c]);
            assert!(got.abs_diff(want) <= 3, "row {y} channel {c}: {got} vs {want} (bgra {:?})", &pixels[at..at + 4]);
        }
    }
}

#[cfg(test)]
pub(super) fn cheat_layer(
    surface: Target<'_>,
    panel: &Panel,
    view: &super::cheat::View,
    scale: f32,
    now: Instant,
    reduced: bool,
) -> Result<(), String> {
    cheat_layer_with_camera(surface, panel, view, scale, now, reduced, None)
}

pub(super) fn cheat_layer_with_camera(
    surface: Target<'_>,
    panel: &Panel,
    view: &super::cheat::View,
    scale: f32,
    now: Instant,
    reduced: bool,
    camera_seconds: Option<u64>,
) -> Result<(), String> {
    if let Target::Gdi(s) = surface {
        unsafe { status(GdipGraphicsClear(s.graphics, 0))?; }
    }
    let height = super::cheat::banner_height(view);
    let mut canvas = Canvas {
        surface,
        panel,
        hits: vec![],
        scale,
        offset: 0,
        gutter: 0,
        height,
        focus: None,
        hover_index: None,
        scrollbar: None, picker_hits: None,
        clip_y: None,
        hover: None,
        drag: None,
        flyout: None,
    };
    canvas.cheat_banner(view, now, reduced, camera_seconds)
}
