//! Finds the hovered Cheat Code tooltip, checks its header icon, then reads its body.
use super::super::cheat::Action;
use super::super::vision::{normalize, recognize};
use super::{Bounds, GrayImage};
use image::{imageops, Rgb, RgbImage};
use windows::Media::Ocr::OcrEngine;

pub(super) type Rect = [i32; 4];

/// Between the inner edges of the left and right border.
const REFERENCE_WIDTH: i32 = 524;
const BORDER: i32 = 7;
const REFERENCE_HEIGHT: i32 = 1440;
const MIN_HEIGHT: i32 = 400;
const MAX_HEIGHT: i32 = 760;

fn channel(p: u32, shift: u32) -> i32 {
    ((p >> shift) & 255) as i32
}

fn gold(p: u32) -> bool {
    let (r, g, b) = (channel(p, 16), channel(p, 8), channel(p, 0));
    (75..=180).contains(&r) && (55..=160).contains(&g) && (25..=120).contains(&b)
        && r >= g + 6 && g >= b + 8 && (28..=110).contains(&(r - b))
}

fn dark(p: u32) -> bool {
    let (r, g, b) = (channel(p, 16), channel(p, 8), channel(p, 0));
    r + g + b <= 135 && r <= 70 && g <= 70 && b <= 70
}

/// The first box that `accept` takes. Other tooltips can share the screen.
pub(super) fn find(game: Bounds, pixels: &[u32], accept: impl Fn(Rect) -> bool) -> Option<Rect> {
    let (gw, gh) = (game.width, game.height);
    if gw <= 0 || gh <= 0 || pixels.len() != gw as usize * gh as usize { return None; }
    let scale = |n: i32| (n * gh + REFERENCE_HEIGHT / 2) / REFERENCE_HEIGHT;
    let w_est = scale(REFERENCE_WIDTH).max(1);
    let wtol = scale(12).max(6);
    let (w_min, w_max) = ((w_est - wtol).max(1), w_est + wtol);
    let min_h = scale(MIN_HEIGHT).max(1);
    let max_h = scale(MAX_HEIGHT).max(min_h + 1);
    let inset = scale(8).max(4);
    let x_lo = gw / 8;
    let x_hi = (gw * 7 / 8 - w_est).max(x_lo).min(gw - w_min - 1);
    let y_lo = (gh / 10).max(0);
    let y_hi = (gh * 9 / 10 - min_h).max(y_lo).min(gh - min_h);
    if x_hi < x_lo || y_hi < y_lo || x_hi + w_min >= gw { return None; }
    let row_step = (gh / 240).max(3);
    let get = |x: i32, y: i32| -> u32 { pixels[y as usize * gw as usize + x as usize] };
    let gold_at = |x: i32, y: i32| -> bool {
        x >= 0 && y >= 0 && x < gw && y < gh && gold(get(x, y))
    };
    let dark_at = |x: i32, y: i32| -> bool {
        x >= 0 && y >= 0 && x < gw && y < gh && dark(get(x, y))
    };
    let verify = |x: i32, x2: i32, y: i32| -> Option<Rect> {
        let edges = |t: i32| -> bool {
            (x - 1..=x + 1).any(|xx| gold_at(xx, t)) && (x2 - 1..=x2 + 1).any(|xx| gold_at(xx, t))
        };
        if !edges(y) { return None; }
        let (mut top, mut bottom) = (y, y);
        let mut gaps = 0;
        let mut t = y - 1;
        while t >= 0 {
            if edges(t) { top = t; gaps = 0; } else { gaps += 1; if gaps > 3 { break; } }
            t -= 1;
        }
        gaps = 0;
        t = y + 1;
        while t < gh {
            if edges(t) { bottom = t; gaps = 0; } else { gaps += 1; if gaps > 3 { break; } }
            t += 1;
        }
        let h = bottom - top + 1;
        if h < min_h || h > max_h { return None; }
        let from = top + h * 3 / 10;
        let to = bottom - (h / 20).max(1);
        let step = (h / 24).max(1);
        let (mut checked, mut dark_rows) = (0, 0);
        let mut t = from;
        while t <= to {
            checked += 1;
            if dark_at(x + inset, t) && dark_at(x2 - inset, t) { dark_rows += 1; }
            t += step;
        }
        (checked > 0 && dark_rows * 5 >= checked * 4).then(|| [x - scale(BORDER), top, x2 - x + 2 * scale(BORDER), h])
    };
    let mut rejected: Vec<Rect> = Vec::new();
    let mut y = y_lo;
    while y <= y_hi {
        let mut x = x_lo;
        while x <= x_hi {
            // Inner edges only: the Augments panel touches the box, so outside
            // its left border there can be more gold.
            if gold_at(x, y) && !gold_at(x + 1, y) && dark_at(x + inset, y)
            {
                let rlo = (x + w_min).min(gw - 1);
                let rhi = (x + w_max).min(gw - 1);
                let mut x2 = rlo;
                while x2 <= rhi {
                    if gold_at(x2, y) && !gold_at(x2 - 1, y) && dark_at(x2 - inset, y) {
                        let known = rejected.iter().any(|&[rx, ry, _, rh]| {
                            (rx - (x - scale(BORDER))).abs() <= 2 && (ry..ry + rh).contains(&y)
                        });
                        if let Some(rect) = (!known).then(|| verify(x, x2, y)).flatten() {
                            if accept(rect) { return Some(rect); }
                            rejected.push(rect);
                        }
                    }
                    x2 += 1;
                }
            }
            x += 1;
        }
        y += row_step;
    }
    None
}

