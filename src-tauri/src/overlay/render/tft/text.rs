//! DirectWrite text for the TFT panel. GDI+ thins single stems at these sizes,
//! hinted or not, so only the League overlay still draws with it.
use std::cell::RefCell;
use windows::core::{w, Interface, Result};
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Direct2D::{Common::*, *};
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::{GdiFlush, HDC};
use windows_numerics::Vector2;

const OUTFIT: &[u8] = include_bytes!("../../../../../src/assets/Outfit-Variable.ttf");

pub(in crate::overlay::render) struct Type {
    factory: IDWriteFactory5,
    loader: IDWriteInMemoryFontFileLoader,
    fonts: IDWriteFontCollection1,
    figures: IDWriteTypography,
    target: ID2D1RenderTarget,
    queue: RefCell<Vec<(IDWriteTextLayout, Vector2, u32)>>,
}

impl Type {
    pub fn new() -> Result<Self> {
        Self::with_target(None)
    }

    pub fn with_target(shared: Option<ID2D1RenderTarget>) -> Result<Self> {
        unsafe {
            let factory: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_ISOLATED)?;
            let loader = factory.CreateInMemoryFontFileLoader()?;
            factory.RegisterFontFileLoader(&loader)?;
            let file = loader.CreateInMemoryFontFileReference(
                &factory,
                OUTFIT.as_ptr().cast(),
                OUTFIT.len() as u32,
                None,
            )?;
            let set = factory.CreateFontSetBuilder()?;
            set.AddFontFile(&file)?;
            let fonts = factory.CreateFontCollectionFromFontSet(&set.CreateFontSet()?)?;
            let figures = factory.CreateTypography()?;
            for tag in [
                DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
                DWRITE_FONT_FEATURE_TAG_KERNING,
            ] {
                figures.AddFontFeature(DWRITE_FONT_FEATURE {
                    nameTag: tag,
                    parameter: 1,
                })?;
            }
            let target = if let Some(target) = shared {
                target
            } else {
                let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
                // Software keeps the overlay off the game's GPU.
                d2d.CreateDCRenderTarget(&D2D1_RENDER_TARGET_PROPERTIES {
                    r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                    pixelFormat: D2D1_PIXEL_FORMAT {
                        format: DXGI_FORMAT_B8G8R8A8_UNORM,
                        alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
                    },
                    dpiX: 96.,
                    dpiY: 96.,
                    ..Default::default()
                })?.cast()?
            };
            // ClearType fringes need an opaque background.
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            target.SetTextRenderingParams(&factory.CreateCustomRenderingParams(
                1.8,
                0.5,
                0.5,
                0.,
                DWRITE_PIXEL_GEOMETRY_FLAT,
                DWRITE_RENDERING_MODE1_NATURAL_SYMMETRIC,
                DWRITE_GRID_FIT_MODE_DISABLED,
            )?);
            Ok(Self {
                factory,
                loader,
                fonts,
                figures,
                target,
                queue: RefCell::default(),
            })
        }
    }

    fn layout(
        &self,
        text: &str,
        px: f32,
        strong: bool,
        w: f32,
        h: f32,
    ) -> Result<IDWriteTextLayout> {
        let text: Vec<u16> = text.encode_utf16().collect();
        let all = DWRITE_TEXT_RANGE {
            startPosition: 0,
            length: text.len() as u32,
        };
        unsafe {
            let format = self.factory.CreateTextFormat(
                w!("Outfit"),
                &self.fonts,
                DWRITE_FONT_WEIGHT(if strong { 600 } else { 500 }),
                DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL,
                px,
                w!("en-us"),
            )?;
            let layout = self.factory.CreateTextLayout(&text, &format, w, h)?;
            layout.SetTypography(&self.figures, all)?;
            if strong {
                layout.cast::<IDWriteTextLayout1>()?.SetCharacterSpacing(
                    0.,
                    px * -0.015,
                    0.,
                    all,
                )?;
            }
            Ok(layout)
        }
    }

    pub fn width(&self, text: &str, px: f32) -> Result<f32> {
        let layout = self.layout(text, px, true, 4096., 64.)?;
        let mut metrics = DWRITE_TEXT_METRICS::default();
        unsafe { layout.GetMetrics(&mut metrics)?; }
        Ok(metrics.width)
    }

    pub fn measure(&self, text: &str, px: f32, strong: bool) -> Result<f32> {
        let layout = self.layout(text, px, strong, 4096., 64.)?;
        let mut metrics = DWRITE_TEXT_METRICS::default();
        unsafe { layout.GetMetrics(&mut metrics)?; }
        Ok(metrics.widthIncludingTrailingWhitespace)
    }

    /// One line, centred vertically, ending in an ellipsis when it does not fit.
    /// Queued until `flush` because each Direct2D pass copies the whole panel.
    #[allow(clippy::too_many_arguments)]
    pub fn line(
        &self,
        [x, y, w, h]: [f32; 4],
        text: &str,
        px: f32,
        strong: bool,
        center: bool,
        color: u32,
    ) -> Result<()> {
        let layout = self.layout(text, px, strong, w, h)?;
        unsafe {
            layout.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            layout.SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER)?;
            if center {
                layout.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_CENTER)?;
            }
            layout.SetTrimming(
                &DWRITE_TRIMMING {
                    granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER,
                    ..Default::default()
                },
                &self.factory.CreateEllipsisTrimmingSign(&layout)?,
            )?;
        }
        self.queue
            .borrow_mut()
            .push((layout, Vector2 { X: x, Y: y }, color));
        Ok(())
    }

    /// `text` split where it wraps at `width`.
    pub fn wrap(&self, text: &str, px: f32, width: f32) -> Result<Vec<String>> {
        let layout = self.layout(text, px, false, width, f32::MAX)?;
        let mut lines = Vec::new();
        let mut count = 0;
        unsafe {
            // The first call only reports how many lines there are.
            let _ = layout.GetLineMetrics(None, &mut count);
            lines.resize(count as usize, DWRITE_LINE_METRICS::default());
            layout.GetLineMetrics(Some(&mut lines), &mut count)?;
        }
        let mut units = text.encode_utf16();
        Ok(lines
            .iter()
            .map(|line| {
                let part: Vec<_> = units.by_ref().take(line.length as usize).collect();
                String::from_utf16_lossy(&part).trim().to_owned()
            })
            .filter(|line| !line.is_empty())
            .collect())
    }

    /// Draws the queued lines over what `dc` already holds.
    pub fn flush(&self, dc: *mut core::ffi::c_void, width: i32, height: i32) -> Result<()> {
        self.flush_clipped(dc, width, height, None)
    }

    pub fn flush_clipped(
        &self,
        dc: *mut core::ffi::c_void,
        width: i32,
        height: i32,
        clip: Option<[f32; 4]>,
    ) -> Result<()> {
        let lines = self.queue.take();
        if lines.is_empty() {
            return Ok(());
        }
        unsafe {
            self.target.cast::<ID2D1DCRenderTarget>()?.BindDC(
                HDC(dc),
                &RECT {
                    left: 0,
                    top: 0,
                    right: width,
                    bottom: height,
                },
            )?;
            self.target.BeginDraw();
            if let Some([x, y, w, h]) = clip {
                self.target.PushAxisAlignedClip(
                    &D2D_RECT_F {
                        left: x,
                        top: y,
                        right: x + w,
                        bottom: y + h,
                    },
                    D2D1_ANTIALIAS_MODE_ALIASED,
                );
            }
            let drawn = self.draw(lines);
            if clip.is_some() {
                self.target.PopAxisAlignedClip();
            }
            let ended = self.target.EndDraw(None, None);
            let _ = GdiFlush();
            drawn?;
            ended?;
        }
        Ok(())
    }

    #[cfg(feature = "d2d")]
    pub fn flush_shared(&self) -> Result<()> {
        self.draw(self.queue.take())
    }

    fn draw(&self, lines: Vec<(IDWriteTextLayout, Vector2, u32)>) -> Result<()> {
        unsafe {
            let brush = self
                .target
                .CreateSolidColorBrush(&D2D1_COLOR_F::default(), None)?;
            for (layout, origin, color) in lines {
                let part = |shift: u32| (color >> shift & 255) as f32 / 255.;
                brush.SetColor(&D2D1_COLOR_F {
                    r: part(16),
                    g: part(8),
                    b: part(0),
                    a: part(24),
                });
                self.target
                    .DrawTextLayout(origin, &layout, &brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
            }
        }
        Ok(())
    }
}

impl Drop for Type {
    fn drop(&mut self) {
        unsafe {
            let _ = self.factory.UnregisterFontFileLoader(&self.loader);
        }
    }
}
