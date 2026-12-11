use super::model::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

const ACADEMY: &str = "https://tftacademy.com";
const META: &str = "https://www.metatft.com";
const HANDBOOK: &str = "https://tfthandbook.com";
const ICONS: &str = "https://assets.tftacademy.com";

fn text(value: &Value) -> Option<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn identifier(value: &Value) -> Option<&str> {
    text(value).filter(|id| {
        id.len() <= 160
            && id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
    })
}

fn ids(value: &Value) -> impl Iterator<Item = &str> {
    list(value).iter().filter_map(identifier)
}

fn list(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

fn number<T: TryFrom<u64>>(value: &Value) -> Option<T> {
    value.as_u64().and_then(|n| T::try_from(n).ok())
}

fn nonempty<T>(rows: Vec<T>, label: &str) -> Result<Vec<T>, String> {
    if rows.is_empty() {
        Err(format!("{label} returned no usable rows"))
    } else {
        Ok(rows)
    }
}

pub(super) fn academy_set(champions: &Value) -> Result<u32, String> {
    // The unqualified champions endpoint defaults to the live set and labels each row.
    list(&champions["champions"])
        .iter()
        .find_map(|row| number(&row["set"]).filter(|&set| set > 0))
        .ok_or_else(|| "TFTAcademy champions did not identify the live set".into())
}

fn asset_map(rows: &[Value], directory: &str) -> AssetMap {
    rows.iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            let augment = directory == "augments";
            Some((
                api_name.into(),
                Asset {
                    name: text(&row["name"])?.into(),
                    icon_url: (!directory.is_empty())
                        .then(|| format!("{ICONS}/{directory}/{api_name}.webp")),
                    description: augment.then(|| text(&row["description"]).map(str::to_owned)).flatten(),
                    tier: augment.then(|| number(&row["tier"])).flatten(),
                },
            ))
        })
        .collect()
}

pub(super) fn catalog(
    set: u32,
    champions: &Value,
    items: &Value,
    augments: &Value,
    wisps: &Value,
    traits: &Value,
) -> Result<Catalog, String> {
    let champions = list(&champions["champions"]);
    let items = list(&items["items"]);
    let augments = list(&augments["augments"]);
    let traits = list(&traits["traits"]);
    let assets = Assets {
        set,
        champions: asset_map(champions, "champions/champion_icons"),
        items: asset_map(items, "items"),
        augments: asset_map(augments, "augments"),
        wisps: asset_map(list(&wisps["wisps"]), ""),
        traits: asset_map(traits, "traits"),
        champion_costs: champions
            .iter()
            .filter_map(|row| Some((identifier(&row["apiName"])?.into(), number(&row["cost"])?)))
            .collect(),
        trait_colors: traits
            .iter()
            .filter_map(|row| {
                Some((
                    identifier(&row["apiName"])?.into(),
                    list(&row["colors"]).iter().filter_map(number).collect(),
                ))
            })
            .collect(),
        champion_cards: champions
            .iter()
            .filter_map(|row| Some((identifier(&row["apiName"])?.into(), champion_card(row))))
            .collect(),
    };
    if assets.champions.is_empty()
        || assets.items.is_empty()
        || assets.augments.is_empty()
        || assets.traits.is_empty()
        || !wisps["wisps"].is_array()
    {
        return Err("TFTAcademy returned an incomplete asset catalog".into());
    }

    let champion_traits = champions
        .iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            let traits = row["traitContributions"]
                .as_object()?
                .iter()
                .filter_map(|(id, count)| Some((id.clone(), number(count)?)))
                .collect();
            Some((api_name.into(), traits))
        })
        .collect();
    let trait_breakpoints = traits
        .iter()
        .filter_map(|row| {
            let api_name = identifier(&row["apiName"])?;
            Some((
                api_name.into(),
                list(&row["breakpoints"])
                    .iter()
                    .filter_map(number)
                    .collect(),
            ))
        })
        .collect();
    let item_traits = items
        .iter()
        .filter_map(|row| {
            Some((
                identifier(&row["apiName"])?.into(),
                identifier(&row["trait"])?.into(),
            ))
        })
        .collect();
    let augment_tiers = augments
        .iter()
        .filter_map(|row| Some((identifier(&row["apiName"])?.into(), number(&row["tier"])?)))
        .collect();
    let legends = augments
        .iter()
        .filter_map(|row| {
            let id = identifier(&row["apiName"])?;
            is_legend(id, row, None).then(|| id.to_ascii_lowercase())
        })
        .collect();

    Ok(Catalog {
        assets,
        champion_traits,
        trait_breakpoints,
        item_traits,
        augment_tiers,
        legends,
    })
}

