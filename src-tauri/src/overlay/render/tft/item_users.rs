//! Item holders for the hover card's Top users row and the item page.
//! Shares the Stats explorer's Holders request and cached answer.
use super::plan::{Action, Panel, Tab};
use super::stats::{self, Question, View, THIN_FLOOR};
use crate::tft::explorer::{query, Answer, Failure};
use crate::tft::model::Catalog;
use std::time::Duration;
use tokio::sync::oneshot;

pub(super) const CARD_USERS: usize = 5;
pub(super) const CARD_SECTION_H: i32 = 72;
const HOVER_REST: Duration = Duration::from_millis(300);

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub(super) enum Column {
    #[default]
    Games,
    Avg,
}

impl Column {
    fn default_ascending(self) -> bool {
        matches!(self, Column::Avg)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) struct UserSort {
    pub column: Column,
    pub ascending: bool,
}

impl Default for UserSort {
    fn default() -> Self {
        Self { column: Column::Games, ascending: false }
    }
}

impl UserSort {
    pub fn toggle(&mut self, column: Column) {
        if self.column == column {
            self.ascending = !self.ascending;
        } else {
            self.column = column;
            self.ascending = column.default_ascending();
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(super) struct UserRow {
    pub id: String,
    pub games: u64,
    pub avg: f64,
    pub thin: bool,
}

#[derive(Clone, Copy)]
pub(super) enum HoverView<'a> {
    Loading,
    Loaded(&'a [UserRow]),
}

#[derive(Default)]
pub(super) struct HoverUsers {
    pub item: Option<String>,
    pub rows: Vec<UserRow>,
    pub loading: bool,
    pending: Option<(String, Question, oneshot::Receiver<Result<Answer, Failure>>)>,
}

pub(super) struct PageUsers {
    pub item: String,
    pub rows: Vec<UserRow>,
    pub loading: bool,
    pub failed: bool,
    pub stale: bool,
    pub sort: UserSort,
    pub list_offset: usize,
    pub needs_fetch: bool,
    pending: Option<(String, oneshot::Receiver<Result<Answer, Failure>>)>,
}

impl PageUsers {
    fn new(item: String, list_offset: usize) -> Self {
        Self {
            item,
            rows: vec![],
            loading: true,
            failed: false,
            stale: false,
            sort: UserSort::default(),
            list_offset,
            needs_fetch: true,
            pending: None,
        }
    }
}

#[derive(Default)]
pub(super) struct ItemUsers {
    pub hover: HoverUsers,
    pub page: Option<PageUsers>,
}

pub(super) fn item_question(item: &str) -> Question {
    Question {
        board_items: vec![item.to_owned()],
        view: View::Holders,
        ..Default::default()
    }
}

pub(super) fn is_item_with_users(id: &str, catalog: &Catalog) -> bool {
    catalog.assets.items.contains_key(id)
        && crate::tft::items::item_family(id, catalog) != Some(crate::tft::items::ItemFamily::Components)
}

pub(super) fn parse_users(q: &Question, answer: &Answer, catalog: &Catalog) -> Vec<UserRow> {
    answer
        .rows
        .iter()
        .filter_map(|row| {
            let key = row.key.as_deref()?;
            let (ids, _) = q.subjects(key)?;
            let id = ids.first()?;
            if !catalog.shop_champion(id) {
                return None;
            }
            let (games, avg, _) = stats::summary(&row.places);
            if games == 0 {
                return None;
            }
            Some(UserRow {
                id: id.clone(),
                games,
                avg,
                thin: games < THIN_FLOOR,
            })
        })
        .collect()
}

fn by_games(a: &UserRow, b: &UserRow) -> std::cmp::Ordering {
    stats::games_tie(
        a.games,
        a.avg,
        std::slice::from_ref(&a.id),
        b.games,
        b.avg,
        std::slice::from_ref(&b.id),
    )
}

/// The card's five most-held units, by games. Thin units still count.
pub(super) fn top_users(rows: &mut Vec<UserRow>) {
    rows.sort_by(by_games);
    rows.truncate(CARD_USERS);
}

/// The page's order: thin units always last, whichever column and direction.
pub(super) fn sorted_users(rows: &[UserRow], sort: UserSort) -> Vec<&UserRow> {
    let mut list: Vec<_> = rows.iter().collect();
    list.sort_by(|a, b| {
        a.thin.cmp(&b.thin).then_with(|| {
            let primary = match sort.column {
                Column::Games => {
                    if sort.ascending { a.games.cmp(&b.games) } else { b.games.cmp(&a.games) }
                }
                Column::Avg => {
                    if sort.ascending { a.avg.total_cmp(&b.avg) } else { b.avg.total_cmp(&a.avg) }
                }
            };
            primary.then_with(|| by_games(a, b))
        })
    });
    list
}

fn spawn_hover(item: String) -> (String, Question, oneshot::Receiver<Result<Answer, Failure>>) {
    let q = item_question(&item);
    let task = q.clone();
    let (mut tx, rx) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            biased;
            _ = tx.closed() => (),
            result = async {
                tokio::time::sleep(HOVER_REST).await;
                query(task.request(false)).await
            } => { let _ = tx.send(result); }
        }
    });
    (item, q, rx)
}

fn spawn_page(item: String) -> (String, oneshot::Receiver<Result<Answer, Failure>>) {
    let q = item_question(&item);
    let (mut tx, rx) = oneshot::channel();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            biased;
            _ = tx.closed() => (),
            result = query(q.request(false)) => { let _ = tx.send(result); }
        }
    });
    (item, rx)
}

