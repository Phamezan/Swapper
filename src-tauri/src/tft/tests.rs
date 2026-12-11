use super::{
    cache::{self, Cache},
    parse, Source,
};
use serde_json::json;

#[test]
fn academy_comps_keep_valid_units_and_tips() {
    let data = json!({"guides": [{
        "set": 19, "title": "Vayne Graves", "compSlug": "set-19-vayne-graves", "tier": "A",
        "style": "4-Cost Fast 8", "difficulty": "MEDIUM", "mainChampion": {"apiName": "DA_Vayne19"},
        "finalComp": [null, {"apiName": "DA_Vayne19", "boardIndex": 27, "stars": 2, "items": ["DA_LastWhisper", null]}],
        "earlyComp": [{"apiName": "DA_Gnar19"}], "carousel": [{"apiName": "DA_Component_BFSword"}],
        "augments": [{"apiName": "DA_CheatCode", "disabled": false}, {"apiName": "Disabled", "disabled": true}],
        "altBuilds": [{"apiName": "DA_Vayne19", "items": ["DA_LastWhisper", "nope space"]}],
        "tips": [false, {"stage": "Stage 2", "tip": " Play a strong opener.\n\nSave gold. "}]
    }, {"unknown": true}]});
    let comps = parse::academy_comps(&data, None).unwrap();
    assert_eq!(comps.len(), 1);
    let comp = &comps[0];
    assert_eq!(comp.id, "tftacademy:set-19-vayne-graves");
    assert_eq!(comp.source, Source::TftAcademy);
    assert_eq!(comp.units[0].stars, Some(2));
    assert_eq!(comp.units[0].board_index, Some(27));
    assert_eq!(comp.units[0].items, ["DA_LastWhisper"]);
    assert_eq!(comp.augments, ["DA_CheatCode"]);
    assert_eq!(comp.stage_tips[0].stage, "Stage 2");
    assert_eq!(comp.stage_tips[0].tip, " Play a strong opener.\n\nSave gold. ");
    assert_eq!(comp.style.as_deref(), Some("4-Cost Fast 8"));
    assert_eq!(comp.difficulty.as_deref(), Some("MEDIUM"));
    assert_eq!(comp.main_champion.as_deref(), Some("DA_Vayne19"));
    assert_eq!(comp.early_units[0].api_name, "DA_Gnar19");
    assert_eq!(comp.carousel, ["DA_Component_BFSword"]);
    assert_eq!(comp.alt_builds[0].api_name, "DA_Vayne19");
    assert_eq!(comp.alt_builds[0].items, ["DA_LastWhisper"]);
}

#[test]
fn meta_level_boards_use_final_level_share_and_mark_additions() {
    let detail = json!({"results": {
        "final_levels": [
            {"level": "8", "count": 100, "avg": 4.5},
            {"level": "9", "count": 300, "avg": 3.2},
            {"level": 10, "count": 100, "avg": 2.1}
        ],
        "options": {
            "8": [{"units_list": "DA_A&DA_B", "avg": 4.4, "count": 80}],
            "9": [
                {"units_list": "DA_A&DA_B&DA_C", "avg": 3.9, "count": 10},
                {"units_list": "DA_A&DA_B&DA_D", "avg": 3.0, "count": 50}
            ],
            "10": [{"units_list": "bad id&DA_A&DA_B&DA_D&DA_E", "avg": 2.0, "count": 5}],
            "7": [{"units_list": "DA_A", "avg": 6.0, "count": 9}]
        }
    }});
    let boards = parse::meta_level_boards(&detail);
    assert_eq!(boards.len(), 3);
    assert_eq!(boards[0].level, 8);
    assert!(boards[0].added.is_empty());
    assert!((boards[0].share - 0.2).abs() < 0.001);
    assert_eq!(boards[1].units, ["DA_A", "DA_B", "DA_D"]);
    assert_eq!(boards[1].added, ["DA_D"]);
    assert!((boards[1].avg - 3.0).abs() < 0.001);
    assert!((boards[1].share - 0.6).abs() < 0.001);
    assert_eq!(boards[2].units, ["DA_A", "DA_B", "DA_D", "DA_E"]);
    assert_eq!(boards[2].added, ["DA_D", "DA_E"]);
    assert!(parse::meta_level_boards(&json!({"results": {}})).is_empty());
    let curve = parse::meta_level_curve(&json!({"results": {"levels": [
        {"stage": "2", "round": "1", "count": 10, "level": 4},
        {"stage": "2", "round": "1", "count": 40, "level": 4},
        {"stage": "2", "round": "5", "count": 80, "level": 5},
        {"stage": "3", "round": "2", "count": 70, "level": 6},
        {"stage": "4", "round": "2", "count": 90, "level": 8},
        {"stage": "5", "round": "1", "count": 20, "level": 9},
        {"stage": "", "round": "", "count": 5, "level": 4}
    ]}}));
    assert_eq!(curve.iter().map(|step| step.label.as_str()).collect::<Vec<_>>(), ["2-1", "2-5", "3-2", "4-2", "5-1"]);
    assert!(curve.iter().any(|step| step.roll && step.level == 8));
    assert!(!curve.iter().any(|step| step.level == 9 && step.roll));
}