fn clip(value: &Value, max_chars: usize) -> Option<String> {
    let text = text(value)?;
    let clipped: String = text.chars().take(max_chars).collect();
    let clipped = clipped.trim().to_owned();
    (!clipped.is_empty()).then_some(clipped)
}

fn stat_num(stats: &Value, key: &str) -> Option<f32> {
    let number = stats.get(key)?.as_f64().filter(|number| number.is_finite())?;
    (0.0..=100_000.0).contains(&number).then_some(number as f32)
}

fn champion_stats(stats: &Value) -> Option<ChampionStats> {
    if !stats.is_object() {
        return None;
    }
    let range = stat_num(stats, "range").filter(|range| (0.0..=30.0).contains(range));
    let parsed = ChampionStats {
        hp: stat_num(stats, "hp"),
        ad: stat_num(stats, "ad"),
        armor: stat_num(stats, "ar"),
        mr: stat_num(stats, "mr"),
        attack_speed: stat_num(stats, "as"),
        range: range.map(|range| range.round() as u8),
    };
    (parsed != ChampionStats::default()).then_some(parsed)
}

fn mana_stat(stats: &Value, key: &str) -> Option<u16> {
    stats[key]
        .as_f64()
        .filter(|mana| mana.is_finite() && (0.0..=10_000.0).contains(mana))
        .map(|mana| mana.round() as u16)
}

fn unlock_text(row: &Value) -> Option<String> {
    ["unlockCondition", "unlock", "unlockText"]
        .iter()
        .find_map(|key| clip(&row[key], 400))
}

fn champion_card(row: &Value) -> ChampionCard {
    let ability_name = clip(&row["abilityName"], 80);
    let ability = clip(&row["ability"], 2000);
    let ability_icon = (ability_name.is_some() || ability.is_some())
        .then(|| identifier(&row["apiName"]))
        .flatten()
        .map(|id| format!("{ICONS}/champions/champion_abilities/{id}.webp"));
    ChampionCard {
        role: clip(&row["role"], 80),
        ability_name,
        ability,
        ability_icon,
        mana: mana_stat(&row["stats"], "mana"),
        mana_start: mana_stat(&row["stats"], "manaStart"),
        unlock: unlock_text(row),
        recommended: ids(&row["recommendedItems"]).take(12).map(str::to_owned).collect(),
        stats: champion_stats(&row["stats"]),
    }
}

fn academy_units(value: &Value) -> Vec<Unit> {
    list(value)
        .iter()
        .filter_map(|unit| {
            Some(Unit {
                api_name: identifier(&unit["apiName"])?.into(),
                stars: number(&unit["stars"]),
                items: ids(&unit["items"]).map(str::to_owned).collect(),
                board_index: number(&unit["boardIndex"]),
            })
        })
        .collect()
}

