import { SCOUT_QUEUES } from "../../../src/full-app/ranked5s/draft.ts";
import { commit, hover, newDraft, toDraft, type SimState } from "../../../src/full-app/ranked5s/simDraft.ts";
import { inventedScout } from "../../../src/full-app/ranked5s/simulatorEnemies.ts";
import { DD_CHAMPIONS } from "./realPatch16_23Data.ts";

const PICKABLE = Object.keys(DD_CHAMPIONS).map(Number);

export function createRankedDraftDemo(now: number) {
  const scout = inventedScout(now);
  // Two enemies are still picking in the second ban phase; their top candidates show all four mastery thresholds.
  for (const enemy of scout.enemies) {
    for (const mastery of enemy.masteries) {
      if (mastery.championId === 799) mastery.points = 1_140_000;
      if (mastery.championId === 111) mastery.points = 128_000;
    }
  }
  const table = { enemyCells: scout.enemies.map(enemy => enemy.cellId), planned: () => 111 };
  let state: SimState = {
    ...newDraft({ role: "mid", seat: 3, firstPick: true }), phase: "draft", left: 24, hover: 103,
    // Six opening bans, six picks, then the first ban of the second phase.
    log: [157, 777, 114, 121, 117, 84, 516, 113, 238, 254, 498, 222, 25],
  };
  const draft = () => ({ ...toDraft(state, table, SCOUT_QUEUES[0]), pickable: PICKABLE });
  return {
    scout,
    draft,
    hoverBan(championId: number) {
      state = hover(state, championId);
      return draft();
    },
    ban(championId: number) {
      state = commit(state, championId);
      return draft();
    },
  };
}
