//! Noninteractive shop artwork and XP helper.
use super::*;

pub(in super::super) fn veil(s: &Surface, x: i32, y: i32, w: i32, h: i32) -> Result<(), String> {
    s.with_brush(0x8e000000 | (RAIL & 0xffffff), |brush| unsafe {
        GdipFillRectangleI(s.graphics, brush, x, y, w, h)
    })
}

pub(in super::super) fn pin(s: &Surface, frame: Box2, stroke: i32, icon: Box2) -> Result<(), String> {
    let ring = |[x, y, w, h]: Box2, weight, color| {
        let rects = [
            Rect { X: x, Y: y, Width: w, Height: weight },
            Rect { X: x, Y: y + h - weight, Width: w, Height: weight },
            Rect { X: x, Y: y + weight, Width: weight, Height: h - 2 * weight },
            Rect { X: x + w - weight, Y: y + weight, Width: weight, Height: h - 2 * weight },
        ];
        s.with_brush(color, |brush| unsafe {
            GdipFillRectanglesI(s.graphics, brush, rects.as_ptr(), rects.len() as i32)
        })
    };
    let keyline = (stroke / 3).max(1);
    unsafe { status(GdipSetSmoothingMode(s.graphics, SmoothingModeNone))?; }
    let result = ring(inset(frame, -keyline), keyline, RAIL)
        .and_then(|_| ring(frame, stroke, SAGE))
        .and_then(|_| ring(inset(frame, stroke), keyline, BRAND_INK));
    let restore = unsafe { status(GdipSetSmoothingMode(s.graphics, SmoothingModeAntiAlias)) };
    result?;
    restore?;

    static APP_ICON: std::sync::LazyLock<image::RgbaImage> = std::sync::LazyLock::new(|| {
        let mut icon = image::load_from_memory(include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/icons/128x128.png")))
            .expect("bundled Swapper app icon").to_rgba8();
        for pixel in icon.pixels_mut() { pixel.0.swap(0, 2); }
        icon
    });
    let [x, y, w, h] = icon.map(|n| n as f32);
    let size = APP_ICON.width() as i32;
    Canvas::bitmap(s, RectF { X: x, Y: y, Width: w, Height: h }, APP_ICON.as_raw(), size, size, size * 4)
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