pub(super) fn academy_comps(data: &Value, catalog: Option<&Catalog>) -> Result<Vec<Comp>, String> {
    let comps = list(&data["guides"])
        .iter()
        .filter_map(|row| {
            let slug = identifier(&row["compSlug"])?;
            let set = number(&row["set"]);
            let catalog = catalog.filter(|catalog| Some(catalog.assets.set) == set);
            let units = academy_units(&row["finalComp"]);
            let stage_tips = list(&row["tips"])
                .iter()
                .filter_map(|tip| {
                    Some(StageTip {
                        stage: text(&tip["stage"])?.into(),
                        tip: tip["tip"].as_str().filter(|tip| !tip.trim().is_empty())?.into(),
                    })
                })
                .collect();
            let mut seen = BTreeSet::new();
            let augments = ["augments", "overlayAugments"]
                .into_iter()
                .flat_map(|key| list(&row[key]))
                .filter(|row| row["disabled"].as_bool() != Some(true))
                .filter_map(|row| identifier(&row["apiName"]))
                .filter(|id| seen.insert(*id))
                .map(str::to_owned)
                .collect();
            Some(Comp {
                id: format!("tftacademy:{slug}"),
                name: text(&row["title"])?.into(),
                tier: text(&row["tier"]).map(str::to_owned),
                source: Source::TftAcademy,
                source_url: format!("{ACADEMY}/tierlist/comps/{slug}"),
                set,
                traits: catalog.map_or_else(Vec::new, |catalog| academy_traits(&units, catalog)),
                units,
                augments,
                stage_tips,
                style: text(&row["style"]).map(str::to_owned),
                difficulty: text(&row["difficulty"]).map(str::to_owned),
                main_champion: identifier(&row["mainChampion"]["apiName"]).map(str::to_owned),
                early_units: academy_units(&row["earlyComp"]),
                carousel: list(&row["carousel"])
                    .iter()
                    .filter_map(|item| identifier(&item["apiName"]).map(str::to_owned))
                    .collect(),
                alt_builds: academy_units(&row["altBuilds"]),
            })
        })
        .collect();
    nonempty(comps, "TFTAcademy comps")
}

fn academy_traits(units: &[Unit], catalog: &Catalog) -> Vec<Trait> {
    let mut counts = BTreeMap::<_, u32>::new();
    let mut seen = BTreeSet::new();
    for unit in units.iter().filter(|unit| seen.insert(&unit.api_name)) {
        if let Some(traits) = catalog.champion_traits.get(&unit.api_name) {
            for (id, count) in traits {
                *counts.entry(id).or_default() += u32::from(*count);
            }
        }
        for trait_id in unit
            .items
            .iter()
            .filter_map(|item| catalog.item_traits.get(item))
        {
            *counts.entry(trait_id).or_default() += 1;
        }
    }
    counts
        .into_iter()
        .filter_map(|(id, count)| {
            let level = catalog
                .trait_breakpoints
                .get(id)?
                .iter()
                .filter(|&&threshold| u32::from(threshold) <= count)
                .count();
            (level > 0).then(|| Trait {
                api_name: id.clone(),
                level: level as u8,
            })
        })
        .collect()
}

fn csv(value: &Value) -> impl Iterator<Item = &str> {
    value
        .as_str()
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|part| !part.is_empty())
}

