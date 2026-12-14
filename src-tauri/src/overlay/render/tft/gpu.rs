//! TFT compositor. All device resources stay on the panel thread.
use super::{native::Glyph, paint::Miso, Action, Input, Layout, Panel, PointF, RectF, Tab, Type};
use std::{cell::{Cell, RefCell}, collections::HashMap, mem::ManuallyDrop, time::Instant};
use windows::core::{Interface, Result as Win};
use windows::Win32::{
    Foundation::{HMODULE, HWND, POINT},
    Graphics::{Direct2D::{Common::*, *}, Direct3D::*, Direct3D11::*, DirectComposition::*,
        Dxgi::{Common::*, IDXGIDevice, IDXGISurface}},
    UI::Shell::SHCreateMemStream,
};
use windows_numerics::{Matrix3x2, Vector2, Vector3};
use windows::UI::Composition::{Compositor, Desktop::DesktopWindowTarget, SpriteVisual, CompositionRoundedRectangleGeometry};
use windows_sys::Win32::{Foundation::HWND as Raw, UI::WindowsAndMessaging::*};

pub(super) mod ui {
    include!(concat!(env!("OUT_DIR"), "/tokens.rs"));
}
#[cfg(test)]
#[path = "../../../../theme.rs"]
mod theme;

fn err(e: windows::core::Error) -> String { e.to_string() }
fn pt(x: f32, y: f32) -> Vector2 { Vector2 { X: x, Y: y } }
fn rect(r: RectF) -> D2D_RECT_F {
    D2D_RECT_F { left: r.X, top: r.Y, right: r.X + r.Width, bottom: r.Y + r.Height }
}
fn color(c: u32) -> D2D1_COLOR_F {
    let [a, r, g, b] = c.to_be_bytes().map(|n| n as f32 / 255.);
    D2D1_COLOR_F { r, g, b, a }
}
fn props(bitmap_options: D2D1_BITMAP_OPTIONS) -> D2D1_BITMAP_PROPERTIES1 {
    D2D1_BITMAP_PROPERTIES1 {
        pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
        dpiX: 96., dpiY: 96., bitmapOptions: bitmap_options, ..Default::default()
    }
}

// Clip the host brush to the panel and the current flyout, leaving the rest of the gutter clear.
// Without a host brush the panel uses the matte surface.
struct Backdrop {
    _target: DesktopWindowTarget,
    panel: FrostRect,
    popup: FrostRect,
    _queue: Option<windows::System::DispatcherQueueController>,
}

impl Backdrop {
    fn new(hwnd: Raw) -> Win<Self> {
        use windows::Win32::System::WinRT::*;
        use windows_sys::Win32::Graphics::Dwm::*;
        unsafe {
            let queue = if windows::System::DispatcherQueue::GetForCurrentThread().is_ok() {
                None
            } else {
                Some(CreateDispatcherQueueController(DispatcherQueueOptions {
                    dwSize: std::mem::size_of::<DispatcherQueueOptions>() as u32,
                    threadType: DQTYPE_THREAD_CURRENT, apartmentType: DQTAT_COM_STA,
                })?)
            };
            let enabled = 1i32;
            windows::core::HRESULT(DwmSetWindowAttribute(hwnd, DWMWA_USE_HOSTBACKDROPBRUSH as u32,
                (&raw const enabled).cast(), 4)).ok()?;
            let comp = Compositor::new()?;
            let desktop: Composition::ICompositorDesktopInterop = comp.cast()?;
            let target = desktop.CreateDesktopWindowTarget(HWND(hwnd), false)?;
            let root = comp.CreateContainerVisual()?;
            let brush = comp.CreateHostBackdropBrush()?;
            let layer = || -> Win<FrostRect> {
                let visual = comp.CreateSpriteVisual()?;
                visual.SetBrush(&brush)?;
                let clip = comp.CreateRoundedRectangleGeometry()?;
                visual.SetClip(&comp.CreateGeometricClipWithGeometry(&clip)?)?;
                root.Children()?.InsertAtTop(&visual)?;
                Ok(FrostRect { visual, clip })
            };
            let panel = layer()?;
            let popup = layer()?;
            target.SetRoot(&root)?;
            Ok(Self { _target: target, panel, popup, _queue: queue })
        }
    }
}

