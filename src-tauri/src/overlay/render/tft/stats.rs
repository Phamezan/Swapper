//! Native counterpart of explorerQuery.ts and explorerStats.ts.
use crate::tft::explorer::{query, tft_explorer_common_stars, tft_explorer_patches, Answer, Failure, PatchInfo, Request};
use crate::tft::model::{Comp, Source};
use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};
use tokio::sync::oneshot;

pub(super) const DAYS: [u8; 3] = [1, 3, 7];
/// Matches `MIN_GAMES` in `src/full-app/tft/explorerStats.ts`.
pub(super) const THIN_FLOOR: u64 = 100;
/// Min-games toolbar picker choices; the default keeps low-sample rows visible to flag them.
/// Mirrors `MIN_GAME_OPTIONS` in `src/full-app/tft/TftExplorer.tsx`.
pub(super) const MIN_GAMES_CHOICES: [u64; 4] = [10, 20, 50, 100];
pub(super) const DEFAULT_MIN_GAMES: u64 = 10;
pub(super) const BETTER_COLOR: u32 = 0xff52d7c1;
pub(super) const GOOD_COLOR: u32 = 0xff9ae5d6;
pub(super) const NEUTRAL_COLOR: u32 = 0xfff2f2f4;
pub(super) const BAD_COLOR: u32 = 0xfff6ada8;
pub(super) const WORSE_COLOR: u32 = 0xffff8078;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub(super) enum Rank {
    All,
    GoldPlus,
    PlatinumPlus,
    EmeraldPlus,
    #[default]
    DiamondPlus,
    MasterPlus,
    Challenger,
}

impl Rank {
    pub const ALL: [Self; 7] = [
        Self::All,
        Self::GoldPlus,
        Self::PlatinumPlus,
        Self::EmeraldPlus,
        Self::DiamondPlus,
        Self::MasterPlus,
        Self::Challenger,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::All => "All ranks",
            Self::GoldPlus => "Gold+",
            Self::PlatinumPlus => "Platinum+",
            Self::EmeraldPlus => "Emerald+",
            Self::DiamondPlus => "Diamond+",
            Self::MasterPlus => "Master+",
            Self::Challenger => "Challenger",
        }
    }

    pub fn param(self) -> &'static str {
        match self {
            Self::All => "IRON,BRONZE,SILVER,GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER",
            Self::GoldPlus => "GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER",
            Self::PlatinumPlus => "PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER",
            Self::EmeraldPlus => "EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER",
            Self::DiamondPlus => "DIAMOND,MASTER,GRANDMASTER,CHALLENGER",
            Self::MasterPlus => "MASTER,GRANDMASTER,CHALLENGER",
            Self::Challenger => "CHALLENGER",
        }
    }

    pub fn accent(self) -> u32 {
        match self {
            Self::All => 0xffd9dde4,
            Self::GoldPlus => 0xffe9c27a,
            Self::PlatinumPlus => 0xff8ad4cf,
            Self::EmeraldPlus => 0xff5fcfb4,
            Self::DiamondPlus => 0xffa9bfd8,
            Self::MasterPlus => 0xffc6a1e9,
            Self::Challenger => 0xffe9c27a,
        }
    }

    pub fn icon_key(self) -> Option<&'static str> {
        match self {
            Self::All => None,
            Self::GoldPlus => Some("rank:gold"),
            Self::PlatinumPlus => Some("rank:platinum"),
            Self::EmeraldPlus => Some("rank:emerald"),
            Self::DiamondPlus => Some("rank:diamond"),
            Self::MasterPlus => Some("rank:master"),
            Self::Challenger => Some("rank:challenger"),
        }
    }

    pub fn range_label(self) -> &'static str {
        match self {
            Self::All => "All ranked lobbies",
            Self::GoldPlus => "Gold to Challenger",
            Self::PlatinumPlus => "Platinum to Challenger",
            Self::EmeraldPlus => "Emerald to Challenger",
            Self::DiamondPlus => "Diamond to Challenger",
            Self::MasterPlus => "Master to Challenger",
            Self::Challenger => "Challenger only",
        }
    }

    pub fn order(self) -> u8 {
        self as u8
    }
}

pub(super) fn format_ranks_used(raw: &str) -> String {
    let codes = |param: &str| {
        let mut codes: Vec<String> = param
            .split(',')
            .map(|part| part.trim().to_ascii_uppercase())
            .filter(|part| !part.is_empty())
            .collect();
        codes.sort();
        codes.dedup();
        codes
    };
    let given = codes(raw);
    if !given.is_empty() {
        if let Some(rank) = Rank::ALL.into_iter().find(|r| codes(r.param()) == given) {
            return rank.label().to_owned();
        }
    }
    raw.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|part| {
            let mut chars = part.chars();
            match chars.next() {
                Some(first) => format!(
                    "{}{}",
                    first.to_ascii_uppercase(),
                    chars.as_str().to_ascii_lowercase()
                ),
                None => String::new(),
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Colour scale for average placement: good places green, around 4.5 neutral, bad places red.
pub(super) fn place_color(avg: f64) -> u32 {
    if avg <= 4.05 {
        BETTER_COLOR
    } else if avg <= 4.35 {
        GOOD_COLOR
    } else if avg < 4.65 {
        NEUTRAL_COLOR
    } else if avg < 4.95 {
        BAD_COLOR
    } else {
        WORSE_COLOR
    }
}

/// Dims a colour toward the dark panel surface for small-sample rows.
pub(super) fn dim_color(color: u32) -> u32 {
    let blend = |ch: u8, bg: u8| ((u16::from(ch) * 140 + u16::from(bg) * 115) / 255) as u8;
    let r = blend(((color >> 16) & 0xff) as u8, 0x13);
    let g = blend(((color >> 8) & 0xff) as u8, 0x13);
    let b = blend((color & 0xff) as u8, 0x16);
    0xff00_0000 | (u32::from(r) << 16) | (u32::from(g) << 8) | u32::from(b)
}

/// True when the question already requires this holder to carry the item,
/// so excluding the item from that holder only removes an extra copy.
/// Mirrors `holderCarriesItem` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn holder_carries_item(q: &Question, unit_id: &str, item_id: &str) -> bool {
    q.units
        .iter()
        .find(|u| u.id == unit_id)
        .is_some_and(|u| u.items.iter().any(|item| item == item_id))
}

fn drop_unit_exclusions(q: &mut Question, unit_id: &str) {
    q.exclusions
        .retain(|e| e.on_unit() != Some(unit_id));
}

// Mirrors MAX_UNITS in src/full-app/tft/explorerQuery.ts.
pub(super) const MAX_UNITS: usize = 5;
/// Matches `SLOTS` in `src/full-app/tft/explorerQuery.ts`.
pub(super) const MAX_ITEMS: usize = 3;

// Mirrors ITEM_COUNTS in src/full-app/tft/explorerQuery.ts.
pub(super) const ITEM_COUNTS: &[(&str, &[u8])] = &[
    ("Any", &[]), ("0", &[0]), ("1", &[1]), ("1+", &[1, 2, 3]),
    ("0–1", &[0, 1]), ("2", &[2]), ("2+", &[2, 3]), ("0–2", &[0, 1, 2]), ("3", &[3]),
];

/// Zero-based finish index. Mirrors the --ui-place-* tokens in src/theme.css.
pub(super) fn placement_bar_color(index: usize) -> u32 {
    [0xfff0b45a, 0xfff284c6, 0xff74a9ff, 0xff6fd29a, 0xff9d9da8][index.min(4)]
}

pub(super) const MAX_EXCLUSIONS: usize = 6;
pub(super) const MAX_STARS: u8 = 4;
pub(super) const MAX_LEVEL: u8 = 11;
/// MetaTFT's level filter, as in `LEVELS` in `src/full-app/tft/explorerQuery.ts`.
pub(super) const LEVELS: [u8; 8] = [4, 5, 6, 7, 8, 9, 10, 11];
const BREAKPOINTS_CAP: u8 = 8;

/// One step of a ladder (stars, breakpoints, level): exactly `at`, or `at` and everything above it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct Step {
    pub at: u8,
    pub up: bool,
}

impl Step {
    pub fn exact(at: u8) -> Self {
        Self { at, up: false }
    }
}

/// Clicking a ladder step: exactly this, then this or more, then any.
/// Mirrors `nextStep` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn next_step(current: Option<Step>, at: u8) -> Option<Step> {
    if current.is_none_or(|step| step.at != at) {
        Some(Step::exact(at))
    } else if current.is_some_and(|step| step.up) {
        None
    } else {
        Some(Step { at, up: true })
    }
}

