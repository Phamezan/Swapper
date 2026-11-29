use super::*;
use crate::runes::view::{BuildSuggestionView, ItemOptionView, ItemStackView, ItemView};

#[test]
fn win_summary_imports_its_own_full_item_set() {
    let builds = crate::runes::lolalytics::parse_builds(include_str!(
        "../../../tests/fixtures/lolalytics-ahri-mid-8112.html"
    ))
    .unwrap();
    let win = builds.win.unwrap();
    let view = crate::runes::view::keystone_build_view(
        win.build,
        false,
        None,
        &std::collections::HashMap::new(),
    );
    let (_, body) = preset_item_set_body(103, "Ahri", &view).unwrap();
    assert_eq!(
        body["blocks"][0]["items"],
        json!([
            {"id":"1056","count":1}, {"id":"2003","count":2}
        ])
    );
    assert_eq!(
        body["blocks"][1]["items"],
        json!([
            {"id":"2503","count":1}, {"id":"3020","count":1}, {"id":"3100","count":1},
            {"id":"3089","count":1}, {"id":"3157","count":1}, {"id":"3041","count":1}
        ])
    );
    assert_eq!(body["blocks"][2]["items"], json!([{"id":"4645","count":1}]));
    assert!(body["blocks"][0]["type"]
        .as_str()
        .unwrap()
        .contains("Max Q > W > E"));
}

fn sample_build() -> KeystoneBuildView {
    KeystoneBuildView {
        starters: vec![
            ItemStackView {
                id: 1054,
                name: "Doran's Shield".into(),
                count: 1,
            },
            ItemStackView {
                id: 2003,
                name: "Health Potion".into(),
                count: 2,
            },
        ],
        items: vec![
            ItemView {
                id: 6692,
                name: "Eclipse".into(),
            },
            ItemView {
                id: 3047,
                name: "Plated Steelcaps".into(),
            },
            ItemView {
                id: 3161,
                name: "Spear of Shojin".into(),
            },
        ],
        options: vec![
            ItemOptionView {
                id: 3156,
                name: "Maw of Malmortius".into(),
                slot: 4,
                games: 8,
                win_pct: None,
            },
            ItemOptionView {
                id: 6695,
                name: "Serpent's Fang".into(),
                slot: 5,
                games: 7,
                win_pct: None,
            },
            ItemOptionView {
                id: 3071,
                name: "Black Cleaver".into(),
                slot: 5,
                games: 6,
                win_pct: None,
            },
        ],
        games: 100,
        core_games: 80,
        core_len: 3,
        core_win_pct: Some(53.0),
        stale: false,
        updated_at: None,
        skill_priority: None,
        skill_order: None,
        suggestion: None,
        buy_first: Vec::new(),
        boots_after: None,
    }
}

fn block_labels(body: &Value) -> Vec<&str> {
    body["blocks"]
        .as_array()
        .unwrap()
        .iter()
        .map(|block| block["type"].as_str().unwrap())
        .collect()
}