fn icon_matches(game: Bounds, pixels: &[u32], [x, y, w, h]: Rect) -> bool {
    let (gw, gh) = (game.width, game.height);
    if gw <= 0 || gh <= 0 || pixels.len() != gw as usize * gh as usize { return false; }
    let scale = |n: i32| (n * gh + REFERENCE_HEIGHT / 2) / REFERENCE_HEIGHT;
    // Room around the icon: a crop that cuts its top row drops the match below the limit.
    let left = x + scale(4);
    let top = y + scale(2);
    let cw = scale(100).min(x + w - left);
    let ch = scale(100).min(y + h - top);
    if left < 0 || top < 0 || cw < 4 || ch < 4 || left + cw > gw || top + ch > gh { return false; }
    let crop = RgbImage::from_fn(cw as u32, ch as u32, |dx, dy| {
        let p = pixels[(top as usize + dy as usize) * gw as usize + left as usize + dx as usize];
        Rgb([((p >> 16) & 255) as u8, ((p >> 8) & 255) as u8, (p & 255) as u8])
    });
    let half = |p: i32| -> u32 {
        ((i64::from(p) * i64::from(super::icon::REFERENCE_HEIGHT) + i64::from(gh)) / (2 * i64::from(gh))).max(1) as u32
    };
    let scaled = imageops::resize(&crop, half(cw), half(ch), imageops::FilterType::Triangle);
    super::icon::matches(&scaled)
}

fn body(game: Bounds, pixels: &[u32], [x, y, w, h]: Rect) -> Option<GrayImage> {
    let (gw, gh) = (game.width, game.height);
    if gw <= 0 || gh <= 0 || pixels.len() != gw as usize * gh as usize { return None; }
    let scale = |n: i32| (n * gh + REFERENCE_HEIGHT / 2) / REFERENCE_HEIGHT;
    let margin = scale(10).max(3);
    let left = x + margin;
    let top = y + scale(100);
    let right = x + w - margin;
    let bottom = y + h - scale(8);
    let (cw, ch) = (right - left, bottom - top);
    if left < 0 || top < 0 || cw < 8 || ch < 8 || right > gw || bottom > gh { return None; }
    Some(GrayImage::from_fn(cw as u32, ch as u32, |dx, dy| {
        let p = pixels[(top as usize + dy as usize) * gw as usize + left as usize + dx as usize];
        image::Luma([255 - ((p >> 8) & 255) as u8])
    }))
}

pub(super) fn parse(lines: &[String]) -> Option<Vec<Action>> {
    let mut actions = Vec::new();
    let mut body = false;
    for line in lines {
        let text = normalize(line);
        if !body {
            if text == "cheat code:" { body = true; }
            continue;
        }
        if text.is_empty() { continue; }
        actions.push(match text.as_str() {
            "buy xp" => Action::Lvl,
            "buy a champion" => Action::Buy,
            "roll the shop" => Action::Roll,
            "sell a champion" => Action::Sell,
            _ => return None,
        });
    }
    if !body || actions.is_empty() { return None; }
    Some(actions)
}

