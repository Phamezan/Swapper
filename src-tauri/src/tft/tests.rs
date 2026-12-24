use super::{
    cache::{self, Cache},
    parse, Source,
};
use serde_json::{json, Value};

fn test_champion(api: &str, name: &str, cost: u8, role: &str, traits: &[(&str, u8)]) -> Value {
    let contributions = traits
        .iter()
        .map(|(id, count)| (id.to_string(), json!(count)))
        .collect::<serde_json::Map<_, _>>();
    json!({
        "apiName": api, "name": name, "set": 19, "cost": cost, "role": role,
        "traitContributions": contributions
    })
}

fn test_item(api: &str, name: &str, trait_id: Option<&str>) -> Value {
    match trait_id {
        Some(id) => json!({"apiName": api, "name": name, "trait": id}),
        None => json!({"apiName": api, "name": name}),
    }
}

fn test_catalog() -> super::model::Catalog {
    let champions = json!({"champions": [
        test_champion("DA_Jax19", "Jax", 2, "Magic Fighter", &[("DA_Bodyguard19", 1), ("DA_EDM19", 1), ("DA_Swiftstriker19", 1)]),
        test_champion("DA_Vi19", "Vi", 3, "Attack Fighter", &[("DA_EDM19", 1), ("DA_Juggernaut19", 1)]),
        test_champion("DA_Nasus19", "Nasus", 2, "Magic Tank", &[("DA_Bodyguard19", 1), ("DA_Virtuosos19", 1)]),
        test_champion("DA_Lillia19", "Lillia", 1, "Magic Caster", &[("DA_Bodyguard19", 1), ("DA_KDA19", 1)]),
        test_champion("DA_KSante19", "K'Sante", 3, "Attack Tank", &[("DA_Bodyguard19", 1)]),
        test_champion("DA_Tibbers19", "Tibbers", 3, "Magic Tank", &[("DA_Bodyguard19", 1), ("DA_IonicSpark19", 1)]),
        test_champion("DA_Leona19", "Leona", 4, "Magic Tank", &[("DA_Bodyguard19", 1), ("DA_KDA19", 1), ("DA_Manager19", 1)]),
        test_champion("DA_Seraphine19_Indie", "Seraphine", 2, "Magic Caster", &[("DA_Indie19", 1)]),
        test_champion("DA_Zeri19", "Zeri", 5, "Attack Caster", &[("DA_Swiftstriker19", 1), ("DA_Zeri19_UniqueTrait", 1)]),
        test_champion("DA_Vayne19", "Vayne", 4, "Attack Marksman", &[("DA_DemonVision19", 1), ("DA_Trickshot19", 1)]),
        test_champion("DA_Zac19", "Zac", 4, "Magic Tank", &[("DA_Juggernaut19", 1), ("DA_OceanSong19", 1)]),
        test_champion("DA_Draven19", "Draven", 3, "Attack Caster", &[("DA_Illbeats19", 1), ("DA_Trickshot19", 1)]),
        test_champion("DA_Gnar19", "Gnar", 3, "Magic Tank", &[("DA_Pentakill19", 1), ("DA_Trickshot19", 1)]),
        test_champion("DA_Olaf19", "Olaf", 4, "Magic Fighter", &[("DA_DemonVision19", 1), ("DA_Juggernaut19", 1), ("DA_Pentakill19", 1)]),
        test_champion("DA_Braum19", "Braum", 4, "Magic Tank", &[("DA_Illbeats19", 1), ("DA_Juggernaut19", 1)]),
        test_champion("DA_Yorick19", "Yorick", 4, "Magic Fighter", &[("DA_Juggernaut19", 1), ("DA_Pentakill19", 1)]),
        test_champion("DA_Pyke19", "Pyke", 5, "Attack Assassin", &[("DA_DemonVision19", 1), ("DA_Renegade19", 1)]),
        test_champion("DA_TwistedFate19", "Twisted Fate", 5, "Magic Caster", &[("DA_Trickshot19", 1), ("DA_TwistedFate19_UniqueTrait", 1)]),
        test_champion("DA_AkaliKDA19", "Akali", 5, "Attack Assassin", &[]),
        test_champion("DA_Akali_TrueDamage19", "Akali", 5, "Magic Fighter", &[]),
        test_champion("DA_Nunu19", "Nunu & Willump", 5, "Magic Specialist", &[]),
        test_champion("DA_DrMundo19", "Dr. Mundo", 5, "Magic Tank", &[]),
        test_champion("DA_Sett19", "Sett", 1, "Magic Tank", &[]),
        test_champion("DA_Gragas19", "Gragas", 2, "Magic Fighter", &[]),
        test_champion("DA_Mel19", "Mel", 4, "Magic Caster", &[]),
        test_champion("DA_Rell19", "Rell", 5, "Magic Tank", &[]),
        test_champion("DA_Smeech19", "Smeech", 5, "Attack Assassin", &[]),
        test_champion("DA_Annie19", "Annie", 2, "Magic Caster", &[]),
        test_champion("DA_Elise19", "Elise", 1, "Magic Tank", &[]),
        test_champion("DA_Renekton19", "Renekton", 3, "Magic Tank", &[]),
        test_champion("DA_Alistar19", "Alistar", 2, "Magic Tank", &[]),
        test_champion("DA_Kennen19", "Kennen", 1, "Magic Tank", &[])
    ]});
    let items = json!({"items": [
        test_item("DA_SpearOfShojin", "Spear of Shojin", None),
        test_item("DA_BlueBuff", "Blue Buff", None),
        test_item("DA_TitansResolve", "Titan's Resolve", None),
        test_item("DA_Bloodthirster", "Bloodthirster", None),
        test_item("DA_ThiefsGloves", "Thief's Gloves", None),
        test_item("DA_WarmogsArmor", "Warmog's Armor", None),
        test_item("DA_Crownguard", "Crownguard", None),
        test_item("DA_GargoyleStoneplate", "Gargoyle Stoneplate", None),
        test_item("DA_Morellonomicon", "Morellonomicon", None),
        test_item("DA_StatikkShiv", "Statikk Shiv", None),
        test_item("DA_VoidStaff", "Void Staff", None),
        test_item("DA_VoidStaffRadiant", "Radiant Void Staff", None),
        test_item("DA_HextechGunbladeRadiant", "Radiant Hextech Gunblade", None),
        test_item("DA_StrikersFlail", "Striker's Flail", None),
        test_item("DA_LastWhisper", "Last Whisper", None),
        test_item("DA_GuinsoosRageblade", "Guinsoo's Rageblade", None),
        test_item("DA_GiantSlayer", "Giant Slayer", None),
        test_item("DA_Bodyguard19_Emblem", "Bodyguard Emblem", Some("DA_Bodyguard19"))
    ]});
    let augments = json!({"augments": [
        {"apiName": "DA_Ascension", "name": "Ascension", "tier": 2},
        {"apiName": "DA_PartialAscension", "name": "Partial Ascension", "tier": 1},
        {"apiName": "DA_CelestialBlessingII", "name": "Celestial Blessing II", "tier": 2},
        {"apiName": "DA_BoosterPackPlus", "name": "Booster Pack+", "tier": 2},
        {"apiName": "DA_BlindBoxII", "name": "Blind Box II", "tier": 2},
        {"apiName": "DA_HeroicGrabBagPlusPlus", "name": "Heroic Grab Bag++", "tier": 2}
    ]});
    let wisps = json!({"wisps": []});
    let traits = json!({"traits": [
        {"apiName": "DA_Bodyguard19", "name": "Bodyguard", "breakpoints": [2, 4, 6]},
        {"apiName": "DA_EDM19", "name": "EDM", "breakpoints": [2, 3, 4]},
        {"apiName": "DA_KDA19", "name": "K/DA", "breakpoints": [3, 5, 7]},
        {"apiName": "DA_Indie19", "name": "Indie", "breakpoints": [1]},
        {"apiName": "DA_Zeri19_UniqueTrait", "name": "Goth", "breakpoints": [1]},
        {"apiName": "DA_Swiftstriker19", "name": "Swiftstriker", "breakpoints": [2, 3, 4, 5]},
        {"apiName": "DA_Juggernaut19", "name": "Juggernaut", "breakpoints": [2, 4, 6]},
        {"apiName": "DA_Virtuosos19", "name": "Classical", "breakpoints": [2, 4, 6]},
        {"apiName": "DA_IonicSpark19", "name": "Ionic Spark", "breakpoints": [3, 5, 7, 10]},
        {"apiName": "DA_Manager19", "name": "Manager", "breakpoints": [2, 3, 4]},
        {"apiName": "DA_DemonVision19", "name": "Rock", "breakpoints": [3, 4, 5, 7]},
        {"apiName": "DA_Trickshot19", "name": "Trickshot", "breakpoints": [2, 3, 4]},
        {"apiName": "DA_Illbeats19", "name": "Illbeats", "breakpoints": [2, 3, 4]},
        {"apiName": "DA_Pentakill19", "name": "Pentakill", "breakpoints": [3, 5, 7, 7]},
        {"apiName": "DA_OceanSong19", "name": "Beach Pop", "breakpoints": [0]},
        {"apiName": "DA_Renegade19", "name": "Renegade", "breakpoints": [2, 3, 4, 5]},
        {"apiName": "DA_TwistedFate19_UniqueTrait", "name": "Tango", "breakpoints": [1]}
    ]});
    let set = parse::academy_set(&champions).unwrap();
    parse::catalog(set, &champions, &items, &augments, &wisps, &traits).unwrap()
}


#[test]
fn missing_augment_webps_use_the_preview_art_without_merging_variants() {
    let preview: Value = serde_json::from_str(include_str!("../../../src/full-app/tft/previewPatchAssets.json")).unwrap();
    let expected = &preview["19"]["augments"];
    let mut assets = super::model::AssetMap::new();
    for id in ["DA_PandorasItemsIIMinus", "DA_PandorasItemsIIPlusPlus",
               "DA_Augment19_Manager_ManagementTrackPlus", "DA_BigGrabBag"] {
        let mut asset: super::model::Asset = serde_json::from_value(expected[id].clone()).unwrap();
        asset.icon_url = Some(format!("https://assets.tftacademy.com/augments/{id}.webp"));
        assets.insert(id.into(), asset);
    }
    super::fix_augment_icons(&mut assets);
    assert_eq!(assets.len(), 4);
    for (id, asset) in assets {
        assert_eq!(asset.icon_url.as_deref(), expected[&id]["icon_url"].as_str(), "{id}");
        assert_eq!(asset.name, expected[&id]["name"]);
    }
}

