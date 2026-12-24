import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import { Dialog } from "radix-ui";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "@/components/icons/lucide";
import { durationLabel, placeTone, traitTone, type LpPoint, type Rank, type SavedGame } from "./dashboardModel";
import { assetName, type Assets } from "./model";
import { finishOwnBoard, finishPlaceTitle } from "./tftFinish";
import { Portrait } from "./TftDashUnits";
import { TraitChip } from "./TftBoard";
import { Place } from "./TftPlace";
import {
  RANK_MIN_BOARDS,
  buildCarryRankQuestion,
  buildLevelRankQuestion,
  formatResultAverage,
  goldFinding,
  rollsAfterStars,
  isTrackedGame,
  pickStableChapter,
  rankPresetForTier,
  recapBoardUnits,
  resultBasisLabel,
  resultFinding,
  selectRankSample,
  biggestRolldown,
  shopLuckFinding,
  usualStats,
  type ChapterId,
} from "./tftRecap";
import { useExplorer } from "./useExplorer";
import { summarize } from "./explorerStats";
import { rankLabel } from "./explorerQuery";
import { GoldDetail, RankDetail, ShopLuckDetail } from "./TftRecapDetails";
import "./tft-recap.css";

type Box = { top: number; left: number; width: number; height: number };

function queueLabel(queue: string) {
  return queue === "double" ? "Double Up" : queue === "ranked" ? "Ranked" : "TFT";
}

function ordinal(place: number) {
  return ["1st", "2nd", "3rd"][place - 1] ?? `${place}th`;
}

