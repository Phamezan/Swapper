use crate::tft::now_ms;
use super::stats::normalize_search as normalized_unit_key;
use crate::overlay::TftSettings;
use crate::tft::{auto_place, items::{HeldItems, ItemFamily}, model::*};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
pub(super) struct SavedPlan {
    pub pin: Option<String>,
    pub units: Vec<Unit>,
    pub edited: bool,
    pub folded: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub smeech_pick: Option<String>,
}

const PLAN_FILE: &str = "tft-planner.json";
const MATCH_FILE: &str = "tft-last-match.txt";
// TFT has no team-size cap below the board itself: level 9/10 plus Tactician's items, Force of Nature
// and augments all stack, one unit per hex on your 4×7 half (wiki.leagueoflegends.com TFT:Arena).
pub(super) const BOARD_HEXES: usize = 28;

// Set 19 Beach Pop (DA_OceanSong19): 3 -> 1 instrument, 5 -> 2 instruments, 7 -> still 2 (Ocean Breeze).
pub(super) const BEACH_POP_TRAIT: &str = "DA_OceanSong19";
pub(super) const BEACH_POP_EMBLEM: &str = "DA_Oceansong19_Emblem";
pub(super) const BEACH_POP_BREAKPOINTS: [u8; 3] = [3, 5, 7];
pub(super) const BEACH_POP_COLORS: [u8; 3] = [1, 3, 5];
pub(super) const BEACH_POP_INSTRUMENTS: [&str; 6] = [
    "TFT19_Maracas",
    "TFT19_Ukelele",
    "TFT19_Bongos",
    "TFT19_Panflute",
    "TFT19_Rainstick",
    "TFT19_Steeldrum",
];
const BEACH_POP_DEFAULTS: [&str; 2] = ["TFT19_Maracas", "TFT19_Ukelele"];

/// Promotes a third logged 2★ of one champion to 3★, resetting the count after any 3★.
/// shortcut: the client log omits sales, so selling a 2★ before making another can reach 3★ early.
pub(super) fn promote_stars(two_stars: &mut BTreeMap<String, u8>, id: &str, stars: u8) -> u8 {
    if stars >= 3 {
        two_stars.remove(id);
        return stars;
    }
    if stars == 2 {
        let count = two_stars.entry(id.to_owned()).or_default();
        *count = count.saturating_add(1);
        if *count >= 3 {
            two_stars.remove(id);
            return 3;
        }
    }
    stars
}

/// A planner unit wants 2★ unless it is set to 3★.
/// Remembers the match being played. True if it is not the one already remembered.
fn remember_match(id: &str) -> bool {
    let Ok(root) = crate::vault::data_root() else {
        return false;
    };
    let path = root.join(MATCH_FILE);
    if std::fs::read_to_string(&path).is_ok_and(|last| last == id) {
        return false;
    }
    if let Err(error) = std::fs::create_dir_all(&root).and_then(|()| std::fs::write(path, id)) {
        eprintln!("Couldn't remember the TFT match: {error}");
    }
    true
}

pub(super) fn star_target(unit: &Unit) -> u8 {
    if unit.stars == Some(3) { 3 } else { 2 }
}

fn catalog_unit_key(api_name: &str) -> String {
    let rest = api_name.strip_prefix("DA_").unwrap_or(api_name);
    let rest = rest.strip_suffix("19").unwrap_or(rest);
    let rest = rest.replace("19_", "");
    normalized_unit_key(&rest)
}

fn known_form_part(part: &str) -> bool {
    let lower = part.to_ascii_lowercase();
    matches!(lower.as_str(), "pentakill" | "indie" | "kda" | "truedamage")
        || (part.get(..4).is_some_and(|prefix| prefix.eq_ignore_ascii_case("skin"))
            && part.get(4..).is_some_and(|digits| {
                !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())
            }))
}

fn known_form_suffix(suffix: &str) -> bool {
    !suffix.is_empty() && suffix.split('_').all(known_form_part)
}

fn has_set19_marker(api_name: &str) -> bool {
    let rest = api_name.strip_prefix("DA_").unwrap_or(api_name);
    rest.ends_with("19") || rest.contains("19_")
}

fn unique_catalog_unit(
    key: &str,
    catalog: &Catalog,
    keep: impl Fn(&str) -> bool,
) -> Option<String> {
    let mut found: Option<&String> = None;
    for api in catalog.assets.champions.keys() {
        if !api.starts_with("DA_") || !keep(api) || catalog_unit_key(api) != key {
            continue;
        }
        if found.is_some() {
            return None;
        }
        found = Some(api);
    }
    found.cloned()
}

fn tft19_alias(name: &str, catalog: &Catalog) -> Option<String> {
    let mut bases = vec![name];
    let mut rest = name;
    while let Some((head, tail)) = rest.rsplit_once('_') {
        if !known_form_suffix(tail) {
            break;
        }
        bases.push(head);
        rest = head;
    }
    for base in bases {
        let key = normalized_unit_key(base);
        if key.is_empty() {
            continue;
        }
        if let Some(api) = unique_catalog_unit(&key, catalog, |_| true) {
            return Some(api);
        }
    }
    None
}

const SERAPHINE: &str = "DA_Seraphine19_Indie";

/// Canonical catalog unit id for a client-log id. Accepts exact catalog ids,
/// known Set 19 `TFT19_` aliases, form/skin suffixes on a real catalog unit
/// (for example `DA_Sona19_Pentakill` -> `DA_Sona19`), and Set 19 ids that
/// differ only by where `19` sits when a single catalog unit matches (for
/// example `DA_Ahri19` -> `DA_19_Ahri`). Trait-shaped suffixes are rejected.
pub(super) fn canonical_unit_id(id: &str, catalog: &Catalog) -> Option<String> {
    if catalog.assets.champions.contains_key(id) {
        return Some(id.to_owned());
    }
    // The log names her by her current trait (`DA_SeraphineRisingStar19`); the catalog has one id for every form.
    // App copy: `loggedUnit` in `src/full-app/tft/tftRecap.ts`.
    if id.strip_prefix("DA_Seraphine").and_then(|form| form.strip_suffix("19")).is_some_and(|form| form.chars().all(char::is_alphabetic))
        && catalog.assets.champions.contains_key(SERAPHINE)
    {
        return Some(SERAPHINE.to_owned());
    }
    if let Some(alias) = id.strip_prefix("TFT19_") {
        if let Some(found) = tft19_alias(alias, catalog) {
            return Some(found);
        }
    }
    if id.starts_with("DA_") {
        let mut rest = id;
        while let Some((head, _)) = rest.rsplit_once('_') {
            if head.len() <= 3 {
                break;
            }
            rest = head;
            if catalog.assets.champions.contains_key(rest) {
                let suffix = &id[rest.len() + 1..];
                return known_form_suffix(suffix).then(|| rest.to_owned());
            }
        }
        if has_set19_marker(id) {
            let key = catalog_unit_key(id);
            if !key.is_empty() {
                return unique_catalog_unit(&key, catalog, has_set19_marker);
            }
        }
    }
    None
}

pub(super) fn is_beach_pop_instrument(id: &str) -> bool {
    BEACH_POP_INSTRUMENTS.contains(&id)
}

pub(super) fn beach_pop_instrument_target(count: u32) -> usize {
    if count >= 5 {
        2
    } else if count >= 3 {
        1
    } else {
        0
    }
}