impl ItemUsers {
    pub fn hover_view<'a>(&'a self, item: &str) -> Option<HoverView<'a>> {
        if self.hover.item.as_deref() != Some(item) {
            return None;
        }
        if self.hover.loading {
            return Some(HoverView::Loading);
        }
        (!self.hover.rows.is_empty()).then_some(HoverView::Loaded(&self.hover.rows))
    }

    fn apply_hover_answer(
        &mut self,
        item: &str,
        q: &Question,
        result: Result<Answer, Failure>,
        catalog: Option<&Catalog>,
    ) -> bool {
        if self.hover.item.as_deref() != Some(item) {
            return false;
        }
        self.hover.loading = false;
        self.hover.rows.clear();
        if let Ok(answer) = result {
            let rows = catalog.map_or_else(Vec::new, |c| parse_users(q, &answer, c));
            let mut rows = rows;
            top_users(&mut rows);
            self.hover.rows = rows;
        }
        true
    }

    fn sync_hover(&mut self, hover: Option<&str>, catalog: Option<&Catalog>) -> bool {
        let mut changed = false;
        let eligible = hover.filter(|id| catalog.is_some_and(|c| is_item_with_users(id, c)));
        if self.hover.item.as_deref() != eligible {
            self.hover.item = eligible.map(str::to_owned);
            self.hover.rows.clear();
            self.hover.loading = eligible.is_some();
            self.hover.pending = None;
            if let Some(id) = eligible {
                self.hover.pending = Some(spawn_hover(id.to_owned()));
            }
            changed = true;
        }
        if let Some((item, q, mut rx)) = self.hover.pending.take() {
            match rx.try_recv() {
                Ok(result) => {
                    changed |= self.apply_hover_answer(&item, &q, result, catalog);
                }
                Err(oneshot::error::TryRecvError::Empty) => {
                    self.hover.pending = Some((item, q, rx));
                }
                Err(oneshot::error::TryRecvError::Closed) => {
                    if self.hover.item.as_deref() == Some(item.as_str()) {
                        self.hover.loading = false;
                    }
                    changed = true;
                }
            }
        }
        changed
    }

    fn apply_page_answer(
        page: &mut PageUsers,
        item: &str,
        result: Result<Answer, Failure>,
        catalog: Option<&Catalog>,
    ) -> bool {
        if page.item != item {
            return false;
        }
        page.loading = false;
        page.failed = false;
        page.rows.clear();
        match result {
            Ok(answer) => {
                page.stale = answer.stale;
                let q = item_question(item);
                page.rows = catalog.map_or_else(Vec::new, |c| parse_users(&q, &answer, c));
            }
            Err(_) => {
                page.failed = true;
                page.stale = false;
            }
        }
        true
    }

    fn sync_page(&mut self, catalog: Option<&Catalog>) -> bool {
        let Some(mut page) = self.page.take() else {
            return false;
        };
        let mut changed = false;
        if page.needs_fetch {
            page.needs_fetch = false;
            let item = page.item.clone();
            page.pending = Some(spawn_page(item));
        }
        if let Some((item, mut rx)) = page.pending.take() {
            match rx.try_recv() {
                Ok(result) => {
                    changed |= Self::apply_page_answer(&mut page, &item, result, catalog);
                }
                Err(oneshot::error::TryRecvError::Empty) => {
                    page.pending = Some((item, rx));
                }
                Err(oneshot::error::TryRecvError::Closed) => {
                    if page.item == item {
                        page.loading = false;
                        page.failed = true;
                    }
                    changed = true;
                }
            }
        }
        self.page = Some(page);
        changed
    }

    pub fn sync(&mut self, hover: Option<&str>, catalog: Option<&Catalog>) -> bool {
        let hovered = self.sync_hover(hover, catalog);
        let page = self.sync_page(catalog);
        hovered | page
    }

    pub fn stop_hover(&mut self) {
        self.hover = HoverUsers::default();
    }
}

