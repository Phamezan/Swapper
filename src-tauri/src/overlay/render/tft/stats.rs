//! Native counterpart of explorerQuery.ts and explorerStats.ts.
use crate::tft::explorer::{query, Answer, Failure, Request};
use std::time::Duration;
use tokio::sync::oneshot;

#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub(super) enum View {
    #[default]
    Items,
    Builds,
    Units,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Edit {
    Pick(bool),
    Unit(String, u8),
    Stars(u8),
    Remove(usize),
    Add(Vec<String>),
    Condition(String, bool),
    Clear(usize),
    View(View),
    Undo,
    Reset,
    Retry,
}

#[derive(Clone, PartialEq)]
pub(super) struct Question {
    pub unit: String,
    pub stars: u8,
    pub items: Vec<String>,
    pub conditions: Vec<(String, bool, bool)>, // id, unit, exclude
    pub view: View,
}

impl Default for Question {
    fn default() -> Self {
        Self {
            unit: String::new(),
            stars: 2,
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
        let path = if total {
            "total".into()
        } else {
            match self.view {
                View::Items => format!("unit_items_unique/{}-1", self.unit),
                View::Builds => format!("unit_builds/{}", self.unit),
                View::Units => "units_unique".into(),
            }
        };
        let unit = format!("{}-1", self.unit);
        let mut params = vec![
            ("days".into(), "3".into()),
            (
                "rank".into(),
                "DIAMOND,MASTER,GRANDMASTER,CHALLENGER".into(),
            ),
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
    pub picker: Option<bool>,
    pub history: Vec<Question>,
    current: Option<Question>,
    pending: Option<oneshot::Receiver<Response>>,
    pub result: Option<Response>,
}

impl Explorer {
    pub fn edit(&mut self, edit: Edit) {
        self.picker = None;
        let mut q = self.question.clone();
        match edit {
            Edit::Pick(unit) => {
                self.picker = Some(unit);
                return;
            }
            Edit::Unit(unit, stars) => {
                q = Question {
                    unit,
                    stars,
                    ..Default::default()
                }
            }
            Edit::Stars(n) => q.stars = n,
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
                *self = Self::default();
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
    pub adjusted: bool,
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
        let delta = |e: &Entry| {
            if e.verdict == Verdict::Thin {
                0.
            } else {
                e.change.unwrap_or_default()
            }
        };
        rows.sort_by(|a, b| {
            a.verdict
                .cmp(&b.verdict)
                .then_with(|| delta(a).total_cmp(&delta(b)))
                .then(b.games.cmp(&a.games))
        });
        Ok(Self {
            games,
            avg,
            patch: total.patch.unwrap_or_default(),
            adjusted: total.ranks_used.is_some(),
            stale: answer.stale || total.stale,
            rows,
        })
    }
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