#[test]
fn academy_comps_keep_valid_units_and_tips() {
    let data = json!({"guides": [{
        "set": 19, "title": "Vayne Graves", "compSlug": "set-19-vayne-graves", "tier": "A",
        "style": "4-Cost Fast 8", "difficulty": "MEDIUM", "mainChampion": {"apiName": "DA_Vayne19"},
        "finalComp": [null, {"apiName": "DA_Vayne19", "boardIndex": 27, "stars": 2, "items": ["DA_LastWhisper", null]}],
        "earlyComp": [{"apiName": "DA_Gnar19"}], "carousel": [{"apiName": "DA_Component_BFSword"}],
        "augments": [{"apiName": "DA_CheatCode", "disabled": false}, {"apiName": "Disabled", "disabled": true}],
        "altBuilds": [{"apiName": "DA_Vayne19", "items": ["DA_LastWhisper", "nope space"]}],
        "augmentsTip": " Good with econ augments. ",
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
    assert_eq!(comp.description.as_deref(), Some("Good with econ augments."));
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
        guide_carries: None,
        guide_tank: None,
        early_units: Vec::new(),
        carousel: Vec::new(),
        alt_builds: Vec::new(),
        variant_group: None,
        variant_order: None,
        description: None,
        found_at: None,
        change: None,
        itemizations: Default::default(),
        special_items: Vec::new(),
        variations: Vec::new(),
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
        "430000": {"name": [{"name": "DA_Thresh19", "type": "unit"}, {"name": "DA_Vayne19", "type": "unit"}], "levelling": "Fast 8",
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
    assert_eq!(comp.guide_carries.as_ref().unwrap(), &["DA_Thresh19", "DA_Vayne19"]);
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
        .load(&path, false, 100, async { Ok::<u32, String>(7u32) })
        .await
        .unwrap();
    let never_fetch = async { panic!("fresh cache fetched again") };
    assert_eq!(
        cache
            .load::<u32, String>(&path, false, 100 + cache::TTL - 1, never_fetch)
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
            .load(&path, true, 101, async { Ok::<u32, String>(8u32) })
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
    let items = json!({"items": [{"apiName": "DA_Jazz19_Emblem", "name": "Jazz Emblem", "trait": "DA_Jazz19", "description": "The holder gains Jazz.", "composition": ["DA_Component_Spatula", "DA_Component_BFSword"], "stats": {"ad": 10, "hp": "bad"}}]});
    let augments = json!({"augments": [
        {"apiName": "DA_FlowingTears", "name": "Flowing Tears", "tier": 1, "description": "Gain a Tear."},
        {"apiName": "DA_LegendExample", "name": "Legend Example", "tier": 1, "rarity": "Legend"}
    ]});
    let wisps = json!({"wisps": [{"apiName": "DA_MoonlightRitual18", "name": "Moonlight Ritual"}]});
    let traits =
        json!({"traits": [{"apiName": "DA_Jazz19", "name": "Jazz", "description": "Gain bonuses for active traits.", "breakpoints": [2, 4], "colors": [1, 5], "effects": ["(2) Jazz hands", 7]}]});
    let set = parse::academy_set(&champions).unwrap();
    let catalog = parse::catalog(set, &champions, &items, &augments, &wisps, &traits).unwrap();
    let augment = &catalog.assets.augments["DA_FlowingTears"];
    assert_eq!(augment.description.as_deref(), Some("Gain a Tear."));
    assert_eq!(catalog.assets.items["DA_Jazz19_Emblem"].description.as_deref(), Some("The holder gains Jazz."));
    assert_eq!(catalog.assets.traits["DA_Jazz19"].description.as_deref(), Some("Gain bonuses for active traits."));
    assert_eq!(augment.tier, Some(1));
    let item = &catalog.assets.items["DA_Jazz19_Emblem"];
    assert_eq!(item.composition, ["DA_Component_Spatula", "DA_Component_BFSword"]);
    assert_eq!(item.stats.get("ad"), Some(&10.0));
    assert_eq!(item.stats.len(), 1);
    assert_eq!(catalog.assets.traits["DA_Jazz19"].effects, ["(2) Jazz hands"]);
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
        let after_unpin = super::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire);
        assert!(super::pin_revision_explicit(after_unpin));

        // Automatic expiry on an already-unpinned state must not overwrite the explicit unpin signal.
        super::tft_pinned_comp_expire().unwrap();
        assert_eq!(super::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire), after_unpin);

        // Automatic expiry on a pinned comp clears it with explicit=false.
        super::tft_pinned_comp_set(id).unwrap();
        super::tft_pinned_comp_expire().unwrap();
        assert_eq!(super::tft_pinned_comp_get().unwrap(), None);
        assert!(!super::pin_revision_explicit(
            super::PIN_REVISION.load(std::sync::atomic::Ordering::Acquire)
        ));
    });
}

fn casita_list_state() -> Value {
    json!({"casita-composition-page-v1": {
        "setId": 19,
        "patchVersion": "19.1c",
        "tiers": [
            ["S", [
                {
                    "slug": "edm-jax", "name": "JAXD", "variantGroupId": "group-jax", "variantOrder": 0,
                    "mainChampion": {"apiName": "SET19_jax", "displayName": "Jax"},
                    "mainChampionItems": ["TFT_Item_SpearOfShojin", "TFT_Item_BlueBuff"],
                    "mainChampionAugments": ["SET19_augment-partial-ascension"],
                    "searchUnits": [
                        "SET19_vi", "Vi", "SET19_nasus", "Nasus", "SET19_lillia", "Lillia",
                        "SET19_ksante", "K'Sante", "SET19_tibbers", "Tibbers", "SET19_leona", "Leona",
                        "SET19_seraphine", "Seraphine", "SET19_zeri", "Zeri"
                    ],
                    "unitCount": 9,
                    "augments": ["SET19_augment-ascension", "SET19_augment-partial-ascension", "SET19_augment-booster-pack-plus"],
                    "playstyle": "2-Cost Reroll", "difficulty": "easy"
                },
                {
                    "slug": "edm-jax-alt", "name": "JAXD Alt", "variantGroupId": "group-jax", "variantOrder": 1,
                    "mainChampion": {"apiName": "SET19_jax", "displayName": "Jax"},
                    "searchUnits": ["SET19_vi", "Vi", "SET19_nasus", "Nasus", "SET19_ksante", "K'Sante"],
                    "unitCount": 3,
                    "augments": [],
                    "playstyle": "2-Cost Reroll", "difficulty": "medium"
                }
            ]],
            ["A", [{
                "slug": "jugg-vayne", "name": "Jugg Vayne",
                "mainChampion": {"apiName": "SET19_vayne", "displayName": "Vayne"},
                "searchUnits": ["SET19_zac", "Zac", "SET19_missing", "Missing Unit", "SET19_draven", "Draven"],
                "unitCount": 4, "augments": [], "playstyle": "4-Cost Fast 8"
            }]],
            ["X", [{
                "slug": "akali-crown", "name": "Akali Crown",
                "mainChampion": {"apiName": "SET19_akali-kda", "displayName": "Akali (K/DA)"},
                "searchUnits": [], "unitCount": 1, "augments": []
            }]]
        ]
    }})
}

fn casita_detail_state() -> Value {
    json!({"casita-composition-page-v1": {
        "setId": 19,
        "selectedGuideMetadata": {"traits": [
            {"traitId": "SET19_trait-bodyguard", "name": "Bodyguard", "count": 6, "breakpoints": [2, 4, 6], "isActive": true},
            {"traitId": "SET19_trait-kda", "name": "K/DA", "count": 5, "breakpoints": [3, 5, 7], "isActive": true},
            {"traitId": "SET19_trait-indie", "name": "Indie", "count": 2, "breakpoints": [1], "isActive": true},
            {"traitId": "SET19_trait-goth", "name": "Goth", "count": 1, "breakpoints": [1], "isActive": true}
        ]},
        "tiers": [["S", [{
            "slug": "edm-jax", "name": "JAXD", "variantGroupId": "group-jax", "variantOrder": 0,
            "mainChampion": {"apiName": "SET19_jax", "displayName": "Jax"},
            "playstyle": "2-Cost Reroll", "difficulty": "easy",
            "champions": [
                {"apiName": "SET19_jax", "items": ["TFT_Item_TitansResolve", "TFT_Item_Bloodthirster"], "stars": 3, "boardIndex": 7},
                {"apiName": "SET19_vi", "items": ["TFT_Item_ThiefsGloves"], "stars": 2, "boardIndex": 3},
                {"apiName": "SET19_nasus", "items": ["TFT_Item_WarmogsArmor", "TFT_Item_GargoyleStoneplate"], "stars": 3, "boardIndex": 1},
                {"apiName": "SET19_lillia", "items": [], "stars": 3, "boardIndex": 2},
                {"apiName": "SET19_ksante", "items": [], "stars": 2, "boardIndex": 4},
                {"apiName": "SET19_tibbers", "items": [], "stars": 2, "boardIndex": 5},
                {"apiName": "SET19_leona", "items": [], "stars": 2, "boardIndex": 15},
                {"apiName": "SET19_seraphine", "items": ["TFT_Item_Morellonomicon", "TFT_Item_StatikkShiv"], "stars": 2, "boardIndex": 21},
                {"apiName": "SET19_zeri", "items": [], "stars": 2, "boardIndex": 23},
                {"apiName": "SET19_missing", "items": [], "stars": 2, "boardIndex": 9}
            ],
            "earlyUnits": [{"champion": {"apiName": "SET19_jax", "stars": 0}, "items": []}],
            "alternativeBuilds": [{"champion": {"apiName": "SET19_jax"}, "items": ["TFT_Item_Bloodthirster", "TFT_Item_GiantSlayer"]}],
            "augments": ["SET19_augment-ascension", "SET19_augment-partial-ascension"]
        }]]]
    }})
}

fn handbook_records() -> Value {
    json!([
        {"id": "rec1", "fields": {
            "Comp Name": "4 Trick 4 Jugg", "Comp Tier": "A",
            "Team Planner Code": "024024473f63fa43743f442420435000TFTSet19",
            "Champ Name (from Featured Champion)": ["Vayne", "Zac"],
            "Champ Name (from Champion 1)": ["Vayne"],
            "Champ Name (from Champion 2)": ["Zac"],
            "Champ Name (from Champion 3)": ["Draven"],
            "Item Name (from C1 Item 1)": ["Guinsoo's Rageblade"],
            "Item Name (from C1 Item 2)": ["Last Whisper"],
            "Item Name (from C1 Item 3)": ["Giant Slayer"],
            "Item Name (from C2 Item 1)": ["Gargoyle Stoneplate"],
            "Item Name (from C3 Item 1)": ["Spear of Shojin"],
            "href": "https://www.tfthandbook.com#4%20Trick%204%20Jugg"
        }},
        {"id": "rec2", "fields": {
            "Comp Name": "Hidden Jugg", "Comp Tier": "Hidden",
            "Team Planner Code": "024024473f63fa43743f442420435000TFTSet19",
            "href": "https://www.tfthandbook.com#Hidden%20Jugg"
        }}
    ])
}

#[test]
fn casita_comps_parse_tiers_variants_and_resolve_names() {
    let catalog = test_catalog();
    let comps = parse::casita_comps(&casita_list_state(), Some(&catalog)).unwrap();
    assert_eq!(comps.len(), 4);
    let tier = |value: &str| comps.iter().filter(|comp| comp.tier.as_deref() == Some(value)).count();
    assert_eq!((tier("S"), tier("A"), tier("X")), (2, 1, 1));

    let jaxd = comps.iter().find(|comp| comp.id == "lacasita:edm-jax").unwrap();
    assert_eq!(jaxd.name, "JAXD");
    assert_eq!(jaxd.source, Source::LaCasita);
    assert_eq!(jaxd.main_champion.as_deref(), Some("DA_Jax19"));
    assert_eq!(jaxd.units.len(), 9);
    assert!(jaxd.units[0].items.is_empty(), "list mainChampionItems are not the carry's items");
    assert_eq!(jaxd.style.as_deref(), Some("2-Cost Reroll"));
    assert_eq!(jaxd.difficulty.as_deref(), Some("easy"));
    assert_eq!(jaxd.variant_group.as_deref(), Some("group-jax"));
    assert_eq!(jaxd.variant_order, Some(0));
    assert_eq!(jaxd.augments, ["DA_Ascension", "DA_PartialAscension", "DA_BoosterPackPlus"]);
    assert!(jaxd.units.iter().all(|unit| unit.api_name.starts_with("DA_")));
    assert!(jaxd.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28)));
    assert_eq!(jaxd.source_url, "https://lacasitadeltft.com/en/tierlist/comps/19/edm-jax");
    assert!(jaxd.traits.iter().any(|row| row.api_name == "DA_Bodyguard19"));

    let alt = comps.iter().find(|comp| comp.id == "lacasita:edm-jax-alt").unwrap();
    assert_eq!(alt.variant_order, Some(1));
    assert_eq!(alt.variant_group, jaxd.variant_group);

    let vayne = comps.iter().find(|comp| comp.id == "lacasita:jugg-vayne").unwrap();
    assert_eq!(vayne.units.len(), 3);
    assert!(!vayne.units.iter().any(|unit| unit.api_name.contains("missing")));

    let akali = comps.iter().find(|comp| comp.id == "lacasita:akali-crown").unwrap();
    assert_eq!(akali.units[0].api_name, "DA_AkaliKDA19");
    assert!(!serde_json::to_string(&comps).unwrap().contains("SET19_"));
}

#[test]
fn casita_detail_keeps_positions_stars_items_and_builds() {
    let catalog = test_catalog();
    let comp = parse::casita_detail(&casita_detail_state(), "edm-jax", Some(&catalog)).unwrap();
    assert_eq!(comp.units.len(), 9);
    let unit = |id: &str| comp.units.iter().find(|unit| unit.api_name == id).unwrap();
    let expected = [
        ("DA_Jax19", 7),
        ("DA_Vi19", 3),
        ("DA_Nasus19", 1),
        ("DA_Lillia19", 2),
        ("DA_KSante19", 4),
        ("DA_Tibbers19", 5),
        ("DA_Leona19", 15),
        ("DA_Seraphine19_Indie", 21),
        ("DA_Zeri19", 23),
    ];
    for (id, board_index) in expected {
        assert_eq!(unit(id).board_index, Some(board_index), "{id}");
    }
    assert!(comp.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28)));
    assert_eq!(unit("DA_Jax19").stars, Some(3));
    assert_eq!(unit("DA_Jax19").items, ["DA_TitansResolve", "DA_Bloodthirster"]);
    assert_eq!(unit("DA_Nasus19").items, ["DA_WarmogsArmor", "DA_GargoyleStoneplate"]);
    assert_eq!(comp.augments, ["DA_Ascension", "DA_PartialAscension"]);
    assert_eq!(comp.early_units[0].api_name, "DA_Jax19");
    assert_eq!(comp.alt_builds[0].items, ["DA_Bloodthirster", "DA_GiantSlayer"]);
    let trait_row = |id: &str| comp.traits.iter().find(|row| row.api_name == id).unwrap();
    assert_eq!(trait_row("DA_Bodyguard19").level, 3);
    assert_eq!(trait_row("DA_Bodyguard19").count, Some(6));
    assert_eq!(trait_row("DA_KDA19").level, 2);
    assert_eq!(trait_row("DA_KDA19").count, Some(5));
    assert_eq!(trait_row("DA_Indie19").count, Some(2));
    assert_eq!(trait_row("DA_Zeri19_UniqueTrait").count, Some(1));
    assert!(!serde_json::to_string(&comp).unwrap().contains("SET19_"));
}

#[test]
fn casita_detail_duplicate_champion_keeps_the_copy_with_items() {
    let catalog = test_catalog();
    let state = json!({"casita-composition-page-v1": {"setId": 19, "tiers": [["S", [{
        "slug": "double", "name": "Double", "mainChampion": {"apiName": "SET19_vi"},
        "champions": [
            {"apiName": "SET19_vi", "items": [], "stars": 2, "boardIndex": 25},
            {"apiName": "SET19_nasus", "items": ["TFT_Item_WarmogsArmor"], "stars": 3, "boardIndex": 1},
            {"apiName": "SET19_vi", "items": ["TFT_Item_ThiefsGloves"], "stars": 3, "boardIndex": 27}
        ]
    }]]]}});
    let comp = parse::casita_detail(&state, "double", Some(&catalog)).unwrap();
    assert_eq!(comp.units.len(), 2);
    let vi = comp.units.iter().find(|unit| unit.api_name == "DA_Vi19").unwrap();
    assert_eq!(vi.items, ["DA_ThiefsGloves"]);
    assert_eq!(vi.board_index, Some(27));
}

#[test]
fn casita_list_carries_the_cached_detail_board() {
    let catalog = test_catalog();
    let mut comps = parse::casita_comps(&casita_list_state(), Some(&catalog)).unwrap();
    let detail = parse::casita_detail(&casita_detail_state(), "edm-jax", Some(&catalog)).unwrap();
    let root = std::env::temp_dir().join(format!("swapper-casita-{}", uuid::Uuid::new_v4()));
    super::save_casita_detail(&root, detail.set, "edm-jax", &detail, 100).unwrap();
    super::apply_casita_details(&root, &mut comps);
    std::fs::remove_dir_all(&root).unwrap();
    let board = |comp: &super::model::Comp| serde_json::to_value((&comp.units, &comp.traits)).unwrap();
    assert_eq!(board(&comps[0]), board(&detail));
    assert_eq!(comps[0].alt_builds.len(), 1);
    assert_eq!(comps[1].id, "lacasita:edm-jax-alt");
    assert_eq!(comps[1].units.len(), 3);
}

