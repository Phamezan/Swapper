//! One layered HWND, no WebView and no frame loop. GDI+ draws infrequent text
//! updates directly into a premultiplied-alpha DIB (no GPU device/swap chain).
mod widgets;
pub(crate) mod tft;

use std::ptr::{null, null_mut};
use windows_sys::Win32::Foundation::{
    GetLastError, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows_sys::Win32::Graphics::Gdi::*;
use windows_sys::Win32::Graphics::GdiPlus::{self as gp, *};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

use super::icons;
use super::model::DisplayData;
use widgets::{scale, widgets, Widget, OUTLINE};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

pub fn game_bounds(pids: &[u32]) -> Option<Bounds> {
    unsafe {
        let title = wide("League of Legends (TM) Client");
        let game = FindWindowW(null(), title.as_ptr());
        if game.is_null()
            || IsIconic(game) != 0
            || IsWindowVisible(game) == 0
            || GetForegroundWindow() != game
        {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(game, &mut pid);
        if !pids.contains(&pid) {
            return None;
        }
        let mut rect = RECT::default();
        let mut origin = POINT::default();
        if GetClientRect(game, &mut rect) == 0 || ClientToScreen(game, &mut origin) == 0 {
            return None;
        }
        (rect.right >= 360 && rect.bottom >= 240).then_some(Bounds {
            x: origin.x,
            y: origin.y,
            width: rect.right,
            height: rect.bottom,
        })
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    match message {
        WM_NCHITTEST => HTTRANSPARENT as LRESULT,
        WM_MOUSEACTIVATE => MA_NOACTIVATE as LRESULT,
        _ => DefWindowProcW(hwnd, message, w, l),
    }
}

fn status(code: Status) -> Result<(), String> {
    if code == gp::Ok {
        std::result::Result::Ok(())
    } else {
        Err(format!("Overlay GDI+ error {code}"))
    }
}

pub struct Renderer {
    hwnd: HWND,
    token: usize,
    surface: Option<Surface>,
    #[cfg(feature = "d2d")]
    gpu: Option<tft::gpu::Gpu>,
    last: Option<(Bounds, DisplayData)>,
    visible: bool,
}

impl Renderer {
    pub fn new() -> Result<Self, String> {
        Self::create(false)
    }

    fn create(interactive: bool) -> Result<Self, String> {
        let d2d = interactive && std::env::var_os("SWAPPER_D2D").as_deref() != Some("0".as_ref());
        Self::create_window(interactive, d2d, false)
    }

    pub(super) fn new_clickable() -> Result<Self, String> {
        Self::create_window(false, false, true)
    }

    fn create_window(interactive: bool, _d2d: bool, clickable: bool) -> Result<Self, String> {
        let mut renderer = Self {
            hwnd: null_mut(),
            token: 0,
            surface: None,
            #[cfg(feature = "d2d")]
            gpu: None,
            last: None,
            visible: false,
        };
        unsafe {
            let input = GdiplusStartupInput {
                GdiplusVersion: 1,
                ..Default::default()
            };
            status(GdiplusStartup(&mut renderer.token, &input, null_mut()))?;
            let class = wide(if interactive {
                "SwapperTftPanel"
            } else if clickable {
                "SwapperClickableLayer"
            } else {
                "SwapperInGameOverlay"
            });
            let instance = GetModuleHandleW(null());
            let proc = if interactive {
                tft::panel_proc
            } else if clickable {
                tft::banner_window_proc
            } else {
                window_proc
            };
            let wc = WNDCLASSW {
                lpfnWndProc: Some(proc),
                hInstance: instance,
                lpszClassName: class.as_ptr(),
                ..Default::default()
            };
            if RegisterClassW(&wc) == 0 && GetLastError() != 1410 {
                return Err("Could not register overlay window".into());
            }
            let style = WS_EX_LAYERED;
            #[cfg(feature = "d2d")]
            let style = if _d2d {
                WS_EX_NOREDIRECTIONBITMAP
            } else { style };
            renderer.hwnd = CreateWindowExW(
                style
                    | (if interactive || clickable { 0 } else { WS_EX_TRANSPARENT })
                    | WS_EX_TOPMOST
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW,
                class.as_ptr(),
                class.as_ptr(),
                WS_POPUP,
                0,
                0,
                1,
                1,
                null_mut(),
                null_mut(),
                instance,
                null(),
            );
            if renderer.hwnd.is_null() {
                return Err("Could not create overlay window".into());
            }
            #[cfg(feature = "d2d")]
            if style == WS_EX_NOREDIRECTIONBITMAP {
                renderer.gpu = Some(tft::gpu::Gpu::new(renderer.hwnd).map_err(|e| e.to_string())?);
            }
            // Keep the overlay out of captures used by both HUD finders.
            let excluded = if interactive && tft::PREVIEW { WDA_NONE } else { WDA_EXCLUDEFROMCAPTURE };
            tft::capture_mode::register(renderer.hwnd, excluded)?;
        }
        std::result::Result::Ok(renderer)
    }

    fn capture_invalid(&self) -> bool {
        tft::capture_mode::invalid(self.hwnd)
    }

    fn discard_capture_invalid(layer: &mut Option<Self>) -> bool {
        if layer.as_ref().is_some_and(Self::capture_invalid) {
            *layer = None;
            return true;
        }
        false
    }

    pub fn pump(&self) {
        unsafe {
            let mut message = MSG::default();
            while PeekMessageW(&mut message, null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }

    pub fn hide(&mut self) {
        if self.visible {
            unsafe {
                ShowWindow(self.hwnd, SW_HIDE);
            }
            self.visible = false;
        }
    }

    pub fn show(&mut self, bounds: Bounds, data: &DisplayData) -> Result<(), String> {
        if self.last.as_ref().is_none_or(|(old_bounds, old)| {
            old_bounds.width != bounds.width || old_bounds.height != bounds.height || old != data
        }) {
            if self
                .surface
                .as_ref()
                .is_none_or(|s| s.width != bounds.width || s.height != bounds.height)
            {
                self.surface = Some(Surface::new(bounds.width, bounds.height)?);
            }
            let surface = self.surface.as_mut().expect("surface created");
            surface.draw(data)?;
            unsafe {
                let point = POINT {
                    x: bounds.x,
                    y: bounds.y,
                };
                let size = SIZE {
                    cx: bounds.width,
                    cy: bounds.height,
                };
                let source = POINT::default();
                let blend = BLENDFUNCTION {
                    BlendOp: AC_SRC_OVER as u8,
                    BlendFlags: 0,
                    SourceConstantAlpha: 255,
                    AlphaFormat: AC_SRC_ALPHA as u8,
                };
                if UpdateLayeredWindow(
                    self.hwnd,
                    null_mut(),
                    &point,
                    &size,
                    surface.dc,
                    &source,
                    0,
                    &blend,
                    ULW_ALPHA,
                ) == 0
                {
                    return Err("Could not update overlay window".into());
                }
            }
            self.last = Some((bounds, data.clone()));
        } else if let Some((previous, _)) = self.last.as_mut() {
            if previous.x != bounds.x || previous.y != bounds.y {
                // A move needs only a compositor position update, no bitmap redraw.
                unsafe {
                    SetWindowPos(
                        self.hwnd,
                        HWND_TOPMOST,
                        bounds.x,
                        bounds.y,
                        0,
                        0,
                        SWP_NOACTIVATE | SWP_NOSIZE,
                    );
                }
                *previous = bounds;
            }
        }
        if !self.visible {
            unsafe {
                SetWindowPos(
                    self.hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
                );
            }
            self.visible = true;
        }
        std::result::Result::Ok(())
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        self.surface.take();
        unsafe {
            if !self.hwnd.is_null() {
                tft::capture_mode::unregister(self.hwnd);
                tft::clear_painted(self.hwnd);
                DestroyWindow(self.hwnd);
            }
            if self.token != 0 {
                GdiplusShutdown(self.token);
            }
        }
    }
}

struct Surface {
    tft_text: Option<tft::Type>,
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    image: *mut GpBitmap,
    graphics: *mut GpGraphics,
    family: *mut GpFontFamily,
    /// The scoreboard numbers' face and style; null falls back to `family` in bold.
    gold_family: *mut GpFontFamily,
    gold_style: i32,
    medium: *mut GpFont,
    format: *mut GpStringFormat,
    scale: f32,
    width: i32,
    height: i32,
}

/// Steps per diamond animation cycle, at the overlay's 50 ms tick.
pub const PULSE_STEPS: u8 = 20;

impl Surface {
    fn new(width: i32, height: i32) -> Result<Self, String> {
        let mut surface = Self {
            tft_text: None,
            dc: null_mut(),
            bitmap: null_mut(),
            previous: null_mut(),
            image: null_mut(),
            graphics: null_mut(),
            family: null_mut(),
            gold_family: null_mut(),
            gold_style: FontStyleBold,
            medium: null_mut(),
            format: null_mut(),
            scale: scale(height),
            width,
            height,
        };
        unsafe {
            surface.dc = CreateCompatibleDC(null_mut());
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits = null_mut();
            surface.bitmap =
                CreateDIBSection(surface.dc, &info, DIB_RGB_COLORS, &mut bits, null_mut(), 0);
            if surface.dc.is_null() || surface.bitmap.is_null() || bits.is_null() {
                return Err("Could not allocate overlay bitmap".into());
            }
            surface.previous = SelectObject(surface.dc, surface.bitmap);
            // PixelFormat32bppPARGB: native BGRA, premultiplied for UpdateLayeredWindow.
            status(GdipCreateBitmapFromScan0(
                width,
                height,
                width * 4,
                0x000E200B,
                bits.cast(),
                &mut surface.image,
            ))?;
            status(GdipGetImageGraphicsContext(
                surface.image.cast(),
                &mut surface.graphics,
            ))?;
            status(GdipSetTextRenderingHint(
                surface.graphics,
                TextRenderingHintAntiAliasGridFit,
            ))?;
            status(GdipSetSmoothingMode(
                surface.graphics,
                SmoothingModeAntiAlias,
            ))?;
            status(GdipCreateFontFamilyFromName(
                wide("Segoe UI").as_ptr(),
                null_mut(),
                &mut surface.family,
            ))?;
            // A condensed, heavy face reads best as small numbers over the game; both ship with Windows 10+.
            for name in ["Bahnschrift SemiBold", "Segoe UI Black"] {
                if GdipCreateFontFamilyFromName(wide(name).as_ptr(), null_mut(), &mut surface.gold_family) == Ok {
                    surface.gold_style = FontStyleRegular;
                    break;
                }
                surface.gold_family = null_mut();
            }
            status(GdipCreateFont(
                surface.family,
                16.0 * surface.scale,
                FontStyleBold,
                UnitPixel,
                &mut surface.medium,
            ))?;
            status(GdipCreateStringFormat(0, 0, &mut surface.format))?;
            status(GdipSetStringFormatAlign(
                surface.format,
                StringAlignmentCenter,
            ))?;
            status(GdipSetStringFormatLineAlign(
                surface.format,
                StringAlignmentCenter,
            ))?;
        }
        std::result::Result::Ok(surface)
    }

    fn draw(&mut self, data: &DisplayData) -> Result<(), String> {
        unsafe {
            status(GdipGraphicsClear(self.graphics, 0))?;
        }
        for widget in widgets(self.width, self.height, data) {
            match widget {
                Widget::Gold(rect, gold) => self.gold(rect, gold)?,
                Widget::Objective(rect, objective) => self.objective(rect, objective)?,
                Widget::Arrow(rect, pulse) => self.arrow(rect, pulse)?,
            }
        }
        // Flush before GDI consumes the same DIB memory.
        unsafe { status(GdipFlush(self.graphics, FlushIntentionSync)) }
    }

    fn diamond(&self, x: f32, y: f32, half: f32, color: u32) -> Result<(), String> {
        let points = [
            PointF { X: x, Y: y - half },
            PointF { X: x + half, Y: y },
            PointF { X: x, Y: y + half },
            PointF { X: x - half, Y: y },
        ];
        self.with_brush(color, |brush| unsafe {
            GdipFillPolygon(self.graphics, brush, points.as_ptr(), 4, FillModeAlternate)
        })
    }

    fn text(&self, rect: RectF, text: &str, font: *mut GpFont, color: u32) -> Result<(), String> {
        let text = wide(text);
        self.with_brush(color, |brush| unsafe {
            GdipDrawString(
                self.graphics,
                text.as_ptr(),
                (text.len() - 1) as i32,
                font,
                &rect,
                self.format,
                brush,
            )
        })
    }

    /// Text as a path: a dark outline under a solid fill, crisp at small sizes on any background.
    /// Returns the glyphs' bounds, for placing things beside them.
    fn outlined(&self, rect: RectF, text: &str, size: f32, color: u32) -> Result<RectF, String> {
        let text = wide(text);
        let (family, style) = if self.gold_family.is_null() { (self.family, FontStyleBold) } else { (self.gold_family, self.gold_style) };
        let mut bounds = RectF { X: 0.0, Y: 0.0, Width: 0.0, Height: 0.0 };
        unsafe {
            let mut path = null_mut();
            status(GdipCreatePath(FillModeAlternate, &mut path))?;
            let mut result = status(GdipAddPathString(path, text.as_ptr(), (text.len() - 1) as i32, family, style, size, &rect, self.format));
            if result.is_ok() {
                result = status(GdipGetPathWorldBounds(path, &mut bounds, null_mut(), null_mut()));
            }
            if result.is_ok() {
                result = self.with_pen(OUTLINE, size * 0.24, |pen| {
                    GdipSetPenLineJoin(pen, LineJoinRound);
                    GdipDrawPath(self.graphics, pen, path)
                });
            }
            if result.is_ok() {
                result = self.with_brush(color, |brush| GdipFillPath(self.graphics, brush, path));
            }
            GdipDeletePath(path);
            result.map(|()| bounds)
        }
    }

    /// A small outlined triangle beside `glyphs`, pointing left (blue leads) or right (red leads).
    fn lead_arrow(&self, glyphs: RectF, left: bool, size: f32, color: u32) -> Result<(), String> {
        let (length, half, gap) = (size * 0.42, size * 0.3, size * 0.22);
        let middle = glyphs.Y + glyphs.Height / 2.0;
        let (tip, base) = if left { (glyphs.X - gap - length, glyphs.X - gap) } else { (glyphs.X + glyphs.Width + gap + length, glyphs.X + glyphs.Width + gap) };
        let points = [PointF { X: tip, Y: middle }, PointF { X: base, Y: middle - half }, PointF { X: base, Y: middle + half }];
        self.with_pen(OUTLINE, size * 0.2, |pen| unsafe {
            GdipSetPenLineJoin(pen, LineJoinRound);
            GdipDrawPolygon(self.graphics, pen, points.as_ptr(), 3)
        })?;
        self.with_brush(color, |brush| unsafe { GdipFillPolygon(self.graphics, brush, points.as_ptr(), 3, FillModeAlternate) })
    }

    fn rounded(
        &self,
        r: RectF,
        radius: f32,
        fill: u32,
        edge: Option<(u32, f32)>,
    ) -> Result<(), String> {
        let d = (radius * 2.0).min(r.Width).min(r.Height);
        unsafe {
            let mut path = null_mut();
            status(GdipCreatePath(FillModeAlternate, &mut path))?;
            GdipAddPathArc(path, r.X, r.Y, d, d, 180.0, 90.0);
            GdipAddPathArc(path, r.X + r.Width - d, r.Y, d, d, 270.0, 90.0);
            GdipAddPathArc(path, r.X + r.Width - d, r.Y + r.Height - d, d, d, 0.0, 90.0);
            GdipAddPathArc(path, r.X, r.Y + r.Height - d, d, d, 90.0, 90.0);
            GdipClosePathFigure(path);
            let mut result =
                self.with_brush(fill, |brush| GdipFillPath(self.graphics, brush, path));
            if let (true, Some((color, width))) = (result.is_ok(), edge) {
                result = self.with_pen(color, width, |pen| GdipDrawPath(self.graphics, pen, path));
            }
            GdipDeletePath(path);
            result
        }
    }

    fn arc(&self, r: RectF, sweep: f32, color: u32, width: f32) -> Result<(), String> {
        if sweep <= 0.0 {
            return std::result::Result::Ok(());
        }
        self.with_pen(color, width, |pen| unsafe {
            GdipSetPenStartCap(pen, LineCapRound);
            GdipSetPenEndCap(pen, LineCapRound);
            GdipDrawArc(
                self.graphics,
                pen,
                r.X,
                r.Y,
                r.Width,
                r.Height,
                -90.0,
                sweep,
            )
        })
    }

    /// Draws an alpha mask from `icons` tinted with `color`.
    fn icon(
        &self,
        rect: RectF,
        mask: &[u8; icons::SIZE * icons::SIZE],
        color: u32,
    ) -> Result<(), String> {
        let rgb = color & 0x00FF_FFFF;
        let pixels: Vec<u32> = mask
            .iter()
            .map(|alpha| (u32::from(*alpha) << 24) | rgb)
            .collect();
        unsafe {
            let mut image = null_mut();
            // PixelFormat32bppARGB (straight alpha); GDI+ premultiplies when drawing.
            status(GdipCreateBitmapFromScan0(
                icons::SIZE as i32,
                icons::SIZE as i32,
                icons::SIZE as i32 * 4,
                0x0026_200A,
                pixels.as_ptr().cast_mut().cast(),
                &mut image,
            ))?;
            GdipSetInterpolationMode(self.graphics, InterpolationModeHighQualityBicubic);
            let result = status(GdipDrawImageRect(
                self.graphics,
                image.cast(),
                rect.X,
                rect.Y,
                rect.Width,
                rect.Height,
            ));
            GdipDisposeImage(image.cast());
            result
        }
    }

    fn with_brush(
        &self,
        color: u32,
        draw: impl FnOnce(*mut GpBrush) -> Status,
    ) -> Result<(), String> {
        unsafe {
            let mut brush = null_mut();
            status(GdipCreateSolidFill(color, &mut brush))?;
            let result = status(draw(brush.cast()));
            GdipDeleteBrush(brush.cast());
            result
        }
    }

    fn with_pen(
        &self,
        color: u32,
        width: f32,
        draw: impl FnOnce(*mut GpPen) -> Status,
    ) -> Result<(), String> {
        unsafe {
            let mut pen = null_mut();
            status(GdipCreatePen1(color, width, UnitPixel, &mut pen))?;
            let result = status(draw(pen));
            GdipDeletePen(pen);
            result
        }
    }
}

impl Drop for Surface {
    fn drop(&mut self) {
        unsafe {
            if !self.format.is_null() {
                GdipDeleteStringFormat(self.format);
            }
            if !self.medium.is_null() {
                GdipDeleteFont(self.medium);
            }
            for family in [self.family, self.gold_family] {
                if !family.is_null() {
                    GdipDeleteFontFamily(family);
                }
            }
            if !self.graphics.is_null() {
                GdipDeleteGraphics(self.graphics);
            }
            if !self.image.is_null() {
                GdipDisposeImage(self.image.cast());
            }
            if !self.previous.is_null() {
                SelectObject(self.dc, self.previous);
            }
            if !self.bitmap.is_null() {
                DeleteObject(self.bitmap);
            }
            if !self.dc.is_null() {
                DeleteDC(self.dc);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_renderer_draws_fixture_and_retains_clickthrough_styles() {
        let mut renderer = Renderer::new().unwrap();
        let foreground = unsafe { GetForegroundWindow() };
        let data = serde_json::from_str(include_str!("fixtures/allgamedata.json")).unwrap();
        let display = DisplayData {
            gold: super::super::model::gold(&data),
            scoreboard: Some(Bounds { x: 100, y: 100, width: 771, height: 310 }),
            objectives: super::super::model::objectives(&data),
            skill: Some('R'),
            arrow: Some([600, 600, 32, 32]),
            pulse: 0,
        };
        let bounds = Bounds {
            x: -10000,
            y: -10000,
            width: 1280,
            height: 720,
        };
        renderer.show(bounds, &display).unwrap();
        assert_eq!(unsafe { GetForegroundWindow() }, foreground);
        let surface = renderer.surface.as_ref().unwrap().bitmap;
        renderer.show(bounds, &display).unwrap();
        assert_eq!(renderer.surface.as_ref().unwrap().bitmap, surface);
        renderer
            .show(Bounds { x: -9999, ..bounds }, &display)
            .unwrap();
        assert_eq!(renderer.surface.as_ref().unwrap().bitmap, surface);
        unsafe {
            let mut transparent = 1;
            status(GdipBitmapGetPixel(
                renderer.surface.as_ref().unwrap().image,
                0,
                0,
                &mut transparent,
            ))
            .unwrap();
            assert_eq!(
                transparent, 0,
                "outside widgets must stay fully transparent"
            );
        }
        unsafe {
            let style = GetWindowLongW(renderer.hwnd, GWL_EXSTYLE) as u32;
            for flag in [
                WS_EX_LAYERED,
                WS_EX_TRANSPARENT,
                WS_EX_TOPMOST,
                WS_EX_NOACTIVATE,
                WS_EX_TOOLWINDOW,
            ] {
                assert_ne!(style & flag, 0);
            }
        }
        renderer.hide();
        assert!(!renderer.visible);
        assert_eq!(unsafe { IsWindowVisible(renderer.hwnd) }, 0);
        let hwnd = renderer.hwnd;
        drop(renderer);
        assert_eq!(unsafe { IsWindow(hwnd) }, 0);
    }

    #[test]
    fn native_gold_draws_only_numbers_and_the_leading_row_segments() {
        let _renderer = Renderer::new().unwrap();
        let mut surface = Surface::new(1920, 1080).unwrap();
        let mut data = DisplayData {
            gold: Some(super::super::model::Gold {
                blue: 1900, red: 1400,
                rows: [Some(1600), Some(-700), Some(0), None, Some(2400)],
            }),
            scoreboard: Some(Bounds { x: 380, y: 235, width: 1156, height: 465 }),
            ..DisplayData::default()
        };
        surface.draw(&data).unwrap();
        let image = surface.image;
        let pixel = |x, y| unsafe {
            let mut color = 0;
            status(GdipBitmapGetPixel(image, x, y, &mut color)).unwrap();
            color
        };
        // Bar probes sit above each row's centred number.
        assert_eq!(pixel(958, 328), 0xFF6E9BFF);
        assert_eq!(pixel(958, 404), 0xFFFF6B7A);
        assert_eq!(pixel(958, 480), 0, "even rows have no bar");
        assert_eq!(pixel(958, 556), 0, "unknown rows stay transparent");
        assert_eq!(pixel(958, 632), 0xFF6E9BFF);
        assert_eq!(pixel(940, 328), 0, "no panels, boxes or side bars");
        assert_eq!(pixel(958, 100), 0, "the old floating panel is gone");
        data.scoreboard = None;
        surface.draw(&data).unwrap();
        assert_eq!(pixel(958, 328), 0, "losing detection removes the marker");
    }

    #[test]
    #[ignore = "exports native composites; SWAPPER_SCOREBOARD_PREVIEW selects the screenshot/scratch folder"]
    fn preview_fixture() {
        let _renderer = Renderer::new().unwrap();
        let source = std::env::var_os("SWAPPER_SCOREBOARD_PREVIEW").map(std::path::PathBuf::from);
        let output = source.clone().unwrap_or_else(std::env::temp_dir);
        for name in ["full", "practice"] {
            let path = match &source {
                Some(dir) => dir.join(format!("scoreboard-{name}-1080p.png")),
                None => std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join(format!("src/overlay/fixtures/scoreboard-{name}-frame.png")),
            };
            let (pixels, width, height) = super::super::capture::load_png(&path);
            let started = std::time::Instant::now();
            let frame = super::super::scoreboard::find_in(&pixels, width, height).unwrap();
            println!("{name}: {frame:?}, search {:?}", started.elapsed());
            let data = DisplayData {
                gold: Some(super::super::model::Gold {
                    blue: if name == "full" { 19_600 } else { 500 },
                    red: if name == "full" { 17_500 } else { 0 },
                    rows: if name == "full" { [Some(1_600), Some(-700), Some(0), None, Some(2_400)] } else { [None; 5] },
                }),
                scoreboard: Some(frame),
                ..DisplayData::default()
            };
            let mut surface = Surface::new(width as i32, height as i32).unwrap();
            surface.draw(&data).unwrap();
            let result = output.join(format!("overlay-scoreboard-{name}-preview.png"));
            let encoder = windows_sys::core::GUID::from_u128(0x557cf406_1a04_11d3_9a73_0000f81ef32e);
            // The overlay layer alone, transparent, for the settings preview.
            let layer = output.join(format!("overlay-scoreboard-{name}-layer.png"));
            unsafe { status(GdipSaveImageToFile(surface.image.cast(), wide(&layer.to_string_lossy()).as_ptr(), &encoder, null())).unwrap() };
            unsafe {
                let mut screenshot = null_mut();
                status(GdipCreateBitmapFromFile(wide(&path.to_string_lossy()).as_ptr(), &mut screenshot)).unwrap();
                let mut graphics = null_mut();
                status(GdipGetImageGraphicsContext(screenshot.cast(), &mut graphics)).unwrap();
                status(GdipDrawImageRectI(graphics, surface.image.cast(), 0, 0, width as i32, height as i32)).unwrap();
                status(GdipFlush(graphics, FlushIntentionSync)).unwrap();
                GdipDeleteGraphics(graphics);
                status(GdipSaveImageToFile(screenshot.cast(), wide(&result.to_string_lossy()).as_ptr(), &encoder, null())).unwrap();
                GdipDisposeImage(screenshot.cast());
            }
            println!("Native composite: {}", result.display());
        }
    }
}
