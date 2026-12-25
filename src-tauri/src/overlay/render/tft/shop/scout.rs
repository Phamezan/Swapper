//! Who you can fight next: a plate left of each scoreboard row that shows TFT's
//! own swords. Pixels only. Player names are never read or stored: each name
//! bar's edge is found on two lines above and below its text.
use super::{choice::px, swords, Bounds, Duration, Instant, Renderer};

// Scoreboard geometry at 1440p. X values are measured in from the right edge.
const PORTRAIT_X: i32 = 34;
const RING_R: i32 = 32;
const FRAME_R: i32 = 36;
const HP_BOX_X: i32 = 106;
const SWORDS_X: i32 = 89;
const SWORDS_BELOW: i32 = 25;
const BAR_LINE: i32 = 16;
const BAR_NEAR: i32 = 165;
const BAR_FAR: i32 = 500;
const BAR_BRIGHTEST: i32 = 96;

/// A read older than this is not shown.
const FRESH: Duration = Duration::from_millis(900);

#[derive(Clone, Debug, Default, PartialEq)]
pub(super) struct Marks {
    /// Name bar left edge and row mid-line of each possible opponent, game pixels.
    bars: Vec<[i32; 2]>,
    ghost: bool,
}

/// The box holding the scoreboard, in game pixels.
fn area(game: Bounds) -> [i32; 4] {
    let p = |n| px(game.height, n);
    let width = p(520).min(game.width);
    [game.width - width, p(150), width, p(1100).min(game.height - p(150))]
}

pub(super) fn capture(game: Bounds) -> Option<Vec<u32>> {
    let [x, y, w, h] = area(game);
    crate::overlay::capture::capture(game.x + x, game.y + y, w, h)
}

struct Column<'a> {
    game: Bounds,
    pixels: &'a [u32],
}

