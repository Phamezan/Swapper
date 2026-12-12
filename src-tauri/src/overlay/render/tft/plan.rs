use crate::overlay::TftSettings;
use crate::tft::{auto_place, model::*};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum Tab {
    #[default]
    Plan,
    Guide,
    Augments,
    Items,
    Tips,
}

impl Tab {
    pub fn enabled(s: TftSettings) -> impl Iterator<Item = Self> {
        [
            (Self::Plan, s.team_planner),
            (Self::Guide, s.pinned_comp),
            (Self::Augments, s.augment_tiers),
            (Self::Items, s.item_tiers),
            (Self::Tips, s.stage_tips),
        ]
        .into_iter()
        .filter_map(|(tab, on)| on.then_some(tab))
    }
    pub fn title(self) -> &'static str {
        match self {
            Self::Plan => "Planner",
            Self::Guide => "Guide",
            Self::Augments => "Augments",
            Self::Items => "Items",
            Self::Tips => "Stage tips",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Action {
    Open(Tab),
    Fold,
    Grid,
    Clear,
    Search,
    Sort(usize),
    Add(String),
    Cell(u8),
    Done(u8),
    Page(i32),
    Tier(Option<String>),
    Detail(String),
    Restore,
}

#[derive(Default)]
pub(super) struct Panel {
    pub settings: TftSettings,
    pub tab: Tab,
    pub folded: bool,
    pub compact: bool,
    pub search: bool,
    pub search_failed: bool,
    pub query: String,
    pub sort: usize,
    pub tier: Option<String>,
    pub page: usize,
    pub units: Vec<Unit>,
    pub done: BTreeSet<String>,
    pub pin: Option<String>,
    pub guide: Option<Comp>,
    pub catalog: Option<Catalog>,
    pub augments: Vec<AugmentRating>,
    pub items: Vec<ItemTier>,
    pub icons: BTreeMap<String, image::RgbaImage>,
    pub detail: Option<String>,
    pub loaded: bool,
    pub edited: bool,
}

impl Panel {
    pub fn configure(&mut self, settings: TftSettings) {
        self.settings = settings;
        if !Tab::enabled(settings).any(|t| t == self.tab) {
            self.tab = Tab::enabled(settings).next().unwrap_or_default();
            self.page = 0;
            self.query.clear();
        }
        self.search = false;
    }

    pub fn restore(&mut self) {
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
        self.done.clear();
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
        self.detail = None;
        if right {
            if let Cell(i) | Done(i) = action {
                if let Some(id) = self.at(i).map(|u| u.api_name.clone()) {
                    self.done.remove(&id);
                    self.units.retain(|u| u.board_index != Some(i));
                    self.edited = true;
                }
            }
            return;
        }
        match action {
            Fold => self.folded = !self.folded,
            Grid => self.compact = !self.compact,
            Clear => {
                self.units.clear();
                self.done.clear();
                self.edited = true;
            }
            Restore => self.restore(),
            Search => self.search = true,
            Sort(i) => {
                self.sort = i;
                self.page = 0;
            }
            Tier(tier) => {
                self.tier = tier;
                self.page = 0;
            }
            Open(tab) => {
                self.tier = None;
                self.folded = false;
                self.tab = tab;
                self.page = 0;
                self.query.clear();
            }
            Page(step) => self.page = self.page.saturating_add_signed(step as isize),
            Detail(id) => self.detail = Some(id),
            Done(cell) => {
                if let Some(id) = self.at(cell).map(|u| u.api_name.clone()) {
                    if !self.done.remove(&id) {
                        self.done.insert(id);
                    }
                }
            }
            Cell(cell) => {
                self.edited = true;
                for u in &mut self.units {
                    if u.board_index == Some(cell) {
                        if let Some(to) = drop_cell.filter(|&to| to != cell) {
                            u.board_index = Some(to);
                        } else {
                            u.stars = Some(if u.stars == Some(3) { 2 } else { 3 });
                            self.done.remove(&u.api_name);
                        }
                    } else if drop_cell.is_some() && u.board_index == drop_cell {
                        u.board_index = Some(cell);
                    }
                }
            }
            Add(id) => {
                if self.units.len() >= 28 || self.units.iter().any(|u| u.api_name == id) {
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

#[cfg(test)]
mod tests {
    use super::*;
    use Action::*;
    #[test]
    fn edit_without_losing_positions_or_targets() {
        let mut p = Panel::default();
        p.act(Add("a".into()), Some(0), false);
        p.act(Add("b".into()), Some(4), false);
        p.act(Add("b".into()), None, false);
        assert_eq!(p.units.len(), 2);
        p.act(Cell(0), Some(4), false);
        assert_eq!(p.at(0).unwrap().api_name, "b");
        p.act(Done(4), None, false);
        assert!(p.done.contains("a"));
        p.act(Cell(4), None, false);
        assert_eq!(p.at(4).unwrap().stars, Some(3));
        assert!(p.done.is_empty());
        p.act(Cell(4), None, true);
        assert!(p.at(4).is_none());
        p.act(Clear, None, false);
        assert!(p.units.is_empty());
    }
}