/// The steps a ladder asks for: exactly `at`, or `at..=top` when `up`.
/// Mirrors `steps` in `src/full-app/tft/explorerQuery.ts`.
fn steps_upto(step: Step, top: u8) -> Vec<u8> {
    if step.up {
        (step.at..=top.max(step.at)).collect()
    } else {
        vec![step.at]
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct UnitTerm {
    pub id: String,
    /// `None` means any star level; `Some` filters to that star level, or that one and above.
    pub stars: Option<Step>,
    /// Empty means any count. The first unit defaults to three.
    pub counts: &'static [u8],
    /// Items held by this specific unit (up to 3; duplicates mean multiple copies).
    /// Mirrors `UnitTerm.held` and `itemSlotStates` in `src/full-app/tft/explorerQuery.ts`.
    pub items: Vec<String>,
}

impl UnitTerm {
    pub fn new(id: String, stars: Option<u8>, full: bool) -> Self {
        Self {
            id,
            stars: stars.map(Step::exact),
            counts: if full { &[3] } else { &[] },
            items: vec![],
        }
    }

    // Mirrors termParams in src/full-app/tft/explorerQuery.ts. Negate the whole
    // loadout, never its individual predicates (which would also remove partial matches).
    fn params(&self, out: &mut Vec<(String, String)>, group: Option<&mut usize>) {
        let start = out.len();
        let unit = format!("{}-1", self.id);
        if self.stars.is_none() && self.counts.is_empty() && self.items.is_empty() {
            out.push(("unit_unique".into(), unit.clone()));
        } else if group.is_none() || self.stars.is_some() || !self.counts.is_empty() {
            let stars = self.stars.map(|s| steps_upto(s, MAX_STARS));
            let mut tiers = Vec::new();
            for star in stars.as_deref().unwrap_or(&[0]) {
                let tier = if *star == 0 { ".*".to_owned() } else { star.to_string() };
                if self.counts.is_empty() {
                    tiers.push(format!("{unit}_{tier}_.*"));
                } else {
                    tiers.extend(self.counts.iter().map(|n| format!("{unit}_{tier}_{n}")));
                }
            }
            out.push(("unit_tier_numitems_unique".into(), tiers.join(",")));
        }
        for (i, id) in self.items.iter().enumerate() {
            if !self.items[..i].contains(id) {
                out.push(("unit_item_unique".into(), format!("{unit}&{id}-{}", self.copies(id))));
            }
        }
        if let Some(group) = group {
            if out.len() == start + 1 {
                out[start].1.insert(0, '!');
            } else {
                for (i, (key, _)) in out[start..].iter_mut().enumerate() {
                    *key = format!("sf[{group}][!and][{i}][{key}]");
                }
                *group += 1;
            }
        }
    }

    pub fn hold(&mut self, id: String) {
        self.items.push(id);
        if self.counts.last().is_some_and(|&n| usize::from(n) < self.items.len()) {
            self.counts = &[];
        }
    }

    pub fn copies(&self, id: &str) -> usize {
        self.items.iter().filter(|s| s.as_str() == id).count()
    }
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct BoardTerm {
    key: &'static str,
    value: String,
    pub name: String,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) enum Exclusion {
    Board(BoardTerm),
    Unit(UnitTerm),
    Item(String, Option<String>),
    Trait(String, Option<Step>),
    Level(Step),
}

impl Exclusion {
    pub fn id(&self) -> &str {
        match self {
            Self::Unit(u) => &u.id,
            Self::Item(id, _) | Self::Trait(id, _) => id,
            Self::Level(_) => "level",
            Self::Board(term) => term.key,
        }
    }

    fn on_unit(&self) -> Option<&str> {
        if let Self::Item(_, owner) = self { owner.as_deref() } else { None }
    }

    fn whole_unit(&self, id: &str) -> bool {
        matches!(self, Self::Unit(u) if u.id == id && u.stars.is_none() && u.counts.is_empty() && u.items.is_empty())
    }
}

fn trait_value(id: &str, step: Option<Step>) -> String {
    steps_upto(step.unwrap_or(Step { at: 1, up: true }), BREAKPOINTS_CAP)
        .iter().map(|n| format!("{id}_{n}")).collect::<Vec<_>>().join(",")
}

fn level_value(step: Step) -> String {
    steps_upto(step, MAX_LEVEL).iter().map(u8::to_string).collect::<Vec<_>>().join(",")
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) enum Picker {
    Add,
    ReplaceUnit(usize),
    Item(usize),
    ExcludedItem(usize),
    /// The item count menu of a filter, or of an exclusion when `true`.
    ItemCount(usize, bool),
    ExclusionHolder(usize),
    Filter,
    Patch,
    Days,
    Exclude,
}

impl Picker {
    // Radix single-select triggers in TftExplorer.tsx toggle. Search fields keep focus.
    pub fn is_menu(&self) -> bool {
        matches!(self, Self::Filter | Self::Patch | Self::Days
            | Self::ItemCount(..) | Self::ExclusionHolder(_))
    }
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum View {
    #[default]
    Items,
    Builds,
    /// Which units hold the asked item. Only for an item question without a unit.
    Holders,
    /// Which units are on the boards, the React explorer's Units view.
    Units,
    /// Trait breakpoints across matching boards, the React explorer's Traits view.
    Traits,
    /// Board levels across matching boards, the React explorer's Levels view.
    Levels,
    Teams,
}

impl View {
    /// Whether the view's rows name catalog units, as in `rowSubject` in `src/full-app/tft/explorerQuery.ts`.
    pub fn is_unit_view(self) -> bool {
        matches!(self, Self::Units | Self::Holders)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ItemTarget {
    Unit(usize),
    Any,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum SortColumn {
    AvgPlace,
    Change,
    Top4,
    Win,
    Frequency,
}

impl SortColumn {
    pub fn default_ascending(self) -> bool {
        matches!(self, Self::AvgPlace | Self::Change)
    }

    pub fn tip(self) -> &'static str {
        match self {
            Self::AvgPlace => "Average finishing position. Lower is better.",
            Self::Change => "Average place with this result minus the rest. Negative is better. Both groups need 100 games.",
            Self::Top4 => "Share of games finishing first through fourth.",
            Self::Win => "Share of games finishing first.",
            Self::Frequency => "Games and share of matching games. Bars are relative to the most frequent result.",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Sort {
    pub column: SortColumn,
    pub ascending: bool,
}

/// Matches the app's initial `useState<Sort>({ key: "share", ascending: false })`.
pub(super) const DEFAULT_SORT: Sort = Sort { column: SortColumn::Frequency, ascending: false };

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Edit {
    Target(ItemTarget),
    Pick(Picker),
    Sort(SortColumn),
    AddUnit(String, Option<u8>),
    AddUnitRange(String, Option<u8>),
    AddUnitThreeItems(String, Option<u8>, bool),
    ReplaceUnit(usize, String),
    FocusUnit(usize),
    RemoveUnit(usize),
    /// `None` is any star level.
    Stars(usize, Option<Step>),
    ItemCount(usize, &'static [u8]),
    /// Toggles the expanded detail strip of the row with this key.
    Expand(String),
    MinGames(u64),
    Rank(Rank),
    Days(u8),
    /// `None` is the current patch.
    Patch(Option<PatchInfo>),
    RemoveItem(usize, usize),
    AddItems(usize, Vec<String>),
    /// The breakpoint number, counted from 1; `None` is any level.
    AddTrait(String, Option<Step>),
    RemoveTrait(usize),
    /// A level query, as in `levelTerm` in `src/full-app/tft/explorerQuery.ts`.
    AddLevel(u8),
    /// A level range from a search such as `Level 7+`.
    LevelUp(u8),
    /// Cycles a level term through exact, that level or more, then any.
    LevelStep(u8),
    RemoveLevel,
    AddBoard(BoardTerm),
    RemoveBoard(usize),
    AddBoardItem(String),
    RemoveBoardItem(usize),
    AssignBoardItemsToUnit(String),
    Exclude(Exclusion),
    ExclusionHolder(usize, Option<String>),
    RefineUnit(usize, UnitTerm),
    ClearExclusion(usize),
    ClearExclusions,
    View(View),
    ItemFilter(ItemType, usize),
    Undo,
    Reset,
    Retry,
}

#[derive(Clone, PartialEq, Debug)]
pub(super) struct Question {
    pub units: Vec<UnitTerm>,
    pub active: usize,
    pub board: Vec<BoardTerm>,
    pub board_items: Vec<String>,
    /// Trait id and breakpoint, as in [`Edit::AddTrait`].
    pub traits: Vec<(String, Option<Step>)>,
    /// Board level term; there is one at most, as `putTerm` replaces the `level` term.
    pub level: Option<Step>,
    pub exclusions: Vec<Exclusion>,
    pub rank: Rank,
    pub days: u8,
    /// A past patch; `None` is the current one.
    pub patch: Option<PatchInfo>,
    pub view: View,
}

impl Default for Question {
    fn default() -> Self {
        Self {
            units: vec![],
            active: 0,
            board: vec![],
            board_items: vec![],
            traits: vec![],
            level: None,
            exclusions: vec![],
            rank: Rank::DiamondPlus,
            days: 3,
            patch: None,
            view: View::Items,
        }
    }
}

impl Question {
    #[cfg(test)]
    pub fn for_unit(id: impl Into<String>, stars: Option<u8>) -> Self {
        Self {
            units: vec![UnitTerm::new(id.into(), stars, true)],
            ..Default::default()
        }
    }

    pub fn is_empty(&self) -> bool {
        self.units.is_empty() && self.board_items.is_empty() && self.board.is_empty() && self.traits.is_empty() && self.level.is_none() && self.exclusions.is_empty()
    }

    /// The champion on a rail card: a filter, or an exclusion when `excluded`.
    pub fn card_unit(&self, idx: usize, excluded: bool) -> Option<&UnitTerm> {
        if !excluded { return self.units.get(idx); }
        match self.exclusions.get(idx) {
            Some(Exclusion::Unit(unit)) => Some(unit),
            _ => None,
        }
    }

    pub fn active_unit(&self) -> Option<&UnitTerm> {
        self.units.get(self.active).or_else(|| self.units.first())
    }

    pub fn is_holders_view(&self) -> bool {
        self.view == View::Holders && self.has_holders()
    }

    pub fn can_add_unit(&self, id: &str) -> bool {
        self.units.len() < MAX_UNITS || self.units.iter().any(|unit| unit.id == id)
    }

    pub fn has_holders(&self) -> bool {
        self.units.is_empty() && !self.board_items.is_empty()
    }

    // Mirrors allowsExclusion in src/full-app/tft/explorerQuery.ts.
    pub fn allows_exclusion(&self, ex: &Exclusion) -> bool {
        let covers = |excluded: Step, required: Step| {
            if excluded.up { required.at >= excluded.at } else { !required.up && required.at == excluded.at }
        };
        !self.exclusions.contains(ex) && match ex {
            Exclusion::Unit(u) => !self.exclusions.iter().any(|e| matches!(e, Exclusion::Unit(other) if other.id == u.id))
                && !self.units.iter().any(|other| other.id == u.id
                    && u.stars.is_none_or(|step| other.stars.is_some_and(|s| covers(step, s)))
                    && (u.counts.is_empty() || (!other.counts.is_empty() && other.counts.iter().all(|count| u.counts.contains(count))))),
            Exclusion::Item(id, None) => !self.board_items.iter().any(|item| item == id),
            Exclusion::Item(_, Some(_)) => true,
            Exclusion::Trait(id, step) => !self.traits.iter().any(|(t, required)| t == id
                && step.is_none_or(|s| required.is_some_and(|r| covers(s, r)))),
            Exclusion::Board(term) => !self.board.contains(term),
            Exclusion::Level(step) => !self.level.is_some_and(|s| covers(*step, s)),
        }
    }

    pub fn request(&self, total: bool) -> Request {
        let path = if total || self.view == View::Teams {
            "total".into()
        } else {
            match self.view {
                View::Items => match self.active_unit() {
                    Some(u) => format!("unit_items_unique/{}-1", u.id),
                    None => "units_unique".into(),
                },
                View::Builds => match self.active_unit() {
                    Some(u) => format!("unit_builds/{}", u.id),
                    None => "units_unique".into(),
                },
                View::Holders => match self.board_items.first() {
                    Some(item) if self.units.is_empty() => format!("item_units_unique/{item}-1"),
                    _ => "units_unique".into(),
                },
                View::Units => "units_unique".into(),
                View::Traits => "traits".into(),
                View::Levels => "level".into(),
                View::Teams => "total".into(),
            }
        };
        let mut params = vec![("days".into(), self.days.to_string())];
        // Mirrors `rankParam` in explorerQuery.ts: All ranks omits the rank filter.
        if self.rank != Rank::All {
            params.push(("rank".into(), self.rank.param().into()));
        }
        if let Some(p) = &self.patch {
            params.push(("patch".into(), p.patch.clone()));
            params.push(("b_patch".into(), p.b_patch.clone()));
        }
        for u in &self.units {
            u.params(&mut params, None);
        }
        for id in &self.board_items {
            params.push(("item_unique".into(), format!("{id}-1")));
        }
        for term in &self.board {
            params.push((term.key.into(), term.value.clone()));
        }
        for (id, step) in &self.traits {
            params.push(("trait".into(), trait_value(id, *step)));
        }
        if let Some(step) = self.level {
            params.push(("level".into(), level_value(step)));
        }
        let mut group = 0;
        for ex in &self.exclusions {
            match ex {
                Exclusion::Board(term) => params.push((term.key.into(), format!("!{}", term.value))),
                Exclusion::Unit(u) => u.params(&mut params, Some(&mut group)),
                Exclusion::Trait(id, step) => params.push(("trait".into(), format!("!{}", trait_value(id, *step)))),
                Exclusion::Level(step) => params.push(("level".into(), format!("!{}", level_value(*step)))),
                Exclusion::Item(id, Some(owner)) => {
                    let held = self.units.iter().find(|u| u.id == *owner).map_or(0, |u| u.copies(id));
                    params.push(("unit_item_unique".into(), format!("!{owner}-1&{id}-{}", held + 1)));
                }
                Exclusion::Item(id, None) => params.push(("item_unique".into(), format!("!{id}-1"))),
            }
        }
        Request { path, params }
    }

    pub(super) fn subjects(&self, key: &str) -> Option<(Vec<String>, usize)> {
        let active = self.active_unit();
        let excluded_unit = |id: &str| self.exclusions.iter().any(|e| e.whole_unit(id));
        let excluded_item = |id: &str| {
            let owner = active.map(|u| u.id.as_str());
            self.exclusions
                .iter()
                .any(|e| matches!(e, Exclusion::Item(item, on) if item == id && (on.is_none() || on.as_deref() == owner)))
        };
        // Mirrors `rowSubject` in `src/full-app/tft/explorerQuery.ts`.
        if self.view == View::Traits {
            return key.rsplit_once('_').and_then(|(id, n)| {
                n.parse::<u8>().ok().map(|_| (vec![id.to_owned()], 1))
            });
        }
        if self.view == View::Levels {
            return key.parse::<u8>().ok().map(|_| (vec![key.to_owned()], 1));
        }
        let key = if self.is_holders_view() {
            key.split_once('&')?.0
        } else if self.view == View::Units {
            key
        } else {
            key.split_once('&')?.1
        };
        if self.view == View::Builds {
            let held = active.map(|u| u.items.as_slice()).unwrap_or(&[]);
            let mut ids: Vec<_> = key.split('|').map(str::to_owned).collect();
            if ids.len() > MAX_ITEMS || (ids.len() < MAX_ITEMS && !key.contains("ThiefsGloves")) {
                return None;
            }
            for item in held {
                ids.remove(ids.iter().position(|v| v == item)?);
            }
            return (!ids.is_empty() && !ids.iter().any(|s| excluded_item(s))).then_some((ids, 1));
        }
        let (id, copy) = key
            .rsplit_once('-')
            .and_then(|(id, n)| Some((id, n.parse::<usize>().ok()?)))
            .unwrap_or((key, 1));
        if matches!(self.view, View::Units | View::Holders) {
            if copy > 1 || excluded_unit(id) || self.units.iter().any(|u| u.id == id) {
                return None;
            }
        } else {
            let copies = active.map_or(0, |u| u.copies(id));
            if excluded_item(id) || copy <= copies {
                return None;
            }
        }
        Some((vec![id.into()], copy))
    }
}

type Response = Result<Report, Failure>;
pub(super) struct Explorer {
    pub question: Question,
    /// View-only item type filter for a unit's Items view; not part of the request.
    pub item_filter: ItemType,
    /// View-only minimum games filter; never changes the request.
    pub min_games: u64,
    pub rail_offset: usize,
    pub menu_offset: usize,
    /// Row key whose detail strip is open, if any.
    pub expanded: Option<String>,
    pub picker: Option<Picker>,
    pub target: Option<ItemTarget>,
    pub sort: Option<Sort>,
    pub history: Vec<Question>,
    current: Option<Question>,
    /// The last answer while another view of the same question loads, for its totals only.
    kept: Option<Report>,
    pending: Option<oneshot::Receiver<Response>>,
    /// MetaTFT's recent patches, newest first, as the React explorer's patch switch reads them.
    pub patches: Vec<PatchInfo>,
    patches_pending: Option<oneshot::Receiver<Vec<PatchInfo>>>,
    pub result: Option<Response>,
    /// Suggested filter unit IDs and average placements for the question in `suggestion_key`.
    pub suggestions: Vec<(String, f64)>,
    /// Request params the cached suggestions belong to.
    pub suggestion_key: Option<Vec<(String, String)>>,
    suggestions_pending: Option<oneshot::Receiver<Vec<(String, f64)>>>,
    /// Star level each unit most often ends the game with; the first unit starts there.
    common_stars: HashMap<String, u8>,
    common_stars_pending: Option<oneshot::Receiver<HashMap<String, u8>>>,
    common_stars_asked: Option<Instant>,
    /// How often each item is on the champion whose item list is open.
    pub item_use: HashMap<String, ItemUse>,
    /// The champion and request the numbers above belong to.
    item_use_key: Option<(String, Vec<(String, String)>)>,
    item_use_pending: Option<oneshot::Receiver<HashMap<String, ItemUse>>>,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(super) struct ItemUse {
    pub games: u64,
    /// `None` under 100 games, as in the table.
    pub change: Option<f64>,
}

impl Default for Explorer {
    fn default() -> Self {
        Self {
            question: Question::default(),
            item_filter: ItemType::default(),
            min_games: DEFAULT_MIN_GAMES,
            rail_offset: 0,
            menu_offset: 0,
            expanded: None,
            picker: None,
            target: None,
            sort: Some(DEFAULT_SORT),
            history: vec![],
            current: None,
            kept: None,
            pending: None,
            patches: vec![],
            patches_pending: None,
            result: None,
            suggestions: vec![],
            suggestion_key: None,
            suggestions_pending: None,
            common_stars: HashMap::new(),
            common_stars_pending: None,
            common_stars_asked: None,
            item_use: HashMap::new(),
            item_use_key: None,
            item_use_pending: None,
        }
    }
}

impl Explorer {
    // Mirrors dateLabel/dateNote in src/full-app/tft/explorerQuery.ts. MetaTFT lists newest first.
    pub fn date_label(&self) -> &'static str {
        "Date"
    }

    /// Patch coverage for the Date control's note; empty when the whole window is in the patch.
    /// Mirrors dateNote in src/full-app/tft/explorerQuery.ts.
    pub fn date_note(&self, now: i64) -> Option<String> {
        let index = match &self.question.patch {
            Some(p) => self.patches.iter().position(|v| v.patch == p.patch && v.b_patch == p.b_patch),
            None => Some(0),
        };
        let i = index?;
        let start = self.patches.get(i).and_then(|p| p.start)?;
        let end = if i == 0 { now } else { self.patches[i - 1].start? };
        if start >= end || end > now { return None; }
        let since = now - i64::from(self.question.days) * 86400;
        if end <= since { return Some("No overlap".into()); }
        if start <= since && end == now { return None; }
        let seconds = end - start.max(since);
        let span = if seconds < 3600 { "<1h".into() } else { format!("{}h", (seconds + 1800) / 3600) };
        // The oldest patch may predate the seven-day list.
        if start >= since && i + 1 < self.patches.len() {
            Some(format!("Full patch ({span})"))
        } else {
            Some(format!("{span} on patch"))
        }
    }

    /// Day options that can change the games returned for the selected patch.
    /// Keeps every window shorter than the patch's age plus the smallest one that covers it.
    /// Mirrors dateOptions in src/full-app/tft/explorerQuery.ts.
    pub fn date_options(&self, now: i64) -> Vec<u8> {
        if self.question.patch.is_some() {
            return DAYS.to_vec();
        }
        let Some(start) = self.patches.first().and_then(|p| p.start) else {
            return DAYS.to_vec();
        };
        let covered = now - start;
        let cover = DAYS.iter().copied().find(|&days| i64::from(days) * 86400 >= covered);
        DAYS.iter().copied().filter(|&days| i64::from(days) * 86400 < covered || Some(days) == cover).collect()
    }

    /// The days value sent when the Date control is hidden or clamps a selection no longer shown.
    /// Mirrors effectiveDays in src/full-app/tft/explorerQuery.ts.
    pub fn effective_days(&self, now: i64) -> u8 {
        let options = self.date_options(now);
        if options.contains(&self.question.days) { self.question.days }
        else { *options.last().unwrap_or(&self.question.days) }
    }

    pub fn effective_question(&self, now: i64) -> Question {
        let mut q = self.question.clone();
        q.days = self.effective_days(now);
        q
    }

    pub fn item_target(&self, emblem: bool) -> ItemTarget {
        if let Some(target) = self.target { return target; }
        let idx = match self.picker {
            Some(Picker::Item(i)) => i,
            _ => self.question.active,
        };
        if !emblem && self.question.units.get(idx).is_some_and(|u| u.items.len() < MAX_ITEMS) {
            ItemTarget::Unit(idx)
        } else {
            ItemTarget::Any
        }
    }

    pub fn item_edit(&self, id: &str, emblem: bool) -> Edit {
        match self.item_target(emblem) {
            ItemTarget::Unit(i) => Edit::AddItems(i, vec![id.to_owned()]),
            ItemTarget::Any => Edit::AddBoardItem(id.to_owned()),
        }
    }

    pub fn edit(&mut self, edit: Edit) {
        let mut q = self.question.clone();
        let toggle = matches!(&edit, Edit::Pick(kind) if kind.is_menu() && self.picker.as_ref() == Some(kind));
        self.menu_offset = 0;
        let before_subject = (
            self.question.view,
            self.question.active_unit().map(|u| u.id.clone()),
        );
        if !matches!(edit, Edit::Target(_) | Edit::ItemFilter(..)) {
            self.picker = None;
            self.target = None;
        }
        let range = matches!(edit, Edit::AddUnitRange(..) | Edit::AddUnitThreeItems(_, _, true));
        let three = matches!(edit, Edit::AddUnitThreeItems(..));
        match edit {
            Edit::Target(target) => {
                if let ItemTarget::Unit(i) = target {
                    if q.units.get(i).is_none_or(|u| u.items.len() >= MAX_ITEMS) { return; }
                }
                self.target = Some(target);
                return;
            }
            Edit::ItemFilter(filter, _) => {
                self.item_filter = filter;
                return;
            }
            Edit::MinGames(value) => {
                if MIN_GAMES_CHOICES.contains(&value) {
                    self.min_games = value;
                }
                return;
            }
            Edit::Expand(key) => {
                self.expanded = if self.expanded.as_deref() == Some(key.as_str()) {
                    None
                } else {
                    Some(key)
                };
                return;
            }
            Edit::Pick(kind) => {
                if !toggle {
                    self.picker = Some(kind);
                }
                return;
            }
            Edit::Sort(column) => {
                self.sort = Some(match self.sort {
                    Some(current) if current.column == column => Sort {
                        column,
                        ascending: !current.ascending,
                    },
                    _ => Sort {
                        column,
                        ascending: column.default_ascending(),
                    },
                });
                return;
            }
            // Mirrors addUnit and requireThreeItems in src/full-app/tft/explorerQuery.ts.
            Edit::AddUnit(id, stars) | Edit::AddUnitRange(id, stars) | Edit::AddUnitThreeItems(id, stars, _) => {
                if let Some(pos) = q.units.iter().position(|u| u.id == id) {
                    if let Some(s) = stars {
                        q.units[pos].stars = Some(Step { at: s, up: range });
                    }
                    if three { q.units[pos].counts = &[3]; }
                    q.active = pos;
                } else if q.units.len() < MAX_UNITS {
                    let first = q.units.is_empty();
                    let item = (first && !q.board_items.is_empty()).then(|| q.board_items.remove(0));
                    let default_stars = if first && !three && item.is_none() && q.board.is_empty() && q.traits.is_empty() {
                        // Mirrors `addUnit` in explorerQuery.ts: 2 until the common star levels have loaded.
                        stars.or_else(|| Some(self.common_stars.get(&id).copied().unwrap_or(2)))
                    } else {
                        stars
                    };
                    let mut u = UnitTerm::new(id.clone(), default_stars, three || (first && item.is_none()));
                    if let Some(item) = item {
                        // Match holdItem in src/full-app/tft/explorerQuery.ts.
                        q.exclusions.retain(|e| !matches!(e, Exclusion::Item(excluded, Some(owner)) if excluded == &item && owner == &id));
                        u.hold(item);
                    }
                    if let Some(stars) = &mut u.stars { stars.up = range; }
                    q.units.push(u);
                    q.exclusions.retain(|e| !e.whole_unit(&id));
                    if first {
                        q.active = 0;
                        q.view = View::Items;
                    }
                }
            }
            Edit::ReplaceUnit(idx, id) => {
                if idx >= q.units.len() {
                    return;
                }
                // Same-unit and already-present replacements are no-ops, as in `replaceUnit` (explorerQuery.ts).
                if q.units[idx].id == id || q.units.iter().any(|u| u.id == id) {
                    return;
                }
                let old_id = q.units[idx].id.clone();
                q.exclusions.retain(|e| {
                    !e.whole_unit(&id)
                        && e.on_unit() != Some(old_id.as_str())
                });
                // Keep star level, three-item filter and held items, as `replaceUnit` in explorerQuery.ts does.
                q.units[idx].id = id;
                q.active = idx;
                if q.units[idx].items.len() >= MAX_ITEMS
                    && matches!(q.view, View::Items | View::Builds)
                {
                    q.view = View::Units;
                }
            }
            Edit::FocusUnit(idx) => {
                if idx < self.question.units.len() {
                    let prev = (self.question.active, self.question.view);
                    self.question.active = idx;
                    if self.question.units[idx].items.len() >= MAX_ITEMS
                        && matches!(self.question.view, View::Items | View::Builds)
                    {
                        self.question.view = View::Units;
                    }
                    if (self.question.active, self.question.view) != prev {
                        self.sort = Some(DEFAULT_SORT);
                    }
                    if (self.question.view, self.question.active_unit().map(|u| u.id.clone()))
                        != before_subject
                    {
                        self.item_filter = ItemType::All;
                    }
                }
                return;
            }
            Edit::RemoveUnit(idx) => {
                if idx >= q.units.len() {
                    return;
                }
                let active_id = q.units.get(q.active).map(|u| u.id.clone());
                let removed = q.units.remove(idx);
                drop_unit_exclusions(&mut q, &removed.id);
                if q.units.is_empty() {
                    q.active = 0;
                    if !q.is_empty() {
                        q.view = if q.board_items.is_empty() { View::Units } else { View::Holders };
                    }
                } else {
                    // Track the active unit by identity, not index (desktop keeps focus on the term).
                    q.active = active_id
                        .as_deref()
                        .and_then(|id| q.units.iter().position(|u| u.id == id))
                        .unwrap_or_else(|| q.active.min(q.units.len() - 1));
                    if q.units[q.active].items.len() >= MAX_ITEMS
                        && matches!(q.view, View::Items | View::Builds)
                    {
                        q.view = View::Units;
                    }
                }
            }
            Edit::Stars(idx, stars) => {
                if let Some(u) = q.units.get_mut(idx) {
                    u.stars = stars;
                } else {
                    return;
                }
            }
            Edit::ItemCount(idx, counts) => {
                if let Some(u) = q.units.get_mut(idx) {
                    u.counts = counts;
                } else {
                    return;
                }
            }
            Edit::Rank(rank) => {
                q.rank = rank;
            }
            Edit::Days(days) => {
                if !DAYS.contains(&days) {
                    return;
                }
                q.days = days;
            }
            Edit::Patch(patch) => {
                q.patch = patch;
            }
            Edit::View(v) => {
                if self.question.view != v {
                    self.question.view = v;
                    self.sort = Some(DEFAULT_SORT);
                    self.item_filter = ItemType::All;
                    self.expanded = None;
                }
                return;
            }
            Edit::Undo => {
                if let Some(old) = self.history.pop() {
                    self.question = old;
                    self.sort = Some(DEFAULT_SORT);
                    self.expanded = None;
                    if (self.question.view, self.question.active_unit().map(|u| u.id.clone()))
                        != before_subject
                    {
                        self.item_filter = ItemType::All;
                    }
                }
                return;
            }
            Edit::Reset => {
                let (rank, days) = (self.question.rank, self.question.days);
                let patch = self.question.patch.take();
                let patches = std::mem::take(&mut self.patches);
                *self = Self::default();
                self.question.rank = rank;
                self.question.days = days;
                self.question.patch = patch;
                self.patches = patches;
                return;
            }
            Edit::Retry => {
                self.stop();
                return;
            }
            Edit::ClearExclusion(i) => {
                if i < q.exclusions.len() {
                    q.exclusions.remove(i);
                }
            }
            Edit::ClearExclusions => {
                q.exclusions.clear();
            }
            Edit::Exclude(ex) => {
                if q.exclusions.len() < MAX_EXCLUSIONS && q.allows_exclusion(&ex) {
                    q.exclusions.push(ex);
                }
            }
            // Mirrors changeExclusionHolder in src/full-app/tft/explorerQuery.ts.
            Edit::ExclusionHolder(i, owner) => {
                let Some(Exclusion::Item(id, _)) = q.exclusions.get(i) else { return };
                let ex = Exclusion::Item(id.clone(), owner);
                if q.allows_exclusion(&ex) {
                    q.exclusions[i] = ex;
                }
            }
            Edit::RefineUnit(i, unit) => {
                if let Some(Exclusion::Unit(old)) = q.exclusions.get_mut(i) {
                    if old.id == unit.id && unit.items.len() <= MAX_ITEMS {
                        *old = unit;
                    }
                }
            }
            Edit::RemoveItem(unit_idx, item_idx) => {
                let Some(u) = q.units.get_mut(unit_idx) else {
                    return;
                };
                if item_idx >= u.items.len() {
                    return;
                }
                let unit_id = u.id.clone();
                let item_id = u.items.remove(item_idx);
                q.exclusions
                    .retain(|e| !(e.id() == item_id && e.on_unit() == Some(unit_id.as_str())));
            }
            Edit::AddItems(unit_idx, ids) => {
                let Some(u) = q.units.get_mut(unit_idx) else {
                    return;
                };
                let unit_id = u.id.clone();
                for id in ids {
                    if u.items.len() == MAX_ITEMS {
                        break;
                    }
                    u.hold(id.clone());
                    q.exclusions
                        .retain(|e| !(e.id() == id && e.on_unit() == Some(unit_id.as_str())));
                }
                if unit_idx == q.active
                    && q.units[unit_idx].items.len() == MAX_ITEMS
                    && matches!(q.view, View::Items | View::Builds)
                {
                    q.view = View::Units;
                }
            }
            Edit::AddBoard(term) => {
                if !q.board.contains(&term) {
                    q.board.push(term);
                }
                if q.units.is_empty() && !matches!(q.view, View::Traits | View::Levels) {
                    q.view = View::Units;
                }
            }
            Edit::RemoveBoard(i) => {
                if i < q.board.len() {
                    q.board.remove(i);
                }
            }
            Edit::AddTrait(id, at) => {
                match q.traits.iter_mut().find(|(t, _)| *t == id) {
                    Some(term) => term.1 = at,
                    None => q.traits.push((id, at)),
                }
                if q.units.is_empty() && !matches!(q.view, View::Traits | View::Levels) {
                    q.view = View::Units;
                }
            }
            Edit::RemoveTrait(idx) => {
                if idx < q.traits.len() {
                    q.traits.remove(idx);
                }
            }
            Edit::AddLevel(at) => {
                q.level = Some(Step::exact(at));
                if q.units.is_empty() && !matches!(q.view, View::Traits | View::Levels) {
                    q.view = View::Units;
                }
            }
            Edit::LevelUp(at) => {
                q.level = Some(Step { at, up: true });
                if q.units.is_empty() && !matches!(q.view, View::Traits | View::Levels) {
                    q.view = View::Units;
                }
            }
            Edit::LevelStep(at) => {
                q.level = next_step(q.level, at);
            }
            Edit::RemoveLevel => {
                q.level = None;
            }
            Edit::AddBoardItem(id) => {
                q.exclusions.retain(|e| !matches!(e, Exclusion::Item(item, None) if item == &id));
                if !q.board_items.contains(&id) {
                    q.board_items.push(id);
                }
                if q.units.is_empty() {
                    q.view = View::Holders;
                }
            }
            Edit::RemoveBoardItem(idx) => {
                if idx < q.board_items.len() {
                    q.board_items.remove(idx);
                }
            }
            // Mirrors the Holders row action in `src/full-app/tft/TftExplorerAnswer.tsx`:
            // move only the selected board item onto the holder, keeping the rest as conditions.
            Edit::AssignBoardItemsToUnit(unit_id) => {
                if q.board_items.is_empty() || !q.can_add_unit(&unit_id) {
                    return;
                }
                let existing = q.units.iter().position(|u| u.id == unit_id);
                if existing.is_some_and(|pos| q.units[pos].items.len() >= MAX_ITEMS) {
                    return;
                }
                let item = q.board_items.remove(0);
                q.exclusions.retain(|e| !matches!(e, Exclusion::Item(excluded, Some(owner)) if excluded == &item && owner == &unit_id));
                let idx = if let Some(pos) = existing {
                    q.units[pos].hold(item);
                    pos
                } else {
                    let mut u = UnitTerm::new(unit_id, None, false);
                    u.items = vec![item];
                    q.units.push(u);
                    q.units.len() - 1
                };
                q.active = idx;
                q.view = if q.units[idx].items.len() >= MAX_ITEMS {
                    View::Units
                } else {
                    View::Items
                };
            }
        }
        if q.view == View::Holders && !q.has_holders() {
            q.view = View::Units;
        }
        if (q.view, q.active_unit().map(|u| u.id.clone())) != before_subject {
            self.item_filter = ItemType::All;
        }
        if q != self.question {
            self.sort = Some(DEFAULT_SORT);
            self.expanded = None;
            if self.history.len() == 40 {
                self.history.remove(0);
            }
            self.history.push(std::mem::replace(&mut self.question, q));
        }
    }

    /// Asks for the suggested filters of an answered question, whatever view it was answered in.
    /// Mirrors `useSuggestedUnits` in `src/full-app/tft/useExplorer.ts`.
    fn ask_suggestions(&mut self) {
        let Some(q) = self.current.clone().filter(|q| !q.is_empty()) else { return };
        let key = q.request(true).params;
        if self.suggestion_key.as_ref() == Some(&key) {
            return;
        }
        self.suggestions.clear();
        self.suggestion_key = Some(key);
        let (mut tx, rx) = oneshot::channel();
        self.suggestions_pending = Some(rx);
        tauri::async_runtime::spawn(async move {
            let units = Question { view: View::Units, ..q.clone() };
            let everything = Question {
                rank: q.rank,
                days: q.days,
                patch: q.patch.clone(),
                view: View::Units,
                ..Question::default()
            };
            tokio::select! {
                biased;
                _=tx.closed()=>(),
                // Every answer is kept for half an hour, so only the first question asks for all four.
                result=async {
                    tokio::try_join!(
                        query(units.request(true)), query(units.request(false)),
                        query(everything.request(true)), query(everything.request(false)),
                    )
                }=>{
                    let Ok((total, rows, usual_total, usual_rows)) = result else { return };
                    if total.patch != rows.patch || total.ranks_used != rows.ranks_used {
                        return;
                    }
                    let mut taken: Vec<String> = q.units.iter().map(|u| u.id.clone()).collect();
                    taken.extend(q.exclusions.iter().map(|e| e.id().to_owned()));
                    let _=tx.send(suggested_filters((&total, &rows), (&usual_total, &usual_rows), &taken, 5));
                }
            }
        });
    }

    /// Loads the star level units start with, so it is ready before the first one is picked.
    /// One request for all units; the Rust side keeps it for half an hour.
    pub fn load_common_stars(&mut self) {
        if let Some(rx) = &mut self.common_stars_pending {
            match rx.try_recv() {
                Ok(stars) => self.common_stars = stars,
                Err(oneshot::error::TryRecvError::Empty) => return,
                Err(oneshot::error::TryRecvError::Closed) => (),
            }
            self.common_stars_pending = None;
        }
        let wait = Duration::from_secs(if self.common_stars.is_empty() { 60 } else { 30 * 60 });
        if self.common_stars_asked.is_some_and(|asked| asked.elapsed() < wait) { return; }
        self.common_stars_asked = Some(Instant::now());
        let (tx, rx) = oneshot::channel();
        self.common_stars_pending = Some(rx);
        tauri::async_runtime::spawn(async move {
            if let Ok(stars) = tft_explorer_common_stars().await { let _ = tx.send(stars); }
        });
    }

    pub fn stop(&mut self) {
        self.pending = None;
        self.current = None;
        self.kept = None;
        self.result = None;
    }

    /// The report behind the summary strip. Its totals are the same in every view, so they stay
    /// while another view loads. Mirrors `loadingTotals` in `src/full-app/tft/explorerQuery.ts`.
    pub fn totals(&self) -> Option<&Report> {
        match &self.result {
            Some(result) => result.as_ref().ok(),
            None => self.kept.as_ref(),
        }
    }

    pub fn sync(&mut self, active: bool) -> bool {
        let used = active && self.sync_item_use();
        self.sync_question(active) || used
    }

    /// The question an open item list asks about its champion. Other filters stay, but an excluded
    /// champion is asked about alone, because no board in the question has it.
    /// Mirrors `itemUseQuestion` in `src/full-app/tft/explorerQuery.ts`.
    fn item_use_question(&self) -> Option<Question> {
        let mut q = self.effective_question(chrono::Utc::now().timestamp());
        q.view = View::Items;
        match self.picker {
            Some(Picker::Item(i)) if i < q.units.len() => q.active = i,
            Some(Picker::ExcludedItem(i)) => {
                let unit = q.card_unit(i, true)?.clone();
                q = Question { units: vec![unit], rank: q.rank, days: q.days, patch: q.patch, view: View::Items, ..Question::default() };
            }
            _ => return None,
        }
        Some(q)
    }

    /// The list waits for its numbers, so rows never move under the pointer.
    pub fn item_use_loading(&self) -> bool {
        self.item_use_pending.is_some()
    }

    fn sync_item_use(&mut self) -> bool {
        const PATIENCE: Duration = Duration::from_secs(4);
        let question = self.item_use_question();
        let key = question.as_ref().map(|q| q.request(false)).map(|r| (r.path, r.params));
        if self.item_use_key != key {
            self.item_use_key = key;
            self.item_use.clear();
            self.item_use_pending = None;
            let Some(q) = question else { return true };
            let (mut tx, rx) = oneshot::channel();
            self.item_use_pending = Some(rx);
            tauri::async_runtime::spawn(async move {
                tokio::select! {
                    biased;
                    _=tx.closed()=>(),
                    // Without an answer the sender drops, and the list falls back to names.
                    result=tokio::time::timeout(PATIENCE, async { tokio::try_join!(query(q.request(true)), query(q.request(false))) })=>{
                        if let Ok(Ok((total, rows))) = result {
                            if let Ok(report) = Report::new(&q, total, rows) { let _=tx.send(report.item_use()); }
                        }
                    }
                }
            });
            return true;
        }
        let Some(rx) = &mut self.item_use_pending else { return false };
        match rx.try_recv() {
            Ok(found) => self.item_use = found,
            Err(oneshot::error::TryRecvError::Empty) => return false,
            Err(oneshot::error::TryRecvError::Closed) => {}
        }
        self.item_use_pending = None;
        true
    }

    fn sync_question(&mut self, active: bool) -> bool {
        // The Patch trigger is available on the start screen too. Opening it needs
        // the patch list, but must never launch a stats query without a subject.
        if self.question.is_empty() && self.picker != Some(Picker::Patch) {
            self.stop();
            return false;
        }
        if !active {
            // Keep a finished answer (and sort, suggestions) so unfolding or returning
            // to the tab does not flash loading. Drop only an in-flight fetch so
            // returning asks again when the answer never arrived.
            if self.pending.is_some() {
                self.pending = None;
                self.current = None;
            }
            return false;
        }
        let q_now = self.effective_question(chrono::Utc::now().timestamp());
        if self.current.as_ref() != Some(&q_now) {
            let q = q_now;
            self.sort = Some(DEFAULT_SORT);
            let key = q.request(true).params;
            let same = self.current.as_ref().is_some_and(|last| last.request(true).params == key);
            let kept = if same { self.result.take().map_or(self.kept.take(), |result| result.ok()) } else { None };
            self.stop();
            self.kept = kept;
            if self.suggestion_key.as_ref() != Some(&key) {
                self.suggestions.clear();
                self.suggestion_key = None;
                self.suggestions_pending = None;
            }
            self.current = Some(q.clone());
            // The Rust side keeps the list for half an hour, so asking again is free.
            let (patches_tx, patches_rx) = oneshot::channel();
            self.patches_pending = Some(patches_rx);
            tauri::async_runtime::spawn(async move {
                if let Ok(patches) = tft_explorer_patches().await {
                    let _ = patches_tx.send(patches);
                }
            });
            if q.is_empty() { return true; }
            let (mut tx, rx) = oneshot::channel();
            self.pending = Some(rx);
            // Dropping the receiver on a new question cancels both in-flight fetches.
            tauri::async_runtime::spawn(async move {
                tokio::select! {
                    biased;
                    _=tx.closed()=>(),
                    result=async {
                        tokio::time::sleep(Duration::from_millis(300)).await;
                        let (total,rows)=tokio::try_join!(query(q.request(true)),query(q.request(false)))?;
                        Report::new(&q,total,rows)
                    }=>{let _=tx.send(result);}
                }
            });
            return true;
        }
        let mut changed = false;
        if let Some(rx) = &mut self.patches_pending {
            match rx.try_recv() {
                Ok(patches) => {
                    changed = self.patches != patches;
                    self.patches = patches;
                    self.patches_pending = None;
                }
                Err(oneshot::error::TryRecvError::Closed) => self.patches_pending = None,
                Err(oneshot::error::TryRecvError::Empty) => {}
            }
        }
        if let Some(rx) = &mut self.suggestions_pending {
            match rx.try_recv() {
                Ok(suggestions) => {
                    changed |= !suggestions.is_empty();
                    self.suggestions = suggestions;
                    self.suggestions_pending = None;
                }
                Err(oneshot::error::TryRecvError::Closed) => self.suggestions_pending = None,
                Err(oneshot::error::TryRecvError::Empty) => {}
            }
        }
        if let Some(rx) = &mut self.pending {
            self.result = Some(match rx.try_recv() {
                Ok(r) => r,
                Err(oneshot::error::TryRecvError::Empty) => return changed,
                Err(_) => Err(Failure::Cancelled),
            });
            self.pending = None;
            if matches!(self.result, Some(Ok(_))) {
                self.ask_suggestions();
            }
            return true;
        }
        changed
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord, Clone, Copy, Debug)]
pub(super) enum Verdict {
    Better,
    Even,
    Worse,
    Thin,
}
/// Ledger row heights: closed row and open row with its detail strip.
pub(super) const ROW_HEIGHT: i32 = 38;
pub(super) const EXPANDED_ROW_HEIGHT: i32 = 98;

pub(super) struct Entry {
    pub ids: Vec<String>,
    pub copy: usize,
    /// Trait breakpoint or board level for the Traits/Levels views.
    pub at: Option<u8>,
    pub games: u64,
    pub avg: f64,
    pub change: Option<f64>,
    pub verdict: Verdict,
    /// Top-4 rate as a fraction of this row's games.
    pub top4: f64,
    /// Win rate as a fraction of this row's games.
    pub win: f64,
    /// 99% range for the true average placement, as `summarize` in explorerStats.ts.
    pub low: f64,
    pub high: f64,
}
pub(super) struct Report {
    pub fetched_at: u64,
    pub games: u64,
    pub avg: f64,
    pub ranks_used: Option<String>,
    pub stale: bool,
    pub rows: Vec<Entry>,
    /// Placement counts for the whole question, 1st to 8th.
    pub places: [u32; 8],
}

impl Report {
    /// Top-4 rate of the whole question, as a fraction.
    pub fn top4(&self) -> f64 {
        if self.games == 0 {
            0.
        } else {
            self.places[..4].iter().map(|&n| u64::from(n)).sum::<u64>() as f64 / self.games as f64
        }
    }

    /// Win rate of the whole question, as a fraction.
    pub fn win(&self) -> f64 {
        if self.games == 0 {
            0.
        } else {
            f64::from(self.places[0]) / self.games as f64
        }
    }
}

pub(super) fn summary(p: &[u32; 8]) -> (u64, f64, f64) {
    let games = p.iter().map(|&v| u64::from(v)).sum::<u64>();
    let avg = p
        .iter()
        .enumerate()
        .map(|(i, &n)| f64::from(n) * (i + 1) as f64)
        .sum::<f64>()
        / games.max(1) as f64;
    let spread = p
        .iter()
        .enumerate()
        .map(|(i, &n)| f64::from(n) * ((i + 1) as f64 - avg).powi(2))
        .sum::<f64>();
    (games, avg, (spread + 5.25 * 20.) / (games as f64 + 20.))
}

impl Report {
    /// Games and place change of each item one more slot could hold.
    /// Mirrors `itemUse` in `src/full-app/tft/explorerQuery.ts`.
    pub fn item_use(&self) -> HashMap<String, ItemUse> {
        let mut found: HashMap<String, (usize, ItemUse)> = HashMap::new();
        for row in &self.rows {
            let Some(id) = row.ids.first() else { continue };
            if found.get(id).is_some_and(|(copy, _)| *copy <= row.copy) { continue; }
            let change = row.change.filter(|_| row.verdict != Verdict::Thin);
            found.insert(id.clone(), (row.copy, ItemUse { games: row.games, change }));
        }
        found.into_iter().map(|(id, (_, used))| (id, used)).collect()
    }

    fn new(q: &Question, total: Answer, answer: Answer) -> Response {
        // Mirrors `answersAgree` in `src/full-app/tft/explorerQuery.ts`.
        if total.patch != answer.patch || total.ranks_used != answer.ranks_used {
            return Err(Failure::Changed);
        }
        let counts = total.rows.first().map_or([0; 8], |r| r.places);
        let (games, avg, _) = summary(&counts);
        if q.view == View::Teams {
            return Ok(Self {
                games,
                avg,
                ranks_used: total.ranks_used,
                fetched_at: total.fetched_at.min(answer.fetched_at),
                stale: answer.stale || total.stale,
                rows: vec![],
                places: counts,
            });
        }
        let mut rows: Vec<_> = answer
            .rows
            .into_iter()
            .filter_map(|row| {
                let key = row.key.as_deref()?;
                let (ids, copy) = q.subjects(key)?;
                // Traits keys end in `_<step>`, levels are the level number, as `rowSubject` in explorerQuery.ts.
                let at = match q.view {
                    View::Traits => key.rsplit_once('_').and_then(|(_, n)| n.parse::<u8>().ok()),
                    View::Levels => key.parse::<u8>().ok(),
                    _ => None,
                };
                let (n, a, v) = summary(&row.places);
                if n == 0 || games == 0 {
                    return None;
                }
                let (m, b, w) = summary(&std::array::from_fn(|i| {
                    counts[i].saturating_sub(row.places[i])
                }));
                let rest = (m >= THIN_FLOOR).then_some(b);
                let change = rest.map(|r| a - r);
                let verdict = if n < THIN_FLOOR {
                    Verdict::Thin
                } else if rest.is_none()
                    || (a - b).abs() <= 2.576 * (v / n as f64 + w / m as f64).sqrt()
                {
                    Verdict::Even
                } else if a < b {
                    Verdict::Better
                } else {
                    Verdict::Worse
                };
                let margin = 2.576 * (v / n as f64).sqrt();
                Some(Entry {
                    ids,
                    copy,
                    at,
                    games: n,
                    avg: a,
                    change,
                    verdict,
                    top4: row.places[..4].iter().map(|&c| u64::from(c)).sum::<u64>() as f64 / n as f64,
                    win: f64::from(row.places[0]) / n as f64,
                    low: (a - margin).max(1.),
                    high: (a + margin).min(8.),
                })
            })
            .collect();
        rows.sort_by(|a, b| {
            let a_thin = a.verdict == Verdict::Thin;
            let b_thin = b.verdict == Verdict::Thin;
            a_thin.cmp(&b_thin).then_with(|| {
                if a_thin {
                    b.games.cmp(&a.games).then_with(|| a.avg.total_cmp(&b.avg))
                } else {
                    a.change
                        .unwrap_or(f64::INFINITY)
                        .total_cmp(&b.change.unwrap_or(f64::INFINITY))
                        .then(b.games.cmp(&a.games))
                }
            })
        });
        Ok(Self {
            games,
            avg,
            ranks_used: total.ranks_used,
            fetched_at: total.fetched_at.min(answer.fetched_at),
            stale: answer.stale || total.stale,
            rows,
            places: counts,
        })
    }
}

/// Rows kept by the view-only Min games picker; never part of the request.
/// Mirrors the `games >= minGames` filter in `src/full-app/tft/TftExplorerAnswer.tsx`.
pub(super) fn filter_min_games<'a>(
    rows: impl IntoIterator<Item = &'a Entry>,
    min_games: u64,
) -> Vec<&'a Entry> {
    rows.into_iter().filter(|row| row.games >= min_games).collect()
}

/// Expansion key for a ledger row: subject ids, breakpoint/level and copy, so copies expand separately.
pub(super) fn row_key(row: &Entry) -> String {
    format!("{}|{}|{}", row.ids.join("|"), row.at.unwrap_or(0), row.copy)
}

/// Height of a ledger row in pixels: 98 when its detail strip is open, else 38.
pub(super) fn row_height(row: &Entry, expanded: Option<&str>) -> i32 {
    let key = row_key(row);
    if expanded == Some(key.as_str()) {
        EXPANDED_ROW_HEIGHT
    } else {
        ROW_HEIGHT
    }
}

/// Row's share of all games in the question.
/// Matches the share of total games shown in `src/full-app/tft/TftExplorerAnswer.tsx`.
pub(super) fn frequency_share(games: u64, total_games: u64) -> f64 {
    if total_games == 0 {
        0.
    } else {
        games as f64 / total_games as f64
    }
}

/// Row's bar length relative to the most frequent result.
/// Mirrors `frequencyShare` in `src/full-app/tft/explorerStats.ts`.
pub(super) fn frequency_bar(games: u64, peak: u64) -> f64 {
    if peak == 0 {
        0.
    } else {
        (games as f64 / peak as f64).clamp(0., 1.)
    }
}

/// Icons of a build row: held items are shown static, the rest add one item each.
/// Mirrors the build row in `src/full-app/tft/TftExplorerAnswer.tsx`.
pub(super) fn build_row_ids(ids: &[String], held: &[String]) -> Vec<(String, bool)> {
    held.iter()
        .map(|id| (id.clone(), true))
        .chain(ids.iter().map(|id| (id.clone(), false)))
        .collect()
}

/// Units played with the question far more than they usually are, best first: the score is
/// share * ln(share / usual share), and units that clearly place worse are left out.
/// `asked` and `usual` are a total and its Units rows.
/// Mirrors `suggestedUnitFilters` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn suggested_filters(
    asked: (&Answer, &Answer),
    usual: (&Answer, &Answer),
    taken: &[String],
    limit: usize,
) -> Vec<(String, f64)> {
    /// A partner may place at most this much worse than the question.
    const WORSE_SLACK: f64 = 0.1;
    let whole = |total: &Answer| total.rows.first().map(|row| summary(&row.places)).filter(|(games, ..)| *games > 0);
    let (Some((games, avg, _)), Some((usual_games, ..))) = (whole(asked.0), whole(usual.0)) else {
        return vec![];
    };
    let mut ranked: Vec<_> = asked.1.rows.iter().filter_map(|row| {
        // `-1` is the first copy; a second copy is not a filter of its own.
        let key = row.key.as_deref()?;
        let id = key.strip_suffix("-1")?;
        let (n, place, _) = summary(&row.places);
        let (usually, ..) = usual.1.rows.iter().find(|other| other.key.as_deref() == Some(key)).map(|other| summary(&other.places))?;
        if n < THIN_FLOOR || usually == 0 || place > avg + WORSE_SLACK || taken.iter().any(|used| used == id) {
            return None;
        }
        let share = n as f64 / games as f64;
        let score = share * (share / (usually as f64 / usual_games as f64)).ln();
        (score > 0.).then_some((score, id, place))
    }).collect();
    ranked.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    ranked.into_iter().take(limit).map(|(_, id, place)| (id.to_owned(), place)).collect()
}

pub(super) fn games_tie(
    a_games: u64,
    a_avg: f64,
    a_ids: &[String],
    b_games: u64,
    b_avg: f64,
    b_ids: &[String],
) -> std::cmp::Ordering {
    b_games
        .cmp(&a_games)
        .then_with(|| a_avg.total_cmp(&b_avg))
        .then_with(|| a_ids.cmp(b_ids))
}

// Mirrors sortRows in src/full-app/tft/explorerStats.ts.
pub(super) fn sort_rows(rows: &mut [&Entry], sort: Sort) {
    let tie = |a: &Entry, b: &Entry| {
        games_tie(a.games, a.avg, &a.ids, b.games, b.avg, &b.ids)
    };
    let value = |row: &Entry| match sort.column {
        SortColumn::AvgPlace => Some(row.avg),
        SortColumn::Change => (row.verdict != Verdict::Thin).then_some(row.change).flatten(),
        SortColumn::Top4 => Some(row.top4),
        SortColumn::Win => Some(row.win),
        SortColumn::Frequency => Some(row.games as f64),
    };
    rows.sort_by(|a, b| {
        // Keep small samples below the ranked rates for every column, as in sortRows in explorerStats.ts.
        let confidence = (a.verdict == Verdict::Thin).cmp(&(b.verdict == Verdict::Thin));
        if !confidence.is_eq() { return confidence; }
        let primary = match (value(a), value(b)) {
            (Some(x), Some(y)) => if sort.ascending { x.total_cmp(&y) } else { y.total_cmp(&x) },
            (Some(_), None) => std::cmp::Ordering::Less,
            (None, Some(_)) => std::cmp::Ordering::Greater,
            (None, None) => std::cmp::Ordering::Equal,
        };
        primary.then_with(|| tie(a, b))
    });
}

fn tier_rank(tier: Option<&str>) -> usize {
    ["S+", "S", "A", "B", "C", "D"]
        .iter()
        .position(|&t| Some(t) == tier)
        .unwrap_or(9)
}

fn source_rank(source: Source) -> usize {
    match source {
        Source::TftAcademy => 0,
        Source::MetaTft => 1,
        Source::TftHandbook => 2,
        Source::LaCasita => 3,
        Source::Experimental => 4,
        Source::Bamboo => 5,
    }
}

fn source_label(source: Source) -> &'static str {
    match source {
        Source::MetaTft => "MetaTFT",
        Source::TftAcademy => "TFTAcademy",
        Source::TftHandbook => "TFT Handbook",
        Source::LaCasita => "La Casita",
        Source::Experimental => "Experimental",
        Source::Bamboo => "Bamboo",
    }
}

pub(super) fn normalize_search(value: &str) -> String {
    value.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}

pub(super) fn matches_query(value: &str, query: &str) -> bool {
    query.is_empty() || normalize_search(value).contains(&normalize_search(query))
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum SearchKind {
    Board(&'static str),
    Unit,
    Trait,
    Item,
    Level,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub(super) struct SearchHit {
    pub kind: SearchKind,
    pub id: String,
    pub name: String,
    pub three_items: bool,
    /// Trait breakpoint as in [`Edit::AddTrait`], or a unit's star level.
    pub at: Option<u8>,
}

impl SearchHit {
    pub fn label(&self, up: bool) -> String {
        let mut label = match (self.kind, self.at) {
            (SearchKind::Unit, Some(n)) => format!("{} {n}{}★", self.name, if up { "+" } else { "" }),
            (SearchKind::Trait, Some(_)) if up => self.name.replacen(' ', "+ ", 1),
            (SearchKind::Level, _) if up => format!("{}+", self.name),
            _ => self.name.clone(),
        };
        if self.three_items { label.push_str(", 3 items"); }
        label
    }

    pub fn board_term(&self, key: &'static str) -> BoardTerm {
        BoardTerm { key, value: self.id.clone(), name: self.name.clone() }
    }

    // Mirrors exclusionFor in src/full-app/tft/explorerQuery.ts.
    pub fn exclusion(&self, up: bool, owner: Option<String>) -> Exclusion {
        let step = self.at.map(|at| Step { at, up });
        match self.kind {
            SearchKind::Unit => {
                let mut u = UnitTerm::new(self.id.clone(), None, self.three_items);
                u.stars = step;
                Exclusion::Unit(u)
            }
            SearchKind::Board(key) => Exclusion::Board(self.board_term(key)),
            SearchKind::Trait => Exclusion::Trait(self.id.clone(), step),
            SearchKind::Level => Exclusion::Level(step.expect("level hits have a value")),
            SearchKind::Item => Exclusion::Item(self.id.clone(), owner),
        }
    }
}

/// "4", or "7 prismatic" / "3 B-side" where a trait repeats a count.
pub(super) fn breakpoint_label(catalog: &crate::tft::model::Catalog, id: &str, at: u8) -> String {
    let i = usize::from(at.saturating_sub(1));
    let needs = catalog.trait_breakpoints.get(id).map_or(&[][..], Vec::as_slice);
    let Some(&need) = needs.get(i).filter(|&&need| need > 0) else {
        return format!("Tier {at}");
    };
    if needs.iter().position(|&n| n == need) == Some(i) {
        return need.to_string();
    }
    let prismatic = if breakpoint_tone(catalog, id, at) == 6 { " prismatic" } else { "" };
    // Set 19: True Damage lists its B-side steps after the A-side ones.
    let b_side = catalog.assets.traits.get(id).is_some_and(|a| {
        a.effects.iter().take(i + 1).any(|e| e.to_ascii_lowercase().contains("b-side"))
    });
    format!("{need}{prismatic}{}", if b_side { " B-side" } else { "" })
}

pub(super) fn breakpoint_tone(catalog: &crate::tft::model::Catalog, id: &str, at: u8) -> u8 {
    let i = usize::from(at.saturating_sub(1));
    catalog.assets.trait_colors.get(id).and_then(|c| c.get(i)).copied()
        .unwrap_or([1, 3, 5, 6][i.min(3)])
}

fn plain_words(s: &str) -> String {
    let mut out = String::new();
    let mut space = false;
    for ch in s.chars() {
        if ch.is_ascii_alphanumeric() {
            if space && !out.is_empty() {
                out.push(' ');
            }
            out.push(ch.to_ascii_lowercase());
            space = false;
        } else if ch.is_whitespace() {
            space = true;
        }
    }
    out
}

fn match_rank(name: &str, query: &str) -> Option<u8> {
    if query.is_empty() {
        return None;
    }
    let text = plain_words(name);
    if text == query {
        return Some(0);
    }
    if text.starts_with(query) {
        return Some(1);
    }
    let initials: String = text
        .split(' ')
        .filter_map(|w| w.chars().next())
        .collect();
    if initials == query {
        return Some(2);
    }
    if text.split(' ').any(|w| w.starts_with(query)) {
        return Some(3);
    }
    let compact_text: String = text.chars().filter(|&c| c != ' ').collect();
    let compact_query: String = query.chars().filter(|&c| c != ' ').collect();
    if compact_query.len() > 2 && compact_text.contains(&compact_query) {
        return Some(4);
    }
    None
}

pub(super) fn is_searchable_item(id: &str) -> bool {
    !(id.contains("_Component_")
        || id.contains("Consumable")
        || id.contains("PrismaticQuestItem")
        || id.contains("ItemChest")
        || id.contains("CHANGEME"))
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum ItemGroup {
    Craftable,
    Emblems,
    Artifacts,
    Radiant,
    Other,
}

/// Item group classifier: components and consumables have none.
/// Mirrors `itemGroup` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn item_group(catalog: &crate::tft::model::Catalog, id: &str) -> Option<ItemGroup> {
    if !is_searchable_item(id) {
        return None;
    }
    if id.contains("_Emblem") {
        return Some(ItemGroup::Emblems);
    }
    if id.contains("_Artifact_") {
        return Some(ItemGroup::Artifacts);
    }
    if id.contains("Radiant") {
        return Some(ItemGroup::Radiant);
    }
    if catalog
        .assets
        .items
        .get(id)
        .is_some_and(|a| !a.composition.is_empty())
    {
        Some(ItemGroup::Craftable)
    } else {
        Some(ItemGroup::Other)
    }
}

/// Item type filter options in segmented order; `All` keeps the unfiltered list.
/// Mirrors `ItemType` and `ITEM_TYPES` in `src/full-app/tft/explorerQuery.ts`.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub(super) enum ItemType {
    #[default]
    All,
    Craftable,
    Artifacts,
    Radiant,
    Emblems,
}

impl ItemType {
    pub const TYPES: [Self; 4] = [
        Self::Craftable,
        Self::Artifacts,
        Self::Radiant,
        Self::Emblems,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::All => "All",
            Self::Craftable => "Craftable",
            Self::Artifacts => "Artifacts",
            Self::Radiant => "Radiant",
            Self::Emblems => "Emblems",
        }
    }

    /// Icon art: Craftable uses B.F. Sword and Emblems uses Spatula via the item icon
    /// path; Artifacts and Radiant use the embedded loot art (`loot/AnvilArtifact.webp`,
    /// `loot/RandomRadiantItem.webp`). Mirrors `ITEM_TYPE_ART` in `src/full-app/tft/TftExplorerAnswer.tsx`.
    pub fn icon(self) -> Option<&'static str> {
        match self {
            Self::All => None,
            Self::Craftable => Some("DA_Component_BFSword"),
            Self::Artifacts => Some("DA_AnvilArtifact"),
            Self::Radiant => Some("DA_RandomRadiantItem"),
            Self::Emblems => Some("DA_Component_Spatula"),
        }
    }

    fn group(self) -> Option<ItemGroup> {
        match self {
            Self::All => None,
            Self::Craftable => Some(ItemGroup::Craftable),
            Self::Artifacts => Some(ItemGroup::Artifacts),
            Self::Radiant => Some(ItemGroup::Radiant),
            Self::Emblems => Some(ItemGroup::Emblems),
        }
    }
}

/// Mirrors `itemTypeMatches` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn item_type_matches(
    catalog: &crate::tft::model::Catalog,
    id: &str,
    kind: ItemType,
) -> bool {
    kind == ItemType::All || item_group(catalog, id) == kind.group()
}

/// A build belongs to a family only when all of its items do.
/// Mirrors `buildMatchesItemType` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn build_matches_item_type<'a>(
    catalog: &crate::tft::model::Catalog,
    ids: impl IntoIterator<Item = &'a str>,
    kind: ItemType,
) -> bool {
    kind == ItemType::All || ids.into_iter().all(|id| item_type_matches(catalog, id, kind))
}

/// Buttons for the item type filter on Builds: All plus each present family,
/// counting a build only when every item matches the family.
pub(super) fn build_type_choices<'a, B>(
    builds: impl IntoIterator<Item = B>,
    catalog: &crate::tft::model::Catalog,
) -> Option<Vec<(ItemType, usize)>>
where
    B: IntoIterator<Item = &'a str>,
{
    let mut counts = [0usize; 4];
    let mut total = 0usize;
    for build in builds {
        let items: Vec<&str> = build.into_iter().collect();
        total += 1;
        for (index, kind) in ItemType::TYPES.iter().copied().enumerate() {
            if build_matches_item_type(catalog, items.iter().copied(), kind) {
                counts[index] += 1;
            }
        }
    }
    let mut choices = vec![(ItemType::All, total)];
    for (index, kind) in ItemType::TYPES.iter().copied().enumerate() {
        if counts[index] > 0 && counts[index] < total {
            choices.push((kind, counts[index]));
        }
    }
    (choices.len() > 1).then_some(choices)
}

/// Buttons for the item type filter: All plus each present group, or None when only one group is present.
pub(super) fn item_type_choices<'a>(
    ids: impl IntoIterator<Item = &'a str>,
    catalog: &crate::tft::model::Catalog,
) -> Option<Vec<(ItemType, usize)>> {
    let mut groups = HashSet::new();
    let mut counts = [0usize; 4];
    let mut total = 0usize;
    for id in ids {
        total += 1;
        if let Some(group) = item_group(catalog, id) {
            groups.insert(std::mem::discriminant(&group));
            if let Some(index) = ItemType::TYPES.iter().position(|kind| kind.group() == Some(group)) {
                counts[index] += 1;
            }
        }
    }
    if groups.len() <= 1 {
        return None;
    }
    let mut choices = vec![(ItemType::All, total)];
    for (index, kind) in ItemType::TYPES.iter().copied().enumerate() {
        if counts[index] > 0 {
            choices.push((kind, counts[index]));
        }
    }
    (choices.len() > 1).then_some(choices)
}

/// Traits whose only step is one unit say no more than that unit does.
/// Mirrors `isOwnTrait` in `src/full-app/tft/explorerQuery.ts`.
pub(super) fn is_own_trait(catalog: &crate::tft::model::Catalog, id: &str) -> bool {
    catalog.trait_breakpoints.get(id).is_some_and(|needs| needs.len() == 1 && needs[0] == 1)
}

/// `level 8`, `lvl 8` or `lv8` names a level query, as in `searchTerms` in explorerQuery.ts.
fn level_query(text: &str) -> Option<u8> {
    let rest = text
        .strip_prefix("level")
        .or_else(|| text.strip_prefix("lvl"))
        .or_else(|| text.strip_prefix("lv"))?;
    let digits = rest.strip_prefix(' ').unwrap_or(rest);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

// Mirrors boardHit in src/full-app/tft/explorerQuery.ts.
fn board_hit(catalog: &crate::tft::model::Catalog, raw: &str) -> Option<SearchHit> {
    use crate::tft::explorer::BOARD;
    let text = raw.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_lowercase();
    let hit = |key, id, name| Some(SearchHit { kind: SearchKind::Board(key), id, name, at: None, three_items: false });
    for (tag, label) in &BOARD.tags {
        if label.eq_ignore_ascii_case(&text) || label.strip_suffix(" item").is_some_and(|s| s.eq_ignore_ascii_case(&text)) {
            return hit("tags", tag.clone(), label.clone());
        }
    }
    for (key, label) in &BOARD.counts {
        let Some(tail) = text.strip_prefix(&label.to_ascii_lowercase()) else { continue };
        let tail = match tail.trim() {
            "" if key == "placement" => "1-4",
            "" => "1+",
            rest => rest,
        };
        let (range, on) = tail.split_once(" on ").map_or((tail, None), |(n, unit)| (n, Some(unit)));
        let up = range.ends_with('+');
        let number = |s: &str| (s.len() <= 2 && s.bytes().all(|b| b.is_ascii_digit())).then(|| s.parse::<u8>().ok()).flatten();
        let (lo, hi) = if let Some(first) = range.strip_suffix('+') {
            (number(first)?, if on.is_some() { 3 } else { 8 })
        } else {
            let (first, last) = range.split_once('-').unwrap_or((range, range));
            (number(first)?, number(last)?)
        };
        if !up && lo > hi { return None; }
        let name = if up { format!("{label} {lo}+") } else if lo == hi { format!("{label} {lo}") } else { format!("{label} {lo}–{hi}") };
        if on.is_some() || key == "placement" {
            if lo == 0 || lo > hi || hi > if on.is_some() { 3 } else { 8 } { return None; }
            let values = (lo..=hi).map(|n| n.to_string()).collect::<Vec<_>>().join(",");
            let Some(on) = on else { return hit("placement", values, name) };
            let kind = BOARD.types.get(key)?;
            let (unit, holder) = if on == "any unit" {
                (".*".to_string(), "Any unit")
            } else {
                let (id, c) = catalog.assets.champions.iter().find(|(id, c)| catalog.shop_champion(id) && plain_words(&c.name) == plain_words(on))?;
                (format!("{id}-1"), c.name.as_str())
            };
            return hit("unit_itemtype_counts", format!("{unit}|{kind}_{values}"), format!("{name} on {holder}"));
        }
        let value = if up { format!("{lo}-any") } else { format!("{lo}-{hi}") };
        return hit(key, value, name);
    }
    None
}

/// Same rules as `searchTerms` in `src/full-app/tft/explorerQuery.ts`: `kayle 2` is a 2-star Kayle,
/// `4 jug` is 4 Juggernaut, `4` alone is every trait at 4.
pub(super) fn search_catalog(catalog: &crate::tft::model::Catalog, raw: &str) -> Vec<SearchHit> {
    if raw.trim().eq_ignore_ascii_case("board") {
        use crate::tft::explorer::BOARD;
        let mut hits: Vec<_> = BOARD.counts.values().chain(BOARD.tags.values()).filter_map(|s| board_hit(catalog, s)).collect();
        hits.sort_by(|a, b| a.name.cmp(&b.name));
        return hits;
    }
    if let Some(hit) = board_hit(catalog, raw) { return vec![hit]; }
    if let Some(query) = without_three_items(raw) {
        return search_catalog(catalog, &query).into_iter().filter_map(|mut hit| {
            if hit.kind != SearchKind::Unit { return None; }
            hit.three_items = true;
            Some(hit)
        }).collect();
    }
    let text = plain_words(raw);
    let words: Vec<&str> = text.split(' ').filter(|w| !w.is_empty()).collect();
    if let Some(at) = level_query(&words.join(" ")) {
        if LEVELS.contains(&at) {
            return vec![SearchHit {
                three_items: false,
                kind: SearchKind::Level,
                id: "level".into(),
                name: format!("Level {at}"),
                at: Some(at),
            }];
        }
    }
    let number = words.iter().copied().find(|w| !w.is_empty() && w.bytes().all(|b| b.is_ascii_digit()));
    let query = words.iter().copied().filter(|w| Some(*w) != number).collect::<Vec<_>>().join(" ");
    if query.is_empty() && number.is_none() {
        return vec![];
    }
    let is_count = |need: u8| number.is_some_and(|n| n.parse() == Ok(need));
    let stars = (1..=MAX_STARS).find(|&s| is_count(s));
    let mut hits: Vec<(u8, SearchHit)> = Vec::new();
    if query.is_empty() {
        if let Some(value) = number.and_then(|n| n.parse::<u8>().ok()).filter(|n| *n >= 5 && LEVELS.contains(n)) {
            hits.push((
                0,
                SearchHit {
                    three_items: false,
                    kind: SearchKind::Level,
                    id: "level".into(),
                    name: format!("Level {value}"),
                    at: Some(value),
                },
            ));
        }
    }
    for (id, asset) in &catalog.assets.champions {
        if !catalog.shop_champion(id) {
            continue;
        }
        if let Some(rank) = match_rank(&asset.name, &query) {
            hits.push((
                rank * 10,
                SearchHit {
                    three_items: false,
                    kind: SearchKind::Unit,
                    id: id.clone(),
                    name: asset.name.clone(),
                    at: stars,
                },
            ));
        }
    }
    for (id, asset) in &catalog.assets.traits {
        let breakpoints = catalog.trait_breakpoints.get(id);
        if is_own_trait(catalog, id) || !breakpoints.is_some_and(|b| b.iter().any(|&v| v > 0)) {
            continue;
        }
        let rank = if query.is_empty() { Some(0) } else { match_rank(&asset.name, &query) };
        if let Some(rank) = rank {
            let counted = breakpoints.into_iter().flatten().any(|&need| is_count(need));
            if !query.is_empty() && !counted {
                hits.push((
                    rank * 10 + 1,
                    SearchHit {
                        three_items: false,
                        kind: SearchKind::Trait,
                        id: id.clone(),
                        name: asset.name.clone(),
                        at: None,
                    },
                ));
            }
            // No number typed: behind units and items that match as well; the stable sort keeps them ascending.
            let bias = if number.is_none() { 4 } else { 1 };
            for (at, _) in (1u8..).zip(breakpoints.into_iter().flatten())
                .filter(|(_, &need)| need > 0 && (number.is_none() || is_count(need)))
            {
                hits.push((
                    rank * 10 + bias,
                    SearchHit {
                        three_items: false,
                        kind: SearchKind::Trait,
                        id: id.clone(),
                        name: format!("{} {}", breakpoint_label(catalog, id, at), asset.name),
                        at: Some(at),
                    },
                ));
            }
        }
    }
    for (id, asset) in &catalog.assets.items {
        if !is_searchable_item(id) {
            continue;
        }
        if let Some(rank) = match_rank(&asset.name, &query) {
            let bias = if id.contains("Radiant") { 3 } else { 2 };
            hits.push((
                rank * 10 + bias,
                SearchHit {
                    three_items: false,
                    kind: SearchKind::Item,
                    id: id.clone(),
                    name: asset.name.clone(),
                    at: None,
                },
            ));
        }
    }
    hits.sort_by(|(ra, a), (rb, b)| {
        ra.cmp(rb)
            .then_with(|| a.name.len().cmp(&b.name.len()))
            .then_with(|| a.name.cmp(&b.name))
    });
    hits.into_iter().map(|(_, hit)| hit).collect()
}

// Mirrors the explicit three-item qualifier in searchTerms (src/full-app/tft/explorerQuery.ts).
pub(super) fn without_three_items(raw: &str) -> Option<String> {
    let mut words: Vec<_> = raw.split_whitespace().collect();
    let index = words.windows(2).position(|pair| {
        pair[0] == "3" && (pair[1].eq_ignore_ascii_case("items") || pair[1].eq_ignore_ascii_case("item"))
    })?;
    words.drain(index..index + 2);
    Some(words.join(" "))
}

/// Items for the slot picker, with the same alias matching as `searchTerms` in explorerQuery.ts.
/// Mirrors the app's `ItemPicker` search (`TftExplorerQuestion.tsx`).
/// Every item, most used on the champion first and then by name, or the matches of a search.
pub(super) fn picker_items(catalog: &crate::tft::model::Catalog, raw: &str, used: &HashMap<String, ItemUse>) -> Vec<String> {
    if raw.trim().is_empty() {
        let mut list: Vec<String> = catalog
            .assets
            .items
            .keys()
            .filter(|id| is_searchable_item(id))
            .cloned()
            .collect();
        list.sort_by(|a, b| {
            let a_name = catalog.assets.items.get(a).map_or(a.as_str(), |asset| asset.name.as_str());
            let b_name = catalog.assets.items.get(b).map_or(b.as_str(), |asset| asset.name.as_str());
            let games = |id: &String| used.get(id).map_or(0, |u| u.games);
            games(b).cmp(&games(a)).then_with(|| a_name.cmp(b_name))
        });
        list
    } else {
        search_catalog(catalog, raw)
            .into_iter()
            .filter(|hit| hit.kind == SearchKind::Item)
            .map(|hit| hit.id)
            .collect()
    }
}

/// Comps from the four guide sources whose final board contains every unit in `units`.
pub(super) fn unit_teams<'a>(
    comps: &'a [Comp],
    units: &[String],
    query: &str,
    name_of: impl Fn(&'a str) -> &'a str,
) -> Vec<&'a Comp> {
    if units.is_empty() {
        return vec![];
    }
    let mut rows: Vec<_> = comps
        .iter()
        .filter(|c| {
            units
                .iter()
                .all(|wanted| c.units.iter().any(|u| u.api_name == *wanted))
        })
        .filter(|c| {
            query.is_empty()
                || matches_query(&c.name, query)
                || matches_query(source_label(c.source), query)
                || c.units
                    .iter()
                    .any(|u| matches_query(name_of(&u.api_name), query))
        })
        .collect();
    rows.sort_by(|a, b| {
        tier_rank(a.tier.as_deref())
            .cmp(&tier_rank(b.tier.as_deref()))
            .then_with(|| source_rank(a.source).cmp(&source_rank(b.source)))
            .then_with(|| a.name.cmp(&b.name))
    });
    rows
}

#[cfg(test)]
pub(super) fn fixture(q: &Question) -> Report {
    Report::new(q, fixture_answer(q.request(true)), fixture_answer(q.request(false))).unwrap()
}

#[cfg(test)]
pub(super) fn fixture_answer(r: Request) -> Answer {
    use crate::tft::explorer::Row;
    let path = std::env::var_os("SWX_FIXTURE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../src/full-app/tft/explorerFixture.json")
        });
    let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    {
        let key = format!(
            "{}?{}",
            r.path,
            r.params
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect::<Vec<_>>()
                .join("&")
        );
        let a = &data["answers"][&key];
        let rows = a["rows"]
            .as_array()
            .unwrap_or_else(|| panic!("Missing {key}"))
            .iter()
            .map(|r| Row {
                key: r[0].as_str().map(str::to_owned),
                places: serde_json::from_value(r[1].clone()).unwrap(),
            })
            .collect();
        Answer {
            rows,
            patch: a["patch"].as_str().map(str::to_owned),
            stale: false,
            ranks_used: None,
            fetched_at: 0,
        }
    }
}