impl Column<'_> {
    fn p(&self, n: i32) -> i32 { px(self.game.height, n) }

    /// Game coordinates. Outside the captured box reads as black.
    fn rgb(&self, x: i32, y: i32) -> [u8; 3] {
        let [left, top, w, h] = area(self.game);
        if x < left || y < top || x >= left + w || y >= top + h { return [0; 3]; }
        let [b, g, r, _] = self.pixels[((y - top) * w + x - left) as usize].to_le_bytes();
        [r, g, b]
    }

    fn luma(&self, x: i32, y: i32) -> i32 {
        let [r, g, b] = self.rgb(x, y).map(i32::from);
        (r * 3 + g * 6 + b) / 10
    }

    /// Percent of a circle around the portrait column that passes `test`. The
    /// left side is skipped: the HP box covers it.
    fn circle(&self, y: i32, radius: i32, test: fn([u8; 3]) -> bool) -> u32 {
        let cx = self.game.width - self.p(PORTRAIT_X);
        let (mut all, mut hit) = (0, 0);
        for i in 0..96 {
            let (sin, cos) = (i as f32 * std::f32::consts::TAU / 96.).sin_cos();
            let x = cx + (radius as f32 * cos).round() as i32;
            if cos < -0.72 || x >= self.game.width { continue; }
            all += 1;
            hit += u32::from(test(self.rgb(x, y + (radius as f32 * sin).round() as i32)));
        }
        hit * 100 / all.max(1)
    }

    /// A live portrait has colourful art, even when its HP ring is nearly empty.
    fn colourful(&self, y: i32) -> bool {
        let (cx, r) = (self.game.width - self.p(PORTRAIT_X), self.p(20));
        let (mut all, mut hit) = (0, 0);
        for dy in (-r..=r).step_by(2) {
            for dx in (-r..=r).step_by(2) {
                if dx * dx + dy * dy > r * r { continue; }
                let c = self.rgb(cx + dx, y + dy);
                all += 1;
                hit += u32::from(c.iter().max().unwrap() - c.iter().min().unwrap() >= 60);
            }
        }
        hit * 4 >= all
    }

    /// Mid-lines of the living opponents' rows, top first. Your own larger
    /// portrait sits further left and is not matched.
    fn rows(&self) -> Vec<i32> {
        let navy = |[r, g, b]: [u8; 3]| r.abs_diff(22) <= 14 && g.abs_diff(24) <= 10 && b.abs_diff(33) <= 16;
        let red = |[r, g, b]: [u8; 3]| r > 150 && g < 90 && b < 90;
        let mut found = Vec::new();
        for y in self.p(200)..self.p(1180) {
            let frame = self.circle(y, self.p(FRAME_R), navy);
            if frame < 30 { continue; }
            // Any red left on the HP ring. A nearly empty one can hide behind the
            // HP box, so a clear frame around colourful art counts too.
            let ring = self.circle(y, self.p(RING_R), red);
            if ring == 0 && !(frame >= 45 && self.colourful(y)) { continue; }
            // Every opponent row has an HP box left of the frame. Art around
            // your own portrait can pass the tests above, but has none there.
            let x = self.game.width - self.p(HP_BOX_X);
            if ![-8, 8].iter().all(|&dy| navy(self.rgb(x, y + self.p(dy)))) { continue; }
            found.push((frame + ring, y));
        }
        found.sort_unstable_by(|a, b| b.cmp(a));
        let mut rows = Vec::<i32>::new();
        for (_, y) in found {
            if rows.iter().all(|row| (row - y).abs() >= self.p(80)) { rows.push(y); }
        }
        rows.sort_unstable();
        rows
    }

    /// Rows are one pitch apart, with at most one wider step around your own.
    fn evenly_spaced(&self, rows: &[i32]) -> bool {
        let gaps = || rows.windows(2).map(|w| w[1] - w[0]);
        let pitch = self.p(95)..=self.p(125);
        let own = self.p(228)..=self.p(255);
        gaps().all(|gap| pitch.contains(&gap) || own.contains(&gap))
            && gaps().filter(|gap| own.contains(gap)).count() <= 1
    }

    /// Where the dark name bar ends on the left, along one line clear of the
    /// text. The bar is see-through but never lets more than `BAR_BRIGHTEST`
    /// show, so anything lighter is outside it. On darker art there is no edge.
    fn edge(&self, y: i32) -> Option<i32> {
        let start = self.game.width - self.p(BAR_NEAR);
        // Something lighter than the bar here means the row is covered.
        if self.luma(start, y) > BAR_BRIGHTEST { return None; }
        let outside = |x: i32, inside: i32| {
            let v = self.luma(x, y);
            v > BAR_BRIGHTEST && v * 100 >= inside * 135
        };
        (self.game.width - self.p(BAR_FAR)..start - 2).rev().find(|&x| {
            let inside = self.luma(x + 2, y);
            inside <= BAR_BRIGHTEST && outside(x - 2, inside) && outside(x - 4, inside)
        }).map(|x| x - 1)
    }

    /// Both lines must agree, so a stray shape cannot pose as the edge.
    fn bar(&self, row: i32) -> Option<i32> {
        let above = self.edge(row - self.p(BAR_LINE))?;
        let below = self.edge(row + self.p(BAR_LINE))?;
        ((above - below).abs() <= self.p(6)).then_some(above.min(below))
    }
}

/// `None` is an unsure read. No swords anywhere (a PvE round) marks nothing.
/// `pixels` is the box `capture` takes.
pub(super) fn read(game: Bounds, pixels: &[u32]) -> Option<Marks> {
    let [_, _, w, h] = area(game);
    if w <= 0 || h <= 0 || pixels.len() != w as usize * h as usize { return None; }
    let column = Column { game, pixels };
    let rows = column.rows();
    let sword_rows: Vec<i32> = rows.iter().copied().filter(|&row| {
        let tab = [game.width - column.p(SWORDS_X), row + column.p(SWORDS_BELOW)];
        swords::present(game.height, tab, |x, y| column.luma(x, y))
    }).collect();
    if sword_rows.is_empty() { return Some(Marks::default()); }
    if !(2..=7).contains(&rows.len()) || !column.evenly_spaced(&rows) { return None; }
    let mut bars = Vec::new();
    for row in sword_rows {
        // A popup over one name bar hides that row's plate only.
        if let Some(edge) = column.bar(row) { bars.push([edge, row]); }
    }
    bars.sort_unstable_by_key(|b| b[1]);
    // You plus the living opponents: an odd count leaves someone to fight a ghost.
    Some(Marks { bars, ghost: rows.len() % 2 == 0 })
}