#[test]
fn best_meta_cluster_requires_the_same_carry_and_most_of_the_board() {
    let comp = |id: &str, main: &str, units: &[&str]| super::model::Comp {
        id: format!("metatft:{id}"),
        name: id.into(),
        tier: None,
        source: Source::MetaTft,
        source_url: String::new(),
        set: Some(19),
        units: units.iter().map(|name| super::model::Unit {
            api_name: (*name).into(), stars: None, items: Vec::new(), board_index: None,
        }).collect(),
        traits: Vec::new(),
        augments: Vec::new(),
        stage_tips: Vec::new(),
        style: None,
        difficulty: None,
        main_champion: Some(main.into()),
        early_units: Vec::new(),
        carousel: Vec::new(),
        alt_builds: Vec::new(),
    };
    let comps = vec![
        comp("1", "DA_Vayne19", &["DA_Vayne19", "DA_Graves19", "DA_Zac19", "DA_Leona19"]),
        comp("2", "DA_Vayne19", &["DA_Vayne19", "DA_Other19"]),
        comp("3", "DA_Kayle19", &["DA_Vayne19", "DA_Graves19", "DA_Zac19", "DA_Leona19"]),
    ];
    let units = ["DA_Vayne19", "DA_Graves19", "DA_Zac19", "DA_Leona19", "DA_Yone19"];
    assert_eq!(parse::best_meta_cluster(Some("DA_Vayne19"), &units, &comps), Some("1"));
    assert_eq!(parse::best_meta_cluster(Some("DA_Missing19"), &units, &comps), None);
}

#[test]
fn meta_comps_join_builds_and_parse_trait_levels() {
    let data = json!({"tft_set": "TFTSet19", "cluster_id": 430, "results": {"data": {"cluster_details": {
        "430000": {"name": [{"name": "DA_Thresh19", "type": "unit"}], "levelling": "Fast 8",
            "units_string": "DA_Thresh19, DA_Vayne19", "traits_string": "DA_Jazz19_2",
            "stars": ["DA_Vayne19"], "overall": {"avg": 4.21},
            "builds": [{"unit": "DA_Thresh19", "buildName": ["DA_Crownguard"]}]},
        "430001": {}
    }}}});
    let augments = json!({"tft_set": "TFTSet19", "cluster_id": 430, "results": {
        "430000": {"augments": [{"id": "DA_FlowingTears", "tier": "S"}]}
    }});
    let comps = parse::meta_comps(&data, Some(&augments), None).unwrap();
    assert_eq!(comps.len(), 1);
    let comp = &comps[0];
    assert_eq!(comp.id, "metatft:430000");
    assert_eq!(comp.tier.as_deref(), Some("S"));
    assert_eq!(comp.units[0].items, ["DA_Crownguard"]);
    assert_eq!(comp.units[0].board_index, None);
    assert_eq!(comp.main_champion.as_deref(), Some("DA_Thresh19"));
    assert_eq!(comp.style.as_deref(), Some("Fast 8"));
    assert_eq!(comp.units[1].stars, Some(3));
    assert_eq!(comp.traits[0].api_name, "DA_Jazz19");
    assert_eq!(comp.traits[0].level, 2);
    assert_eq!(comp.augments, ["DA_FlowingTears"]);
}

#[test]
fn meta_cell_flip_matches_metatft_board_layout() {
    // Verified against MetaTFT cluster 430008 (Swiftstriker Kayle) screenshot 10.
    let expected = [
        ("cell_22", Some(0)),  // Olaf: front-left
        ("cell_23", Some(1)),  // Galio
        ("cell_24", Some(2)),  // Swain
        ("cell_25", Some(3)),  // Yorick
        ("cell_26", Some(4)),  // Locke
        ("cell_28", Some(6)),  // front-right
        ("cell_15", Some(7)),  // row 1 left
        ("cell_21", Some(13)), // row 1 right
        ("cell_8", Some(14)),  // row 2 left
        ("cell_14", Some(20)), // Smeech: row 2 right
        ("cell_1", Some(21)),  // Kayle: back-left
        ("cell_2", Some(22)),  // Mel
        ("cell_7", Some(27)),  // Bard: back-right
        ("cell_0", None),
        ("cell_29", None),
        ("bad", None),
    ];
    for (cell, want) in expected {
        assert_eq!(parse::meta_cell_to_board_index(cell), want, "cell={cell}");
    }
}

