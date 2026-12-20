// Write the preview's stats explorer answers: real MetaTFT answers for a short list of questions,
// and the unit, item and trait list they need. About 50 requests, one a second. Rows under 10 games are left out.
// Run: node scripts/build-tft-explorer-fixture.mjs [cache directory, to ask only what is new]
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
  addUnit, emptyQuestion, holdItem, itemTerm, patchKey, putTerm, rankKey, requestKey, totalRequest, traitTerm, unitTerm, viewRequest,
} from "../src/full-app/tft/explorerQuery.ts";

const SET = 19;
const ACADEMY = "https://tftacademy.com/api/assets";
const ICONS = "https://assets.tftacademy.com";
const EXPLORER = "https://api-hc.metatft.com/tft-explorer-api";
const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "full-app", "tft", "explorerFixture.json");
// Match the site/Rust filter order: queue, patch, b_patch, days, rank, adjustment, other terms.
function explorerUrl(request) {
  const patch = request.params.find(([name]) => name === "patch")?.[1] ?? "current";
  const bPatch = request.params.find(([name]) => name === "b_patch")?.[1];
  const fixed = request.params.filter(([name]) => name === "days" || name === "rank");
  const rest = request.params.filter(([name]) => !["patch", "b_patch", "days", "rank"].includes(name));
  const filters = fixed.map(([name, value]) => `&${name}=${value.replaceAll("&", "%26")}`).join("");
  const terms = rest.map(([name, value]) => `&${name}=${value.replaceAll("&", "%26")}`).join("");
  return `${EXPLORER}/${request.path}?formatnoarray=true&compact=true&queue=1100&patch=${patch}${bPatch == null ? "" : `&b_patch=${bPatch}`}${filters}&permit_filter_adjustment=true${terms}`;
}
const resolvedPatch = (body, request) => body.resolved_patch
  ? `${body.resolved_patch.patch}${body.resolved_patch.b_patch_version ?? ""}`
  : `${request.params.find(([name]) => name === "patch")?.[1] ?? "current"}${request.params.find(([name]) => name === "b_patch")?.[1] ?? ""}`;
const cache = process.argv[2];
if (cache) mkdirSync(cache, { recursive: true });

async function get(url) {
  const file = cache && join(cache, `${createHash("sha1").update(url).digest("hex")}.json`);
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, "utf8"));
  await pause(1000);
  const response = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 Swapper/1.0" } });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const body = await response.json();
  if (file) writeFileSync(file, JSON.stringify(body));
  return body;
}

const list = async path => (await get(`${ACADEMY}/${path}?set=${SET}`))[path].filter(row => /^\w+$/.test(row.apiName));
const table = (rows, value) => Object.fromEntries(rows.map(row => [row.apiName, value(row)]));
const asset = (directory, extra) => row => ({
  name: row.name, icon_url: `${ICONS}/${directory}/${row.apiName}.webp`, description: row.description || undefined, ...extra?.(row),
});
const [champions, items, traits] = [await list("champions"), await list("items"), await list("traits")];
const catalog = {
  set: SET, augments: {},
  champions: table(champions, asset("champions/champion_icons")),
  items: table(items, asset("items", row => ({ composition: row.composition ?? [] }))),
  traits: table(traits, asset("traits", row => ({ effects: row.effects }))),
  champion_costs: table(champions, row => row.cost),
  champion_traits: table(champions, row => row.traitContributions ?? {}),
  trait_breakpoints: table(traits, row => row.breakpoints ?? []),
  trait_colors: table(traits, row => row.colors ?? []),
  item_traits: {},
};

