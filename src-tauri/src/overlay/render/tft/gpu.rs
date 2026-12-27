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

// Clip the host brush to the panel, planner traits and current flyout.
// Without a host brush the panel uses the matte surface.
struct Backdrop {
    _target: DesktopWindowTarget,
    panel: FrostRect,
    planner_traits: FrostRect,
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
            let planner_traits = layer()?;
            let popup = layer()?;
            target.SetRoot(&root)?;
            Ok(Self { _target: target, panel, planner_traits, popup, _queue: queue })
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
    state: (Option<Action>, Option<Action>),
    since: Instant,
    progress: f32,
}

struct TabGlide {
    tab: Tab,
    since: Instant,
    from: f32,
    position: f32,
    moving: bool,
}

// Invert the x coordinate of cubic-bezier(.77, 0, .175, 1).
fn glide(ms: u128) -> f32 {
    if ms >= 160 { return 1.; }
    if ms == 0 { return 0.; }
    let (mut lo, mut hi) = (0., 1.);
    for _ in 0..14 {
        let t = (lo + hi) * 0.5;
        let x = 3. * t * (1.-t) * (0.77 * (1.-t) + 0.175 * t) + t*t*t;
        if x < ms as f32 / 160. { lo = t; } else { hi = t; }
    }
    lo * lo * (3. - 2. * lo)
}