#[test]
fn matches_explorer_fixture() {
    let mut q = Question::for_unit("DA_Kayle19", Some(2));
    q.rank = Rank::PlatinumPlus;
    let r = fixture(&q);
    let first = &r.rows[0];
    assert_eq!(first.ids, ["DA_Artifact_StatikkShiv"]);
    assert_eq!(first.verdict, Verdict::Better);
    assert_eq!(
        r.rows.iter().filter(|r| r.verdict == Verdict::Thin).count(),
        40
    );
    assert_eq!(r.games, 15058);
    assert_eq!(first.games, 396);
    let (with, without) = (3.5707070707, 4.1060564725);
    assert!((first.avg - with).abs() < 1e-8);
    assert!((first.change.unwrap() - (with - without)).abs() < 1e-8);
    q.view = View::Builds;
    let builds = fixture(&q);
    assert_eq!(builds.rows[0].ids[0], "DA_Artifact_StatikkShiv");
    assert!(builds
        .rows
        .iter()
        .filter(|r| r.verdict != Verdict::Thin)
        .all(|r| r.games >= THIN_FLOOR));
    q.units[0].items = vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()];
    assert!(fixture(&q).rows.iter().all(|row| row.ids.len() == 1));
    q.units[0].items.clear();
    q.view = View::Units;
    let units = fixture(&q);
    assert_eq!(units.rows[0].ids, ["DA_Sona19"]);
    assert!(!units.rows.iter().any(|r| r.ids.contains(&q.units[0].id)));
}