/// Shows a read only once the one before it agrees.
#[derive(Default)]
pub(super) struct Reader(Option<Marks>);

impl Reader {
    pub(super) fn observe(&mut self, game: Bounds, read: Option<Marks>) -> Marks {
        let near = px(game.height, 3);
        let agreed = self.0.as_ref().zip(read.as_ref()).is_some_and(|(a, b)| {
            a.ghost == b.ghost && a.bars.len() == b.bars.len()
                && a.bars.iter().zip(&b.bars).all(|(a, b)| (a[0] - b[0]).abs() <= near && (a[1] - b[1]).abs() <= near)
        });
        self.0 = read;
        match &self.0 {
            Some(marks) if agreed => marks.clone(),
            _ => Marks::default(),
        }
    }
}

/// The window around every plate, and each plate inside it with its ghost flag.
fn plates(game: Bounds, marks: &Marks) -> Option<(Bounds, Vec<([i32; 4], bool)>)> {
    let p = |n| px(game.height, n);
    let (w, h) = (p(65), p(37));
    let mut plates: Vec<_> = marks.bars.iter()
        .map(|&[edge, row]| ([edge - p(8) - w, row - h / 2, w, h], false))
        .collect();
    if marks.ghost {
        // Above the HP column.
        plates.push(([game.width - p(94) - w / 2, p(180) - h / 2, w, h], true));
    }
    let left = plates.iter().map(|(b, _)| b[0]).min()?;
    let top = plates.iter().map(|(b, _)| b[1]).min()?;
    let right = plates.iter().map(|(b, _)| b[0] + w).max()?;
    let bottom = plates.iter().map(|(b, _)| b[1] + h).max()?;
    for (b, _) in &mut plates { b[0] -= left; b[1] -= top; }
    Some((Bounds { x: game.x + left, y: game.y + top, width: right - left, height: bottom - top }, plates))
}

fn paint(s: &super::super::Surface, plates: &[([i32; 4], bool)]) -> Result<(), String> {
    unsafe { super::super::status(windows_sys::Win32::Graphics::GdiPlus::GdipGraphicsClear(s.graphics, 0))?; }
    plates.iter().try_for_each(|&(frame, ghost)| super::super::paint::hud::plate(s, frame, ghost))
}

#[derive(Default)]
pub(super) struct Live {
    layer: Option<Renderer>,
    marks: Marks,
    at: Option<Instant>,
    drawn: Option<(Bounds, Marks)>,
}

impl Live {
    pub(super) fn update(&mut self, marks: Marks) {
        self.marks = marks;
        self.at = Some(Instant::now());
    }

    fn draw_changed(&self, game: Bounds) -> bool {
        self.drawn.as_ref().is_none_or(|(bounds, marks)| *bounds != game || marks != &self.marks)
    }

    pub(super) fn poll(&mut self, game: Bounds, hidden: bool) -> Result<(), String> {
        if Renderer::discard_capture_invalid(&mut self.layer) { self.drawn = None; }
        let fresh = !hidden && self.at.is_some_and(|at| at.elapsed() <= FRESH);
        let Some((bounds, list)) = fresh.then(|| plates(game, &self.marks)).flatten() else {
            if self.drawn.take().is_some() {
                if let Some(layer) = &mut self.layer { layer.hide(); }
            }
            return Ok(());
        };
        if !self.draw_changed(game) { return Ok(()); }
        if self.layer.is_none() { self.layer = Some(Renderer::new()?); }
        let layer = self.layer.as_mut().unwrap();
        paint(super::super::layer_surface(layer, bounds)?, &list)?;
        super::super::show_layer(layer, bounds)?;
        self.drawn = Some((game, self.marks.clone()));
        Ok(())
    }
}

