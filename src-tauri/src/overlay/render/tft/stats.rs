//! Native counterpart of explorerQuery.ts and explorerStats.ts.
use crate::tft::explorer::{query, Answer, Failure, Request};
use crate::tft::model::{Comp, Source};
use std::time::Duration;
use tokio::sync::oneshot;

pub(super) const DAYS: [u8; 3] = [1, 3, 7];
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
}

pub(super) fn format_ranks_used(raw: &str) -> String {
    if let Some(rank) = Rank::ALL.into_iter().find(|r| r.param() == raw) {
        return rank.label().to_owned();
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

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Picker {
    Unit,
    Item,
    Filter,
}

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum View {
    #[default]
    Items,
    Builds,
    Units,
    Teams,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Edit {
    Pick(Picker),
    Unit(String, u8),
    Stars(u8),
    Rank(Rank),
    Days(u8),
    Remove(usize),
    Add(Vec<String>),
    Condition(String, bool),
    Clear(usize),
    ClearExclusions,
    View(View),
    Undo,
    Reset,
    Retry,
}

#[derive(Clone, PartialEq)]
pub(super) struct Question {
    pub unit: String,
    pub stars: u8,
    pub rank: Rank,
    pub days: u8,
    pub items: Vec<String>,
    pub conditions: Vec<(String, bool, bool)>, // id, unit, exclude
    pub view: View,
}

impl Default for Question {
    fn default() -> Self {
        Self {
            unit: String::new(),
            stars: 2,
            rank: Rank::DiamondPlus,
            days: 3,
            items: vec![],
            conditions: vec![],
            view: View::Items,
        }
    }
}

impl Question {
    fn copies(&self, id: &str) -> usize {
        self.items.iter().filter(|s| *s == id).count()
    }
    fn request(&self, total: bool) -> Request {
        let path = if total || self.view == View::Teams {
            "total".into()
        } else {
            match self.view {
                View::Items => format!("unit_items_unique/{}-1", self.unit),
                View::Builds => format!("unit_builds/{}", self.unit),
                View::Units => "units_unique".into(),
                View::Teams => "total".into(),
            }
        };
        let unit = format!("{}-1", self.unit);
        let mut params = vec![
            ("days".into(), self.days.to_string()),
            ("rank".into(), self.rank.param().into()),
            (
                "unit_tier_numitems_unique".into(),
                format!("{unit}_{}_3", self.stars),
            ),
        ];
        for (i, id) in self.items.iter().enumerate() {
            if !self.items[..i].contains(id) {
                params.push((
                    "unit_item_unique".into(),
                    format!("{unit}&{id}-{}", self.copies(id)),
                ));
            }
        }
        for (id, is_unit, exclude) in &self.conditions {
            if !is_unit {
                params.push((
                    "unit_item_unique".into(),
                    format!("!{unit}&{id}-{}", self.copies(id) + 1),
                ));
            } else {
                params.push((
                    "unit_unique".into(),
                    format!("{}{id}-1", if *exclude { "!" } else { "" }),
                ));
            }
        }
        Request { path, params }
    }

    fn subjects(&self, key: &str) -> Option<(Vec<String>, usize)> {
        let excluded = |id: &str| self.conditions.iter().any(|(s, _, _)| s == id);
        let key = if self.view == View::Units {
            key
        } else {
            key.split_once('&')?.1
        };
        if self.view == View::Builds {
            let mut ids: Vec<_> = key.split('|').map(str::to_owned).collect();
            if ids.len() > 3 || (ids.len() < 3 && !key.contains("ThiefsGloves")) {
                return None;
            }
            for held in &self.items {
                ids.remove(ids.iter().position(|v| v == held)?);
            }
            return (!ids.is_empty() && !ids.iter().any(|s| excluded(s))).then_some((ids, 1));
        }
        let (id, copy) = key
            .rsplit_once('-')
            .and_then(|(id, n)| Some((id, n.parse::<usize>().ok()?)))
            .unwrap_or((key, 1));
        if excluded(id)
            || if self.view == View::Units {
                copy > 1 || id == self.unit
            } else {
                copy <= self.copies(id)
            }
        {
            return None;
        }
        Some((vec![id.into()], copy))
    }
}

type Response = Result<Report, Failure>;
#[derive(Default)]
pub(super) struct Explorer {
    pub question: Question,
    pub picker: Option<Picker>,
    pub history: Vec<Question>,
    current: Option<Question>,
    pending: Option<oneshot::Receiver<Response>>,
    pub result: Option<Response>,
}

impl Explorer {
    pub fn edit(&mut self, edit: Edit) {
        let was_filter = self.picker == Some(Picker::Filter);
        self.picker = None;
        let mut q = self.question.clone();
        match edit {
            Edit::Pick(kind) => {
                if !(was_filter && kind == Picker::Filter) {
                    self.picker = Some(kind);
                }
                return;
            }
            Edit::Unit(unit, stars) => {
                q = Question {
                    unit,
                    stars,
                    rank: self.question.rank,
                    days: self.question.days,
                    ..Default::default()
                }
            }
            Edit::Stars(n) => q.stars = n,
            Edit::Rank(rank) => {
                q.rank = rank;
                if was_filter {
                    self.picker = Some(Picker::Filter);
                }
            }
            Edit::Days(days) => {
                if !DAYS.contains(&days) {
                    return;
                }
                q.days = days;
                if was_filter {
                    self.picker = Some(Picker::Filter);
                }
            }
            Edit::View(v) => {
                self.question.view = v;
                return;
            }
            Edit::Undo => {
                if let Some(old) = self.history.pop() {
                    self.question = old;
                }
                return;
            }
            Edit::Reset => {
                let (rank, days) = (self.question.rank, self.question.days);
                *self = Self::default();
                self.question.rank = rank;
                self.question.days = days;
                return;
            }
            Edit::Retry => {
                self.stop();
                return;
            }
            Edit::Clear(i) => {
                if i < q.conditions.len() {
                    q.conditions.remove(i);
                }
            }
            Edit::ClearExclusions => {
                q.conditions.retain(|(_, _, exclude)| !*exclude);
            }
            Edit::Condition(id, exclude) => {
                if q.conditions.len() < 6 {
                    q.conditions.push((id, q.view == View::Units, exclude));
                }
            }
            Edit::Remove(i) => {
                if i >= q.items.len() {
                    return;
                }
                let id = q.items.remove(i);
                q.conditions.retain(|(s, _, _)| s != &id);
            }
            Edit::Add(ids) => {
                for id in ids {
                    if q.items.len() == 3 {
                        break;
                    }
                    q.conditions.retain(|(s, _, _)| s != &id);
                    q.items.push(id);
                }
                if q.items.len() == 3 {
                    q.view = View::Units;
                }
            }
        }
        if q != self.question {
            if self.history.len() == 40 {
                self.history.remove(0);
            }
            self.history.push(std::mem::replace(&mut self.question, q));
        }
    }

    pub fn stop(&mut self) {
        self.pending = None;
        self.current = None;
        self.result = None;
    }

    pub fn sync(&mut self, active: bool, quick: Option<&Question>) -> bool {
        let question = quick.unwrap_or(&self.question);
        if !active || question.unit.is_empty() {
            self.stop();
            return false;
        }
        if self.current.as_ref() != Some(question) {
            let q = question.clone();
            self.stop();
            self.current = Some(q.clone());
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
        if let Some(rx) = &mut self.pending {
            self.result = Some(match rx.try_recv() {
                Ok(r) => r,
                Err(oneshot::error::TryRecvError::Empty) => return false,
                Err(_) => Err(Failure::Cancelled),
            });
            self.pending = None;
            return true;
        }
        false
    }
}

#[derive(PartialEq, Eq, PartialOrd, Ord, Clone, Copy, Debug)]
pub(super) enum Verdict {
    Better,
    Even,
    Worse,
    Thin,
}
pub(super) struct Entry {
    pub ids: Vec<String>,
    pub copy: usize,
    pub games: u64,
    pub avg: f64,
    pub rest: Option<f64>,
    pub change: Option<f64>,
    pub verdict: Verdict,
}
pub(super) struct Report {
    pub games: u64,
    pub avg: f64,
    pub patch: String,
    pub ranks_used: Option<String>,
    pub stale: bool,
    pub rows: Vec<Entry>,
}

fn summary(p: &[u32; 8]) -> (u64, f64, f64) {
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
    fn new(q: &Question, total: Answer, answer: Answer) -> Response {
        if total.patch != answer.patch || total.ranks_used != answer.ranks_used {
            return Err(Failure::Changed);
        }
        let counts = total.rows.first().map_or([0; 8], |r| r.places);
        let (games, avg, _) = summary(&counts);
        if q.view == View::Teams {
            return Ok(Self {
                games,
                avg,
                patch: total.patch.unwrap_or_default(),
                ranks_used: total.ranks_used,
                stale: answer.stale || total.stale,
                rows: vec![],
            });
        }
        let floor = if q.view == View::Builds {
            games.div_ceil(100).max(100)
        } else {
            100
        };
        let mut rows: Vec<_> = answer
            .rows
            .into_iter()
            .filter_map(|row| {
                let (ids, copy) = q.subjects(row.key.as_deref()?)?;
                let (n, a, v) = summary(&row.places);
                if n == 0 || games == 0 {
                    return None;
                }
                let (m, b, w) = summary(&std::array::from_fn(|i| {
                    counts[i].saturating_sub(row.places[i])
                }));
                let rest = (m >= 100).then_some(b);
                let change = rest.map(|r| a - r);
                let verdict = if n < floor {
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
                Some(Entry {
                    ids,
                    copy,
                    games: n,
                    avg: a,
                    rest,
                    change,
                    verdict,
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
            patch: total.patch.unwrap_or_default(),
            ranks_used: total.ranks_used,
            stale: answer.stale || total.stale,
            rows,
        })
    }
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
    }
}

fn source_label(source: Source) -> &'static str {
    match source {
        Source::MetaTft => "MetaTFT",
        Source::TftAcademy => "TFTAcademy",
        Source::TftHandbook => "TFT Handbook",
        Source::LaCasita => "La Casita",
    }
}

fn norm_contains(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    let clean = |s: &str| {
        s.chars()
            .filter(char::is_ascii_alphanumeric)
            .map(|c| c.to_ascii_lowercase())
            .collect::<String>()
    };
    clean(haystack).contains(&clean(needle))
}

/// Comps from the four guide sources whose final board contains `unit`.
pub(super) fn unit_teams<'a>(
    comps: &'a [Comp],
    unit: &str,
    query: &str,
    name_of: impl Fn(&'a str) -> &'a str,
) -> Vec<&'a Comp> {
    let mut rows: Vec<_> = comps
        .iter()
        .filter(|c| c.units.iter().any(|u| u.api_name == unit))
        .filter(|c| {
            query.is_empty()
                || norm_contains(&c.name, query)
                || norm_contains(source_label(c.source), query)
                || c.units
                    .iter()
                    .any(|u| norm_contains(name_of(&u.api_name), query))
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
    use crate::tft::explorer::Row;
    let path = std::env::var_os("SWX_FIXTURE")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../src/full-app/tft/explorerFixture.json")
        });
    let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let answer = |r: Request| {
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
    };
    Report::new(q, answer(q.request(true)), answer(q.request(false))).unwrap()
}

#[test]
fn matches_explorer_fixture() {
    let mut q = Question { unit: "DA_Kayle19".into(), ..Default::default() };
    let r = fixture(&q);
    let first = &r.rows[0];
    assert_eq!(first.ids, ["DA_Mosher19_Emblem"]);
    assert_eq!(first.verdict, Verdict::Better);
    assert_eq!(
        r.rows.iter().filter(|r| r.verdict == Verdict::Thin).count(),
        41
    );
    // Values from judge() in the checked-in and audited 19.1c captures.
    let (games, with, without) = match r.games {
        21684 => (258, 3.3604651163, 4.1670400448),
        21931 => (261, 3.3448275862, 4.1709736964),
        n => panic!("Update expected values for the new {n}-game capture"),
    };
    assert_eq!(first.games, games);
    assert!((first.avg - with).abs() < 1e-8);
    assert!((first.rest.unwrap() - without).abs() < 1e-8);
    assert!((first.change.unwrap() - (with - without)).abs() < 1e-8);
    q.view = View::Builds;
    let builds = fixture(&q);
    assert_eq!(builds.rows[0].ids[0], "DA_Artifact_StatikkShiv");
    assert!(builds
        .rows
        .iter()
        .filter(|r| r.verdict != Verdict::Thin)
        .all(|r| r.games >= builds.games.div_ceil(100)));
    q.items = vec!["DA_GuinsoosRageblade".into(), "DA_JeweledGauntlet".into()];
    assert!(fixture(&q).rows.iter().all(|row| row.ids.len() == 1));
    q.items.clear();
    q.view = View::Units;
    let units = fixture(&q);
    assert_eq!(units.rows[0].ids, ["DA_Sona19"]);
    assert!(!units.rows.iter().any(|r| r.ids.contains(&q.unit)));
}

#[test]
fn duplicate_items_and_exclusions() {
    let mut s = Explorer::default();
    s.edit(Edit::Unit("DA_Kayle19".into(), 2));
    s.edit(Edit::Add(vec!["A".into(), "A".into()]));
    s.edit(Edit::Condition("A".into(), true));
    let params = s.question.request(true).params;
    assert_eq!(params.len(), 5);
    assert_eq!(params[3].1, "DA_Kayle19-1&A-2");
    assert_eq!(params[4].1, "!DA_Kayle19-1&A-3");
    s.edit(Edit::View(View::Builds));
    assert!(s.question.subjects("u&A|A|A").is_none());
    assert!(s.question.subjects("u&A|B|B").is_none());
    assert_eq!(s.question.subjects("u&A|B|A").unwrap().0, ["B"]);
    s.edit(Edit::Add(vec!["B".into()]));
    assert_eq!(s.question.view, View::Units);
    s.edit(Edit::Undo);
    assert_eq!(s.question.items, ["A", "A"]);
    s.edit(Edit::Remove(0));
    assert!(s.question.conditions.is_empty());
    s.edit(Edit::Reset);
    assert!(s.question.items.is_empty());
    assert!(s.question.unit.is_empty() && s.history.is_empty());
}

#[test]
fn empty_subjects_never_start_a_request() {
    let mut s = Explorer::default();
    assert!(!s.sync(true, None));
    s.edit(Edit::Unit("unit".into(), 2));
    assert!(!s.sync(true, Some(&Question::default())));
    assert!(s.pending.is_none() && s.current.is_none());
    s.edit(Edit::Reset);
    assert!(!s.sync(true, None));
}

#[test]
fn changing_question_cancels_the_previous_receiver() {
    let mut s = Explorer::default();
    s.edit(Edit::Unit("DA_Kayle19".into(), 2));
    s.sync(true, None);
    let (sender, rx) = oneshot::channel();
    s.pending = Some(rx);
    s.edit(Edit::Stars(3));
    s.sync(true, None);
    assert!(sender.is_closed());
    s.stop();
    assert!(s.pending.is_none());
}

#[test]
fn sorts_by_place_change_without_groups_and_keeps_small_samples_last() {
    use crate::tft::explorer::Row;
    let q = Question {
        unit: "DA_Kayle19".into(),
        ..Default::default()
    };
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
    // Even (small sample above 100 with better point delta than Better? No, here we test
    // Better -> Even -> Worse ordered strictly by `change`, followed by Thin by games desc.)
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
    // Non-thin rows are strictly non-decreasing in change.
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
    s.edit(Edit::Unit("DA_Kayle19".into(), 2));
    s.edit(Edit::Rank(Rank::MasterPlus));
    s.edit(Edit::Days(7));
    let params = s.question.request(true).params;
    assert_eq!(params[0], ("days".into(), "7".into()));
    assert_eq!(params[1], ("rank".into(), "MASTER,GRANDMASTER,CHALLENGER".into()));

    // Invalid days value is ignored.
    s.edit(Edit::Days(99));
    assert_eq!(s.question.days, 7);

    // Session remembers rank & days across unit changes and Reset.
    s.edit(Edit::Unit("DA_Vi19".into(), 2));
    assert_eq!((s.question.rank, s.question.days), (Rank::MasterPlus, 7));
    s.edit(Edit::Reset);
    assert_eq!((s.question.rank, s.question.days), (Rank::MasterPlus, 7));

    // Changing rank or days cancels in-flight requests.
    s.edit(Edit::Unit("DA_Kayle19".into(), 2));
    s.sync(true, None);
    let (sender, rx) = oneshot::channel();
    s.pending = Some(rx);
    s.edit(Edit::Days(1));
    s.sync(true, None);
    assert!(sender.is_closed());
    s.stop();

    // `ranks_used` formatting recognizes standard brackets and arbitrary lists.
    assert_eq!(format_ranks_used(Rank::GoldPlus.param()), "Gold+");
    assert_eq!(format_ranks_used("MASTER,CHALLENGER"), "Master, Challenger");
}

#[test]
fn clear_exclusions_supports_undo_and_preserves_inclusions() {
    let mut s = Explorer::default();
    s.edit(Edit::Unit("DA_Kayle19".into(), 2));
    s.edit(Edit::View(View::Units));
    s.edit(Edit::Condition("DA_Sona19".into(), false));
    s.edit(Edit::View(View::Items));
    s.edit(Edit::Condition("A".into(), true));
    s.edit(Edit::Condition("B".into(), true));
    assert_eq!(s.question.conditions.len(), 3);
    s.edit(Edit::ClearExclusions);
    assert_eq!(s.question.conditions, vec![("DA_Sona19".into(), true, false)]);
    s.edit(Edit::Undo);
    assert_eq!(s.question.conditions.len(), 3);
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
        early_units: vec![],
        carousel: vec![],
        alt_builds: vec![],
        variant_group: None,
        variant_order: None,
    };
    let comps = vec![
        comp("1", "Kayle Reroll", Some("A"), Source::LaCasita, &["DA_Kayle19", "DA_Vi19"]),
        comp("2", "Lucky Kayle", Some("S"), Source::TftAcademy, &["DA_Kayle19", "DA_Sona19"]),
        comp("3", "Fast 9", Some("S+"), Source::MetaTft, &["DA_Vi19"]),
        comp("4", "Kayle Flex", Some("S"), Source::MetaTft, &["DA_Kayle19"]),
    ];
    let found = unit_teams(&comps, "DA_Kayle19", "", |id| id);
    let ids: Vec<_> = found.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["2", "4", "1"]);
    let searched = unit_teams(&comps, "DA_Kayle19", "metatft", |id| id);
    assert_eq!(searched.len(), 1);
    assert_eq!(searched[0].id, "4");

    let q = Question {
        unit: "DA_Kayle19".into(),
        view: View::Teams,
        ..Default::default()
    };
    assert_eq!(q.request(false).path, "total");
}