#[test]
fn item_target_is_per_pick_and_queries_the_selected_holder() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("u".into(), None));
    s.edit(Edit::Pick(Picker::Item(0)));
    assert_eq!(s.item_target(false), ItemTarget::Unit(0));
    assert_eq!(s.item_target(true), ItemTarget::Any);
    s.edit(s.item_edit("emblem", true));
    assert!(s.question.units[0].items.is_empty());
    assert!(s.question.request(false).params.contains(&("item_unique".into(), "emblem-1".into())));
    s.edit(Edit::AddUnit("v".into(), None));
    s.edit(Edit::FocusUnit(1));
    assert_eq!(s.item_target(false), ItemTarget::Unit(1));
    s.edit(Edit::Pick(Picker::Add));
    s.edit(Edit::Target(ItemTarget::Unit(0)));
    assert_eq!(s.picker, Some(Picker::Add));
    s.edit(s.item_edit("other", true));
    assert!(s.question.request(false).params.contains(&("unit_item_unique".into(), "u-1&other-1".into())));
    assert_eq!(s.item_target(true), ItemTarget::Any);
    s.edit(Edit::Target(ItemTarget::Any));
    s.edit(s.item_edit("sword", false));
    assert_eq!(s.question.board_items, ["emblem", "sword"]);
    assert_eq!(s.question.units[0].items, ["other"]);
    s.edit(Edit::Undo);
    assert_eq!(s.question.board_items, ["emblem"]);
}

