use super::{super::cheat::Presence, Bounds};
use image::{imageops, Rgb, RgbImage};
use std::{ops::RangeInclusive, path::Path, sync::LazyLock};

pub(super) const REFERENCE_HEIGHT: i32 = 1132;
const GRID: usize = 12;
const POINTS: usize = GRID * GRID;
const MIN_SHAPE: f32 = 0.80;

struct Region {
    name: &'static str,
    // x is relative to client centre, y to the top. All lengths scale with height.
    rect: [i32; 4],
    sizes: RangeInclusive<usize>,
}

const REGIONS: [Region; 2] = [
    // Picked augments sit in a centred row: each new one pushes the first left.
    Region { name: "board", rect: [-550, 218, 160, 80], sizes: 14..=24 },
    Region { name: "panel", rect: [-390, 249, 116, 193], sizes: 27..=39 },
];

impl Region {
    fn rect(&self, game: Bounds) -> Option<[i32; 4]> {
        let [x, y, w, h] = self.rect;
        let scale = |p| p * game.height / REFERENCE_HEIGHT;
        let (x, y, w, h) = (game.width / 2 + scale(x), scale(y), scale(w), scale(h));
        (x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= game.width && y + h <= game.height).then_some([x, y, w, h])
    }
}

pub(super) fn bounds(game: Bounds) -> [Option<[i32; 4]>; 2] {
    std::array::from_fn(|i| REGIONS[i].rect(game))
}

pub(super) fn sample(game: Bounds, pixels: &[u32]) -> [Option<RgbImage>; 2] {
    if game.width <= 0 || game.height <= 0 || pixels.len() != game.width as usize * game.height as usize {
        return [None, None];
    }
    bounds(game).map(|rect| rect.map(|[x, y, w, h]| RgbImage::from_fn(w as u32, h as u32, |dx, dy| {
        let [b, g, r, _] = pixels[(y as usize + dy as usize) * game.width as usize + x as usize + dx as usize].to_le_bytes();
        Rgb([r, g, b])
    })))
}

fn luma([r, g, b]: [u8; 3]) -> i32 {
    (77 * i32::from(r) + 150 * i32::from(g) + 29 * i32::from(b)) / 256
}

struct Template {
    size: usize,
    offsets: [usize; GRID],
    light: [i32; POINTS],
    sum: i32,
    variance: i32,
}

static TEMPLATES: LazyLock<Vec<Template>> = LazyLock::new(|| {
    // All three tiers share a silhouette. Remove the transparent padding so
    // artwork outside the slot cannot influence a small board icon's score.
    let art = image::load_from_memory(include_bytes!("../loot/DA_CheatCodePrismatic.webp"))
        .expect("bundled Cheat Code icon").to_rgba8();
    let art = RgbImage::from_fn(328, 328, |x, y| {
        let [r, g, b, a] = art.get_pixel(x + 36, y + 36).0;
        let blend = |p| ((u32::from(p) * u32::from(a) + 16 * (255 - u32::from(a))) / 255) as u8;
        Rgb([blend(r), blend(g), blend(b)])
    });
    REGIONS.iter().flat_map(|region| region.sizes.clone()).map(|size| {
        let scaled = imageops::resize(&art, size as u32, size as u32, imageops::FilterType::Triangle);
        let offsets = std::array::from_fn(|i| (2 * i + 1) * size / (2 * GRID));
        let light = std::array::from_fn(|i| luma(scaled.get_pixel(offsets[i % GRID] as u32, offsets[i / GRID] as u32).0));
        let sum: i32 = light.iter().sum();
        let variance = POINTS as i32 * light.iter().map(|p| p * p).sum::<i32>() - sum * sum;
        Template { size, offsets, light, sum, variance }
    }).collect()
});

#[derive(Clone, Copy, Debug, Default, serde::Serialize)]
struct Match {
    shape: f32,
    rect: [usize; 3],
    red_minus_blue: i32,
    green_minus_blue: i32,
    red_minus_green: i32,
    violet_percent: i32,
}

impl Match {
    fn presence(self) -> Presence {
        if self.shape < 0.70 { return Presence::Absent; }
        if self.shape < MIN_SHAPE { return Presence::Unknown; }
        if self.red_minus_blue >= 40 && self.green_minus_blue >= 30 {
            Presence::Present(1)
        } else if self.violet_percent >= 18 && self.red_minus_blue <= -6 {
            Presence::Present(2)
        } else if self.red_minus_green <= -6 && self.red_minus_blue <= -12 {
            Presence::Present(0)
        } else {
            Presence::Unknown
        }
    }
}