#[test]
fn handbook_comps_decode_team_planner_codes_and_attach_items() {
    let catalog = test_catalog();
    let comps = parse::handbook_comps(&handbook_records(), Some(&catalog)).unwrap();
    assert_eq!(comps.len(), 2);
    assert_eq!(comps[0].tier.as_deref(), Some("A"));
    assert_eq!(comps[1].tier.as_deref(), Some("X"));
    let comp = &comps[0];
    assert_eq!(comp.source, Source::TftHandbook);
    assert_eq!(comp.guide_carries.as_ref().unwrap(), &["DA_Vayne19", "DA_Zac19"]);
    assert!(comps[1].guide_carries.as_ref().unwrap().is_empty());
    assert_eq!(comp.set, Some(19));
    assert_eq!(comp.units.len(), 9);
    assert_eq!(comp.main_champion.as_deref(), Some("DA_Vayne19"));
    assert_eq!(comp.source_url, "https://www.tfthandbook.com#4%20Trick%204%20Jugg");
    let vayne = comp.units.iter().find(|unit| unit.api_name == "DA_Vayne19").unwrap();
    assert_eq!(vayne.items, ["DA_GuinsoosRageblade", "DA_LastWhisper", "DA_GiantSlayer"]);
    let zack = comp.units.iter().find(|unit| unit.api_name == "DA_Zac19").unwrap();
    assert_eq!(zack.items, ["DA_GargoyleStoneplate"]);
    let draven = comp.units.iter().find(|unit| unit.api_name == "DA_Draven19").unwrap();
    assert_eq!(draven.items, ["DA_SpearOfShojin"]);
    let mut cells = std::collections::BTreeSet::new();
    assert!(comp.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28 && cells.insert(index))));
    let trait_row = |id: &str| comp.traits.iter().find(|row| row.api_name == id).unwrap();
    assert_eq!(trait_row("DA_Trickshot19").level, 3);
    assert_eq!(trait_row("DA_Trickshot19").count, Some(4));
    assert_eq!(trait_row("DA_Juggernaut19").level, 2);
    assert_eq!(trait_row("DA_Juggernaut19").count, Some(4));
    assert_eq!(trait_row("DA_DemonVision19").count, Some(3));
    assert_eq!(trait_row("DA_Pentakill19").count, Some(3));
    assert_eq!(trait_row("DA_Illbeats19").count, Some(2));
    assert!(!serde_json::to_string(&comps).unwrap().contains("SET19_"));
}

#[test]
fn team_planner_code_decodes_set_19_codes() {
    let (set, names) = parse::decode_team_planner("024024473f63fa43743f442420435000TFTSet19").unwrap();
    assert_eq!(set, 19);
    assert_eq!(names, ["Gnar", "Olaf", "Braum", "Draven", "Vayne", "Yorick", "Zac", "Pyke", "Twisted Fate"]);
    assert!(parse::decode_team_planner("not a code").is_none());
}

#[test]
fn ng_state_extracts_inline_json() {
    let html = r#"<html><body><script id="ng-state" type="application/json">{"setId":19}</script></body></html>"#;
    assert_eq!(parse::ng_state(html).unwrap()["setId"], 19);
    assert!(parse::ng_state("<html></html>").is_err());
}

#[test]
fn auto_place_fronts_tanks_and_puts_the_carry_in_a_back_corner() {
    let catalog = test_catalog();
    let unit = |api_name: &str| super::model::Unit {
        api_name: api_name.into(), stars: None, items: Vec::new(), board_index: None,
    };
    let mut units = vec![
        unit("DA_Vayne19"), unit("DA_Seraphine19_Indie"), unit("DA_Nasus19"), unit("DA_Jax19"),
    ];
    parse::auto_place(&mut units, Some("DA_Vayne19"), Some(&catalog));
    let cell = |id: &str| units.iter().find(|unit| unit.api_name == id).unwrap().board_index.unwrap();
    assert_eq!(cell("DA_Vayne19"), 21);
    assert_eq!(cell("DA_Seraphine19_Indie"), 27);
    assert!(cell("DA_Nasus19") < 7);
    assert!(cell("DA_Jax19") < 7);
    assert_eq!(units.iter().map(|unit| unit.board_index.unwrap()).collect::<std::collections::BTreeSet<_>>().len(), 4);

    let mut placed = vec![super::model::Unit {
        api_name: "DA_Vayne19".into(), stars: None, items: Vec::new(), board_index: Some(10),
    }];
    parse::auto_place(&mut placed, None, Some(&catalog));
    assert_eq!(placed[0].board_index, Some(10));
}

#[test]
fn shared_name_resolver_covers_la_casita_and_handbook_names() {
    let catalog = test_catalog();
    let index = parse::CatalogIndex::new(&catalog);
    let champions = [
        "Jax", "Vi", "K'Sante", "Nunu & Willump", "Nunu", "Akali (K/DA)", "Akali (True Damage)",
        "Akali (TD)", "Dr. Mundo", "Twisted Fate",
    ];
    let items = [
        "Spear of Shojin", "Titan's Resolve", "Guinsoo's Rageblade", "Bodyguard Emblem",
        "Warmog's Armor", "Crownguard", "Statikk Shiv", "Giant Slayer",
    ];
    let augments = ["Ascension", "Partial Ascension", "Booster Pack+", "Heroic Grab Bag++"];
    let raw = champions.len() + items.len() + augments.len();
    let unmatched = champions.iter().filter(|name| index.champion(name).is_none()).count()
        + items.iter().filter(|name| index.item(name).is_none()).count()
        + augments.iter().filter(|name| index.augment(name).is_none()).count();
    assert!(unmatched * 20 <= raw, "unmatched {unmatched}/{raw}");
    for name in items {
        let id = index.item(name).unwrap_or_else(|| panic!("{name} did not resolve"));
        assert!(
            catalog.assets.items[&id].icon_url.is_some(),
            "{name} resolved to {id} without an icon"
        );
    }
    assert_eq!(index.champion("Akali (K/DA)").as_deref(), Some("DA_AkaliKDA19"));
    assert_eq!(index.champion("Akali (True Damage)").as_deref(), Some("DA_Akali_TrueDamage19"));
    assert_eq!(index.champion("Akali (TD)").as_deref(), Some("DA_Akali_TrueDamage19"));
    assert_eq!(index.champion("Nunu").as_deref(), Some("DA_Nunu19"));
    assert_eq!(index.augment("SET19_augment-booster-pack-plus").as_deref(), Some("DA_BoosterPackPlus"));
    assert_eq!(index.item("TFT_Item_Artifact_Dawncore").as_deref(), None);
    // Old ids of renamed items: the plain Statikk Shiv id is Void Staff, the artifact is not.
    assert_eq!(index.item("TFT_Item_StatikkShiv").as_deref(), Some("DA_VoidStaff"));
    assert_eq!(index.item("TFT_Item_Artifact_StatikkShiv").as_deref(), Some("DA_StatikkShiv"));
    assert_eq!(index.item("TFT_Item_PowerGauntlet").as_deref(), Some("DA_StrikersFlail"));
    assert_eq!(index.item("TFT5_Item_StatikkShivRadiant").as_deref(), Some("DA_VoidStaffRadiant"));
    assert_eq!(index.item("TFT5_Item_HextechGunbladeRadiant").as_deref(), Some("DA_HextechGunbladeRadiant"));
    // Renamed to an item this catalog lacks: show nothing, not a namesake.
    assert_eq!(index.item("TFT_Item_GuardianAngel").as_deref(), None);
    assert_eq!(index.trait_name("Bodyguard").as_deref(), Some("DA_Bodyguard19"));

    let mut iconless = test_catalog();
    iconless.assets.items.get_mut("DA_GiantSlayer").unwrap().icon_url = None;
    assert_eq!(parse::CatalogIndex::new(&iconless).item("Giant Slayer"), None);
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
                assert!(!super::tft_comps(Some(Source::LaCasita))
                    .await
                    .unwrap()
                    .is_empty());
                assert!(!super::tft_comps(Some(Source::MetaTft))
                    .await
                    .unwrap()
                    .is_empty());
                assert!(!super::tft_comps(Some(Source::TftHandbook))
                    .await
                    .unwrap()
                    .is_empty());
                assert!(!super::tft_comps(Some(Source::Bamboo))
                    .await
                    .unwrap()
                    .is_empty());
                let bamboo = super::tft_comps(Some(Source::Bamboo)).await.unwrap();
                assert!(bamboo.iter().any(|comp| !comp.itemizations.is_empty()));
                let guide = super::tft_bamboo_tips(None).await.unwrap();
                assert!(!guide.tips.is_empty());
                assert!(!guide.champion_items.is_empty());
                let handbook = super::tft_comps(Some(Source::TftHandbook)).await.unwrap();
                assert!(handbook.iter().any(|comp| !comp.traits.is_empty()));
                let detail = super::tft_comp_detail("lacasita:edm-jax".into(), None)
                    .await
                    .unwrap()
                    .unwrap()
                    .data;
                assert!(detail.units.iter().any(|unit| unit.board_index.is_some()));
                assert!(detail.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28)));
                assert!(detail.traits.len() >= 4);
                let ratings = super::tft_augment_ratings().await.unwrap();
                for provider in [Source::TftAcademy, Source::MetaTft, Source::TftHandbook] {
                    assert!(ratings.iter().any(|row| row.provider == provider));
                }
            });
    });
}

#[test]
fn unlocks_accept_only_plain_conditions() {
    let rows = super::parse::unlocks(&serde_json::json!({"units":[
        {"apiName":"DA_LeeSin19","unlock":{"manual_conditions":" Deal 40 player damage. "}},
        {"apiName":"../a","unlock":{"manual_conditions":"test"}},
        {"apiName":"b","unlock":{"manual_conditions":"<b>test</b>"}},
        {"apiName":"c","unlock":{"manual_conditions":"a\nb"}},
        {"apiName":"d","unlock":{"manual_conditions":"x".repeat(321)}},
        {"apiName":"e","unlock":{"manual_conditions":[]}}
    ]})).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows["DA_LeeSin19"], "Deal 40 player damage.");
    assert!(super::parse::unlocks(&serde_json::json!({"units":{}})).is_err());
}

#[test]
fn fallback_augments_validate_icons_and_only_use_constant_curves() {
    let rows = super::parse::augment_fallbacks(&serde_json::json!({"augments":[
        {"apiName":"DA_Example","name":"Example","icon":"T_Icon","rarity":"Gold",
         "desc":"Gain <TFTCurveTable row=\"Amount\" format=\"percentMinusOne\"/> speed.",
         "curveValues":{"Amount":[[0,1.12],[12,1.12]]}},
        {"apiName":"DA_Other","name":"Other","icon":"../other","rarity":"Silver",
         "desc":"Gain <TFTCurveTable row=\"Amount\"/> gold.","curveValues":{"Amount":[[0,1],[12,2]]}},
        {"apiName":"DA_Unknown","name":"Unknown","rarity":"invalid"}
    ]}));
    assert_eq!(rows.len(), 2);
    assert_eq!(rows["DA_Example"].tier, Some(2));
    assert_eq!(rows["DA_Example"].description.as_deref(), Some("Gain 12% speed."));
    assert!(rows["DA_Example"].icon_url.as_ref().unwrap().ends_with("/t_icon.png"));
    assert!(rows["DA_Other"].icon_url.is_none() && rows["DA_Other"].description.is_none());
}

#[test]
fn experimental_comp_deserializes_without_augments_or_stage_tips() {
    let raw = serde_json::json!({
        "id": "experimental:jazz-bard",
        "name": "Jazz Bard Reroll",
        "set": 19,
        "source": "experimental",
        "source_url": "https://www.reddit.com/r/CompetitiveTFT/comments/example",
        "tier": "X",
        "units": [
            {
                "api_name": "DA_Bard19",
                "stars": 3,
                "items": ["DA_GuinsoosRageblade", "DA_SpearOfShojin"],
                "board_index": 21
            },
            {
                "api_name": "DA_Neeko19",
                "stars": null,
                "items": [],
                "board_index": 3
            }
        ],
        "traits": [
            { "api_name": "DA_Jazz19", "level": 1, "count": 2 }
        ],
        "main_champion": "DA_Bard19",
        "description": "Slow roll at level 6 for Bard 3 and splash traits for Jazz value.",
        "found_at": "2026-12-15"
    });
    let comp: super::model::Comp = serde_json::from_value(raw).unwrap();
    assert_eq!(comp.id, "experimental:jazz-bard");
    assert_eq!(comp.source, Source::Experimental);
    assert_eq!(comp.tier.as_deref(), Some("X"));
    assert!(comp.augments.is_empty());
    assert!(comp.stage_tips.is_empty());
    assert_eq!(comp.units.len(), 2);
    assert_eq!(comp.units[1].stars, None);
    assert_eq!(
        comp.description.as_deref(),
        Some("Slow roll at level 6 for Bard 3 and splash traits for Jazz value.")
    );
    assert_eq!(comp.found_at.as_deref(), Some("2026-12-15"));
}

#[test]
fn experimental_comps_drops_invalid_entries_and_keeps_valid_ones() {
    let payload = serde_json::json!([
        {
            "id": "experimental:broken-missing-fields"
        },
        {
            "id": "experimental:valid-comp",
            "name": "Double Trouble Senna",
            "set": 19,
            "source": "experimental",
            "source_url": "https://www.reddit.com/r/CompetitiveTFT/comments/example2",
            "tier": "X",
            "units": [
                {
                    "api_name": "DA_Senna19",
                    "stars": 3,
                    "items": ["DA_InfinityEdge"],
                    "board_index": 27
                }
            ],
            "traits": [],
            "main_champion": "DA_Senna19",
            "description": "Reroll Senna on level 6.",
            "found_at": "2026-12-15"
        }
    ]);
    let comps = super::parse::experimental_comps(&payload).unwrap();
    assert_eq!(comps.len(), 1);
    assert_eq!(comps[0].id, "experimental:valid-comp");
    assert_eq!(comps[0].source, Source::Experimental);
    assert_eq!(comps[0].description.as_deref(), Some("Reroll Senna on level 6."));
}