struct FrostRect {
    visual: SpriteVisual,
    clip: CompositionRoundedRectangleGeometry,
}

impl FrostRect {
    fn place(&self, r: RectF, scale: f32) -> Win<()> {
        let size = pt(r.Width - 2., r.Height - 2.);
        let radius = ui::RADIUS_SM as f32 * scale;
        self.visual.SetOffset(Vector3 { X: r.X+1., Y: r.Y+1., Z: 0. })?;
        self.visual.SetSize(size)?;
        self.clip.SetSize(size)?;
        self.clip.SetCornerRadius(pt(radius, radius))
    }
}

struct Frame {
    size: D2D_SIZE_U,
    surface: IDCompositionSurface,
    canvas: ID2D1Bitmap1,
}

fn ease(ms: u128) -> f32 { 1. - (1. - (ms.min(140) as f32 / 140.)).powi(3) }

#[test]
fn transition_ends_at_140ms() {
    assert_eq!([0, 70].map(ease), [0., 0.875]);
    assert!(ease(139) < 1.);
    assert_eq!((ease(140), ease(180)), (1., 1.));
}

struct Motion {
    state: (Tab, Option<Action>, Option<Action>),
    since: Instant,
    from: f32,
    to: f32,
    progress: f32,
}

impl Motion {
    fn x(&self) -> f32 { self.from + (self.to - self.from) * self.progress }
}