#[test]
fn duplicate_items_and_exclusions() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::AddItems(0, vec!["A".into(), "A".into()]));
    s.edit(Edit::Exclude(Exclusion::Item("A".into(), Some("DA_Kayle19".into()))));
    let params = s.question.request(true).params;
    assert_eq!(params.len(), 5);
    assert_eq!(params[3].1, "DA_Kayle19-1&A-2");
    assert_eq!(params[4].1, "!DA_Kayle19-1&A-3");
    s.edit(Edit::View(View::Builds));
    assert!(s.question.subjects("u&A|A|A").is_none());
    assert!(s.question.subjects("u&A|B|B").is_none());
    assert_eq!(s.question.subjects("u&A|B|A").unwrap().0, ["B"]);
    s.edit(Edit::AddItems(0, vec!["B".into()]));
    assert_eq!(s.question.view, View::Units);
    s.edit(Edit::Undo);
    assert_eq!(s.question.units[0].items, ["A", "A"]);
    s.edit(Edit::RemoveItem(0, 0));
    assert!(s.question.exclusions.is_empty());
    s.edit(Edit::Reset);
    assert!(s.question.is_empty() && s.history.is_empty());
}

#[test]
fn first_unit_starts_at_its_most_common_star_level() {
    let stars = |common: Option<u8>, asked: Option<u8>| {
        let mut s = Explorer::default();
        if let Some(star) = common { s.common_stars.insert("DA_Jax19".into(), star); }
        s.edit(Edit::AddUnit("DA_Jax19".into(), asked));
        s.question.units[0].stars
    };
    assert_eq!(stars(Some(3), None), Some(Step { at: 3, up: false }));
    assert_eq!(stars(Some(3), Some(1)), Some(Step { at: 1, up: false }));
    assert_eq!(stars(None, None), Some(Step { at: 2, up: false }));
}

#[test]
fn per_unit_items_and_stars_respect_unit_pairs() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::AddUnit("DA_Sona19".into(), None));
    assert_eq!(s.question.units.len(), 2);
    assert_eq!(s.question.units[0].stars, Some(Step { at: 2, up: false }));
    assert_eq!(s.question.units[0].counts, &[3]);
    assert_eq!(s.question.units[1].stars, None);
    assert!(s.question.units[1].counts.is_empty());

    // Second unit with no stars/items emits unit_unique.
    let params = s.question.request(true).params;
    assert_eq!(
        params,
        vec![
            ("days".into(), "3".into()),
            ("rank".into(), Rank::DiamondPlus.param().into()),
            ("unit_tier_numitems_unique".into(), "DA_Kayle19-1_2_3".into()),
            ("unit_unique".into(), "DA_Sona19-1".into()),
        ]
    );

    // Assign items independently to unit 0 and unit 1, and give unit 1 its own star level.
    s.edit(Edit::AddItems(0, vec!["DA_GuinsoosRageblade".into()]));
    s.edit(Edit::AddItems(1, vec!["DA_SpearOfShojin".into(), "DA_SpearOfShojin".into()]));
    s.edit(Edit::Stars(1, Some(Step::exact(3))));
    let params = s.question.request(true).params;
    assert_eq!(
        params,
        vec![
            ("days".into(), "3".into()),
            ("rank".into(), Rank::DiamondPlus.param().into()),
            ("unit_tier_numitems_unique".into(), "DA_Kayle19-1_2_3".into()),
            ("unit_item_unique".into(), "DA_Kayle19-1&DA_GuinsoosRageblade-1".into()),
            ("unit_tier_numitems_unique".into(), "DA_Sona19-1_3_.*".into()),
            ("unit_item_unique".into(), "DA_Sona19-1&DA_SpearOfShojin-2".into()),
        ]
    );

    // Focusing unit 1 routes Items/Builds endpoints to Sona instead of Kayle.
    s.edit(Edit::FocusUnit(1));
    assert_eq!(s.question.request(false).path, "unit_items_unique/DA_Sona19-1");
    s.edit(Edit::View(View::Builds));
    assert_eq!(s.question.request(false).path, "unit_builds/DA_Sona19");

    s.edit(Edit::Stars(1, Some(Step { at: 3, up: true })));
    assert_eq!(s.question.units[1].stars, Some(Step { at: 3, up: true }));
    let params = s.question.request(true).params;
    assert!(params.contains(&(
        "unit_tier_numitems_unique".into(),
        "DA_Sona19-1_3_.*,DA_Sona19-1_4_.*".into(),
    )));
    s.edit(Edit::Stars(1, None));
    assert_eq!(s.question.units[1].stars, None);
    let params = s.question.request(true).params;
    assert!(params.contains(&("unit_tier_numitems_unique".into(), "DA_Sona19-1_.*_.*".into())));

    // Removing unit 0 keeps unit 1 intact with its items and clamps active focus.
    s.edit(Edit::RemoveUnit(0));
    assert_eq!(s.question.units.len(), 1);
    assert_eq!(s.question.units[0].id, "DA_Sona19");
    assert_eq!(s.question.units[0].items, vec!["DA_SpearOfShojin", "DA_SpearOfShojin"]);
    assert_eq!(s.question.active, 0);
}

#[test]
fn units_view_lists_board_units_not_only_item_holders() {
    let mut s = Explorer::default();
    s.edit(Edit::AddBoardItem("DA_Mosher19_Emblem".into()));
    assert_eq!(s.question.view, View::Holders);
    assert_eq!(s.question.request(false).path, "item_units_unique/DA_Mosher19_Emblem-1");
    // A Slayer cannot hold the Slayer Emblem, but is on its boards.
    s.edit(Edit::View(View::Units));
    let req = s.question.request(false);
    assert_eq!(req.path, "units_unique");
    assert!(req.params.contains(&("item_unique".into(), "DA_Mosher19_Emblem-1".into())));
    assert_eq!(s.question.subjects("DA_Viego19-1").unwrap().0, ["DA_Viego19"]);
    s.edit(Edit::AddUnit("DA_Viego19".into(), None));
    let req = s.question.request(true);
    assert!(req.params.iter().any(|(k, v)| k == "unit_tier_numitems_unique" && v.starts_with("DA_Viego19-1_")));
    assert_eq!(s.question.units[0].items, ["DA_Mosher19_Emblem"]);
    s.edit(Edit::Undo);
    s.edit(Edit::View(View::Holders));
    assert_eq!(s.question.view, View::Holders);
    s.edit(Edit::RemoveBoardItem(0));
    assert_eq!(s.question.view, View::Units);
}