impl Panel {
    pub fn item_page_open(&self) -> bool {
        self.item_users.page.is_some()
    }

    pub fn item_page_for(&self, id: &str) -> bool {
        self.tab == Tab::Items
            && self.item_list
            && self.catalog.as_ref().is_some_and(|c| c.assets.items.contains_key(id))
    }

    pub fn sync_item_hover(&mut self, hover: Option<&Action>) -> bool {
        let hovered = (!self.folded && !self.minimized && self.tab == Tab::Items && !self.item_page_open())
            .then(|| match hover {
                Some(Action::Detail(id)) => Some(id.clone()),
                _ => None,
            })
            .flatten();
        let catalog = self.catalog.as_ref();
        self.item_users.sync(hovered.as_deref(), catalog)
    }

    pub fn open_item_page(&mut self, item: String) {
        let list_offset = self.offsets[Tab::Items as usize];
        self.offsets[Tab::Items as usize] = 0;
        self.item_users.page = Some(PageUsers::new(item, list_offset));
    }

    pub fn close_item_page(&mut self) {
        if let Some(page) = self.item_users.page.take() {
            self.offsets[Tab::Items as usize] = page.list_offset;
        }
    }

    pub fn sort_item_users(&mut self, column: Column) {
        if let Some(page) = &mut self.item_users.page {
            page.sort.toggle(column);
        }
    }

    pub fn retry_item_users(&mut self) {
        if let Some(page) = &mut self.item_users.page {
            if !page.loading {
                page.loading = true;
                page.failed = false;
                page.stale = false;
                page.rows.clear();
                page.needs_fetch = true;
            }
        }
    }
}

#[cfg(test)]
pub(super) fn fixture_answer() -> Answer {
    let data: serde_json::Value = serde_json::from_str(include_str!("item_users_fixture.json")).unwrap();
    let rows = data["data"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| {
            let key = row["unit_items_unique"].as_str().map(str::to_owned);
            let places: Vec<u32> = row["placement_count"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| u32::try_from(v.as_u64().unwrap()).unwrap())
                .collect();
            crate::tft::explorer::Row {
                key,
                places: places.try_into().unwrap(),
            }
        })
        .collect();
    Answer {
        rows,
        patch: data["resolved_patch"]["patch"].as_str().map(str::to_owned),
        ranks_used: None,
        fetched_at: 0,
        stale: false,
    }
}

#[cfg(test)]
pub(super) fn fixture_rows(item: &str, catalog: &Catalog) -> Vec<UserRow> {
    let q = item_question(item);
    parse_users(&q, &fixture_answer(), catalog)
}

#[cfg(test)]
impl ItemUsers {
    pub(super) fn set_hover(&mut self, item: Option<&str>, loading: bool, rows: Vec<UserRow>) {
        self.hover.item = item.map(str::to_owned);
        self.hover.loading = loading;
        self.hover.rows = rows;
        self.hover.pending = None;
    }