const KAYLE = "DA_Kayle19";
const [GUINSOO, GAUNTLET, EMBLEM, ARTIFACT] = ["DA_GuinsoosRageblade", "DA_JeweledGauntlet", "DA_Juggernaut19_Emblem", "DA_Artifact_StatikkShiv"];
const kayle = addUnit(emptyQuestion, KAYLE);
const kayle2 = addUnit(emptyQuestion, KAYLE, 2);
const held1 = holdItem(kayle2, KAYLE, GUINSOO);
const held2 = holdItem(held1, KAYLE, GAUNTLET);
const zac = addUnit(emptyQuestion, "DA_Zac19");
const loose = { ...zac, terms: [unitTerm("DA_Zac19")] };
const core = addUnit(loose, "DA_Yorick19");
const jug = at => putTerm(core, traitTerm("DA_Juggernaut19", at));
const only = item => putTerm(emptyQuestion, itemTerm(item));
const rare = { ...held2, rank: rankKey(["CHALLENGER"]) };
const none = { ...putTerm(held2, unitTerm(KAYLE, { stars: { at: 3, up: false }, itemCount: "3", held: [GUINSOO, GAUNTLET] })), rank: rankKey(["CHALLENGER"]), days: 1 };
const DRAVEN = "DA_Draven19";
const draven = { ...emptyQuestion, terms: [unitTerm(DRAVEN)] };
const goldDiamond = rankKey(["GOLD", "PLATINUM", "EMERALD", "DIAMOND"]);
const previousPatch = patchKey({ patch: "19.1", b_patch: "c" });
const dravenGoldDiamond = { ...draven, rank: goldDiamond };
const dravenThree = { ...emptyQuestion, terms: [unitTerm(DRAVEN, { stars: { at: 3, up: false } })], rank: goldDiamond };
const dravenThreePrevious = { ...dravenThree, patch: previousPatch };
const unfilteredPrevious = { ...emptyQuestion, rank: goldDiamond, patch: previousPatch };
const dravenAll = { ...draven, rank: "all" };

const asked = [
  [kayle, "builds", KAYLE],
  ...["builds", "items", "units", "traits", "levels"].map(view => [kayle2, view, KAYLE]),
  [held1, "builds", KAYLE], [holdItem(kayle2, KAYLE, GAUNTLET), "builds", KAYLE], [holdItem(held2, KAYLE, "DA_StrikersFlail"), "units", KAYLE],
  ...["builds", "items", "units", "traits"].map(view => [held2, view, KAYLE]),
  [zac, "builds", "DA_Zac19"], [loose, "builds", "DA_Zac19"],
  ...["builds", "units", "traits", "levels"].map(view => [core, view, "DA_Zac19"]),
  ...[2, 3].flatMap(at => ["builds", "units", "traits", "levels"].map(view => [jug(at), view, "DA_Zac19"])),
  ...[EMBLEM, ARTIFACT].flatMap(item => ["holders", "units", "traits"].map(view => [only(item), view, item])),
  ...["builds", "items"].map(view => [rare, view, KAYLE]), [none, "builds", KAYLE],
  [draven, "builds", DRAVEN], [dravenGoldDiamond, "builds", DRAVEN], [dravenThree, "builds", DRAVEN], [dravenThreePrevious, "builds", DRAVEN], [dravenAll, "builds", DRAVEN],
];

const answers = {};
for (const request of asked.flatMap(([question, view, subject]) => [totalRequest(question), viewRequest(question, view, subject)])) {
  const key = requestKey(request);
  if (answers[key]) continue;
  const body = await get(explorerUrl(request));
  const rows = body.data.map(({ placement_count, ...row }) => [Object.values(row).find(value => typeof value === "string") ?? null, placement_count]);
  answers[key] = {
    patch: resolvedPatch(body, request),
    rows: request.path === "total" ? rows : rows.filter(([, places]) => places.reduce((sum, count) => sum + count, 0) >= 10),
  };
}
// Unfiltered previous-patch baseline: proves the 3-star filtered fixture is not the whole patch.
{
  const request = totalRequest(unfilteredPrevious);
  const key = requestKey(request);
  if (!answers[key]) {
    const body = await get(explorerUrl(request));
    const rows = body.data.map(({ placement_count, ...row }) => [Object.values(row).find(value => typeof value === "string") ?? null, placement_count]);
    answers[key] = { patch: resolvedPatch(body, request), rows };
  }
}
for (const days of [1, 3, 7]) {
  const key = requestKey({ path: "rank", params: [["days", String(days)]] });
  if (answers[key]) continue;
  const request = { path: "rank", params: [["days", String(days)]] };
  const body = await get(explorerUrl(request));
  const rows = body.data.map(({ placement_count, ...row }) => [Object.values(row).find(value => typeof value === "string") ?? null, placement_count]);
  answers[key] = { patch: resolvedPatch(body, request), rows };
}
// Keep the older overlay stats captures (Challenger/Diamond/Master/GM ranks) that the native overlay tests read.
const existing = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : null;
for (const [key, value] of Object.entries(existing?.answers ?? {})) {
  if (!answers[key] && key.includes("rank=DIAMOND,MASTER,GRANDMASTER,CHALLENGER")) answers[key] = value;
}
writeFileSync(OUT, `${JSON.stringify({ captured: new Date().toISOString().slice(0, 10), catalog, answers })}\n`);
console.log(`${Object.keys(answers).length} answers`);
