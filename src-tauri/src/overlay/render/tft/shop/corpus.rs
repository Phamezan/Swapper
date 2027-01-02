//! Bounded, local detector inputs. The writer only receives masked HUD data.
use super::{cheat, diagnostic, icon, offered_ids, title, Bounds, Hint, Hud, Instant, Mark, Panel, Reading, Row, BUY, GOLD, LEVEL, XP};
use image::{Rgb, RgbImage};
use serde::{Deserialize, Serialize};
use std::{
    collections::{hash_map::DefaultHasher, VecDeque},
    fs, hash::{Hash, Hasher}, io,
    path::{Path, PathBuf},
    sync::mpsc::{self, SyncSender},
    time::{SystemTime, UNIX_EPOCH},
};

const GAMES: usize = 5;
const GAME_BYTES: u64 = 40_000_000;
const MARKER: &str = "swapper-vision-v1";
const SHOP_FIELDS: [[i32; 4]; 6] = [LEVEL, XP, GOLD, BUY, [34, 75, 190, 8], [34, 165, 190, 8]];

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub(super) struct Context {
    pub roster: Vec<(String, String)>,
    pub pins: Vec<String>,
    pub marks: bool,
    pub veil: bool,
    pub xp: bool,
    pub show: bool,
}

impl Context {
    pub(super) fn from_panel(panel: &Panel, show: bool) -> Self {
        let roster = panel.catalog.iter().flat_map(|catalog| {
            catalog.assets.champions.iter().filter(|(id, _)| catalog.shop_champion(id))
                .map(|(id, asset)| (id.clone(), asset.name.clone()))
        }).collect::<Vec<_>>();
        let pins = roster.iter().filter(|(id, _)| {
            panel.units.iter().any(|unit| &unit.api_name == id && !panel.reached(unit))
        }).map(|(id, _)| id.clone()).collect();
        Self {
            roster, pins, marks: panel.settings.shop_marks && !panel.units.is_empty(),
            veil: panel.settings.shop_veil, xp: panel.settings.xp_helper, show,
        }
    }

