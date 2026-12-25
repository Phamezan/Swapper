use super::*;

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