#[test]
fn meta_positions_map_cells_and_resolve_collisions_by_carry_priority() {
    let unit = |name: &str, items: &[&str]| super::model::Unit {
        api_name: name.into(),
        stars: Some(2),
        items: items.iter().map(|s| (*s).into()).collect(),
        board_index: None,
    };
    let units = vec![
        unit("DA_Bard19", &[]),
        unit("DA_Kayle19", &["DA_GuinsoosRageblade"]),
        unit("DA_Yorick19", &["DA_GargoyleStoneplate"]),
        unit("DA_Smeech19", &[]),
    ];
    // Kayle and Bard both prefer cell_1, but Kayle is first in builds so Kayle gets cell_1 (21)
    // and Bard falls back to cell_7 (27). Positions are intentionally out of count order.
    let detail = json!({"results": {
        "builds": [{"unit": "DA_Kayle19"}, {"unit": "DA_Yorick19"}],
        "positioning": {"units": {
            "DA_Kayle19": {"positions": [{"cell": "cell_7", "count": 50}, {"cell": "cell_1", "count": 200}]},
            "DA_Bard19": {"positions": [{"cell": "cell_1", "count": 100}, {"cell": "cell_7", "count": 80}]},
            "DA_Yorick19": {"positions": [{"cell": "cell_25", "count": 160}]},
            "DA_Smeech19": {"positions": [{"cell": "cell_14", "count": 17}]}
        }}
    }});
    let placed = parse::meta_positions(&detail, &units, None);
    assert_eq!(placed.get("DA_Kayle19"), Some(&21));
    assert_eq!(placed.get("DA_Bard19"), Some(&27));
    assert_eq!(placed.get("DA_Yorick19"), Some(&3));
    assert_eq!(placed.get("DA_Smeech19"), Some(&20));
    // Missing positioning never fabricates cells.
    assert!(parse::meta_positions(&json!({"results": {}}), &units, None).is_empty());
}

#[tokio::test]
async fn meta_positions_cache_respects_ttl_and_serves_stale_on_error() {
    let path = std::env::temp_dir().join(format!("swapper-tft-pos-{}", uuid::Uuid::new_v4()));
    let units = vec![super::model::Unit {
        api_name: "DA_Kayle19".into(),
        stars: Some(2),
        items: vec![],
        board_index: None,
    }];
    let detail = json!({"results": {"positioning": {"units": {
        "DA_Kayle19": {"positions": [{"cell": "cell_1", "count": 100}]}
    }}}});
    let first = super::load_meta_positions(
        &path,
        430,
        vec![("430008".into(), units.clone())],
        None,
        100,
        |_, _| {
            let detail = detail.clone();
            async move { Ok(detail) }
        },
    )
    .await
    .unwrap();
    assert_eq!(first["metatft:430008"]["DA_Kayle19"], 21);

    // Within TTL: never hits network.
    let cached = super::load_meta_positions(
        &path,
        430,
        vec![("430008".into(), units.clone())],
        None,
        100 + cache::TTL - 1,
        |_, _| async { panic!("fresh positions cache fetched again") },
    )
    .await
    .unwrap();
    assert_eq!(cached["metatft:430008"]["DA_Kayle19"], 21);

    // Past TTL with network error: serves stale entry.
    let stale = super::load_meta_positions(
        &path,
        430,
        vec![("430008".into(), units)],
        None,
        100 + cache::TTL,
        |_, _| async { Err("offline".into()) },
    )
    .await
    .unwrap();
    assert_eq!(stale["metatft:430008"]["DA_Kayle19"], 21);

    std::fs::remove_file(path.join("metatft-positions.json")).unwrap();
    std::fs::remove_dir(path).unwrap();
}

