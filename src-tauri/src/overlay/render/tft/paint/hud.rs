//! Noninteractive shop artwork and XP helper.
use super::*;

pub(in super::super) fn veil(s: &Surface, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    s.with_brush(0x8e000000 | (RAIL & 0xffffff), |brush| unsafe {
        GdipFillRectangleI(s.graphics, brush, x, y, w, h)
    })
}

pub(in super::super) fn pin(s: &Surface, frame: Box2, stroke: i32, icon: Box2) -> Result<(), String> {
    let [x, y, w, h] = frame.map(|n| n as f32);
    let stroke = stroke as f32;
    let radius = stroke * 1.75;
    let ring = |inset: f32, weight, color| {
        // The pen is centred on the path. Align its outside edge to the card.
        let d = inset + weight / 2. - 0.5;
        s.rounded(RectF { X: x + d, Y: y + d, Width: w - 2. * d, Height: h - 2. * d },
            radius - d, 0, Some((color, weight)))
    };
    ring(-stroke * 0.55, stroke * 0.65, 0x54000000 | (RAIL & 0xffffff))?;
    ring(-stroke * 0.30, stroke * 0.45, RAIL)?;
    ring(0., stroke, SAGE)?;
    ring(stroke, stroke / 3., BRAND_INK)?;

    static SOURCE: std::sync::LazyLock<image::RgbaImage> = std::sync::LazyLock::new(|| {
        image::load_from_memory(include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/128x128.png")))
            .expect("bundled Swapper app icon").to_rgba8()
    });
    thread_local! { static ICON: std::cell::RefCell<image::RgbaImage> = Default::default(); }
    let [x, y, size, _] = icon;
    ICON.with_borrow_mut(|img| {
        if img.width() != size as u32 {
            *img = image::imageops::resize(&*SOURCE, size as u32, size as u32, image::imageops::FilterType::Lanczos3);
            for pixel in img.pixels_mut() { pixel.0.swap(0, 2); }
        }
        Canvas::bitmap(s, RectF { X: x as f32, Y: y as f32, Width: size as f32, Height: size as f32 },
            img.as_raw(), size, size, size * 4)
    })
}


/// The gold hex beside a possible opponent's row (Doop 7J8zzIEmpw), with swords
/// or, for the ghost, a ghost. `frame` is 46x26 units.
pub(in super::super) fn plate(s: &Surface, frame: Box2, ghost: bool) -> Result<(), String> {
    const GOLD: u32 = 0xffc9a464;
    const DEEP: u32 = 0xff030e17;
    const LIGHT: u32 = 0xfff2dfb6;
    const SWORDS: [&[(f32, f32)]; 3] = [
        &[(2., 2.), (7.2, 3.6), (17.2, 14.7), (19.7, 12.2), (21.5, 14.1), (19.2, 16.4), (22.4, 19.7),
          (19.7, 22.4), (16.4, 19.2), (14.1, 21.5), (12.2, 19.7), (14.7, 17.2), (3.6, 7.2)],
        &[(22., 2.), (16.8, 3.6), (13.1, 7.8), (16.2, 10.9), (20.4, 7.2)],
        &[(7.8, 13.1), (6.8, 14.7), (4.3, 12.2), (2.5, 14.1), (4.8, 16.4), (1.6, 19.7), (4.3, 22.4),
          (7.6, 19.2), (9.9, 21.5), (11.8, 19.7), (9.3, 17.2), (10.9, 16.2)],
    ];
    let [x, y, w, h] = frame.map(|n| n as f32);
    let (cx, cy) = (x + w / 2., y + h / 2.);
    // One design unit, leaving room for half the outline on each side.
    let k = w / 49.;
    let hex = |[side, top, half]: [f32; 3]| [(-side, 0.), (-half, -top), (half, -top), (side, 0.), (half, top), (-half, top)]
        .map(|(dx, dy)| PointF { X: cx + dx * k, Y: cy + dy * k });
    let fill = |points: &[PointF], color| s.with_brush(color, |brush| unsafe {
        GdipFillPolygon(s.graphics, brush, points.as_ptr(), points.len() as i32, FillModeAlternate)
    });
    let line = |points: &[PointF], color, width| s.with_pen(color, width, |pen| unsafe {
        GdipSetPenLineJoin(pen, LineJoinRound);
        GdipDrawPolygon(s.graphics, pen, points.as_ptr(), points.len() as i32)
    });
    let outer = hex([23., 13., 14.]);
    fill(&outer, GOLD)?;
    line(&outer, DEEP, 3. * k)?;
    line(&hex([18.5, 9., 12.]), LIGHT, k)?;
    // Icons are drawn on a 24 unit box, 20 units tall on the plate.
    let at = |(ix, iy): (f32, f32)| PointF { X: cx + (ix - 12.) * 0.83 * k, Y: cy + (iy - 12.) * 0.83 * k };
    if !ghost {
        for shape in SWORDS {
            fill(&shape.iter().map(|&p| at(p)).collect::<Vec<_>>(), DEEP)?;
        }
        return Ok(());
    }
    let dome = (0..=12).map(|i| {
        let a = std::f32::consts::PI * (1. + i as f32 / 12.);
        (12. + 8. * a.cos(), 11. + 8. * a.sin())
    });
    let body = [(4., 22.)].into_iter().chain(dome)
        .chain([(20., 22.), (17., 19.5), (14.5, 22.), (12., 19.5), (9.5, 22.), (7., 19.5)]);
    fill(&body.map(at).collect::<Vec<_>>(), DEEP)?;
    for eye in [9., 15.] {
        let centre = at((eye, 11.));
        let r = 1.8 * 0.83 * k;
        s.with_brush(GOLD, |brush| unsafe {
            GdipFillEllipse(s.graphics, brush, centre.X - r, centre.Y - r, 2. * r, 2. * r)
        })?;
    }
    Ok(())
}

fn coin(s: &Surface, panel: &Panel, x: f32, y: f32, size: f32) -> Result<(), String> {
    if let Some(icon) = panel.icons.get("assistgivegold").and_then(Option::as_ref)
        .filter(|img| img.dimensions() == (64, 64)) {
        let rect = RectF { X: x, Y: y - size / 2., Width: size, Height: size };
        return Canvas::bitmap(s, rect, icon.as_raw(), 64, 64, 256);
    }
    // The wireframe's two ellipses stand in while the loot icon loads.
    let u = size / 16.;
    for (offset, color) in [(-2.5, 0x8ce9c27a), (-5., 0xffe9c27a)] {
        s.with_brush(color, |brush| unsafe {
            GdipFillEllipse(s.graphics, brush, x + 1.5 * u, y + offset * u, 13. * u, 8. * u)
        })?;
    }
    Ok(())
}

pub(in super::super) fn xp(
    s: &Surface, panel: &Panel, right: i32, scale: f32, cost: usize, gold: usize,
) -> Result<(), String> {
    let k = scale.max(0.8);
    let font = s.tft_text.as_ref().ok_or("TFT text unavailable")?;
    let size = 15. * k;
    let measure = |text: &str, bold| font.measure(text, size, bold).map_err(|e| e.to_string());
    let cost_text = cost.to_string();
    let cost_w = measure(&cost_text, true)?;
    let mut width = cost_w + 7. * k + measure("to level", false)?;
    let balance = if let Some(left) = gold.checked_sub(cost) {
        let now = gold.to_string();
        let left = left.to_string();
        let now_w = measure(&now, true)?;
        let left_w = measure(&left, true)?;
        width = width.max(now_w + left_w + 33. * k + measure("left", false)?);
        Some((now, now_w, left, left_w))
    } else { None };
    let width = (width + 45. * k).ceil();
    let height = (if balance.is_some() { 58. } else { 35. } * k).round();
    let x = right as f32 - (12. * k).round() - width;
    if x < 0. { return Ok(()); }
    let glass = (BASE & 0xffffff) | 0xe6000000;
    s.rounded(RectF { X: x, Y: 0., Width: width - 1., Height: height - 1. },
        10. * k, glass, Some((LINE_2, 1.)))?;
    let start = x + 33. * k;
    let label = |x: f32, y: f32, text: &str, strong, color| {
        font.line([x, y, width, 19. * k], text, size, strong, false, color).map_err(|e| e.to_string())
    };
    let y = 8. * k;
    coin(s, panel, x + 12. * k, y + 9.5 * k, 14. * k)?;
    label(start, y, &cost_text, true, if balance.is_some() { INK } else { LOSS })?;
    label(start + cost_w + 7. * k, y, "to level", false, TEXT_3)?;
    if let Some((now, now_w, left, left_w)) = balance {
        let y = 31. * k;
        coin(s, panel, x + 12. * k, y + 9.5 * k, 14. * k)?;
        label(start, y, &now, true, INK)?;
        let cx = start + now_w + 13. * k;
        let cy = y + 9.5 * k;
        let points = [
            PointF { X: cx - 1.5*k, Y: cy - 3.*k },
            PointF { X: cx + 1.5*k, Y: cy },
            PointF { X: cx - 1.5*k, Y: cy + 3.*k },
        ];
        s.with_pen(TEXT_3, 1.2 * k, |pen| unsafe {
            GdipSetPenLineCap197819(pen, LineCapRound, LineCapRound, DashCapRound);
            GdipDrawLines(s.graphics, pen, points.as_ptr(), 3)
        })?;
        let amount_x = start + now_w + 26. * k;
        label(amount_x, y, &left, true, INK)?;
        label(amount_x + left_w + 7. * k, y, "left", false, TEXT_3)?;
    }
    unsafe { status(GdipFlush(s.graphics, FlushIntentionSync))?; }
    font.flush(s.dc, s.width, s.height).map_err(|e| e.to_string())
}