fn best_match(img: &RgbImage, sizes: &RangeInclusive<usize>) -> Match {
    let (width, height) = (img.width() as usize, img.height() as usize);
    let light: Vec<_> = img.pixels().map(|p| luma(p.0)).collect();
    let mut best = Match::default();
    for template in TEMPLATES.iter().filter(|t| sizes.contains(&t.size)) {
        let size = template.size;
        if size > width || size > height { continue; }
        for y in 0..=height - size {
            for x in 0..=width - size {
                let mut sum = 0;
                let mut squares = 0;
                let mut dot = 0;
                for (j, dy) in template.offsets.iter().enumerate() {
                    let row = (y + dy) * width + x;
                    for (i, dx) in template.offsets.iter().enumerate() {
                        let p = light[row + dx];
                        sum += p;
                        squares += p * p;
                        dot += p * template.light[j * GRID + i];
                    }
                }
                let n = POINTS as i32;
                let variance = n * squares - sum * sum;
                let covariance = n * dot - sum * template.sum;
                if variance < (n * 18).pow(2) || covariance <= 0 { continue; }
                let shape = covariance as f32 / (variance as f32 * template.variance as f32).sqrt();
                if shape <= best.shape { continue; }
                best = Match { shape, rect: [x, y, size], ..Default::default() };
            }
        }
    }
    if best.shape >= MIN_SHAPE {
        let [x, y, size] = best.rect;
        let t = TEMPLATES.iter().find(|t| t.size == size).expect("matched template size");
        let mut sums = [0; 3];
        let mut violet = 0;
        let mut count = 0;
        for (i, _) in t.light.iter().enumerate().filter(|(_, v)| **v > 110) {
            let [r, g, b] = img.get_pixel((x + t.offsets[i % GRID]) as u32, (y + t.offsets[i / GRID]) as u32).0.map(i32::from);
            sums[0] += r - b;
            sums[1] += g - b;
            sums[2] += r - g;
            violet += i32::from(r - g > 15 && b - g > 20);
            count += 1;
        }
        if count > 0 {
            [best.red_minus_blue, best.green_minus_blue, best.red_minus_green] = sums.map(|v| v / count);
            best.violet_percent = 100 * violet / count;
        }
    }
    best
}

pub(super) fn matches(img: &RgbImage) -> bool {
    best_match(img, &REGIONS[1].sizes).shape >= MIN_SHAPE
}

pub(super) fn detect_crops(game: Bounds, crops: &[Option<RgbImage>; 2], debug_dir: Option<&Path>) -> Presence {
    let mut presence = Presence::Absent;
    let mut reports = Vec::new();
    for (region, crop) in REGIONS.into_iter().zip(crops) {
        let Some(crop) = crop else {
            if presence == Presence::Absent { presence = Presence::Unknown; }
            continue;
        };
        // Half reference units, from the crop itself so older recordings keep their shape.
        let half = |p: u32| (p * REFERENCE_HEIGHT as u32 + game.height as u32) / (2 * game.height as u32);
        let scaled = imageops::resize(crop, half(crop.width()), half(crop.height()), imageops::FilterType::Triangle);
        let best = best_match(&scaled, &region.sizes);
        presence = match (presence, best.presence()) {
            (Presence::Present(a), Presence::Present(b)) if a != b => Presence::Unknown,
            (Presence::Present(t), _) | (_, Presence::Present(t)) => Presence::Present(t),
            (Presence::Unknown, _) | (_, Presence::Unknown) => Presence::Unknown,
            _ => Presence::Absent,
        };
        if let Some(dir) = debug_dir {
            if let Err(e) = crop.save(dir.join(format!("{}.png", region.name))) {
                eprintln!("TFT Cheat Code crop: {e}");
            }
            reports.push(serde_json::json!({"region": region.name, "bounds": region.rect(game), "match": best}));
        }
    }
    if let Some(dir) = debug_dir {
        let report = serde_json::json!({
            "game": [game.width, game.height],
            "presence": format!("{presence:?}"),
            "regions": reports,
        });
        if let Err(e) = std::fs::write(dir.join("decision.json"), report.to_string()) {
            eprintln!("TFT Cheat Code decision: {e}");
        }
    }
    presence
}

#[cfg(test)]
pub(super) fn detect(game: Bounds, pixels: &[u32], debug_dir: Option<&Path>) -> Presence {
    detect_crops(game, &sample(game, pixels), debug_dir)
}
