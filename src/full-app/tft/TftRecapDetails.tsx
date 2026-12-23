import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { Portrait } from "./TftDashUnits";
import { assetName, type Assets } from "./model";
import type { SavedGame, TrackRound, Unit } from "./dashboardModel";
import { GOLD_ICON } from "./toolIcons";
import rollIcon from "./cheatIcons/roll.png";
import buyXpIcon from "./cheatIcons/buy-xp.png";
import {
  RANK_MIN_BOARDS,
  buildCarryRankQuestion,
  buildLevelRankQuestion,
  buildUnitItemsRankQuestion,
  groupRoundsByStage,
  parseRound,
  roundBreakdown,
  selectRankSample,
  type ShopLuckFinding,
  type UsualStats,
} from "./tftRecap";
import { useExplorer } from "./useExplorer";
import { summarize } from "./explorerStats";
import { rankLabel } from "./explorerQuery";

function ordinal(place: number) {
  return ["1st", "2nd", "3rd"][place - 1] ?? `${place}th`;
}

// ---------- Gold detail (Round rewind track inside the recap frame) ----------

export function GoldDetail({
  game,
  assets,
  initialRound,
  carryId,
  usual,
  onBack,
}: {
  game: SavedGame;
  assets?: Assets;
  initialRound: string;
  carryId: string | null;
  usual: UsualStats;
  onBack: () => void;
}) {
  const rounds = game.track?.rounds ?? [];
  const stages = useMemo(() => groupRoundsByStage(rounds), [rounds]);
  const initialStage = parseRound(initialRound)?.stage ?? stages[0]?.stage ?? 0;
  const [stage, setStage] = useState(initialStage);
  const [selectedLabel, setSelectedLabel] = useState(initialRound || rounds[rounds.length - 1]?.round || "");
  const roundRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const activeStage = stages.find(entry => entry.stage === stage) ?? stages[0];
  const stageRounds = activeStage?.rounds ?? [];
  const selectedRound: TrackRound | undefined = stageRounds.find(entry => entry.round === selectedLabel)
    ?? rounds.find(entry => entry.round === selectedLabel)
    ?? stageRounds[0]
    ?? rounds[rounds.length - 1];

  const allBreakdowns = useMemo(() => {
    const map = new Map<string, ReturnType<typeof roundBreakdown>>();
    let prevLevel: number | null = null;
    for (const round of rounds) {
      map.set(round.round, roundBreakdown(round, prevLevel, assets));
      if (round.level != null) prevLevel = round.level;
    }
    return map;
  }, [rounds, assets]);

  const breakdown = selectedRound ? allBreakdowns.get(selectedRound.round) ?? null : null;
  const usualAtRound = selectedRound ? usual.roundGold(selectedRound.round) : null;
  const carryName = carryId ? assetName(carryId, assets?.champions[carryId]) : null;

  const pickStage = (nextStage: number) => {
    setStage(nextStage);
    const group = stages.find(entry => entry.stage === nextStage);
    if (group?.rounds.length && !group.rounds.some(r => r.round === selectedLabel)) {
      setSelectedLabel(group.rounds[0].round);
    }
  };

  const onTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!stageRounds.length) return;
    const index = stageRounds.findIndex(r => r.round === selectedRound?.round);
    let next = -1;
    if (event.key === "ArrowRight") next = Math.min(stageRounds.length - 1, index + 1);
    else if (event.key === "ArrowLeft") next = Math.max(0, index - 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = stageRounds.length - 1;
    if (next < 0 || next === index) return;
    event.preventDefault();
    const target = stageRounds[next];
    setSelectedLabel(target.round);
    roundRefs.current.get(target.round)?.focus();
  };

  if (!rounds.length || !selectedRound || !breakdown) {
    return <div className="tft-recap-detail-empty">
      <p>No tracked rounds are available for this game.</p>
      <Button type="button" variant="outline" size="sm" className="tft-recap-btn" onClick={onBack}>Back to gold</Button>
    </div>;
  }

  const shops = selectedRound.shops ?? [];

  return <div className="tft-recap-gold-detail">
    <div className="tft-recap-stage-row">
      <div className="tft-recap-stages" role="tablist" aria-label="Stages">
        {stages.map(entry => <button
          key={entry.stage}
          type="button"
          role="tab"
          aria-selected={activeStage?.stage === entry.stage}
          className="tft-recap-stage-tab"
          onClick={() => pickStage(entry.stage)}
        >
          {entry.stage > 0 ? `Stage ${entry.stage}` : "Rounds"}
        </button>)}
      </div>
      <span className="tft-recap-track-legend">
        <img src={GOLD_ICON} alt="" aria-hidden />
        <span>Gold left at round end</span>
      </span>
    </div>

    <div className="tft-recap-track" role="tablist" aria-label="Rounds in stage" onKeyDown={onTrackKeyDown}>
      {stageRounds.map(round => {
        const info = allBreakdowns.get(round.round);
        const icon = info?.kind === "roll" ? rollIcon : info?.kind === "xp" ? buyXpIcon : GOLD_ICON;
        const iconLabel = info?.kind === "roll" ? "Rolled" : info?.kind === "xp" ? "Leveled" : "Saved";
        const active = round.round === selectedRound.round;
        return <button
          key={round.round}
          ref={node => { if (node) roundRefs.current.set(round.round, node); else roundRefs.current.delete(round.round); }}
          type="button"
          role="tab"
          aria-selected={active}
          tabIndex={active ? 0 : -1}
          data-active={active || undefined}
          data-kind={info?.kind ?? "save"}
          className="tft-recap-hex-stop"
          aria-label={`${round.round}, ${iconLabel}${round.end_gold != null ? `, ${round.end_gold} gold left` : ""}${round.partial ? ", partial round" : ""}`}
          onClick={() => setSelectedLabel(round.round)}
        >
          <span className="tft-recap-hex-round">{round.round}</span>
          <span className="tft-recap-hex-node">
            <img src={icon} alt="" aria-hidden />
          </span>
          <strong className="tft-recap-hex-gold">{round.end_gold != null ? round.end_gold : "—"}</strong>
        </button>;
      })}
    </div>

    <section className="tft-recap-slab tft-recap-round-panel" aria-live="polite">
      <div className="tft-recap-round-summary">
        <div className="tft-recap-round-head">
          <div>
            <p className="tft-recap-meta-line">
              <span>{selectedRound.round}</span>
              {selectedRound.level != null && <span>Level {selectedRound.level}</span>}
              {selectedRound.partial && <span className="tft-recap-partial-tag">Partial round</span>}
            </p>
            <h3>{breakdown.rolls > 0
              ? `${breakdown.partial ? "At least " : ""}${breakdown.rollSpend} gold on ${breakdown.rolls} ${breakdown.rolls === 1 ? "roll" : "rolls"}`
              : breakdown.xpBuys > 0
                ? `${breakdown.partial ? "At least " : ""}${breakdown.xpSpend} gold on XP`
                : breakdown.endGold != null
                  ? `${breakdown.endGold} gold left after ${selectedRound.round}`
                  : `Round ${selectedRound.round}`}
            </h3>
          </div>
          {breakdown.startGold != null && breakdown.endGold != null && (
            <div className="tft-recap-gold-swing" aria-label={`Gold went from ${breakdown.startGold} to ${breakdown.endGold}`}>
              <img src={GOLD_ICON} alt="" aria-hidden />
              <strong>{breakdown.startGold}</strong>
              <span aria-hidden>›</span>
              <strong className="is-gold">{breakdown.endGold}</strong>
            </div>
          )}
        </div>

        <p className="tft-recap-sentence">{breakdown.sentence}</p>

        <dl className="tft-recap-ledger">
          {breakdown.startGold != null && <div><dt>Starting gold</dt><dd>{breakdown.startGold}</dd></div>}
          {breakdown.income != null && <div><dt>Income</dt><dd>{breakdown.income > 0 ? `+${breakdown.income}` : "0"}</dd></div>}
          {breakdown.unitSpend != null && breakdown.unitSpend > 0 && <div><dt>{breakdown.partial ? "Units bought (at least)" : "Units bought"}</dt><dd>−{breakdown.unitSpend}</dd></div>}
          {breakdown.rolls > 0 && <div><dt>{breakdown.partial ? "Rolls (at least)" : `${breakdown.rolls} ${breakdown.rolls === 1 ? "roll" : "rolls"}`}</dt><dd>−{breakdown.rollSpend}</dd></div>}
          {breakdown.xpBuys > 0 && <div><dt>{breakdown.partial ? "XP (at least)" : "XP"}</dt><dd>−{breakdown.xpSpend}</dd></div>}
          {breakdown.endGold != null && <div className="is-total"><dt>Gold left</dt><dd>{breakdown.endGold}</dd></div>}
          {usualAtRound && <div><dt>Your usual after {selectedRound.round}</dt><dd>{Math.round(usualAtRound.avg)}</dd></div>}
        </dl>
      </div>

      {shops.length > 0 ? <div className="tft-recap-shops-wrap">
        <div className="tft-recap-shops-head">
          <h4>{shops.length} {shops.length === 1 ? "shop" : "shops"} shown</h4>
          {carryName && <small>Lit cards are {carryName}</small>}
        </div>
        <div className="tft-recap-shops-scroll" role="list" aria-label={`Shops in round ${selectedRound.round}`}>
          {shops.map((shop, shopIndex) => {
            const freeLocked = !selectedRound.partial && selectedRound.rolls > 0 && selectedRound.shops.length === selectedRound.rolls;
            const allSeen = !selectedRound.partial && selectedRound.shops.length === selectedRound.rolls + 1;
            const label = freeLocked ? `Roll ${shopIndex + 1}` : !allSeen ? `Shop ${shopIndex + 1}` : shopIndex === 0 ? "Free" : `Roll ${shopIndex}`;
            return <div className="tft-recap-shop-row" role="listitem" key={shopIndex}>
              <span className="tft-recap-shop-tag">
                <b>{label}</b>
                {shop.level != null && <small>Lv {shop.level}</small>}
              </span>
              <div className="tft-recap-shop-cards">
                {shop.units.slice(0, 5).map((unitId, slotIndex) => {
                  if (!unitId) {
                    return <div className="tft-recap-shop-card is-unread" key={slotIndex} aria-label="Unreadable shop slot">
                      <span>?</span>
                    </div>;
                  }
                  const cost = assets?.champion_costs[unitId] ?? 0;
                  const name = assetName(unitId, assets?.champions[unitId]);
                  const isCarry = carryId != null && unitId === carryId;
                  return <Tooltip key={slotIndex} label={cost > 0 ? `${name} (${cost}-cost)` : name}>
                    <div
                      className="tft-recap-shop-card"
                      data-cost={cost > 0 ? cost : undefined}
                      data-carry={isCarry || undefined}
                      aria-label={isCarry ? `${name}, your carry` : name}
                      tabIndex={0}
                    >
                      <Art id={unitId} asset={assets?.champions[unitId]} />
                      <span className="tft-recap-shop-name">{name}</span>
                    </div>
                  </Tooltip>;
                })}
              </div>
            </div>;
          })}
        </div>
      </div> : <div className="tft-recap-shops-empty">
        <p>No shop offers were read in {selectedRound.round}.</p>
      </div>}
    </section>
  </div>;
}

