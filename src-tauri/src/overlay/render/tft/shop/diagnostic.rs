//! Local diagnostics only. Never serialize OCR strings or write an unchecked capture.
use super::{Bounds, Duration, GrayImage, Hud, Instant, Reading, Scanner, GOLD, XP, title};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

fn enabled_for(requested: bool, debug_build: bool) -> bool {
    super::super::vision_allowed(requested, debug_build)
}

pub(super) fn enabled() -> bool {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    *ENABLED.get_or_init(|| {
        let requested = std::env::var_os("SWAPPER_TFT_VISION_DEBUG").as_deref() == Some("1".as_ref());
        enabled_for(requested, cfg!(debug_assertions))
    })
}

impl super::Decision {
    fn reason(&self, stable: Option<Hud>) -> &'static str {
        if !self.xp_enabled { return "disabled"; }
        if !self.room { return "no_margin"; }
        if self.level.is_none() { return "level_unconfirmed"; }
        if self.bar.is_none() { return "xp_unconfirmed"; }
        if self.gold.is_none() { return "gold_unconfirmed"; }
        if !self.buy_label { return "buy_label_missing"; }
        if self.hud().is_some_and(|h| !h.buy) { return "button_disabled"; }
        if stable.is_none() { return "awaiting_second_frame"; }
        if stable.and_then(Hud::cost).is_none() { return "level_or_xp_mismatch"; }
        "ready"
    }
}

fn due(last: &mut Option<Instant>, now: Instant) -> bool {
    if last.is_some_and(|t| now.duration_since(t) < Duration::from_secs(5)) { return false; }
    *last = Some(now);
    true
}

pub(super) fn record(game: Bounds, strip: Bounds, scanner: &Scanner, reading: &Reading, pixels: &[u32]) {
    let Some(row) = scanner.last else { return };
    let d = &scanner.decision;
    let report = serde_json::json!({
        "timestamp_ms": SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis(),
        "game": [game.width, game.height],
        "shop_origin": [row.x + scanner.inset, row.y + game.height - strip.height],
        "divider_width": row.span,
        "reading": d,
        "xp_decision": d.reason(reading.hud),
        "level_digits_agree": d.level.is_some(),
        "gold_digits_agree": d.gold.is_some(),
        "hud_stable": reading.hud.is_some(),
        "cost": reading.hud.and_then(Hud::cost),
        "slot_text_detected": scanner.previous.names.each_ref().map(Option::is_some),
        "slot_stable": reading.names.each_ref().map(Option::is_some),
    });
    eprintln!("TFT vision: {report}");
    // Require a second independent HUD anchor in addition to the divider and
    // slot gutters. Without it, log only the bounded numeric decision.
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    let Ok(mut last) = LAST.lock() else { return };
    if !due(&mut last, Instant::now()) { return; }
    let Ok(root) = crate::vault::data_root() else { return };
    let Some(crops) = crops(row, pixels, strip.width as usize) else { return };
    if let Err(e) = save(&root.join("tft-vision-debug"), crops, &report) {
        eprintln!("TFT vision: diagnostic write failed ({e})");
    }
}

// Only the five card title fields, no artwork, board, chat or player list.
pub(super) fn crops(row: super::Row, pixels: &[u32], width: usize) -> Option<[GrayImage; 4]> {
    if !verified_rims(row, pixels, width) { return None; }
    let mut shop = GrayImage::new(row.px(178) as u32 * 5, row.px(31) as u32);
    for i in 0..5 {
        let name = row.crop(pixels, width, title(i), false)?;
        image::imageops::replace(&mut shop, &name, (i as u32 * name.width()).into(), 0);
    }
    Some([shop, row.crop(pixels, width, [14, 18, 212, 36], false)?,
        row.crop(pixels, width, XP, false)?, row.crop(pixels, width, GOLD, true)?])
}

pub(super) fn verified_rims(row: super::Row, pixels: &[u32], width: usize) -> bool {
    // Confirm both button rims even if label OCR failed. No fallback to a
    // broader area when the geometry is uncertain.
    for y in [75, 165] {
        let Some(rim) = row.crop(pixels, width, [34, y, 190, 8], false) else { return false };
        if !rim.rows().any(|line| line.filter(|p| p[0] > 55).count() * 10 >= rim.width() as usize * 9) {
            return false;
        }
    }
    true
}

fn save(root: &Path, crops: [GrayImage; 4], report: &serde_json::Value) -> Result<(), Box<dyn std::error::Error>> {
    // Reuse the oldest of 20 fixed slots, including across app restarts.
    let slot = (0..20).map(|i| root.join(format!("sample-{i:02}")))
        .min_by_key(|dir| dir.join("decision.json").metadata().and_then(|m| m.modified()).ok())
        .ok_or("missing sample slot")?;
    std::fs::create_dir_all(&slot)?;
    for (name, crop) in ["shop", "level", "xp", "gold"].into_iter().zip(crops) {
        crop.save(slot.join(format!("{name}.png")))?;
    }
    std::fs::write(slot.join("decision.json"), serde_json::to_vec_pretty(report)?)?;
    Ok(())
}

#[test]
fn diagnostics_never_write_in_release_builds() {
    assert!(!enabled_for(true, false));
    assert!(!enabled_for(false, true));
    assert!(enabled_for(true, true));
}

#[test]
fn only_tight_fields_are_saved_and_rotation_is_bounded() {
    let now = Instant::now();
    let mut last = None;
    assert!(due(&mut last, now));
    assert!(!due(&mut last, now + Duration::from_millis(4999)));
    assert!(due(&mut last, now + Duration::from_secs(5)));
    let (pixels, _) = super::fixture(2150, 1440);
    let row = super::Row::find(&pixels, 2150).unwrap();
    assert!(crops(row, &vec![0; pixels.len()], 2150).is_none());
    let fields = crops(row, &pixels, 2150).unwrap();
    assert_eq!(fields.each_ref().map(|img| img.dimensions()), [(890,31), (212,36), (70,30), (70,33)]);
    crate::vault::with_test_data(|root| {
        for n in 0..21 {
            save(root, fields.clone(), &serde_json::json!({"sample": n})).unwrap();
        }
        let dirs: Vec<_> = std::fs::read_dir(root).unwrap().collect();
        assert_eq!(dirs.len(), 20);
        for slot in dirs {
            let path = slot.unwrap().path();
            assert_eq!(std::fs::read_dir(&path).unwrap().count(), 5);
            let decision: serde_json::Value = serde_json::from_slice(&std::fs::read(path.join("decision.json")).unwrap()).unwrap();
            assert_ne!(decision["sample"], 0);
        }
    });
}