#[test]
fn tab_glide_stops_at_160ms() {
    assert_eq!([0, 160, 200].map(glide), [0., 1., 1.]);
    assert!((0.55..0.65).contains(&glide(80)));
    assert!((0..160).all(|t| glide(t) <= glide(t+1)));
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
    key: Option<TabGlide>,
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
                icons: RefCell::default(), symbols: RefCell::default(), start: Instant::now(), motion: None, key: None,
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
            || self.key.as_ref().is_some_and(|k| k.moving)
            || self.sprite.get().is_some_and(|(pose, i)| i != pose.frame(self.start.elapsed().as_millis())))
    }

    pub(super) fn prepare(&mut self, hwnd: Raw, l: &Layout, p: &Panel, input: &Input) -> Win<()> {
        self.frost = self.backdrop_active();
        let b = l.window;
        let size = D2D_SIZE_U { width: b.width as u32, height: b.height as u32 };
        let target = Tab::enabled(p.settings).position(|tab| tab == p.tab).unwrap_or(0) as f32;
        let key = self.key.get_or_insert_with(|| TabGlide {
            tab: p.tab, since: Instant::now(), from: target, position: target, moving: false,
        });
        if key.tab != p.tab {
            key.tab = p.tab;
            key.from = key.position;
            key.since = Instant::now();
            key.moving = !self.reduced && input.nav.is_none() && input.hover == Some(Action::Open(p.tab));
        }
        let progress = if key.moving { glide(key.since.elapsed().as_millis()) } else { 1. };
        key.position = key.from + (target - key.from) * progress;
        key.moving = progress < 1.;

        // Only non-tab controls use fading hover/press feedback.
        let control = |a: &Option<Action>| a.as_ref().filter(|a| !matches!(a, Action::Open(_))).cloned();
        let state = (control(&input.hover), control(&input.pressed));
        if self.motion.as_ref().is_none_or(|m| m.state != state) {
            self.motion = Some(Motion { state, since: Instant::now(), progress: 0. });
        }
        let m = self.motion.as_mut().unwrap();
        m.progress = if self.reduced || m.state == (None, None) { 1. } else { ease(m.since.elapsed().as_millis()) };
        self.sprite.set(None);
        unsafe {
            if self.frame.as_ref().is_none_or(|f| f.size != size) {
                let surface = self.comp.CreateSurface(size.width, size.height, DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_ALPHA_MODE_PREMULTIPLIED)?;
                self.root.SetContent(&surface)?;
                let canvas = self.dc.CreateBitmap(size, None, 0, &props(D2D1_BITMAP_OPTIONS_TARGET))?;
                self.frame = Some(Frame { size, surface, canvas });
            }
            let left = l.x - b.x;
            let right = left + (l.hit_w as f32 * l.scale).round() as i32;
            let bottom = (l.hit_h as f32 * l.scale).round() as i32;
            if let Some(backdrop) = &self.backdrop {
                backdrop.planner_traits.visual.SetIsVisible(false)?;
                backdrop.popup.visual.SetIsVisible(false)?;
                backdrop.panel.place(RectF {
                    X: left as f32, Y: 0., Width: (right - left) as f32, Height: bottom as f32,
                }, l.scale)?;
            }
            let edges = (left.max(0) as u16 as usize)
                | ((right.max(0) as u16 as usize) << 16)
                | ((bottom.max(0) as u16 as usize) << 32);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, edges as isize);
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
            Hexes => r#"<g stroke="well" stroke-width="1.6"><path d="M7 1.8 11.6 4.45V9.75L7 12.4 2.4 9.75V4.45ZM17 1.8 21.6 4.45V9.75L17 12.4 12.4 9.75V4.45ZM12 10.8 16.6 13.45V18.75L12 21.4 7.4 18.75V13.45Z"/><path d="M7 1.8 11.6 4.45V9.75L7 12.4 2.4 9.75V4.45ZM17 1.8 21.6 4.45V9.75L17 12.4 12.4 9.75V4.45ZM12 10.8 16.6 13.45V18.75L12 21.4 7.4 18.75V13.45Z" stroke="none" fill="ink"/></g>"#,
            ShieldS => r#"<g stroke="well" stroke-width="1.6"><path d="M12 1.8 20.5 4.8v6.4c0 5.2-3.7 8.9-8.5 10.9-4.8-2-8.5-5.7-8.5-10.9V4.8Z"/><path d="M12 1.8 20.5 4.8v6.4c0 5.2-3.7 8.9-8.5 10.9-4.8-2-8.5-5.7-8.5-10.9V4.8Z" stroke="none" fill="ink"/><path fill="well" stroke="none" d="M15 9Q13 7 11 7Q8 7 8.5 10Q8.5 12 12 13Q14 14 12 14.5Q11 15 9 13L8 15Q10 17 13 16.5Q16 16 15.5 13Q15 11 12 10.5Q10 10 11.5 9Q12 8.5 14 10.5Z"/></g>"#,
            Sword => r#"<g stroke="well" stroke-width="1.6"><g transform="rotate(45 12 12)"><path d="M12 .5 15 4V14H9V4Z"/><path d="M12 .5 15 4V14H9V4Z" stroke="none" fill="ink"/><rect x="5.5" y="14" width="13" height="3" rx="1.2"/><rect x="5.5" y="14" width="13" height="3" rx="1.2" stroke="none" fill="ink"/><rect x="10.5" y="17" width="3" height="4.2"/><rect x="10.5" y="17" width="3" height="4.2" stroke="none" fill="ink"/><circle cx="12" cy="22.2" r="2"/><circle cx="12" cy="22.2" r="2" stroke="none" fill="ink"/><path d="M12 4.5V12.5" fill="none" stroke="well" stroke-width="1.3"/></g></g>"#,
            Cards => r#"<g stroke="well" stroke-width="1.6"><rect x="3.5" y="5" width="11" height="15.5" rx="2" transform="rotate(-14 9 12.75)"/><rect x="3.5" y="5" width="11" height="15.5" rx="2" transform="rotate(-14 9 12.75)" stroke="none" fill="ink"/><rect x="9.5" y="3.5" width="11" height="15.5" rx="2" transform="rotate(10 15 11.25)"/><rect x="9.5" y="3.5" width="11" height="15.5" rx="2" transform="rotate(10 15 11.25)" stroke="none" fill="ink"/><circle cx="15.3" cy="9.4" r="2.6" fill="well" stroke="none"/></g>"#,
            Bars => r#"<g stroke="well" stroke-width="1.6"><rect x="2.5" y="13" width="5" height="9" rx="1"/><rect x="2.5" y="13" width="5" height="9" rx="1" stroke="none" fill="ink"/><rect x="9.5" y="8" width="5" height="14" rx="1"/><rect x="9.5" y="8" width="5" height="14" rx="1" stroke="none" fill="ink"/><rect x="16.5" y="2.5" width="5" height="19.5" rx="1"/><rect x="16.5" y="2.5" width="5" height="19.5" rx="1" stroke="none" fill="ink"/></g>"#,
            Die => r#"<g stroke="well" stroke-width="1.6"><rect x="2.5" y="2.5" width="19" height="19" rx="4.5"/><rect x="2.5" y="2.5" width="19" height="19" rx="4.5" stroke="none" fill="ink"/><g fill="well" stroke="none"><circle cx="7.6" cy="7.6" r="1.9"/><circle cx="16.4" cy="7.6" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="7.6" cy="16.4" r="1.9"/><circle cx="16.4" cy="16.4" r="1.9"/></g></g>"#,
            Group => r#"<path d="M3 6l4-2v12l-4 2zM21 6l-4-2v12l4 2z" fill="ink" fill-opacity=".16"></path><path d="M10 5h4v11l-2 4-2-4Z"></path><path d="M9 4h6v12l-3 5-3-5Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Bag => r#"<path d="M4 3l5 1 10 11-4 4L4 8Z" fill="ink" fill-opacity=".16"></path><path d="M12 20l8-8M17 17l4 4M4 3l12 12"></path><path d="M4 3l5 1 10 11-2 2Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Crystal => r#"<path d="M2 9l5-6h10l5 6-10 12Z" fill="ink" fill-opacity=".16"></path><path d="M2 9h20M12 3L8 9l4 12 4-12Z"></path><path d="M2 9l5-6h10l5 6Z" stroke="none" fill="ink" fill-opacity=".65"></path>"#,
            Chart => r#"<path d="M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0" fill="ink" fill-opacity=".16"></path><path d="M17 17l5 5M8 13v-2m3 2V7m3 6V9"></path>"#,
            Check => r#"<path d="M5 12.5l4.5 4.5L19 7.5"></path>"#,
            Undo => r#"<path d="M4 9h10a5 5 0 0 1 0 10H9"></path><path d="M4 9l4-4M4 9l4 4"></path>"#,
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
                        let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" fill="none" stroke="{ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{}</svg>"#, paths_svg.replace("ink", &ink).replace("well", &format!("#{:06x}", ui::WELL_DEEP & 0xffffff)));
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
        let filled = matches!(kind, Brand | Group | Star | Bag | Crystal);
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

    pub(super) fn planner_traits_backdrop(&self, r: RectF, scale: f32) -> Result<(), String> {
        if let Some(backdrop) = self.backdrop.as_ref().filter(|_| self.frost) {
            backdrop.planner_traits.place(r, scale).map_err(err)?;
            backdrop.planner_traits.visual.SetIsVisible(true).map_err(err)?;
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
        let pressed = m.state.1.as_ref() == Some(a);
        if pressed || m.state.0.as_ref() == Some(a) {
            let alpha = if pressed { 28. } else { 14. };
            self.rounded(r, 0., (ui::TEXT_1 & 0xffffff) | (((alpha * m.progress) as u32) << 24), None)?;
        }
        Ok(())
    }

    pub(super) fn tab_position(&self) -> f32 { self.key.as_ref().unwrap().position }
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
