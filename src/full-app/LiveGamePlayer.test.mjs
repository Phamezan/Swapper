import { test } from "node:test";
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as liveGameModel from "./LiveGameModel.ts";
import * as runeTypes from "../runes/types.ts";

function loadLiveGamePlayer() {
  const { outputText } = ts.transpileModule(readFileSync(new URL("./LiveGamePlayer.tsx", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  });
  const modules = {
    react: React,
    "react/jsx-runtime": jsxRuntime,
    "@/components/icons/lucide": { X: () => null, EyeOff: () => null },
    "../runes/ChampionIcon": { ChampionIcon: () => null },
    "../runes/RankCrest": { RankCrest: () => null },
    "../runes/RoleIcon": { RoleIcon: () => null },
    "../runes/types": runeTypes,
    "./art": { useChampionArt: () => null },
    "./CooldownSheet": { CooldownSheet: () => null },
    "./LiveGameModel": liveGameModel,
  };
  const exports = {};
  new Function("require", "exports", outputText)(name => {
    assert.ok(Object.hasOwn(modules, name), `Unexpected LiveGamePlayer import: ${name}`);
    return modules[name];
  }, exports);
  return exports.LiveGamePlayer;
}

const player = overrides => ({
  key: "p", side: "red", championId: 238, championName: "Zed", riotId: "Player 1#DEMO", isSelf: false, isBot: false,
  position: "MIDDLE", spells: [4, 14], keystone: 8112, primaryStyle: 8100, secondaryStyle: 8300, summonerLevel: 100,
  profileIcon: 1, solo: { tier: "GOLD", division: "II", lp: 40, wins: 30, losses: 20 }, flex: null,
  history: { form: { games: 20, wins: 12, kills: 100, deaths: 50, assists: 80 }, onChampion: { games: 5, wins: 3, kills: 30, deaths: 10, assists: 20 }, mainRole: ["mid", 15], streak: 0, recent: [] },
  badges: [], damage: "magic", status: "ready", live: null, ...overrides,
});

test("the live game drawer masks a skipped player's populated Riot ID in its heading and dialog label", () => {
  const LiveGamePlayer = loadLiveGamePlayer();
  const markup = renderToStaticMarkup(React.createElement(LiveGamePlayer, {
    player: player({ status: "skipped", riotId: "SecretName#EUW" }), championNames: new Map(), enemy: false, onClose() {},
  }));
  assert.match(markup, /aria-label="Hidden player profile"/);
  assert.match(markup, /Hidden player/);
  assert.match(markup, /Rank and match history are hidden for this player\./);
  assert.equal(markup.includes("SecretName"), false);
  assert.equal(markup.includes("#EUW"), false);
  assert.equal(markup.includes("lg-rank-cards"), false);
});

test("the live game drawer keeps the full visible Riot ID for a normal player", () => {
  const LiveGamePlayer = loadLiveGamePlayer();
  const markup = renderToStaticMarkup(React.createElement(LiveGamePlayer, {
    player: player({ riotId: "Player 1#DEMO" }), championNames: new Map(), enemy: false, onClose() {},
  }));
  assert.match(markup, /aria-label="Player 1 profile"/);
  assert.match(markup, /Player 1/);
  assert.match(markup, /#DEMO/);
  assert.match(markup, /lg-rank-cards/);
});