#[test]
fn ratings_skip_all_legend_rows_before_caching() {
    let meta = json!({"content": {"content": {"tierList": [{"label": "S", "content": [
        {"id": "TFT9_Legend_Augment_Gold", "type": "augment", "avg": 3.1, "winRate": 0.9},
        {"id": "DA_Unknown", "type": "augment", "rarity": " Legend ", "avg": 3.2},
        {"id": "DA_KnownLegend", "type": "augment", "avg": 3.3},
        {"id": "DA_CheatCode", "type": "augment"}
    ]}]}}});
    let ratings = parse::meta_ratings(&meta, Some(&["da_knownlegend".into()].into())).unwrap();
    assert_eq!(ratings.len(), 1);
    assert_eq!(ratings[0].augment_api_name, "DA_CheatCode");
    assert_eq!(ratings[0].tier.as_deref(), Some("S"));
    assert_eq!(ratings[0].avg_placement, None);
    assert!(!serde_json::to_string(&ratings).unwrap().contains("Legend"));
}

#[test]
fn academy_tiers_use_overall_augments_and_latest_item_groups() {
    let augments = json!({"augments_tierlists": [
        {"stage": "2-1", "augmenttier": 1, "tier": {"A": ["DA_CheatCode"]}},
        {"stage": "All", "augmenttier": 1, "tier": {"S": ["DA_CheatCode", "TFT9_Legend_Augment_Silver"]}},
        {"stage": "All", "augmenttier": "Legend", "tier": {"A": ["DA_Unknown"]}}
    ]});
    let ratings = parse::academy_ratings(&augments, None).unwrap();
    assert_eq!(ratings.len(), 1);
    assert_eq!(ratings[0].tier.as_deref(), Some("S"));
    let items = json!({"items_tierlists": [
        {"type": "ornns", "updated": "2026-12-01", "tier": {"S": ["Old"]}},
        {"type": "ornns", "updated": "2026-12-09", "tier": {"A": ["DA_Artifact_GoldCollector"]}}
    ]});
    let items = parse::academy_items(&items).unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0].item_api_name, "DA_Artifact_GoldCollector");
}

#[tokio::test]
async fn cache_checks_ttl_and_serves_stale_on_network_failure() {
    let path = std::env::temp_dir().join(format!("swapper-tft-{}", uuid::Uuid::new_v4()));
    let cache = Cache::new("test.json");
    let offline = || async { Err::<u32, _>("offline".to_owned()) };
    assert!(cache
        .load(&path, false, 100, offline())
        .await
        .unwrap_err()
        .contains("offline"));

    cache
        .load(&path, false, 100, async { Ok(7u32) })
        .await
        .unwrap();
    let never_fetch = async { panic!("fresh cache fetched again") };
    assert_eq!(
        cache
            .load::<u32>(&path, false, 100 + cache::TTL - 1, never_fetch)
            .await
            .unwrap(),
        7
    );
    let mut fetched = false;
    let expired = cache
        .load_entry(&path, false, 100 + cache::TTL, async {
            fetched = true;
            offline().await
        })
        .await
        .unwrap();
    assert!(fetched);
    assert_eq!(expired.data, 7);
    assert_eq!(expired.fetched_at, 100);
    assert!(expired.stale);
    assert!(cache.load(&path, true, 101, offline()).await.is_err());
    assert_eq!(
        cache
            .load(&path, true, 101, async { Ok(8u32) })
            .await
            .unwrap(),
        8
    );
    assert_eq!(cache.load(&path, false, 102, offline()).await.unwrap(), 8);
    std::fs::remove_file(path.join("test.json")).unwrap();
    std::fs::remove_dir(path).unwrap();
}