#[test]
fn experimental_bundled_fallback_is_not_stale_while_cached_fallback_is_stale() {
    let dir = std::env::temp_dir().join(format!("swapper-exp-test-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();

    // No cache + fetch failure -> bundled copy, NOT stale.
    let bundled = rt
        .block_on(super::experimental_comps_with(
            &dir,
            false,
            1_000,
            Some(19),
            async { Err::<Value, String>("404 Not Found".into()) },
        ))
        .unwrap();
    assert!(!bundled.stale);
    assert!(bundled.bundled);
    assert_eq!(bundled.fetched_at, 0);

    // Seed cache from a successful remote fetch, then fail a forced refresh -> cached copy IS stale.
    let payload = json!([{
        "id": "experimental:cached-one",
        "name": "Cached One",
        "set": 19,
        "source": "experimental",
        "source_url": "",
        "tier": "X",
        "units": [],
        "traits": []
    }]);
    let fetched = rt
        .block_on(super::experimental_comps_with(&dir, true, 2_000, Some(19), async {
            Ok::<Value, String>(payload)
        }))
        .unwrap();
    assert!(!fetched.stale);
    assert!(!fetched.bundled);
    assert_eq!(fetched.fetched_at, 2_000);
    assert_eq!(fetched.data.len(), 1);

    let stale_cached = rt
        .block_on(super::experimental_comps_with(
            &dir,
            false,
            2_000 + super::cache::TTL + 1,
            Some(19),
            async { Err::<Value, String>("offline".into()) },
        ))
        .unwrap();
    assert!(stale_cached.stale);
    assert!(!stale_cached.bundled);
    assert_eq!(stale_cached.fetched_at, 2_000);
    assert_eq!(stale_cached.data.len(), 1);
    assert_eq!(stale_cached.data[0].id, "experimental:cached-one");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn missing_or_default_stars_stay_none_instead_of_fake_stars() {
    let academy = json!({"guides": [{
        "compSlug": "set-19-jhin-flex",
        "title": "Jazz Jhin",
        "tier": "A",
        "set": 19,
        "finalComp": [
            {"apiName": "DA_Jhin19", "stars": 1, "boardIndex": 21, "items": []},
            {"apiName": "DA_Thresh19", "stars": 2, "boardIndex": 3, "items": []},
            {"apiName": "DA_Vayne19", "stars": 3, "boardIndex": 27, "items": []}
        ]
    }]});
    let comps = parse::academy_comps(&academy, None).unwrap();
    assert_eq!(comps[0].units[0].stars, None);
    assert_eq!(comps[0].units[1].stars, Some(2));
    assert_eq!(comps[0].units[2].stars, Some(3));

    let meta = json!({"results": {"data": {"cluster_details": {
        "430099": {
            "units_string": "DA_Jhin19, DA_Vayne19, DA_Kayle19",
            "traits_string": "DA_Jazz19_1",
            "stars": ["DA_Vayne19"],
            "stars_4": ["DA_Kayle19"],
            "builds": [],
            "overall": {"avg": 4.2},
            "name": [{"type": "unit", "name": "DA_Jhin19"}]
        }
    }}}});
    let mcomps = parse::meta_comps(&meta, None, None).unwrap();
    assert_eq!(mcomps[0].units[0].stars, None);
    assert_eq!(mcomps[0].units[1].stars, Some(3));
    assert_eq!(mcomps[0].units[2].stars, Some(4));
}

#[test]
fn casita_list_refresh_brings_new_comps_and_tier_moves_without_opening_a_comp() {
    use super::model::{Comp, CompChangeKind};
    let catalog = test_catalog();
    let before = casita_list_state();
    let mut after = casita_list_state();
    let tiers = &mut after["casita-composition-page-v1"]["tiers"];
    let mut moved = tiers[1][1][0].clone(); // jugg-vayne: A
    tiers[1][1].as_array_mut().unwrap().clear();
    let mut added = moved.clone();
    added["slug"] = json!("yummi-carry");
    moved["name"] = json!("Jugg Vayne");
    tiers[0][1].as_array_mut().unwrap().push(moved); // to S
    tiers[1][1].as_array_mut().unwrap().push(added);

    let root = std::env::temp_dir().join(format!("swapper-casita-refresh-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let load = |state: &Value, now| {
        let comps = parse::casita_comps(state, Some(&catalog));
        rt.block_on(super::casita_comps_with(&root, false, now, Some(19), async { comps })).unwrap().data
    };
    let find = |comps: &[Comp], id: &str| comps.iter().find(|comp| comp.id == id).cloned().unwrap();

    let start = 1_000;
    let first = load(&before, start);
    let old_page = find(&first, "lacasita:jugg-vayne");
    let later = start + super::CASITA_LIST_TTL;
    let comps = load(&after, later);

    let new = find(&comps, "lacasita:yummi-carry");
    assert_eq!(new.change.map(|change| change.kind), Some(CompChangeKind::New));
    let up = find(&comps, "lacasita:jugg-vayne");
    assert_eq!(up.tier.as_deref(), Some("S"));
    assert_eq!(up.change.map(|change| change.kind), Some(CompChangeKind::Up));

    // A comp page cached before the move must not bring the old tier back.
    let opened = super::follow_casita_list(&root, old_page, later);
    assert_eq!(opened.tier.as_deref(), Some("S"));
    assert_eq!(opened.change.map(|change| change.kind), Some(CompChangeKind::Up));
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn every_bundled_experimental_comp_parses() {
    let rows: Vec<Value> = serde_json::from_str(super::BUNDLED_EXPERIMENTAL_COMPS).unwrap();
    assert_eq!(super::bundled_experimental_comps().unwrap().len(), rows.len());
}

fn bamboo_item(name: &str) -> Value {
    json!([name, "Item", 1])
}

fn bamboo_itemization(bis: &[&str], alt: &[&str], rad: &[&str], art: &[&str], emb: &[&str]) -> Value {
    let items = |names: &[&str]| names.iter().map(|name| bamboo_item(name)).collect::<Vec<_>>();
    json!({
        "hero": false,
        "role": "Magic Caster",
        "bis": items(bis),
        "alt": items(alt),
        "rad": items(rad),
        "art": items(art),
        "emb": items(emb),
    })
}

fn bamboo_comp(
    n: &str,
    t: &str,
    carry: &str,
    roster: &[&str],
    k2: (&str, Value),
    tk: (&str, Value),
    it: Value,
    a: &[&str],
    xa: &[&str],
    sp: &[(&str, &str)],
) -> Value {
    json!({
        "n": n,
        "t": t,
        "c": [carry, 1, 1],
        "un": roster.iter().map(|name| json!([name, 1, 1])).collect::<Vec<_>>(),
        "k2": [k2.0, 1, 1, [k2.1]],
        "tk": [tk.0, 1, 1, [tk.1]],
        "it": [it],
        "a": a.iter().map(|name| json!([name, "Gold", 1])).collect::<Vec<_>>(),
        "xa": xa.iter().map(|name| json!([name, "Gold", 1])).collect::<Vec<_>>(),
        "sp": sp.iter().map(|(name, kind)| json!([name, kind, 1])).collect::<Vec<_>>(),
        "upd": "2026-12-06T19:10:00Z",
    })
}

fn bamboo_fixture() -> Value {
    let jax_it = bamboo_itemization(
        &["Spear of Shojin", "Titan's Resolve", "Bloodthirster"],
        &["Thief's Gloves"],
        &["Radiant Void Staff"],
        &["Lich Bane"],
        &["Bodyguard Emblem"],
    );
    let seraphine_it = bamboo_itemization(
        &["Spear of Shojin", "Void Staff", "Morellonomicon"],
        &["Blue Buff"],
        &[],
        &[],
        &["Bodyguard Emblem"],
    );
    let nasus_it = bamboo_itemization(
        &["Gargoyle Stoneplate", "Crownguard", "Warmog's Armor"],
        &[],
        &[],
        &[],
        &["Bodyguard Emblem"],
    );
    let jax = bamboo_comp(
        "Jax Bodyguards",
        "S",
        "Jax",
        &["Jax", "Nasus", "Seraphine", "Leona", "K'Sante", "Lillia"],
        ("Seraphine", seraphine_it.clone()),
        ("Nasus", nasus_it.clone()),
        jax_it.clone(),
        &["Ascension", "Partial Ascension"],
        &["Ascension"],
        &[("Blighting Jewel", "Artifact"), ("Bodyguard Emblem", "Emblem")],
    );
    let akali_kda = bamboo_comp(
        "Akali K/DA Flex",
        "H",
        "Akali (K/DA)",
        &["Akali (K/DA)", "Jax", "Nasus", "NotARealChamp"],
        ("Jax", seraphine_it.clone()),
        ("Nasus", nasus_it.clone()),
        seraphine_it.clone(),
        &[],
        &[],
        &[],
    );
    let true_damage = bamboo_comp(
        "5 True Damage",
        "C",
        "Akali (TD)",
        &["Akali (TD)", "Pyke", "Vayne"],
        ("Pyke", seraphine_it.clone()),
        ("Vayne", nasus_it.clone()),
        seraphine_it,
        &[],
        &[],
        &[],
    );
    let mut trick_jugg = bamboo_comp(
        "4 Trick 4 Jugg",
        "B",
        "Vayne",
        &[],
        ("Zac", nasus_it.clone()),
        ("Braum", nasus_it),
        jax_it,
        &[],
        &[],
        &[],
    );
    trick_jugg["tc"] = json!("024024473f63fa43743f442420435000TFTSet19");
    trick_jugg["un"] = json!([]);

    json!({
        "comps": [jax, akali_kda, true_damage, trick_jugg],
        "tips": [
            ["Units", "Vayne ramps with attack speed.", 267, "Vayne", "c", "2026-12-07T14:13:53Z", 7],
            ["Augments", "Ascension scales with rerolls.", 200, "Ascension", "a", "2026-12-07T14:13:52Z", 5],
            ["Augments", "Blind Box II is a strong opener.", 201, "Blind Box II [DA_BoosterPackPlus]", "a", "2026-12-07T14:13:52Z", 6],
            ["Items", "Shojin beats Tear on this carry.", 30, "Spear of Shojin", "i", "2026-12-07T14:13:52Z", 8],
            ["Traits", "Bodyguard armour is teamwide.", 90, "Bodyguard", "t", "2026-12-07T14:13:52Z", 9],
            ["Augments", "Silver into Prismatic 4-2 is guaranteed.", 0, "", "", "2026-12-07T14:13:52Z", 10],
            ["Augments", "Blind Box II (Gold) resolves by alias.", 202, "Blind Box II (Gold) [DA_VIPAccessII]", "a", "2026-12-07T14:13:52Z", 11],
            ["Units", "An unresolved name keeps its label.", 203, "Unreleased Champion", "c", "2026-12-07T14:13:51Z", 12],
            ["Encounters", "A kindless host id still matches.", 204, "DA_Janna19", "", "2026-12-07T14:13:50Z", 13],
        ],
    })
}

#[test]
fn bamboo_comps_parse_tiers_units_items_and_itemization() {
    let catalog = test_catalog();
    let (comps, tips, _) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    assert_eq!(comps.len(), 4);
    assert_eq!(tips.len(), 9);

    let jax = comps.iter().find(|comp| comp.id == "bamboo:jaxbodyguards").unwrap();
    assert_eq!(jax.name, "Jax Bodyguards");
    assert_eq!(jax.tier.as_deref(), Some("S"));
    assert_eq!(jax.source, Source::Bamboo);
    assert_eq!(jax.source_url, "https://bambootft.com/");
    assert_eq!(jax.set, Some(19));
    assert_eq!(jax.main_champion.as_deref(), Some("DA_Jax19"));
    assert_eq!(jax.guide_carries.as_ref().unwrap(), &["DA_Jax19", "DA_Seraphine19_Indie"]);
    assert_eq!(jax.found_at.as_deref(), Some("2026-12-06T19:10:00Z"));

    // Roster fallback (no tc) keeps every resolvable unit with a board cell.
    assert_eq!(jax.units.len(), 6);
    assert!(jax.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28)));

    // BIS items land on the carry, second carry and tank.
    let unit = |id: &str| jax.units.iter().find(|unit| unit.api_name == id).unwrap();
    assert_eq!(unit("DA_Jax19").items, ["DA_SpearOfShojin", "DA_TitansResolve", "DA_Bloodthirster"]);
    assert_eq!(unit("DA_Seraphine19_Indie").items, ["DA_SpearOfShojin", "DA_VoidStaff", "DA_Morellonomicon"]);
    assert_eq!(unit("DA_Nasus19").items, ["DA_GargoyleStoneplate", "DA_Crownguard", "DA_WarmogsArmor"]);

    // Per-carry itemization: alt/radiant/emblem resolve, unresolvable artifact is dropped.
    let jax_it = &jax.itemizations["DA_Jax19"];
    assert_eq!(jax_it.alt, ["DA_ThiefsGloves"]);
    assert_eq!(jax_it.radiant, ["DA_VoidStaffRadiant"]);
    assert!(jax_it.artifact.is_empty(), "Lich Bane is not in the test catalog");
    assert_eq!(jax_it.emblem, ["DA_Bodyguard19_Emblem"]);
    assert!(jax.itemizations.contains_key("DA_Seraphine19_Indie"));
    assert!(jax.itemizations.contains_key("DA_Nasus19"));

    // Deduped augments across a + xa.
    assert_eq!(jax.augments, ["DA_Ascension", "DA_PartialAscension"]);

    // Special items keep their kind; unresolvable names are dropped.
    assert_eq!(jax.special_items.len(), 1);
    assert_eq!(jax.special_items[0].api_name, "DA_Bodyguard19_Emblem");
    assert_eq!(jax.special_items[0].kind, "Emblem");

    // H and X map to "X"; C stays.
    let tier = |id: &str| comps.iter().find(|comp| comp.id == id).unwrap().tier.as_deref().unwrap().to_owned();
    assert_eq!(tier("bamboo:akalikdaflex"), "X");
    assert_eq!(tier("bamboo:5truedamage"), "C");
}

#[test]
fn bamboo_resolves_akali_aliases_and_skips_unknown_names() {
    let catalog = test_catalog();
    let (comps, _, _) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();

    let kda = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    assert_eq!(kda.main_champion.as_deref(), Some("DA_AkaliKDA19"));
    assert!(kda.units.iter().any(|unit| unit.api_name == "DA_AkaliKDA19"));
    assert!(!kda.units.iter().any(|unit| unit.api_name.contains("NotARealChamp")));

    let td = comps.iter().find(|comp| comp.id == "bamboo:5truedamage").unwrap();
    assert_eq!(td.main_champion.as_deref(), Some("DA_Akali_TrueDamage19"));
    assert!(td.units.iter().any(|unit| unit.api_name == "DA_Akali_TrueDamage19"));
    assert!(!serde_json::to_string(&comps).unwrap().contains("NotARealChamp"));
}

#[test]
fn bamboo_team_planner_code_supplies_the_board() {
    let catalog = test_catalog();
    let (comps, _, _) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    let comp = comps.iter().find(|comp| comp.id == "bamboo:4trick4jugg").unwrap();
    assert_eq!(comp.units.len(), 9);
    assert!(comp.units.iter().any(|unit| unit.api_name == "DA_TwistedFate19"));
    assert!(comp.units.iter().any(|unit| unit.api_name == "DA_Vayne19"));
    assert!(comp.units.iter().all(|unit| unit.board_index.is_some_and(|index| index < 28)));
}

#[test]
fn bamboo_tips_resolve_subjects_by_kind() {
    let catalog = test_catalog();
    let (_, tips, _) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    let tip = |index: usize| &tips[index];

    assert_eq!(tip(0).category, "Units");
    assert_eq!(tip(0).kind, Some(super::model::TipKind::Unit));
    assert_eq!(tip(0).subject.as_deref(), Some("DA_Vayne19"));
    assert_eq!(tip(0).date, "2026-12-07T14:13:53Z");

    assert_eq!(tip(1).kind, Some(super::model::TipKind::Augment));
    assert_eq!(tip(1).subject.as_deref(), Some("DA_Ascension"));

    // Augment names with a bracketed api id resolve through the fallback.
    assert_eq!(tip(2).subject.as_deref(), Some("DA_BoosterPackPlus"));

    assert_eq!(tip(3).kind, Some(super::model::TipKind::Item));
    assert_eq!(tip(3).subject.as_deref(), Some("DA_SpearOfShojin"));

    assert_eq!(tip(4).kind, Some(super::model::TipKind::Trait));
    assert_eq!(tip(4).subject.as_deref(), Some("DA_Bodyguard19"));

    // Empty subject and kind stay None.
    assert_eq!(tip(5).subject, None);
    assert_eq!(tip(5).kind, None);

    // A renamed Bamboo augment name resolves through the catalog alias.
    assert_eq!(tip(6).subject.as_deref(), Some("DA_BlindBoxII"));

    // An unresolved name stays in the source label for plain-text fallback.
    assert_eq!(tip(7).subject, None);
    assert_eq!(tip(7).subject_label.as_deref(), Some("Unreleased Champion"));

    // A kindless subject id is preserved so encounter host matching works.
    assert_eq!(tip(8).kind, None);
    assert_eq!(tip(8).subject.as_deref(), Some("DA_Janna19"));
    assert_eq!(tip(8).subject_label.as_deref(), Some("DA_Janna19"));
}

#[test]
fn bamboo_history_badges_new_comps_and_tier_moves() {
    use super::model::{Comp, CompChangeKind};
    let catalog = test_catalog();
    let before = bamboo_fixture();

    // "5 True Damage" moves C -> B and a fresh comp appears.
    let mut after = before.clone();
    let comps = after["comps"].as_array_mut().unwrap();
    for comp in comps.iter_mut() {
        if comp["n"] == "5 True Damage" {
            comp["t"] = json!("B");
        }
    }
    let mut added = comps.iter().find(|comp| comp["n"] == "Jax Bodyguards").unwrap().clone();
    added["n"] = json!("Fresh Comp");
    added["t"] = json!("A");
    comps.push(added);

    let root = std::env::temp_dir().join(format!("swapper-bamboo-refresh-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let parse = |fixture: &Value| parse::bamboo(fixture, &catalog).unwrap().0;
    let load = |comps: Vec<Comp>, now| {
        rt.block_on(super::bamboo_comps_with(&root, false, now, Some(19), async { Ok::<_, String>((comps, vec![], Default::default())) }))
            .unwrap()
            .data
            .comps
    };
    let find = |comps: &[Comp], id: &str| comps.iter().find(|comp| comp.id == id).cloned().unwrap();

    let start = 1_000;
    let first = load(parse(&before), start);
    assert!(first.iter().all(|comp| comp.change.is_none()), "first batch seeds silently");

    let later = start + super::CASITA_LIST_TTL;
    let comps = load(parse(&after), later);

    let fresh = find(&comps, "bamboo:freshcomp");
    assert_eq!(fresh.change.map(|change| change.kind), Some(CompChangeKind::New));
    let up = find(&comps, "bamboo:5truedamage");
    assert_eq!(up.tier.as_deref(), Some("B"));
    assert_eq!(up.change.map(|change| change.kind), Some(CompChangeKind::Up));
    std::fs::remove_dir_all(&root).unwrap();
}

fn bamboo_board_fixture() -> Value {
    let mut fixture = bamboo_fixture();
    fixture["xv"] = json!({
        "0": {
            "b": [
                {"u": ["Nasus", 276, 2], "r": 0, "q": 1, "i": [["Crownguard", "Item", 59], ["Warmog's Armor", "Item", 6]], "st": 3},
                {"u": ["K'Sante", 277, 3], "r": 0, "q": 3, "i": [], "st": 2},
                {"u": ["Vi", 265, 5], "r": 0, "q": 4, "i": [], "st": 0},
                {"u": ["Lillia", 249, 1], "r": 0, "q": 6, "i": [], "st": 2},
                {"u": ["Jax", 264, 2], "r": 1, "q": 0, "i": [["Spear of Shojin", "Item", 2], ["Titan's Resolve", "Item", 250], ["Bloodthirster", "Item", 242]], "st": 3},
                {"u": ["Leona", 261, 4], "r": 2, "q": 0, "i": [], "st": 2},
                {"u": ["Seraphine", 292, 2], "r": 3, "q": 0, "i": [["Morellonomicon", "Item", 27], ["Void Staff", "Item", 58]], "st": 3}
            ],
            "v": []
        },
        "1": {
            "v": [
                {"l": "Lvl 9", "t": "Smeech unlock", "o": [["Jax", 264, 2]],
                 "n": [["Leona", 261, 4], {"e": ["Bodyguard Emblem", "Item", 179], "tn": "Bodyguard"}, {"x": "Free unlock"}],
                 "note": "Swap after unlock."}
            ]
        }
    });
    fixture
}

#[test]
fn bamboo_board_uses_real_positions_items_and_stars() {
    let catalog = test_catalog();
    let (comps, _, _) = parse::bamboo(&bamboo_board_fixture(), &catalog).unwrap();
    let jax = comps.iter().find(|comp| comp.id == "bamboo:jaxbodyguards").unwrap();
    assert_eq!(jax.units.len(), 7);
    let unit = |id: &str| jax.units.iter().find(|unit| unit.api_name == id).unwrap();
    // r*7+q: front row at the top.
    assert_eq!(unit("DA_Jax19").board_index, Some(7));
    assert_eq!(unit("DA_Seraphine19_Indie").board_index, Some(21));
    assert_eq!(unit("DA_Nasus19").board_index, Some(1));
    assert_eq!(unit("DA_Leona19").board_index, Some(14));
    assert_eq!(unit("DA_Vi19").board_index, Some(4));
    // Board items, not BIS.
    assert_eq!(unit("DA_Jax19").items, ["DA_SpearOfShojin", "DA_TitansResolve", "DA_Bloodthirster"]);
    assert_eq!(unit("DA_Nasus19").items, ["DA_Crownguard", "DA_WarmogsArmor"]);
    assert_eq!(unit("DA_Seraphine19_Indie").items, ["DA_Morellonomicon", "DA_VoidStaff"]);
    assert!(unit("DA_Leona19").items.is_empty());
    // Stars from st; st 0 means no stars.
    assert_eq!(unit("DA_Jax19").stars, Some(3));
    assert_eq!(unit("DA_Nasus19").stars, Some(3));
    assert_eq!(unit("DA_Vi19").stars, None);
    assert_eq!(unit("DA_KSante19").stars, Some(2));
    // Itemization still comes from it/k2/tk; its best list is Bamboo's `bis`, not the board items.
    assert_eq!(jax.itemizations["DA_Jax19"].best, ["DA_SpearOfShojin", "DA_TitansResolve", "DA_Bloodthirster"]);
    assert_eq!(jax.itemizations["DA_Seraphine19_Indie"].best, ["DA_SpearOfShojin", "DA_VoidStaff", "DA_Morellonomicon"]);
    assert_eq!(jax.itemizations["DA_Nasus19"].best, ["DA_GargoyleStoneplate", "DA_Crownguard", "DA_WarmogsArmor"]);
    assert_ne!(unit("DA_Nasus19").items, jax.itemizations["DA_Nasus19"].best);
    assert!(jax.itemizations.contains_key("DA_Nasus19"));
}

#[test]
fn bamboo_variations_parse_smeech_unlock() {
    use super::model::BambooVariationAdd;
    let catalog = test_catalog();
    let (comps, _, _) = parse::bamboo(&bamboo_board_fixture(), &catalog).unwrap();
    let akali = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    assert_eq!(akali.variations.len(), 1);
    let variation = &akali.variations[0];
    assert_eq!(variation.title, "Smeech unlock");
    assert_eq!(variation.level.as_deref(), Some("Lvl 9"));
    assert_eq!(variation.removed, ["DA_Jax19"]);
    assert_eq!(variation.added.len(), 3);
    assert!(matches!(&variation.added[0], BambooVariationAdd::Unit { api_name } if api_name == "DA_Leona19"));
    assert!(matches!(&variation.added[1], BambooVariationAdd::Emblem { api_name, trait_name }
        if api_name == "DA_Bodyguard19_Emblem" && trait_name.as_deref() == Some("Bodyguard")));
    assert!(matches!(&variation.added[2], BambooVariationAdd::Flag { value } if value == "Free unlock"));
    assert_eq!(variation.note, "Swap after unlock.");
}

#[test]
fn bamboo_variations_accept_bare_tuples_objects_nested_and_flags() {
    use super::model::BambooVariationAdd;
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["1"]["v"] = json!([
        {
            "l": "Lvl 9", "t": "Bare tuples", "o": ["Jax", 264, 2],
            "n": ["Leona", 261, 4], "note": ""
        },
        {
            "l": "Lvl 9", "t": "Single emblem", "o": [["Jax", 264, 2], {"x": "+2"}],
            "n": {"e": ["Bodyguard Emblem", "Item", 179], "tn": "Bodyguard"}, "note": ""
        },
        {
            "l": "Lvl 9", "t": "Nested list",
            "n": {"a": [{"e": ["Bodyguard Emblem", "Item", 179], "tn": "Bodyguard"}, ["Leona", 261, 4]]},
            "note": ""
        },
        {"l": "Lvl 9", "t": "Free unlock", "n": {"x": "Free unlock"}, "note": ""}
    ]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let akali = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    assert_eq!(akali.variations.len(), 4);

    let bare = &akali.variations[0];
    assert_eq!(bare.removed, ["DA_Jax19"]);
    assert!(matches!(&bare.added[..], [BambooVariationAdd::Unit { api_name }] if api_name == "DA_Leona19"));

    let emblem = &akali.variations[1];
    assert_eq!(emblem.removed, ["DA_Jax19"]);
    assert_eq!(emblem.removed_flags, ["+2"]);
    assert!(matches!(&emblem.added[..], [BambooVariationAdd::Emblem { api_name, trait_name }]
        if api_name == "DA_Bodyguard19_Emblem" && trait_name.as_deref() == Some("Bodyguard")));

    let nested = &akali.variations[2];
    assert_eq!(nested.added.len(), 1);
    let BambooVariationAdd::Choice { options } = &nested.added[0] else {
        panic!("nested additions must stay a choice");
    };
    assert_eq!(options.len(), 2);
    assert!(matches!(&options[0], BambooVariationAdd::Emblem { api_name, .. } if api_name == "DA_Bodyguard19_Emblem"));
    assert!(matches!(&options[1], BambooVariationAdd::Unit { api_name } if api_name == "DA_Leona19"));

    let flag = &akali.variations[3];
    assert!(matches!(&flag.added[..], [BambooVariationAdd::Flag { value }] if value == "Free unlock"));
}

#[test]
fn bamboo_variations_keep_one_of_choices() {
    use super::model::BambooVariationAdd;
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["1"]["v"] = json!([{
        "l": "Lvl 9", "t": "Smeech unlock",
        "o": [["Smeech", 267, 7], ["Nunu", 266, 5]],
        "n": [["Sett", 239, 1], {"a": [["Gragas", 291, 2], ["Mel", 272, 4], ["Rell", 268, 5]]}],
        "note": "Play Sett over Nunu plus Gragas or another R&B unit to unlock Smeech."
    }]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let akali = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    let variation = &akali.variations[0];
    assert_eq!(variation.title, "Smeech unlock");
    assert_eq!(variation.removed, ["DA_Smeech19", "DA_Nunu19"]);
    assert_eq!(variation.added.len(), 2);
    assert!(matches!(&variation.added[0], BambooVariationAdd::Unit { api_name } if api_name == "DA_Sett19"));
    let BambooVariationAdd::Choice { options } = &variation.added[1] else {
        panic!("one-of additions must stay a choice");
    };
    assert_eq!(options.len(), 3);
    for (option, expected) in options.iter().zip(["DA_Gragas19", "DA_Mel19", "DA_Rell19"]) {
        assert!(matches!(option, BambooVariationAdd::Unit { api_name } if api_name == expected));
    }
}

#[test]
fn bamboo_existing_empty_or_unusable_xv_still_shows_unplaced_roster() {
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["0"]["b"] = json!([]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let jax = comps.iter().find(|comp| comp.id == "bamboo:jaxbodyguards").unwrap();
    assert_eq!(jax.units.len(), 6);
    assert!(jax.units.iter().all(|unit| unit.board_index.is_none()));
    assert_eq!(jax.units.iter().find(|unit| unit.api_name == "DA_Jax19").unwrap().items,
        ["DA_SpearOfShojin", "DA_TitansResolve", "DA_Bloodthirster"]);

    // An existing xv whose board names resolve to nothing is unusable too.
    fixture["xv"]["0"]["b"] = json!([{"u": ["NotARealChamp", 1, 1], "r": 0, "q": 0, "i": [], "st": 1}]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let jax = comps.iter().find(|comp| comp.id == "bamboo:jaxbodyguards").unwrap();
    assert_eq!(jax.units.len(), 6);
    assert!(jax.units.iter().all(|unit| unit.board_index.is_none()));
}

#[test]
fn bamboo_incomplete_variations_are_dropped() {
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["1"]["v"] = json!([
        {"l": "Lvl 9", "t": "Smeech unlock", "o": [["Jax", 264, 2]],
         "n": [["NotARealChamp", 1, 1]], "note": "Drop me."},
        {"l": "Lvl 9", "t": "Broken choice", "mode": false,
         "n": {"a": [{"e": ["Not A Real Emblem", "Item", 1], "tn": "Nope"}]}, "note": "Drop me too."},
        {"l": "Lvl 9", "t": "Empty choice", "n": {"a": []}, "note": "Drop me three."},
        {"l": "Lvl 9", "t": "Unknown add", "n": [["Leona", 261, 4], {"future": true}], "note": "Drop me four."},
        {"l": "Lvl 9", "t": "Unknown removal", "o": [["Jax", 264, 2], {"future": true}], "note": "Drop me five."},
        {"l": "Lvl 9", "t": "Unknown option", "n": {"a": [["Leona", 261, 4], {"future": true}]}, "note": "Drop me six."},
        {"l": "Lvl 9", "t": "Good", "n": [["Leona", 261, 4]], "note": "Keep me."}
    ]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let akali = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    assert_eq!(akali.variations.len(), 1);
    assert_eq!(akali.variations[0].title, "Good");
    assert_eq!(akali.variations[0].note, "Keep me.");
}

#[test]
fn bamboo_variation_note_collapses_whitespace() {
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["1"]["v"][0]["note"] = json!("  Hold   Sett\nand\tGragas  ");
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let akali = comps.iter().find(|comp| comp.id == "bamboo:akalikdaflex").unwrap();
    assert_eq!(akali.variations[0].note, "Hold Sett and Gragas");
}

#[test]
fn old_bamboo_cache_without_removed_flags_or_guide_tank_loads() {
    let comp: super::model::Comp = serde_json::from_value(json!({
        "id": "bamboo:old", "name": "Old", "source": "Bamboo", "source_url": "https://bambootft.com/",
        "units": [], "variations": [{"title": "Smeech unlock", "removed": [], "added": [], "note": "Old."}]
    })).unwrap();
    assert_eq!(comp.guide_tank, None);
    assert_eq!(comp.variations.len(), 1);
    assert!(comp.variations[0].removed_flags.is_empty());
}

#[test]
fn bamboo_champion_lists_skip_hero_entries_null_items_and_bad_names() {
    let catalog = test_catalog();
    let mut fixture = bamboo_fixture();
    let item = |name: &str| json!([name, "Item", 1]);
    fixture["items1"] = json!([
        null,
        {
            "u": ["Elise", 1, 1.0], "role": "Magic Tank", "hero": true,
            "bis": [item("Warmog's Armor")], "alt": [], "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Annie", 1, 1.0], "role": "Hero Caster", "hero": true,
            "bis": [item("Bloodthirster")], "alt": [], "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Alistar", 1, 1.0], "role": "Magic Tank", "hero": false,
            "bis": [item("Warmog's Armor"), item("Warmog's Armor"), item("Warmog's Armor")],
            "alt": [null, item("Gargoyle Stoneplate"), item("Gargoyle Stoneplate")],
            "rad": [null, item("Radiant Void Staff"), null, item("Radiant Void Staff")],
            "art": [item("Crownguard"), null, item("Crownguard")],
            "emb": [null, item("Bodyguard Emblem"), item("Bodyguard Emblem"), null]
        },
        {
            "u": ["Nobody Real", 1, 1.0], "role": "Magic Tank", "hero": false,
            "bis": [item("Warmog's Armor")], "alt": [], "rad": [], "art": [], "emb": []
        }
    ]);
    fixture["items2"] = json!([
        {
            "u": ["Annie", 1, 1.0], "role": "Magic Caster", "hero": false,
            "bis": [item("Spear of Shojin"), item("Void Staff")],
            "alt": [item("Blue Buff"), item("Blue Buff"), null, item("Void Staff"), item("Missing Item")],
            "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Renekton", 1, 1.0], "role": "Hero Tank", "hero": true,
            "bis": [item("Bloodthirster")], "alt": [], "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Renekton", 1, 1.0], "role": "Magic Tank", "hero": false,
            "bis": [item("Gargoyle Stoneplate")], "alt": [], "rad": [], "art": [], "emb": []
        }
    ]);
    fixture["items3"] = json!([
        {
            "u": ["Akali (K/DA)", 1, 1.0], "role": "Attack Assassin", "hero": false,
            "bis": [item("Spear of Shojin")], "alt": [], "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Akali (TD)", 1, 1.0], "role": "Magic Fighter", "hero": false,
            "bis": [item("Titan's Resolve")], "alt": [], "rad": [], "art": [], "emb": []
        },
        {
            "u": ["Nunu", 1, 1.0], "role": "Magic Specialist", "hero": false,
            "bis": [item("Morellonomicon")], "alt": [], "rad": [], "art": [], "emb": []
        }
    ]);
    let (_, _, lists) = parse::bamboo(&fixture, &catalog).unwrap();
    assert!(!lists.contains_key("DA_Elise19"), "hero-only champion gets no list");

    // Annie uses her normal entry, not the hero one.
    let annie = &lists["DA_Annie19"];
    assert_eq!(annie.role, "Magic Caster");
    assert_eq!(annie.items.best, ["DA_SpearOfShojin", "DA_VoidStaff"]);
    // Null slots are skipped silently; repeated alternatives and ones already in best drop.
    assert_eq!(annie.items.alt, ["DA_BlueBuff"]);

    // Repeats stay in best; nulls and duplicate alt/radiant/artifact/emblem drop.
    let alistar = &lists["DA_Alistar19"];
    assert_eq!(alistar.items.best, ["DA_WarmogsArmor", "DA_WarmogsArmor", "DA_WarmogsArmor"]);
    assert_eq!(alistar.items.alt, ["DA_GargoyleStoneplate"]);
    assert_eq!(alistar.items.radiant, ["DA_VoidStaffRadiant"]);
    assert_eq!(alistar.items.artifact, ["DA_Crownguard"]);
    assert_eq!(alistar.items.emblem, ["DA_Bodyguard19_Emblem"]);

    // Bad names are skipped without dropping the rest of the lists.
    assert_eq!(lists.len(), 6);
    let renekton = &lists["DA_Renekton19"];
    assert_eq!(renekton.role, "Magic Tank");
    assert_eq!(renekton.items.best, ["DA_GargoyleStoneplate"]);
    assert_eq!(lists["DA_AkaliKDA19"].items.best, ["DA_SpearOfShojin"]);
    assert_eq!(lists["DA_Akali_TrueDamage19"].role, "Magic Fighter");
    assert_eq!(lists["DA_Nunu19"].role, "Magic Specialist");
    assert_eq!(lists["DA_Nunu19"].items.best, ["DA_Morellonomicon"]);
}

#[test]
fn old_bamboo_cache_file_is_ignored() {
    let catalog = test_catalog();
    let comps = parse::bamboo(&bamboo_fixture(), &catalog).unwrap().0;
    let root = std::env::temp_dir().join(format!("swapper-bamboo-v2-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    let old = json!({
        "fetched_at": 1_000u64,
        "data": {
            "comps": [{
                "id": "bamboo:old", "name": "Old Cache", "source": "Bamboo",
                "source_url": "https://bambootft.com/", "units": [], "variations": []
            }],
            "tips": []
        }
    });
    std::fs::write(root.join("bamboo-comps.json"), serde_json::to_vec(&old).unwrap()).unwrap();
    let rt = tokio::runtime::Runtime::new().unwrap();
    let loaded = rt
        .block_on(super::bamboo_comps_with(&root, false, 1_000, Some(19), async {
            Ok::<_, String>((comps, vec![], Default::default()))
        }))
        .unwrap();
    assert!(loaded.data.comps.iter().any(|comp| comp.id == "bamboo:jaxbodyguards"));
    assert!(!loaded.data.comps.iter().any(|comp| comp.id == "bamboo:old"));
    assert!(root.join("bamboo-comps-v2.json").exists());
    std::fs::remove_dir_all(&root).unwrap();
}

#[test]
fn bamboo_board_duplicate_hex_keeps_first_and_moves_later() {
    let catalog = test_catalog();
    let mut fixture = bamboo_board_fixture();
    fixture["xv"]["0"]["b"] = json!([
        {"u": ["Jax", 264, 2], "r": 1, "q": 0, "i": [], "st": 2},
        {"u": ["Seraphine", 292, 2], "r": 1, "q": 0, "i": [], "st": 2},
        {"u": ["Nasus", 276, 2], "r": 0, "q": 0, "i": [], "st": 2}
    ]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog).unwrap();
    let jax = comps.iter().find(|comp| comp.id == "bamboo:jaxbodyguards").unwrap();
    assert_eq!(jax.units.len(), 3);
    let unit = |id: &str| jax.units.iter().find(|unit| unit.api_name == id).unwrap();
    assert_eq!(unit("DA_Jax19").board_index, Some(7));
    assert_eq!(unit("DA_Nasus19").board_index, Some(0));
    assert_eq!(unit("DA_Seraphine19_Indie").board_index, Some(1));
}

#[test]
fn set_rollover_with_offline_provider_marks_snapshot_as_old_set_stale() {
    let root = std::env::temp_dir().join(format!("swapper-rollover-{}", uuid::Uuid::new_v4()));
    let cache = Cache::with_ttl("comps.json", 3_600);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let old_comp = |set: Option<u32>| {
        serde_json::from_value::<super::model::Comp>(json!({
            "id": "tftacademy:old", "name": "Old Comp", "tier": "S",
            "source": "TFTAcademy", "source_url": "", "set": set, "units": []
        }))
        .unwrap()
    };

    let seeded = rt
        .block_on(cache.load_entry_for_set(
            &root,
            false,
            1_000,
            Some(18),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![old_comp(Some(18))]) },
        ))
        .unwrap();
    assert_eq!((seeded.set, seeded.stale, seeded.old_set), (Some(18), false, false));

    let rolled = rt
        .block_on(cache.load_entry_for_set(
            &root,
            false,
            1_100,
            Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async {
                Err::<Vec<super::model::Comp>, _>(super::TftError::from(
                    super::FetchError::Transport("timed out".into()),
                ))
            },
        ))
        .unwrap();
    assert!(rolled.stale);
    assert!(rolled.old_set);
    assert_eq!(rolled.set, Some(18));
    assert_eq!(rolled.fetched_at, 1_000);
    assert_eq!(rolled.failure, Some(super::FailureKind::Offline));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn provider_set_mismatch_and_unsupported_planner_codes_are_rejected() {
    let catalog = test_catalog();
    let mut wrong_casita = casita_list_state();
    wrong_casita["casita-composition-page-v1"]["setId"] = json!(18);
    let Err(err) = parse::casita_comps(&wrong_casita, Some(&catalog)) else {
        panic!("expected La Casita set mismatch error");
    };
    assert!(err.to_lowercase().contains("set mismatch"), "{err}");

    let mut wrong_bamboo = bamboo_fixture();
    wrong_bamboo["set"] = json!(18);
    let Err(err) = parse::bamboo(&wrong_bamboo, &catalog) else {
        panic!("expected Bamboo set mismatch error");
    };
    assert!(err.to_lowercase().contains("set mismatch"), "{err}");

    // Payload with no set and no tc must not inherit the catalog's set.
    let mut unset_bamboo = bamboo_fixture();
    unset_bamboo["comps"].as_array_mut().unwrap().retain(|c| c.get("tc").is_none());
    let (unset_comps, _, _) = parse::bamboo(&unset_bamboo, &catalog).unwrap();
    assert!(unset_comps.iter().all(|c| c.set.is_none()));

    // Planner decoder rejects non-Set-19 codes rather than decoding with the Set 19 table.
    let old_code = "024024473f63fa43743f442420435000TFTSet18";
    assert!(parse::decode_team_planner(old_code).is_none());
    let mut records = handbook_records();
    records[0]["fields"]["Team Planner Code"] = json!(old_code);
    let handbook = parse::handbook_comps(&records, Some(&catalog)).unwrap();
    assert_eq!(handbook.len(), 1);
    records[1]["fields"]["Team Planner Code"] = json!(old_code);
    let Err(err) = parse::handbook_comps(&records, Some(&catalog)) else {
        panic!("expected TFT Handbook set mismatch error");
    };
    assert!(err.to_lowercase().contains("set mismatch"), "{err}");

    // Bamboo rejects a single wrong-set team planner code instead of decoding it with Set 19.
    let mut mixed_bamboo = bamboo_fixture();
    mixed_bamboo["comps"][3]["tc"] = json!(old_code);
    let Err(err) = parse::bamboo(&mixed_bamboo, &catalog) else {
        panic!("expected Bamboo set mismatch error for wrong-set tc");
    };
    assert!(err.to_lowercase().contains("set mismatch"), "{err}");
}

#[test]
fn partial_refreshes_keep_saved_snapshots() {
    let catalog = test_catalog();
    // 1. TFTAcademy guide with an empty final board is skipped without a saved row,
    // and keeps the saved row when the same set and slug were saved earlier.
    let academy = json!({"guides": [
        {"compSlug": "empty-board", "title": "Empty", "tier": "S", "set": 19, "finalComp": []},
        {"compSlug": "real-board", "title": "Real", "tier": "A", "set": 19,
         "finalComp": [{"apiName": "DA_Vayne19", "stars": 2, "boardIndex": 21, "items": []}]}
    ]});
    let parsed_academy = parse::academy_comps(&academy, Some(&catalog)).unwrap();
    assert_eq!(parsed_academy.len(), 1);
    assert_eq!(parsed_academy[0].id, "tftacademy:real-board");
    let saved_empty_slug = serde_json::from_value::<super::model::Comp>(json!({
        "id": "tftacademy:empty-board", "name": "Saved Empty", "tier": "S",
        "source": "TFTAcademy", "source_url": "", "set": 19,
        "units": [{"api_name": "DA_Vayne19", "stars": 2, "items": [], "board_index": 21}]
    }))
    .unwrap();
    let kept_academy =
        parse::academy_comps_with_saved(&academy, Some(&catalog), Some(&[saved_empty_slug]))
            .unwrap();
    assert_eq!(kept_academy.len(), 2);
    assert!(kept_academy.iter().any(|c| c.id == "tftacademy:empty-board" && c.units.len() == 1));
    let all_empty = json!({"guides": [
        {"compSlug": "empty-board", "title": "Empty", "tier": "S", "set": 19, "finalComp": []}
    ]});
    assert!(parse::academy_comps(&all_empty, Some(&catalog)).is_err());

    // 2. La Casita detail missing champions is rejected and keeps the richer saved board.
    let mut missing_champions = casita_detail_state();
    missing_champions["casita-composition-page-v1"]["tiers"][0][1][0]["champions"] = json!([]);
    assert!(parse::casita_detail(&missing_champions, "edm-jax", Some(&catalog)).is_err());

    // 3. MetaTFT failed or mismatched augment request keeps last-good augments and retries next load.
    let root = std::env::temp_dir().join(format!("swapper-meta-partial-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let meta_data = json!({
        "tft_set": "TFTSet19",
        "cluster_id": 430,
        "results": {"data": {"cluster_details": {
            "430001": {
                "units_string": "DA_Vayne19, DA_Zac19",
                "traits_string": "DA_Trickshot19_1",
                "builds": [],
                "overall": {"avg": 4.2},
                "name": [{"type": "unit", "name": "DA_Vayne19"}]
            }
        }}}
    });
    let aug_data = json!({
        "tft_set": "TFTSet19",
        "cluster_id": 430,
        "results": {"430001": {"augments": [{"id": "DA_Ascension"}]}}
    });
    let seeded = rt
        .block_on(super::meta_comps_with(&root, false, 1_000, Some(19), async {
            Ok::<_, super::TftError>((meta_data.clone(), Ok(aug_data.clone()), Some(catalog.clone())))
        }))
        .unwrap();
    assert!(!seeded.data.augments_unavailable);
    assert_eq!(seeded.data.augments_failure, None);
    assert_eq!(seeded.data.comps[0].augments, vec!["DA_Ascension"]);

    let partial = rt
        .block_on(super::meta_comps_with(&root, true, 1_100, Some(19), async {
            Ok::<_, super::TftError>((meta_data.clone(), Err(super::FailureKind::RateLimited), Some(catalog.clone())))
        }))
        .unwrap();
    assert!(partial.data.augments_unavailable);
    assert_eq!(partial.data.augments_failure, Some(super::FailureKind::RateLimited));
    assert_eq!(partial.data.comps[0].augments, vec!["DA_Ascension"]);

    // Valid JSON augment payload with wrong cluster_id/set is also treated as unavailable.
    let wrong_aug = json!({
        "tft_set": "TFTSet18",
        "cluster_id": 999,
        "results": {"430001": {"augments": [{"id": "DA_PartialAscension"}]}}
    });
    let mismatched = rt
        .block_on(super::meta_comps_with(&root, true, 1_150, Some(19), async {
            Ok::<_, super::TftError>((meta_data.clone(), Ok(wrong_aug), Some(catalog.clone())))
        }))
        .unwrap();
    assert!(mismatched.data.augments_unavailable);
    assert_eq!(mismatched.data.augments_failure, Some(super::FailureKind::BadData));
    assert_eq!(mismatched.data.comps[0].augments, vec!["DA_Ascension"]);

    // Matching cluster_id/set without `results` is rejected and keeps saved recommendations.
    let no_results_aug = json!({
        "tft_set": "TFTSet19",
        "cluster_id": 430
    });
    let no_results = rt
        .block_on(super::meta_comps_with(&root, true, 1_160, Some(19), async {
            Ok::<_, super::TftError>((meta_data.clone(), Ok(no_results_aug), Some(catalog.clone())))
        }))
        .unwrap();
    assert!(no_results.data.augments_unavailable);
    assert_eq!(no_results.data.augments_failure, Some(super::FailureKind::BadData));
    assert_eq!(no_results.data.comps[0].augments, vec!["DA_Ascension"]);

    // Because augments_unavailable is set, next load within TTL retries and heals.
    let healed = rt
        .block_on(super::meta_comps_with(&root, false, 1_161, Some(19), async {
            Ok::<_, super::TftError>((meta_data, Ok(aug_data), Some(catalog.clone())))
        }))
        .unwrap();
    assert!(!healed.data.augments_unavailable);
    assert_eq!(healed.data.augments_failure, None);
    assert_eq!(healed.data.comps[0].augments, vec!["DA_Ascension"]);
    let _ = std::fs::remove_dir_all(&root);

    // 4. Bamboo missing/empty tips keeps saved Tech Vault tips with original timestamp.
    let bamboo_root = std::env::temp_dir().join(format!("swapper-bamboo-tips-{}", uuid::Uuid::new_v4()));
    let (comps, tips, items) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    let saved_count = tips.len();
    assert!(saved_count > 0);
    let first = rt
        .block_on(super::bamboo_comps_with(&bamboo_root, false, 5_000, Some(19), async {
            Ok::<_, super::TftError>((comps.clone(), tips, items.clone()))
        }))
        .unwrap();
    assert!(!first.data.tips_stale);
    assert_eq!(first.data.tips_fetched_at, Some(5_000));

    let refreshed = rt
        .block_on(super::bamboo_comps_with(&bamboo_root, true, 6_000, Some(19), async {
            Ok::<_, super::TftError>((comps, vec![], items))
        }))
        .unwrap();
    assert_eq!(refreshed.data.tips.len(), saved_count);
    assert!(refreshed.data.tips_stale);
    assert_eq!(refreshed.data.tips_fetched_at, Some(5_000));
    let _ = std::fs::remove_dir_all(&bamboo_root);
}

#[test]
fn failure_kinds_cover_timeout_403_429_503_and_html_body() {
    assert_eq!(super::FetchError::Transport("timed out".into()).kind(), super::FailureKind::Offline);
    assert_eq!(super::FetchError::Status(408).kind(), super::FailureKind::Offline);
    assert_eq!(super::FetchError::Status(403).kind(), super::FailureKind::Blocked);
    assert!(!super::FetchError::Status(403).retryable());
    assert_eq!(
        super::FetchError::RateLimited { retry_after: Some(15) }.kind(),
        super::FailureKind::RateLimited
    );
    assert_eq!(
        super::FetchError::RateLimited { retry_after: Some(120) }.retry_after_secs(),
        Some(60)
    );
    assert_eq!(super::FetchError::Status(503).kind(), super::FailureKind::Server);
    assert_eq!(super::parse_retry_after(Some("12"), 1_000), Some(12));
    assert_eq!(super::parse_retry_after(Some("999"), 1_000), Some(60));
    let rfc_date = chrono::DateTime::from_timestamp(1_025, 0).unwrap().to_rfc2822();
    assert_eq!(super::parse_retry_after(Some(&rfc_date), 1_000), Some(25));

    let html_err = super::parse_json_body("https://example.test/data", b"<!DOCTYPE html><html><body>Just a moment...</body></html>")
        .unwrap_err();
    assert_eq!(html_err.kind(), super::FailureKind::Blocked);
    assert!(!html_err.retryable());

    let bad_json = super::parse_json_body("https://example.test/data", b"{not json").unwrap_err();
    assert_eq!(bad_json.kind(), super::FailureKind::BadData);
    assert!(!bad_json.retryable());
}

#[test]
fn casita_detail_cache_keys_by_set_and_slug() {
    let catalog = test_catalog();
    let root = std::env::temp_dir().join(format!("swapper-casita-sets-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let mut detail_19 = parse::casita_detail(&casita_detail_state(), "edm-jax", Some(&catalog)).unwrap();
    detail_19.set = Some(19);
    let mut detail_18 = detail_19.clone();
    detail_18.set = Some(18);
    detail_18.units.truncate(2);

    super::save_casita_detail(&root, Some(18), "edm-jax", &detail_18, 1_000).unwrap();
    super::save_casita_detail(&root, Some(19), "edm-jax", &detail_19, 2_000).unwrap();

    let mut list = parse::casita_comps(&casita_list_state(), Some(&catalog)).unwrap();
    list[0].set = Some(19);
    super::apply_casita_details(&root, &mut list);
    assert_eq!(list[0].units.len(), 9);

    let mut old_list = list.clone();
    old_list[0].set = Some(18);
    super::apply_casita_details(&root, &mut old_list);
    assert_eq!(old_list[0].units.len(), 2);

    // Failed refresh returns the saved detail for that set with its own age and failure kind.
    let fallback = rt
        .block_on(super::casita_detail_with(
            &root,
            "edm-jax",
            Some(19),
            Some(9),
            2_000 + super::cache::TTL + 1,
            async { Err::<super::model::Comp, _>(super::TftError::from(super::FetchError::Status(503))) },
        ))
        .unwrap();
    assert!(fallback.stale);
    assert_eq!(fallback.fetched_at, 2_000);
    assert_eq!(fallback.set, Some(19));
    assert_eq!(fallback.failure, Some(super::FailureKind::Server));

    // Truncated roster with an item is rejected and returns preserved saved board with original timestamp.
    let mut truncated = detail_19.clone();
    truncated.units.truncate(2);
    truncated.units[0].items = vec!["DA_Bloodthirster".into()];
    let rejected = rt
        .block_on(super::casita_detail_with(
            &root,
            "edm-jax",
            Some(19),
            Some(9),
            2_000 + super::cache::TTL + 2,
            async { Ok::<_, super::TftError>(truncated) },
        ))
        .unwrap();
    assert!(rejected.stale);
    assert_eq!(rejected.fetched_at, 2_000);
    assert_eq!(rejected.data.units.len(), 9);
    assert_eq!(rejected.failure, Some(super::FailureKind::BadData));

    // Complete itemless update with placed hexes replaces saved board.
    let mut itemless = detail_19.clone();
    for unit in &mut itemless.units {
        unit.items.clear();
    }
    let accepted = rt
        .block_on(super::casita_detail_with(
            &root,
            "edm-jax",
            Some(19),
            Some(9),
            2_000 + super::cache::TTL + 3,
            async { Ok::<_, super::TftError>(itemless) },
        ))
        .unwrap();
    assert!(!accepted.stale);
    assert!(accepted.data.units.iter().all(|u| u.items.is_empty()));

    // Set mismatch against target_set is rejected even with a different catalog loaded.
    let mut wrong_set_html = casita_detail_state();
    wrong_set_html["casita-composition-page-v1"]["setId"] = json!(19);
    assert!(parse::casita_detail_for_set(&wrong_set_html, "edm-jax", Some(18), Some(&catalog)).is_err());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn old_set_success_does_not_overwrite_saved_snapshot() {
    let root = std::env::temp_dir().join(format!("swapper-old-set-ok-{}", uuid::Uuid::new_v4()));
    let cache = Cache::with_ttl("comps.json", 3_600);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let comp = |set: u32, name: &str| {
        serde_json::from_value::<super::model::Comp>(json!({
            "id": "tftacademy:a", "name": name, "tier": "S",
            "source": "TFTAcademy", "source_url": "", "set": set, "units": []
        }))
        .unwrap()
    };
    let seeded = rt
        .block_on(cache.load_entry_for_set(
            &root, false, 1_000, Some(18),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(18, "Saved 18")]) },
        ))
        .unwrap();
    assert_eq!(seeded.set, Some(18));

    // Provider succeeds with old set 18 while Set 19 is expected -> must stay stale old_set.
    let rolled = rt
        .block_on(cache.load_entry_for_set(
            &root, false, 2_000, Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(18, "Bad Fresh 18")]) },
        ))
        .unwrap();
    assert!(rolled.stale);
    assert!(rolled.old_set);
    assert_eq!(rolled.set, Some(18));
    assert_eq!(rolled.fetched_at, 1_000);
    assert_eq!(rolled.data[0].name, "Saved 18");
    assert_eq!(rolled.failure, Some(super::FailureKind::BadData));

    // Experimental returning old set 18 when Set 19 is expected is also rejected.
    let exp_root = std::env::temp_dir().join(format!("swapper-exp-old-set-{}", uuid::Uuid::new_v4()));
    let exp_old = json!([{
        "id": "experimental:old18", "name": "Old 18", "set": 18,
        "source": "experimental", "source_url": "", "tier": "X", "units": [], "traits": []
    }]);
    let exp = rt
        .block_on(super::experimental_comps_with(&exp_root, false, 1_000, Some(19), async {
            Ok::<Value, String>(exp_old)
        }))
        .unwrap();
    assert!(exp.bundled);
    assert_eq!(exp.fetched_at, 0);
    let _ = std::fs::remove_dir_all(&root);
    let _ = std::fs::remove_dir_all(&exp_root);
}

#[test]
fn challenge_check_handles_multibyte_utf8_across_8192_bytes() {
    let mut bytes = vec![b'a'; 8191];
    bytes.extend_from_slice("é".as_bytes()); // 2-byte UTF-8 straddling byte 8192
    let html = String::from_utf8(bytes.clone()).unwrap();
    assert!(!super::is_challenge_page_bytes(&bytes));
    assert!(!super::is_challenge_page(&html));
    let mut body = vec![b'<'];
    body.extend_from_slice(&bytes);
    assert!(!super::looks_like_html_or_challenge(&body));
}

#[test]
fn peek_catalog_does_not_block_on_catalog_lock() {
    let root = std::env::temp_dir().join(format!("swapper-peek-cat-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let cat = test_catalog();
    super::cache::save_json(
        &root.join("tftacademy-assets-v4.json"),
        &super::Entry::fresh(100, cat),
    )
    .unwrap();
    // peek_catalog reads directly from disk even while CATALOG's mutex is held by an in-flight fetch.
    let peeked = rt.block_on(async {
        let _guard = super::CATALOG.hold_lock().await;
        tokio::time::timeout(std::time::Duration::from_millis(200), async {
            super::peek_catalog(&root)
        })
        .await
        .expect("peek_catalog must not wait on CATALOG lock")
    });
    assert_eq!(peeked.map(|c| c.assets.set), Some(19));
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn casita_legacy_slug_and_undercounted_list_protect_full_boards() {
    let catalog = test_catalog();
    let root = std::env::temp_dir().join(format!("swapper-casita-legacy-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let mut full_19 = parse::casita_detail(&casita_detail_state(), "edm-jax", Some(&catalog)).unwrap();
    full_19.set = Some(19);
    // Write legacy slug-only entry (no "19:" prefix).
    let mut legacy_store = super::CasitaDetails::default();
    legacy_store.entries.insert(
        "edm-jax".into(),
        super::Entry {
            fetched_at: 1_000,
            data: full_19.clone(),
            set: Some(19),
            patch: None,
            stale: false,
            bundled: false,
            old_set: false,
            failure: None,
            retry_after: None,
        },
    );
    super::cache::save_json(&root.join(super::CASITA_DETAILS_FILE), &legacy_store).unwrap();

    // Truncated refresh must not shadow the fuller legacy slug-only entry.
    let mut truncated = full_19.clone();
    truncated.units.truncate(2);
    let rejected = rt
        .block_on(super::casita_detail_with(
            &root,
            "edm-jax",
            Some(19),
            Some(9),
            1_000 + super::cache::TTL + 1,
            async { Ok::<_, super::TftError>(truncated.clone()) },
        ))
        .unwrap();
    assert!(rejected.stale);
    assert_eq!(rejected.fetched_at, 1_000);
    assert_eq!(rejected.data.units.len(), 9);
    assert_eq!(rejected.failure, Some(super::FailureKind::BadData));
    let on_disk = super::read_casita_details(&root).entries;
    assert!(!on_disk.contains_key("19:edm-jax"));
    assert_eq!(on_disk["edm-jax"].data.units.len(), 9);

    // Undercounted resolved list roster (unitCount: 4, resolved: 3) must use provider count 4
    // and reject a truncated 3-unit detail board, while accepting 4 raw champions.
    let list_state = casita_list_state();
    let (list_set, counts) = parse::casita_list_unit_counts(&list_state);
    assert_eq!(list_set, Some(19));
    assert_eq!(counts.get("jugg-vayne"), Some(&4));
    let list_comps = parse::casita_comps(&list_state, Some(&catalog)).unwrap();
    let vayne_row = list_comps.iter().find(|c| c.id == "lacasita:jugg-vayne").unwrap();
    assert_eq!(vayne_row.units.len(), 3); // resolved roster undercounts due to SET19_missing

    let mut vayne_full = full_19.clone();
    vayne_full.id = "lacasita:jugg-vayne".into();
    vayne_full.units.truncate(4);
    super::save_casita_detail(&root, Some(19), "jugg-vayne", &vayne_full, 2_000).unwrap();

    let mut vayne_trunc = vayne_full.clone();
    vayne_trunc.units.truncate(3);
    let kept = rt
        .block_on(super::casita_detail_with_counts(
            &root,
            "jugg-vayne",
            Some(19),
            counts.get("jugg-vayne").copied(),
            2_000 + super::cache::TTL + 1,
            async { Ok::<_, super::TftError>((vayne_trunc.clone(), None, Some((0, 0)))) },
        ))
        .unwrap();
    assert!(kept.stale);
    assert_eq!(kept.data.units.len(), 4);
    assert_eq!(kept.failure, Some(super::FailureKind::BadData));

    // 4 raw champions in payload (1 unresolved, 3 resolved) lowers usable count below saved 4 -> rejected.
    let unresolved = rt
        .block_on(super::casita_detail_with_counts(
            &root,
            "jugg-vayne",
            Some(19),
            counts.get("jugg-vayne").copied(),
            2_000 + super::cache::TTL + 2,
            async { Ok::<_, super::TftError>((vayne_trunc.clone(), Some(4), Some((1, 0)))) },
        ))
        .unwrap();
    assert!(unresolved.stale);
    assert_eq!(unresolved.fetched_at, 2_000);
    assert_eq!(unresolved.data.units.len(), 4);
    assert_eq!(unresolved.failure, Some(super::FailureKind::BadData));

    // When list count (4) and detail unitCount (3) differ, the higher count (4) is used.
    let mismatched_counts = rt
        .block_on(super::casita_detail_with_counts(
            &root,
            "jugg-vayne",
            Some(19),
            Some(4),
            2_000 + super::cache::TTL + 3,
            async { Ok::<_, super::TftError>((vayne_trunc.clone(), Some(3), Some((0, 0)))) },
        ))
        .unwrap();
    assert!(mismatched_counts.stale);
    assert_eq!(mismatched_counts.data.units.len(), 4);

    // A complete smaller board with no unresolved rows replaces the saved 4-unit board.
    let accepted = rt
        .block_on(super::casita_detail_with_counts(
            &root,
            "jugg-vayne",
            Some(19),
            Some(3),
            2_000 + super::cache::TTL + 4,
            async { Ok::<_, super::TftError>((vayne_trunc, Some(3), Some((0, 0)))) },
        ))
        .unwrap();
    assert!(!accepted.stale);
    assert_eq!(accepted.data.units.len(), 3);

    // A complete reply with a resolved duplicate champion (0 unresolved) replaces the saved board.
    let dup_state = json!({"casita-composition-page-v1": {"setId": 19, "tiers": [["S", [{
        "slug": "double", "name": "Double", "unitCount": 3, "mainChampion": {"apiName": "SET19_vi"},
        "champions": [
            {"apiName": "SET19_vi", "items": [], "stars": 2, "boardIndex": 25},
            {"apiName": "SET19_nasus", "items": ["TFT_Item_WarmogsArmor"], "stars": 3, "boardIndex": 1},
            {"apiName": "SET19_vi", "items": ["TFT_Item_ThiefsGloves"], "stars": 3, "boardIndex": 27}
        ]
    }]]]}});
    let dup_comp = parse::casita_detail(&dup_state, "double", Some(&catalog)).unwrap();
    let (dup_declared, dup_unresolved, dup_duplicates) =
        parse::casita_detail_counts(&dup_state, "double", Some(19), Some(&catalog));
    assert_eq!((dup_declared, dup_unresolved, dup_duplicates), (Some(3), 0, 1));
    let mut dup_saved = dup_comp.clone();
    dup_saved.units.push(super::model::Unit { api_name: "DA_Jax19".into(), stars: Some(2), items: vec![], board_index: Some(7) });
    super::save_casita_detail(&root, Some(19), "double", &dup_saved, 3_000).unwrap();
    let dup_replaced = rt
        .block_on(super::casita_detail_with_counts(
            &root,
            "double",
            Some(19),
            Some(3),
            3_000 + super::cache::TTL + 1,
            async { Ok::<_, super::TftError>((dup_comp, dup_declared, Some((dup_unresolved, dup_duplicates)))) },
        ))
        .unwrap();
    assert!(!dup_replaced.stale);
    assert_eq!(dup_replaced.data.units.len(), 2);
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn old_set_casita_detail_parses_native_ids_without_matching_catalog() {
    let catalog_19 = test_catalog();
    let state_18 = json!({"casita-composition-page-v1": {
        "setId": 18,
        "tiers": [["S", [{
            "slug": "old-ahri", "name": "Old Ahri",
            "mainChampion": {"apiName": "SET18_ahri", "displayName": "Ahri"},
            "champions": [
                {"apiName": "SET18_ahri", "items": ["TFT_Item_BlueBuff"], "stars": 2, "boardIndex": 21},
                {"apiName": "SET18_tank", "items": ["TFT_Item_WarmogsArmor"], "stars": 2, "boardIndex": 3}
            ]
        }]]]
    }});
    let parsed = parse::casita_detail_for_set(&state_18, "old-ahri", Some(18), Some(&catalog_19))
        .expect("old-set detail should parse native ids without matching catalog");
    assert_eq!(parsed.set, Some(18));
    assert_eq!(parsed.units.len(), 2);
    assert_eq!(parsed.units[0].api_name, "SET18_ahri");
    assert_eq!(parsed.units[0].items, vec!["TFT_Item_BlueBuff"]);
}

#[test]
fn unknown_current_set_does_not_overwrite_newer_saved_snapshot() {
    let root = std::env::temp_dir().join(format!("swapper-unknown-set-{}", uuid::Uuid::new_v4()));
    let cache = Cache::with_ttl("comps.json", 60);
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let comp = |set: u32, name: &str| {
        serde_json::from_value::<super::model::Comp>(json!({
            "id": "tftacademy:a", "name": name, "tier": "S",
            "source": "TFTAcademy", "source_url": "", "set": set, "units": []
        }))
        .unwrap()
    };
    let _ = rt
        .block_on(cache.load_entry_for_set(
            &root, false, 1_000, Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(19, "Saved 19")]) },
        ))
        .unwrap();
    // TTL expired, current set unknown (None), provider returns older Set 18.
    let unverified = rt
        .block_on(cache.load_entry_for_set(
            &root, false, 1_100, None,
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(18, "Returned 18")]) },
        ))
        .unwrap();
    assert_eq!(unverified.data[0].name, "Returned 18");
    assert!(unverified.stale && unverified.old_set);
    let saved = cache.peek::<Vec<super::model::Comp>>(&root).unwrap();
    assert_eq!(saved.set, Some(19));
    assert_eq!(saved.data[0].name, "Saved 19");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn provider_cooldown_blocks_repeat_request_until_expiry() {
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    use std::time::{Duration, Instant};
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let map = std::sync::Mutex::new(std::collections::BTreeMap::new());
    let base = Instant::now();
    let offset = AtomicU64::new(0);
    let now_fn = || base + Duration::from_secs(offset.load(Ordering::SeqCst));
    let calls = AtomicUsize::new(0);
    let url = "https://api-hc.metatft.com/tft-comps-api/comps_data?queue=1100";

    // First call hits 429 with Retry-After: 25.
    let first = rt.block_on(super::fetch_bytes_with_cooldown(
        &map,
        url,
        now_fn,
        || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Err(super::FetchError::RateLimited { retry_after: Some(25) })
        },
    ));
    assert!(matches!(first, Err(super::FetchError::RateLimited { retry_after: Some(25) })));
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    // Second call inside cooldown makes zero requests and reports remaining seconds.
    offset.store(10, Ordering::SeqCst);
    let second = rt.block_on(super::fetch_bytes_with_cooldown(
        &map,
        url,
        now_fn,
        || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(b"ok".to_vec())
        },
    ));
    assert!(matches!(second, Err(super::FetchError::Cooldown { retry_after: 15 })));
    assert_eq!(calls.load(Ordering::SeqCst), 1);

    // After cooldown expires, one request goes through.
    offset.store(25, Ordering::SeqCst);
    let third = rt.block_on(super::fetch_bytes_with_cooldown(
        &map,
        url,
        now_fn,
        || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok(b"ok".to_vec())
        },
    ));
    assert_eq!(third.unwrap(), b"ok".to_vec());
    assert_eq!(calls.load(Ordering::SeqCst), 2);

    // A shorter 5s cooldown must never shorten an active 60s cooldown.
    let map2 = std::sync::Mutex::new(std::collections::BTreeMap::new());
    super::record_cooldown_in(&map2, "api-hc.metatft.com", base, Some(60));
    super::record_cooldown_in(&map2, "api-hc.metatft.com", base + Duration::from_secs(2), Some(5));
    let err = super::check_cooldown_in(&map2, "api-hc.metatft.com", base + Duration::from_secs(2)).unwrap_err();
    assert!(matches!(err, super::FetchError::Cooldown { retry_after: 58 }));
}

