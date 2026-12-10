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
        "apiName": "DA_Vayne19", "name": "Vayne", "set": 19, "cost": 4, "traitContributions": {"DA_Jazz19": 1}
    }]});
    let items = json!({"items": [{"apiName": "DA_Jazz19_Emblem", "name": "Jazz Emblem", "trait": "DA_Jazz19"}]});
    let augments = json!({"augments": [
        {"apiName": "DA_FlowingTears", "name": "Flowing Tears", "tier": 1},
        {"apiName": "DA_LegendExample", "name": "Legend Example", "tier": 1, "rarity": "Legend"}
    ]});
    let wisps = json!({"wisps": [{"apiName": "DA_MoonlightRitual18", "name": "Moonlight Ritual"}]});
    let traits =
        json!({"traits": [{"apiName": "DA_Jazz19", "name": "Jazz", "breakpoints": [2, 4], "colors": [1, 5]}]});
    let set = parse::academy_set(&champions).unwrap();
    let catalog = parse::catalog(set, &champions, &items, &augments, &wisps, &traits).unwrap();
    assert_eq!(catalog.assets.champion_costs["DA_Vayne19"], 4);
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