#[test]
fn academy_assets_supply_trait_breakpoints_and_handbook_ids() {
    let champions = json!({"champions": [{
        "apiName": "DA_Vayne19", "name": "Vayne", "set": 19, "cost": 4, "traitContributions": {"DA_Jazz19": 1},
        "role": "Attack Marksman", "abilityName": "Darkest Hour",
        "ability": "Deal <stat type=\"ad\">175</stat> physical damage.",
        "recommendedItems": ["DA_Jazz19_Emblem"],
        "unlockCondition": "Field 3 Jazz.",
        "stats": {"hp": 850, "ad": 62, "ar": 40, "mr": 40, "as": 0.8, "mana": 50, "manaStart": 0, "range": 5}
    }]});
    let items = json!({"items": [{"apiName": "DA_Jazz19_Emblem", "name": "Jazz Emblem", "trait": "DA_Jazz19", "description": "The holder gains Jazz."}]});
    let augments = json!({"augments": [
        {"apiName": "DA_FlowingTears", "name": "Flowing Tears", "tier": 1, "description": "Gain a Tear."},
        {"apiName": "DA_LegendExample", "name": "Legend Example", "tier": 1, "rarity": "Legend"}
    ]});
    let wisps = json!({"wisps": [{"apiName": "DA_MoonlightRitual18", "name": "Moonlight Ritual"}]});
    let traits =
        json!({"traits": [{"apiName": "DA_Jazz19", "name": "Jazz", "description": "Gain bonuses for active traits.", "breakpoints": [2, 4], "colors": [1, 5]}]});
    let set = parse::academy_set(&champions).unwrap();
    let catalog = parse::catalog(set, &champions, &items, &augments, &wisps, &traits).unwrap();
    let augment = &catalog.assets.augments["DA_FlowingTears"];
    assert_eq!(augment.description.as_deref(), Some("Gain a Tear."));
    assert_eq!(catalog.assets.items["DA_Jazz19_Emblem"].description.as_deref(), Some("The holder gains Jazz."));
    assert_eq!(catalog.assets.traits["DA_Jazz19"].description.as_deref(), Some("Gain bonuses for active traits."));
    assert_eq!(augment.tier, Some(1));
    assert_eq!(catalog.assets.champion_costs["DA_Vayne19"], 4);
    let card = &catalog.assets.champion_cards["DA_Vayne19"];
    assert_eq!(card.mana, Some(50));
    assert_eq!(card.mana_start, Some(0));
    assert_eq!(card.unlock.as_deref(), Some("Field 3 Jazz."));
    assert_eq!(card.recommended, ["DA_Jazz19_Emblem"]);
    assert_eq!(
        card.ability_icon.as_deref(),
        Some("https://assets.tftacademy.com/champions/champion_abilities/DA_Vayne19.webp")
    );
    let stats = card.stats.as_ref().unwrap();
    assert_eq!(stats.hp, Some(850.0));
    assert_eq!(stats.ad, Some(62.0));
    assert_eq!(stats.armor, Some(40.0));
    assert_eq!(stats.mr, Some(40.0));
    assert_eq!(stats.attack_speed, Some(0.8));
    assert_eq!(stats.range, Some(5));
    assert_eq!(catalog.assets.trait_colors["DA_Jazz19"], [1, 5]);
    assert_eq!(
        catalog.assets.champions["DA_Vayne19"].icon_url.as_deref(),
        Some("https://assets.tftacademy.com/champions/champion_icons/DA_Vayne19.webp")
    );
    let guide = json!({"guides": [{
        "set": 19, "title": "Jazz", "compSlug": "set-19-jazz",
        "finalComp": [{"apiName": "DA_Vayne19"}, {"apiName": "DA_Graves19", "items": ["DA_Jazz19_Emblem"]}]
    }]});
    let comps = parse::academy_comps(&guide, Some(&catalog)).unwrap();
    assert_eq!(comps[0].traits[0].level, 1);
    let handbook = json!([{"fields": {
        "Name": "S Tier Silver Augments",
        "Augment Name (from S Tier Augments)": ["Flowing Tears", "Legend Example", "Unmatched"]
    }}]);
    let ratings = parse::handbook_ratings(&handbook, &catalog).unwrap();
    assert_eq!(ratings.len(), 1);
    assert_eq!(ratings[0].augment_api_name, "DA_FlowingTears");
    assert_eq!(ratings[0].provider, Source::TftHandbook);
}

#[test]
fn pinned_comp_round_trips_and_can_be_cleared() {
    crate::vault::with_test_data(|_| {
        assert_eq!(super::tft_pinned_comp_get().unwrap(), None);
        let id = Some("metatft:430000".to_owned());
        super::tft_pinned_comp_set(id.clone()).unwrap();
        assert_eq!(super::tft_pinned_comp_get().unwrap(), id);
        super::tft_pinned_comp_set(None).unwrap();
        assert_eq!(super::tft_pinned_comp_get().unwrap(), None);
    });
}

#[test]
#[ignore = "Checks current public provider contracts over the network."]
fn live_tft_provider_contracts() {
    crate::vault::with_test_data(|_| {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                super::tft_refresh().await.unwrap();
                assert!(!super::tft_comps(Some(Source::TftAcademy))
                    .await
                    .unwrap()
                    .is_empty());
                assert!(!super::tft_comps(Some(Source::MetaTft))
                    .await
                    .unwrap()
                    .is_empty());
                let ratings = super::tft_augment_ratings().await.unwrap();
                for provider in [Source::TftAcademy, Source::MetaTft, Source::TftHandbook] {
                    assert!(ratings.iter().any(|row| row.provider == provider));
                }
            });
    });
}