#[test]
fn untagged_reply_from_declaring_source_keeps_snapshot_and_non_declaring_refreshes() {
    let root = std::env::temp_dir().join(format!("swapper-declaring-set-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let comp = |set: Option<u32>, name: &str| {
        serde_json::from_value::<super::model::Comp>(json!({
            "id": "tftacademy:a", "name": name, "tier": "S",
            "source": "TFTAcademy", "source_url": "", "set": set, "units": []
        }))
        .unwrap()
    };

    // Declaring source: untagged reply is BadData and keeps saved snapshot.
    let declaring = Cache::with_ttl("decl.json", 60).declaring_set();
    let _ = rt
        .block_on(declaring.load_entry_for_set(
            &root, false, 1_000, Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(Some(19), "Saved 19")]) },
        ))
        .unwrap();
    let rejected = rt
        .block_on(declaring.load_entry_for_set(
            &root, false, 1_100, Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(None, "Untagged")]) },
        ))
        .unwrap();
    assert!(rejected.stale);
    assert_eq!(rejected.failure, Some(super::FailureKind::BadData));
    assert_eq!(rejected.data[0].name, "Saved 19");
    assert_eq!(declaring.peek::<Vec<super::model::Comp>>(&root).unwrap().data[0].name, "Saved 19");

    // Non-declaring source: untagged reply refreshes normally.
    let non_declaring = Cache::with_ttl("nodecl.json", 60);
    let _ = rt
        .block_on(non_declaring.load_entry_for_set(
            &root, false, 1_000, Some(19),
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(Some(19), "Old 19")]) },
        ))
        .unwrap();
    let refreshed = rt
        .block_on(non_declaring.load_entry_for_set(
            &root, false, 1_100, None,
            |comps: &Vec<super::model::Comp>| super::comps_meta(comps),
            async { Ok::<_, super::TftError>(vec![comp(None, "Fresh Untagged")]) },
        ))
        .unwrap();
    assert!(!refreshed.stale);
    assert_eq!(refreshed.data[0].name, "Fresh Untagged");
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn bamboo_next_set_native_board_loads_with_next_set_planner_code() {
    let mut catalog = test_catalog();
    catalog.assets.set = 20;
    let mut fixture = bamboo_fixture();
    let mut native_comp = fixture["comps"][0].clone();
    native_comp["tc"] = json!("024024473f63fa43743f442420435000TFTSet20");
    fixture["comps"] = json!([native_comp]);
    let (comps, _, _) = parse::bamboo(&fixture, &catalog)
        .expect("native Bamboo board should load with a next-set planner code");
    assert_eq!(comps.len(), 1);
    assert_eq!(comps[0].set, Some(20));
    assert!(!comps[0].units.is_empty());
}