#[cfg(test)]
mod tests {

    #[test]
    fn unchanged_marks_need_redraw_when_the_game_window_moves() {
        let game = Bounds { x: 0, y: 0, width: 1920, height: 1080 };
        let live = Live { drawn: Some((game, Marks::default())), ..Default::default() };
        assert!(!live.draw_changed(game));
        assert!(live.draw_changed(Bounds { x: 32, ..game }));
    }

    use super::*;
    use image::{imageops, Rgba, RgbaImage};

    /// The scoreboard box at 1440p from a real round 2-1, with every name erased.
    /// Row 3's name bar is under one of TFT's popups.
    fn fixture() -> RgbaImage {
        image::load_from_memory(include_bytes!("fixtures/scoreboard-masked.webp")).unwrap().to_rgba8()
    }

    const ROW: [i32; 7] = [115, 222, 329, 436, 543, 650, 757]; // fixture y at 1440p
    /// Name bar left edges measured on the screenshot, in from the right at 1440p.
    const BAR: [(usize, i32); 6] = [(0, 226), (1, 313), (3, 247), (4, 259), (5, 285), (6, 225)];

    fn erase_swords(img: &mut RgbaImage, row: usize) {
        for y in ROW[row] + 13..ROW[row] + 38 {
            for x in 418..446 { img.put_pixel(x as u32, y as u32, Rgba([22, 24, 33, 255])); }
        }
    }

    /// An eliminated player: grey portrait, no red ring, no swords.
    fn knock_out(img: &mut RgbaImage, row: usize) {
        erase_swords(img, row);
        for y in ROW[row] - 40..=ROW[row] + 40 {
            for x in 446..520i32 {
                if (x - 486).pow(2) + (y - ROW[row]).pow(2) > 40 * 40 { continue; }
                let p = img.get_pixel_mut(x as u32, y as u32);
                // Only colour drains: the navy frame stays.
                if p.0[..3].iter().max().unwrap() - p.0[..3].iter().min().unwrap() < 40 { continue; }
                let grey = ((u32::from(p[0]) + u32::from(p[1]) + u32::from(p[2])) / 6) as u8;
                p.0 = [grey, grey, grey, 255];
            }
        }
    }

    fn game(height: i32) -> Bounds {
        Bounds { x: -1920, y: 40, width: height * 16 / 9, height }
    }

    /// The fixture as `capture` would return it at this resolution.
    fn pixels(img: &RgbaImage, height: i32) -> Vec<u32> {
        let [_, _, w, h] = area(game(height));
        imageops::resize(img, w as u32, h as u32, imageops::FilterType::Triangle)
            .pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect()
    }

    fn scan(img: &RgbaImage, height: i32) -> Option<Marks> {
        read(game(height), &pixels(img, height))
    }

    /// Screenshot under the painted plates, for review.
    fn export(img: &RgbaImage, height: i32, marks: &Marks, name: &str) {
        let Some(out) = std::env::var_os("SWAPPER_SCOUT_REPLAY_OUT") else { return };
        let out = std::path::PathBuf::from(out);
        std::fs::create_dir_all(&out).unwrap();
        let (game, [left, top, w, h]) = (game(height), area(game(height)));
        let mut view = imageops::resize(img, w as u32, h as u32, imageops::FilterType::Triangle);
        if let Some((bounds, list)) = plates(game, marks) {
            let mut layer = Renderer::new().unwrap();
            let surface = super::super::super::layer_surface(&mut layer, bounds).unwrap();
            paint(surface, &list).unwrap();
            imageops::overlay(&mut view, &super::super::replay::pixels(surface),
                (bounds.x - game.x - left).into(), (bounds.y - game.y - top).into());
        }
        view.save(out.join(format!("{height}p-{name}.png"))).unwrap();
    }

