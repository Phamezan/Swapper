import { test } from "node:test";
import { strict as assert } from "node:assert";
import { compGroups, isBoardChampion, manaLabel, relatedComps } from "./model.ts";

const unit = (...ids) => ids.map(api_name => ({ api_name, stars: null, items: [], board_index: null }));

function comp(id, name, tier, units, source = "TFTAcademy") {
  return {
    id, name, tier, source, source_url: "https://tftacademy.com", set: 19,
    units, traits: [], augments: [], stage_tips: [], style: null, difficulty: null,
    main_champion: "v", early_units: [], carousel: [],
  };
}

const graves = comp("a", "Vayne Graves", "A", unit("v", "g", "z", "k", "y"));
const juggs = comp("b", "AD Juggs (Vayne)", "A", unit("v", "g", "z", "k", "m"));
const jazz = comp("c", "Jazz Vayne", "B", unit("v", "g", "z", "y", "m"));
const bridge = comp("bridge", "Bridge", "A", unit("v", "1", "2", "3"));
const side = comp("side", "Side", "C", unit("v", "1", "2", "9"));
const far = comp("far", "Far", "A", unit("v", "2", "9", "8"));

test("same carry and board collapse to one row in the best tier, source order on a tie", () => {
  const kayle = comp("kayle", "Kayle", "A", unit("k", "g", "z", "y", "m"));
  kayle.main_champion = "k";
  const groups = compGroups([graves, juggs, jazz, kayle]);
  const vayne = groups.find(group => group.variants.some(row => row.id === "a"));
  assert.equal(groups.length, 2);
  assert.equal(vayne.comp.id, "a");
  assert.equal(vayne.variants.map(row => row.id).join(","), "a,b,c");
  assert.deepEqual(compGroups([juggs, graves, { ...jazz, tier: "S" }]).map(group => group.comp.id), ["c"]);
  assert.equal(compGroups([graves, juggs])[0].comp.id, "a");
});

test("a shared carry with too little of the board stays its own comp, and sources stay apart", () => {
  assert.equal(compGroups([comp("thin-a", "A", "A", unit("v", "1", "2", "3")), comp("thin-b", "B", "A", unit("v", "1", "9", "8"))]).length, 2);
  const otherSource = { ...juggs, id: "meta", source: "MetaTFT" };
  const groups = compGroups([graves, otherSource]);
  assert.deepEqual(groups.map(group => group.comp.id), ["a", "meta"]);
});

test("explicit variant groups collapse even when the boards differ, best tier wins", () => {
  const one = { ...comp("v1", "JAXD", "A", unit("v", "1", "2", "3")), variant_group: "jax", variant_order: 1 };
  const two = { ...comp("v2", "JAXD Alt", "S", unit("v", "4", "5", "6")), variant_group: "jax", variant_order: 0 };
  const other = { ...comp("v3", "Other", "A", unit("v", "1", "2", "9")), variant_group: "other" };
  const groups = compGroups([one, two, other]);
  assert.equal(groups.length, 2);
  const jax = groups.find(group => group.comp.variant_group === "jax");
  assert.equal(jax.comp.id, "v2");
  assert.deepEqual(jax.variants.map(row => row.id), ["v2", "v1"]);
});

test("variants connected through a middle board stay one cluster", () => {
  const cluster = relatedComps(bridge, [bridge, side, far]);
  assert.deepEqual(cluster.map(row => row.id), ["bridge", "side", "far"]);
  assert.equal(compGroups([bridge, side, far])[0].variants.length, 3);
});

test("board props have no champion card, and mana shows start only when the catalog sends it", () => {
  const assets = {
    champion_costs: { DA_Pyke19: 5, TFT19_Maracas: 0 },
    champion_traits: { DA_Pyke19: { DA_Renegade19: 1 } },
  };
  assert.equal(isBoardChampion("DA_Pyke19", assets), true);
  assert.equal(isBoardChampion("TFT19_Maracas", assets), false);
  assert.equal(isBoardChampion("TFT19_Idol", assets), false);
  assert.equal(manaLabel(0, 30), "0/30");
  assert.equal(manaLabel(null, 30), "/30");
  assert.equal(manaLabel(0, null), null);
});

test("a search for any variant name still finds that comp before grouping", () => {
  const query = "jazz";
  const eligible = [graves, juggs, jazz].filter(row => row.name.toLowerCase().includes(query));
  const groups = compGroups(eligible);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].comp.name, "Jazz Vayne");
});