    pub(super) fn set_page(&mut self, rows: Vec<UserRow>, loading: bool, failed: bool) {
        if let Some(page) = &mut self.page {
            page.rows = rows;
            page.loading = loading;
            page.failed = failed;
            page.stale = false;
            page.needs_fetch = false;
            page.pending = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tft::model::Catalog;
    use serde_json::json;

    const SMALL_FIXTURE: &str = r#"{"data":[
        {"unit_items_unique":null,"placement_count":[495141,495564,496177,496625,496743,496986,497208,497346]},
        {"unit_items_unique":"DA_Qiyana19-1&DA_HandOfJusticeRadiant-1","placement_count":[1813,1674,1222,949,808,592,512,441]},
        {"unit_items_unique":"DA_Graves19-1&DA_HandOfJusticeRadiant-1","placement_count":[344,438,431,388,314,335,281,301]},
        {"unit_items_unique":"DA_Graves19-2&DA_HandOfJusticeRadiant-1","placement_count":[0,0,0,1,0,0,0,0]},
        {"unit_items_unique":"DA_Jax19-1&DA_HandOfJusticeRadiant-1","placement_count":[332,279,279,260,282,320,295,298]},
        {"unit_items_unique":"DA_Viego19-1&DA_HandOfJusticeRadiant-1","placement_count":[225,216,177,181,208,157,178,150]},
        {"unit_items_unique":"DA_Akali_TrueDamage19-1&DA_HandOfJusticeRadiant-1","placement_count":[514,231,121,99,69,51,60,72]},
        {"unit_items_unique":"DA_Akali_TrueDamage19-2&DA_HandOfJusticeRadiant-1","placement_count":[10,0,0,0,0,0,0,0]},
        {"unit_items_unique":"DA_Mordekaiser19-1&DA_HandOfJusticeRadiant-1","placement_count":[96,136,154,156,165,142,154,97]},
        {"unit_items_unique":"DA_Thin19-1&DA_HandOfJusticeRadiant-1","placement_count":[30,0,0,0,0,0,0,0]},
        {"unit_items_unique":"DA_NotShop19-1&DA_HandOfJusticeRadiant-1","placement_count":[900,100,100,100,100,100,100,100]}
    ]}"#;

    fn catalog() -> Catalog {
        let shop = ["DA_Qiyana19", "DA_Graves19", "DA_Jax19", "DA_Viego19", "DA_Akali_TrueDamage19", "DA_Mordekaiser19", "DA_Thin19"];
        let mut champions = serde_json::Map::new();
        let mut costs = serde_json::Map::new();
        let mut traits = serde_json::Map::new();
        for id in shop.iter().chain(["DA_NotShop19"].iter()) {
            champions.insert((*id).into(), json!({"name": id}));
            costs.insert((*id).into(), json!(if *id == "DA_NotShop19" { 0 } else { 3 }));
            traits.insert((*id).into(), json!({"DA_Trait19": 1}));
        }
        serde_json::from_value(json!({
            "assets": {
                "set": 19,
                "champions": champions,
                "items": {"DA_HandOfJusticeRadiant": {"name": "Radiant Hand of Justice"}},
                "traits": {"DA_Trait19": {"name": "Trait"}},
                "augments": {},
                "wisps": {},
                "champion_costs": costs
            },
            "champion_traits": traits,
            "trait_breakpoints": {},
            "item_traits": {},
            "augment_tiers": {},
            "legends": []
        }))
        .unwrap()
    }