pub(super) fn read(engine: &OcrEngine, game: Bounds, pixels: &[u32]) -> Option<Vec<Action>> {
    let rect = find(game, pixels, |rect| icon_matches(game, pixels, rect))?;
    let img = body(game, pixels, rect)?;
    let result = recognize(engine, &img).ok()?;
    let mut lines = Vec::new();
    for line in result.Lines().ok()? {
        lines.push(line.Text().ok()?.to_string());
    }
    parse(&lines)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    const FIXTURE: &[u8] = include_bytes!("fixtures/cheat-tooltip-crop.png");

    fn blank(game: Bounds) -> Vec<u32> {
        vec![0x00191b1d; (game.width * game.height) as usize]
    }

    fn fixture() -> RgbaImage {
        image::load_from_memory(FIXTURE).unwrap().to_rgba8()
    }

    fn paste(frame: &mut [u32], game: Bounds, src: &RgbaImage, x: i32, y: i32) {
        let scale = game.height as f32 / REFERENCE_HEIGHT as f32;
        let w = (src.width() as f32 * scale).round().max(1.) as u32;
        let h = (src.height() as f32 * scale).round().max(1.) as u32;
        let img = imageops::resize(src, w, h, imageops::FilterType::Triangle);
        for (dx, dy, p) in img.enumerate_pixels() {
            let fx = x + dx as i32;
            let fy = y + dy as i32;
            if fx < 0 || fy < 0 || fx >= game.width || fy >= game.height { continue; }
            let i = fy as usize * game.width as usize + fx as usize;
            let old = frame[i];
            let [r, g, b, a] = p.0.map(u32::from);
            let over = |v: u32, o: u32| ((v * a + o * (255 - a)) / 255) as u32;
            let nr = over(r, (old >> 16) & 255);
            let ng = over(g, (old >> 8) & 255);
            let nb = over(b, old & 255);
            frame[i] = (nr << 16) | (ng << 8) | nb;
        }
    }

    fn positions(game: Bounds) -> [(i32, i32); 2] {
        let s = |p: i32| p * game.height / REFERENCE_HEIGHT;
        let scale = game.height as f32 / REFERENCE_HEIGHT as f32;
        let width = (536. * scale).round() as i32;
        [
            (game.width / 2 - s(86), s(334)),
            (game.width / 2 - s(86) - width / 2, s(480)),
        ]
    }

    #[test]
    fn finder_locates_fixture_box_at_scales_and_positions() {
        let src = fixture();
        for (width, height) in [(1600, 900), (1920, 1080), (2560, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            let scale = height as f32 / REFERENCE_HEIGHT as f32;
            for (px, py) in positions(game) {
                let mut frame = blank(game);
                paste(&mut frame, game, &src, px, py);
                let rect = find(game, &frame, |_| true).unwrap_or_else(|| panic!("{width}x{height} at {px},{py}"));
                assert!((rect[0] - px).abs() <= 6, "{width}x{height} left {rect:?}");
                assert!((rect[1] - py).abs() <= 12, "{width}x{height} top {rect:?}");
                assert!((rect[2] as f32 - 530. * scale).abs() <= 16., "{width}x{height} width {rect:?}");
                assert!((rect[3] as f32 - 474. * scale).abs() <= 24., "{width}x{height} height {rect:?}");
            }
            assert_eq!(find(game, &blank(game), |_| true), None);
        }
    }

    #[test]
    fn ocr_reads_fixture_lines_and_maps_them_to_actions() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let src = fixture();
        let expected = vec![Action::Lvl, Action::Buy, Action::Roll, Action::Sell, Action::Lvl, Action::Buy, Action::Roll];
        for (width, height) in [(1600, 900), (1920, 1080), (2560, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            for (px, py) in positions(game) {
                let mut frame = blank(game);
                paste(&mut frame, game, &src, px, py);
                assert_eq!(read(&engine, game, &frame), Some(expected.clone()), "{width}x{height} at {px},{py}");
            }
        }
    }

    #[test]
    fn reads_past_the_touching_augments_panel_and_another_tooltip() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let src = fixture();
        let mut other = src.clone();
        for y in 8..97 {
            for x in 8..100 { other.put_pixel(x, y, image::Rgba([29, 29, 28, 255])); }
        }
        // The panel's right border runs along the whole left side of the box.
        let panel = RgbaImage::from_fn(60, 484, |x, _| {
            image::Rgba(if x < 50 { [15, 20, 22, 255] } else { [126, 105, 61, 255] })
        });
        for (width, height) in [(1600, 900), (1920, 1080), (2560, 1440)] {
            let game = Bounds { x: 0, y: 0, width, height };
            let s = |p: i32| p * height / REFERENCE_HEIGHT;
            let mut frame = vec![0x00f0d9a8; (width * height) as usize];
            paste(&mut frame, game, &other, s(500), s(300));
            let (px, py) = positions(game)[0];
            paste(&mut frame, game, &src, px, py);
            paste(&mut frame, game, &panel, px - s(57), py);
            assert_eq!(read(&engine, game, &frame).map(|code| code.len()), Some(7), "{width}x{height}");
        }
    }

    #[test]
    fn a_box_with_another_icon_is_rejected_before_ocr() {
        let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
        let mut src = fixture();
        for y in 8..97 {
            for x in 8..100 {
                src.put_pixel(x, y, image::Rgba([29, 29, 28, 255]));
            }
        }
        let game = Bounds { x: 0, y: 0, width: 2560, height: 1440 };
        let mut frame = blank(game);
        let (px, py) = positions(game)[0];
        paste(&mut frame, game, &src, px, py);
        let rect = find(game, &frame, |_| true).expect("box border still found");
        assert!(!icon_matches(game, &frame, rect));
        assert_eq!(read(&engine, game, &frame), None);
    }

    #[test]
    fn parser_finds_the_heading_and_rejects_unknown_or_missing_lines() {
        let lines = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(
            parse(&lines(&["Some English sentence over", "three lines.", "Cheat Code:", "Buy XP", "Buy a champion", "Roll the shop", "Sell a champion"])),
            Some(vec![Action::Lvl, Action::Buy, Action::Roll, Action::Sell])
        );
        assert_eq!(
            parse(&lines(&["CHEAT CODE:", "  buy   xp ", "", "ROLL THE SHOP"])),
            Some(vec![Action::Lvl, Action::Roll])
        );
        assert_eq!(parse(&lines(&["Cheat Code:", "Buy XP", "Teleport"])), None);
        assert_eq!(parse(&lines(&["Buy XP", "Roll the shop"])), None);
        assert_eq!(parse(&lines(&["Cheat Code:"])), None);
    }
}