#[test]
fn bamboo_empty_tips_without_saved_tips_reports_bad_data_and_keeps_comps() {
    let catalog = test_catalog();
    let root = std::env::temp_dir().join(format!("swapper-bamboo-notips-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let (comps, _, items) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    let guide = rt
        .block_on(super::bamboo_tips_with(&root, false, 5_000, Some(19), async {
            Ok::<_, super::TftError>((comps.clone(), vec![], items.clone()))
        }))
        .unwrap();
    assert!(guide.tips.is_empty());
    assert!(guide.stale);
    assert_eq!(guide.failure, Some(super::FailureKind::BadData));
    // Comps remain cached and usable even when the tips reply was empty.
    let cached_comps = rt
        .block_on(super::bamboo_comps_with(&root, false, 5_010, Some(19), async {
            Err::<(Vec<super::model::Comp>, Vec<super::model::BambooTip>, std::collections::BTreeMap<String, super::model::BambooChampionItems>), _>(
                super::TftError::Final("should hit cache".into()),
            )
        }))
        .unwrap();
    assert!(!cached_comps.stale);
    assert!(!cached_comps.data.comps.is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn bamboo_stale_tips_explicit_retry_bypasses_fresh_cache() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let catalog = test_catalog();
    let root = std::env::temp_dir().join(format!("swapper-bamboo-retry-{}", uuid::Uuid::new_v4()));
    let rt = tokio::runtime::Runtime::new().unwrap();
    let (comps, tips, items) = parse::bamboo(&bamboo_fixture(), &catalog).unwrap();
    let _ = rt
        .block_on(super::bamboo_comps_with(&root, false, 5_000, Some(19), async {
            Ok::<_, super::TftError>((comps.clone(), tips.clone(), items.clone()))
        }))
        .unwrap();
    // Fresh comps with empty tips -> cached with tips_stale = true.
    let _ = rt
        .block_on(super::bamboo_comps_with(&root, true, 6_000, Some(19), async {
            Ok::<_, super::TftError>((comps.clone(), vec![], items.clone()))
        }))
        .unwrap();

    // Non-refresh read inside TTL returns stale tips with 0 requests and no unreachable failure.
    let calls = AtomicUsize::new(0);
    let cached = rt
        .block_on(super::bamboo_tips_with(&root, false, 6_100, Some(19), async {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok((comps.clone(), tips.clone(), items.clone()))
        }))
        .unwrap();
    assert!(cached.stale);
    assert_eq!(cached.failure, None);
    assert_eq!(calls.load(Ordering::SeqCst), 0);

    // Explicit retry bypasses the fresh 30-min cache, makes 1 request, and heals tips.
    let healed = rt
        .block_on(super::bamboo_tips_with(&root, true, 6_100, Some(19), async {
            calls.fetch_add(1, Ordering::SeqCst);
            Ok((comps.clone(), tips.clone(), items.clone()))
        }))
        .unwrap();
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    assert!(!healed.stale);
    assert_eq!(healed.fetched_at, 6_100);

    // Failed explicit retry keeps saved tips and reports the failure kind.
    let failed = rt
        .block_on(super::bamboo_tips_with(&root, true, 6_200, Some(19), async {
            Err(super::TftError::from(super::FetchError::Transport("down".into())))
        }))
        .unwrap();
    assert!(failed.stale);
    assert_eq!(failed.failure, Some(super::FailureKind::Offline));
    assert!(!failed.tips.is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn fetch_accepts_a_page_larger_than_two_megabytes() {
    use std::io::{Read, Write};
    // Bamboo's page grew to 2.3 MB and the old 2 MB cap left Tech Vault on saved tips.
    const SIZE: usize = 3 * 1024 * 1024;
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 4096]).unwrap();
        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {SIZE}\r\nConnection: close\r\n\r\n").unwrap();
        let _ = stream.write_all(&vec![b'a'; SIZE]);
    });
    let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
    let body = rt.block_on(super::fetch_bytes(&url));
    server.join().unwrap();
    assert_eq!(body.map(|bytes| bytes.len()).ok(), Some(SIZE));
}