    #[test]
    fn marks_sword_rows_beside_their_name_bars() {
        for height in [900, 1080, 1440] {
            let marks = scan(&fixture(), height).expect("a sure read");
            assert!(!marks.ghost, "eight alive leaves nobody for a ghost");
            for (row, from_right) in BAR {
                let y = px(height, ROW[row] + 150);
                let &[edge, _] = marks.bars.iter().find(|b| (b[1] - y).abs() <= px(height, 3))
                    .unwrap_or_else(|| panic!("{height}p row {row}: {:?}", marks.bars));
                let expected = game(height).width - px(height, from_right);
                assert!((edge - expected).abs() <= px(height, 5), "{height}p row {row}: {edge} vs {expected}");
            }
            export(&fixture(), height, &marks, "all-possible");
        }
    }

    #[test]
    fn an_odd_count_adds_the_ghost_and_only_sword_rows_get_plates() {
        let mut img = fixture();
        for row in [1, 2, 3, 4] { erase_swords(&mut img, row); }
        knock_out(&mut img, 6);
        for height in [900, 1080, 1440] {
            let marks = scan(&img, height).expect("a sure read");
            assert!(marks.ghost, "you plus six opponents");
            assert_eq!(marks.bars.iter().map(|b| b[1]).collect::<Vec<_>>().len(), 2);
            for (bar, row) in marks.bars.iter().zip([0, 5]) {
                assert!((bar[1] - px(height, ROW[row] + 150)).abs() <= px(height, 3));
            }
            export(&img, height, &marks, "three-possible-ghost");
        }
    }

    #[test]
    fn no_swords_is_pve_and_marks_nothing() {
        let mut img = fixture();
        for row in 0..7 { erase_swords(&mut img, row); }
        knock_out(&mut img, 6); // Still nothing, not even the ghost.
        for height in [900, 1080, 1440] {
            assert_eq!(scan(&img, height), Some(Marks::default()));
            export(&img, height, &Marks::default(), "pve");
        }
    }

    #[test]
    fn unsure_reads_mark_nothing() {
        // A row missing from the middle of the list.
        let mut img = fixture();
        knock_out(&mut img, 3);
        assert_eq!(scan(&img, 1440), None);

        // A popup across one name bar hides that row only.
        let mut img = fixture();
        let before = scan(&img, 1440).unwrap().bars.len();
        for y in ROW[0] - 24..ROW[0] + 24 {
            for x in 200..400 { img.put_pixel(x, y as u32, Rgba([200, 190, 170, 255])); }
        }
        assert_eq!(scan(&img, 1440).unwrap().bars.len(), before - 1);

        // Black frame, short buffer.
        let blank = RgbaImage::from_pixel(520, 1100, Rgba([0, 0, 0, 255]));
        assert_eq!(scan(&blank, 1440), Some(Marks::default()));
        assert_eq!(read(game(1440), &[0; 4]), None);
    }

    #[test]
    fn a_read_shows_only_once_it_repeats() {
        let game = game(1440);
        let marks = Marks { bars: vec![[2300, 265]], ghost: true };
        let moved = Marks { bars: vec![[2300, 372]], ghost: true };
        let mut reader = Reader::default();
        assert_eq!(reader.observe(game, Some(marks.clone())), Marks::default());
        assert_eq!(reader.observe(game, Some(marks.clone())), marks);
        assert_eq!(reader.observe(game, Some(moved.clone())), Marks::default());
        assert_eq!(reader.observe(game, None), Marks::default());
        assert_eq!(reader.observe(game, Some(moved.clone())), Marks::default());
        assert_eq!(reader.observe(game, Some(moved.clone())), moved);
    }
}
