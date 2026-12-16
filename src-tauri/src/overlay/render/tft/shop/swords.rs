//! Record one narrow scoreboard column. Only pixels supported by the native
//! crossed-swords silhouette leave this module, even when the HUD moves.
use super::{choice::{px, Rect}, Bounds};
use image::{Rgb, RgbImage};

// Bright crossed-swords glyph from Riot's tft_hud_texture_atlas.png, x=1485..1506, y=456..478.
const GLYPH: [&[u8; 21]; 22] = [
    b"..#...............#..", b".###.............###.", b".####..##..###..####.",
    b"..#################..", b"..########.#######...", b"...######...#####....",
    b"...#####....######...", b"..#####...#########..", b"..####...#####.####..",
    b"...##...#####...##...", b".......######........", b"......######.........",
    b".....######....##....", b"...#######....####...", b"..#######....######..",
    b".########...########.", b"########....#########", b"#######......########",
    b"######........#######", b"#####..........######", b"#####...........####.",
    b".....................",
];

fn glyph(x: usize, y: usize, w: usize, h: usize) -> bool {
    GLYPH[y * GLYPH.len() / h][x * GLYPH[0].len() / w] == b'#'
}

fn color(pixel: u32) -> [u8; 3] {
    let [b, g, r, _] = pixel.to_le_bytes();
    [r, g, b]
}

fn ink([r, g, b]: [u8; 3]) -> bool {
    g > 134 && r.max(b) > 160 && g.abs_diff(r.max(b)) < 100
}

fn search(game: Bounds) -> Rect {
    let p = |n| px(game.height, n);
    [game.width - p(245), p(200), p(232), p(1010)]
}

pub(super) struct Sample {
    pub origin: [i32; 2],
    pub pixels: RgbImage,
}

pub(super) fn sample(game: Bounds, pixels: &[u32]) -> Option<Sample> {
    let [left, top, w, h] = search(game);
    if left < 0 || w == 0 || h == 0 || pixels.len() != game.width as usize * game.height as usize { return None; }
    let (w, h) = (w as usize, h as usize);
    let pixel = |x: usize, y: usize| color(pixels[(top as usize + y) * game.width as usize + left as usize + x]);
    let mut bright = (0..w*h).map(|i| ink(pixel(i % w, i / w))).collect::<Vec<_>>();
    let mut stack = Vec::new();
    let mut matches = Vec::new();
    let p = |n| px(game.height, n).max(1) as usize;
    for i in 0..bright.len() {
        if !bright[i] { continue; }
        bright[i] = false;
        stack.push(i);
        let (mut l, mut r, mut t, mut b) = (i % w, i % w, i / w, i / w);
        while let Some(k) = stack.pop() {
            let (x, y) = (k % w, k / w);
            l = l.min(x); r = r.max(x); t = t.min(y); b = b.max(y);
            for yy in y.saturating_sub(1)..=(y+1).min(h-1) {
                for xx in x.saturating_sub(1)..=(x+1).min(w-1) {
                    let j = yy*w + xx;
                    if std::mem::replace(&mut bright[j], false) { stack.push(j); }
                }
            }
        }
        let (cw, ch) = (r - l + 1, b - t + 1);
        if !(p(11)..=p(31)).contains(&cw) || !(p(11)..=p(31)).contains(&ch) || cw.abs_diff(ch) > p(5) { continue; }
        let (mut overlap, mut union) = (0, 0);
        for y in 0..ch {
            for x in 0..cw {
                let expected = glyph(x, y, cw, ch);
                let found = ink(pixel(l+x, t+y));
                overlap += usize::from(expected && found);
                union += usize::from(expected || found);
            }
        }
        let score = overlap * 100 / union.max(1);
        if score >= 60 { matches.push((l+cw/2, l, t, cw, ch, score)); }
    }
    // All accepted marks must share one scoreboard column. A lone mark needs
    // a closer template match, as it has no second row to verify alignment.
    let (center, ..) = *matches.iter().max_by_key(|&&(x, _, _, _, _, score)| {
        (matches.iter().filter(|m| m.0.abs_diff(x) <= p(2)).count(), score)
    })?;
    matches.retain(|m| m.0.abs_diff(center) <= p(2));
    if matches.len() == 1 && matches[0].5 < 76 { return None; }
    let column = p(36);
    let start = center.saturating_sub(column/2);
    let mut out = RgbImage::new(column as u32, h as u32);
    for (_, l, t, cw, ch, _) in matches {
        for y in 0..ch {
            for x in 0..cw {
                let rgb = pixel(l+x, t+y);
                if glyph(x, y, cw, ch) && ink(rgb) {
                    out.put_pixel((l+x-start) as u32, (t+y) as u32, Rgb(rgb));
                }
            }
        }
    }
    Some(Sample { origin: [left + start as i32, top], pixels: out })
}

#[test]
fn sword_column_keeps_only_aligned_glyph_pixels() {
    for (width, height) in [(1600, 900), (1920, 1080), (2560, 1440), (3440, 1440)] {
        let game = Bounds { x: -2100, y: 80, width, height };
        let [left, top, w, h] = search(game);
        let p = |n| px(height, n) as usize;
        assert!(left >= width - px(height, 245) && left + w < width && top + h < height);
        let mut frame = vec![0; (width * height) as usize];
        let x0 = left as usize + p(90);
        let y0 = top as usize + p(120);
        let (gw, gh) = (p(21), p(22));
        let set = |frame: &mut [u32], x, y, color| frame[y * width as usize + x] = color;
        for offset in [0, p(100)] {
            // Fixture text and portrait-colored blocks sit on either side of the icon.
            for y in 0..p(24) {
                for x in 0..p(57) {
                    if x % 4 < 2 { set(&mut frame, x0-p(65)+x, y0+offset+y, 0x00ffffff); }
                    set(&mut frame, x0+p(26)+x, y0+offset+y, 0x00ffc7bb);
                }
            }
            for y in 0..gh {
                for x in 0..gw {
                    if glyph(x,y,gw,gh) { set(&mut frame, x0+x,y0+offset+y,0x006cc4c7); }
                }
            }
        }
        let captured = sample(game, &frame).expect("aligned native glyphs");
        assert_eq!(captured.origin[1], top);
        assert!(captured.origin[0] <= x0 as i32 && captured.origin[0] + p(36) as i32 >= (x0 + gw) as i32);
        let img = captured.pixels;
        assert_eq!(img.width(), p(36) as u32);
        assert!(img.pixels().any(|c| c.0 == [0x6c,0xc4,0xc7]));
        assert!(img.pixels().all(|c| matches!(c.0, [0,0,0] | [0x6c,0xc4,0xc7])));
        if width == 2560 {
            if let Some(out) = std::env::var_os("SWAPPER_SWORDS_REPLAY_OUT") {
                let out = std::path::PathBuf::from(out);
                std::fs::create_dir_all(&out).unwrap();
                img.save(out.join("scoreboard-swords-only.png")).unwrap();
            }
        }
        for offset in [0, p(100)] {
            for y in 0..gh { for x in 0..gw { set(&mut frame, x0+x,y0+offset+y,0); } }
        }
        assert!(sample(game, &frame).is_none());
    }
}