#[test]
fn date_window_intersects_the_selected_patch() {
    let mut s = Explorer::default();
        let now = 200 * 3600;
        assert_eq!((s.date_label(), s.date_note(now)), ("Date", None));
        s.patches = vec![
            PatchInfo { patch: "19.2".into(), b_patch: "b".into(), start: Some(now - 28 * 3600) },
            PatchInfo { patch: "19.2".into(), b_patch: "".into(), start: Some(now - 100 * 3600) },
        ];
        // 28h old: shorter window (1) plus smallest covering window (3), so 3 days stays 3.
        assert_eq!(s.date_options(now), vec![1, 3]);
        assert_eq!(s.effective_days(now), 3);
        assert!(s.effective_question(now).request(true).params.contains(&("days".into(), "3".into())));
        for (days, current, previous) in [
            (1, None, Some("No overlap")),
            (3, Some("Full patch (28h)"), Some("44h on patch")),
            (7, Some("Full patch (28h)"), Some("72h on patch")),
        ] {
            s.edit(Edit::Days(days));
            s.edit(Edit::Patch(None));
            assert_eq!(s.date_label(), "Date");
            assert_eq!(s.date_note(now).as_deref(), current);
            assert!(s.question.request(true).params.contains(&("days".into(), days.to_string())));
            s.edit(Edit::Patch(Some(s.patches[1].clone())));
            assert_eq!(s.date_note(now).as_deref(), previous);
            // A previous patch keeps every day option.
            assert_eq!(s.date_options(now), DAYS.to_vec());
            assert_eq!(s.effective_days(now), days);
        }
    }

    #[test]
    fn four_day_patch_shows_all_three_windows_and_under_a_day_hides_date() {
        let now = 400 * 3600;
        let mut s = Explorer::default();
        s.patches = vec![
            PatchInfo { patch: "19.2".into(), b_patch: "b".into(), start: Some(now - 29 * 3600) },
            PatchInfo { patch: "19.2".into(), b_patch: "".into(), start: Some(now - 100 * 3600) },
        ];
        assert_eq!(s.date_options(now), vec![1, 3]);
        assert_eq!(s.effective_days(now), 3);
        s.patches[0].start = Some(now - 4 * 86400);
        assert_eq!(s.date_options(now), vec![1, 3, 7]);
        assert_eq!(s.effective_days(now), 3);
        s.edit(Edit::Days(7));
        assert_eq!(s.effective_days(now), 7);
        assert!(s.effective_question(now).request(true).params.contains(&("days".into(), "7".into())));
        s.edit(Edit::Days(1));
        assert_eq!(s.effective_days(now), 1);
        assert!(s.effective_question(now).request(true).params.contains(&("days".into(), "1".into())));
        s.patches[0].start = Some(now - 5 * 3600);
        assert_eq!(s.date_options(now), vec![1]);
        assert_eq!(s.effective_days(now), 1);
        // No patches loaded yet: keep every option and the chosen value.
        s.patches.clear();
        assert_eq!(s.date_options(now), DAYS.to_vec());
        assert_eq!(s.effective_days(now), 1);
    }

#[test]
fn past_patch_is_two_params_and_survives_reset() {
    let past = PatchInfo { patch: "19.1".into(), b_patch: "c".into(), start: None };
    let mut s = Explorer::default();
    s.patches = vec![PatchInfo { patch: "19.2".into(), b_patch: String::new(), start: None }, past.clone()];
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    assert!(!s.question.request(true).params.iter().any(|(k, _)| k == "patch"));
    s.edit(Edit::Patch(Some(past.clone())));
    let params = s.question.request(false).params;
    assert!(params.contains(&("patch".into(), "19.1".into())));
    assert!(params.contains(&("b_patch".into(), "c".into())));
    assert!(params.contains(&("days".into(), "3".into())));
    s.edit(Edit::Reset);
    assert_eq!(s.question.patch, Some(past));
    assert_eq!(s.patches.len(), 2);
    s.edit(Edit::Patch(None));
    assert!(s.question.patch.is_none());
}

#[test]
fn start_from_item_or_trait_and_assign_holder() {
    let mut s = Explorer::default();
    s.edit(Edit::AddBoardItem("DA_Juggernaut19_Emblem".into()));
    assert_eq!(s.question.view, View::Holders);
    assert!(s.question.is_holders_view());
    let req = s.question.request(false);
    assert_eq!(req.path, "item_units_unique/DA_Juggernaut19_Emblem-1");
    assert!(req.params.contains(&("item_unique".into(), "DA_Juggernaut19_Emblem-1".into())));

    // Fixture check: item holders fixture parses unit ids cleanly.
    let report = fixture(&Question {
        rank: Rank::PlatinumPlus,
        ..s.question.clone()
    });
    assert!(!report.rows.is_empty());

    // Picking a holder moves the board item onto that unit.
    s.edit(Edit::AssignBoardItemsToUnit("DA_Sona19".into()));
    assert!(s.question.board_items.is_empty());
    assert_eq!(s.question.units.len(), 1);
    assert_eq!(s.question.units[0].id, "DA_Sona19");
    assert_eq!(s.question.units[0].items, vec!["DA_Juggernaut19_Emblem"]);

    // Adding a trait emits trait breakpoint params.
    s.edit(Edit::AddTrait("DA_Juggernaut19".into(), None));
    let params = s.question.request(true).params;
    assert!(params
        .iter()
        .any(|(k, v)| k == "trait" && v.starts_with("DA_Juggernaut19_1,")));

    // Picking a breakpoint narrows the same filter instead of adding a second one.
    s.edit(Edit::AddTrait("DA_Juggernaut19".into(), Some(Step::exact(2))));
    let params = s.question.request(true).params;
    let traits: Vec<_> = params.iter().filter(|(k, _)| k == "trait").map(|(_, v)| v.as_str()).collect();
    assert_eq!(traits, ["DA_Juggernaut19_2"]);
}

#[test]
fn level_queries_and_trait_level_views_match_the_react_explorer() {
    let mut s = Explorer::default();
    s.edit(Edit::AddLevel(8));
    assert!(!s.question.is_empty());
    assert_eq!(s.question.view, View::Units);
    assert!(s.question.request(true).params.contains(&("level".into(), "8".into())));
    s.edit(Edit::LevelStep(8));
    assert!(s.question.request(true).params.contains(&("level".into(), "8,9,10,11".into())));
    s.edit(Edit::LevelStep(8));
    assert_eq!(s.question.level, None);
    assert!(s.question.is_empty());
    s.edit(Edit::AddLevel(7));
    s.edit(Edit::View(View::Levels));
    s.edit(Edit::Rank(Rank::All));
    let level_params = s.question.request(false).params;
    assert_eq!(s.question.request(false).path, "level");
    assert!(!level_params.iter().any(|(key, _)| key == "rank"));

    let mut q = Question::for_unit("DA_Kayle19", Some(2));
    q.rank = Rank::PlatinumPlus;
    q.view = View::Traits;
    assert_eq!(q.request(false).path, "traits");
    let traits = fixture(&q);
    let arcanist = traits
        .rows
        .iter()
        .find(|row| row.ids.first().map(String::as_str) == Some("DA_Arcanist19"))
        .expect("Arcanist row");
    assert_eq!(arcanist.at, Some(1));
    assert_eq!(q.subjects("DA_Arcanist19_2").unwrap().0, ["DA_Arcanist19"]);
    assert!(q.subjects("DA_Arcanist19").is_none());

    q.view = View::Levels;
    let levels = fixture(&q);
    let eight = levels
        .rows
        .iter()
        .find(|row| row.ids.first().map(String::as_str) == Some("8"))
        .expect("Level 8 row");
    assert_eq!(eight.at, Some(8));
    assert_eq!(q.subjects("8").unwrap().0, ["8"]);
    assert!(q.subjects("eight").is_none());
}

#[test]
fn minimum_star_filter_asks_for_that_star_and_above() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::Stars(0, Some(Step { at: 2, up: true })));
    assert!(s.question.request(true).params.contains(&(
        "unit_tier_numitems_unique".into(),
        "DA_Kayle19-1_2_3,DA_Kayle19-1_3_3,DA_Kayle19-1_4_3".into(),
    )));
    s.edit(Edit::Stars(0, None));
    assert_eq!(s.question.units[0].stars, None);
}

#[test]
fn search_catalog_finds_units_traits_and_items() {
    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19,
            "champions": { "DA_Kayle19": { "name": "Kayle" } },
            "items": {
                "DA_JeweledGauntlet": { "name": "Jeweled Gauntlet" },
                "DA_Component_BFSword": { "name": "B.F. Sword" }
            },
            "wisps": {},
            "traits": { "DA_Juggernaut19": { "name": "Juggernaut" } },
            "augments": {},
            "champion_costs": { "DA_Kayle19": 3 },
            "champion_cards": {},
            "trait_breakpoints": { "DA_Juggernaut19": [2, 4, 6] },
            "trait_colors": {}
        },
        "champion_traits": { "DA_Kayle19": { "DA_Juggernaut19": 1 } },
        "trait_breakpoints": { "DA_Juggernaut19": [2, 4, 6] },
        "item_traits": {},
        "augment_tiers": {},
        "legends": []
    }))
    .unwrap();

    assert_eq!(search_catalog(&catalog, "kay")[0].kind, SearchKind::Unit);
    assert_eq!(search_catalog(&catalog, "jug")[0].kind, SearchKind::Trait);
    assert_eq!(search_catalog(&catalog, "jg")[0].kind, SearchKind::Item);
    assert_eq!(search_catalog(&catalog, "jg")[0].id, "DA_JeweledGauntlet");
    assert!(search_catalog(&catalog, "sword").is_empty());

    // Level queries, bare or with a keyword, as in explorerQuery.ts.
    for text in ["level 8", "lvl 8", "lv8"] {
        let hits = search_catalog(&catalog, text);
        let hit = &hits[0];
        assert_eq!((hit.kind, hit.id.as_str(), hit.name.as_str(), hit.at), (SearchKind::Level, "level", "Level 8", Some(8)), "{text}");
    }
    assert_eq!(search_catalog(&catalog, "level 4")[0].at, Some(4));
    assert_eq!(search_catalog(&catalog, "level 11")[0].at, Some(11));
    assert_eq!(search_catalog(&catalog, "board").len(), 21);
    assert!(search_catalog(&catalog, "99").is_empty());
    let eight = search_catalog(&catalog, "8");
    assert_eq!((eight[0].kind, eight[0].at), (SearchKind::Level, Some(8)));
    assert!(eight.iter().skip(1).all(|hit| hit.kind == SearchKind::Trait));
    // The slot picker shares the main search's aliases.
    assert_eq!(picker_items(&catalog, "jg", &HashMap::new()), ["DA_JeweledGauntlet"]);
    assert_eq!(picker_items(&catalog, "", &HashMap::new()), ["DA_JeweledGauntlet"]);

    // The plain trait first, then one row per breakpoint.
    let rows: Vec<_> = search_catalog(&catalog, "juggernaut").into_iter().map(|h| (h.name, h.at)).collect();
    assert_eq!(rows, [
        ("Juggernaut".to_owned(), None),
        ("2 Juggernaut".to_owned(), Some(1)),
        ("4 Juggernaut".to_owned(), Some(2)),
        ("6 Juggernaut".to_owned(), Some(3)),
    ]);

    // A number picks the step or the star level; alone it lists every trait at that count.
    let found = |text: &str| search_catalog(&catalog, text).into_iter().map(|h| (h.name, h.at)).collect::<Vec<_>>();
    for text in ["4", "4 jug", "jug 4"] {
        assert_eq!(found(text), [("4 Juggernaut".to_owned(), Some(2))], "{text}");
    }
    assert_eq!(found("5 jug"), [("Juggernaut".to_owned(), None)]);
    assert_eq!(found("kayle 2"), [("Kayle".to_owned(), Some(2))]);
    for (query, label, stars) in [
        ("kayle 3 items", "Kayle, 3 items", None),
        ("kayle 2+ 3 items", "Kayle 2+★, 3 items", Some(Step { at: 2, up: true })),
    ] {
        let hit = &search_catalog(&catalog, query)[0];
        assert_eq!(hit.label(query.contains('+')), label);
        let Exclusion::Unit(unit) = hit.exclusion(query.contains('+'), None) else { panic!("Expected a unit exclusion") };
        assert_eq!(unit.counts, &[3]);
        assert_eq!(unit.stars, stars);
    }
    let mut explorer = Explorer::default();
    for query in ["4 jug", "level 8+", "kayle 2"] {
        let hit = &search_catalog(&catalog, query)[0];
        explorer.edit(Edit::Exclude(hit.exclusion(query.contains('+'), None)));
    }
    let params = explorer.question.request(true).params;
    assert!(params.contains(&("trait".into(), "!DA_Juggernaut19_2".into())));
    assert!(params.contains(&("level".into(), "!8,9,10,11".into())));
    assert!(params.contains(&("unit_tier_numitems_unique".into(), "!DA_Kayle19-1_2_.*".into())));
    explorer.question.view = View::Units;
    assert!(explorer.question.subjects("DA_Kayle19-1").is_some());
    assert_eq!(found("2 jeweled"), [("Jeweled Gauntlet".to_owned(), None)]);
    // A bare level number (5-10) is a level query, as `8` above.
    assert_eq!(found("5"), [("Level 5".to_owned(), Some(5))]);
    assert!(["0", "999", "  "].iter().all(|text| found(text).is_empty()));
}

#[test]
fn hiding_keeps_a_finished_answer_and_drops_an_in_flight_fetch() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    let q = s.effective_question(chrono::Utc::now().timestamp());
    s.current = Some(q.clone());
    s.result = Some(Ok(fixture(&q)));
    s.suggestions = vec![("DA_Vi19".into(), 4.5)];
    s.suggestion_key = Some(q.request(true).params);
    let sort = Sort { column: SortColumn::Top4, ascending: true };
    s.sort = Some(sort);

    // Folding / switching tabs keeps the answered question and starts no new fetch.
    assert!(!s.sync(false));
    assert!(s.result.is_some() && s.current.is_some() && s.pending.is_none());
    assert_eq!(s.suggestions, [("DA_Vi19".into(), 4.5)]);
    assert_eq!(s.sort, Some(sort));
    assert!(!s.sync(true));
    assert!(s.result.is_some() && s.current.is_some() && s.pending.is_none());
    assert_eq!(s.sort, Some(sort));

    // An in-flight fetch is dropped while hidden and asked again on return.
    let mut t = Explorer::default();
    t.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    assert!(t.sync(true));
    assert!(t.pending.is_some() && t.current.is_some());
    assert!(!t.sync(false));
    assert!(t.pending.is_none() && t.current.is_none() && t.result.is_none());
    assert!(t.sync(true));
    assert!(t.pending.is_some() && t.current.is_some());
    t.stop();
}

#[test]
fn totals_stay_while_another_view_of_the_same_question_loads() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    let q = s.effective_question(chrono::Utc::now().timestamp());
    s.current = Some(q.clone());
    s.result = Some(Ok(fixture(&q)));
    let games = s.totals().unwrap().games;

    // Two quick switches: the first view never answered.
    for view in [View::Teams, View::Builds] {
        s.edit(Edit::View(view));
        assert!(s.sync(true));
        assert!(s.result.is_none());
        assert_eq!(s.totals().map(|r| r.games), Some(games));
    }
    // A failed load shows no numbers, and a changed question never shows the old ones.
    s.result = Some(Err(Failure::Offline));
    assert!(s.totals().is_none());
    s.result = Some(Ok(fixture(&q)));
    s.edit(Edit::Stars(0, Some(Step::exact(3))));
    assert!(s.sync(true));
    assert!(s.totals().is_none());
    s.stop();
}

#[test]
fn empty_subjects_never_start_a_request() {
    let mut s = Explorer::default();
    assert!(!s.sync(true));
    s.edit(Edit::AddUnit("unit".into(), Some(2)));
    assert!(!s.sync(false));
    assert!(s.pending.is_none() && s.current.is_none());
    s.edit(Edit::Reset);
    assert!(!s.sync(true));
}

#[test]
fn changing_question_cancels_the_previous_receiver() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.sync(true);
    let (sender, rx) = oneshot::channel();
    s.pending = Some(rx);
    s.edit(Edit::Stars(0, Some(Step::exact(3))));
    s.sync(true);
    assert!(sender.is_closed());
    s.stop();
    assert!(s.pending.is_none());
}

#[test]
fn sorts_by_place_change_without_groups_and_keeps_small_samples_last() {
    use crate::tft::explorer::Row;
    let q = Question::for_unit("DA_Kayle19", Some(2));
    let total = Answer {
        rows: vec![Row {
            key: None,
            places: [500, 500, 500, 500, 500, 500, 500, 500],
        }],
        patch: Some("19.1c".into()),
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    };
    let answer = Answer {
        rows: vec![
            Row { key: Some("u&thin_small-1".into()), places: [30, 0, 0, 0, 0, 0, 0, 0] },
            Row { key: Some("u&worse-1".into()), places: [0, 0, 0, 0, 0, 100, 100, 100] },
            Row { key: Some("u&even_neg-1".into()), places: [20, 20, 20, 20, 18, 18, 17, 17] },
            Row { key: Some("u&better-1".into()), places: [100, 100, 100, 0, 0, 0, 0, 0] },
            Row { key: Some("u&thin_big-1".into()), places: [0, 0, 0, 0, 0, 0, 0, 80] },
        ],
        patch: Some("19.1c".into()),
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    };
    let report = Report::new(&q, total, answer).unwrap();
    let ids: Vec<_> = report.rows.iter().map(|r| r.ids[0].as_str()).collect();
    assert_eq!(ids, ["better", "even_neg", "worse", "thin_big", "thin_small"]);
    assert_eq!(report.rows[0].verdict, Verdict::Better);
    assert_eq!(report.rows[1].verdict, Verdict::Even);
    assert_eq!(report.rows[2].verdict, Verdict::Worse);
    assert_eq!(report.rows[3].verdict, Verdict::Thin);
    assert_eq!(report.rows[4].verdict, Verdict::Thin);
    let non_thin: Vec<_> = report
        .rows
        .iter()
        .filter(|r| r.verdict != Verdict::Thin)
        .filter_map(|r| r.change)
        .collect();
    assert!(non_thin.windows(2).all(|w| w[0] <= w[1]));
}

