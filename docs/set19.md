# TFT Set 19 migration checklist

Refresh the native overlay’s Explorer fixture in `src-tauri/src/overlay/render/tft/stats.rs` and check the item picker's `DA_Component_` prefix at rollover.

The overlay sheet exporter includes Set 19 reward icons and rarity, XP, pool and stage damage data. Check those tables and the reward columns in `src-tauri/src/overlay/render/tft/paint/sheets.rs` at rollover.

Check Golden Egg and Cheat Code rarity, Heartsteel thresholds and the opening encounter portrait at rollover. Refresh the encounter rules in `scripts/build-tft-overlay-tools.mjs` against the patch notes and [LoLCHESS opening encounters](https://lolchess.gg/rewards/set19/opening-encounters?hl=en) at rollover.

Native Tools embeds `src-tauri/src/overlay/render/tft/tools.json`. Run `node scripts/build-tft-overlay-tools.mjs` after updating the Set 19 tool, emblem, loot and odds sources. Check the sheet icon IDs in the exporter and the standard cost range in `tools.rs`. Run `node --test src/full-app/tft/overlayTools.test.mjs src/full-app/tft/overlayToolsRewards.test.mjs` to check parity and structured reward rows. The `prismatic` sheet also exports structured `quest` goals and completion `reward` text (`PRISMATIC_QUESTS`), stage metadata (`stage`, `kind`), and tooltip-verified Base/Plus bundle rewards (including Tiny Champion Duplicator art from MetaTFT and `reroll_default` for free rerolls) cross-checked against Riot Patch 19.1 (Dec 8 hotfix), [LittleBuddyBot Set 19 Prismatic traits](https://www.littlebuddybot.com/en/prismatic-traits/) (Patch 19.1c, Dec 9 2026), MetaTFT Set 19 lookups (`TFTSet19_latest_en_us.json` / `latest_TFTSet19_tables.json`) and TFTAcademy Set 19 assets.

8-Bit exports one group with a score column. The overlay in `paint/sheets.rs` maps its eight thresholds to cost colours 1, 1, 2, 2, 3, 4, 5 and 7 in order. Recheck that sequence if the thresholds change. True Damage cashouts (`true-damage`), Expected Unexpectedness (`expected-unexpectedness`), Solo 1-costs (`solo-1-costs`), and Opening encounters (`encounters`) render as Pattern A flat sheets (`flat_bundles` / `flat_encounters`), while Loot orbs (`orbs`), PvE loot (`pve`), and Cheat Code (`cheat-code`) render as Pattern B selector sheets (`selector_sheet`, with per-sheet state in `tools::Tools::selected`). Update those sheet ID dispatches in `paint/sheets.rs` when Set 20 renames or retires `true-damage`, `expected-unexpectedness`, `cheat-code`, or `encounters`. Prismatic Tour (`id == "prismatic"`) renders as R13-A Prismatic Dossier accordion cards in `paint/sheets.rs` with trait accent mappings for the five Set 19 traits (`Heartsteel`, `Ionic Spark`, `K/DA`, `Pentakill`, `True Damage`). Recheck those accents when Set 20 replaces or removes Prismatic Tour. Recheck the Pentakill Prismatic Tour+ fallback to the base glyph in `fix_augment_icons` and the four instrument portraits in `src-tauri/src/tft/mod.rs` against the next Academy catalog. Native random completed item, radiant item and emblem art in `src-tauri/src/overlay/render/tft/loot/` is lossless WebP converted from Academy’s AVIF loot files (`https://assets.tftacademy.com/loot/DA_<name>.png`).

The Set 19 MetaTFT lookup cache in `src-tauri/src/tft/mod.rs` supplies unlock conditions and missing native augment art, rarity and descriptions. Check the lookup URL, cache key and constant curve formats in `parse.rs` at rollover.

## Switch order

1. Confirm Set 20 catalogs, launch patch notes, loot data and planner codes with the providers below. Check whether CommunityDragon has resumed current-set coverage.
2. Update the backend’s set fallbacks and planner map. Check provider rollover and refresh current-set caches.
3. Regenerate the Tools sheets. Replace the set tab, retired mechanics, set art and static balance values. Verify that search points to the new sheets.
4. Update current-set fixtures and previews. Keep Set 19 cases that cover historical payloads or old patch notes. Run the TypeScript checks, build, TFT tests and full-app preview.

## Data and generators

| Path and symbol | Set 19 dependency | Set 20 action |
| --- | --- | --- |
| `scripts/build-tft-emblems.mjs` (`SET`, `API`, `BASES`) and `src/full-app/tft/emblemData.ts` (`EMBLEMS`) | Set 19 Academy items and traits, class/origin emblem IDs, recipes, stats and art | Replace the set selector and verify item categories and craft bases. Run `node scripts/build-tft-emblems.mjs`. |
| `scripts/build-tft-cheat-codes.mjs` (`META`, `FLOW`, `rewardsFor`) and `src/full-app/tft/cheatCodeData.ts` (`CHEAT_CODE_STAGES`) | MetaTFT `latest_TFTSet19_tables.json` and TFT Flow `/tables/set19/cheat-code` provide stage bundles and action sequences | Replace source selectors and regenerate if Cheat Code returns. Delete the generator, data, table and search entry if it leaves. |
| `scripts/build-tft-augment-loot.mjs` (`SET`, `META`, `referenceDates`, `ladderRows`, `classRewards`, `result`, `soloNames`) and `src/full-app/tft/augmentLootData.ts` (`AUGMENT_LOOT`, `SOLO_ROUNDS`, `LITTLE_BUDDY_DATES`) | MetaTFT tables, Academy augment and roster metadata, and dated [LittleBuddyBot Set 19 references](https://www.littlebuddybot.com/en/set/) for dice odds, scripted rewards, class pools, Trait Ladder and opening PvE solo clears. Riot 19.1C takes precedence for the ladder changes. | Replace source selectors, transcribed values and dates. Check the newest Riot changes before adopting community tables. Delete retired sheets and regenerate with `node scripts/build-tft-augment-loot.mjs`. |
| `src/full-app/tft/toolsData.ts` (`TOOLS_PATCH`, `SHOP_BAG`, `SHOP_LEVELS`, `POOL_ROWS`, `XP_ROWS`, `STAGE_DAMAGE`, `SURVIVOR_DAMAGE`, `RECIPE_COMPONENTS`, `RECIPE_GRID`) | Patch label, shop odds, copy counts, unlock totals, leveling costs, Standard damage and item recipes | Replace the patch label and verify each system against Set 20. Replace changed values, items and art. |
| `src/full-app/tft/augmentOdds.ts` (`AUGMENT_PATHS`, `AUGMENT_OPENING`) | Current opening augment odds and tier sequences | Regenerate odds and overrides. Keep the calculator if the tier system stays compatible. |

## Set mechanics and UI

| Path and symbol | Set 19 dependency | Set 20 action |
| --- | --- | --- |
| `src/full-app/tft/toolsData.ts` (`TOOL_TABS`, `TOOL_TABLES`), `TftTools.tsx` (`SetRail`, `TableBody`, `markFor`), `toolsSearch.ts` (`SECTIONS`, `searchTools`) | `set19` tab ID, section IDs, deep-link and search routing, and current set names | Replace the set tab and retired section routes. Verify Tools chips, links and search anchors. Keep generic Tools navigation. |
| `src/full-app/tft/toolsData.ts` (`GOLDEN_EGG`, `GOLDEN_EGG_ICON`) and `TftTools.tsx` (`TableBody` Golden Egg section) | Golden Egg hatch timing and PvE rule, payouts, odds and art | Replace current rules and bundles if the augment returns. Delete its section if it leaves. |
| `src/full-app/tft/toolsData.ts` (`ORB_GROUPS`, `PVE_GROUPS`) | Orb pools, stage bands and PvE/boss payout distributions | Replace or regenerate tables from Set 20. Keep the shared ledger. |
| `src/full-app/tft/toolsData.ts` (`PRISMATIC`, `TRAIT_ICONS`, `PRISMATIC_ICON`, `TRUE_DAMAGE`, `EIGHT_BIT`, `ENCOUNTERS`), `TftTools.tsx` (`Track`, `TableBody` set sections) | Prismatic Tour quests and bonuses, True Damage and 8-Bit cashouts, opening encounters | Replace returning encounter/trait data. Delete retired tracks and search cases. Replace checkpoints and set-specific art. |
| `src/full-app/tft/TftReferenceTables.tsx` (`CHEAT_CODE_TIERS`, `CheatCodeTable`, `AugmentLootTable`, `SoloCostTable`), `src/full-app/tft/lootIcons.ts` | Cheat Code tier icons plus reward icon mappings used by Set 19 sheets | Update or remove Cheat Code. Keep generic table renderers and shared reward art where reused. |
| `src-tauri/src/tft/parse.rs` (`TEAM_PLANNER`, `decode_team_planner`, `CatalogIndex::new`, `PREFIXES`) | Set 19 client numeric code map, Akali form aliases and `set19_` name normalization | Add a map keyed by the genuine Set 20 planner version. Keep older decoding and aliases while historical/provider payloads use them. Add the Set 20 prefix if observed. |

## Providers, query parameters and cache rollover

| Path and symbol | Set 19 dependency | Set 20 action |
| --- | --- | --- |
| `src-tauri/src/tft/mod.rs` (`fetch_catalog`, `current_set`, `catalog`, `tft_assets`) and `parse.rs` (`academy_set`) | Current set inferred from `/api/assets/champions`; items, augments and traits use `?set={found}`; explicit historical lookups use `?set={set}` | Keep dynamic selectors. Verify Set 20 is the provider default and explicit Set 19 assets still resolve. |
| `src-tauri/src/tft/mod.rs` (`casita_detail` set fallback) and `parse.rs` (`casita_comp`) | La Casita uses a numeric set path and has hard-coded `19` defaults when set data is absent | Replace fallback values or resolve from current catalog. Verify comp detail URLs and planner codes. |
| `src-tauri/src/tft/mod.rs` (provider URL constants, `provider_ratings`, `item_tiers`) and `src-tauri/src/tft/explorer.rs` (MetaTFT explorer endpoint) | Academy, MetaTFT, TFT Handbook and La Casita endpoints serve the current season. The explorer has no set query: it answers for the current patch. | Keep base URLs. Check the returned set and update any provider selectors that stop tracking current. |
| `src/full-app/tft/explorerQuery.ts` (`breakpointLabel`, `itemGroup`, `LEVELS`, `MAX_LEVEL`, `MAX_STARS`), `tft-explorer.css` (cost colours 1-5 and 7) | True Damage B-side and prismatic step labels, item ID patterns for emblems, artifacts and radiants, level and star caps | Check the step labels, item ID patterns and caps against Set 20. Delete the B-side label if no trait needs it. |
| `src-tauri/src/tft/dashboard.rs` (`current_set` caller, `fetch_dak`, `dak_matches_url`, `metatft_url`, `parse_metatft`, `cache_name`) | LoLCHESS `season=set{set}`, MetaTFT `tft_set=TFTSet{set}`, response filtering and set-scoped profile/match caches | Keep dynamic queries and filters. Check Set 20 requests and historical Set 19 caches. |
| `src-tauri/src/tft/mod.rs` (`CATALOG` and v3/v2 fallbacks, `*_COMPS*`, `*_RATINGS`, `ITEMS`, `META_POSITIONS_FILE`, `CASITA_DETAILS_FILE`, pinned comp file) | Shared current-set caches may still hold Set 19. The active catalog is `tftacademy-assets-v4.json`. Positions use cluster IDs, detail files use slugs, and pins use comp IDs. | Refresh current inputs and check stale fallbacks, detail and position reuse and pin resolution. Bump cache versions only for incompatible contents. Keep historical game logs. |
| `src-tauri/src/tft/patch_notes.rs` (`LISTING_URL`, `ARTICLE_BASE`, `CACHE_KEY`, `article_key`, `banner_path`) | Riot listing tracks the latest releases. Index uses `latest`; articles and banners include the patch version. | Keep versioned entries. Refresh the listing and check that 20.1 appears with the last Set 19 patch. |
| `src/full-app/tft/TftTools.tsx` (`Sources`), `public/tft-sources/littlebuddy.png`, `src-tauri/src/commands/guide.rs` (`validate_guide_source_url`) | Dated LittleBuddyBot links point to the source sheet through the desktop HTTPS allowlist. | Keep the badge and allowed host if still used. Verify the sheet URLs and dates against the new references. |

## Hard-coded art, fixtures and tests

| Path and symbol | Set 19 dependency | Set 20 action |
| --- | --- | --- |
| `src/full-app/tft/TftPatchNotes.tsx` (`PATCH_ART` 19.1 entry) | Prismatic Tour label and Yone skin splash | Add Set 20 launch art, keep Set 19 art for historical notes. |
| `src/full-app/tft/TftDashboard.tsx` (`SET_ART`) | Set-themed Ahri splash at the Dashboard header | Replace with Set 20 art. |
| `src/full-app/tft/TftTools.tsx` (`markFor`, `HEXCORE`, `TIER_ICON`) | Set 19 Sona encounter marker and older CommunityDragon tier icons pinned to 16.23 | Replace the encounter art. Keep the generic tier icons while their URLs and tier meanings hold. |
| `src/full-app/tft/TftOverlaySettings.tsx` (Team planner description and preview strips) | Set 19 label, unit/trait artwork, mock positions and sample augments | Replace with Set 20 units and examples. Keep preview UI. |
| `src/full-app/main.tsx` (`TFT_AMBIENT_ART`, `TFT_PROFILE_FALLBACK`) | Shared evergreen backdrop and Pengu Garen fallback are independent of set | Keep. Check that the CommunityDragon art URLs still resolve. |
| `src/full-app/tft/preview.ts` (`catalog`, `unitIds`, `academy`, `tftPreview`, dashboard and provider comp fixtures) | Set 19 unit IDs, comp URLs, roles, positions, augments, ranked history and current patch | Replace current-set sample data and switch preview defaults. Retain the previous set for historical patch previews. |
| `src/full-app/tft/explorerFixture.json`, `scripts/build-tft-explorer-fixture.mjs` (asked units, items and traits), `explorerQuery.test.mjs`, `TftExplorerQuestion.tsx` (search hint `kayle 2`) | Captured Set 19 explorer answers and catalog, test units and example text | Change the asked units and rerun the script. Replace the test units and the search hint. |
| `src/full-app/tft/patchFixture.json`, `src/full-app/tft/previewPatchAssets.json`, `tests/fixtures/riot19.html`, `tests/fixtures/tft-patch-19-1.html` | Riot 19.1 article and hotfixes, known catalog IDs and icons | Regenerate current notes/assets. Keep Set 19 regression inputs as historical fixtures. |
| `src/full-app/tft/augmentLootData.test.mjs`, `toolsSearch.test.mjs`, `model.test.mjs`, `tftPatchModel.test.mjs` in the same directory | Set 19 sheets, anchors, emblems, traits and patch icon fixtures | Replace current-sheet assertions. Keep useful historical parser, search and art cases. |
| `src-tauri/src/tft/tests.rs`, `dashboard.rs` and `patch_notes.rs` test modules, `src-tauri/tests/fixtures/tft-client-eog.json`, `src-tauri/src/commands/guide.rs` tests | Set 19 provider payloads, planner codes, EOG data, patch parser coverage and a Set 19 guide URL | Add Set 20 current cases. Keep Set 19 payload tests that guard historical compatibility. |

- `src-tauri/src/tft/mod.rs` and `parse.rs` load Set 19 manual unlock conditions from MetaTFT into champion cards. Change the set guard, lookup URL and cache filename together. The overlay badge indicates an unlock requirement only.
- `src-tauri/src/overlay/render/tft/paint/reference.rs` uses the ten Set 19 component IDs in recipe order. Verify against the next set catalog.