// ---------- Shop luck detail (Cards landing in slots + level odds, no histogram) ----------

export function ShopLuckDetail({
  finding,
  carry,
  assets,
}: {
  finding: ShopLuckFinding;
  carry: Unit | null;
  assets?: Assets;
}) {
  const { seen, expected, slots, unreadSlots, poolUnits, shops } = finding.numbers;
  const targetSlots = Math.max(seen, Math.round(expected), 1);
  const capped = targetSlots > 18;
  const renderCount = capped ? 18 : targetSlots;
  const expectedFilled = capped ? Math.round((expected / targetSlots) * 18) : Math.round(expected);
  const seenFilled = capped ? Math.min(18, Math.round((seen / targetSlots) * 18)) : Math.min(renderCount, seen);

  return <section className="tft-recap-slab tft-recap-shop-detail">
    <div className="tft-recap-shop-hero">
      {carry && <div className="tft-recap-detail-carry"><Portrait unit={carry} assets={assets} /></div>}
      <div className="tft-recap-shop-hero-copy">
        <p className="tft-recap-meta-line">
          <span>{finding.carryName}</span>
          <span>{finding.carryCost}-cost</span>
          <span>{poolUnits} champions in {finding.carryCost}-cost pool</span>
        </p>
        <h3>
          {finding.partial || unreadSlots > 0 ? `At least ${seen}` : seen} offered
          <span className="tft-recap-expected-inline">vs {expected.toFixed(1)} expected</span>
        </h3>
        <p className="tft-recap-sentence">
          Across {shops} {shops === 1 ? "shop" : "shops"} ({slots} readable {slots === 1 ? "slot" : "slots"}
          {unreadSlots > 0 ? `, ${unreadSlots} unread skipped` : ""}).
          {finding.partial && " Some shops went by unread, so the full game may hold more."}
        </p>
      </div>
    </div>

    <div className="tft-recap-slots-block">
      <div className="tft-recap-slots-head">
        <span>Copies offered beside expected</span>
        <small>{seen} offered · {expected.toFixed(1)} expected</small>
      </div>
      <div className="tft-recap-slots" role="img" aria-label={`${seen} ${finding.carryName} copies offered compared to ${expected.toFixed(1)} expected`}>
        {Array.from({ length: renderCount }, (_, index) => {
          const hit = index < seenFilled;
          const ghost = !hit && index < expectedFilled;
          return <div
            key={index}
            className="tft-recap-slot"
            data-hit={hit || undefined}
            data-ghost={ghost || undefined}
            style={{ "--slot-i": index } as CSSProperties}
          >
            {hit ? <Art id={finding.carryId} asset={assets?.champions[finding.carryId]} />
              : ghost ? <span className="tft-recap-slot-dash" aria-hidden />
              : null}
          </div>;
        })}
      </div>
      {capped && <small className="tft-recap-note">Scaled to 18 slots ({seen} total offered, {expected.toFixed(1)} expected).</small>}
    </div>

    <div className="tft-recap-odds-table-wrap">
      <h4>Odds at the levels you rolled</h4>
      <table className="tft-recap-odds-table">
        <thead>
          <tr>
            <th>Level</th>
            <th>{finding.carryCost}-cost odds</th>
            <th>Shops</th>
            <th>Readable slots</th>
            <th>Offered</th>
            <th>Expected</th>
          </tr>
        </thead>
        <tbody>
          {finding.levels.map(row => <tr key={row.level}>
            <td>Level {row.level}</td>
            <td>{row.oddsPct}%</td>
            <td>{row.shops}</td>
            <td>{row.slots}</td>
            <td className="is-strong">{row.seen}</td>
            <td>{row.expected.toFixed(2)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
  </section>;
}

// ---------- Rank detail (Board inspector: clickable big hexes + side slab) ----------

function boardRows(units: Unit[]): Unit[][] {
  if (units.length <= 4) return [units];
  if (units.length <= 7) {
    const top = Math.ceil(units.length / 2);
    return [units.slice(0, top), units.slice(top)];
  }
  const rows: Unit[][] = [];
  const sizes = units.length === 8 ? [3, 2, 3] : units.length <= 9 ? [3, 3, units.length - 6] : units.length <= 12 ? [4, 4, units.length - 8] : [5, 4, units.length - 9];
  let cursor = 0;
  for (const size of sizes) {
    if (size <= 0) continue;
    rows.push(units.slice(cursor, cursor + size));
    cursor += size;
  }
  return rows;
}

export function RankDetail({
  game,
  units,
  rankInfo,
  assets,
}: {
  game: SavedGame;
  units: Unit[];
  rankInfo: { preset: "all" | "gold_plus" | "platinum_plus" | "emerald_plus" | "diamond_plus" | "master_plus" | "challenger"; label: string; boardsLabel: string };
  assets?: Assets;
}) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const unit = units[selectedIndex] ?? units[0] ?? null;
  const level = game.level != null && game.level >= 4 && game.level <= 11 ? game.level : null;
  const hexRefs = useRef<HTMLButtonElement[]>([]);

  const levelQuestion = useMemo(
    () => (level != null ? buildLevelRankQuestion(level, rankInfo.preset) : { ...buildLevelRankQuestion(8, rankInfo.preset), terms: [] }),
    [level, rankInfo.preset],
  );
  const unitQuestion = useMemo(
    () => (unit ? buildCarryRankQuestion(unit, level, rankInfo.preset) : { ...buildLevelRankQuestion(8, rankInfo.preset), terms: [] }),
    [unit, level, rankInfo.preset],
  );
  const itemsQuestion = useMemo(
    () => (unit && (unit.items?.length ?? 0) > 0 ? buildUnitItemsRankQuestion(unit, rankInfo.preset) : { ...buildLevelRankQuestion(8, rankInfo.preset), terms: [] }),
    [unit, rankInfo.preset],
  );

  const levelQuery = useExplorer(levelQuestion, "teams", "", false);
  const unitQuery = useExplorer(unitQuestion, "teams", "", false);
  const itemsQuery = useExplorer(itemsQuestion, "teams", "", false);

  const levelStats = useMemo(() => (levelQuery.answer ? summarize(levelQuery.answer.total) : null), [levelQuery.answer]);
  const unitStats = useMemo(() => (unitQuery.answer ? summarize(unitQuery.answer.total) : null), [unitQuery.answer]);
  const itemsStats = useMemo(() => (itemsQuery.answer ? summarize(itemsQuery.answer.total) : null), [itemsQuery.answer]);

  const rows = useMemo(() => boardRows(units), [units]);
  const unitIdMap = useMemo(() => {
    const map = new Map<Unit, number>();
    units.forEach((entry, index) => map.set(entry, index));
    return map;
  }, [units]);

  useEffect(() => {
    if (selectedIndex >= units.length) setSelectedIndex(0);
  }, [selectedIndex, units.length]);

  const onBoardKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!units.length) return;
    let next = -1;
    if (event.key === "ArrowRight") next = (selectedIndex + 1) % units.length;
    else if (event.key === "ArrowLeft") next = (selectedIndex - 1 + units.length) % units.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = units.length - 1;
    if (next < 0) return;
    event.preventDefault();
    setSelectedIndex(next);
    hexRefs.current[next]?.focus();
  };

  if (!unit) {
    return <div className="tft-recap-detail-empty"><p>No board units were recorded for this game.</p></div>;
  }

  const unitName = assetName(unit.api_name, assets?.champions[unit.api_name]);
  const unitCost = assets?.champion_costs[unit.api_name];
  const heldItems = (unit.items ?? []).slice(0, 3);
  const rankSample = selectRankSample(unitStats, levelStats);
  const unitValid = rankSample.kind === "carry" ? rankSample.stats : null;
  const unitCount = unitQuery.answer ? (unitStats?.games ?? 0) : null;
  const loading = unitQuery.busy || levelQuery.busy || itemsQuery.busy;
  const offline = unitQuery.failure === "offline" && levelQuery.failure === "offline";
  // Each row can come from another rank bracket or patch, so each names its own.
  const sampleOf = ({ answer }: typeof levelQuery) =>
    [rankLabel(answer?.ranksUsed ?? rankInfo.preset), answer?.patch ? `Patch ${answer.patch}` : null].filter(Boolean).join(" · ");

  return <div className="tft-recap-board-inspector">
    <div className="tft-recap-board-pane">
      <div className="tft-recap-big-board" role="listbox" aria-label="Final board champions" onKeyDown={onBoardKeyDown}>
        {rows.map((row, rowIndex) => (
          <div className="tft-recap-big-row" data-offset={rowIndex === 1 || undefined} key={rowIndex}>
            {row.map(entry => {
              const index = unitIdMap.get(entry) ?? 0;
              const selected = index === selectedIndex;
              const name = assetName(entry.api_name, assets?.champions[entry.api_name]);
              return <button
                key={`${entry.api_name}-${index}`}
                ref={node => { if (node) hexRefs.current[index] = node; }}
                type="button"
                role="option"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                data-selected={selected || undefined}
                className="tft-recap-big-hex"
                aria-label={`${name}${entry.stars ? `, ${entry.stars} stars` : ""}${entry.items?.length ? `, ${entry.items.length} items` : ""}`}
                onClick={() => setSelectedIndex(index)}
              >
                <Portrait unit={entry} assets={assets} />
              </button>;
            })}
          </div>
        ))}
      </div>
      <div className="tft-recap-board-caption">
        <span>Final lineup</span>
        <small>Pick a champion for {rankInfo.boardsLabel}</small>
      </div>
    </div>

    <aside className="tft-recap-slab tft-recap-inspector-card" aria-live="polite">
      <div className="tft-recap-inspector-head">
        <div className="tft-recap-inspector-portrait"><Portrait unit={{ ...unit, items: [] }} assets={assets} /></div>
        <div>
          <h3>{unitName}</h3>
          <p className="tft-recap-meta-line">
            {unit.stars != null && unit.stars > 0 && <span>{unit.stars}-star</span>}
            {unitCost != null && unitCost > 0 && <span>{unitCost}-cost</span>}
            {level != null && <span>Level {level}</span>}
          </p>
        </div>
      </div>

      {heldItems.length > 0 && <div className="tft-recap-inspector-items">
        {heldItems.map((id, index) => (
          <Tooltip key={`${id}-${index}`} label={assetName(id, assets?.items[id])}>
            <span className="tft-recap-inspector-item" tabIndex={0}>
              <Art id={id} asset={assets?.items[id]} />
              <span>{assetName(id, assets?.items[id])}</span>
            </span>
          </Tooltip>
        ))}
      </div>}

      <div className="tft-recap-inspector-stats">
        <h4>Average place</h4>
        {offline ? (
          <p className="tft-recap-note">Rank stats are offline right now. Your other recap chapters are still available.</p>
        ) : (
          <>
            {level != null && levelStats && <div className="tft-recap-stat-row">
              <div><b>Level {level}</b><small>{sampleOf(levelQuery)} · All boards ({levelStats.games.toLocaleString("en-US")})</small></div>
              <strong>{levelStats.avg.toFixed(2)}</strong>
            </div>}
            {unitValid && <div className="tft-recap-stat-row">
              <div>
                <b>{unit.stars ? `${unit.stars}-star ` : ""}{unitName}{level != null ? ` at level ${level}` : ""}</b>
                <small>{sampleOf(unitQuery)} · {heldItems.length >= 3 ? "Any three items" : "Any items"} ({unitValid.games.toLocaleString("en-US")})</small>
              </div>
              <strong>{unitValid.avg.toFixed(2)}</strong>
            </div>}
            {itemsStats && itemsStats.games >= RANK_MIN_BOARDS && <div className="tft-recap-stat-row">
              <div>
                <b>Same {heldItems.length === 1 ? "item" : `${heldItems.length} items`} on {unitName}</b>
                <small>{sampleOf(itemsQuery)} · All stars and levels ({itemsStats.games.toLocaleString("en-US")})</small>
              </div>
              <strong>{itemsStats.avg.toFixed(2)}</strong>
            </div>}
            {loading && !levelStats && !unitValid && !itemsStats && (
              <p className="tft-recap-note">Loading {rankInfo.label} boards...</p>
            )}
            {!loading && !unitValid && !itemsStats && !levelStats && (
              <p className="tft-recap-note">No rank data for {unitName} yet.</p>
            )}
            {!loading && !unitValid && levelStats && unitCount != null && (
              <p className="tft-recap-note">
                {unitCount === 0
                  ? `No boards matched ${unitName} at this setup, showing level ${level} alone.`
                  : `Under ${RANK_MIN_BOARDS} boards for ${unitName} at this setup, showing level ${level} alone.`}
              </p>
            )}
            <p className="tft-recap-note">
              You placed {ordinal(game.placement)}. Source: MetaTFT.
            </p>
          </>
        )}
      </div>
    </aside>
  </div>;
}