pub(super) fn meta_comps(
    data: &Value,
    augment_data: Option<&Value>,
    catalog: Option<&Catalog>,
) -> Result<Vec<Comp>, String> {
    let set = text(&data["tft_set"])
        .and_then(|set| set.strip_prefix("TFTSet"))
        .and_then(|set| set.parse().ok());
    let catalog = catalog.filter(|catalog| Some(catalog.assets.set) == set);
    let augment_data = augment_data.filter(|augments| {
        augments["cluster_id"].is_u64()
            && augments["cluster_id"] == data["cluster_id"]
            && augments["tft_set"] == data["tft_set"]
    });
    let rows = data
        .pointer("/results/data/cluster_details")
        .and_then(Value::as_object)
        .ok_or("MetaTFT comps missing cluster details")?;
    let comps = rows
        .iter()
        .filter_map(|(cluster, row)| {
            cluster.parse::<u64>().ok()?;
            let name = list(&row["name"])
                .iter()
                .filter_map(|part| {
                    let id = identifier(&part["name"])?;
                    let asset = catalog.and_then(|catalog| {
                        catalog
                            .assets
                            .champions
                            .get(id)
                            .or_else(|| catalog.assets.traits.get(id))
                            .or_else(|| catalog.assets.augments.get(id))
                    });
                    Some(asset.map_or(id, |asset| asset.name.as_str()))
                })
                .collect::<Vec<_>>()
                .join(" ");
            let name = if name.is_empty() {
                text(&row["name_string"])?.into()
            } else {
                name
            };
            let stars = ids(&row["stars"]).collect::<BTreeSet<_>>();
            let four_stars = ids(&row["stars_4"]).collect::<BTreeSet<_>>();
            let units = csv(&row["units_string"])
                .map(|id| {
                    let items = list(&row["builds"])
                        .iter()
                        .filter(|build| identifier(&build["unit"]) == Some(id))
                        .map(|build| {
                            ids(&build["buildName"])
                                .map(str::to_owned)
                                .collect::<Vec<_>>()
                        })
                        .find(|items| !items.is_empty())
                        .unwrap_or_default();
                    let stars = if four_stars.contains(id) {
                        4
                    } else if stars.contains(id) {
                        3
                    } else {
                        2
                    };
                    Unit {
                        api_name: id.into(),
                        stars: Some(stars),
                        items,
                        board_index: None,
                    }
                })
                .collect();
            let traits = csv(&row["traits_string"])
                .filter_map(|part| {
                    let (id, level) = part.rsplit_once('_')?;
                    let level: u8 = level.parse().ok()?;
                    (level > 0).then(|| Trait {
                        api_name: id.into(),
                        level,
                    })
                })
                .collect();
            // MetaTFT's site uses these thresholds with its selected average placement.
            let tier = row["overall"]["avg"].as_f64().map(|avg| {
                match avg {
                    p if p < 4.25 => "S",
                    p if p < 4.5 => "A",
                    p if p < 4.75 => "B",
                    p if p < 5.0 => "C",
                    _ => "D",
                }
                .into()
            });
            let augments = list(&row["top_augments"])
                .iter()
                .filter_map(|row| identifier(&row["aug"]));
            let recommendations = augment_data.into_iter().flat_map(|data| {
                list(&data["results"][cluster.as_str()]["augments"])
                    .iter()
                    .filter_map(|row| identifier(&row["id"]))
            });
            Some(Comp {
                id: format!("metatft:{cluster}"),
                name,
                tier,
                source: Source::MetaTft,
                source_url: format!("{META}/comps#row_{cluster}"),
                set,
                units,
                traits,
                augments: augments
                    .chain(recommendations)
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .map(str::to_owned)
                    .collect(),
                stage_tips: Vec::new(),
                style: text(&row["levelling"]).map(str::to_owned),
                difficulty: None,
                main_champion: list(&row["name"])
                    .iter()
                    .filter(|part| part["type"] == "unit")
                    .find_map(|part| identifier(&part["name"]).map(str::to_owned)),
                early_units: Vec::new(),
                carousel: Vec::new(),
                alt_builds: Vec::new(),
            })
        })
        .collect();
    nonempty(comps, "MetaTFT comps")
}

/// Maps MetaTFT's 1-indexed bottom-to-top hex cell (`cell_1`..=`cell_28`)
/// to our 0-indexed front-to-back board index (`0`..=`27`):
/// `m = (n - 1) / 7`, `g = (n - 1) % 7 + 1`, `27 - ((1 + m) * 7 - g) == (3 - m) * 7 + (n - 1) % 7`.
pub(super) fn meta_cell_to_board_index(cell: &str) -> Option<u8> {
    let n: u8 = cell.strip_prefix("cell_")?.parse().ok()?;
    if !(1..=28).contains(&n) {
        return None;
    }
    let zero = n - 1;
    Some((3 - zero / 7) * 7 + zero % 7)
}

