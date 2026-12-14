use crate::overlay::TftSettings;
use crate::tft::{auto_place, model::*};
use std::collections::{BTreeMap, BTreeSet};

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
    pub fn enabled(s: TftSettings) -> impl Iterator<Item = Self> {
        [
            (Self::Plan, s.team_planner),
            (Self::Comps, s.pinned_comp),
            (Self::Items, s.item_tiers),
            (Self::Augments, s.augment_tiers),
            (Self::Explorer, true),
            (Self::Tools, true),
        ]
        .into_iter()
        .filter_map(|(tab, on)| on.then_some(tab))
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

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Action {
    Open(Tab),
    Credits,
    Tool(super::tools::Edit),
    BuildItem(String, Vec<String>),
    Explore(super::stats::Edit),
    FilterPage(usize),
    Fold,
    Guide(bool),
    Cost(Option<u8>),
    Overview(bool),
    Provider(Source),
    Pin(String),
    CompDetail(Option<String>),
    Recipes(bool),
    Quick,
    QuickStars,
    ItemSlot(Option<(u8, usize)>),
    Equip(Option<String>),
    Hold(String),
    Unhold(Option<usize>),
    Component(String),
    Clear,
    Search,
    ClearSearch,
    Add(String),
    Cell(u8),
    Tier(Option<String>),
    /// Augment rarity or item type, as `reference::kinds` numbers them.
    Kind(Option<u8>),
    Detail(String),
}

#[derive(Default)]
pub(super) struct Panel {
    pub settings: TftSettings,
    pub tab: Tab,
    pub folded: bool,
    pub guide_open: bool,
    pub item_slot: Option<(u8, usize)>,
    pub reset_until: Option<std::time::Instant>,
    pub detail_from_teams: bool,
    pub filter_page: usize,
    pub cost: Option<u8>,
    pub overview: bool,
    pub aug_overview: bool,
    pub comp_detail: Option<String>,
    pub list_offset: usize,
    pub comp_source: Option<Source>,
    pub aug_source: Option<Source>,
    pub comps: Vec<Comp>,
    pub comps_loaded: bool,
    pub pin_failed: bool,
    pub item_list: bool,
    pub quick: Option<super::stats::Question>,
    pub held: Vec<String>,
    pub component: Option<String>,
    pub search: bool,
    pub search_selected: bool,
    pub search_failed: bool,
    pub query: String,
    pub tier: Option<String>,
    pub kind: Option<u8>,
    pub offsets: [usize; 6],
    pub tools: super::tools::Tools,
    pub stats: super::stats::Explorer,
    pub units: Vec<Unit>,
    #[cfg(test)]
    pub done: BTreeSet<String>,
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
}

impl Panel {
    pub fn configure(&mut self, settings: TftSettings) {
        if self.settings.augment_source != settings.augment_source {
            self.aug_source = None;
        }
        self.settings = settings;
        if !Tab::enabled(settings).any(|t| t == self.tab) {
            self.tab = Tab::enabled(settings).next().unwrap_or_default();
            self.offsets[self.tab as usize] = 0;
            self.query.clear();
        }
        self.search = false;
        self.search_selected = false;
    }

    pub fn scroll(&mut self, step: isize, limit: usize) {
        let offset = &mut self.offsets[self.tab as usize];
        *offset = (*offset).min(limit).saturating_add_signed(step).min(limit);
    }

    pub fn picker_open(&self) -> bool {
        !self.folded && (self.item_slot.is_some() || self.tab == Tab::Explorer && self.stats.picker.is_some())
    }

    pub fn playable(&self, id: &str) -> bool {
        self.catalog.as_ref().is_none_or(|c| c.shop_champion(id))
    }

    pub fn roll_units(&self) -> impl Iterator<Item = &Unit> {
        self.units.iter().filter(|u| self.playable(&u.api_name))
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
        self.restore();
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
        self.offsets[Tab::Plan as usize] = 0;
        self.edited = false;
    }

    pub fn at(&self, cell: u8) -> Option<&Unit> {
        self.units.iter().find(|u| u.board_index == Some(cell))
    }

    // A roster drop on an occupied hex uses normal auto-placement. Preview
    // that exact result instead of promising to replace the current occupant.
    pub fn add_target(&self, id: &str, cell: u8) -> Option<u8> {
        if self.units.len() >= 28 || self.units.iter().any(|u| u.api_name == id) {
            return None;
        }
        if self.at(cell).is_none() {
            return Some(cell);
        }
        let mut team = self.units.clone();
        team.push(Unit {
            api_name: id.into(),
            items: vec![],
            stars: Some(2),
            board_index: None,
        });
        auto_place(&mut team, None, self.catalog.as_ref());
        team.last()?.board_index
    }

    pub fn act(&mut self, action: Action, drop_cell: Option<u8>, right: bool) {
        use Action::*;
        self.search = false;
        self.search_selected = false;
        let previous = self.detail.take();
        if action != Clear { self.reset_until = None; }
        if right && matches!(action, Pin(_)) {
            if let Pin(id) = action { self.act(CompDetail(Some(id)), None, false); }
            return;
        }
        if right {
            if let Cell(i) = action {
                let count = self.units.len();
                self.units.retain(|u| u.board_index != Some(i));
                self.edited |= count != self.units.len();
            }
            return;
        }
        match action {
            Credits => (),
            QuickStars => {
                if let Some(unit) = self.quick.as_mut().and_then(|q| q.units.first_mut()) {
                    unit.stars = Some(if unit.stars == Some(3) { 2 } else { 3 });
                }
            }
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
                ) {
                    self.offsets[Tab::Tools as usize] = 0;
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
            BuildItem(_, items) => {
                let idx = self.stats.question.active;
                self.act(Explore(super::stats::Edit::AddItems(idx, items)), None, false);
            }
            FilterPage(page) => self.filter_page = page,
            Explore(edit) => {
                if matches!(edit, super::stats::Edit::Reset) { self.filter_page = 0; }
                if !matches!(edit, super::stats::Edit::Pick(super::stats::Picker::Filter) | super::stats::Edit::Target(_)) {
                    self.query.clear();
                    self.offsets[self.tab as usize] = 0;
                }
                self.stats.edit(edit);
            }
            Fold => {
                self.folded = !self.folded;
            }
            Cost(cost) => {
                self.cost = cost;
                self.offsets[Tab::Plan as usize] = self.search_offset();
            }
            Guide(on) => {
                self.guide_open = on;
                self.offsets[Tab::Plan as usize] = 0;
            }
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
                self.query.clear();
                if self.tab == Tab::Comps {
                    self.comp_source = Some(source);
                } else {
                    self.aug_source = Some(source);
                }
                self.offsets[self.tab as usize] = 0;
                self.tier = None;
            }
            CompDetail(id) => {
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
                self.comp_detail = id;
            }
            Pin(id) => {
                self.pin_failed = crate::tft::tft_pinned_comp_set(Some(id)).is_err();
                if !self.pin_failed && self.settings.team_planner {
                    self.act(Open(Tab::Plan), None, false);
                }
            }
            Quick if self.quick.is_some() => (),
            Quick => {
                self.offsets[Tab::Items as usize] = 0;
                self.item_list = false;
                self.quick = Some(super::stats::Question {
                    view: super::stats::View::Builds,
                    ..Default::default()
                });
                self.query.clear();
            }
            Hold(id) => {
                if self.held.len() < 6 {
                    self.held.push(id);
                }
            }
            Unhold(i) => match i {
                Some(i) if i < self.held.len() => { self.held.remove(i); }
                None => self.held.clear(),
                _ => (),
            },
            Recipes(on) => {
                self.quick = None;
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
                self.pin_failed =
                    self.pin.is_some() && crate::tft::tft_pinned_comp_set(None).is_err();
                if self.pin_failed {
                    return;
                }
                self.guide = None;
                self.cost = None;
                self.pin = None;
                self.guide_open = false;
                self.offsets[self.tab as usize] = 0;
                self.query.clear();
                self.units.clear();
                self.edited = true;
            }
            Search => self.search = true,
            ClearSearch => {
                self.query.clear();
                self.offsets[self.tab as usize] = 0;
            }
            Tier(tier) => {
                self.tier = tier;
                self.offsets[self.tab as usize] = 0;
            }
            Kind(kind) => {
                self.kind = kind;
                self.offsets[self.tab as usize] = 0;
            }
            Open(tab) => {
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
                self.kind = None;
                self.folded = false;
                self.tab = tab;
                self.guide_open = false;
                self.query.clear();
            }
            Detail(id) => self.detail = (previous.as_ref() != Some(&id)).then_some(id),
            Cell(cell) => {
                if drop_cell.is_none() && self.at(cell).is_some_and(|u| !self.playable(&u.api_name)) { return; }
                self.edited = true;
                for u in &mut self.units {
                    if u.board_index == Some(cell) {
                        if let Some(to) = drop_cell.filter(|&to| to != cell) {
                            u.board_index = Some(to);
                        } else {
                            u.stars = Some(if matches!(u.stars, Some(1 | 3)) { 2 } else { 3 });
                        }
                    } else if drop_cell.is_some() && u.board_index == drop_cell {
                        u.board_index = Some(cell);
                    }
                }
            }
            Add(id) => {
                if self.tab == Tab::Items {
                    if let Some(q) = &mut self.quick {
                        q.set_primary_unit(id, Some(2));
                        self.query.clear();
                    }
                    return;
                }
                if let Some(i) = self.units.iter().position(|u| u.api_name == id) {
                    if drop_cell.is_none() {
                        self.units.remove(i);
                        self.edited = true;
                    }
                    return;
                }
                if self.units.len() >= 28 {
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
                    stars: Some(2),
                    board_index,
                });
                auto_place(&mut self.units, None, self.catalog.as_ref());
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
    fn old_panel_preferences_keep_working() {
        let s: TftSettings =
            serde_json::from_str(r#"{"stageTips":false,"pinnedComp":true,"itemTiers":false}"#)
                .unwrap();
        assert_eq!(
            Tab::enabled(s).collect::<Vec<_>>(),
            [Tab::Plan, Tab::Comps, Tab::Augments, Tab::Explorer, Tab::Tools]
        );
        assert!(!s.stage_tips);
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
}