/** Count a headline number up once, stopping immediately on user click/key or reduced motion. */
function useCountUp(target: number | null, reduced: boolean, cutShort: boolean, key: string, ms = 360) {
  const [value, setValue] = useState<number | null>(() => (target == null || reduced || cutShort ? target : 0));
  useEffect(() => {
    if (target == null || reduced || cutShort) {
      setValue(target);
      return;
    }
    setValue(0);
    let raf = 0;
    let started = 0;
    const tick = (time: number) => {
      if (!started) started = time;
      const q = Math.min(1, (time - started) / ms);
      const eased = 1 - (1 - q) ** 3;
      setValue(Math.round(target * eased));
      if (q < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced, cutShort, key, ms]);
  return value;
}

export function TftRecapView({
  game,
  games = [],
  ranked = null,
  assets,
  origin,
  reduced,
  onClose,
  escRef,
}: {
  game: SavedGame;
  lp?: LpPoint[];
  games?: SavedGame[];
  ranked?: Rank | null;
  assets?: Assets;
  origin: "finish" | "history";
  reduced: boolean;
  onClose: () => void;
  escRef?: MutableRefObject<(() => void) | null>;
}) {
  const tracked = isTrackedGame(game);
  const units = useMemo(() => recapBoardUnits(game, assets), [game, assets]);
  const carry = units[0] ?? null;
  const ownBoard = useMemo(() => finishOwnBoard(game), [game]);
  const duration = useMemo(() => durationLabel(game.duration), [game.duration]);
  const res = useMemo(() => resultFinding(game, games), [game, games]);
  const usual = useMemo(() => usualStats(game, games), [game, games]);
  const gold = useMemo(() => goldFinding(game, games, assets), [game, games, assets]);
  const afterStars = useMemo(() => rollsAfterStars(game, assets), [game, assets]);
  const shop = useMemo(() => shopLuckFinding(game, assets), [game, assets]);
  const rankInfo = useMemo(() => (game.queue === "ranked" ? rankPresetForTier(ranked) : null), [game.queue, ranked]);

  // Rank chapter data via existing explorerQuery + useExplorer + explorerStats.
  const rankCarryQ = useMemo(() => {
    if (!rankInfo || !carry) return { ...buildLevelRankQuestion(8, "diamond_plus"), terms: [] };
    return buildCarryRankQuestion(carry, game.level, rankInfo.preset);
  }, [rankInfo, carry, game.level]);
  const rankLevelQ = useMemo(() => {
    if (!rankInfo || game.level == null || game.level < 4 || game.level > 11) {
      return { ...buildLevelRankQuestion(8, "diamond_plus"), terms: [] };
    }
    return buildLevelRankQuestion(game.level, rankInfo.preset);
  }, [rankInfo, game.level]);

  const carryQuery = useExplorer(rankCarryQ, "teams", "", false);
  const levelQuery = useExplorer(rankLevelQ, "teams", "", false);
  const carryStats = useMemo(() => (carryQuery.answer ? summarize(carryQuery.answer.total) : null), [carryQuery.answer]);
  const levelStats = useMemo(() => (levelQuery.answer ? summarize(levelQuery.answer.total) : null), [levelQuery.answer]);
  const rankSample = useMemo(() => selectRankSample(carryStats, levelStats), [carryStats, levelStats]);
  const rankUsedFallback = rankSample.kind === "level_fallback";
  const rankStats = rankSample.stats;
  const rankCarryCount = carryQuery.answer ? (carryStats?.games ?? 0) : null;
  const rankAnswer = (rankSample.kind === "carry" ? carryQuery : levelQuery).answer;
  const rankPatch = rankAnswer?.patch ?? null;
  const rankUsedLabel = rankLabel(rankAnswer?.ranksUsed ?? rankInfo?.preset ?? "");

  const chapters = useMemo(() => {
    const list: { id: ChapterId; label: string; strength: number }[] = [];
    if (res || !tracked) list.push({ id: "result", label: "Result", strength: res?.strength ?? 0 });
    if (gold) list.push({ id: "gold", label: "Gold", strength: gold.strength });
    if (tracked && shop) list.push({ id: "shop", label: "Shop luck", strength: shop.strength });
    if (rankInfo) list.push({ id: "rank", label: rankInfo.boardsLabel, strength: rankStats ? 40 : 5 });
    if (!list.length) list.push({ id: "result", label: "Result", strength: 0 });
    return list;
  }, [res, tracked, gold, shop, rankInfo, rankStats]);

  const [selected, setSelected] = useState<{ gameId: number; chapter: ChapterId }>(() =>
    pickStableChapter(null, game.id, chapters.map(entry => ({ id: entry.id, strength: entry.strength }))));
  const current = useMemo(
    () => pickStableChapter(selected, game.id, chapters.map(entry => ({ id: entry.id, strength: entry.strength }))),
    [selected, game.id, chapters],
  );
  const chapter = current.chapter;
  const [detail, setDetail] = useState(false);
  const [cutShort, setCutShort] = useState(false);
  const [watchRound, setWatchRound] = useState<string | null>(null);
  const tabRefs = useRef<Map<ChapterId, HTMLButtonElement>>(new Map());
  const detailOpenerRef = useRef<HTMLButtonElement | null>(null);
  const detailWrapRef = useRef<HTMLDivElement | null>(null);
  const restoreDetailFocusRef = useRef(false);

  useEffect(() => {
    if (current.gameId !== selected.gameId || current.chapter !== selected.chapter) {
      setSelected(current);
      if (current.chapter !== selected.chapter) setDetail(false);
    }
  }, [current, selected]);

  useEffect(() => {
    if (detail) {
      const wrap = detailWrapRef.current;
      // A refresh can remove the focused round, which drops focus to the page. Never take it from another control.
      if (!wrap || wrap.contains(document.activeElement) || document.activeElement instanceof HTMLButtonElement) return;
      const target = wrap.querySelector<HTMLElement>(
        '[role="option"][aria-selected="true"], .tft-recap-hex-stop[aria-selected="true"], .tft-recap-detail-empty button',
      ) ?? wrap;
      target.focus({ preventScroll: true });
      return;
    }
    if (restoreDetailFocusRef.current) {
      restoreDetailFocusRef.current = false;
      (detailOpenerRef.current ?? tabRefs.current.get(chapter))?.focus({ preventScroll: true });
    }
  }, [detail, chapter, game.track]);

  const rolldown = tracked && gold ? biggestRolldown(game.track) : null;
  const watchRolldown = () => {
    switchChapter("gold");
    setWatchRound(rolldown);
    setDetail(true);
  };

  const openDetail = () => {
    setWatchRound(null);
    setCutShort(true);
    restoreDetailFocusRef.current = true;
    setDetail(true);
  };

  const closeDetail = useCallback(() => {
    setCutShort(true);
    setDetail(false);
  }, []);

  const handleEsc = useCallback(() => {
    setCutShort(true);
    if (detail) {
      closeDetail();
      return;
    }
    onClose();
  }, [detail, closeDetail, onClose]);

  useEffect(() => {
    if (!escRef) return;
    escRef.current = handleEsc;
    return () => { escRef.current = null; };
  }, [escRef, handleEsc]);

  const switchChapter = (next: ChapterId) => {
    restoreDetailFocusRef.current = false;
    setCutShort(true);
    setDetail(false);
    setSelected({ gameId: game.id, chapter: next });
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = chapters.findIndex(c => c.id === chapter);
    let next = -1;
    if (event.key === "ArrowRight") next = (index + 1) % chapters.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + chapters.length) % chapters.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = chapters.length - 1;
    if (next < 0) return;
    event.preventDefault();
    const target = chapters[next];
    switchChapter(target.id);
    tabRefs.current.get(target.id)?.focus();
  };

  const goldTarget = gold ? gold.numbers.gold : null;
  const shownGold = useCountUp(chapter === "gold" && !detail ? goldTarget : null, reduced, cutShort, `${game.id}-gold`);

  const lpDelta = game.lp_delta != null && Number.isFinite(game.lp_delta) ? game.lp_delta : null;
  const activeTraits = ownBoard.traits.slice(0, 4);
  const detailLabel = detail && chapter === "gold"
    ? "Back to gold"
    : detail && chapter === "shop"
      ? "Back to shop luck"
      : detail && chapter === "rank"
        ? `Back to ${rankInfo?.boardsLabel ?? "rank"}`
        : null;

  const barNote = useMemo(() => {
    if (chapter === "gold") {
      if (!tracked) return "Final gold comes from the match record.";
      if (usual.needed > 0) return `${usual.needed} more tracked ${usual.needed === 1 ? "game" : "games"} needed for your usual.`;
      return "Gold compared with your last 20 games.";
    }
    if (chapter === "shop") return "Estimate only. Other players’ copies are unknown.";
    if (chapter === "rank" && rankInfo) {
      return [rankUsedLabel, rankPatch ? `Patch ${rankPatch}` : null, "MetaTFT"].filter(Boolean).join(" · ");
    }
    if (!tracked) return "Final board only";
    return res ? `Compared with ${resultBasisLabel(res.numbers.games, game.queue)}.` : "";
  }, [chapter, usual.needed, rankInfo, rankUsedLabel, rankPatch, tracked, res, game.queue]);

  const untrackedNote = !tracked
    ? "The overlay didn’t track this game. Its rounds, rolls and shop offers weren’t recorded."
    : null;

  const carryName = carry ? assetName(carry.api_name, assets?.champions[carry.api_name]) : null;
  const rankHeading = rankStats
    ? `${ordinal(game.placement)} against a ${rankStats.avg.toFixed(2)} average`
    : carryQuery.busy || levelQuery.busy
      ? `Loading ${rankInfo?.boardsLabel ?? "rank data"}…`
      : carryQuery.failure === "offline" && levelQuery.failure === "offline"
        ? "Rank stats offline"
        : `No ${rankInfo?.label ?? "rank"} data yet`;

  const chapterOverview = () => {
    if (chapter === "gold" && gold) {
      const headline = gold.kind === "unspent"
        ? `${shownGold ?? gold.numbers.gold} gold left unspent`
        : gold.kind === "low_odds_roll"
          ? `${gold.partial ? "At least " : ""}${shownGold ?? gold.numbers.gold} gold rolled at level ${gold.numbers.level}`
          : gold.label;
      return <div className="tft-recap-finding" key="gold">
        <h2>{headline}</h2>
        {gold.kind === "unspent" && gold.numbers.usual != null && gold.numbers.delta != null && (
          <p className="tft-recap-lead">
            You usually finish with <b className="is-gold">{Math.round(gold.numbers.usual)} gold</b>.{" "}
            {gold.numbers.delta > 0
              ? <>This time you held <b className="is-gold">{Math.round(gold.numbers.delta)} more</b>.</>
              : <>This time you held <b className="is-gold">{Math.round(Math.abs(gold.numbers.delta))} less</b>.</>}
          </p>
        )}
        {gold.kind === "low_odds_roll" && gold.numbers.rolls != null && gold.numbers.oddsPct != null && (
          <p className="tft-recap-lead">
            {gold.partial ? "At least " : ""}<b className="is-gold">{gold.numbers.rolls} rolls</b> at level {gold.numbers.level}, where each slot had a <b className="is-gold">{gold.numbers.oddsPct}%</b> chance for a {assets?.champion_costs[carry?.api_name ?? ""] ?? ""}-cost.
          </p>
        )}
        {gold.kind === "level8" && gold.numbers.usualLevel8 && (
          <p className="tft-recap-lead">You usually reached level 8 at <b className="is-gold">{gold.numbers.usualLevel8}</b>.</p>
        )}
        {gold.kind === "peak" && gold.numbers.round && (
          <p className="tft-recap-lead">Highest recorded bank was at <b className="is-gold">{gold.numbers.round}</b>.</p>
        )}
        {afterStars && (afterStars.rolls > 0 || !afterStars.atLeast) && <p className="tft-recap-lead">
          Your last 3-star came in <b className="is-gold">{afterStars.last.round.round}</b>.{" "}
          {afterStars.rolls > 0
            ? <>You rolled {afterStars.atLeast ? "at least " : ""}<b className="is-gold">{afterStars.rolls * 2} more gold</b> after it.</>
            : "You didn’t roll again after it."}
        </p>}
        {res && <p className="tft-recap-sub">You placed <b>{ordinal(game.placement)}</b>, {res.kind === "below" ? "below" : res.kind === "above" ? "above" : "near"} your <b>{formatResultAverage(res.numbers.avgPlace)}</b> average over {resultBasisLabel(res.numbers.games, game.queue)}.</p>}
        {tracked ? <div className="tft-recap-cta">
          <Button ref={detailOpenerRef} type="button" className="tft-recap-primary" onClick={openDetail}>
            {gold.kind === "low_odds_roll" ? `See the ${gold.focusRound} rolldown` : `See ${gold.focusRound} and round track`}
          </Button>
        </div> : <p className="tft-recap-untracked">{untrackedNote}</p>}
      </div>;
    }

    if (chapter === "shop" && shop) {
      const chancePct = shop.kind === "lucky"
        ? Math.max(1, Math.round(shop.numbers.highChance * 100))
        : Math.max(1, Math.round(shop.numbers.lowChance * 100));
      return <div className="tft-recap-finding" key="shop">
        <h2>{shop.label}</h2>
        <p className="tft-recap-lead">
          {shop.partial || shop.numbers.unreadSlots > 0 ? `The ${shop.numbers.shops} shops the overlay read offered` : "Your shops offered"} {shop.name} <b className="is-gold">{shop.numbers.seen} {shop.numbers.seen === 1 ? "time" : "times"}</b>.
          {" "}The odds predicted <b className="is-gold">{shop.numbers.expected.toFixed(1)} copies</b>.
        </p>
        {shop.kind === "unlucky" && (
          <p className="tft-recap-sub">About {chancePct}% of {shop.partial ? "samples this size" : "comparable games"} would show {shop.numbers.seen} {shop.numbers.seen === 1 ? "copy" : "copies"} or fewer.</p>
        )}
        {shop.kind === "lucky" && (
          <p className="tft-recap-sub">About {chancePct}% of comparable games would show {shop.numbers.seen} {shop.numbers.seen === 1 ? "copy" : "copies"} or more.</p>
        )}
        {shop.kind === "normal" && (
          <p className="tft-recap-sub">Right in line with the {shop.numbers.slots} readable slots seen this game.</p>
        )}
        {shop.kind === "partial" && (
          <p className="tft-recap-sub">Some shops went by unread, so this game’s luck can’t be judged.</p>
        )}
        {shop.kind === "insufficient" && (
          <p className="tft-recap-sub">Under 2 expected copies, so the sample is too small for a luck label.</p>
        )}
        <div className="tft-recap-cta">
          {rolldown && <Button type="button" className="tft-recap-primary" onClick={watchRolldown}>
            Watch the {rolldown} rolldown
          </Button>}
          <Button ref={detailOpenerRef} type="button" variant={rolldown ? "outline" : undefined} className={rolldown ? "tft-recap-btn" : "tft-recap-primary"} onClick={openDetail}>
            See the shop odds
          </Button>
        </div>
      </div>;
    }

    if (chapter === "rank" && rankInfo) {
      return <div className="tft-recap-finding" key="rank">
        <h2>{rankHeading}</h2>
        {rankStats && (
          <p className="tft-recap-lead">
            {rankUsedFallback
              ? <> {rankUsedLabel} boards at <b className="is-gold">level {game.level}</b> averaged <b className="is-gold">{rankStats.avg.toFixed(2)}</b>.</>
              : carryName
                ? <>{rankUsedLabel} boards with {carry?.stars ? `${carry.stars}-star ` : ""}{(carry?.items?.length ?? 0) >= 3 ? "three-item " : ""}{carryName}{game.level != null ? ` at level ${game.level}` : ""} averaged <b className="is-gold">{rankStats.avg.toFixed(2)}</b>.</>
                : <>{rankUsedLabel} boards averaged <b className="is-gold">{rankStats.avg.toFixed(2)}</b>.</>}
          </p>
        )}
        {rankUsedFallback && carryName && rankCarryCount != null && (
          <p className="tft-recap-sub">
            {rankCarryCount === 0
              ? `No boards matched ${carryName} at this setup, so this compares level ${game.level} alone.`
              : `Under ${RANK_MIN_BOARDS} boards matched ${carryName} at this setup, so this compares level ${game.level} alone.`}
          </p>
        )}
        {untrackedNote && <p className="tft-recap-untracked">{untrackedNote}</p>}
        <div className="tft-recap-cta">
          <Button ref={detailOpenerRef} type="button" className="tft-recap-primary" onClick={openDetail}>
            Inspect final board
          </Button>
        </div>
      </div>;
    }

    return <div className="tft-recap-finding" key="result">
      <div className="tft-recap-result-place" data-tone={placeTone(game.placement)}>
        <Place place={game.placement} />
      </div>
      <h2>{res ? res.label : finishPlaceTitle(game.placement)}</h2>
      {res ? (
        <p className="tft-recap-lead">
          You placed <b className="is-gold">{ordinal(game.placement)}</b>, averaging <b className="is-gold">{formatResultAverage(res.numbers.avgPlace)}</b> over {resultBasisLabel(res.numbers.games, game.queue)}.
        </p>
      ) : (
        <p className="tft-recap-lead">
          {game.level != null ? `Level ${game.level}` : ""}{game.level != null && duration ? " · " : ""}{duration ?? ""}
        </p>
      )}
      {activeTraits.length > 0 && (
        <div className="tft-recap-traits">
          {activeTraits.map(trait => <TraitChip key={trait.api_name} compact={false} focusable={false}
            row={{ id: trait.api_name, count: trait.count ?? undefined, tone: traitTone(trait.style), active: true }}
            asset={assets?.traits[trait.api_name]} />)}
        </div>
      )}
      {untrackedNote && <p className="tft-recap-untracked">{untrackedNote}</p>}
      {rankInfo && (
        <div className="tft-recap-cta">
          <Button type="button" variant="outline" className="tft-recap-btn" onClick={() => switchChapter("rank")}>
            See {rankInfo.boardsLabel}
          </Button>
        </div>
      )}
    </div>;
  };

  return <div
    className="tft-recap-shell"
    data-reduced={reduced || undefined}
    data-detail={detail || undefined}
    data-cut={cutShort || undefined}
    data-chapter={chapter}
    onClick={() => { if (!cutShort) setCutShort(true); }}
  >
    <header className="tft-recap-top">
      <button type="button" className="tft-recap-back" onClick={handleEsc}>
        <ChevronLeft size={16} aria-hidden />
        <span>{detail ? (detailLabel ?? "Back") : origin === "finish" ? "Match finish" : "Back to match"}</span>
      </button>

      <div className="tft-recap-strip" aria-label="Match summary">
        <strong className="tft-recap-strip-place">{ordinal(game.placement)}</strong>
        {lpDelta != null && <b className={lpDelta >= 0 ? "up" : "down"}>{lpDelta > 0 ? "+" : ""}{lpDelta} LP</b>}
        <span className="tft-recap-strip-meta">
          <span>{queueLabel(game.queue)}</span>
          {game.level != null && <span>Level {game.level}</span>}
          {duration && <span>{duration}</span>}
        </span>
      </div>

      <Button type="button" variant="outline" size="sm" className="tft-recap-btn tft-recap-close" onClick={onClose}>
        Close recap
      </Button>
    </header>

    <div className="tft-recap-main">
      {!detail ? (
        <div className="tft-recap-overview">
          {units.length > 0 && (
            <div className="tft-recap-board-fan" aria-label="Final board">
              {units.map((unit, index) => (
                <span
                  key={`${unit.api_name}-${index}`}
                  className="tft-recap-fan-unit"
                  data-carry={index === 0 || undefined}
                  style={{ "--fan-i": index, "--fan-n": units.length } as CSSProperties}
                >
                  <Portrait unit={index === 0 ? unit : { ...unit, items: [] }} assets={assets} tips />
                </span>
              ))}
            </div>
          )}
          <div className="tft-recap-stage-body" aria-live="polite">
            {chapterOverview()}
          </div>
        </div>
      ) : (
        <div ref={detailWrapRef} tabIndex={-1} className="tft-recap-detail-body">
          {chapter === "gold" && (
            <GoldDetail
              game={game}
              assets={assets}
              initialRound={watchRound ?? gold?.focusRound ?? game.track?.rounds[game.track.rounds.length - 1]?.round ?? ""}
              reduced={reduced}
              usual={usual}
              onBack={closeDetail}
            />
          )}
          {chapter === "shop" && shop && (
            <ShopLuckDetail finding={shop} assets={assets} />
          )}
          {chapter === "rank" && rankInfo && (
            <RankDetail game={game} units={units} rankInfo={rankInfo} assets={assets} />
          )}
        </div>
      )}
    </div>

    <footer className="tft-recap-bar">
      {chapters.length > 1 ? (
        <div className="tft-recap-chapters" role="tablist" aria-label="Recap chapters" onKeyDown={onTabKeyDown}>
          {chapters.map(entry => {
            const active = entry.id === chapter;
            return <button
              key={entry.id}
              ref={node => { if (node) tabRefs.current.set(entry.id, node); else tabRefs.current.delete(entry.id); }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              className="tft-recap-chapter-tab"
              onClick={() => switchChapter(entry.id)}
            >
              {entry.label}
            </button>;
          })}
        </div>
      ) : (
        <span className="tft-recap-bar-label">{barNote}</span>
      )}

      <div className="tft-recap-bar-right">
        {chapters.length > 1 && barNote && <p className="tft-recap-bar-note">{barNote}</p>}
        {detail && detailLabel && (
          <Button type="button" variant="outline" size="sm" className="tft-recap-btn" onClick={closeDetail}>
            {detailLabel}
          </Button>
        )}
      </div>
    </footer>
  </div>;
}

const MAIN = 'main.dashboard-main[aria-label="TFT"]';

function measureMain(): Box | null {
  const main = document.querySelector<HTMLElement>(MAIN);
  if (!main) return null;
  const rect = main.getBoundingClientRect();
  return { top: rect.top, left: rect.left, width: rect.width, height: rect.height };
}

function sameBox(a: Box | null, b: Box | null) {
  return Boolean(a && b && a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height);
}

/** Standalone full-screen recap dialog opened from Match history. */
export function TftRecap({
  game,
  lp = [],
  games = [],
  ranked = null,
  assets,
  art,
  reduced,
  onClose,
  returnFocusTo,
}: {
  game: SavedGame;
  lp?: LpPoint[];
  games?: SavedGame[];
  ranked?: Rank | null;
  assets?: Assets;
  art: string | null;
  reduced: boolean;
  onClose: () => void;
  returnFocusTo?: HTMLElement | null;
}) {
  const [box, setBox] = useState<Box | null>(() => measureMain());
  const escRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const sync = () => setBox(previous => {
      const next = measureMain();
      return next && !sameBox(previous, next) ? next : previous;
    });
    sync();
    window.addEventListener("resize", sync);
    const main = document.querySelector<HTMLElement>(MAIN);
    const observer = main && typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    if (main) observer?.observe(main);
    return () => {
      window.removeEventListener("resize", sync);
      observer?.disconnect();
    };
  }, []);

  const content = <Dialog.Root open modal={false} onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Content
        className="tft-finish tft-recap-dialog"
        data-reduced={reduced || undefined}
        style={box ? { top: box.top, left: box.left, width: box.width, height: box.height } : undefined}
        onEscapeKeyDown={event => {
          event.preventDefault();
          event.stopPropagation();
          if (escRef.current) escRef.current();
          else onClose();
        }}
        onInteractOutside={event => {
          // Keep the title bar and sidebar clickable without double-closing before their handlers run.
          event.preventDefault();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // Skip focus restore if another recap already reopened or dashboard is still inert.
          if (document.querySelector(".tft-recap-dialog")) return;
          const target = returnFocusTo?.isConnected
            ? returnFocusTo
            : document.querySelector<HTMLElement>(`.tft-match-entry[data-game-id="${game.id}"] .tft-recap-open`)
              ?? document.querySelector<HTMLElement>(`.tft-match-entry[data-game-id="${game.id}"] .tft-match`);
          if (!target || target.closest("[inert]")) return;
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: "nearest" });
        }}
      >
        <div
          style={{ display: "contents" }}
          onKeyDown={event => {
            // Keep Radix FocusScope from looping Tab/Shift+Tab so keyboard users can reach TitleBar and Sidebar.
            if (event.key === "Tab") event.stopPropagation();
          }}
        >
        <Dialog.Title className="tft-finish-sr">Match recap, {finishPlaceTitle(game.placement)}</Dialog.Title>
        <div className="tft-finish-backdrop" aria-hidden>
          {art && <div className="tft-finish-art" style={{ backgroundImage: `url("${art}")` }} />}
          <div className="tft-finish-shade tft-recap-shade" />
        </div>
        <TftRecapView
          game={game}
          lp={lp}
          games={games}
          ranked={ranked}
          assets={assets}
          origin="history"
          reduced={reduced}
          onClose={onClose}
          escRef={escRef}
        />
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;

  return createPortal(content, document.body);
}