    fn small_answer() -> Answer {
        let data: serde_json::Value = serde_json::from_str(SMALL_FIXTURE).unwrap();
        let rows = data["data"].as_array().unwrap().iter().map(|row| {
            let key = row["unit_items_unique"].as_str().map(str::to_owned);
            let places: Vec<u32> = row["placement_count"].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as u32).collect();
            crate::tft::explorer::Row { key, places: places.try_into().unwrap() }
        }).collect();
        Answer { rows, patch: Some("19.2".into()), ranks_used: None, fetched_at: 0, stale: false }
    }

    #[test]
    fn request_matches_the_stats_explorers_holders_question() {
        let q = item_question("DA_HandOfJusticeRadiant");
        assert_eq!(q.view, View::Holders);
        assert_eq!(q.board_items, ["DA_HandOfJusticeRadiant"]);
        assert_eq!(q.rank, stats::Rank::DiamondPlus);
        assert_eq!(q.days, 3);
        let req = q.request(false);
        assert_eq!(req.path, "item_units_unique/DA_HandOfJusticeRadiant-1");
        assert!(req.params.contains(&("item_unique".into(), "DA_HandOfJusticeRadiant-1".into())));
        assert!(req.params.contains(&("days".into(), "3".into())));
        assert!(req.params.contains(&("rank".into(), stats::Rank::DiamondPlus.param().into())));
    }

    #[test]
    fn parses_one_copy_shop_champions_and_ranks_by_games() {
        let catalog = catalog();
        let q = item_question("DA_HandOfJusticeRadiant");
        let mut rows = parse_users(&q, &small_answer(), &catalog);
        assert!(rows.iter().all(|r| !r.id.ends_with("-2")));
        assert!(rows.iter().all(|r| r.id != "DA_NotShop19"));
        assert_eq!(rows.iter().find(|r| r.id == "DA_Thin19").unwrap().thin, true);
        top_users(&mut rows);
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["DA_Qiyana19", "DA_Graves19", "DA_Jax19", "DA_Viego19", "DA_Akali_TrueDamage19"]);
        assert_eq!(rows[0].games, 8011);
        assert_eq!(rows[1].games, 2832);
        assert_eq!(rows[2].games, 2345);
        assert_eq!(rows[3].games, 1492);
        assert_eq!(rows[4].games, 1217);
        let qiyana = &rows[0];
        assert!((qiyana.avg - (1813. + 2.*1674. + 3.*1222. + 4.*949. + 5.*808. + 6.*592. + 7.*512. + 8.*441.) / 8011.).abs() < 1e-9);
    }

    #[test]
    fn full_fixture_top_five_match_the_saved_answer() {
        let catalog = catalog();
        let mut rows = fixture_rows("DA_HandOfJusticeRadiant", &catalog);
        top_users(&mut rows);
        let ids: Vec<_> = rows.iter().map(|r| r.id.as_str()).collect();
        assert_eq!(ids, ["DA_Qiyana19", "DA_Graves19", "DA_Jax19", "DA_Viego19", "DA_Akali_TrueDamage19"]);
        assert_eq!(rows[4].id, "DA_Akali_TrueDamage19");
        assert_eq!(rows[4].games, 1217);
    }

    #[test]
    fn thin_units_stay_last_in_both_sorts_and_directions() {
        let rows = vec![
            UserRow { id: "thin-big".into(), games: 80, avg: 1.5, thin: true },
            UserRow { id: "good".into(), games: 500, avg: 4.0, thin: false },
            UserRow { id: "bad".into(), games: 120, avg: 5.0, thin: false },
            UserRow { id: "thin-small".into(), games: 20, avg: 6.0, thin: true },
        ];
        for column in [Column::Games, Column::Avg] {
            for ascending in [true, false] {
                let order = sorted_users(&rows, UserSort { column, ascending });
                let ids: Vec<_> = order.iter().map(|r| r.id.as_str()).collect();
                assert_eq!(&ids[..2].iter().all(|id| *id == "good" || *id == "bad"), &true);
                assert_eq!(&ids[2..].iter().all(|id| id.starts_with("thin")), &true, "{column:?} {ascending}");
            }
        }
        let games_asc = sorted_users(&rows, UserSort { column: Column::Games, ascending: true });
        assert_eq!(games_asc.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["bad", "good", "thin-small", "thin-big"]);
        let games_desc = sorted_users(&rows, UserSort { column: Column::Games, ascending: false });
        assert_eq!(games_desc.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["good", "bad", "thin-big", "thin-small"]);
        let avg_asc = sorted_users(&rows, UserSort { column: Column::Avg, ascending: true });
        assert_eq!(avg_asc.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["good", "bad", "thin-big", "thin-small"]);
        let avg_desc = sorted_users(&rows, UserSort { column: Column::Avg, ascending: false });
        assert_eq!(avg_desc.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["bad", "good", "thin-small", "thin-big"]);
        let mut sort = UserSort::default();
        assert_eq!((sort.column, sort.ascending), (Column::Games, false));
        sort.toggle(Column::Games);
        assert_eq!((sort.column, sort.ascending), (Column::Games, true));
        sort.toggle(Column::Avg);
        assert_eq!((sort.column, sort.ascending), (Column::Avg, true));
        sort.toggle(Column::Avg);
        assert_eq!((sort.column, sort.ascending), (Column::Avg, false));
    }

    #[test]
    fn an_answer_for_the_old_item_is_ignored_after_hovering_another() {
        let catalog = catalog();
        let mut users = ItemUsers::default();
        let (tx_a, rx_a) = oneshot::channel();
        users.hover.item = Some("DA_HandOfJusticeRadiant".into());
        users.hover.loading = true;
        users.hover.pending = Some((
            "DA_HandOfJusticeRadiant".into(),
            item_question("DA_HandOfJusticeRadiant"),
            rx_a,
        ));
        users.set_hover(Some("DA_SecondItem"), true, vec![]);
        assert!(tx_a.is_closed());
        let _ = tx_a;
        let q = item_question("DA_HandOfJusticeRadiant");
        assert!(!users.apply_hover_answer(
            "DA_HandOfJusticeRadiant",
            &q,
            Ok(small_answer()),
            Some(&catalog),
        ));
        assert!(users.hover.rows.is_empty());
        assert_eq!(users.hover.item.as_deref(), Some("DA_SecondItem"));
        assert!(matches!(users.hover_view("DA_HandOfJusticeRadiant"), None));
    }

    #[test]
    fn card_section_states_hide_without_users() {
        let users = ItemUsers::default();
        assert!(users.hover_view("DA_HandOfJusticeRadiant").is_none());
        let mut users = ItemUsers::default();
        users.set_hover(Some("DA_HandOfJusticeRadiant"), true, vec![]);
        assert!(matches!(users.hover_view("DA_HandOfJusticeRadiant"), Some(HoverView::Loading)));
        users.set_hover(Some("DA_HandOfJusticeRadiant"), false, vec![]);
        assert!(users.hover_view("DA_HandOfJusticeRadiant").is_none());
        assert!(users.hover_view("DA_OtherItem").is_none());
    }

    #[test]
    fn components_never_request_or_show_users() {
        let mut catalog = catalog();
        catalog.assets.items.insert(
            "DA_Component_BFSword".into(),
            serde_json::from_value(json!({"name": "B. F. Sword"})).unwrap(),
        );
        assert!(!is_item_with_users("DA_Component_BFSword", &catalog));
        assert!(is_item_with_users("DA_HandOfJusticeRadiant", &catalog));
        let mut users = ItemUsers::default();
        assert!(!users.sync(Some("DA_Component_BFSword"), Some(&catalog)));
        assert!(users.hover.item.is_none());
    }

    fn tier_list_panel() -> Panel {
        let mut p = Panel::default();
        p.catalog = Some(catalog());
        p.act(Action::Open(Tab::Items), None, false);
        p.act(Action::Recipes(false), None, false);
        p
    }

    #[test]
    fn item_page_back_keeps_scroll_query_and_filters() {
        let mut p = tier_list_panel();
        p.query = "hand".into();
        p.tier = Some("S".into());
        p.kind = Some(3);
        p.offsets[Tab::Items as usize] = 7;
        p.act(Action::Detail("DA_HandOfJusticeRadiant".into()), None, false);
        assert!(p.item_page_open());
        assert_eq!(p.offsets[Tab::Items as usize], 0);
        assert_eq!((p.query.as_str(), p.tier.as_deref(), p.kind), ("hand", Some("S"), Some(3)));
        p.offsets[Tab::Items as usize] = 2;
        p.act(Action::SortUsers(Column::Avg), None, false);
        assert_eq!(p.item_users.page.as_ref().unwrap().sort, UserSort { column: Column::Avg, ascending: true });
        p.act(Action::ItemPage, None, false);
        assert!(!p.item_page_open());
        assert_eq!(p.offsets[Tab::Items as usize], 7);
        assert_eq!((p.query.as_str(), p.tier.as_deref(), p.kind), ("hand", Some("S"), Some(3)));
    }

    #[test]
    fn item_page_closes_on_tab_switch_recipes_and_close() {
        for action in [
            Action::Open(Tab::Augments),
            Action::Recipes(true),
            Action::Fold,
            Action::ToggleMini,
        ] {
            let mut p = tier_list_panel();
            p.offsets[Tab::Items as usize] = 5;
            p.act(Action::Detail("DA_HandOfJusticeRadiant".into()), None, false);
            assert!(p.item_page_open());
            p.act(action.clone(), None, false);
            assert!(!p.item_page_open(), "{action:?}");
            if !matches!(action, Action::Recipes(_)) {
                assert_eq!(p.offsets[Tab::Items as usize], 5, "{action:?}");
            } else {
                assert_eq!(p.offsets[Tab::Items as usize], 0);
            }
        }
    }

    #[test]
    fn augment_detail_clicks_keep_their_old_selection_behaviour() {
        let mut c = catalog();
        c.assets.augments.insert(
            "aug-a".into(),
            serde_json::from_value(json!({"name": "Aim High"})).unwrap(),
        );
        let mut p = Panel::default();
        p.catalog = Some(c);
        p.act(Action::Open(Tab::Augments), None, false);
        p.act(Action::Detail("aug-a".into()), None, false);
        assert_eq!(p.detail.as_deref(), Some("aug-a"));
        assert!(!p.item_page_open());
        p.act(Action::Detail("aug-a".into()), None, false);
        assert!(p.detail.is_none());
        assert!(!p.item_page_open());
    }

    #[test]
    fn retry_asks_again_from_the_failed_state() {
        let mut p = tier_list_panel();
        p.act(Action::Detail("DA_HandOfJusticeRadiant".into()), None, false);
        p.item_users.set_page(vec![], false, true);
        p.act(Action::ItemUsersRetry, None, false);
        let page = p.item_users.page.as_ref().unwrap();
        assert!(page.loading && !page.failed && page.needs_fetch);
        assert!(page.rows.is_empty());
    }

    #[test]
    fn blur_cancels_hover_and_reentry_starts_a_fresh_dwell() {
        let catalog = catalog();
        let item = "DA_HandOfJusticeRadiant";
        let mut p = tier_list_panel();
        let (tx, rx) = oneshot::channel();
        p.item_users.hover.item = Some(item.into());
        p.item_users.hover.loading = true;
        p.item_users.hover.pending = Some((item.into(), item_question(item), rx));
        p.item_users.stop_hover();
        assert!(tx.is_closed());
        assert!(p.item_users.hover.item.is_none());
        assert!(!p.item_users.hover.loading);
        assert!(p.item_users.hover.pending.is_none());
        let q = item_question(item);
        assert!(!p.item_users.apply_hover_answer(item, &q, Ok(small_answer()), Some(&catalog)));
        assert!(p.item_users.hover.rows.is_empty());
        assert!(p.sync_item_hover(Some(&Action::Detail(item.into()))));
        assert!(p.item_users.hover.loading);
        assert!(p.item_users.hover.pending.is_some());
        p.item_users.stop_hover();
        assert!(p.item_users.hover.pending.is_none());
    }

    #[test]
    fn item_page_carries_the_answer_stale_flag() {
        let catalog = catalog();
        let item = "DA_HandOfJusticeRadiant";
        let mut p = tier_list_panel();
        p.act(Action::Detail(item.into()), None, false);
        let mut answer = small_answer();
        answer.stale = true;
        let page = p.item_users.page.as_mut().unwrap();
        assert!(ItemUsers::apply_page_answer(page, item, Ok(answer), Some(&catalog)));
        assert!(page.stale);
        assert!(p.item_users.hover_view(item).is_none());
    }
}