fn block_ids(block: &Value) -> Vec<&str> {
    block["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap())
        .collect()
}

#[test]
fn preset_item_set_keeps_the_requested_block_order_and_starter_stacks() {
    let (title, body) = preset_item_set_body(799, "Ambessa", &sample_build()).unwrap();
    assert!(title.starts_with("Swapper: Ambessa"));
    let blocks = body["blocks"].as_array().unwrap();
    assert_eq!(
        block_labels(&body),
        ["Starter Items", "Core + Popular Picks", "Alternatives"]
    );
    assert_eq!(blocks[0]["items"][1]["id"], "2003");
    assert_eq!(blocks[0]["items"][1]["count"], 2);
    assert_eq!(block_ids(&blocks[1]), ["6692", "3047", "3161"]);
    // One situational block, highest-support first, never one row per purpose.
    assert_eq!(block_ids(&blocks[2]), ["3156", "6695", "3071"]);
}

#[test]
fn a_build_without_an_observed_core_is_not_called_one() {
    let mut build = sample_build();
    build.core_len = 0;
    let (_, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    assert_eq!(body["blocks"][1]["type"], "Popular Picks");
}

#[test]
fn a_build_without_alternatives_has_no_empty_block() {
    let mut build = sample_build();
    build.options.clear();
    let (_, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    assert_eq!(body["blocks"].as_array().unwrap().len(), 2);
}

#[test]
fn appending_keeps_the_players_sets_and_account() {
    let existing = json!({
        "accountId": 42,
        "timestamp": 0,
        "itemSets": [{ "title": "Mine", "uid": "a" }]
    });
    let added = json!({ "title": "Swapper: Ahri", "uid": "b" });

    let updated = with_item_set_appended(existing, added, 1_700_000_000_000);

    assert_eq!(updated["accountId"], 42);
    assert_eq!(updated["timestamp"], 1_700_000_000_000_i64);
    let titles: Vec<&str> = updated["itemSets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| set["title"].as_str().unwrap())
        .collect();
    assert_eq!(titles, ["Mine", "Swapper: Ahri"]);
}

#[test]
fn the_title_is_only_the_champion_and_the_max_order_names_the_first_block() {
    let mut build = sample_build();
    build.skill_priority = Some("wqe".into());
    let (title, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    assert_eq!(title, "Swapper: Ambessa");
    assert_eq!(body["blocks"][0]["type"], "Starter Items · Max W > Q > E");
    assert_eq!(body["blocks"][1]["type"], "Core + Popular Picks");
    // Without starters, Buy first becomes the first block and carries the max order.
    build.starters.clear();
    build.buy_first = vec![ItemView { id: 1037, name: "Pickaxe".into() }];
    let (_, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    assert_eq!(body["blocks"][0]["type"], "Buy first · Max W > Q > E");
    assert_eq!(body["blocks"][1]["type"], "Core + Popular Picks");
    // Without starters or Buy first, the label moves to the build block.
    build.buy_first.clear();
    let (_, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    assert_eq!(body["blocks"][0]["type"], "Core + Popular Picks · Max W > Q > E");
    assert_eq!(build_label(None), None);
}

#[test]
fn a_new_import_replaces_the_previous_swapper_set() {
    let existing = json!({
        "itemSets": [
            { "title": "Swapper: Ahri · Recommended build", "uid": "old" },
            { "title": "Mine", "uid": "a" }
        ]
    });
    let updated = with_item_set_appended(
        existing,
        json!({ "title": "Swapper: Lux · Recommended build", "uid": "new" }),
        1,
    );
    let uids: Vec<&str> = updated["itemSets"]
        .as_array()
        .unwrap()
        .iter()
        .map(|set| set["uid"].as_str().unwrap())
        .collect();
    assert_eq!(uids, ["a", "new"]);
}

#[test]
fn cleanup_removes_only_swapper_sets() {
    let existing = json!({
        "accountId": 42,
        "itemSets": [
            { "title": "Swapper: Ahri · Recommended build" },
            { "title": "My Swapper build" }
        ]
    });
    let cleaned = without_swapper_item_sets(existing, 5).expect("a Swapper set was removed");
    assert_eq!(cleaned["accountId"], 42);
    assert_eq!(cleaned["itemSets"].as_array().unwrap().len(), 1);
    assert_eq!(cleaned["itemSets"][0]["title"], "My Swapper build");
}

#[test]
fn cleanup_without_swapper_sets_writes_nothing() {
    let existing = json!({ "itemSets": [{ "title": "Mine" }] });
    assert!(without_swapper_item_sets(existing, 5).is_none());
}

#[test]
fn appending_to_an_account_without_sets_starts_the_list() {
    let updated = with_item_set_appended(json!({ "accountId": 7 }), json!({ "uid": "b" }), 1);
    assert_eq!(updated["itemSets"].as_array().unwrap().len(), 1);
}

#[test]
fn malformed_preset_build_is_rejected_before_import() {
    let mut build = sample_build();
    build.items.clear();
    assert!(preset_item_set_body(799, "Ambessa", &build).is_err());
    build.items = vec![ItemView { id: 0, name: "Invalid".to_string() }];
    assert!(preset_item_set_body(799, "Ambessa", &build).is_err());
}

#[test]
fn options_are_limited_and_balanced_across_later_slots() {
    let mut build = sample_build();
    build.options = [4u8, 5, 6]
        .into_iter()
        .flat_map(|slot| {
            (0..4).map(move |index| ItemOptionView {
                id: 4000 + slot as i64 * 10 + index,
                name: format!("Other item {}", slot as i64 * 10 + index),
                slot,
                games: 100 - index as u64,
                win_pct: None,
            })
        })
        .collect();
    let (_, body) = preset_item_set_body(799, "Ambessa", &build).unwrap();
    let blocks = body["blocks"].as_array().unwrap();
    let options = blocks
        .iter()
        .find(|block| block["type"] == "Alternatives")
        .unwrap();
    assert_eq!(
        block_ids(options),
        ["4040", "4050", "4060", "4041", "4051", "4061", "4042"]
    );

    build.options.resize(MAX_OPTION_CANDIDATES + 1, build.options[0].clone());
    assert!(preset_item_set_body(799, "Ambessa", &build).is_err());
}

#[test]
fn suggestion_block_follows_build_block_and_alternatives_go_to_alternatives_block() {
    let mut build = sample_build();
    build.options.clear();
    build.suggestion = Some(BuildSuggestionView {
        items: vec![
            ItemView { id: 6692, name: "Eclipse dup".into() },
            ItemView { id: 3026, name: "Guardian Angel".into() },
            ItemView { id: 3110, name: "Frozen Heart".into() },
        ],
        alternatives: vec![
            ItemView { id: 3026, name: "Guardian Angel dup".into() },
            ItemView { id: 3156, name: "Maw of Malmortius".into() },
            ItemView { id: 3065, name: "Spirit Visage".into() },
        ],
        similar_games: 6,
    });

    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    let blocks = body["blocks"].as_array().unwrap();
    assert_eq!(
        block_labels(&body),
        ["Starter Items", "Core + Popular Picks", "Suggested next", "Alternatives"]
    );
    assert_eq!(block_ids(&blocks[2]), ["3026", "3110"]);
    assert_eq!(block_ids(&blocks[3]), ["3156", "3065"]);
}

#[test]
fn malformed_suggestion_ids_and_lengths_are_rejected() {
    let mut build = sample_build();
    build.suggestion = Some(BuildSuggestionView {
        items: vec![ItemView { id: 0, name: "Bad".into() }],
        alternatives: vec![],
        similar_games: 0,
    });
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());

    build.suggestion = Some(BuildSuggestionView {
        items: vec![ItemView { id: 3026, name: "GA".into() }],
        alternatives: vec![ItemView { id: -5, name: "Neg".into() }],
        similar_games: 0,
    });
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());

    build.suggestion = Some(BuildSuggestionView {
        items: (1..=8).map(|i| ItemView { id: 4000 + i, name: format!("Item {i}") }).collect(),
        alternatives: vec![],
        similar_games: 0,
    });
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());

    build.suggestion = Some(BuildSuggestionView {
        items: vec![ItemView { id: 3026, name: "GA".into() }],
        alternatives: (1..=8).map(|i| ItemView { id: 5000 + i, name: format!("Alt {i}") }).collect(),
        similar_games: 0,
    });
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());
}

#[test]
fn trinkets_are_dropped_from_every_block_and_empty_starter_or_build_handled() {
    let mut build = sample_build();
    build.starters.push(ItemStackView { id: 3340, name: "Stealth Ward".into(), count: 1 });
    build.buy_first = vec![
        ItemView { id: 1037, name: "Pickaxe".into() },
        ItemView { id: 3364, name: "Oracle Lens".into() },
        ItemView { id: 1037, name: "Pickaxe dup".into() },
        ItemView { id: 3067, name: "Kindlegem".into() },
    ];
    build.items.push(ItemView { id: 3363, name: "Farsight".into() });
    build.options.push(ItemOptionView { id: 3330, name: "Scarecrow".into(), slot: 4, games: 99, win_pct: None });
    build.suggestion = Some(BuildSuggestionView {
        items: vec![
            ItemView { id: 3340, name: "Stealth Ward".into() },
            ItemView { id: 3026, name: "Guardian Angel".into() },
        ],
        alternatives: vec![
            ItemView { id: 3364, name: "Oracle Lens".into() },
            ItemView { id: 3065, name: "Spirit Visage".into() },
        ],
        similar_games: 5,
    });

    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    let blocks = body["blocks"].as_array().unwrap();
    assert_eq!(
        block_labels(&body),
        ["Starter Items", "Buy first", "Core + Popular Picks", "Suggested next", "Alternatives"]
    );
    assert_eq!(block_ids(&blocks[0]), ["1054", "2003"]);
    assert_eq!(block_ids(&blocks[1]), ["1037", "3067"]);
    assert_eq!(block_ids(&blocks[2]), ["6692", "3047", "3161"]);
    assert_eq!(block_ids(&blocks[3]), ["3026"]);
    assert_eq!(block_ids(&blocks[4]), ["3156", "6695", "3071", "3065"]);

    // Starters containing only a trinket omit the starter block and pass max order to Buy first.
    build.starters = vec![ItemStackView { id: 3340, name: "Stealth Ward".into(), count: 1 }];
    build.skill_priority = Some("qwe".into());
    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    assert_eq!(block_labels(&body)[0], "Buy first · Max Q > W > E");

    // A build whose items are all trinkets is rejected after filtering.
    build.items = vec![ItemView { id: 3340, name: "Stealth Ward".into() }];
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());
}

#[test]
fn boots_are_placed_after_boots_after_items_with_rest_order_kept_and_clamped() {
    // Jarvan IV example: Cleaver, Death's Dance, Endless Hunger, Guardian Angel + Steelcaps with boots_after = 2.
    let mut build = sample_build();
    build.options.clear();
    build.items = vec![
        ItemView { id: 3071, name: "Black Cleaver".into() },
        ItemView { id: 6333, name: "Death's Dance".into() },
        ItemView { id: 2517, name: "Endless Hunger".into() },
        ItemView { id: 3026, name: "Guardian Angel".into() },
        ItemView { id: 3047, name: "Plated Steelcaps".into() },
    ];
    build.boots_after = Some(2);
    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    assert_eq!(
        block_ids(&body["blocks"][1]),
        ["3071", "6333", "3047", "2517", "3026"]
    );

    // Clamped when boots_after exceeds non-boot item count: never panics.
    build.boots_after = Some(99);
    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    assert_eq!(
        block_ids(&body["blocks"][1]),
        ["3071", "6333", "2517", "3026", "3047"]
    );

    // boots_after = 0 puts boots first; multiple boots stay together.
    build.items.insert(0, ItemView { id: 3111, name: "Mercury's Treads".into() });
    build.boots_after = Some(1);
    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    assert_eq!(
        block_ids(&body["blocks"][1]),
        ["3071", "3111", "3047", "6333", "2517", "3026"]
    );

    // Without boots_after, original order is unchanged.
    build.boots_after = None;
    let (_, body) = preset_item_set_body(59, "Jarvan IV", &build).unwrap();
    assert_eq!(
        block_ids(&body["blocks"][1]),
        ["3111", "3071", "6333", "2517", "3026", "3047"]
    );
}

#[test]
fn malformed_buy_first_ids_and_lengths_are_rejected() {
    let mut build = sample_build();
    build.buy_first = vec![ItemView { id: 0, name: "Zero".into() }];
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());

    build.buy_first = vec![ItemView { id: -1, name: "Neg".into() }];
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());

    build.buy_first = (1..=9)
        .map(|i| ItemView { id: 1000 + i, name: format!("Comp {i}") })
        .collect();
    assert!(preset_item_set_body(59, "Jarvan IV", &build).is_err());
}