pub(super) fn meta_positions(
    detail: &Value,
    units: &[Unit],
    catalog: Option<&Catalog>,
) -> BTreeMap<String, u8> {
    let Some(units_pos) = detail
        .pointer("/results/positioning/units")
        .and_then(Value::as_object)
    else {
        return BTreeMap::new();
    };
    let build_rank: BTreeMap<&str, usize> = list(&detail["results"]["builds"])
        .iter()
        .filter_map(|row| identifier(&row["unit"]))
        .enumerate()
        .fold(BTreeMap::new(), |mut map, (index, id)| {
            map.entry(id).or_insert(index);
            map
        });
    let mut order: Vec<usize> = (0..units.len()).collect();
    order.sort_by_key(|&idx| {
        let unit = &units[idx];
        let build = build_rank.get(unit.api_name.as_str()).copied();
        let has_items = !unit.items.is_empty();
        let cost = catalog
            .and_then(|cat| cat.assets.champion_costs.get(&unit.api_name).copied())
            .unwrap_or(0);
        (
            build.is_none(),
            build.unwrap_or(usize::MAX),
            !has_items,
            std::cmp::Reverse(cost),
            idx,
        )
    });
    let mut occupied = [false; 28];
    let mut placed = BTreeMap::new();
    for idx in order {
        let api_name = &units[idx].api_name;
        let Some(entry) = units_pos.get(api_name) else {
            continue;
        };
        let mut candidates: Vec<(u64, u8)> = list(&entry["positions"])
            .iter()
            .filter_map(|row| {
                let board_index = meta_cell_to_board_index(row["cell"].as_str()?)?;
                let count = row["count"].as_u64().unwrap_or(0);
                Some((count, board_index))
            })
            .collect();
        candidates.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((_, board_index)) = candidates
            .into_iter()
            .find(|&(_, index)| !occupied[index as usize])
        {
            occupied[board_index as usize] = true;
            placed.insert(api_name.clone(), board_index);
        }
    }
    placed
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 160
        && id.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn unit_list(value: &Value) -> Vec<String> {
    value
        .as_str()
        .unwrap_or_default()
        .split('&')
        .map(str::trim)
        .filter(|id| valid_id(id))
        .map(str::to_owned)
        .collect()
}

fn level_number(value: &Value) -> Option<u8> {
    value
        .as_u64()
        .and_then(|level| u8::try_from(level).ok())
        .or_else(|| text(value)?.parse().ok())
}

/// Best board at levels 8, 9 and 10. Share comes from `final_levels` (players who
/// end the game at that level). The board and its average placement come from the
/// most-played row in `options`. Units added at 9 and 10 are those missing from
/// the level 8 board.
pub(super) fn meta_level_boards(detail: &Value) -> Vec<LevelBoard> {
    let results = &detail["results"];
    let finals = list(&results["final_levels"]);
    let total: f64 = finals.iter().filter_map(|row| row["count"].as_f64()).sum();
    let options = results["options"].as_object();
    let mut base = BTreeSet::new();
    let mut boards = Vec::new();
    for level in [8u8, 9, 10] {
        let key = level.to_string();
        let rows = options
            .and_then(|options| options.get(&key))
            .map(list)
            .unwrap_or(&[]);
        let Some(best) = rows.iter().max_by(|left, right| {
            let count = |row: &&Value| row["count"].as_f64().unwrap_or(0.0);
            count(left).total_cmp(&count(right))
        }) else {
            continue;
        };
        let units = unit_list(&best["units_list"]);
        if units.is_empty() {
            continue;
        }
        let played = finals.iter().find(|row| level_number(&row["level"]) == Some(level));
        let count = played.and_then(|row| row["count"].as_f64()).unwrap_or(0.0);
        let avg = best["avg"]
            .as_f64()
            .or_else(|| played.and_then(|row| row["avg"].as_f64()))
            .filter(|avg| avg.is_finite())
            .unwrap_or(0.0) as f32;
        let added = if level == 8 {
            base = units.iter().cloned().collect();
            Vec::new()
        } else {
            units.iter().filter(|id| !base.contains(*id)).cloned().collect()
        };
        boards.push(LevelBoard {
            level,
            avg,
            share: if total > 0.0 { (count / total) as f32 } else { 0.0 },
            units,
            added,
        });
    }
    boards
}

/// Most common level at each stage-round in `results.levels`. Repeated levels are dropped.
/// The first step at level 8 or higher is the roll point.
pub(super) fn meta_level_curve(detail: &Value) -> Vec<LevelStep> {
    let mut best: BTreeMap<(u8, u8), (u64, u8)> = BTreeMap::new();
    for row in list(&detail["results"]["levels"]) {
        let Some(stage) = level_number(&row["stage"]) else { continue };
        let Some(round) = level_number(&row["round"]) else { continue };
        let Some(level) = level_number(&row["level"]) else { continue };
        if !(2..=6).contains(&stage) || !(1..=10).contains(&level) {
            continue;
        }
        let count = row["count"].as_u64().unwrap_or(0);
        best.entry((stage, round))
            .and_modify(|slot| { if count > slot.0 { *slot = (count, level); } })
            .or_insert((count, level));
    }
    let mut last = None;
    let steps: Vec<(u8, u8, u8)> = best
        .into_iter()
        .filter_map(|((stage, round), (_, level))| {
            if last == Some(level) { return None; }
            last = Some(level);
            Some((stage, round, level))
        })
        .take(6)
        .collect();
    let roll = steps.iter().find(|(_, _, level)| *level >= 8).map(|(_, _, level)| *level);
    steps.into_iter().map(|(stage, round, level)| LevelStep {
        label: format!("{stage}-{round}"),
        roll: roll == Some(level),
        level,
    }).collect()
}

/// Same main carry, then the comp whose board shares the most units.
/// Needs at least half of the smaller board and three units, so a shared carry alone does not match.
pub(super) fn best_meta_cluster<'a>(main: Option<&str>, units: &[&str], comps: &'a [Comp]) -> Option<&'a str> {
    let wanted: BTreeSet<&str> = units.iter().copied().collect();
    if wanted.is_empty() {
        return None;
    }
    comps
        .iter()
        .filter(|comp| main.is_none_or(|main| comp.main_champion.as_deref() == Some(main)))
        .filter_map(|comp| {
            let theirs: BTreeSet<&str> = comp.units.iter().map(|unit| unit.api_name.as_str()).collect();
            let shared = wanted.intersection(&theirs).count();
            let smaller = wanted.len().min(theirs.len());
            (shared >= 3 && shared * 2 >= smaller).then_some((shared, comp))
        })
        .max_by_key(|(shared, comp)| (*shared, std::cmp::Reverse(comp.id.as_str())))
        .and_then(|(_, comp)| comp.id.strip_prefix("metatft:"))
}

