//! Reference data exported by scripts/build-tft-overlay-tools.mjs.
use serde::Deserialize;
use std::{collections::BTreeSet, sync::LazyLock};

pub(super) static DATA: LazyLock<Tables> = LazyLock::new(|| {
    serde_json::from_str(include_str!("tools.json")).expect("generated overlay tables")
});

#[derive(Deserialize)]
pub(super) struct Tables {
    pub sheets: Vec<Sheet>,
    pub odds: Vec<Odds>,
    pub pools: Vec<Pool>,
    pub levels: Vec<Level>,
    pub xp: Vec<[usize; 3]>,
    pub damage: Vec<usize>,
    pub survivor: usize,
    pub art: std::collections::BTreeMap<String, String>,
}
#[derive(Deserialize)]
pub(super) struct Odds {
    pub tier: String,
    pub percent: u8,
    #[serde(default)]
    pub next: Vec<Odds>,
}
#[derive(Deserialize)]
pub(super) struct Sheet {
    pub id: String,
    pub category: String,
    pub title: String,
    pub tier: Option<u8>,
    pub sources: String,
    pub image: Option<String>,
    pub groups: Vec<Group>,
}
#[derive(Deserialize)]
pub(super) struct Group {
    pub title: String,
    pub rows: Vec<Row>,
}
#[derive(Deserialize)]
pub(super) struct Row {
    pub label: String,
    pub value: String,
    pub icons: Vec<String>,
    #[serde(default)]
    pub condition: String,
    pub unit: Option<String>,
    pub stars: Option<usize>,
}
#[derive(Deserialize)]
pub(super) struct Level {
    pub level: usize,
    pub odds: [Option<u8>; 5],
}
#[derive(Deserialize)]
pub(super) struct Pool {
    pub cost: usize,
    pub copies: usize,
    pub pool: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub(super) enum Edit {
    Open(Option<usize>),
    Group(usize),
    Odds(usize, usize),
    Calculator(bool),
    Unit(String),
    Cost(usize),
    Gold(usize),
    Step(usize, i32, usize),
    Level(usize),
}

pub(super) struct Tools {
    pub sheet: Option<usize>,
    pub expanded: BTreeSet<usize>,
    pub tiers: [usize; 2],
    pub calculator: bool,
    pub unit: Option<String>,
    pub cost: Option<usize>,
    pub inputs: [usize; 3],
}

impl Default for Tools {
    fn default() -> Self {
        Self {
            sheet: None,
            expanded: BTreeSet::new(),
            tiers: [0, 1],
            calculator: false,
            unit: None,
            cost: None,
            inputs: [8, 0, 30],
        }
    }
}

impl Tools {
    pub fn edit(&mut self, edit: Edit) {
        match edit {
            Edit::Open(sheet) => {
                self.sheet = sheet;
                self.calculator = false;
                self.expanded.clear();
                if sheet.is_some_and(|i| DATA.sheets[i].groups.len() > 1) {
                    self.expanded.insert(0);
                }
            }
            Edit::Group(i) => {
                if !self.expanded.remove(&i) {
                    self.expanded.insert(i);
                }
            }
            Edit::Odds(stage, i) => {
                self.tiers[stage] = i;
                if stage == 0 {
                    self.tiers[1] = 0;
                }
            }
            Edit::Calculator(on) => self.calculator = on,
            Edit::Gold(gold) => self.inputs[2] = gold,
            Edit::Cost(cost) => {
                self.cost = Some(cost);
                self.inputs[1] = 0;
            }
            Edit::Unit(id) => {
                self.cost = None;
                self.unit = Some(id);
                self.inputs[1] = 0;
            }
            Edit::Step(i, step, max) => {
                self.inputs[i] = self.inputs[i]
                    .saturating_add_signed(step as isize)
                    .clamp(usize::from(i == 0), max)
            }
            Edit::Level(level) => self.inputs[0] = level,
        }
    }
}

// rollOdds.ts, folding the absorbing 3+ bucket into the last cell.
pub(super) fn chances(pool: &Pool, [level, owned, gold]: [usize; 3]) -> [f64; 3] {
    let chance = f64::from(DATA.levels[level - 1].odds[pool.cost - 1].unwrap_or(0)) / 100.;
    let mut dp = [1., 0., 0., 0.];
    for _ in 0..gold / 2 * 5 {
        for have in (0..3).rev() {
            let taken = owned + have;
            if taken >= pool.copies || taken >= pool.pool {
                continue;
            }
            let gain =
                dp[have] * chance * (pool.copies - taken) as f64 / (pool.pool - taken) as f64;
            dp[have] -= gain;
            dp[have + 1] += gain;
        }
    }
    std::array::from_fn(|i| (dp[i + 1..].iter().sum::<f64>() * 1000.).round() / 10.)
}

#[test]
fn odds_match_the_full_app() {
    let pool = &DATA.pools[3];
    assert_eq!(chances(pool, [8, 3, 46]), [85.3, 52.8, 22.2]);
    assert_eq!(chances(pool, [8, 10, 46]), [0.; 3]);
    assert_eq!(chances(pool, [8, 0, 1]), [0.; 3]);
    assert_eq!(chances(pool, [1, 0, 100]), [0.; 3]);
    assert!(DATA
        .odds
        .iter()
        .all(|o| !o.next.is_empty() && o.next.iter().all(|s| !s.next.is_empty())));
}