    pub(super) fn decide(&self, reading: Option<&Reading>) -> ShopDecision {
        let Some(reading) = reading else { return ShopDecision::default(); };
        let names = self.roster.iter()
            .map(|(id, name)| (id.as_str(), name.as_str()))
            .collect::<Vec<_>>();
        let offered = reading.names.each_ref().map(|name| {
            name.as_deref().map_or_else(Vec::new, |name| offered_ids(&names, name))
        });
        let offers = offered.each_ref().map(|ids| (ids.len() == 1).then(|| ids[0].to_owned()));
        let marks = offered.each_ref().map(|ids| {
            if ids.is_empty() || !(self.marks && self.show) {
                Mark::None
            } else if ids.iter().any(|id| self.pins.iter().any(|pin| pin == *id)) {
                Mark::Pin
            } else if self.veil {
                Mark::Veil
            } else {
                Mark::None
            }
        });
        ShopDecision {
            offers,
            marks,
            hud: reading.hud,
            hint: reading.hud.filter(|_| self.xp && self.show).and_then(Hint::from_hud),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub(super) struct ShopDecision {
    pub offers: [Option<String>; 5],
    pub marks: [Mark; 5],
    pub hud: Option<Hud>,
    pub hint: Option<Hint>,
}

impl Default for ShopDecision {
    fn default() -> Self {
        Self { offers: Default::default(), marks: [Mark::None; 5], hud: None, hint: None }
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct Meta {
    pub ms: u64,
    pub game: [i32; 2],
    pub context: Context,
    pub shop: ShopDecision,
    pub hud_fields: Option<serde_json::Value>,
    pub scene: Option<super::super::cheat::Signal>,
    #[serde(default)]
    pub round: Option<(u8, u8)>,
    #[serde(default)]
    pub log: super::client_log::Observation,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub choices: Option<[Option<super::choice::Decision>; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub swords_origin: Option<[i32; 2]>,
}

pub(super) struct Sample {
    pub meta: Meta,
    pub shop: Option<RgbImage>,
    /// The five cards' trait lines, stacked top to bottom.
    pub traits: Option<image::GrayImage>,
    pub scene: Option<cheat::Scene>,
    pub choices: [Option<super::choice::Sample>; 2],
    pub item_row: Option<image::GrayImage>,
    pub swords: Option<super::swords::Sample>,
}

fn inside([x, y, w, h]: [i32; 4], [left, top, right, bottom]: [i32; 4]) -> bool {
    w > 0 && h > 0 && x >= left && y >= top && x + w <= right && y + h <= bottom
}

fn shop_allowed(game: Bounds, rect: [i32; 4]) -> bool {
    inside(rect, [game.width * 12 / 100, game.height * 3 / 4, game.width * 88 / 100, game.height])
}

fn icon_allowed(game: Bounds, rect: [i32; 4]) -> bool {
    // Covers the picked-augment row and Augments panel at 16:9, 16:10 and 4:3.
    let scale = |p: i32| p * game.height / 1132;
    let centre = game.width / 2;
    inside(rect, [centre - scale(575), scale(208), centre - scale(255), scale(452)])
}

fn round_allowed(game: Bounds, rect: [i32; 4]) -> bool {
    let (centre, h) = (game.width / 2, game.height);
    inside(rect, [centre - h * 19 / 100, 0, centre - h * 8 / 100, h * 4 / 100])
}

fn shop_rects(row: Row) -> impl Iterator<Item = [i32; 4]> {
    SHOP_FIELDS.into_iter().chain((0..5).map(title))
        .map(move |[x, y, w, h]| [row.x + row.px(x), row.y + row.px(y), row.px(w), row.px(h)])
        .chain([[row.x + row.px(258), row.y + row.px(60), row.span, 1]])
}

pub(super) fn masked_shop(game: Bounds, strip: Bounds, pixels: &[u32], row: Row) -> Option<RgbImage> {
    let width = strip.width as usize;
    if pixels.len() != width * strip.height as usize || !diagnostic::verified_rims(row, pixels, width) {
        return None;
    }
    masked(game, strip, pixels, shop_rects(row))
}

/// Where a shop card lists its traits: up to three lines, the last one just above the title.
fn trait_lines(i: usize) -> [i32; 4] {
    [264 + i as i32 * 240, 112, 166, 94]
}

/// Trait lines of all five cards in grey, for checking which champions carry an extra trait.
pub(super) fn shop_traits(game: Bounds, strip: Bounds, pixels: &[u32], row: Row) -> Option<image::GrayImage> {
    let width = strip.width as usize;
    if pixels.len() != width * strip.height as usize || !diagnostic::verified_rims(row, pixels, width) {
        return None;
    }
    let (w, h) = (row.px(166), row.px(94));
    let mut out = image::GrayImage::new(w as u32, h as u32 * 5);
    for i in 0..5 {
        let [x, y, ..] = trait_lines(i);
        let (x, y) = (row.x + row.px(x), row.y + row.px(y));
        if !inside([x, y, w, h], [0, 0, strip.width, strip.height])
            || !shop_allowed(game, [x + strip.x - game.x, y + strip.y - game.y, w, h])
        {
            return None;
        }
        for dy in 0..h {
            for dx in 0..w {
                let [b, g, r, _] = pixels[(y + dy) as usize * width + (x + dx) as usize].to_le_bytes();
                let grey = (u32::from(r) * 299 + u32::from(g) * 587 + u32::from(b) * 114) / 1000;
                out.put_pixel(dx as u32, (i as i32 * h + dy) as u32, image::Luma([grey as u8]));
            }
        }
    }
    Some(out)
}

/// The sell panel has no button rims to verify, so keep the level and XP fields only.
pub(super) fn masked_hud(game: Bounds, strip: Bounds, pixels: &[u32], row: Row) -> Option<RgbImage> {
    if pixels.len() != strip.width as usize * strip.height as usize { return None; }
    masked(game, strip, pixels, [LEVEL, XP].into_iter()
        .map(|[x, y, w, h]| [row.x + row.px(x), row.y + row.px(y), row.px(w), row.px(h)]))
}

fn masked(game: Bounds, strip: Bounds, pixels: &[u32], rects: impl Iterator<Item = [i32; 4]>) -> Option<RgbImage> {
    let width = strip.width as usize;
    let mut image = RgbImage::new(strip.width as u32, strip.height as u32);
    for rect @ [x, y, w, h] in rects {
        if !inside(rect, [0, 0, strip.width, strip.height])
            || !shop_allowed(game, [x + strip.x - game.x, y + strip.y - game.y, w, h])
        {
            return None;
        }
        for dy in y..y+h {
            for dx in x..x+w {
                let [b, g, r, _] = pixels[dy as usize * width + dx as usize].to_le_bytes();
                image.put_pixel(dx as u32, dy as u32, Rgb([r, g, b]));
            }
        }
    }
    Some(image)
}

pub(super) fn mask_scene(game: Bounds, mut scene: cheat::Scene, verified_round: bool) -> cheat::Scene {
    if !verified_round || !round_allowed(game, cheat::round_bounds(game)) {
        scene.round = None;
    }
    scene
}

pub(super) fn mask_icons(game: Bounds, icons: &mut [Option<RgbImage>; 2]) {
    for (i, (crop, rect)) in icons.iter_mut().zip(icon::bounds(game)).enumerate() {
        if !rect.is_some_and(|rect| icon_allowed(game, rect)) {
            *crop = None;
        } else if let Some(img) = crop {
            // Retain the board's augment row, and the three popup entries. The
            // rest can contain text from the board or popup.
            let (w, h) = img.dimensions();
            let (left, top, right, height, pitch, rows) = if i == 0 {
                (0, 18, 160, 51, 0, 1)
            } else {
                (10, 9, 100, 89, 44, 3)
            };
            let scale = |p| p * game.height as u32 / 1132;
            for y in 0..h {
                for x in 0..w {
                    if x < scale(left) || x >= scale(right)
                        || !(0..rows).any(|i| (scale(top + i * pitch)..scale(top + i * pitch + height)).contains(&y))
                    {
                        img.put_pixel(x, y, Rgb([16; 3]));
                    }
                }
            }
        }
    }
}

#[derive(Clone)]
pub(in super::super) struct Recorder {
    start: Instant,
    sender: SyncSender<Sample>,
}

impl Recorder {
    pub(in super::super) fn start() -> Option<Self> {
        if !super::super::vision_allowed(true, cfg!(debug_assertions)) {
            return None;
        }
        let (sender, jobs) = mpsc::sync_channel::<Sample>(2);
        std::thread::Builder::new().name("tft-corpus".into()).spawn(move || {
            let result = (|| {
                let root = crate::vault::data_root()?.join("tft-vision-corpus");
                let mut writer = Writer::new(&root).map_err(|e| e.to_string())?;
                for sample in jobs { writer.write(sample).map_err(|e| e.to_string())?; }
                Ok::<_, String>(())
            })();
            if let Err(e) = result { eprintln!("TFT vision recorder: {e}"); }
        }).ok()?;
        Some(Self { start: Instant::now(), sender })
    }

    pub(super) fn submit(&self, mut sample: Sample) {
        sample.meta.ms = self.start.elapsed().as_millis() as u64;
        let _ = self.sender.try_send(sample);
    }
}

fn remove_owned(parent: &Path, path: &Path) -> io::Result<()> {
    let parent = parent.canonicalize()?;
    let path_on_disk = path.canonicalize()?;
    if path_on_disk.parent() != Some(parent.as_path()) || !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::Error::other("TFT corpus path escaped its parent directory"));
    }
    fs::remove_dir_all(path)
}

fn prune_games(root: &Path, active: &Path, max_games: usize) -> io::Result<()> {
    let mut games = fs::read_dir(root)?.filter_map(Result::ok).filter_map(|entry| {
        let name = entry.file_name();
        let name = name.to_str()?;
        let path = entry.path();
        (name.len() == 20 && name.bytes().all(|b| b.is_ascii_digit())
            && entry.file_type().ok()?.is_dir() && path.join(MARKER).is_file()).then_some(path)
    }).collect::<Vec<_>>();
    games.sort();
    let excess = games.len().saturating_sub(max_games);
    for old in games.into_iter().filter(|path| path != active).take(excess) { remove_owned(root, &old)?; }
    Ok(())
}

pub(super) struct Writer {
    pub dir: PathBuf,
    queue: VecDeque<(PathBuf, u64, bool)>,
    bytes: u64,
    limit: u64,
    seq: u64,
    last: [Option<(u64, u8)>; 2],
    picked: [bool; 3],
    choice_names: [Option<super::choice::Names>; 2],
    /// Last shop whose trait lines were saved, and how often.
    traits_of: Option<([Option<String>; 5], u8)>,
}

impl Writer {
    pub(super) fn new(root: &Path) -> io::Result<Self> {
        fs::create_dir_all(root)?;
        let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_micros();
        let dir = root.join(format!("{time:020}"));
        fs::create_dir(&dir)?;
        fs::write(dir.join(MARKER), [])?;
        prune_games(root, &dir, GAMES)?;
        Ok(Self { dir, queue: VecDeque::new(), bytes: 0, limit: GAME_BYTES, seq: 0, last: [None; 2], picked: [false; 3],
            choice_names: Default::default(), traits_of: None })
    }

    pub(super) fn write(&mut self, sample: Sample) -> io::Result<()> {
        let Sample { mut meta, shop, traits, scene, choices, item_row, swords } = sample;
        let mut files = Vec::new();
        let mut decisions = [None, None];
        for (i, (name, sample)) in ["augment-titles", "armory-titles"].into_iter().zip(choices).enumerate() {
            if let Some(sample) = sample {
                if self.choice_names[i].as_ref().is_none_or(|old| !std::sync::Arc::ptr_eq(old, &sample.names)) {
                    fs::write(self.dir.join(format!("{name}-catalog.json")), serde_json::to_vec(&*sample.names)?)?;
                    self.choice_names[i] = Some(sample.names);
                }
                files.push((name, image::DynamicImage::ImageLuma8(sample.titles)));
                decisions[i] = Some(sample.decision);
            }
        }
        if meta.choices.is_some() || decisions.iter().any(Option::is_some) { meta.choices = Some(decisions); }
        if let Some(img) = item_row { files.push(("armory-choices", image::DynamicImage::ImageLuma8(img))); }
        if let Some(swords) = swords {
            meta.swords_origin = Some(swords.origin);
            files.push(("scoreboard-swords", image::DynamicImage::ImageRgb8(swords.pixels)));
        }
        if let Some(img) = shop { files.push(("shop", image::DynamicImage::ImageRgb8(img))); }
        if let Some(scene) = scene {
            if let Some(round) = scene.round { files.push(("round", image::DynamicImage::ImageLuma8(round))); }
            files.push(("bench", image::DynamicImage::ImageLuma8(scene.bench)));
            for (name, crop) in ["board", "panel"].into_iter().zip(scene.icons) {
                if let Some(crop) = crop { files.push((name, image::DynamicImage::ImageRgb8(crop))); }
            }
        }
        let ms = meta.ms;
        meta.ms = 0;
        let mut hash = DefaultHasher::new();
        serde_json::to_vec(&meta)?.hash(&mut hash);
        for (name, img) in &files {
            name.hash(&mut hash);
            if *name == "shop" {
                for (i, p) in img.as_bytes().chunks_exact(3).enumerate() {
                    // Track letters and digits without churning on animated card backgrounds.
                    if p[1] > 145 || p[2] > 150 { i.hash(&mut hash); }
                }
            } else {
                img.as_bytes().hash(&mut hash);
            }
        }
        let signature = hash.finish();
        let stream = usize::from(meta.scene.is_some());
        let repeats = self.last[stream].filter(|(old, _)| *old == signature).map_or(0, |(_, n)| n);
        if repeats >= 2 { return Ok(()); }
        self.last[stream] = Some((signature, repeats + 1));
        meta.ms = ms;
        // Card art is big, so each shop's trait lines are saved twice at most.
        if let Some(traits) = traits.filter(|_| meta.shop.offers.iter().any(Option::is_some)) {
            let times = self.traits_of.as_ref().filter(|(old, _)| *old == meta.shop.offers).map_or(0, |(_, n)| *n);
            if times < 2 {
                self.traits_of = Some((meta.shop.offers.clone(), times + 1));
                files.push(("shop-traits", image::DynamicImage::ImageLuma8(traits)));
            }
        }

        let name = format!("{:08}", self.seq);
        let pending = self.dir.join(format!(".{name}"));
        let saved = self.dir.join(name);
        fs::create_dir(&pending)?;
        let result = (|| {
            let bytes = serde_json::to_vec_pretty(&meta)?;
            fs::write(pending.join("decision.json"), &bytes)?;
            let mut size = bytes.len() as u64;
            for (name, image) in files {
                let path = pending.join(format!("{name}.png"));
                image.save(&path).map_err(io::Error::other)?;
                size += fs::metadata(path)?.len();
            }
            fs::rename(&pending, &saved)?;
            Ok::<_, io::Error>(size)
        })();
        if result.is_err() { let _ = remove_owned(&self.dir, &pending); }
        let size = result?;
        self.seq += 1;
        self.bytes += size;
        let picked = match meta.scene.as_ref().map(|signal| signal.presence) {
            Some(super::super::cheat::Presence::Present(tier)) =>
                self.picked.get_mut(tier as usize).is_some_and(|seen| !std::mem::replace(seen, true)),
            _ => false,
        };
        self.queue.push_back((saved, size, picked));
        while self.bytes > self.limit {
            let oldest = self.queue.iter().position(|(_, _, picked)| !picked).unwrap_or(0);
            let (old, n, _) = self.queue.remove(oldest).expect("new sample just written");
            remove_owned(&self.dir, &old)?;
            self.bytes -= n;
        }
        Ok(())
    }
}

#[test]
fn recorder_rects_and_mask_stay_in_hud_regions() {
    for (width, height) in [
        (1600, 900),
        (1920, 1080),
        (1920, 1200),
        (1440, 1080),
        (2560, 1440),
        (3440, 1440),
    ] {
        let game = Bounds { x: -2100, y: 80, width, height };
        let strip = super::capture_strip(game);
        let (pixels, _) = super::fixture(strip.width as u32, height as u32);
        let row = Row::find(&pixels, strip.width as usize).unwrap();
        let masked = masked_shop(game, strip, &pixels, row).unwrap();
        let rects = shop_rects(row).collect::<Vec<_>>();
        for (x, y, p) in masked.enumerate_pixels().filter(|(_, _, p)| p.0 != [0; 3]) {
            assert!(rects.iter().any(|&[l, t, w, h]| inside([x as i32, y as i32, 1, 1], [l, t, l+w, t+h])), "{x},{y}: {p:?}");
        }
        assert!(Row::find(&masked.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect::<Vec<_>>(), strip.width as usize).is_some());
        assert!(round_allowed(game, cheat::round_bounds(game)));
        assert!(icon::bounds(game).into_iter().all(|rect| rect.is_some_and(|rect| icon_allowed(game, rect))));
        let [x, y, w, h] = cheat::bench_bounds(game);
        assert!(inside([x, y, w, h], [width / 4, height * 7 / 10, width * 3 / 4, height * 82 / 100]));
        for blocked in [[0, 0, 200, 200], [width - 100, height / 3, 80, 180], [0, height * 3 / 4, 160, 130]] {
            assert!(!shop_allowed(game, blocked) && !icon_allowed(game, blocked) && !round_allowed(game, blocked));
        }
    }
}

#[test]
fn shop_traits_cover_the_top_line_of_a_three_trait_card() {
    for (width, height) in [(1920, 1080), (2560, 1440), (3440, 1440)] {
        let game = Bounds { x: 0, y: 0, width, height };
        let strip = super::capture_strip(game);
        let (pixels, _) = super::fixture(strip.width as u32, height as u32);
        let row = Row::find(&pixels, strip.width as usize).unwrap();
        let image = shop_traits(game, strip, &pixels, row).unwrap();
        let card = image.height() / 5;
        // Share of near-white text in the top line. Zoe, Kayn, Olaf, an empty slot, Katarina.
        let top = [0, 1, 2, 3, 4].map(|i| {
            let line = image::imageops::crop_imm(&image, 0, i * card, image.width(), card / 3).to_image();
            line.pixels().filter(|p| p.0[0] > 200).count() * 1000 / line.len()
        });
        eprintln!("{width}x{height}: {top:?}");
        if let Ok(out) = std::env::var("SWAPPER_PREVIEW_OUT") {
            image.save(Path::new(&out).join(format!("shop-traits-{width}.png"))).unwrap();
        }
        assert!(top[2] > 0 && top[3] == 0, "{top:?}");
    }
}

#[test]
fn shop_traits_are_saved_twice_per_shop() {
    let root = std::env::temp_dir().join(format!("swapper-traits-{}", std::process::id()));
    fs::create_dir_all(&root).unwrap();
    let mut writer = Writer::new(&root).unwrap();
    for (seq, name) in ["Elise", "Elise", "Elise", "Zoe"].into_iter().enumerate() {
        let mut shop = ShopDecision::default();
        shop.offers[0] = Some(name.into());
        let meta = Meta {
            ms: 0, game: [seq as i32, 0], context: Context::default(), shop, hud_fields: None, scene: None,
            round: None, log: Default::default(), choices: None, swords_origin: None,
        };
        writer.write(Sample { meta, shop: None, traits: Some(image::GrayImage::new(4, 5)), scene: None,
            choices: Default::default(), item_row: None, swords: None }).unwrap();
    }
    let saved = (0..4).map(|seq| writer.dir.join(format!("{seq:08}/shop-traits.png")).is_file()).collect::<Vec<_>>();
    fs::remove_dir_all(&root).unwrap();
    assert_eq!(saved, [true, true, false, true]);
}

#[test]
fn retention_removes_oldest_owned_games_and_samples() {
    crate::vault::with_test_data(|root| {
        let user_folder = root.join("00000000000000000000");
        fs::create_dir(&user_folder).unwrap();
        for i in 1..=6 {
            let dir = root.join(format!("{i:020}"));
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join(MARKER), []).unwrap();
        }
        let mut writer = Writer::new(root).unwrap();
        assert!(user_folder.is_dir());
        assert_eq!(fs::read_dir(root).unwrap().count(), GAMES + 1);
        assert!(!root.join("00000000000000000001").exists());
        writer.limit = 2000;
        for i in 0..15 {
            let meta = Meta {
                ms: i, game: [1920, 1080], context: Context::default(), shop: ShopDecision::default(),
                scene: None, round: None, log: Default::default(), choices: None, swords_origin: None,
                hud_fields: Some(serde_json::json!({"gold": i})),
            };
            writer.write(Sample { meta, shop: None, traits: None, scene: None, choices: Default::default(), item_row: None, swords: None }).unwrap();
        }
        assert!(writer.bytes <= writer.limit);
        assert!(!writer.dir.join("00000000").exists());
        assert!(writer.dir.join("00000014/decision.json").is_file());
    });
}