pub(in crate::overlay::render) struct Gpu {
    backdrop: Option<Backdrop>,
    comp: IDCompositionDevice,
    _target: IDCompositionTarget,
    root: IDCompositionVisual,
    dc: ID2D1DeviceContext,
    brush: ID2D1SolidColorBrush,
    pub(super) font: Type,
    frame: Option<Frame>,
    icons: RefCell<HashMap<String, ID2D1Bitmap1>>,
    symbols: RefCell<HashMap<(&'static str, u32), ID2D1SvgDocument>>,
    start: Instant,
    motion: Option<Motion>,
    reduced: bool,
    pub(super) frost: bool,
    sprite: Cell<Option<(Miso, usize)>>,
}

impl Gpu {
    pub(in crate::overlay::render) fn new(hwnd: Raw) -> Win<Self> {
        unsafe {
            let device = |kind| {
                let mut d = None;
                D3D11CreateDevice(None, kind, HMODULE::default(), D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                    None, D3D11_SDK_VERSION, Some(&mut d), None, None)?;
                d.unwrap().cast::<IDXGIDevice>()
            };
            let dxgi = device(D3D_DRIVER_TYPE_HARDWARE).or_else(|_| device(D3D_DRIVER_TYPE_WARP))?;
            let factory: ID2D1Factory1 = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            let dc = factory.CreateDevice(&dxgi)?.CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE)?;
            let comp: IDCompositionDevice = DCompositionCreateDevice(&dxgi)?;
            let target = comp.CreateTargetForHwnd(HWND(hwnd), true)?;
            let root = comp.CreateVisual()?;
            target.SetRoot(&root)?;
            let mut animate = 0i32;
            SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&raw mut animate).cast(), 0);
            Ok(Self {
                backdrop: Backdrop::new(hwnd).ok(), comp, _target: target, root,
                brush: dc.CreateSolidColorBrush(&color(ui::TEXT_1), None)?,
                font: Type::with_target(Some(dc.cast()?))?, dc, frame: None,
                icons: RefCell::default(), symbols: RefCell::default(), start: Instant::now(), motion: None,
                reduced: animate == 0, sprite: Cell::new(None), frost: false,
            })
        }
    }

    pub(super) fn backdrop_active(&self) -> bool {
        use windows::System::Power::{EnergySaverStatus, PowerManager};
        self.backdrop.is_some()
            && windows::UI::ViewManagement::UISettings::new()
                .and_then(|s| s.AdvancedEffectsEnabled()).unwrap_or(false)
            && PowerManager::EnergySaverStatus().is_ok_and(|s| s != EnergySaverStatus::On)
    }

    pub(super) fn animating(&self) -> bool {
        !self.reduced && (self.motion.as_ref().is_some_and(|m| m.progress < 1.)
            || self.sprite.get().is_some_and(|(pose, i)| i != pose.frame(self.start.elapsed().as_millis())))
    }

    pub(super) fn prepare(&mut self, hwnd: Raw, l: &Layout, p: &Panel, input: &Input) -> Win<()> {
        self.frost = self.backdrop_active();
        let b = l.window;
        let size = D2D_SIZE_U { width: b.width as u32, height: b.height as u32 };
        let x = 149. + 46. * Tab::enabled(p.settings).position(|tab| tab == p.tab).unwrap_or(0) as f32;
        let state = (p.tab, input.hover.clone(), input.pressed.clone());
        if self.motion.as_ref().is_none_or(|m| m.state != state) {
            let from = self.motion.as_ref().map_or(x, Motion::x);
            self.motion = Some(Motion { state, since: Instant::now(), from, to: x, progress: 0. });
        }
        let m = self.motion.as_mut().unwrap();
        m.progress = if self.reduced { 1. } else { ease(m.since.elapsed().as_millis()) };
        self.sprite.set(None);
        unsafe {
            if self.frame.as_ref().is_none_or(|f| f.size != size) {
                let surface = self.comp.CreateSurface(size.width, size.height, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_ALPHA_MODE_PREMULTIPLIED)?;
                self.root.SetContent(&surface)?;
                let canvas = self.dc.CreateBitmap(size, None, 0, &props(D2D1_BITMAP_OPTIONS_TARGET))?;
                self.frame = Some(Frame { size, surface, canvas });
            }
            let left = l.x - b.x;
            let right = left + (p.width() as f32 * l.scale).round() as i32;
            if let Some(backdrop) = &self.backdrop {
                backdrop.popup.visual.SetIsVisible(false)?;
                backdrop.panel.place(RectF {
                    X: left as f32, Y: 0., Width: (right-left) as f32, Height: b.height as f32,
                }, l.scale)?;
            }
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, (left | (right << 16)) as isize);
            if SetWindowPos(hwnd, HWND_TOPMOST, b.x, b.y, b.width, b.height, SWP_NOACTIVATE) == 0 {
                return Err(windows::core::Error::from_win32());
            }
            self.dc.SetTarget(&self.frame.as_ref().unwrap().canvas);
            self.dc.BeginDraw();
            self.dc.Clear(None);
        }
        Ok(())
    }

    pub(super) fn finish(&self) -> Win<()> {
        let f = self.frame.as_ref().unwrap();
        unsafe {
            self.dc.EndDraw(None, None)?;
            self.dc.SetTarget(None);
            let mut offset = POINT::default();
            let surface: IDXGISurface = f.surface.BeginDraw(None, &mut offset)?;
            // DComp may pack the surface into an atlas. Respect its pixel origin.
            let result = (|| {
                let target = self.dc.CreateBitmapFromDxgiSurface(&surface,
                    Some(&props(D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW)))?;
                self.dc.SetTarget(&target);
                self.dc.BeginDraw();
                self.dc.DrawImage(&f.canvas, Some(&pt(offset.x as f32, offset.y as f32)), None,
                    D2D1_INTERPOLATION_MODE_NEAREST_NEIGHBOR, D2D1_COMPOSITE_MODE_SOURCE_COPY);
                let result = self.dc.EndDraw(None, None);
                self.dc.SetTarget(None);
                result
            })();
            f.surface.EndDraw()?;
            result?;
            self.comp.Commit()
        }
    }

    pub(super) fn flush(&self) -> Result<(), String> { self.font.flush_shared().map_err(err) }

    pub(super) fn replace(&self, draw: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        unsafe {
            self.dc.SetPrimitiveBlend(D2D1_PRIMITIVE_BLEND_COPY);
            let result = draw();
            self.dc.SetPrimitiveBlend(D2D1_PRIMITIVE_BLEND_SOURCE_OVER);
            result
        }
    }

    fn ink(&self, c: u32) -> &ID2D1SolidColorBrush {
        unsafe { self.brush.SetColor(&color(c)); }
        &self.brush
    }

    pub(super) fn rounded(&self, r: RectF, radius: f32, fill: u32, edge: Option<(u32, f32)>) -> Result<(), String> {
        let shape = D2D1_ROUNDED_RECT { rect: rect(r), radiusX: radius, radiusY: radius };
        unsafe {
            if fill != 0 { self.dc.FillRoundedRectangle(&shape, self.ink(fill)); }
            if let Some((c, width)) = edge {
                self.dc.DrawRoundedRectangle(&shape, self.ink(c), width, None);
            }
        }
        Ok(())
    }

    fn geometry(&self, points: &[PointF], closed: bool) -> Win<ID2D1PathGeometry> {
        unsafe {
            let path = self.dc.GetFactory()?.CreatePathGeometry()?;
            let sink = path.Open()?;
            sink.BeginFigure(pt(points[0].X, points[0].Y), D2D1_FIGURE_BEGIN_FILLED);
            for p in &points[1..] { sink.AddLine(pt(p.X, p.Y)); }
            sink.EndFigure(if closed { D2D1_FIGURE_END_CLOSED } else { D2D1_FIGURE_END_OPEN });
            sink.Close()?;
            Ok(path)
        }
    }

    pub(super) fn path(&self, points: &[PointF], c: u32, stroke: Option<f32>) -> Result<(), String> {
        let path = self.geometry(points, stroke.is_none()).map_err(err)?;
        unsafe {
            if let Some(width) = stroke {
                self.dc.DrawGeometry(&path, self.ink(c), width, None);
            } else {
                self.dc.FillGeometry(&path, self.ink(c), None);
            }
        }
        Ok(())
    }

    pub(super) fn push_clip(&self, r: RectF) {
        unsafe {
            self.dc.PushAxisAlignedClip(&rect(r), D2D1_ANTIALIAS_MODE_ALIASED);
        }
    }

    pub(super) fn pop_clip(&self) {
        unsafe {
            self.dc.PopAxisAlignedClip();
        }
    }

    pub(super) fn clip(&self, points: &[PointF], draw: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        let mask = self.geometry(points, true).map_err(err)?;
        let mut layer = D2D1_LAYER_PARAMETERS1 {
            geometricMask: ManuallyDrop::new(Some(mask.cast().map_err(err)?)),
            maskTransform: Matrix3x2::identity(), opacity: 1.,
            contentBounds: unsafe { mask.GetBounds(None).map_err(err)? },
            ..Default::default()
        };
        unsafe {
            self.dc.PushLayer(&layer, None);
            ManuallyDrop::drop(&mut layer.geometricMask);
            let result = draw();
            self.dc.PopLayer();
            result
        }
    }

    pub(super) fn clip_rounded(
        &self,
        r: RectF,
        radius: f32,
        draw: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let shape = D2D1_ROUNDED_RECT { rect: rect(r), radiusX: radius, radiusY: radius };
        let mask = unsafe {
            self.dc
                .GetFactory()
                .map_err(err)?
                .CreateRoundedRectangleGeometry(&shape)
                .map_err(err)?
        };
        let mut layer = D2D1_LAYER_PARAMETERS1 {
            geometricMask: ManuallyDrop::new(Some(mask.cast().map_err(err)?)),
            maskTransform: Matrix3x2::identity(),
            opacity: 1.,
            contentBounds: rect(r),
            ..Default::default()
        };
        unsafe {
            self.dc.PushLayer(&layer, None);
            ManuallyDrop::drop(&mut layer.geometricMask);
            let result = draw();
            self.dc.PopLayer();
            result
        }
    }

    fn upload(&self, id: &str, width: u32, height: u32, bytes: &[u8]) -> Win<ID2D1Bitmap1> {
        let mut cache = self.icons.borrow_mut();
        if let Some(b) = cache.get(id) { return Ok(b.clone()); }
        let mut pixels = bytes.to_vec();
        assert_eq!(pixels.len(), (width * height * 4) as usize);
        for p in pixels.chunks_exact_mut(4) {
            let a = p[3] as u16;
            for c in &mut p[..3] { *c = ((*c as u16 * a + 127) / 255) as u8; }
        }
        let bitmap = unsafe { self.dc.CreateBitmap(D2D_SIZE_U { width, height }, Some(pixels.as_ptr().cast()),
            width * 4, &props(D2D1_BITMAP_OPTIONS_NONE))? };
        cache.insert(id.into(), bitmap.clone());
        Ok(bitmap)
    }

    pub(super) fn icon(&self, r: RectF, id: &str, pixels: &image::RgbaImage) -> Result<(), String> {
        let bitmap = self.upload(id, pixels.width(), pixels.height(), pixels.as_raw()).map_err(err)?;
        unsafe { self.dc.DrawBitmap(&bitmap, Some(&rect(r)), 1., D2D1_INTERPOLATION_MODE_LINEAR, None, None); }
        Ok(())
    }

    pub(super) fn miso(&self, r: RectF, pose: Miso) -> Result<(), String> {
        let i = if self.reduced { 0 } else { pose.frame(self.start.elapsed().as_millis()) };
        self.sprite.set(Some((pose, i)));
        let bitmap = self.upload("miso", 768, 832, super::paint::MISO).map_err(err)?;
        let left = i as f32 * 96.;
        let top = pose as usize as f32 * 104.;
        let src = D2D_RECT_F { left, top, right: left + 96., bottom: top + 104. };
        unsafe { self.dc.DrawBitmap(&bitmap, Some(&rect(r)), 1., D2D1_INTERPOLATION_MODE_LINEAR, Some(&src), None); }
        Ok(())
    }

    pub(super) fn glyph(&self, kind: Glyph, paths: &[&[(i32, i32)]],
        point: impl Fn(i32, i32) -> PointF, d: f32, c: u32) -> Result<(), String> {
        use Glyph::*;
        let paths_svg = match kind {
            Brand => r#"<path d="M4 9h14l-4-4"></path><path d="M20 15H6l4 4"></path>"#,
            Team => r#"<path d="M12 2l8.7 5v10L12 22l-8.7-5V7Z" fill="ink" fill-opacity=".16"></path><path d="M3.3 7l8.7 5 8.7-5M12 12v10"></path><path d="M12 2l8.7 5-8.7 5-8.7-5Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Group => r#"<path d="M3 6l4-2v12l-4 2zM21 6l-4-2v12l4 2z" fill="ink" fill-opacity=".16"></path><path d="M10 5h4v11l-2 4-2-4Z"></path><path d="M9 4h6v12l-3 5-3-5Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Bag => r#"<path d="M4 3l5 1 10 11-4 4L4 8Z" fill="ink" fill-opacity=".16"></path><path d="M12 20l8-8M17 17l4 4M4 3l12 12"></path><path d="M4 3l5 1 10 11-2 2Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Crystal => r#"<path d="M2 9l5-6h10l5 6-10 12Z" fill="ink" fill-opacity=".16"></path><path d="M2 9h20M12 3L8 9l4 12 4-12Z"></path><path d="M2 9l5-6h10l5 6Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Chart => r#"<path d="M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0" fill="ink" fill-opacity=".16"></path><path d="M17 17l5 5M8 13v-2m3 2V7m3 6V9"></path>"#,
            Die => r#"<path d="M2 8h20v12H2zM8 8V4h8v4" fill="ink" fill-opacity=".16"></path><path d="M2 13h20M9 12v3h6v-3"></path><path d="M2 8h20v5H2Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Swords => r#"<path d="M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2"></path>"#,
            _ => "",
        };
        if !paths_svg.is_empty() {
            if let Ok(dc) = self.dc.cast::<ID2D1DeviceContext5>() {
                let mut cache = self.symbols.borrow_mut();
                let doc = match cache.entry((paths_svg, c)) {
                    std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
                    std::collections::hash_map::Entry::Vacant(e) => {
                        let ink = format!("#{:06x}", c & 0xffffff);
                        let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke="{ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{}</svg>"#, paths_svg.replace("ink", &ink));
                        unsafe {
                            let stream = SHCreateMemStream(Some(svg.as_bytes())).ok_or("SVG stream unavailable")?;
                            e.insert(dc.CreateSvgDocument(&stream, D2D_SIZE_F { width: 24., height: 24. }).map_err(err)?)
                        }
                    }
                };
                let a = point(0, 0);
                unsafe {
                    dc.SetTransform(&(Matrix3x2::scale(d / 24., d / 24.) * Matrix3x2::translation(a.X, a.Y)));
                    dc.DrawSvgDocument(&*doc);
                    dc.SetTransform(&Matrix3x2::identity());
                }
                return Ok(());
            }
        }
        let width = (d * 0.085).max(1.45);
        let circle = |x, y, size: i32, filled| unsafe {
            let a = point(x, y);
            let r = size as f32 * d / 48.;
            let shape = D2D1_ELLIPSE { point: pt(a.X + r, a.Y + r), radiusX: r, radiusY: r };
            if filled { self.dc.FillEllipse(&shape, self.ink(c)); }
            else { self.dc.DrawEllipse(&shape, self.ink(c), width, None); }
        };
        match kind {
            Group => for (x,y,s) in [(8,4,8),(2,7,5),(17,7,5)] { circle(x,y,s,true); },
            Glass => circle(3,3,14,false),
            Exclude => circle(2,2,20,false),
            _ => (),
        }
        let filled = matches!(kind, Brand | Academy | Group | Star | Bag | Crystal);
        for path in paths {
            let pts: Vec<_> = path.iter().map(|&(x,y)| point(x,y)).collect();
            self.path(&pts, c, (!filled).then_some(width))?;
        }
        Ok(())
    }

    pub(super) fn gradient(&self, r: RectF, from: u32, to: u32, horizontal: bool) -> Result<(), String> {
        unsafe {
            let stops = self.dc.CreateGradientStopCollection(&[
                D2D1_GRADIENT_STOP { position: 0., color: color(from) },
                D2D1_GRADIENT_STOP { position: 1., color: color(to) },
            ], D2D1_COLOR_SPACE_SRGB, D2D1_COLOR_SPACE_SRGB, D2D1_BUFFER_PRECISION_8BPC_UNORM,
                D2D1_EXTEND_MODE_CLAMP, D2D1_COLOR_INTERPOLATION_MODE_PREMULTIPLIED).map_err(err)?;
            let brush = self.dc.CreateLinearGradientBrush(&D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES {
                startPoint: pt(r.X,r.Y), endPoint: if horizontal { pt(r.X + r.Width, r.Y) } else { pt(r.X, r.Y + r.Height) },
            }, None, &stops).map_err(err)?;
            self.dc.FillRectangle(&rect(r), &brush);
        }
        Ok(())
    }

    pub(super) fn rounded_gradient_edge(
        &self,
        r: RectF,
        radius: f32,
        from: u32,
        to: u32,
        width: f32,
    ) -> Result<(), String> {
        let shape = D2D1_ROUNDED_RECT { rect: rect(r), radiusX: radius, radiusY: radius };
        unsafe {
            let stops = self.dc.CreateGradientStopCollection(&[
                D2D1_GRADIENT_STOP { position: 0., color: color(from) },
                D2D1_GRADIENT_STOP { position: 1., color: color(to) },
            ], D2D1_COLOR_SPACE_SRGB, D2D1_COLOR_SPACE_SRGB, D2D1_BUFFER_PRECISION_8BPC_UNORM,
                D2D1_EXTEND_MODE_CLAMP, D2D1_COLOR_INTERPOLATION_MODE_PREMULTIPLIED).map_err(err)?;
            let brush = self.dc.CreateLinearGradientBrush(&D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES {
                startPoint: pt(r.X, r.Y),
                endPoint: pt(r.X + r.Width, r.Y + r.Height),
            }, None, &stops).map_err(err)?;
            self.dc.DrawRoundedRectangle(&shape, &brush, width, None);
        }
        Ok(())
    }

    pub(super) fn popover(&self, r: RectF, scale: f32) -> Result<(), String> {
        self.flush()?;
        self.effects(r, scale).map_err(err)?;
        let fill = if let Some(backdrop) = self.backdrop.as_ref().filter(|_| self.frost) {
            backdrop.popup.place(r, scale).map_err(err)?;
            backdrop.popup.visual.SetIsVisible(true).map_err(err)?;
            ui::POPOVER
        } else {
            ui::POPOVER | 0xff000000
        };
        self.rounded(r, ui::RADIUS_SM as f32 * scale, fill, Some((ui::LINE_2, 1.)))
    }

    fn effects(&self, r: RectF, scale: f32) -> Win<()> {
        let canvas = &self.frame.as_ref().unwrap().canvas;
        let size = D2D_SIZE_U { width: r.Width as u32, height: r.Height as u32 };
        let radius = ui::RADIUS_SM as f32 * scale;
        unsafe {
            let temp = self.dc.CreateBitmap(size, None, 0, &props(D2D1_BITMAP_OPTIONS_TARGET))?;
            let shadow = self.dc.CreateEffect(&CLSID_D2D1Shadow)?;
            let blur = self.dc.CreateEffect(&CLSID_D2D1GaussianBlur)?;
            for effect in [&shadow, &blur] {
                effect.SetValue(0, D2D1_PROPERTY_TYPE_FLOAT, &(5. * scale).to_ne_bytes())?;
            }
            self.dc.SetTarget(&temp);
            self.dc.Clear(None);
            let local = RectF { X: 0., Y: 0., ..r };
            self.dc.FillRoundedRectangle(&D2D1_ROUNDED_RECT { rect: rect(local), radiusX: radius, radiusY: radius }, self.ink(ui::SURFACE_0));
            self.dc.SetTarget(canvas);
            shadow.SetInput(0, &temp, true);
            self.dc.DrawImage(&shadow.GetOutput()?, Some(&pt(r.X, r.Y + 4. * scale)), None,
                D2D1_INTERPOLATION_MODE_LINEAR, D2D1_COMPOSITE_MODE_SOURCE_OVER);
            self.dc.SetTarget(&temp);
            self.dc.Clear(None);
            self.dc.DrawBitmap(canvas, Some(&rect(local)), 1., D2D1_INTERPOLATION_MODE_LINEAR, Some(&rect(r)), None);
            self.dc.SetTarget(canvas);
            blur.SetInput(0, &temp, true);
            self.dc.DrawImage(&blur.GetOutput()?, Some(&pt(r.X, r.Y)), Some(&rect(local)),
                D2D1_INTERPOLATION_MODE_LINEAR, D2D1_COMPOSITE_MODE_SOURCE_OVER);
        }
        Ok(())
    }

    pub(super) fn feedback(&self, r: RectF, a: &Action) -> Result<(), String> {
        let m = self.motion.as_ref().unwrap();
        let pressed = m.state.2.as_ref() == Some(a);
        if pressed || m.state.1.as_ref() == Some(a) {
            let alpha = if pressed { 28. } else { 14. };
            self.rounded(r, 0., (ui::TEXT_1 & 0xffffff) | (((alpha * m.progress) as u32) << 24), None)?;
        }
        Ok(())
    }

    pub(super) fn tab_x(&self) -> i32 { self.motion.as_ref().unwrap().x().round() as i32 }
}

#[cfg(test)]
impl Gpu {
    pub(super) fn disable_backdrop(&mut self) {
        self.backdrop = None;
    }

    pub(super) fn pixels(&self) -> Win<Vec<u8>> {
        let f = self.frame.as_ref().unwrap();
        let stride = f.size.width as usize * 4;
        let mut pixels = vec![0; stride * f.size.height as usize];
        unsafe {
            let read = self.dc.CreateBitmap(f.size, None, 0,
                &props(D2D1_BITMAP_OPTIONS_CPU_READ | D2D1_BITMAP_OPTIONS_CANNOT_DRAW))?;
            read.CopyFromBitmap(None, &f.canvas, None)?;
            let map = read.Map(D2D1_MAP_OPTIONS_READ)?;
            for (y, row) in pixels.chunks_exact_mut(stride).enumerate() {
                row.copy_from_slice(std::slice::from_raw_parts(map.bits.add(y * map.pitch as usize), stride));
            }
            read.Unmap()?;
        }
        Ok(pixels)
    }

    pub(super) fn svg(&self) -> bool { self.dc.cast::<ID2D1DeviceContext5>().is_ok() }
}
