import assert from "node:assert/strict";
import test from "node:test";
import {
  bambooColumns, bambooRows, championColumns, hasBambooData, matchingBambooTips,
} from "./bambooModel.ts";

const itemization = (overrides = {}) => ({
  role: "Magic Tank", best: [], alt: [], radiant: [], artifact: [], emblem: [], ...overrides,
});

const unit = (api_name, items = [], board_index = null) => ({ api_name, stars: 2, items, board_index });

function comp(overrides = {}) {
  return {
    id: "lacasita:test", name: "Test", tier: "A", source: "La Casita", source_url: "https://lacasitatft.com", set: 19,
    units: [], traits: [], augments: [], stage_tips: [], style: null, difficulty: null,
    main_champion: null, early_units: [], carousel: [], ...overrides,
  };
}

test("columns put carries first, then the board's biggest item holders, max three, skipping missing entries", () => {
  const entries = {
    carry: itemization({ role: "Attack Marksman", best: ["Sword"] }),
    holderA: itemization({ role: "Magic Tank", best: ["Warmog"] }),
    holderB: itemization({ role: "Magic Caster", best: ["Rod"] }),
    holderC: itemization({ role: "Attack Fighter", best: ["Bow"] }),
    oneItem: itemization({ role: "Magic Tank", best: ["Vest"] }),
  };
  const c = comp({
    guide_carries: ["carry"],
    units: [
      unit("missingCarry", ["A", "B", "C"]),
      unit("holderB", ["A", "B"]),
      unit("holderA", ["A", "B", "C"]),
      unit("missingHolder", ["A", "B", "C", "D"]),
      unit("holderC", ["A", "B", "C", "D"]),
      unit("oneItem", ["A"]),
    ],
  });
  const columns = championColumns(c, { ...entries, missingCarry: undefined });
  assert.deepEqual(columns.map(column => column.apiName), ["carry", "holderC", "holderA"]);
  assert.equal(columns[0].role, "Attack marksman");
  assert.equal(columns[1].role, "Attack fighter");
  assert.equal(columns[2].role, "Magic tank");
  assert.ok(columns.every(column => column.itemization));
});

test("columns fall back to main_champion and skip units without a Bamboo entry", () => {
  const entries = {
    main: itemization({ role: "Magic Caster", best: ["Rod"] }),
    big: itemization({ role: "Magic Tank", best: ["Vest"] }),
  };
  const c = comp({
    main_champion: "main",
    units: [unit("big", ["A", "B"]), unit("small", ["A", "B", "C"]), unit("main", [])],
  });
  const columns = championColumns(c, entries);
  assert.deepEqual(columns.map(column => column.apiName), ["main", "big"]);
  assert.deepEqual(championColumns(c, undefined), []);
});

test("a champion whose lists are all empty does not take a column", () => {
  const c = comp({
    guide_carries: ["empty"],
    units: [unit("empty"), unit("a", ["A", "B"]), unit("b", ["A", "B"]), unit("c", ["A", "B"])],
  });
  const filled = () => itemization({ best: ["X"] });
  const columns = championColumns(c, { empty: itemization(), a: filled(), b: filled(), c: filled() });
  assert.deepEqual(columns.map(column => column.apiName), ["a", "b", "c"]);
});

test("rows drop empty rows and keep their fixed order", () => {
  const [column] = championColumns(comp({ main_champion: "a" }), {
    a: itemization({ best: ["X"], emblem: ["Y"] }),
  });
  assert.deepEqual(bambooRows([column]).map(row => row.key), ["best", "emblem"]);
  assert.deepEqual(bambooRows([]), []);
});

test("Bamboo comps keep their own comp-specific columns", () => {
  const c = comp({
    source: "Bamboo", main_champion: "main", guide_carries: ["main", "second"],
    units: [unit("main"), unit("second"), unit("tank")],
    itemizations: {
      main: itemization(), second: itemization(), tank: itemization(),
      unused: itemization(),
    },
  });
  assert.equal(hasBambooData(c), true);
  assert.deepEqual(bambooColumns(c).map(column => [column.key, column.role, column.apiName]), [
    ["main", "Main carry", "main"],
    ["second", "Second carry", "second"],
    ["tank", "Tank", "tank"],
  ]);
  assert.equal(hasBambooData(comp()), false);
});

test("tips keep only column units, guide augments and shown or held items, and never Encounters", () => {
  const c = comp({
    main_champion: "carry",
    guide_carries: ["carry", "column2"],
    augments: ["AugGuide"],
    units: [unit("carry", []), unit("other", ["HeldItem"]), unit("column2", [])],
  });
  const columns = championColumns(c, {
    carry: itemization({ best: ["TableItem"] }),
    column2: itemization({ best: ["OtherItem"] }),
  });
  assert.deepEqual(columns.map(column => column.apiName), ["carry", "column2"]);
  const tips = [
    { category: "Units", text: "carry tip", subject: "carry", kind: "unit", date: "1" },
    { category: "Units", text: "column2 tip", subject: "column2", kind: "unit", date: "2" },
    { category: "Units", text: "unrelated unit", subject: "other", kind: "unit", date: "3" },
    { category: "Encounters", text: "encounter on carry", subject: "carry", kind: "unit", date: "4" },
    { category: "Augments", text: "guide augment", subject: "AugGuide", kind: "augment", date: "5" },
    { category: "Augments", text: "other augment", subject: "OtherAug", kind: "augment", date: "6" },
    { category: "Items", text: "table item", subject: "TableItem", kind: "item", date: "7" },
    { category: "Items", text: "held item", subject: "HeldItem", kind: "item", date: "8" },
    { category: "Items", text: "unshown item", subject: "UnshownItem", kind: "item", date: "9" },
    { category: "Traits", text: "trait tip", subject: "SomeTrait", kind: "trait", date: "10" },
  ];
  const kept = matchingBambooTips(tips, c, columns);
  assert.deepEqual(kept.map(tip => tip.text), [
    "carry tip", "column2 tip", "guide augment", "table item", "held item",
  ]);
});