fn legend_label(value: &Value) -> bool {
    text(value).is_some_and(|text| text.eq_ignore_ascii_case("Legend"))
}

fn is_legend(id: &str, row: &Value, legends: Option<&BTreeSet<String>>) -> bool {
    let id = id.to_ascii_lowercase();
    id.starts_with("tft9_legend_augment_")
        || legend_label(&row["rarity"])
        || legend_label(&row["tier"])
        || legend_label(&row["augmenttier"])
        || legends.is_some_and(|legends| legends.contains(&id))
}

fn rating(id: &str, tier: &str, provider: Source, source_url: &str) -> AugmentRating {
    AugmentRating {
        augment_api_name: id.into(),
        provider,
        source_url: source_url.into(),
        tier: Some(tier.into()),
        avg_placement: None,
        pick_rate: None,
    }
}

fn latest<'a, K: Ord>(
    rows: &'a [Value],
    group: impl Fn(&'a Value) -> Option<K>,
) -> BTreeMap<K, &'a Value> {
    let mut latest = BTreeMap::<_, &Value>::new();
    for row in rows {
        if let Some(key) = group(row) {
            if row["tier"].is_object()
                && latest
                    .get(&key)
                    .is_none_or(|prior| text(&prior["updated"]) < text(&row["updated"]))
            {
                latest.insert(key, row);
            }
        }
    }
    latest
}