#[test]
fn rank_and_days_params_and_session_memory() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::Rank(Rank::MasterPlus));
    s.edit(Edit::Days(7));
    let params = s.question.request(true).params;
    assert_eq!(params[0], ("days".into(), "7".into()));
    assert_eq!(params[1], ("rank".into(), "MASTER,GRANDMASTER,CHALLENGER".into()));

    // All ranks omits the rank filter, as desktop `rankParam` does.
    s.edit(Edit::Rank(Rank::All));
    let all = s.question.request(true).params;
    assert_eq!(all[0], ("days".into(), "7".into()));
    assert!(!all.iter().any(|(key, _)| key == "rank"));
    s.edit(Edit::Rank(Rank::MasterPlus));

    // Invalid days value is ignored.
    s.edit(Edit::Days(99));
    assert_eq!(s.question.days, 7);

    // Session remembers rank & days across unit changes and Reset.
    s.edit(Edit::ReplaceUnit(0, "DA_Vi19".into()));
    assert_eq!((s.question.rank, s.question.days), (Rank::MasterPlus, 7));
    s.edit(Edit::Reset);
    assert_eq!((s.question.rank, s.question.days), (Rank::MasterPlus, 7));

    // Changing rank or days cancels in-flight requests.
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.sync(true);
    let (sender, rx) = oneshot::channel();
    s.pending = Some(rx);
    s.edit(Edit::Days(1));
    s.sync(true);
    assert!(sender.is_closed());
    s.stop();

    // `ranks_used` formatting recognizes standard brackets and arbitrary lists.
    assert_eq!(format_ranks_used(Rank::GoldPlus.param()), "Gold+");
    assert_eq!(format_ranks_used("CHALLENGER,GRANDMASTER,MASTER,DIAMOND"), "Diamond+");
    assert_eq!(format_ranks_used("MASTER,CHALLENGER"), "Master, Challenger");
}

#[test]
fn build_rows_show_all_held_items_and_only_missing_items_are_clickable() {
    let ids = vec!["A".to_owned(), "B".to_owned()];
    let held = vec!["X".to_owned(), "Y".to_owned()];
    assert_eq!(
        build_row_ids(&ids, &held),
        vec![
            ("X".to_owned(), true),
            ("Y".to_owned(), true),
            ("A".to_owned(), false),
            ("B".to_owned(), false),
        ]
    );
}

#[test]
fn rank_presets_match_the_app_request_params() {
    assert_eq!(Rank::default(), Rank::DiamondPlus);
    assert_eq!(
        Rank::ALL.map(Rank::label),
        ["All ranks", "Gold+", "Platinum+", "Emerald+", "Diamond+", "Master+", "Challenger"]
    );
    let expected = [
        (Rank::All, None),
        (Rank::GoldPlus, Some("GOLD,PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER")),
        (Rank::PlatinumPlus, Some("PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER")),
        (Rank::EmeraldPlus, Some("EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER")),
        (Rank::DiamondPlus, Some("DIAMOND,MASTER,GRANDMASTER,CHALLENGER")),
        (Rank::MasterPlus, Some("MASTER,GRANDMASTER,CHALLENGER")),
        (Rank::Challenger, Some("CHALLENGER")),
    ];
    for (rank, param) in expected {
        let mut s = Explorer::default();
        s.edit(Edit::Rank(rank));
        let params = s.question.request(true).params;
        assert_eq!(
            params.iter().find(|(key, _)| key == "rank").map(|(_, value)| value.as_str()),
            param
        );
    }
}

#[test]
fn clear_exclusions_supports_undo_and_preserves_units() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::AddUnit("DA_Sona19".into(), None));
    s.edit(Edit::Exclude(Exclusion::Item("A".into(), Some("DA_Kayle19".into()))));
    s.edit(Edit::Exclude(Exclusion::Item("B".into(), Some("DA_Kayle19".into()))));
    assert_eq!(s.question.exclusions.len(), 2);
    s.edit(Edit::ClearExclusions);
    assert!(s.question.exclusions.is_empty());
    assert_eq!(s.question.units.len(), 2);
    s.edit(Edit::Undo);
    assert_eq!(s.question.exclusions.len(), 2);
}

#[test]
fn placement_color_scale() {
    assert_eq!(place_color(3.40), BETTER_COLOR);
    assert_eq!(place_color(4.05), BETTER_COLOR);
    assert_eq!(place_color(4.24), GOOD_COLOR);
    assert_eq!(place_color(4.50), NEUTRAL_COLOR);
    assert_eq!(place_color(4.80), BAD_COLOR);
    assert_eq!(place_color(5.20), WORSE_COLOR);
    assert_ne!(dim_color(NEUTRAL_COLOR), NEUTRAL_COLOR);
}

#[test]
fn teams_filters_and_sorts_guide_comps_without_inventing_stats() {
    use crate::tft::model::Unit;
    let comp = |id: &str, name: &str, tier: Option<&str>, source: Source, units: &[&str]| Comp {
        id: id.into(),
        name: name.into(),
        tier: tier.map(str::to_owned),
        source,
        source_url: String::new(),
        set: Some(19),
        units: units
            .iter()
            .map(|&u| Unit {
                api_name: u.into(),
                stars: Some(2),
                items: vec![],
                board_index: None,
            })
            .collect(),
        traits: vec![],
        augments: vec![],
        stage_tips: vec![],
        style: None,
        difficulty: None,
        main_champion: None,
        guide_carries: None,
        guide_tank: None,
        early_units: vec![],
        carousel: vec![],
        alt_builds: vec![],
        variant_group: None,
        variant_order: None,
        description: None,
        found_at: None,
        change: None,
        itemizations: Default::default(),
        special_items: vec![],
        variations: vec![],
    };
    let comps = vec![
        comp("1", "Kayle Reroll", Some("A"), Source::LaCasita, &["DA_Kayle19", "DA_Vi19"]),
        comp("2", "Lucky Kayle", Some("S"), Source::TftAcademy, &["DA_Kayle19", "DA_Sona19"]),
        comp("3", "Fast 9", Some("S+"), Source::MetaTft, &["DA_Vi19"]),
        comp("4", "Kayle Flex", Some("S"), Source::MetaTft, &["DA_Kayle19"]),
    ];
    let found = unit_teams(&comps, &["DA_Kayle19".into()], "", |id| id);
    let ids: Vec<_> = found.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["2", "4", "1"]);
    let two = unit_teams(&comps, &["DA_Kayle19".into(), "DA_Sona19".into()], "", |id| id);
    assert_eq!(two.len(), 1);
    assert_eq!(two[0].id, "2");
    let searched = unit_teams(&comps, &["DA_Kayle19".into()], "metatft", |id| id);
    assert_eq!(searched.len(), 1);
    assert_eq!(searched[0].id, "4");

    let mut q = Question::for_unit("DA_Kayle19", Some(2));
    q.view = View::Teams;
    assert_eq!(q.request(false).path, "total");
}

#[test]
fn sort_columns_order_best_first_flip_direction_and_reset_on_query_change() {
    let row = |id: &str, avg: f64, top4: f64, win: f64, change: f64, games: u64, verdict: Verdict| Entry {
        ids: vec![id.into()], copy: 1, at: None, games, avg, top4, win, verdict,
        change: Some(change), low: avg - 0.1, high: avg + 0.1,
    };
    let entries = vec![
        row("mid", 4.40, 0.49, 0.15, -0.10, 400, Verdict::Even),
        row("best_change", 3.90, 0.62, 0.12, -0.80, 900, Verdict::Better),
        row("worst", 5.10, 0.31, 0.04, 0.80, 1500, Verdict::Worse),
        row("thin", 3.20, 0.60, 0.08, -1.30, 25, Verdict::Thin),
    ];
    let sorted_ids = |sort: Sort| {
        let mut refs: Vec<&Entry> = entries.iter().collect();
        sort_rows(&mut refs, sort);
        refs.into_iter().map(|r| r.ids[0].as_str()).collect::<Vec<_>>()
    };

    let mut exp = Explorer::default();
    exp.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    assert_eq!(exp.sort, Some(Sort { column: SortColumn::Frequency, ascending: false }));

    // Change: most negative delta first, thin/blank always last; second click flips.
    exp.edit(Edit::Sort(SortColumn::Change));
    assert_eq!(exp.sort, Some(Sort { column: SortColumn::Change, ascending: true }));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["best_change", "mid", "worst", "thin"]);
    exp.edit(Edit::Sort(SortColumn::Change));
    assert_eq!(exp.sort, Some(Sort { column: SortColumn::Change, ascending: false }));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["worst", "mid", "best_change", "thin"]);

    // Avg Place: lowest avg placement first; second click flips.
    exp.edit(Edit::Sort(SortColumn::AvgPlace));
    assert_eq!(exp.sort, Some(Sort { column: SortColumn::AvgPlace, ascending: true }));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["best_change", "mid", "worst", "thin"]);
    exp.edit(Edit::Sort(SortColumn::AvgPlace));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["worst", "mid", "best_change", "thin"]);

    exp.edit(Edit::Sort(SortColumn::Top4));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["best_change", "mid", "worst", "thin"]);
    exp.edit(Edit::Sort(SortColumn::Top4));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["worst", "mid", "best_change", "thin"]);
    exp.edit(Edit::Sort(SortColumn::Win));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["mid", "best_change", "worst", "thin"]);
    exp.edit(Edit::Sort(SortColumn::Win));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["worst", "best_change", "mid", "thin"]);

    // Frequency: largest sample first; second click flips.
    exp.edit(Edit::Sort(SortColumn::Frequency));
    assert_eq!(exp.sort, Some(Sort { column: SortColumn::Frequency, ascending: false }));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["worst", "best_change", "mid", "thin"]);
    exp.edit(Edit::Sort(SortColumn::Frequency));
    assert_eq!(sorted_ids(exp.sort.unwrap()), ["mid", "best_change", "worst", "thin"]);

    // Changing the query resets sort back to default.
    exp.edit(Edit::Stars(0, Some(Step::exact(3))));
    assert_eq!(exp.sort, Some(DEFAULT_SORT));
    exp.edit(Edit::Sort(SortColumn::Frequency));
    assert!(exp.sort.is_some());
    exp.edit(Edit::View(View::Builds));
    assert_eq!(exp.sort, Some(DEFAULT_SORT));
    exp.edit(Edit::Sort(SortColumn::AvgPlace));
    assert!(exp.sort.is_some());
    exp.edit(Edit::Undo);
    assert_eq!(exp.sort, Some(DEFAULT_SORT));
}

#[test]
fn item_then_champion_moves_only_the_first_board_item() {
    let item = "DA_Artifact_NavoriFlickerblade";
    let unit = "DA_Kayle19";
    for edit in [
        Edit::AddUnit(unit.into(), None),
        Edit::AddUnitRange(unit.into(), Some(2)),
        Edit::AssignBoardItemsToUnit(unit.into()),
        Edit::AddUnitThreeItems(unit.into(), Some(2), true),
    ] {
        let three = matches!(edit, Edit::AddUnitThreeItems(..));
        let stars = matches!(edit, Edit::AddUnitRange(..) | Edit::AddUnitThreeItems(..)).then_some(Step { at: 2, up: true });
        let mut s = Explorer::default();
        s.edit(Edit::AddBoardItem(item.into()));
        s.edit(Edit::AddBoardItem("DA_GuinsoosRageblade".into()));
        s.edit(Edit::Exclude(Exclusion::Item(item.into(), Some(unit.into()))));
        s.edit(Edit::View(View::Units));
        let before = s.question.clone();
        s.edit(edit);
        assert_eq!(s.question.units[0].items, [item]);
        assert_eq!(s.question.units[0].stars, stars);
        assert_eq!(s.question.units[0].counts, if three { &[3][..] } else { &[][..] });
        assert_eq!(s.question.board_items, ["DA_GuinsoosRageblade"]);
        assert_eq!(s.question.active, 0);
        assert_eq!(s.question.view, View::Items);
        assert!(s.question.exclusions.is_empty());
        s.edit(Edit::Undo);
        assert_eq!(s.question, before);
    }
}

#[test]
fn sixth_champion_is_refused_even_when_assigning_a_holder() {
    let mut s = Explorer::default();
    for id in ["a", "b", "c", "d", "e"] { s.edit(Edit::AddUnit(id.into(), None)); }
    s.edit(Edit::AddBoardItem("item".into()));
    let before = s.question.clone();
    s.edit(Edit::AssignBoardItemsToUnit("f".into()));
    assert_eq!(s.question, before);
    s.edit(Edit::AssignBoardItemsToUnit("e".into()));
    assert_eq!(s.question.units[4].items, ["item"]);
    assert_eq!(s.question.units.len(), MAX_UNITS);
}

#[test]
fn assign_holder_moves_only_selected_board_item() {
    let mut s = Explorer::default();
    s.edit(Edit::AddBoardItem("A".into()));
    s.edit(Edit::AddBoardItem("B".into()));
    s.edit(Edit::AddBoardItem("C".into()));
    assert_eq!(s.question.view, View::Holders);
    s.edit(Edit::AssignBoardItemsToUnit("u".into()));
    assert_eq!(s.question.units.len(), 1);
    assert_eq!(s.question.units[0].id, "u");
    assert_eq!(s.question.units[0].items, ["A"]);
    assert_eq!(s.question.board_items, ["B", "C"]);
    assert_eq!(s.question.active, 0);
}

#[test]
fn holders_row_excludes_item_on_that_holder_only() {
    let mut s = Explorer::default();
    s.edit(Edit::AddBoardItem("DA_GuinsoosRageblade".into()));
    assert_eq!(s.question.view, View::Holders);
    let holder = "DA_Kayle19";
    s.edit(Edit::Exclude(Exclusion::Item("DA_GuinsoosRageblade".into(), Some(holder.into()))));
    assert_eq!(
        s.question.exclusions,
        vec![Exclusion::Item("DA_GuinsoosRageblade".into(), Some(holder.into()))]
    );
    let params = s.question.request(false).params;
    assert!(params.contains(&(
        "unit_item_unique".into(),
        format!("!{holder}-1&DA_GuinsoosRageblade-1"),
    )));
    assert!(!params.contains(&("unit_unique".into(), format!("!{holder}-1"))));
    assert!(!params.iter().any(|(key, value)| key == "item_unique" && value.starts_with('!')));
}

#[test]
fn replace_unit_keeps_equipment_and_remove_tracks_active_unit() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), Some(2)));
    s.edit(Edit::AddItems(0, vec!["x".into()]));
    let refined = Exclusion::Unit(UnitTerm::new("b".into(), Some(3), false));
    s.edit(Edit::Exclude(refined.clone()));
    s.edit(Edit::ReplaceUnit(0, "b".into()));
    assert_eq!(s.question.exclusions, [refined]);
    assert_eq!(s.question.units[0].id, "b");
    assert_eq!(s.question.units[0].items, ["x"]);
    assert_eq!(s.question.units[0].stars, Some(Step { at: 2, up: false }));
    assert_eq!(s.question.units[0].counts, &[3]);

    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), None));
    s.edit(Edit::AddUnit("b".into(), None));
    s.edit(Edit::AddUnit("c".into(), None));
    s.edit(Edit::FocusUnit(1));
    assert_eq!(s.question.active_unit().unwrap().id, "b");
    s.edit(Edit::RemoveUnit(0));
    assert_eq!(s.question.active_unit().unwrap().id, "b");
    assert_eq!(s.question.active, 0);
}

#[test]
fn builds_use_the_same_confidence_floor_as_desktop() {
    use crate::tft::explorer::{Answer, Row};
    let mut q = Question::for_unit("DA_Kayle19", Some(2));
    q.view = View::Builds;
    let total = Answer {
        rows: vec![Row { key: None, places: [12500; 8] }],
        patch: Some("19.2".into()),
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    };
    let answer = Answer {
        rows: vec![Row {
            key: Some("DA_Kayle19&A|B|C".into()),
            places: [120, 0, 0, 0, 0, 0, 0, 0],
        }],
        patch: Some("19.2".into()),
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    };
    let report = Report::new(&q, total, answer).unwrap();
    assert_eq!(report.rows.len(), 1);
    assert_eq!(report.rows[0].games, 120);
    assert_ne!(report.rows[0].verdict, Verdict::Thin);
}

#[test]
fn assign_holder_refuses_full_holder_and_keeps_board_item() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("u".into(), Some(2)));
    s.edit(Edit::AddItems(0, vec!["a".into(), "b".into(), "c".into()]));
    s.edit(Edit::AddBoardItem("d".into()));
    let before = s.question.clone();
    s.edit(Edit::AssignBoardItemsToUnit("u".into()));
    assert_eq!(s.question, before);
    assert_eq!(s.question.units[0].items, ["a", "b", "c"]);
    assert_eq!(s.question.board_items, ["d"]);
}

#[test]
fn replace_unit_ignores_same_or_present_and_leaves_full_holder_off_builds() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), Some(2)));
    s.edit(Edit::AddUnit("b".into(), None));
    s.edit(Edit::FocusUnit(1));
    let before = s.question.clone();
    s.edit(Edit::ReplaceUnit(1, "a".into()));
    assert_eq!(s.question, before);
    s.edit(Edit::ReplaceUnit(1, "b".into()));
    assert_eq!(s.question, before);

    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), Some(2)));
    s.edit(Edit::AddItems(0, vec!["x".into(), "y".into(), "z".into()]));
    s.edit(Edit::View(View::Items));
    s.edit(Edit::ReplaceUnit(0, "c".into()));
    assert_eq!(s.question.units[0].id, "c");
    assert_eq!(s.question.units[0].items, ["x", "y", "z"]);
    assert_eq!(s.question.view, View::Units);
}

#[test]
fn item_type_filter_groups_rows_and_resets_with_subject() {
    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19,
            "champions": {},
            "items": {
                "DA_GuinsoosRageblade": {
                    "name": "Guinsoo's Rageblade",
                    "composition": ["DA_Component_BFSword", "DA_Component_RecurveBow"]
                },
                "DA_Component_BFSword": { "name": "B.F. Sword" },
                "DA_Artifact_StatikkShiv": { "name": "Statikk Shiv" },
                "DA_HandOfJusticeRadiant": { "name": "Radiant Hand of Justice" },
                "DA_KDA19_Emblem": { "name": "K/DA Emblem" },
                "DA_MysteryItem": { "name": "Mystery" }
            },
            "wisps": {},
            "traits": {},
            "augments": {},
            "champion_costs": {},
            "champion_cards": {},
            "trait_breakpoints": {},
            "trait_colors": {}
        },
        "champion_traits": {},
        "trait_breakpoints": {},
        "item_traits": {},
        "augment_tiers": {},
        "legends": []
    }))
    .unwrap();
    let craft = "DA_GuinsoosRageblade";
    let artifact = "DA_Artifact_StatikkShiv";
    let radiant = "DA_HandOfJusticeRadiant";
    let emblem = "DA_KDA19_Emblem";
    assert_eq!(item_group(&catalog, craft), Some(ItemGroup::Craftable));
    assert_eq!(item_group(&catalog, artifact), Some(ItemGroup::Artifacts));
    assert_eq!(item_group(&catalog, radiant), Some(ItemGroup::Radiant));
    assert_eq!(item_group(&catalog, emblem), Some(ItemGroup::Emblems));
    assert_eq!(item_group(&catalog, "DA_MysteryItem"), Some(ItemGroup::Other));
    assert_eq!(item_group(&catalog, "DA_Component_BFSword"), None);
    assert_eq!(item_group(&catalog, "DA_Consumable_ItemRemover"), None);

    assert!(item_type_matches(&catalog, craft, ItemType::All));
    assert!(item_type_matches(&catalog, craft, ItemType::Craftable));
    assert!(!item_type_matches(&catalog, craft, ItemType::Artifacts));
    assert!(item_type_matches(&catalog, "DA_MysteryItem", ItemType::All));
    assert!(!item_type_matches(&catalog, "DA_MysteryItem", ItemType::Craftable));

    assert_eq!(
        item_type_choices([craft, artifact, radiant, emblem, artifact], &catalog),
        Some(vec![
            (ItemType::All, 5),
            (ItemType::Craftable, 1),
            (ItemType::Artifacts, 2),
            (ItemType::Radiant, 1),
            (ItemType::Emblems, 1),
        ])
    );
    assert_eq!(
        item_type_choices([craft, artifact], &catalog),
        Some(vec![
            (ItemType::All, 2),
            (ItemType::Craftable, 1),
            (ItemType::Artifacts, 1),
        ])
    );
    assert_eq!(item_type_choices([artifact], &catalog), None);
    assert_eq!(
        item_type_choices([artifact, "DA_Component_BFSword"], &catalog),
        None
    );

    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), Some(2)));
    let history = s.history.len();
    let before = s.question.request(false);
    s.edit(Edit::ItemFilter(ItemType::Artifacts, 4));
    assert_eq!(s.item_filter, ItemType::Artifacts);
    let after = s.question.request(false);
    assert_eq!((after.path, after.params), (before.path, before.params));
    assert_eq!(s.history.len(), history);
    s.edit(Edit::View(View::Builds));
    assert_eq!(s.item_filter, ItemType::All);
    s.edit(Edit::View(View::Items));
    s.edit(Edit::ItemFilter(ItemType::Radiant, 4));
    s.edit(Edit::AddUnit("b".into(), None));
    s.edit(Edit::FocusUnit(1));
    assert_eq!(s.item_filter, ItemType::All);
    s.edit(Edit::ItemFilter(ItemType::Emblems, 4));
    s.edit(Edit::FocusUnit(0));
    assert_eq!(s.item_filter, ItemType::All);
}