pub(super) fn beach_pop_count(units: &[Unit], catalog: &Catalog) -> u32 {
    if catalog.assets.set != 19 {
        return 0;
    }
    let mut seen = BTreeSet::new();
    let mut count = 0u32;
    for unit in units {
        if is_beach_pop_instrument(&unit.api_name) || !seen.insert(unit.api_name.as_str()) {
            continue;
        }
        let innate = catalog
            .champion_traits
            .get(&unit.api_name)
            .and_then(|traits| traits.get(BEACH_POP_TRAIT))
            .copied()
            .unwrap_or(0);
        if innate > 0 {
            count += u32::from(innate);
        } else if unit.items.iter().any(|item| {
            item == BEACH_POP_EMBLEM
                || catalog.item_traits.get(item).map(String::as_str) == Some(BEACH_POP_TRAIT)
        }) {
            count += 1;
        }
    }
    count
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SideStrip {
    PlannerTraits,
    CompGuide,
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum CompTab {
    #[default]
    Guide,
    Items,
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum Tab {
    #[default]
    Plan,
    Comps,
    Items,
    Augments,
    Explorer,
    Tools,
}

impl Tab {
    pub fn enabled(_s: TftSettings) -> impl Iterator<Item = Self> {
        [Self::Plan, Self::Comps, Self::Items, Self::Augments, Self::Explorer, Self::Tools]
            .into_iter()
    }
    pub fn title(self) -> &'static str {
        match self {
            Self::Plan => "Planner",
            Self::Comps => "Comps",
            Self::Augments => "Augments",
            Self::Items => "Items",
            Self::Explorer => "Stats explorer",
            Self::Tools => "Tools",
        }
    }
}

pub(super) const COMP_SOURCES: [Source; 6] = [
    Source::TftAcademy,
    Source::LaCasita,
    Source::MetaTft,
    Source::TftHandbook,
    Source::Experimental,
    Source::Bamboo,
];
pub(super) const AUGMENT_SOURCES: [Source; 3] =
    [Source::TftAcademy, Source::MetaTft, Source::TftHandbook];
pub(super) const RETRY_COOLDOWN: std::time::Duration = std::time::Duration::from_millis(800);

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct FeedMeta {
    pub fetched_at: u64,
    pub stale: bool,
    pub old_set: bool,
    pub bundled: bool,
    pub set: Option<u32>,
    pub failure: Option<crate::tft::FailureKind>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum LoadState {
    #[default]
    Loading,
    Loaded,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum RetryTarget {
    Catalog,
    Comps(Source),
    Ratings(Source),
    Items,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Action {
    Open(Tab),
    Credits,
    Tool(super::tools::Edit),
    BuildItem(String, Vec<String>),
    Explore(super::stats::Edit),
    ExplorerPortrait(usize, bool),
    Fold,
    ToggleMini,
    TogglePlannerTraits,
    ToggleCompGuide,
    Guide(bool),
    CompAugments,
    CompTabTo(CompTab),
    BambooGuideRetry,
    BambooCredit,
    Cost(Option<u8>),
    Overview(bool),
    Provider(Source),
    Pin(String),
    Unpin(String),
    RetryFeed(RetryTarget),
    CompDetail(Option<String>),
    CompVersionsMenu(bool),
    Recipes(bool),
    ItemSlot(Option<(u8, usize)>),
    Equip(Option<String>),
    Component(String),
    Clear,
    Search,
    SearchItem(String),
    ClearSearch,
    Add(String),
    Cell(u8),
    /// Exact copy target: board cell if placed, else index in `Panel::units`.
    ToggleDone(Option<u8>, usize),
    Tier(Option<String>),
    /// Play plan lit up in the comps overview, as `comps::plan_label` names it.
    CompPlan(Option<String>),
    /// Augment rarity or item type, as `reference::kinds` numbers them.
    Kind(Option<u8>),
    Detail(String),
    ItemPage,
    SortUsers(super::item_users::Column),
    ItemUsersRetry,
    HoverUser(String),
    ItemStart(bool),
    /// Pointer region of the component drawer; carries its scroll limit for wheel routing.
    DrawerScroll(usize),
    RailScroll(usize),
    Family(ItemFamily),
    HoldItem(String),
    ClearHeld,
    CarryAlt(String, bool),
    SmeechMode(bool),
    SmeechPick(String),
    SmeechClearPick,
    SmeechFilter(u8),
    SmeechPage(usize),
}

#[derive(Default)]
pub(super) struct Panel {
    pub settings: TftSettings,
    pub tab: Tab,
    pub folded: bool,
    pub minimized: bool,
    pub guide_open: bool,
    /// The pinned comp's augment ledger, the planner's third segment.
    pub augments_open: bool,
    pub item_slot: Option<(u8, usize)>,
    pub reset_until: Option<std::time::Instant>,
    pub detail_from_teams: bool,
    pub cost: Option<u8>,
    pub overview: bool,
    pub aug_overview: bool,
    pub comp_detail: Option<String>,
    pub comp_versions_open: bool,
    pub comp_tab: CompTab,
    pub bamboo: super::bamboo::BambooState,
    pub list_offset: usize,
    pub comp_source: Option<Source>,
    pub aug_source: Option<Source>,
    pub comps: Vec<Comp>,
    pub comps_loaded: bool,
    pub comp_state: BTreeMap<Source, LoadState>,
    pub comp_meta: BTreeMap<Source, FeedMeta>,
    pub comp_failure: BTreeMap<Source, crate::tft::FailureKind>,
    pub comp_detail_meta: BTreeMap<String, FeedMeta>,
    pub comp_detail_failure: BTreeMap<String, crate::tft::FailureKind>,
    pub augment_state: BTreeMap<Source, LoadState>,
    pub augment_meta: BTreeMap<Source, FeedMeta>,
    pub augment_failure: BTreeMap<Source, crate::tft::FailureKind>,
    pub items_state: LoadState,
    pub items_meta: Option<FeedMeta>,
    pub items_failure: Option<crate::tft::FailureKind>,
    pub catalog_state: LoadState,
    pub catalog_failure: Option<crate::tft::FailureKind>,
    pub retrying: BTreeSet<RetryTarget>,
    pub retry_ready: Option<std::time::Instant>,
    pub recovery_at: BTreeMap<RetryTarget, std::time::Instant>,
    pub waiting_for_catalog: BTreeSet<RetryTarget>,
    pub smeech_dirty: bool,
    pub smeech_gen: u64,
    pub smeech_in_flight: Option<u64>,
    pub feed_retry: Option<RetryTarget>,
    pub pin_failed: bool,
    pub unpin_failed: bool,
    pub reset_pin_failed: bool,
    pub item_list: bool,
    pub component: Option<String>,
    pub search: bool,
    pub search_selected: bool,
    pub search_failed: bool,
    pub query: String,
    pub tier: Option<String>,
    pub comp_plan: Option<String>,
    pub kind: Option<u8>,
    pub item_start_open: bool,
    pub item_start_offset: usize,
    pub item_family: ItemFamily,
    pub held_items: HeldItems,
    pub alt_carries: BTreeSet<String>,
    pub smeech_mode: bool,
    pub smeech_pick: Option<String>,
    pub smeech_filter: u8,
    pub smeech_page: usize,
    pub smeech_rank: std::cell::RefCell<super::smeech_plan::RankCache>,
    pub offsets: [usize; 6],
    pub planner_trait_offset: usize,
    pub comp_guide_offset: usize,
    /// The cursor is over the active side strip, which then shows its collapse handle.
    pub side_strip_hot: bool,
    pub tools: super::tools::Tools,
    pub stats: super::stats::Explorer,
    pub item_users: super::item_users::ItemUsers,
    pub units: Vec<Unit>,
    /// Highest star-up the client logged for each unit this match, keyed by catalog unit id.
    /// shortcut: no sell/remove line exists to reconcile ownership; sold or lost units stay reached and 2★ grants without a StarUp stay bright until the next match.
    pub starred: BTreeMap<String, u8>,
    /// Logged 2★ count per champion since match start or last 3★ (promotes the third to 3★).
    pub two_stars: BTreeMap<String, u8>,
    /// Highest star target manually marked done this match (session-only, cleared with `starred`).
    pub done_marks: BTreeMap<String, u8>,
    /// Units whose logged star-up is suppressed by a manual undo (session-only, cleared by a live star-up or match).
    pub undone_stars: BTreeSet<String>,
    pub pin: Option<String>,
    pub guide: Option<Comp>,
    pub catalog: Option<Catalog>,
    pub augments: Vec<AugmentRating>,
    pub items: Vec<ItemTier>,
    /// `None` when the icon could not be loaded.
    pub icons: BTreeMap<String, Option<image::RgbaImage>>,
    pub detail: Option<String>,
    pub loaded: bool,
    pub edited: bool,
    /// Match named by the client log, used to key tracked augment picks.
    pub match_id: Option<String>,
    /// Epoch milliseconds of that match's join line.
    pub match_started_at: u64,
    /// (old fallback start, new join start, match id) to move pending picks once the UUID arrives.
    pub augment_reconcile: Option<(u64, u64, String)>,
}

impl Panel {
    pub fn take_feed_retry(&mut self) -> Option<RetryTarget> {
        self.feed_retry.take()
    }

    pub fn comp_state(&self, source: Source) -> LoadState {
        self.comp_state.get(&source).copied().unwrap_or(LoadState::Loading)
    }

    pub fn comp_failed(&self, source: Source) -> bool {
        self.comp_state(source) == LoadState::Failed
    }

    pub fn comp_loading(&self, source: Source) -> bool {
        self.comp_state(source) == LoadState::Loading
    }

    pub fn comp_unavailable(&self, source: Source) -> bool {
        self.comp_failed(source) && !self.comps.iter().any(|c| c.source == source)
    }

    pub fn comp_meta(&self, source: Source) -> Option<FeedMeta> {
        self.comp_meta.get(&source).copied()
    }

    pub fn comp_failure(&self, source: Source) -> Option<crate::tft::FailureKind> {
        self.comp_failure
            .get(&source)
            .copied()
            .or_else(|| self.comp_meta.get(&source).and_then(|meta| meta.failure))
    }

    pub fn take_catalog_resumes(&mut self) -> Vec<RetryTarget> {
        if self.catalog.is_none() || self.waiting_for_catalog.is_empty() {
            return Vec::new();
        }
        let targets: Vec<RetryTarget> = self
            .waiting_for_catalog
            .iter()
            .copied()
            .filter(|target| !self.retrying.contains(target))
            .collect();
        self.waiting_for_catalog.clear();
        for target in &targets {
            self.recovery_at.remove(target);
            self.retrying.insert(*target);
        }
        targets
    }

    pub fn take_smeech_refresh(&mut self) -> Option<(u64, Catalog, Vec<Comp>)> {
        if !self.smeech_dirty || self.smeech_in_flight.is_some() || self.comps.is_empty() {
            return None;
        }
        let catalog = self.catalog.clone()?;
        self.smeech_dirty = false;
        self.smeech_in_flight = Some(self.smeech_gen);
        Some((self.smeech_gen, catalog, self.comps.clone()))
    }

    pub fn take_recovery_retry(&mut self) -> Option<RetryTarget> {
        let now = std::time::Instant::now();
        let due = self
            .recovery_at
            .iter()
            .find(|(target, at)| {
                !self.retrying.contains(target)
                    && !self.waiting_for_catalog.contains(target)
                    && **at <= now
            })
            .map(|(&target, _)| target)?;
        self.recovery_at.remove(&due);
        self.retrying.insert(due);
        Some(due)
    }

    pub fn augment_state(&self, source: Source) -> LoadState {
        self.augment_state.get(&source).copied().unwrap_or(LoadState::Loading)
    }

    pub fn augment_meta(&self, source: Source) -> Option<FeedMeta> {
        self.augment_meta.get(&source).copied()
    }

    pub fn augment_failed(&self, source: Source) -> bool {
        self.augment_state(source) == LoadState::Failed
    }

    pub fn augment_unavailable(&self, source: Source) -> bool {
        self.augment_failed(source) && !self.augments.iter().any(|r| r.provider == source)
    }

    pub fn items_failed(&self) -> bool {
        self.items_state == LoadState::Failed
    }

    pub fn items_meta(&self) -> Option<FeedMeta> {
        self.items_meta
    }

    pub fn items_unavailable(&self) -> bool {
        self.items_failed() && self.items.is_empty()
    }

    pub fn catalog_failed(&self) -> bool {
        self.catalog_state == LoadState::Failed
    }

    pub fn retry_available(&self, target: RetryTarget) -> bool {
        !self.retrying.contains(&target)
            && self.retry_ready.is_none_or(|until| std::time::Instant::now() >= until)
    }

    fn request_retry(&mut self, target: RetryTarget) {
        if !self.retry_available(target) {
            return;
        }
        self.recovery_at.remove(&target);
        self.retrying.insert(target);
        self.feed_retry = Some(target);
    }

    pub(super) fn augment_grade(&self, id: &str, provider: crate::tft::model::Source) -> Option<&str> {
        self.augments.iter().find(|row| row.provider == provider && row.augment_api_name == id)
            .and_then(|row| row.tier.as_deref())
    }

    pub fn configure(&mut self, settings: TftSettings) {
        self.settings = settings;
        self.search = false;
        self.search_selected = false;
    }

    pub fn scroll(&mut self, step: isize, limit: usize) {
        let offset = &mut self.offsets[self.tab as usize];
        *offset = (*offset).min(limit).saturating_add_signed(step).min(limit);
    }

    pub fn scroll_item_start(&mut self, step: isize, limit: usize) {
        let offset = &mut self.item_start_offset;
        *offset = (*offset).min(limit).saturating_add_signed(step).min(limit);
    }

    pub fn versions_menu_open(&self) -> bool {
        self.tab == Tab::Comps && self.comp_detail.is_some() && self.comp_versions_open
    }

    pub fn picker_open(&self) -> bool {
        !self.minimized
            && !self.folded
            && (self.item_slot.is_some()
                || self.tab == Tab::Explorer && self.stats.picker.is_some()
                || self.versions_menu_open())
    }

    /// Applies one log batch. Joining a match other than the last one empties the
    /// planner; `seen` (history) is only remembered, so a restart keeps the plan.
    /// Returns whether anything may have changed on screen.
    #[cfg(test)]
    pub fn log_match(&mut self, seen: Option<&str>, joined: Option<&str>, stars: &[(String, u8)]) -> bool {
        self.log_match_at(seen, None, joined, None, stars)
    }

    pub fn log_match_at(
        &mut self,
        seen: Option<&str>,
        seen_at: Option<u64>,
        joined: Option<&str>,
        joined_at: Option<u64>,
        stars: &[(String, u8)],
    ) -> bool {
        // History first: a rejoin in the same batch as the history is not new.
        if seen.is_none() && joined.is_none() && self.match_started_at == 0 {
            self.match_started_at = now_ms();
        }
        let mut match_changed = false;
        if let Some(id) = seen {
            match_changed |= self.set_match(id, seen_at);
            remember_match(id);
        }
        let new_match = joined.is_some_and(|id| {
            match_changed |= self.set_match(id, joined_at);
            remember_match(id)
        });
        if new_match {
            self.new_match();
        }
        self.log_stars(new_match || match_changed, stars)
    }

    /// Returns true only when an already-known match id changed to a different one.
    fn set_match(&mut self, id: &str, at: Option<u64>) -> bool {
        match self.match_id.as_deref() {
            Some(current) if current == id => {
                if self.match_started_at == 0 {
                    self.match_started_at = at.unwrap_or_else(now_ms);
                }
                false
            }
            Some(_) => {
                self.match_id = Some(id.to_owned());
                self.match_started_at = at.unwrap_or_else(now_ms);
                true
            }
            None => {
                let old_start = self.match_started_at;
                let started = if old_start != 0 && at.is_none() {
                    old_start
                } else {
                    at.unwrap_or_else(now_ms)
                };
                self.match_id = Some(id.to_owned());
                self.match_started_at = started;
                if old_start != 0 {
                    self.augment_reconcile = Some((old_start, started, id.to_owned()));
                }
                false
            }
        }
    }

    /// Returns whether anything may have changed on screen.
    pub fn log_stars(&mut self, new_match: bool, stars: &[(String, u8)]) -> bool {
        if new_match {
            self.starred.clear();
            self.two_stars.clear();
            self.done_marks.clear();
            self.undone_stars.clear();
        }
        let mut changed = new_match;
        for (unit, n) in stars {
            let unit = match &self.catalog {
                Some(catalog) => canonical_unit_id(unit, catalog),
                None => Some(unit.clone()),
            };
            let Some(unit) = unit else { continue; };
            let reached = promote_stars(&mut self.two_stars, &unit, *n);
            let best = self.starred.entry(unit).or_default();
            *best = (*best).max(reached);
            changed = true;
        }
        changed
    }

    /// Clears a manual undo on a live `StarUp` and records the live event's star level
    /// so an older higher star cannot satisfy a higher target.
    pub fn apply_live_stars(&mut self, stars: &[(String, u8)]) -> bool {
        let mut changed = false;
        let mut cleared = BTreeSet::new();
        for (unit, n) in stars {
            let unit = match &self.catalog {
                Some(catalog) => canonical_unit_id(unit, catalog),
                None => Some(unit.clone()),
            };
            let Some(unit) = unit else { continue; };
            let reached = promote_stars(&mut self.two_stars, &unit, *n);
            if self.undone_stars.remove(&unit) {
                self.starred.insert(unit.clone(), reached);
                cleared.insert(unit);
                changed = true;
            } else if cleared.contains(&unit) {
                let best = self.starred.entry(unit).or_default();
                *best = (*best).max(reached);
            } else {
                let best = self.starred.entry(unit).or_default();
                if reached > *best {
                    *best = reached;
                    changed = true;
                }
            }
        }
        changed
    }

    pub(super) fn recanonicalize_stars(&mut self) {
        let Some(catalog) = &self.catalog else { return; };
        let remap = |map: &mut BTreeMap<String, u8>| {
            let old = std::mem::take(map);
            for (id, n) in old {
                let Some(unit) = canonical_unit_id(&id, catalog) else { continue; };
                let best = map.entry(unit).or_default();
                *best = (*best).max(n);
            }
        };
        remap(&mut self.starred);
        let old_two = std::mem::take(&mut self.two_stars);
        for (id, count) in old_two {
            let Some(unit) = canonical_unit_id(&id, catalog) else { continue; };
            let total = self.two_stars.entry(unit.clone()).or_default();
            *total = total.saturating_add(count);
        }
        let promoted: Vec<String> = self.two_stars.iter()
            .filter(|(_, &count)| count >= 3)
            .map(|(unit, _)| unit.clone())
            .collect();
        for unit in promoted {
            self.two_stars.remove(&unit);
            let best = self.starred.entry(unit).or_default();
            *best = (*best).max(3);
        }
        remap(&mut self.done_marks);
        let old_undone = std::mem::take(&mut self.undone_stars);
        for id in old_undone {
            if let Some(unit) = canonical_unit_id(&id, catalog) {
                self.undone_stars.insert(unit);
            }
        }
    }

    pub fn reached(&self, unit: &Unit) -> bool {
        let target = star_target(unit);
        let logged = self
            .starred
            .get(&unit.api_name)
            .filter(|_| !self.undone_stars.contains(&unit.api_name))
            .copied()
            .unwrap_or(0);
        let manual = self.done_marks.get(&unit.api_name).copied().unwrap_or(0);
        logged >= target || manual >= target
    }

    fn unit_for_done(&self, cell: Option<u8>, index: usize) -> Option<&Unit> {
        match cell {
            Some(c) => self.units.iter().find(|u| u.board_index == Some(c)),
            None => self.units.get(index),
        }
    }

    fn toggle_done(&mut self, cell: Option<u8>, index: usize) {
        let Some((id, target, reached)) = self
            .unit_for_done(cell, index)
            .map(|u| (u.api_name.clone(), star_target(u), self.reached(u)))
        else {
            return;
        };
        if !self.playable(&id) {
            return;
        }
        if reached {
            self.done_marks.remove(&id);
            let logged = self.starred.get(&id).copied().unwrap_or(0);
            if logged >= target {
                self.undone_stars.insert(id);
            }
        } else {
            self.undone_stars.remove(&id);
            let best = self.done_marks.entry(id).or_default();
            *best = (*best).max(target);
        }
    }

    pub fn playable(&self, id: &str) -> bool {
        !is_beach_pop_instrument(id) && self.catalog.as_ref().is_none_or(|c| c.shop_champion(id))
    }

    pub(super) const PLANNER_TRAIT_NAMES_WIDTH: i32 = 170;
    /// Measured at 12px Outfit: widest real augment name is 156px; 16 + 4 (scrollbar) + 24 + 6 + 156 = 206.
    pub(super) const COMP_GUIDE_STRIP_WIDTH: i32 = 206;
    pub(super) const SIDE_STRIP_COLLAPSED_WIDTH: i32 = 64;
    pub(super) const SIDE_STRIP_HANDLE: i32 = 14;
    pub(super) const PLANNER_TRAIT_HANDLE: i32 = Self::SIDE_STRIP_HANDLE;

    pub(super) fn comp_guide_strip_comp(&self) -> Option<&Comp> {
        if self.minimized || self.folded || self.tab != Tab::Comps || self.comp_tab != CompTab::Guide {
            return None;
        }
        let id = self.comp_detail.as_deref()?;
        self.comps
            .iter()
            .find(|c| c.id == id && (!c.carousel.is_empty() || !c.augments.is_empty()))
    }

    pub(super) fn side_strip_kind(&self) -> Option<SideStrip> {
        if self.minimized || self.folded {
            return None;
        }
        if self.tab == Tab::Plan && !self.smeech_mode && self.item_slot.is_none() && self.roll_units().next().is_some() {
            Some(SideStrip::PlannerTraits)
        } else if self.comp_guide_strip_comp().is_some() {
            Some(SideStrip::CompGuide)
        } else {
            None
        }
    }

    pub(super) fn side_strip_expanded_width(&self) -> i32 {
        match self.side_strip_kind() {
            Some(SideStrip::PlannerTraits) => Self::PLANNER_TRAIT_NAMES_WIDTH,
            Some(SideStrip::CompGuide) => Self::COMP_GUIDE_STRIP_WIDTH,
            None => 0,
        }
    }

    pub(super) fn side_strip_collapsed(&self) -> bool {
        match self.side_strip_kind() {
            Some(SideStrip::PlannerTraits) => self.settings.planner_traits_collapsed,
            Some(SideStrip::CompGuide) => self.settings.comp_guide_collapsed,
            None => false,
        }
    }

    pub(super) fn side_strip_toggle_action(&self) -> Action {
        match self.side_strip_kind() {
            Some(SideStrip::CompGuide) => Action::ToggleCompGuide,
            _ => Action::TogglePlannerTraits,
        }
    }

    pub(super) fn side_strip_width(&self) -> i32 {
        match self.side_strip_kind() {
            None => 0,
            Some(_) if self.side_strip_collapsed() => Self::SIDE_STRIP_COLLAPSED_WIDTH,
            Some(_) => self.side_strip_expanded_width(),
        }
    }

    /// Strip width with room for its handle, shown or not, so neighbours never move on hover.
    pub(super) fn side_strip_reach(&self) -> i32 {
        match self.side_strip_width() {
            0 => 0,
            width => width + Self::SIDE_STRIP_HANDLE,
        }
    }

    pub fn planner_trait_width(&self) -> i32 {
        if self.side_strip_kind() == Some(SideStrip::PlannerTraits) {
            self.side_strip_width()
        } else {
            0
        }
    }

    pub fn roll_units(&self) -> impl Iterator<Item = &Unit> {
        self.units.iter().filter(|u| self.playable(&u.api_name))
    }

    pub fn board_full(&self) -> bool {
        self.units.len() >= BOARD_HEXES
    }

    pub fn plan_edits_locked(&self) -> bool {
        self.tab == Tab::Plan && self.smeech_mode && !self.folded && !self.minimized
    }

    pub fn carousel(&self) -> Vec<&str> {
        if let Some(g) = self.guide.as_ref().filter(|g| !g.carousel.is_empty()) {
            return g.carousel.iter().map(String::as_str).collect();
        }
        let Some(c) = &self.catalog else {
            return vec![];
        };
        priority(
            self.units
                .iter()
                .flat_map(|u| &u.items)
                .filter_map(|id| c.assets.items.get(id))
                .flat_map(|a| &a.composition)
                .map(String::as_str),
        )
    }

    pub fn load_pin(&mut self, pin: Option<String>) {
        self.guide = pin.as_ref().and_then(|id| self.comps.iter().find(|c| &c.id == id)).cloned();
        self.pin = pin;
        self.guide_open = false;
        self.augments_open = false;
        self.alt_carries.clear();
        self.restore();
    }

    /// Applies an external `tft-pinned-comp.json` change.
    /// An explicit user unpin clears an unedited pinned board back to its empty/default state,
    /// while preserving an edited custom board (dropping only the pinned-comp identity).
    /// Automatic clears (EoG stats write) keep active units intact.
    /// Returns the comp ID to fetch if a new comp guide needs to be loaded.
    pub fn apply_external_pin(&mut self, pin: Option<String>, explicit: bool) -> Option<String> {
        if pin == self.pin {
            return None;
        }
        self.pin_failed = false;
        self.unpin_failed = false;
        self.reset_pin_failed = false;
        match pin {
            Some(id) => {
                self.load_pin(Some(id.clone()));
                Some(id)
            }
            None => {
                self.pin = None;
                self.guide = None;
                self.guide_open = false;
                self.augments_open = false;
                self.alt_carries.clear();
                if explicit && !self.edited {
                    self.cost = None;
                    self.item_slot = None;
                    self.reset_until = None;
                    self.offsets[Tab::Plan as usize] = 0;
                    self.query.clear();
                    self.units.clear();
                } else if !self.edited && self.units.is_empty() {
                    self.restore();
                }
                None
            }
        }
    }

    pub(super) fn plan_snapshot(&self) -> SavedPlan {
        SavedPlan {
            pin: self.pin.clone(),
            units: self.units.clone(),
            edited: self.edited,
            folded: Some(self.folded),
            smeech_pick: self.smeech_pick.clone(),
        }
    }

    pub(super) fn save_plan(&self) {
        if let Err(error) = self.write_plan() {
            eprintln!("TFT planner save: {error}");
        }
    }

    fn write_plan(&self) -> Result<(), Box<dyn std::error::Error>> {
        let root = crate::vault::data_root()?;
        let path = root.join(PLAN_FILE);
        if self.units.is_empty() && self.pin.is_none() && !self.edited && self.smeech_pick.is_none() {
            match std::fs::remove_file(path) {
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                result => return Ok(result?),
            }
        }
        let bytes = serde_json::to_vec(&self.plan_snapshot())?;
        let pending = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let result = (|| -> std::io::Result<()> {
            std::fs::create_dir_all(&root)?;
            std::fs::write(&pending, bytes)?;
            std::fs::rename(&pending, &path)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(pending);
        }
        Ok(result?)
    }

    /// Reset without the confirm click: nothing from the last game carries over.
    fn new_match(&mut self) {
        if self.clear_plan() {
            self.edited = false;
            Self::clear_saved_plan();
        }
    }

    /// Unpins and empties the planner. False, changing nothing else, if unpinning failed.
    fn clear_plan(&mut self) -> bool {
        // The saved pin counts too: the panel may not have loaded it yet.
        let pinned = self.pin.is_some() || crate::tft::tft_pinned_comp_get().is_ok_and(|pin| pin.is_some());
        self.reset_pin_failed = pinned && crate::tft::tft_pinned_comp_set(None).is_err();
        if self.reset_pin_failed {
            return false;
        }
        self.pin_failed = false;
        self.unpin_failed = false;
        self.guide = None;
        self.cost = None;
        self.pin = None;
        self.item_slot = None;
        self.reset_until = None;
        self.guide_open = false;
        self.augments_open = false;
        self.offsets[self.tab as usize] = 0;
        self.offsets[Tab::Plan as usize] = 0;
        self.query.clear();
        self.planner_trait_offset = 0;
        self.units.clear();
        self.alt_carries.clear();
        self.smeech_mode = false;
        self.smeech_pick = None;
        self.smeech_filter = 0;
        self.smeech_page = 0;
        true
    }

    pub(super) fn clear_saved_plan() {
        if let Ok(root) = crate::vault::data_root() {
            let _ = std::fs::remove_file(root.join(PLAN_FILE));
        }
    }

    /// Restores the persisted in-game plan after an app restart. Returns `true` if a plan was loaded.
    pub(super) fn load_saved_plan(&mut self) -> bool {
        let Ok(root) = crate::vault::data_root() else {
            return false;
        };
        let Ok(bytes) = std::fs::read(root.join(PLAN_FILE)) else {
            return false;
        };
        let Ok(saved) = serde_json::from_slice::<SavedPlan>(&bytes) else {
            return false;
        };
        let has_plan = !saved.units.is_empty() || saved.pin.is_some() || saved.edited;
        if !has_plan && saved.smeech_pick.is_none() {
            return false;
        }
        self.smeech_pick = saved.smeech_pick;
        if let Some(folded) = saved.folded {
            self.folded = folded;
        }
        if !has_plan {
            return false;
        }
        self.pin = saved.pin;
        self.units = saved.units;
        self.edited = saved.edited;
        true
    }

    pub fn restore(&mut self) {
        self.item_slot = None;
        self.reset_until = None;
        self.units = self
            .guide
            .as_ref()
            .map(|g| g.units.clone())
            .unwrap_or_default();
        let mut occupied = BTreeSet::new();
        self.units.truncate(28);
        for unit in &mut self.units {
            unit.board_index = unit.board_index.filter(|&i| i < 28 && occupied.insert(i));
        }
        auto_place(&mut self.units, None, self.catalog.as_ref());
        self.sync_beach_pop();
        self.offsets[Tab::Plan as usize] = 0;
        self.planner_trait_offset = 0;
        self.edited = false;
    }

    pub(super) fn sync_beach_pop(&mut self) {
        let Some(catalog) = &self.catalog else {
            return;
        };
        if catalog.assets.set != 19 {
            return;
        }
        let target = beach_pop_instrument_target(beach_pop_count(&self.units, catalog));
        let current = self
            .units
            .iter()
            .filter(|u| is_beach_pop_instrument(&u.api_name))
            .count();
        if current == target {
            return;
        }
        if current > target {
            let mut drop = current - target;
            let mut i = self.units.len();
            while i > 0 && drop > 0 {
                i -= 1;
                if is_beach_pop_instrument(&self.units[i].api_name) {
                    self.units.remove(i);
                    drop -= 1;
                }
            }
            return;
        }
        let mut occupied = [false; 28];
        let mut present = BTreeSet::new();
        for u in &self.units {
            if let Some(idx) = u.board_index.filter(|&i| i < 28) {
                occupied[idx as usize] = true;
            }
            if is_beach_pop_instrument(&u.api_name) {
                present.insert(u.api_name.clone());
            }
        }
        let mut need = target - current;
        for id in BEACH_POP_DEFAULTS
            .into_iter()
            .chain(BEACH_POP_INSTRUMENTS.into_iter())
        {
            if need == 0 {
                break;
            }
            if present.contains(id) {
                continue;
            }
            let Some(cell) = (0..4)
                .rev()
                .flat_map(|row| (0..7).map(move |col| (row * 7 + col) as u8))
                .find(|&idx| !occupied[idx as usize])
            else {
                break;
            };
            occupied[cell as usize] = true;
            present.insert(id.to_owned());
            self.units.push(Unit {
                api_name: id.to_owned(),
                stars: None,
                items: Vec::new(),
                board_index: Some(cell),
            });
            need -= 1;
        }
    }

    pub fn at(&self, cell: u8) -> Option<&Unit> {
        self.units.iter().find(|u| u.board_index == Some(cell))
    }

    // A roster drop on an occupied hex uses normal auto-placement. Preview
    // that exact result instead of promising to replace the current occupant.
    pub fn add_target(&self, id: &str, cell: u8) -> Option<u8> {
        if self.board_full() || self.units.iter().any(|u| u.api_name == id) {
            return None;
        }
        if self.at(cell).is_none() {
            return Some(cell);
        }
        let mut team = self.units.clone();
        team.push(Unit {
            api_name: id.into(),
            items: vec![],
            stars: None,
            board_index: None,
        });
        auto_place(&mut team, None, self.catalog.as_ref());
        team.last()?.board_index
    }

    pub fn act(&mut self, action: Action, drop_cell: Option<u8>, right: bool) {
        use Action::*;
        if self.plan_edits_locked()
            && matches!(action, Cell(_) | ToggleDone(..) | ItemSlot(_) | Add(_) | Equip(_) | Clear)
        {
            return;
        }
        self.search = false;
        self.search_selected = false;
        let previous = self.detail.take();
        if action != Clear { self.reset_until = None; }
        if right && matches!(action, Pin(_)) {
            if let Pin(id) = action { self.act(CompDetail(Some(id)), None, false); }
            return;
        }
        if right {
            let cell = match action {
                Cell(i) => Some(i),
                ToggleDone(Some(i), _) if !self.folded && !self.minimized && self.tab == Tab::Plan => Some(i),
                _ => None,
            };
            if let Some(i) = cell {
                if self.at(i).is_some_and(|u| is_beach_pop_instrument(&u.api_name)) {
                    return;
                }
                let count = self.units.len();
                self.units.retain(|u| u.board_index != Some(i));
                if count != self.units.len() {
                    self.edited = true;
                    self.sync_beach_pop();
                }
            }
            return;
        }
        match action {
            Credits => (),
            ItemSlot(slot) => {
                self.item_slot = slot;
                self.query.clear();
                self.offsets[Tab::Plan as usize] = 0;
            }
            Equip(item) => {
                let Some((cell, index)) = self.item_slot.take() else { return };
                if let Some(unit) = self.units.iter_mut().find(|u| u.board_index == Some(cell)) {
                    match item {
                        Some(id) if index < unit.items.len() => unit.items[index] = id,
                        Some(id) if unit.items.len() < super::stats::MAX_ITEMS => unit.items.push(id),
                        None if index < unit.items.len() => { unit.items.remove(index); }
                        _ => return,
                    }
                    self.edited = true;
                }
                self.sync_beach_pop();
                self.query.clear();
                self.offsets[Tab::Plan as usize] = 0;
            }
            Tool(edit) => {
                if matches!(
                    edit,
                    super::tools::Edit::Open(_)
                        | super::tools::Edit::Calculator(_)
                        | super::tools::Edit::Select(_)
                        | super::tools::Edit::Orb(_)
                        | super::tools::Edit::Smeech(_)
                ) {
                    self.offsets[Tab::Tools as usize] = 0;
                }
                if matches!(edit, super::tools::Edit::Open(Some(super::tools::TECH_VAULT))) {
                    self.query.clear();
                }
                if matches!(edit, super::tools::Edit::Calculator(true))
                    && !self.roll_units().any(|u| Some(&u.api_name) == self.tools.unit.as_ref())
                {
                    let first = self.roll_units().next().map(|u| u.api_name.clone());
                    self.tools.unit = first;
                    self.tools.inputs[1] = 0;
                }
                self.tools.edit(edit);
            }
            // One build icon adds only that item; mirrors the build row icons in `TftExplorerAnswer.tsx`.
            BuildItem(item, _) => {
                let idx = self.stats.question.active;
                self.act(Explore(super::stats::Edit::AddItems(idx, vec![item])), None, false);
            }
            ExplorerPortrait(idx, excluded) => {
                if !excluded && self.stats.question.units.len() > 1 {
                    self.act(Explore(super::stats::Edit::FocusUnit(idx)), None, false);
                }
            }
            Explore(edit) => {
                use super::stats::{Edit, Picker};
                // Like ExplorerSearch in src/full-app/tft/TftExplorerQuestion.tsx, each rail
                // field starts typing on the first click. Refocusing keeps the current text.
                if let Edit::Pick(kind @ (Picker::Add | Picker::Exclude)) = &edit {
                    self.search = true;
                    if self.stats.picker.as_ref() == Some(kind) {
                        return;
                    }
                }
                // Clicking an uncovered result must not transfer the exclusion text to row search.
                if self.stats.picker == Some(Picker::Exclude) {
                    self.stats.picker = None;
                    self.query.clear();
                    self.offsets[self.tab as usize] = 0;
                }
                if matches!(
                    edit,
                    super::stats::Edit::Sort(_)
                        | super::stats::Edit::ItemFilter(..)
                ) {
                    self.offsets[self.tab as usize] = 0;
                } else if matches!(edit, super::stats::Edit::Expand(_)) {
                } else if matches!(edit, super::stats::Edit::MinGames(_)) {
                    self.offsets[self.tab as usize] = 0;
                } else if !matches!(edit, Edit::Target(_)) && !matches!(&edit, Edit::Pick(kind) if kind.is_menu()) {
                    self.query.clear();
                    self.offsets[self.tab as usize] = 0;
                }
                self.stats.edit(edit);
            }
            Fold => {
                self.comp_versions_open = false;
                if self.minimized {
                    self.minimized = false;
                } else {
                    if !self.folded { self.close_item_page(); }
                    self.folded = !self.folded;
                }
            }
            ToggleMini => {
                self.comp_versions_open = false;
                if !self.minimized { self.close_item_page(); }
                self.minimized = !self.minimized;
            }
            Cost(cost) => {
                self.cost = cost;
                self.offsets[Tab::Plan as usize] = self.search_offset();
            }
            Guide(on) => {
                self.guide_open = on;
                self.augments_open = false;
                self.offsets[Tab::Plan as usize] = 0;
            }
            CompAugments => {
                self.augments_open = true;
                self.guide_open = false;
                self.offsets[Tab::Plan as usize] = 0;
            }
            CompTabTo(tab) => {
                self.comp_versions_open = false;
                self.comp_tab = tab;
                self.offsets[Tab::Comps as usize] = 0;
                self.comp_guide_offset = 0;
            }
            BambooGuideRetry => self.bamboo.retry(),
            BambooCredit => (),
            Overview(on) => {
                if self.tab == Tab::Augments {
                    self.aug_overview = on;
                } else {
                    self.overview = on;
                }
                self.offsets[self.tab as usize] = 0;
            }
            Provider(_) if self.tab == Tab::Items => (),
            Provider(source) => {
                // A comp search carries over: the new source's list is searched again.
                if self.tab == Tab::Comps {
                    self.comp_versions_open = false;
                    self.comp_source = Some(source);
                    self.comp_plan = None;
                    self.item_start_offset = 0;
                } else {
                    self.query.clear();
                    self.aug_source = Some(source);
                }
                self.offsets[self.tab as usize] = 0;
                self.tier = None;
            }
            CompVersionsMenu(open) => {
                self.comp_versions_open = open && self.tab == Tab::Comps && self.comp_detail.is_some();
                self.stats.menu_offset = 0;
            }
            CompDetail(id) => {
                self.comp_versions_open = false;
                self.stats.menu_offset = 0;
                if id.is_some() && self.comp_detail.is_some() {
                    // Picking the open version keeps the current scroll position.
                    if id == self.comp_detail {
                        return;
                    }
                    // Another version of the open comp: Back still returns to the list.
                    self.offsets[Tab::Comps as usize] = 0;
                    self.comp_guide_offset = 0;
                    self.comp_detail = id;
                    return;
                }
                if id.is_some() {
                    self.detail_from_teams = self.tab == Tab::Explorer;
                    self.tab = Tab::Comps;
                } else if self.detail_from_teams {
                    self.tab = Tab::Explorer;
                    self.detail_from_teams = false;
                }
                let offset = &mut self.offsets[Tab::Comps as usize];
                if id.is_some() {
                    self.list_offset = *offset;
                    *offset = 0;
                } else {
                    *offset = self.list_offset;
                }
                self.comp_guide_offset = 0;
                self.comp_detail = id;
                self.comp_tab = CompTab::Guide;
            }
            Pin(id) => {
                self.comp_versions_open = false;
                self.unpin_failed = false;
                self.pin_failed = crate::tft::tft_pinned_comp_set(Some(id)).is_err();
                if !self.pin_failed {
                    self.reset_pin_failed = false;
                    self.act(Open(Tab::Plan), None, false);
                }
            }
            Unpin(id) => {
                self.comp_versions_open = false;
                self.pin_failed = false;
                // The app may have pinned another comp since this button was drawn. That pin
                // stays, and the next revision poll loads it.
                if self.pin.as_ref() != Some(&id) {
                    return;
                }
                let stored = crate::tft::tft_pinned_comp_cas(Some(id), None);
                self.unpin_failed = stored.is_err();
                if stored == Ok(None) {
                    // Keep planner units; clear pin identity immediately so PIN_REVISION polling
                    // sees pin == self.pin and does not wipe an unedited board.
                    self.pin = None;
                    self.guide = None;
                    self.guide_open = false;
                    self.augments_open = false;
                    self.alt_carries.clear();
                    self.reset_pin_failed = false;
                }
            }
            RetryFeed(target) => self.request_retry(target),
            DrawerScroll(_) | RailScroll(_) => (),
            Recipes(on) => {
                self.close_item_page();
                self.item_list = !on;
                self.query.clear();
                self.tier = None;
                self.kind = None;
                self.offsets[self.tab as usize] = 0;
            }
            Component(id) => self.component = Some(id),
            Clear => {
                let now = std::time::Instant::now();
                if self.reset_until.take().is_none_or(|t| now >= t) {
                    self.reset_until = Some(now + std::time::Duration::from_secs(3));
                    return;
                }
                if self.clear_plan() {
                    self.edited = true;
                }
            }
            Search => {
                self.stats.menu_offset = 0;
                if self.tab == Tab::Explorer && self.stats.picker == Some(super::stats::Picker::Exclude) {
                    self.stats.picker = None;
                    self.query.clear();
                    self.offsets[self.tab as usize] = 0;
                }
                self.search = true;
            }
            SearchItem(label) => {
                self.query = label;
                self.offsets[self.tab as usize] = 0;
            }
            ClearSearch => {
                self.query.clear();
                self.reconcile_comp_tier();
                self.offsets[self.tab as usize] = 0;
            }
            Tier(tier) => {
                self.tier = tier;
                self.offsets[self.tab as usize] = 0;
            }
            // The rows keep their place, so the scroll does too.
            CompPlan(plan) => self.comp_plan = plan,
            Kind(kind) => {
                self.kind = kind;
                self.offsets[self.tab as usize] = 0;
            }
            ItemStart(open) => {
                self.comp_versions_open = false;
                self.item_start_open = open;
                if open {
                    self.comp_detail = None;
                }
                self.item_start_offset = 0;
                self.offsets[Tab::Comps as usize] = 0;
            }
            Family(family) => self.item_family = family,
            HoldItem(id) => {
                if self.held_items.remove(&id).is_none() {
                    if self.held_items.len() < usize::from(crate::tft::items::MAX_HELD) {
                        self.held_items.insert(id, 1);
                    }
                }
                self.reconcile_comp_tier();
                self.item_start_offset = 0;
                self.offsets[Tab::Comps as usize] = 0;
            }
            ClearHeld => {
                self.held_items.clear();
                self.reconcile_comp_tier();
                self.item_start_offset = 0;
                self.offsets[Tab::Comps as usize] = 0;
            }
            CarryAlt(id, on) => {
                if on {
                    self.alt_carries.insert(id);
                } else {
                    self.alt_carries.remove(&id);
                }
            }
            SmeechMode(on) => {
                if self.smeech_mode != on {
                    self.smeech_mode = on;
                    self.reset_until = None;
                }
            }
            SmeechPick(id) => self.smeech_pick = Some(id),
            SmeechClearPick => {
                self.smeech_pick = None;
                self.reset_until = None;
            }
            SmeechFilter(min) => {
                self.smeech_filter = match min {
                    3 | 5 | 7 => min,
                    _ => 0,
                };
                self.smeech_page = 0;
            }
            SmeechPage(page) => self.smeech_page = page,
            Open(tab) => {
                self.comp_versions_open = false;
                self.close_item_page();
                self.item_slot = None;
                self.detail_from_teams = false;
                if self.comp_detail.take().is_some() {
                    self.offsets[Tab::Comps as usize] = self.list_offset;
                }
                self.stats.picker = None;
                self.stats.target = None;
                if tab == Tab::Tools && self.tab == Tab::Tools {
                    self.tools.edit(super::tools::Edit::Open(None));
                }
                self.tier = None;
                self.comp_plan = None;
                self.kind = None;
                self.minimized = false;
                self.folded = false;
                self.tab = tab;
                self.guide_open = false;
                self.augments_open = false;
                self.query.clear();
            }
            TogglePlannerTraits => {
                self.settings.planner_traits_collapsed = !self.settings.planner_traits_collapsed;
            }
            ToggleCompGuide => {
                self.settings.comp_guide_collapsed = !self.settings.comp_guide_collapsed;
            }
            Detail(id) => {
                if self.item_page_for(&id) {
                    self.detail = None;
                    self.open_item_page(id);
                } else {
                    self.detail = (previous.as_ref() != Some(&id)).then_some(id);
                }
            }
            ItemPage => self.close_item_page(),
            SortUsers(column) => self.sort_item_users(column),
            ItemUsersRetry => self.retry_item_users(),
            HoverUser(_) => (),
            ToggleDone(cell, index) => self.toggle_done(cell, index),
            Cell(cell) => {
                let drop_cell = drop_cell.filter(|&to| to != cell);
                if drop_cell.is_none() {
                    if let Some(current_id) = self
                        .at(cell)
                        .filter(|u| is_beach_pop_instrument(&u.api_name))
                        .map(|u| u.api_name.clone())
                    {
                        let other: BTreeSet<&str> = self
                            .units
                            .iter()
                            .filter(|u| u.board_index != Some(cell) && is_beach_pop_instrument(&u.api_name))
                            .map(|u| u.api_name.as_str())
                            .collect();
                        let pos = BEACH_POP_INSTRUMENTS
                            .iter()
                            .position(|&id| id == current_id)
                            .unwrap_or(0);
                        if let Some(&next) = (1..BEACH_POP_INSTRUMENTS.len())
                            .map(|step| &BEACH_POP_INSTRUMENTS[(pos + step) % BEACH_POP_INSTRUMENTS.len()])
                            .find(|&&id| !other.contains(id))
                        {
                            if let Some(u) = self.units.iter_mut().find(|u| u.board_index == Some(cell)) {
                                u.api_name = next.to_owned();
                                self.edited = true;
                            }
                        }
                        return;
                    }
                    if self.at(cell).is_some_and(|u| !self.playable(&u.api_name)) {
                        return;
                    }
                }
                for u in &mut self.units {
                    if u.board_index == Some(cell) {
                        self.edited = true;
                        if let Some(to) = drop_cell {
                            u.board_index = Some(to);
                        } else {
                            u.stars = Some(if matches!(u.stars, Some(1 | 3)) { 2 } else { 3 });
                        }
                    } else if drop_cell.is_some() && u.board_index == drop_cell {
                        self.edited = true;
                        u.board_index = Some(cell);
                    }
                }
            }
            Add(id) => {
                if let Some(i) = self.units.iter().position(|u| u.api_name == id) {
                    if drop_cell.is_none() {
                        self.units.remove(i);
                        self.sync_beach_pop();
                        self.edited = true;
                    }
                    return;
                }
                if self.board_full() {
                    return;
                }
                let items = self
                    .catalog
                    .as_ref()
                    .and_then(|c| c.assets.champion_cards.get(&id))
                    .map(|c| c.recommended.iter().take(3).cloned().collect())
                    .unwrap_or_default();
                let board_index = drop_cell.filter(|&i| self.at(i).is_none());
                self.units.push(Unit {
                    api_name: id,
                    items,
                    stars: None,
                    board_index,
                });
                auto_place(&mut self.units, None, self.catalog.as_ref());
                self.sync_beach_pop();
                self.edited = true;
            }
        }
    }
}

// Ties follow the first appearance on the board.
fn priority<'a>(parts: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let mut counts = Vec::new();
    for part in parts {
        if let Some((_, n)) = counts.iter_mut().find(|(id, _)| *id == part) {
            *n += 1;
        } else {
            counts.push((part, 1));
        }
    }
    counts.sort_by_key(|(_, n)| std::cmp::Reverse(*n));
    counts.into_iter().take(5).map(|(id, _)| id).collect()
}

#[cfg(test)]
mod tests {

    #[test]
    fn click_cycles_a_beach_pop_instrument_and_drag_moves_it() {
        let mut panel = Panel::default();
        panel.units = serde_json::from_value(serde_json::json!([
            {"api_name": "TFT19_Maracas", "stars": null, "items": [], "board_index": 11},
        ])).unwrap();
        panel.act(Action::Cell(11), Some(11), false);
        assert_ne!(panel.units[0].api_name, "TFT19_Maracas");
        assert_eq!(panel.units[0].stars, None);
        panel.act(Action::Cell(11), Some(10), false);
        assert_eq!(panel.units[0].board_index, Some(10));
    }

    #[test]
    fn clicking_empty_hex_leaves_plan_unedited() {
        let mut panel = Panel::default();
        panel.act(Action::Cell(11), Some(11), false);
        assert!(!panel.edited);
    }

    #[test]
    fn planner_write_reports_disk_failure() {
        crate::vault::with_test_data(|root| {
            let mut panel = Panel::default();
            panel.pin = Some("example".into());
            std::fs::create_dir_all(root.join("Swapper").join(PLAN_FILE)).unwrap();
            assert!(panel.write_plan().is_err());
        });
    }

    use super::*;
    use Action::*;
    #[test]
    fn carousel_priority() {
        assert_eq!(
            priority(["rod", "bow", "vest", "bow"].into_iter()),
            ["bow", "rod", "vest"]
        );
        let mut p = Panel::default();
        p.guide = Some(
            serde_json::from_value(serde_json::json!({
                "id":"a","name":"a","source":"TFTAcademy","source_url":"",
                "units":[],"traits":[],"augments":[],"stage_tips":[],"carousel":["z","a","z"]
            }))
            .unwrap(),
        );
        assert_eq!(p.carousel(), ["z", "a", "z"]);
    }

    #[test]
    fn explorer_rail_focus_is_immediate_and_does_not_leak_into_row_search() {
        use super::super::stats::{Edit, Picker};
        let mut p = Panel::default();
        p.act(Open(Tab::Explorer), None, false);
        for kind in [Picker::Add, Picker::Exclude] {
            p.act(Explore(Edit::Pick(kind.clone())), None, false);
            assert!(p.search && p.query.is_empty());
            p.query = "f".into();
            p.act(Explore(Edit::Pick(kind)), None, false);
            assert_eq!(p.query, "f");
        }
        p.act(Search, None, false);
        assert!(p.search && p.stats.picker.is_none() && p.query.is_empty());
        p.act(SearchItem("Fishbones".into()), None, false);
        assert!(!p.search);
        assert_eq!(p.query, "Fishbones");
        assert!(p.stats.question.is_empty());
    }

    #[test]
    fn build_item_click_adds_only_clicked_item() {
        use super::super::stats::Edit;
        let mut p = Panel::default();
        p.act(Explore(Edit::AddUnit("u".into(), Some(2))), None, false);
        p.act(Explore(Edit::AddItems(0, vec!["a".into()])), None, false);
        p.act(BuildItem("b".into(), vec!["b".into(), "c".into()]), None, false);
        assert_eq!(p.stats.question.units[0].items, ["a", "b"]);
    }

    #[test]
    fn old_panel_preferences_keep_working() {
        let _: TftSettings = serde_json::from_str(
            r#"{"teamPlanner":false,"pinnedComp":false,"augmentTiers":false,"itemTiers":false,"stageTips":false,"plannerKey":51,"plannerAlt":false}"#,
        )
        .unwrap();
    }

    #[test]
    fn edit_without_losing_positions_or_targets() {
        let mut p = Panel::default();
        p.act(Add("a".into()), Some(0), false);
        p.act(Add("b".into()), Some(4), false);
        p.act(Add("b".into()), None, false);
        assert_eq!(p.units.len(), 1);
        p.act(Add("b".into()), Some(4), false);
        assert_eq!(p.units.len(), 2);
        p.act(Cell(0), Some(4), false);
        assert_eq!(p.at(0).unwrap().api_name, "b");
        p.act(Cell(4), None, false);
        assert_eq!(p.at(4).unwrap().stars, Some(3));
        p.act(Cell(4), None, true);
        assert!(p.at(4).is_none());
        p.act(Clear, None, false);
        assert_eq!(p.units.len(), 1);
        p.act(Clear, None, false);
        assert!(p.units.is_empty());
    }

    fn beach_pop_catalog() -> Catalog {
        let beach_units = [
            "DA_Taric19",
            "DA_Zoe19",
            "DA_Ashe19",
            "DA_Renekton19",
            "DA_Syndra19",
            "DA_Graves19",
            "DA_Zac19",
        ];
        let mut champs = serde_json::Map::new();
        let mut costs = serde_json::Map::new();
        let mut champ_traits = serde_json::Map::new();
        for id in beach_units {
            champs.insert(id.into(), serde_json::json!({"name": id}));
            costs.insert(id.into(), serde_json::json!(2));
            champ_traits.insert(id.into(), serde_json::json!({ BEACH_POP_TRAIT: 1 }));
        }
        champs.insert("DA_Vayne19".into(), serde_json::json!({"name": "Vayne"}));
        costs.insert("DA_Vayne19".into(), serde_json::json!(4));
        champ_traits.insert("DA_Vayne19".into(), serde_json::json!({"DA_Trickshot19": 1}));
        for i in 0..28 {
            let id = format!("DA_Unit{i}_19");
            champs.insert(id.clone(), serde_json::json!({"name": &id}));
            costs.insert(id.clone(), serde_json::json!(2));
            champ_traits.insert(id, serde_json::json!({"DA_Trickshot19": 1}));
        }
        for i in 0..30 {
            let id = format!("DA_Fill{i}_19");
            champs.insert(id.clone(), serde_json::json!({"name": &id}));
            costs.insert(id.clone(), serde_json::json!(2));
            champ_traits.insert(id, serde_json::json!({"DA_Trickshot19": 1}));
        }
        for id in ["DA_Extra19", "DA_Eleventh19"] {
            champs.insert(id.into(), serde_json::json!({"name": id}));
            costs.insert(id.into(), serde_json::json!(2));
            champ_traits.insert(id.into(), serde_json::json!({"DA_Trickshot19": 1}));
        }
        for id in BEACH_POP_INSTRUMENTS {
            champs.insert(id.into(), serde_json::json!({"name": id}));
            costs.insert(id.into(), serde_json::json!(0));
        }
        serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": champs,
                "traits": {
                    BEACH_POP_TRAIT: {"name": "Beach Pop"},
                    "DA_Trickshot19": {"name": "Trickshot"}
                },
                "items": {
                    BEACH_POP_EMBLEM: {"name": "Beach Pop Emblem"}
                },
                "augments": {},
                "wisps": {},
                "champion_costs": costs
            },
            "champion_traits": champ_traits,
            "trait_breakpoints": { BEACH_POP_TRAIT: [0], "DA_Trickshot19": [2] },
            "item_traits": { BEACH_POP_EMBLEM: BEACH_POP_TRAIT },
            "augment_tiers": {},
            "legends": []
        }))
        .unwrap()
    }

    #[test]
    fn beach_pop_spawns_and_removes_instruments_across_breakpoints_without_duplicates() {
        let mut p = Panel::default();
        p.catalog = Some(beach_pop_catalog());

        let instruments = |panel: &Panel| -> Vec<(String, Option<u8>)> {
            panel
                .units
                .iter()
                .filter(|u| is_beach_pop_instrument(&u.api_name))
                .map(|u| (u.api_name.clone(), u.board_index))
                .collect()
        };

        // 2 Beach Pop -> 0 instruments.
        p.act(Add("DA_Taric19".into()), Some(0), false);
        p.act(Add("DA_Zoe19".into()), Some(1), false);
        assert!(instruments(&p).is_empty());
        assert_eq!(p.roll_units().count(), 2);

        // 2 -> 3 Beach Pop -> spawns Maracas on back row (hex 21); unit count stays 3.
        p.act(Add("DA_Ashe19".into()), Some(2), false);
        assert_eq!(instruments(&p), vec![("TFT19_Maracas".into(), Some(21))]);
        assert_eq!(p.roll_units().count(), 3);

        // Drag Maracas to hex 10, then 3 -> 5 (4th champ + emblem on Vayne): keeps Maracas at 10, adds Ukelele on back row 21.
        p.act(Cell(21), Some(10), false);
        assert_eq!(instruments(&p), vec![("TFT19_Maracas".into(), Some(10))]);
        p.act(Add("DA_Renekton19".into()), Some(3), false);
        assert_eq!(instruments(&p), vec![("TFT19_Maracas".into(), Some(10))]);
        p.act(Add("DA_Vayne19".into()), Some(4), false);
        p.act(ItemSlot(Some((4, 0))), None, false);
        p.act(Equip(Some(BEACH_POP_EMBLEM.into())), None, false);
        assert_eq!(
            instruments(&p),
            vec![
                ("TFT19_Maracas".into(), Some(10)),
                ("TFT19_Ukelele".into(), Some(21)),
            ]
        );
        assert_eq!(p.roll_units().count(), 5);

        // 5 -> 7 Beach Pop -> NO 3rd instrument.
        p.act(Add("DA_Syndra19".into()), Some(5), false);
        p.act(Add("DA_Graves19".into()), Some(6), false);
        assert_eq!(instruments(&p).len(), 2);
        assert_eq!(p.roll_units().count(), 7);

        // 7 -> 4 Beach Pop -> removes newest (Ukelele), keeps Maracas where dragged (hex 10).
        p.act(Add("DA_Graves19".into()), None, false);
        p.act(Add("DA_Syndra19".into()), None, false);
        p.act(Add("DA_Vayne19".into()), None, false);
        assert_eq!(instruments(&p), vec![("TFT19_Maracas".into(), Some(10))]);
        assert_eq!(p.roll_units().count(), 4);

        // 4 -> 5 -> 2 Beach Pop -> drops all instruments.
        p.act(Add("DA_Syndra19".into()), Some(5), false);
        assert_eq!(instruments(&p).len(), 2);
        p.act(Add("DA_Syndra19".into()), None, false);
        p.act(Add("DA_Renekton19".into()), None, false);
        p.act(Add("DA_Ashe19".into()), None, false);
        assert!(instruments(&p).is_empty());
        assert_eq!(p.roll_units().count(), 2);

        // Loaded comp with 3 Beach Pop + pre-existing Maracas gets no duplicate.
        p.guide = Some(
            serde_json::from_value(serde_json::json!({
                "id": "demo:vayne-graves",
                "name": "Vayne Graves",
                "source": "TFTAcademy",
                "source_url": "",
                "set": 19,
                "units": [
                    {"api_name": "DA_Taric19", "stars": 2, "items": [], "board_index": 0},
                    {"api_name": "DA_Graves19", "stars": 2, "items": [], "board_index": 2},
                    {"api_name": "DA_Zac19", "stars": 2, "items": [], "board_index": 3},
                    {"api_name": "TFT19_Maracas", "stars": null, "items": [], "board_index": 11}
                ],
                "traits": []
            }))
            .unwrap(),
        );
        p.restore();
        assert_eq!(instruments(&p), vec![("TFT19_Maracas".into(), Some(11))]);
        assert_eq!(p.roll_units().count(), 3);
    }

    #[test]
    fn planner_survives_data_refresh_restart_and_external_pin_clear() {
        use super::super::data::Update;
        crate::vault::with_test_data(|_| {
            let mut p = Panel::default();
            p.act(Add("DA_Vayne19".into()), Some(21), false);
            p.act(Add("DA_Graves19".into()), Some(22), false);
            p.folded = false;
            p.save_plan();

            // App restart: restore saved plan, then receive Catalog + Comps refreshes.
            let mut restarted = Panel::default();
            restarted.folded = true;
            assert!(restarted.load_saved_plan());
            assert!(!restarted.folded);
            assert_eq!(restarted.units.len(), 2);
            assert_eq!(restarted.units[0].api_name, "DA_Vayne19");

            let comp: Comp = serde_json::from_value(serde_json::json!({
                "id": "tftacademy:vayne",
                "name": "Vayne",
                "source": "TFTAcademy",
                "source_url": "",
                "set": 19,
                "units": [{"api_name": "DA_Taric19", "stars": 2, "items": [], "board_index": 0}],
                "traits": []
            }))
            .unwrap();
            restarted.receive(Update::Comps(vec![comp.clone()]));
            assert_eq!(restarted.units.len(), 2);
            assert_eq!(restarted.units[0].api_name, "DA_Vayne19");

            // Automatic external pin clear (e.g. mid-game history write) does not wipe active units or fold,
            // even for an unedited pinned comp.
            let mut pinned = Panel::default();
            pinned.folded = false;
            pinned.load_pin(Some("tftacademy:vayne".into()));
            pinned.receive(Update::Comps(vec![comp.clone()]));
            assert!(!pinned.edited);
            assert_eq!(pinned.units.len(), 1);
            assert_eq!(pinned.apply_external_pin(None, false), None);
            assert!(!pinned.folded);
            assert_eq!(pinned.units.len(), 1);

            restarted.pin = Some("tftacademy:vayne".into());
            restarted.guide = Some(comp.clone());
            assert_eq!(restarted.apply_external_pin(None, false), None);
            assert!(restarted.pin.is_none());
            assert_eq!(restarted.units.len(), 2);

            // Late Update::Guide or repeated Update::Comps keeps edited units and open state intact.
            restarted.pin = Some("tftacademy:vayne".into());
            restarted.receive(Update::Guide("tftacademy:vayne".into(), Some(comp.clone())));
            restarted.receive(Update::Comps(vec![comp]));
            assert!(!restarted.folded);
            assert_eq!(restarted.units.len(), 2);
            assert_eq!(restarted.units[0].api_name, "DA_Vayne19");

            // Tab switches and fold/unfold never drop the plan.
            restarted.act(Open(Tab::Comps), None, false);
            restarted.act(Open(Tab::Explorer), None, false);
            restarted.act(Fold, None, false);
            assert!(restarted.folded);
            restarted.act(Open(Tab::Plan), None, false);
            assert!(!restarted.folded);
            assert_eq!(restarted.units.len(), 2);

            Panel::clear_saved_plan();
            let mut next_game = Panel::default();
            assert!(!next_game.load_saved_plan());
        });
    }

    /// A running game's planner with a pinned comp, saved to disk as the overlay does.
    fn planned() -> Panel {
        let mut p = Panel::default();
        p.act(Add("DA_Vayne19".into()), Some(21), false);
        p.pin = Some("tftacademy:vayne".into());
        crate::tft::tft_pinned_comp_set(p.pin.clone()).unwrap();
        p.starred.insert("DA_Vayne19".into(), 3);
        p.save_plan();
        p
    }

    /// One log batch of synthetic lines, applied as the overlay loop applies it.
    fn read_log(p: &mut Panel, lines: &[(i64, String)]) {
        use super::super::shop::{line, ClientLog};
        let lines: Vec<_> = lines.iter().map(|(age, body)| line(*age, body)).collect();
        let log = ClientLog::fake(&lines).poll();
        p.log_match(log.seen.as_deref(), log.joined.as_deref(), &log.stars);
    }

    #[test]
    fn a_new_match_empties_the_planner_once() {
        use super::super::shop::join;
        crate::vault::with_test_data(|_| {
            read_log(&mut Panel::default(), &[(0, join(1))]);
            let mut p = planned();
            read_log(&mut p, &[(0, join(2))]);
            assert!(p.units.is_empty() && p.pin.is_none() && p.guide.is_none() && !p.edited);
            assert!(p.starred.is_empty() && p.carousel().is_empty());
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), None);
            assert!(!Panel::default().load_saved_plan(), "saved plan deleted");
            // The same id again mid-match leaves what the player built since.
            p.act(Add("DA_Graves19".into()), Some(22), false);
            read_log(&mut p, &[(0, join(2))]);
            assert_eq!(p.units.len(), 1);
        });
    }

    #[test]
    fn a_new_match_clears_a_plan_the_panel_never_loaded() {
        use super::super::shop::join;
        crate::vault::with_test_data(|_| {
            planned();
            // No renderer yet: the saved plan and pin are still only on disk.
            read_log(&mut Panel::default(), &[(0, join(2))]);
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), None);
            assert!(!Panel::default().load_saved_plan());
        });
    }

    #[test]
    fn reconnecting_keeps_the_plan() {
        use super::super::shop::{join, star_up};
        crate::vault::with_test_data(|_| {
            let mut p = Panel::default();
            read_log(&mut p, &[(0, join(1))]);
            let mut p = planned();
            // A dropped connection loads the lobby, then rejoins the same match.
            read_log(&mut p, &[(0, "TFTShopPlayerSubsystem_1: TrySetupShop".into())]);
            read_log(&mut p, &[(0, join(1)), (0, star_up("DA_Graves19", 2))]);
            assert_eq!((p.units.len(), p.pin.is_some()), (1, true));
            assert_eq!(p.starred.get("DA_Vayne19"), Some(&3), "reached marks stay");
            // A client that crashed rejoins with an empty log and a new panel.
            let mut restarted = Panel::default();
            assert!(restarted.load_saved_plan());
            read_log(&mut restarted, &[(0, join(1))]);
            assert_eq!((restarted.units.len(), restarted.pin.is_some()), (1, true));
        });
    }

    #[test]
    fn restarting_the_app_mid_game_keeps_the_plan() {
        use super::super::shop::{join, line, ClientLog};
        crate::vault::with_test_data(|root| {
            planned();
            // The running match was joined before the app started, so only the log has it.
            let log = root.join("TFT.log");
            std::fs::write(&log, line(0, &join(5))).unwrap();
            let mut p = Panel::default();
            assert!(p.load_saved_plan());
            let mut tail = ClientLog::follow(log).unwrap();
            let seen = (0..200)
                .find_map(|_| {
                    std::thread::sleep(std::time::Duration::from_millis(10));
                    let update = tail.poll();
                    assert_eq!(update.joined, None, "old lines never count as joining");
                    update.seen
                })
                .expect("history read");
            p.log_match(Some(&seen), None, &[]);
            read_log(&mut p, &[(0, join(5))]);
            assert_eq!((p.units.len(), p.pin.is_some()), (1, true));
            read_log(&mut p, &[(0, join(6))]);
            assert!(p.units.is_empty() && p.pin.is_none());
        });
    }

    #[test]
    fn explicit_unpin_vs_auto_clear_planner_behaviour() {
        use super::super::data::Update;
        let comp: Comp = serde_json::from_value(serde_json::json!({
            "id": "tftacademy:jazz-jhin",
            "name": "Jazz Jhin",
            "source": "TFTAcademy",
            "source_url": "",
            "set": 19,
            "carousel": ["BFSword", "RecurveBow"],
            "units": [
                {"api_name": "DA_Taric19", "stars": 2, "items": [], "board_index": 0},
                {"api_name": "DA_Graves19", "stars": 2, "items": [], "board_index": 2}
            ],
            "traits": []
        }))
        .unwrap();

        // 1. Explicit unpin while unedited -> clears planner back to empty/default state.
        let mut unedited = Panel::default();
        unedited.folded = false;
        unedited.load_pin(Some(comp.id.clone()));
        unedited.receive(Update::Comps(vec![comp.clone()]));
        unedited.guide_open = true;
        unedited.augments_open = true;
        unedited.alt_carries.insert("DA_Graves19".into());
        assert!(!unedited.edited);
        assert_eq!(unedited.units.len(), 2);
        assert_eq!(unedited.carousel(), vec!["BFSword", "RecurveBow"]);

        assert_eq!(unedited.apply_external_pin(None, true), None);
        assert!(unedited.pin.is_none());
        assert!(unedited.guide.is_none());
        assert!(!unedited.guide_open);
        assert!(!unedited.augments_open);
        assert!(unedited.alt_carries.is_empty());
        assert!(unedited.units.is_empty());
        assert!(!unedited.edited);
        assert!(unedited.carousel().is_empty());

        // 2. Explicit unpin while edited (custom team) -> keeps units, drops pinned-comp identity.
        let mut edited = Panel::default();
        edited.folded = false;
        edited.load_pin(Some(comp.id.clone()));
        edited.receive(Update::Comps(vec![comp.clone()]));
        edited.guide_open = true;
        edited.augments_open = true;
        edited.alt_carries.insert("DA_Graves19".into());
        edited.act(Add("DA_Vayne19".into()), Some(21), false);
        assert!(edited.edited);
        assert_eq!(edited.units.len(), 3);

        assert_eq!(edited.apply_external_pin(None, true), None);
        assert!(edited.pin.is_none());
        assert!(edited.guide.is_none());
        assert!(!edited.guide_open);
        assert!(!edited.augments_open);
        assert!(edited.alt_carries.is_empty());
        assert!(edited.edited);
        assert_eq!(edited.units.len(), 3);
        assert!(edited.carousel().is_empty());

        // 3. Automatic clear (EoG stats write) -> keeps unedited units and open state.
        let mut auto = Panel::default();
        auto.folded = false;
        auto.load_pin(Some(comp.id.clone()));
        auto.receive(Update::Comps(vec![comp]));
        assert!(!auto.edited);
        assert_eq!(auto.units.len(), 2);

        assert_eq!(auto.apply_external_pin(None, false), None);
        assert!(auto.pin.is_none());
        assert!(auto.guide.is_none());
        assert!(!auto.folded);
        assert_eq!(auto.units.len(), 2);
    }

    #[test]
    fn smeech_clear_pick_leaves_the_plan_untouched() {
        let mut p = Panel::default();
        p.act(Add("a".into()), Some(4), false);
        p.act(Cell(4), None, false);
        p.starred.insert("a".into(), 2);
        let before = p.units.clone();
        p.smeech_mode = true;
        p.smeech_pick = Some("board".into());
        p.smeech_filter = 5;
        p.smeech_page = 2;
        p.act(SmeechMode(false), None, false);
        assert_eq!((p.units.clone(), p.smeech_mode, p.smeech_pick.clone()), (before.clone(), false, Some("board".into())));
        p.act(SmeechMode(true), None, false);
        p.act(SmeechClearPick, None, false);
        assert!(p.smeech_pick.is_none());
        assert_eq!(p.units, before);
        assert_eq!(p.units[0].stars, Some(3));
        assert_eq!(p.smeech_filter, 5);
        assert_eq!(p.smeech_page, 2);
    }

    #[test]
    fn smeech_mode_rejects_queued_plan_edits() {
        let mut p = Panel::default();
        p.act(Add("a".into()), Some(4), false);
        p.units[0].items.push("x".into());
        let before = p.units.clone();
        p.smeech_mode = true;
        p.smeech_pick = Some("keep".into());
        p.act(Cell(4), None, false);
        p.act(Cell(4), None, true);
        p.act(ItemSlot(Some((4, 0))), None, false);
        p.act(Equip(None), None, false);
        p.act(Add("b".into()), Some(5), false);
        p.act(Clear, None, false);
        assert_eq!(p.units, before);
        assert_eq!(p.units[0].stars, None);
        assert!(p.item_slot.is_none());
        assert_eq!(p.smeech_pick.as_deref(), Some("keep"));
        p.act(SmeechClearPick, None, false);
        assert!(p.smeech_pick.is_none());
        p.folded = true;
        p.act(Add("b".into()), Some(5), false);
        assert_eq!(p.units.len(), 2);
    }

    #[test]
    fn smeech_update_prunes_stale_pick_and_bumps_version() {
        use super::super::data::Update;
        use crate::tft::smeech::{Row, Unlock};
        let board = Row {
            id: "comp".into(),
            comp_id: "comp".into(),
            title: "Board".into(),
            source: Source::TftAcademy,
            source_url: String::new(),
            units: vec![Unit { api_name: "a".into(), stars: None, items: Vec::new(), board_index: None }],
            traits: Vec::new(),
            removed: Vec::new(),
            added: Vec::new(),
            emblems: Vec::new(),
            note: None,
        };
        let key = super::super::smeech_plan::pick_key(&board);
        let mut p = Panel::default();
        p.smeech_pick = Some("comp".into());
        p.receive(Update::Smeech(p.smeech_gen, Unlock { rule: None, rows: vec![board.clone()] }));
        assert!(p.smeech_pick.is_none(), "old comp-id-only pick is stale");
        assert_eq!(p.tools.smeech_version, 1);
        p.smeech_pick = Some(key.clone());
        p.receive(Update::Smeech(p.smeech_gen, Unlock { rule: None, rows: vec![board] }));
        assert_eq!(p.smeech_pick.as_deref(), Some(key.as_str()));
        assert_eq!(p.tools.smeech_version, 2);
    }

    #[test]
    fn smeech_pick_only_load_does_not_report_a_restored_plan() {
        crate::vault::with_test_data(|_| {
            let mut saved = Panel::default();
            saved.smeech_pick = Some("comp#abc".into());
            saved.save_plan();
            let mut loaded = Panel::default();
            assert!(!loaded.load_saved_plan());
            assert_eq!(loaded.smeech_pick.as_deref(), Some("comp#abc"));
            Panel::clear_saved_plan();
        });
    }

    fn star_catalog() -> Catalog {
        serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": {
                    "DA_Viego19": {"name": "Viego"},
                    "DA_Vi19": {"name": "Vi"},
                    "DA_Sona19": {"name": "Sona"},
                    "DA_Seraphine19_Indie": {"name": "Seraphine"},
                    "DA_Yorick19": {"name": "Yorick"},
                    "TFT19_Maracas": {"name": "Maracas"}
                },
                "items": {}, "traits": {}, "augments": {}, "wisps": {}
            },
            "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {},
            "augment_tiers": {}, "legends": []
        })).unwrap()
    }

    #[test]
    fn canonical_star_ids_accept_forms_aliases_and_reject_trait_shapes() {
        let catalog = star_catalog();
        let id = |raw: &str| canonical_unit_id(raw, &catalog);
        assert_eq!(id("DA_Vi19").as_deref(), Some("DA_Vi19"));
        assert_eq!(id("DA_Viego19").as_deref(), Some("DA_Viego19"));
        assert_eq!(id("DA_Vi19_Pentakill").as_deref(), Some("DA_Vi19"));
        assert_eq!(id("DA_Viego19_Pentakill").as_deref(), Some("DA_Viego19"));
        assert_eq!(id("DA_Viego19_Mosher"), None, "trait-like suffix is not a form");
        assert_eq!(id("DA_Viego19_DA_Mosher19"), None);
        assert_eq!(id("DA_Viego19_Pentakill19"), None);
        assert_eq!(id("TFT19_Viego").as_deref(), Some("DA_Viego19"));
        assert_eq!(id("TFT19_Vi").as_deref(), Some("DA_Vi19"));
        assert_eq!(id("TFT19_Sona_Pentakill").as_deref(), Some("DA_Sona19"));
        assert_eq!(id("TFT19_Maracas").as_deref(), Some("TFT19_Maracas"));
    }

    #[test]
    fn canonical_star_ids_match_repositioned_set19_only_when_unique() {
        let mut catalog = star_catalog();
        catalog.assets.champions.insert(
            "DA_19_Ahri".into(),
            serde_json::from_value(serde_json::json!({"name": "Ahri"})).unwrap(),
        );
        catalog.assets.champions.insert(
            "DA_AkaliKDA19".into(),
            serde_json::from_value(serde_json::json!({"name": "Akali"})).unwrap(),
        );
        catalog.assets.champions.insert(
            "DA_Akali_TrueDamage19".into(),
            serde_json::from_value(serde_json::json!({"name": "Akali"})).unwrap(),
        );
        assert_eq!(canonical_unit_id("DA_Ahri19", &catalog).as_deref(), Some("DA_19_Ahri"));
        assert_eq!(canonical_unit_id("DA_19_Ahri", &catalog).as_deref(), Some("DA_19_Ahri"));
        assert_eq!(canonical_unit_id("DA_Ahri", &catalog), None);
        assert_eq!(canonical_unit_id("DA_AkaliKDA19", &catalog).as_deref(), Some("DA_AkaliKDA19"));
        assert_eq!(
            canonical_unit_id("DA_Akali_TrueDamage19", &catalog).as_deref(),
            Some("DA_Akali_TrueDamage19")
        );
        assert_eq!(canonical_unit_id("DA_Viego19_Mosher", &catalog), None);
        catalog.assets.champions.insert(SERAPHINE.into(), serde_json::from_value(serde_json::json!({"name": "Seraphine"})).unwrap());
        for logged in ["DA_SeraphineIndie19", "DA_SeraphineRisingStar19"] {
            assert_eq!(canonical_unit_id(logged, &catalog).as_deref(), Some(SERAPHINE));
        }
        assert_eq!(canonical_unit_id("DA_Seraphine19_RisingStarTrait", &catalog), None);
        assert_eq!(canonical_unit_id("DA_Viego19_Pentakill19", &catalog), None);
        assert_eq!(canonical_unit_id("DA_Viego19_DA_Mosher19", &catalog), None);
        assert_eq!(canonical_unit_id("DA_Sona19_Pentakill", &catalog).as_deref(), Some("DA_Sona19"));
        // Ambiguous catalog: two Set 19 entries with the same normalized key.
        catalog.assets.champions.insert(
            "DA_Ahri_19".into(),
            serde_json::from_value(serde_json::json!({"name": "Ahri"})).unwrap(),
        );
        assert_eq!(canonical_unit_id("DA_Ahri19", &catalog), None);
    }

    #[test]
    fn manual_done_marks_and_undos_follow_star_targets_and_log_rules() {
        let mut catalog = star_catalog();
        catalog.assets.traits.insert(
            "DA_Pentakill19".into(),
            serde_json::from_value(serde_json::json!({"name": "Pentakill"})).unwrap(),
        );
        catalog.assets.champion_costs.insert("DA_Viego19".into(), 4);
        catalog
            .champion_traits
            .insert("DA_Viego19".into(), BTreeMap::from([("DA_Pentakill19".into(), 1)]));
        let mut p = Panel::default();
        p.catalog = Some(catalog);
        p.act(Add("DA_Viego19".into()), Some(4), false);

        p.edited = false;

        // Mark and unmark manually at default target (2★).
        assert!(!p.reached(&p.units[0]));
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(p.reached(&p.units[0]));
        assert!(!p.edited, "manual done mark must not dirty saved plan");
        // Right-click on the strip button does nothing.
        p.folded = true;
        p.act(ToggleDone(Some(4), 0), None, true);
        assert!(p.reached(&p.units[0]) && p.at(4).is_some());
        p.folded = false;
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(!p.reached(&p.units[0]));

        // Raising target 2 -> 3 clears reached; marking at 3 keeps it done at 2.
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(p.reached(&p.units[0]));
        p.units[0].stars = Some(3);
        assert!(!p.reached(&p.units[0]));
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(p.reached(&p.units[0]));
        p.units[0].stars = Some(2);
        assert!(p.reached(&p.units[0]));

        // Undo on a logged unit survives replay (even higher star) and recanonicalize_stars.
        p.log_stars(true, &[("DA_Viego19".into(), 2)]);
        assert!(p.done_marks.is_empty() && p.undone_stars.is_empty());
        assert!(p.reached(&p.units[0]));
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(!p.reached(&p.units[0]));
        p.log_stars(false, &[("DA_Viego19".into(), 2)]);
        assert!(!p.reached(&p.units[0]), "replaying the same 2★ line must not bring it back");
        p.log_stars(false, &[("DA_Viego19".into(), 3)]);
        assert!(!p.reached(&p.units[0]), "replay alone must never clear undo");
        p.recanonicalize_stars();
        assert!(!p.reached(&p.units[0]), "recanonicalize_stars must preserve undo");

        // Live 2★ after undoing a logged 3★ replaces the logged level with 2:
        // target 2 is done, target 3 is not.
        assert!(p.apply_live_stars(&[("DA_Viego19".into(), 2)]));
        assert_eq!(p.starred.get("DA_Viego19"), Some(&2));
        assert!(p.reached(&p.units[0]));
        p.units[0].stars = Some(3);
        assert!(!p.reached(&p.units[0]));
        p.units[0].stars = Some(2);

        // Live 3★ after undo marks both target 2 and target 3 done.
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(!p.reached(&p.units[0]));
        assert!(p.apply_live_stars(&[("DA_Viego19".into(), 3)]));
        assert_eq!(p.starred.get("DA_Viego19"), Some(&3));
        p.units[0].stars = Some(3);
        assert!(p.reached(&p.units[0]));

        // A new match clears hand marks and undos; neither is serialized to disk.
        p.act(ToggleDone(Some(4), 0), None, false);
        assert!(!p.undone_stars.is_empty());
        let saved = serde_json::to_string(&p.plan_snapshot()).unwrap();
        assert!(!saved.contains("done_marks") && !saved.contains("undone_stars"));
        p.log_stars(true, &[]);
        assert!(p.starred.is_empty() && p.done_marks.is_empty() && p.undone_stars.is_empty());

        // Right-click on the board Done button acts on the cell underneath (removes unit).
        p.act(ToggleDone(Some(4), 0), None, true);
        assert!(p.at(4).is_none());
    }

    #[test]
    fn duplicate_units_toggle_done_uses_the_clicked_copys_star_target() {
        let mut p = Panel::default();
        p.units = vec![
            Unit { api_name: "DA_Rakan19".into(), stars: Some(2), items: vec![], board_index: Some(0) },
            Unit { api_name: "DA_Rakan19".into(), stars: Some(2), items: vec![], board_index: Some(1) },
            Unit { api_name: "DA_Rakan19".into(), stars: Some(3), items: vec![], board_index: Some(2) },
        ];
        // Click the 3★ copy (cell 2): uses target 3, so all copies of Rakan satisfy target 3.
        p.act(ToggleDone(Some(2), 2), None, false);
        assert_eq!(p.done_marks.get("DA_Rakan19"), Some(&3));
        assert!(p.reached(&p.units[2]));
        assert!(p.reached(&p.units[0]));

        // Unplaced duplicates fall back to their index in `units`.
        p.done_marks.clear();
        p.units[0].board_index = None;
        p.units[2].board_index = None;
        p.act(ToggleDone(None, 2), None, false);
        assert_eq!(p.done_marks.get("DA_Rakan19"), Some(&3));
    }

    #[test]
    fn match_id_changes_clear_marks_and_stars_except_first_identification() {
        crate::vault::with_test_data(|_| {
            let mut p = Panel::default();
            p.act(Add("DA_Viego19".into()), Some(4), false);

            // First id via `seen` only identifies the match: hand marks stay.
            p.act(ToggleDone(Some(4), 0), None, false);
            assert_eq!(p.done_marks.get("DA_Viego19"), Some(&2));
            p.log_match(Some("match-a"), None, &[]);
            assert_eq!(p.match_id.as_deref(), Some("match-a"));
            assert_eq!(p.done_marks.get("DA_Viego19"), Some(&2));

            // History finds match B: clears match A's starred/done/undone, keeps plan/pin, applies B's stars.
            p.pin = Some("keep-pin".into());
            p.starred.insert("DA_Viego19".into(), 2);
            p.undone_stars.insert("DA_Viego19".into());
            p.log_match(Some("match-b"), None, &[("DA_Vi19".into(), 2)]);
            assert_eq!(p.match_id.as_deref(), Some("match-b"));
            assert!(p.done_marks.is_empty() && p.undone_stars.is_empty());
            assert_eq!(p.starred.get("DA_Viego19"), None);
            assert_eq!(p.starred.get("DA_Vi19"), Some(&2));
            assert_eq!(p.pin.as_deref(), Some("keep-pin"));
            assert_eq!(p.units.len(), 1);

            // Join for match C after C was already remembered in the same batch clears B's marks and applies C's stars.
            p.done_marks.insert("DA_Vi19".into(), 2);
            p.undone_stars.insert("DA_Vi19".into());
            p.log_match(Some("match-c"), Some("match-c"), &[("DA_Sona19".into(), 3)]);
            assert_eq!(p.match_id.as_deref(), Some("match-c"));
            assert!(p.done_marks.is_empty() && p.undone_stars.is_empty());
            assert_eq!(p.starred.get("DA_Vi19"), None);
            assert_eq!(p.starred.get("DA_Sona19"), Some(&3));
            assert_eq!(p.pin.as_deref(), Some("keep-pin"));
            assert_eq!(p.units.len(), 1);
        });
    }

    #[test]
    fn reached_counts_viego_and_form_suffixed_star_ups() {
        let mut p = Panel::default();
        p.catalog = Some(star_catalog());
        p.act(Add("DA_Viego19".into()), Some(4), false);
        p.units[0].stars = Some(3);
        p.log_stars(false, &[("DA_Viego19".into(), 2)]);
        assert!(!p.reached(&p.units[0]));
        p.log_stars(false, &[("DA_Viego19".into(), 3)]);
        assert!(p.reached(&p.units[0]));

        let mut p = Panel::default();
        p.catalog = Some(star_catalog());
        p.act(Add("DA_Sona19".into()), Some(5), false);
        p.units[0].stars = Some(3);
        p.log_stars(false, &[("DA_Sona19".into(), 2), ("DA_Sona19_Pentakill".into(), 3)]);
        assert!(p.reached(&p.units[0]), "form suffix 3★ must beat the exact 2★ alias");
        assert_eq!(p.starred.get("DA_Sona19"), Some(&3));
        assert_eq!(p.starred.len(), 1);

        p.log_stars(false, &[("TFT19_Viego".into(), 2)]);
        assert_eq!(p.starred.get("DA_Viego19"), Some(&2));
        assert!(!p.log_stars(false, &[("DA_Viego19_Mosher".into(), 3)]));
        assert_eq!(p.starred.get("DA_Viego19"), Some(&2));

        let mut late = Panel::default();
        late.act(Add("DA_Sona19".into()), Some(5), false);
        late.log_stars(false, &[("DA_Sona19".into(), 2), ("DA_Sona19_Pentakill".into(), 3)]);
        late.receive(super::super::data::Update::Catalog(Box::new(star_catalog())));
        assert_eq!(late.starred.get("DA_Sona19"), Some(&3));
        assert!(late.reached(&late.units[0]));
    }

    #[test]
    fn custom_board_takes_one_unit_per_hex() {
        let mut p = Panel::default();
        p.catalog = Some(beach_pop_catalog());
        for i in 0..28 {
            let id = format!("DA_Unit{i}_19");
            assert!(p.add_target(&id, i as u8).is_some(), "unit {i}");
            p.act(Add(id), Some(i as u8), false);
        }
        assert_eq!(p.roll_units().count(), BOARD_HEXES);
        assert!(p.board_full());
        assert_eq!(p.add_target("DA_Extra19", 15), None);
        p.act(Add("DA_Extra19".into()), Some(15), false);
        assert_eq!(p.units.len(), BOARD_HEXES);

        // Beach Pop instruments hold hexes too, but don't count as units.
        let mut bp = Panel::default();
        bp.catalog = Some(beach_pop_catalog());
        for id in [
            "DA_Taric19",
            "DA_Graves19",
            "DA_Zac19",
            "DA_Syndra19",
            "DA_Renekton19",
        ] {
            bp.act(Add(id.into()), None, false);
        }
        for i in 0..30 {
            bp.act(Add(format!("DA_Fill{i}_19")), None, false);
        }
        assert_eq!(bp.units.len(), BOARD_HEXES);
        assert_eq!(bp.roll_units().count(), 26);

        // Clicking an already-placed champion removes it and frees a hex.
        bp.act(Add("DA_Fill0_19".into()), None, false);
        assert!(!bp.board_full());
        bp.act(Add("DA_Eleventh19".into()), None, false);
        assert_eq!(bp.roll_units().count(), 26);
    }

    #[test]
    fn augment_pick_match_key_stays_stable_until_uuid_arrives() {
        crate::vault::with_test_data(|_| {
            let mut p = Panel::default();
            p.log_match(None, None, &[]);
            let fallback = p.match_started_at;
            assert!(fallback > 0 && p.match_id.is_none());
            p.log_match(None, None, &[]);
            assert_eq!(p.match_started_at, fallback, "no per-pick start keys");

            let joined = fallback.saturating_sub(100);
            p.log_match_at(None, None, Some("uuid-a"), Some(joined), &[]);
            assert_eq!(p.match_id.as_deref(), Some("uuid-a"));
            assert_eq!(p.match_started_at, joined);
            assert_eq!(
                p.augment_reconcile.take(),
                Some((fallback, joined, "uuid-a".to_owned())),
            );

            p.log_match_at(None, None, Some("uuid-a"), Some(joined + 500), &[]);
            assert_eq!(p.match_started_at, joined, "reconnect keeps earliest join");
            p.log_match_at(None, None, Some("uuid-b"), Some(joined + 9_000), &[]);
            assert_eq!(p.match_id.as_deref(), Some("uuid-b"));
            assert_eq!(p.match_started_at, joined + 9_000);
        });
    }

    #[test]
    fn retry_requests_are_single_flight_per_source_and_cooldown() {
        let mut p = Panel::default();
        p.act(RetryFeed(RetryTarget::Comps(Source::TftAcademy)), None, false);
        assert_eq!(p.take_feed_retry(), Some(RetryTarget::Comps(Source::TftAcademy)));
        assert!(!p.retry_available(RetryTarget::Comps(Source::TftAcademy)));
        assert!(p.retry_available(RetryTarget::Items));
        assert!(p.retry_available(RetryTarget::Catalog));
        p.act(RetryFeed(RetryTarget::Ratings(Source::MetaTft)), None, false);
        assert_eq!(p.take_feed_retry(), Some(RetryTarget::Ratings(Source::MetaTft)));
        p.receive(super::super::data::Update::Failed(
            RetryTarget::Comps(Source::TftAcademy),
            crate::tft::FailureKind::Offline,
        ));
        assert!(!p.retrying.contains(&RetryTarget::Comps(Source::TftAcademy)));
        assert!(!p.retry_available(RetryTarget::Comps(Source::TftAcademy)), "cooldown after failure");
        p.act(RetryFeed(RetryTarget::Comps(Source::TftAcademy)), None, false);
        assert_eq!(p.take_feed_retry(), None);
        p.retry_ready = Some(std::time::Instant::now() - std::time::Duration::from_millis(1));
        p.act(RetryFeed(RetryTarget::Comps(Source::TftAcademy)), None, false);
        assert_eq!(p.take_feed_retry(), Some(RetryTarget::Comps(Source::TftAcademy)));
    }

    #[test]
    fn drawer_scroll_is_separate_from_list_scroll() {
        let mut p = Panel::default();
        p.tab = Tab::Comps;
        p.scroll(3, 10);
        p.scroll_item_start(2, 5);
        assert_eq!(p.offsets[Tab::Comps as usize], 3);
        assert_eq!(p.item_start_offset, 2);
        p.scroll_item_start(99, 5);
        assert_eq!(p.item_start_offset, 5);
        assert_eq!(p.offsets[Tab::Comps as usize], 3);
    }

    #[test]
    fn third_two_star_infers_three_star_live_on_replay_and_after_catalog_loads() {
        let mut catalog: Catalog = serde_json::from_value(serde_json::json!({
            "assets": {
                "set": 19,
                "champions": {
                    "DA_Seraphine19_Indie": {"name": "Seraphine"},
                    "DA_Kennen19": {"name": "Kennen"}
                },
                "champion_costs": {"DA_Seraphine19_Indie": 3, "DA_Kennen19": 2},
                "traits": {"trait": {"name": "Trait"}}, "items": {}, "augments": {}, "wisps": {}
            },
            "champion_traits": {"DA_Seraphine19_Indie": {"trait": 1}, "DA_Kennen19": {"trait": 1}},
            "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": []
        })).unwrap();

        // Replay after restart: three 2★ Seraphine form variants -> 3★.
        let mut replay = Panel { catalog: Some(catalog.clone()), ..Panel::default() };
        replay.log_stars(true, &[
            ("DA_SeraphineIndie19".into(), 2),
            ("DA_SeraphineRisingStar19".into(), 2),
            ("DA_SeraphineRisingStar19".into(), 2),
        ]);
        assert_eq!(replay.starred.get("DA_Seraphine19_Indie"), Some(&3));
        assert!(!replay.two_stars.contains_key("DA_Seraphine19_Indie"));

        // Replay before catalog loads, then recanonicalize_stars sums both raw ids to 3 -> 3★.
        let mut late = Panel::default();
        late.log_stars(true, &[
            ("DA_SeraphineIndie19".into(), 2),
            ("DA_SeraphineRisingStar19".into(), 2),
            ("DA_SeraphineRisingStar19".into(), 2),
        ]);
        assert_eq!(late.starred.get("DA_SeraphineIndie19"), Some(&2));
        late.catalog = Some(catalog.clone());
        late.recanonicalize_stars();
        assert_eq!(late.starred.get("DA_Seraphine19_Indie"), Some(&3));
        assert!(!late.two_stars.contains_key("DA_Seraphine19_Indie"));

        // Live: two 2★ then undo, then third 2★ arrives live -> clears undo and sets 3★.
        let mut live = Panel { catalog: Some(catalog.clone()), ..Panel::default() };
        live.units.push(Unit {
            api_name: "DA_Seraphine19_Indie".into(), stars: Some(3), items: vec![], board_index: Some(0),
        });
        assert!(live.apply_live_stars(&[("DA_SeraphineIndie19".into(), 2)]));
        assert!(!live.apply_live_stars(&[("DA_SeraphineRisingStar19".into(), 2)]));
        assert_eq!(live.two_stars.get("DA_Seraphine19_Indie"), Some(&2));
        assert!(!live.reached(&live.units[0]));
        assert!(live.apply_live_stars(&[("DA_SeraphineRisingStar19".into(), 2)]));
        assert_eq!(live.starred.get("DA_Seraphine19_Indie"), Some(&3));
        assert!(live.reached(&live.units[0]));

        // Real 3★ right after resets count: one more 2★ leaves count at 1.
        live.apply_live_stars(&[("DA_Kennen19".into(), 2), ("DA_Kennen19".into(), 2), ("DA_Kennen19".into(), 2), ("DA_Kennen19".into(), 3)]);
        assert_eq!(live.starred.get("DA_Kennen19"), Some(&3));
        assert!(!live.two_stars.contains_key("DA_Kennen19"));
        live.apply_live_stars(&[("DA_Kennen19".into(), 2)]);
        assert_eq!(live.two_stars.get("DA_Kennen19"), Some(&1));

        let _ = &mut catalog;
    }

    #[test]
    fn unpin_from_comp_page_keeps_units_and_reports_failure() {
        crate::vault::with_test_data(|_| {
            let mut p = Panel { tab: Tab::Comps, ..Default::default() };
            let comp: Comp = serde_json::from_value(serde_json::json!({
                "id": "tftacademy:test-a", "name": "Test A", "tier": "A", "source": "TFTAcademy",
                "source_url": "", "set": 19,
                "units": [{"api_name": "DA_Taric19", "stars": 2, "items": [], "board_index": 0}],
                "traits": []
            }))
            .unwrap();
            p.comps = vec![comp.clone()];
            p.load_pin(Some(comp.id.clone()));
            p.act(CompDetail(Some(comp.id.clone())), None, false);
            assert_eq!(p.units.len(), 1);
            assert!(!p.edited);

            // Success: clears pin identity, keeps units in planner, stays on comp detail page.
            p.act(Unpin(comp.id.clone()), None, false);
            assert!(p.pin.is_none());
            assert!(p.guide.is_none());
            assert!(!p.unpin_failed);
            assert_eq!(p.units.len(), 1);
            assert_eq!(p.comp_detail.as_deref(), Some(comp.id.as_str()));
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap(), None);
            // PIN_REVISION poll sees pin == self.pin and does not clear units.
            assert_eq!(p.apply_external_pin(None, true), None);
            assert_eq!(p.units.len(), 1);

            // Failure: write target replaced by a directory so save_json errors.
            p.load_pin(Some(comp.id.clone()));
            let blocker = crate::vault::data_root().unwrap().join("tft-pinned-comp.json");
            let _ = std::fs::remove_file(&blocker);
            std::fs::create_dir_all(&blocker).unwrap();
            std::fs::write(blocker.join("keep"), b"x").unwrap();
            p.act(Unpin(comp.id.clone()), None, false);
            assert!(p.unpin_failed);
            assert!(!p.pin_failed);
            assert_eq!(p.pin.as_deref(), Some(comp.id.as_str()));
            assert_eq!(p.units.len(), 1);
            p.apply_external_pin(Some("tftacademy:other".into()), true);
            assert!(!p.unpin_failed, "a pin made in the app settles the failed unpin");
            std::fs::remove_dir_all(&blocker).unwrap();
        });
    }

    #[test]
    fn a_restored_board_follows_pin_changes_made_while_the_overlay_was_off() {
        crate::vault::with_test_data(|_| {
            let unit: Unit = serde_json::from_value(serde_json::json!({
                "api_name": "DA_Taric19", "stars": 2, "items": [], "board_index": 0
            }))
            .unwrap();
            // The revision counter is shared by parallel tests, so each case states its own bit.
            let restart = |explicit: bool| {
                let mut p = Panel::default();
                assert!(p.load_saved_plan());
                let (pin, _) = crate::tft::tft_pinned_comp_with_revision().unwrap();
                let fetch = p.apply_external_pin(pin, explicit);
                (p, fetch)
            };
            crate::tft::tft_pinned_comp_set(Some("a".into())).unwrap();
            Panel { pin: Some("a".into()), units: vec![unit], ..Default::default() }.save_plan();

            // Nothing changed: the board and pin stay, and nothing is fetched again.
            let (p, fetch) = restart(true);
            assert_eq!((p.pin.as_deref(), p.units.len(), fetch), (Some("a"), 1, None));

            // The automatic unpin after a match keeps the board.
            crate::tft::tft_pinned_comp_expire().unwrap();
            let (p, _) = restart(false);
            assert_eq!((p.pin, p.units.len()), (None, 1));

            // Another comp pinned in the app replaces it.
            crate::tft::tft_pinned_comp_set(Some("b".into())).unwrap();
            let (p, fetch) = restart(true);
            assert_eq!((p.pin.as_deref(), fetch.as_deref()), (Some("b"), Some("b")));

            // Unpinned in the app: the old pin does not come back.
            crate::tft::tft_pinned_comp_set(None).unwrap();
            let (p, _) = restart(true);
            assert_eq!((p.pin, p.units.len()), (None, 0));
        });
    }

    #[test]
    fn unpin_leaves_a_newer_pin_from_the_app_alone() {
        crate::vault::with_test_data(|_| {
            let mut p = Panel { tab: Tab::Comps, pin: Some("old".into()), ..Default::default() };
            crate::tft::tft_pinned_comp_set(Some("new".into())).unwrap();
            // The poll has not seen the new pin yet.
            p.act(Unpin("old".into()), None, false);
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap().as_deref(), Some("new"));
            assert!(!p.unpin_failed);
            // The poll has seen it, but the button was drawn for the old one.
            p.pin = Some("new".into());
            p.act(Unpin("old".into()), None, false);
            assert_eq!(crate::tft::tft_pinned_comp_get().unwrap().as_deref(), Some("new"));
            assert_eq!(p.pin.as_deref(), Some("new"));
        });
    }

    #[test]
    fn versions_menu_closes_on_back_tab_source_fold_and_same_version_pick() {
        let mut p = Panel { tab: Tab::Comps, ..Default::default() };
        p.act(CompDetail(Some("v1".into())), None, false);
        p.offsets[Tab::Comps as usize] = 3;
        p.act(CompVersionsMenu(true), None, false);
        assert!(p.comp_versions_open && p.picker_open());

        // Picking the open version closes the menu and preserves scroll.
        p.act(CompDetail(Some("v1".into())), None, false);
        assert!(!p.comp_versions_open);
        assert_eq!(p.offsets[Tab::Comps as usize], 3);

        // Picking another version switches, closes menu, keeps comp_tab, resets scroll.
        p.comp_tab = CompTab::Items;
        p.act(CompVersionsMenu(true), None, false);
        p.act(CompDetail(Some("v2".into())), None, false);
        assert!(!p.comp_versions_open);
        assert_eq!(p.comp_detail.as_deref(), Some("v2"));
        assert_eq!(p.comp_tab, CompTab::Items);
        assert_eq!(p.offsets[Tab::Comps as usize], 0);

        // Closes on switching comp tab, source, main tab, fold, minimize, and Back.
        for action in [
            CompTabTo(CompTab::Guide),
            Provider(Source::MetaTft),
            Open(Tab::Items),
            Fold,
            ToggleMini,
            CompDetail(None),
        ] {
            p.tab = Tab::Comps;
            p.folded = false;
            p.minimized = false;
            p.comp_detail = Some("v2".into());
            p.act(CompVersionsMenu(true), None, false);
            assert!(p.comp_versions_open);
            p.act(action, None, false);
            assert!(!p.comp_versions_open);
        }
    }
}