fn tiers(row: &Value) -> impl Iterator<Item = (&str, &str)> {
    row["tier"]
        .as_object()
        .into_iter()
        .flatten()
        .flat_map(|(tier, rows)| ids(rows).map(move |id| (tier.as_str(), id)))
}

pub(super) fn academy_ratings(
    data: &Value,
    legends: Option<&BTreeSet<String>>,
) -> Result<Vec<AugmentRating>, String> {
    let groups = latest(list(&data["augments_tierlists"]), |row| {
        (row["stage"].as_str() == Some("All"))
            .then(|| number::<u8>(&row["augmenttier"]))
            .flatten()
    });
    let rows = groups
        .into_values()
        .flat_map(|row| {
            tiers(row)
                .filter(|(_, id)| !is_legend(id, row, legends))
                .map(|(tier, id)| {
                    rating(
                        id,
                        tier,
                        Source::TftAcademy,
                        "https://tftacademy.com/tierlist/augments",
                    )
                })
        })
        .collect();
    nonempty(rows, "TFTAcademy augment tiers")
}

pub(super) fn academy_items(data: &Value) -> Result<Vec<ItemTier>, String> {
    let groups = latest(list(&data["items_tierlists"]), |row| text(&row["type"]));
    let rows = groups
        .into_iter()
        .flat_map(|(category, row)| {
            tiers(row).map(move |(tier, id)| ItemTier {
                item_api_name: id.into(),
                category: category.into(),
                tier: tier.into(),
                provider: Source::TftAcademy,
                source_url: format!("{ACADEMY}/tierlist/items"),
            })
        })
        .collect();
    nonempty(rows, "TFTAcademy item tiers")
}

pub(super) fn meta_ratings(
    data: &Value,
    legends: Option<&BTreeSet<String>>,
) -> Result<Vec<AugmentRating>, String> {
    let tiers = list(&data["content"]["content"]["tierList"]);
    let rows = tiers
        .iter()
        .filter_map(|row| Some((text(&row["label"])?, list(&row["content"]))))
        .flat_map(|(tier, rows)| {
            rows.iter().filter_map(move |row| {
                let id = identifier(&row["id"])?;
                (row["type"].as_str() == Some("augment") && !is_legend(id, row, legends)).then(
                    || {
                        rating(
                            id,
                            tier,
                            Source::MetaTft,
                            "https://www.metatft.com/augments",
                        )
                    },
                )
            })
        })
        .collect();
    nonempty(rows, "MetaTFT augment tiers")
}

pub(super) fn handbook_ratings(
    data: &Value,
    catalog: &Catalog,
) -> Result<Vec<AugmentRating>, String> {
    let mut indexed = BTreeMap::new();
    for (id, asset) in &catalog.assets.augments {
        if let Some(rarity) = catalog.augment_tiers.get(id) {
            let key = (*rarity, asset.name.to_lowercase());
            indexed
                .entry(key)
                .and_modify(|id| *id = None)
                .or_insert(Some(id.as_str()));
        }
    }
    let mut seen = BTreeSet::new();
    let rows = list(data)
        .iter()
        .filter_map(|row| {
            let fields = &row["fields"];
            let rarity = match fields["Name"].as_str()? {
                "S Tier Silver Augments" => 1,
                "S Tier Gold Augments" => 2,
                "S Tier Prismatic Augments" => 3,
                _ => return None,
            };
            Some((rarity, list(&fields["Augment Name (from S Tier Augments)"])))
        })
        .flat_map(|(rarity, rows)| {
            rows.iter()
                .filter_map(move |row| Some((rarity, text(row)?.to_lowercase())))
        })
        .filter_map(|key| {
            let id = indexed.get(&key).copied().flatten()?;
            (!is_legend(id, &Value::Null, Some(&catalog.legends)) && seen.insert(id)).then(|| {
                rating(
                    id,
                    "S",
                    Source::TftHandbook,
                    &format!("{HANDBOOK}/augments"),
                )
            })
        })
        .collect();
    nonempty(rows, "TFT Handbook augment tiers")
}
