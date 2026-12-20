pub fn generate(css: &str) -> String {
    let mut out = String::new();
    for key in ["surface-0", "surface-1", "surface-2", "surface-3", "surface-hover",
        "text-1", "text-2", "text-3", "brand", "brand-ink", "well-deep", "highlight", "line-1", "line-2", "line-3", "popover", "loss",
        "tft-cost-1", "tft-cost-2", "tft-cost-3", "tft-cost-4", "tft-cost-5", "tft-cost-7",
        "radius-sm", "label", "caption"] {
        let prefix = format!("--ui-{key}:");
        let value = css.lines().find_map(|line| line.trim().strip_prefix(&prefix))
            .and_then(|v| v.split_once(';')).unwrap_or_else(|| panic!("missing {prefix}")).0.trim();
        let name = key.replace('-', "_").to_uppercase();
        out.push_str("#[allow(dead_code)]\n");
        if let Some(px) = value.strip_suffix("px") {
            out.push_str(&format!("pub const {name}: i32 = {};\n", px.parse::<i32>().unwrap()));
        } else {
            out.push_str(&format!("pub const {name}: u32 = {:#010x};\n", argb(value).unwrap()));
        }
    }
    out
}

fn argb(value: &str) -> Option<u32> {
    if let Some(hex) = value.strip_prefix('#').filter(|v| v.len() == 6) {
        return Some(0xff000000 | u32::from_str_radix(hex, 16).ok()?);
    }
    let (rgb, alpha) = value.strip_prefix("rgb(")?.strip_suffix(')')?.split_once('/')?;
    let alpha = alpha.trim().parse::<f32>().ok()?;
    let mut parts = rgb.split_whitespace();
    let mut byte = || parts.next()?.parse::<u8>().ok();
    let bytes = [(alpha * 255.).round() as u8, byte()?, byte()?, byte()?];
    (parts.next().is_none() && (0.0..=1.0).contains(&alpha)).then(|| u32::from_be_bytes(bytes))
}

#[test]
fn css_colors() {
    assert_eq!(argb("#19191d"), Some(0xff19191d));
    assert_eq!(argb("rgb(255 255 255 / .11)"), Some(0x1cffffff));
    assert_eq!(argb("rgb(0 1 / .5)"), None);
    assert!(generate(include_str!("../src/theme.css")).contains("CAPTION: i32 = 12;"));
}
