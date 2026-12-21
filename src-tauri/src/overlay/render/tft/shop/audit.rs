use super::*;
use std::{collections::{BTreeMap, HashMap}, fs, path::PathBuf};

#[derive(Default)]
struct Counts {
    purchases: usize,
    usable: usize,
    before: usize,
    after: usize,
    same_slot: usize,
    seen: [usize; 2],
    flicker: [usize; 2],
}

struct Frame {
    ms: u64,
    offers: [[Option<String>; 5]; 2],
    ink: [Vec<u8>; 5],
}

#[test]
fn live_yone_title_resolves_to_the_catalog() {
    let crop = image::load_from_memory(include_bytes!("fixtures/live-yone-title.png")).unwrap().to_luma8();
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let names = fixture_roster_names();
    let text = shop_title(&engine, &crop, Some(&names)).unwrap();
    let roster: Vec<(String, String)> =
        serde_json::from_slice(include_bytes!("fixtures/set19-shop-roster.json")).unwrap();
    assert_eq!(identify(roster.iter().map(|(id, name)| (id.as_str(), name.as_str())), &text), Some("DA_Yone19"));
}

#[test]
#[ignore = "Audit typed purchases and tight title crops from every retained corpus"]
fn shop_roster_audit() {
    let root = PathBuf::from(std::env::var_os("SWAPPER_AUDIT_ROOT").unwrap());
    let out = PathBuf::from(std::env::var_os("SWAPPER_AUDIT_OUT").unwrap());
    fs::create_dir_all(&out).unwrap();
    let roster: Vec<(String, String)> =
        serde_json::from_slice(include_bytes!("fixtures/set19-shop-roster.json")).unwrap();
    let mut totals: BTreeMap<_, Counts> = roster.iter().map(|(id, _)| (id.clone(), Counts::default())).collect();
    let engine = OcrEngine::TryCreateFromUserProfileLanguages().unwrap();
    let mut cache = HashMap::new();
    let mut frames = 0;
    let mut unlabelled = 0;
    let mut games = 0;
    let mut missing = 0;
    for game in fs::read_dir(root).unwrap().flatten() {
        let Ok(entries) = fs::read_dir(game.path()) else { continue };
        let mut dirs: Vec<_> = entries.flatten().filter(|e| {
            e.file_name().to_str().is_some_and(|s| s.len() == 8 && s.bytes().all(|b| b.is_ascii_digit()))
        }).map(|e| e.path()).collect();
        dirs.sort();
        games += usize::from(!dirs.is_empty());
        let mut recent = std::collections::VecDeque::<Frame>::new();
        for dir in dirs {
            let Ok(bytes) = fs::read(dir.join("decision.json")) else { missing += 1; continue };
            let meta: corpus::Meta = serde_json::from_slice(&bytes).unwrap();
            frames += 1;
            recent.retain(|f| f.ms + 1200 >= meta.ms);
            for (i, age) in meta.log.buys.iter().enumerate() {
                let Some(id) = meta.log.purchase_units.get(i).and_then(Option::as_ref) else { unlabelled += 1; continue };
                let counts = totals.entry(id.clone()).or_default();
                counts.purchases += 1;
                let time = meta.ms.saturating_sub(u64::from(*age));
                let Some(frame) = recent.iter().rev().find(|f| f.ms < time && f.ms + 750 >= time) else { continue };
                counts.usable += 1;
                let slot = |version: usize| frame.offers[version].iter().position(|o| o.as_ref() == Some(id));
                counts.before += usize::from(slot(0).is_some());
                counts.after += usize::from(slot(1).is_some());
                counts.same_slot += usize::from(slot(0).is_some() && slot(0) == slot(1));
            }
            let path = dir.join("shop.png");
            let Ok(image) = image::open(path) else { recent.clear(); continue };
            let rgb = image.to_rgb8();
            let width = rgb.width() as usize;
            let pixels = rgb.pixels().map(|p| u32::from_be_bytes([0, p[0], p[1], p[2]])).collect::<Vec<_>>();
            let Some(row) = Row::find(&pixels, width) else { recent.clear(); continue };
            let mut frame = Frame { ms: meta.ms, offers: Default::default(), ink: Default::default() };
            for slot in 0..5 {
                let Some(crop) = row.crop(&pixels, width, title(slot), false) else { continue };
                frame.ink[slot] = crop.as_raw().iter().map(|&v| u8::from(v > 145)).collect();
                let mut roster_names = Vec::new();
                for (_, name) in &meta.context.roster {
                    if !roster_names.contains(name) { roster_names.push(name.clone()); }
                }
                let [before, after] = cache.entry((meta.context.roster.is_empty(), crop.width(), crop.as_raw().clone())).or_insert_with(|| {
                    let old = field(&engine, &crop).and_then(|text| {
                        let text = normalize(&text);
                        let mut matches = meta.context.roster.iter().filter(|(_, name)| normalize(name) == text);
                        let (id, _) = matches.next()?;
                        matches.next().is_none().then(|| id.clone())
                    });
                    let new = shop_title(&engine, &crop, Some(&roster_names)).and_then(|text| {
                        identify(meta.context.roster.iter().map(|(id,n)| (id.as_str(), n.as_str())), &text).map(str::to_owned)
                    });
                    [old, new]
                }).clone();
                if after.as_deref() == Some("DA_Yone19") && before.is_none() {
                    let file = out.join("yone-recovered.png");
                    if !file.exists() { crop.save(file).unwrap(); }
                }
                for (version, result) in [before, after].into_iter().enumerate() {
                    if let Some(id) = &result {
                        let stats = totals.entry(id.clone()).or_default();
                        stats.seen[version] += 1;
                        if let [.., previous, last] = recent.make_contiguous() {
                            let same_ink = |other: &Frame| frame.ink[slot].len() == other.ink[slot].len()
                                && frame.ink[slot].iter().zip(&other.ink[slot]).filter(|(a,b)| a != b).take(16).count() < 16;
                            if frame.ms - previous.ms <= 1000 && same_ink(previous) && same_ink(last)
                                && previous.offers[version][slot].as_ref() == Some(id) && last.offers[version][slot].is_none()
                            {
                                stats.flicker[version] += 1;
                            }
                        }
                    }
                    frame.offers[version][slot] = result;
                }
            }
            recent.push_back(frame);
        }
    }
    let mut csv = String::from("champion,purchases,before_ok,before_missed,after_ok,after_missed,no_pre_frame,same_slot,before_reads,after_reads,before_flicker,after_flicker\n");
    for (id, name) in roster {
        let c = totals.remove(&id).unwrap();
        use std::fmt::Write as _;
        writeln!(&mut csv, "\"{}\",{},{},{},{},{},{},{},{},{},{},{}", name.replace('"', "\"\""),
            c.purchases, c.before, c.usable-c.before, c.after, c.usable-c.after,
            c.purchases-c.usable, c.same_slot, c.seen[0], c.seen[1], c.flicker[0], c.flicker[1]).unwrap();
    }
    fs::write(out.join("shop-roster-audit.csv"), csv).unwrap();
    println!("{games} corpora, {frames} frames, {missing} pruned metadata files, {unlabelled} historical purchases without champion IDs");
}