#[test]
fn suggested_filters_rank_by_how_much_more_a_unit_is_played_than_usual() {
    // The same numbers as the test in src/full-app/tft/explorerQuery.test.mjs.
    let answer = |rows: &[(&str, [u32; 8])]| Answer {
        rows: rows.iter().map(|(key, places)| crate::tft::explorer::Row {
            key: (!key.is_empty()).then(|| (*key).to_owned()),
            places: *places,
        }).collect(),
        patch: None,
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    };
    let even = |games: u32| [games / 8; 8];
    let usual_total = answer(&[("", even(80_000))]);
    let usual = answer(&[
        ("DA_Kayle19-1", even(8_000)), ("DA_Leona19-1", even(48_000)), ("DA_Gwen19-1", even(4_000)),
        ("DA_Jinx19-1", even(8_000)), ("DA_Rare19-1", even(40)), ("DA_Weak19-1", even(4_000)),
    ]);
    let total = answer(&[("", even(8_000))]);
    let asked = answer(&[
        ("DA_Kayle19-1", even(8_000)),
        ("DA_Leona19-1", even(4_800)), // most played, but no more than everywhere else
        ("DA_Jinx19-1", even(3_200)),
        ("DA_Gwen19-1", even(3_200)),
        ("DA_Gwen19-2", even(3_200)),
        ("DA_Rare19-1", even(40)), // far above usual, too few games
        ("DA_Weak19-1", [0, 0, 0, 0, 800, 800, 800, 800]), // common here, places worse
        ("DA_New19-1", even(3_200)), // no usual share to compare with
    ]);
    let taken = vec!["DA_Kayle19".to_owned()];
    assert_eq!(suggested_filters((&total, &asked), (&usual_total, &usual), &taken, 3), [("DA_Gwen19".into(), 4.5), ("DA_Jinx19".into(), 4.5)]);
    assert_eq!(suggested_filters((&total, &asked), (&usual_total, &usual), &taken, 1), [("DA_Gwen19".into(), 4.5)]);
    assert!(suggested_filters((&answer(&[]), &asked), (&usual_total, &usual), &taken, 3).is_empty());
    assert!(suggested_filters((&total, &asked), (&answer(&[("", [0; 8])]), &usual), &taken, 3).is_empty());
}

#[test]
fn frequency_share_and_bar_relative_to_peak() {
    assert!((frequency_share(29_664, 171_062) - 0.17341).abs() < 1e-4);
    assert_eq!(frequency_share(10, 0), 0.);
    assert_eq!(frequency_bar(29_664, 29_664), 1.);
    assert!((frequency_bar(17_846, 29_664) - 0.60159).abs() < 1e-4);
    assert_eq!(frequency_bar(5, 0), 0.);
    assert_eq!(frequency_bar(50, 20), 1.);
}

#[test]
fn family_icon_mapping_has_real_art_for_every_type() {
    assert_eq!(ItemType::All.icon(), None);
    assert_eq!(ItemType::Craftable.icon(), Some("DA_Component_BFSword"));
    assert_eq!(ItemType::Artifacts.icon(), Some("DA_AnvilArtifact"));
    assert_eq!(ItemType::Radiant.icon(), Some("DA_RandomRadiantItem"));
    assert_eq!(ItemType::Emblems.icon(), Some("DA_Component_Spatula"));
    for kind in ItemType::TYPES {
        let icon = kind.icon().expect("family icon");
        assert_ne!(icon, "DA_RandomCompletedItem");
        assert_ne!(icon, "DA_RandomEmblem");
        assert!(!icon.contains('?'));
    }
}

#[test]
fn item_slots_add_and_remove_keeping_held_logic() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::AddItems(0, vec!["DA_GuinsoosRageblade".into()]));
    assert_eq!(s.question.units[0].items, ["DA_GuinsoosRageblade"]);
    s.edit(Edit::AddItems(0, vec!["DA_JeweledGauntlet".into()]));
    assert_eq!(s.question.units[0].items.len(), 2);
    s.edit(Edit::Exclude(Exclusion::Item("DA_JeweledGauntlet".into(), Some("DA_Kayle19".into()))));
    assert!(s.question.exclusions.iter().any(|e| e.id() == "DA_JeweledGauntlet"));
    s.edit(Edit::RemoveItem(0, 1));
    assert_eq!(s.question.units[0].items, ["DA_GuinsoosRageblade"]);
    assert!(s.question.exclusions.iter().all(|e| e.id() != "DA_JeweledGauntlet"));
    s.edit(Edit::AddItems(0, vec!["A".into(), "B".into(), "C".into()]));
    assert_eq!(s.question.units[0].items.len(), MAX_ITEMS);
    assert_eq!(s.question.view, View::Units);
}

#[test]
fn star_picker_cycles_each_level() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    for at in 1..=3 {
        s.edit(Edit::Stars(0, None));
        for expected in [Some(Step::exact(at)), Some(Step { at, up: true }), None] {
            s.edit(Edit::Stars(0, next_step(s.question.units[0].stars, at)));
            assert_eq!(s.question.units[0].stars, expected);
        }
    }
    s.edit(Edit::Exclude(Exclusion::Unit(UnitTerm::new("DA_Sona19".into(), None, false))));
    assert_eq!(s.question.card_unit(0, false).unwrap().id, "DA_Kayle19");
    assert_eq!(s.question.card_unit(0, true).unwrap().id, "DA_Sona19");
}

#[test]
fn min_games_filters_rows_without_changing_request() {
    let report = fixture(&Question::for_unit("DA_Kayle19", Some(2)));
    let all = filter_min_games(&report.rows, DEFAULT_MIN_GAMES);
    let raised = filter_min_games(&report.rows, THIN_FLOOR);
    assert_eq!(all.len(), report.rows.len());
    assert!(raised.len() < all.len());
    assert!(raised.iter().all(|row| row.games >= THIN_FLOOR));
}

#[test]
fn excluded_item_scope_and_negated_unit_loadouts() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("a".into(), None));
    s.edit(Edit::AddUnit("b".into(), None));
    s.edit(Edit::Exclude(Exclusion::Item("i".into(), None)));
    for owner in ["b", "a"] {
        s.edit(Edit::ExclusionHolder(0, Some(owner.into())));
        assert!(s.question.request(true).params.contains(&("unit_item_unique".into(), format!("!{owner}-1&i-1"))));
    }
    s.edit(Edit::ExclusionHolder(0, None));
    assert!(s.question.request(true).params.contains(&("item_unique".into(), "!i-1".into())));
    assert!(s.question.subjects("a-1&i-1").is_none());
    let mut unit = UnitTerm::new("c".into(), None, false);
    unit.items = vec!["i".into(), "i".into()];
    s.edit(Edit::Exclude(Exclusion::Unit(unit.clone())));
    assert!(s.question.request(true).params.contains(&("unit_item_unique".into(), "!c-1&i-2".into())));
    unit.counts = &[3];
    s.edit(Edit::RefineUnit(1, unit));
    let params = s.question.request(true).params;
    assert!(params.contains(&("sf[0][!and][0][unit_tier_numitems_unique]".into(), "c-1_.*_3".into())));
    assert!(params.contains(&("sf[0][!and][1][unit_item_unique]".into(), "c-1&i-2".into())));
    s.edit(Edit::Undo);
    assert_eq!(s.question.exclusions.len(), 2);
    assert!(s.question.request(true).params.contains(&("unit_item_unique".into(), "!c-1&i-2".into())));
}

#[test]
fn exclude_skips_required_terms() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::Exclude(Exclusion::Unit(UnitTerm::new("DA_Kayle19".into(), None, false))));
    assert!(s.question.exclusions.is_empty());
    assert!(!s
        .question
        .request(true)
        .params
        .iter()
        .any(|(key, value)| key == "unit_unique" && value.starts_with('!')));

    s.edit(Edit::AddBoardItem("DA_Artifact_StatikkShiv".into()));
    s.edit(Edit::RemoveUnit(0));
    assert!(s.question.units.is_empty());
    s.edit(Edit::Exclude(Exclusion::Item("DA_Artifact_StatikkShiv".into(), None)));
    assert!(s.question.exclusions.is_empty());
    s.edit(Edit::Exclude(Exclusion::Item("DA_Artifact_StatikkShiv".into(), Some("DA_Sona19".into()))));
    assert_eq!(s.question.exclusions.len(), 1);
}

#[test]
fn expanded_row_key_includes_copy_and_height() {
    let row = |copy| Entry {
        ids: vec!["DA_Sona19".into()],
        copy,
        at: None,
        games: 10,
        avg: 4.,
        change: None,
        verdict: Verdict::Even,
        top4: 0.,
        win: 0.,
        low: 1.,
        high: 8.,
    };
    let first = row(1);
    let second = row(2);
    assert_ne!(row_key(&first), row_key(&second));
    assert_eq!(row_height(&first, None), ROW_HEIGHT);
    assert_eq!(row_height(&first, Some(&row_key(&first))), EXPANDED_ROW_HEIGHT);
    assert_eq!(row_height(&second, Some(&row_key(&first))), ROW_HEIGHT);
}

#[test]
fn arrived_suggestions_show_once_and_are_kept_for_the_same_question() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    let q = s.effective_question(chrono::Utc::now().timestamp());
    s.current = Some(q.clone());
    s.result = Some(Ok(fixture(&q)));
    s.suggestion_key = Some(q.request(true).params);
    let (tx, rx) = oneshot::channel();
    s.suggestions_pending = Some(rx);
    assert!(!s.sync(true));
    tx.send(vec![("DA_Gwen19".to_owned(), 4.5)]).unwrap();
    assert!(s.sync(true));
    assert_eq!(s.suggestions, [("DA_Gwen19".into(), 4.5)]);
    // The same question in another view keeps them without asking again.
    s.ask_suggestions();
    assert_eq!(s.suggestions, [("DA_Gwen19".into(), 4.5)]);
    assert!(s.suggestions_pending.is_none());
}

#[test]
fn level_ranges_build_family_and_holder_assignment_view() {
    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({
        "assets": {
            "set": 19,
            "champions": {},
            "items": {
                "DA_GuinsoosRageblade": {
                    "name": "Guinsoo's Rageblade",
                    "composition": ["DA_Component_BFSword", "DA_Component_RecurveBow"]
                },
                "DA_Artifact_StatikkShiv": { "name": "Statikk Shiv" },
                "DA_HandOfJusticeRadiant": { "name": "Radiant Hand of Justice" }
            },
            "wisps": {},
            "traits": {},
            "augments": {},
            "champion_costs": {},
            "champion_cards": {},
            "trait_breakpoints": {},
            "trait_colors": {}
        },
        "champion_traits": {},
        "trait_breakpoints": {},
        "item_traits": {},
        "augment_tiers": {},
        "legends": []
    }))
    .unwrap();
    let craft = "DA_GuinsoosRageblade";
    let artifact = "DA_Artifact_StatikkShiv";
    let radiant = "DA_HandOfJusticeRadiant";
    assert!(build_matches_item_type(&catalog, [craft], ItemType::Craftable));
    assert!(!build_matches_item_type(&catalog, [craft, artifact], ItemType::Craftable));
    assert!(build_matches_item_type(&catalog, [craft, artifact], ItemType::All));
    let build = |ids: &[&str]| ids.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
    let builds = vec![
        build(&[craft, craft]),
        build(&[craft, artifact]),
        build(&[artifact]),
        build(&[radiant]),
    ];
    assert_eq!(
        build_type_choices(builds.iter().map(|row| row.iter().map(String::as_str)), &catalog),
        Some(vec![
            (ItemType::All, 4),
            (ItemType::Craftable, 1),
            (ItemType::Artifacts, 1),
            (ItemType::Radiant, 1),
        ])
    );
    let craft_only = vec![build(&[craft, craft]), build(&[craft])];
    assert_eq!(
        build_type_choices(craft_only.iter().map(|row| row.iter().map(String::as_str)), &catalog),
        None
    );
    let craft_and_mixed = vec![build(&[craft, craft]), build(&[craft, artifact])];
    assert_eq!(
        build_type_choices(craft_and_mixed.iter().map(|row| row.iter().map(String::as_str)), &catalog),
        Some(vec![(ItemType::All, 2), (ItemType::Craftable, 1)])
    );

    let mut s = Explorer::default();
    s.edit(Edit::LevelUp(7));
    assert_eq!(s.question.level, Some(Step { at: 7, up: true }));
    assert_eq!(s.question.view, View::Units);
    assert!(s
        .question
        .request(true)
        .params
        .contains(&("level".into(), "7,8,9,10,11".into())));
    s.edit(Edit::AddLevel(7));
    assert_eq!(s.question.level, Some(Step { at: 7, up: false }));
    assert!(s
        .question
        .request(true)
        .params
        .contains(&("level".into(), "7".into())));

    let mut s = Explorer::default();
    s.edit(Edit::AddBoardItem(artifact.into()));
    assert_eq!(s.question.view, View::Holders);
    s.edit(Edit::AssignBoardItemsToUnit("DA_Sona19".into()));
    assert_eq!(s.question.units[0].items, [artifact]);
    assert_eq!(s.question.view, View::Items);
}

#[test]
fn min_games_and_expanded_row_are_view_only() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    let before = s.question.request(false);
    let history = s.history.len();
    s.edit(Edit::MinGames(50));
    assert_eq!(s.min_games, 50);
    let after = s.question.request(false);
    assert_eq!((after.path, after.params), (before.path, before.params));
    assert_eq!(s.history.len(), history);
    s.edit(Edit::MinGames(7));
    assert_eq!(s.min_games, 50);
    s.edit(Edit::Expand("row".into()));
    assert_eq!(s.expanded.as_deref(), Some("row"));
    s.edit(Edit::Expand("row".into()));
    assert_eq!(s.expanded, None);
    s.edit(Edit::Expand("row".into()));
    s.edit(Edit::Sort(SortColumn::Frequency));
    assert_eq!(s.expanded.as_deref(), Some("row"));
    s.edit(Edit::Stars(0, Some(Step::exact(3))));
    assert_eq!(s.expanded, None);
    s.edit(Edit::MinGames(10));
    assert_eq!(s.min_games, 10);
    s.edit(Edit::Reset);
    assert_eq!(s.min_games, DEFAULT_MIN_GAMES);
}

#[test]
fn item_count_switches_between_any_and_three_item_boards() {
    let mut s = Explorer::default();
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    assert_eq!(s.question.units[0].counts, &[3]);
    assert!(s
        .question
        .request(false)
        .params
        .contains(&("unit_tier_numitems_unique".into(), "DA_Kayle19-1_2_3".into())));
    s.edit(Edit::ItemCount(0, &[]));
    assert!(s.question.units[0].counts.is_empty());
    assert!(s
        .question
        .request(false)
        .params
        .contains(&("unit_tier_numitems_unique".into(), "DA_Kayle19-1_2_.*".into())));
    s.edit(Edit::ItemCount(0, &[2, 3]));
    assert!(s.question.request(true).params.contains(&("unit_tier_numitems_unique".into(), "DA_Kayle19-1_2_2,DA_Kayle19-1_2_3".into())));
    s.edit(Edit::ItemCount(0, &[3]));
    assert_eq!(s.question.units[0].counts, &[3]);
    s.edit(Edit::ItemCount(9, &[]));
    assert_eq!(s.question.units[0].counts, &[3]);
}

#[test]
fn item_list_shows_the_most_used_items_first() {
    let mut s = Explorer::default();
    assert!(!s.sync_item_use());
    s.edit(Edit::AddUnit("DA_Kayle19".into(), Some(2)));
    s.edit(Edit::View(View::Units));
    s.edit(Edit::Pick(Picker::Item(0)));
    let q = s.item_use_question().unwrap();
    assert_eq!(q.request(false).path, "unit_items_unique/DA_Kayle19-1");
    let used = fixture(&q).item_use();
    assert!(used["DA_JeweledGauntlet"].games > used["DA_AdaptiveHelm"].games);
    assert!(used.values().all(|u| u.games >= THIN_FLOOR || u.change.is_none()));

    let catalog: crate::tft::model::Catalog = serde_json::from_value(serde_json::json!({ "champion_traits": {}, "trait_breakpoints": {}, "item_traits": {}, "augment_tiers": {}, "legends": [], "assets": {
        "set": 19, "champions": {}, "wisps": {}, "traits": {}, "augments": {}, "champion_costs": {}, "champion_cards": {},
        "trait_breakpoints": {}, "champion_traits": {}, "trait_colors": {},
        "items": {
            "DA_AdaptiveHelm": { "name": "Adaptive Helm" },
            "DA_Unused": { "name": "Aaa never used" },
            "DA_JeweledGauntlet": { "name": "Jeweled Gauntlet" }
        }
    }})).unwrap();
    assert_eq!(picker_items(&catalog, "", &used), ["DA_JeweledGauntlet", "DA_AdaptiveHelm", "DA_Unused"]);

    // An excluded champion is on none of the asked boards, so its items are asked about alone.
    s.edit(Edit::Exclude(Exclusion::Unit(UnitTerm::new("DA_Sona19".into(), None, false))));
    s.edit(Edit::Pick(Picker::ExcludedItem(0)));
    let q = s.item_use_question().unwrap();
    assert_eq!(q.request(false).path, "unit_items_unique/DA_Sona19-1");
    assert!(q.exclusions.is_empty() && q.units.len() == 1);
}
