import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Ban, LockKeyhole, Sparkles } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { SearchIcon } from "./ui/icons";
import type { TierListView, TierRow } from "../runes/types";
import type { RecommendedPick, RecommendedPicks } from "./types";
import { EmptyState, Notice, Skeleton } from "./ui/States";
import { Tooltip } from "./ui/Tooltip";
import { allChampions, enemyRoleWeights, searchChampions, type Draft, type SuggestionTab } from "./champ-select-model";
import { ANSWERS, CHAMPION_IDS, VARIATIONS } from "./compsData";
import { computeDraftPicks, draftAllies, extractProCombos, extractProLaneCounters, matchupTableKey, MIN_COUNTER_GAMES, requiredMatchupKeys, type DraftPickCard } from "./draftPicksModel";
import { PickCard, type PickCardData } from "./PickCard";
import { useDraftMatchups } from "./useDraftMatchups";
import type { DraftSelect } from "./useDraftSelect";
import { percent, playerName } from "./ranked5s/draft";
import type { Scouting } from "./ranked5s/useScouting";

type CuratedState = { key: string; picks: RecommendedPick[]; message: string; ready: boolean };
const TABS: [SuggestionTab, string][] = [["recommended", "Recommended"], ["all", "All"]];
const SCOUTED_TABS: [SuggestionTab, string][] = [["all", "All"], ["recommended", "Best"], ["counters", "Counters"]];
const MAX_COUNTERS = 14;
const PRO_COMBOS = extractProCombos(VARIATIONS);
const PRO_LANE_COUNTERS = extractProLaneCounters(ANSWERS, CHAMPION_IDS);

function toPlainCard(pick: { championId: number; name: string; winPct?: number; games?: number; reason?: string }): PickCardData {
  return {
    championId: pick.championId, name: pick.name, winPct: pick.winPct ?? NaN, games: pick.games ?? 0,
    curatedReason: pick.reason, shownAlly: [], shownEnemy: [], overflow: [], overflowSide: "enemy",
    warning: null, shortReason: "", ariaDescription: pick.reason ?? "",
  };
}

function cardsSignature(cards: readonly PickCardData[]): string {
  return cards.map(c => {
    const a = c.shownAlly.map(b => `${b.kind}:${b.targetId}:${Number(b.locked)}`).join(",");
    const e = c.shownEnemy.map(b => `${b.kind}:${b.targetId}:${Number(b.locked)}`).join(",");
    return `${c.championId}|${c.shortReason}|${c.warning?.targetId ?? 0}|${a}|${e}|${c.overflow.length}`;
  }).join(";");
}

function captureRects(grid: HTMLElement | null): Map<number, DOMRect> {
  const rects = new Map<number, DOMRect>();
  if (!grid) return rects;
  for (const el of grid.querySelectorAll<HTMLElement>("[data-champ-id]")) {
    const id = Number(el.dataset.champId);
    if (id > 0) rects.set(id, el.getBoundingClientRect());
  }
  return rects;
}

/** A card click declares intent; its separate Lock in button selects and locks. */
export function PickSuggestions({ role, tier, draft = null, roleLists = {}, enemyIds = [], taken, names, tanks = null, hovered: pickHover, tierList, controls, canLock, banTurn, pickable, select, scouted = false, scouting = null }: {
  role: string; tier: string; draft?: Draft | null; roleLists?: Record<string, TierRow[]>; enemyIds?: number[];
  taken: Set<number>; names: Map<number, string>; tanks?: ReadonlySet<number> | null; hovered: number;
  tierList: (position: string, tier: string) => Promise<TierListView>;
  controls: ReactNode; canLock: boolean; banTurn?: number; pickable: Set<number>; select: DraftSelect;
  /** A Ranked 5s draft: opens on All, offers Counters, and the scouting decides who is in your lane. */
  scouted?: boolean; scouting?: Scouting | null;
}) {
  const { pending, locking, notice } = select;
  const [chosenTab, setTab] = useState<SuggestionTab | null>(null);
  const tab = chosenTab ?? (scouted ? "all" : "recommended");
  const [query, setQuery] = useState("");

  const [curatedCache] = useState(() => new Map<string, CuratedState>());
  const [curated, setCurated] = useState<CuratedState | null>(null);
  const [fetchedTier, setFetchedTier] = useState<{ key: string; rows: TierRow[] }>({ key: "", rows: [] });

  const roleKey = `${role}:${tier}`;
  const validRole = !!role && role !== "none";

  useEffect(() => {
    if (!validRole) { setCurated({ key: roleKey, picks: [], message: "Choose your role.", ready: true }); return; }
    const cached = curatedCache.get(roleKey);
    if (cached) { setCurated(cached); return; }
    let live = true;
    setCurated(null);
    void invoke<RecommendedPicks>("recommended_picks", { role, tier })
      .then(result => {
        const value: CuratedState = {
          key: roleKey, picks: result.picks ?? [], ready: true,
          message: result.status === "no_curated_list" ? "No curated list available for this role and patch." : "",
        };
        curatedCache.set(roleKey, value);
        if (live) setCurated(value);
      })
      .catch(reason => { if (live) setCurated({ key: roleKey, picks: [], message: String(reason), ready: true }); });
    return () => { live = false; };
  }, [roleKey]);

  const propRows = roleLists[role];
  const needsTierFetch = validRole && !(propRows && propRows.length > 0) && (tab === "all" || !!query.trim() || !!draft);
  useEffect(() => {
    if (!needsTierFetch || fetchedTier.key === roleKey) return;
    let live = true;
    void tierList(role, tier)
      .then(view => { if (live) setFetchedTier({ key: roleKey, rows: view.rows ?? [] }); })
      .catch(() => { if (live) setFetchedTier({ key: roleKey, rows: [] }); });
    return () => { live = false; };
  }, [roleKey, needsTierFetch]);

  const roleTierRows = propRows && propRows.length > 0 ? propRows : (fetchedTier.key === roleKey ? fetchedTier.rows : []);
  const banning = banTurn !== undefined;
  const hovered = banning ? banTurn : pickHover;
  const ownedOrFree = (id: number) => banning || !pickable.size || pickable.has(id);

  const allies = useMemo(() => (validRole ? draftAllies(draft, roleLists) : []), [draft, roleLists, validRole]);
  const enemies = useMemo(() => {
    if (!validRole) return [];
    if (scouting) return scouting.enemyInfo;
    if (draft) return enemyRoleWeights(draft, roleLists);
    return enemyIds.filter(id => id > 0).map(id => ({ championId: id, locked: true, assignedRole: role, roles: [{ role, weight: 1 / Math.max(1, enemyIds.length) }] }));
  }, [scouting?.enemyInfo, draft, roleLists, enemyIds, role, validRole]);

  const matchupReqs = useMemo(() => requiredMatchupKeys(role, allies, enemies, banning), [role, allies, enemies, banning]);
  const tables = useDraftMatchups(tier, matchupReqs);

  const activeCurated = curated?.key === roleKey ? curated : null;
  const recommendedCards = useMemo<DraftPickCard[]>(() => {
    if (!validRole) return [];
    return computeDraftPicks({
      role, allies, enemies, tables, tierRows: roleTierRows, curated: activeCurated?.picks ?? [],
      combos: PRO_COMBOS, proCounters: PRO_LANE_COUNTERS, taken, pickable, names, tanks, myChampionId: pickHover, banning,
    });
  }, [validRole, role, allies, enemies, tables, roleTierRows, activeCurated, taken, pickable, names, tanks, pickHover, banning]);

  const recById = useMemo(() => new Map(recommendedCards.map(c => [c.championId, c])), [recommendedCards]);
  const allCards = useMemo<PickCardData[]>(() => (
    allChampions(names, roleTierRows, taken).filter(c => ownedOrFree(c.championId))
      .map(c => recById.get(c.championId) ?? toPlainCard(c))
  ), [names, roleTierRows, taken, pickable, banning, recById]);

  const counterId = scouted && enemyIds.length === 1 ? enemyIds[0] : 0;
  // The opponent's own table, so its lowest win rates are the best picks into it.
  const counterCards = useMemo<PickCardData[]>(() => (tables.get(matchupTableKey(counterId, role, role))?.rows ?? [])
    .filter(row => row.games >= MIN_COUNTER_GAMES && row.delta < 0 && !taken.has(row.championId) && ownedOrFree(row.championId))
    .sort((a, b) => a.delta - b.delta).slice(0, MAX_COUNTERS)
    .map(row => ({ ...(recById.get(row.championId) ?? toPlainCard({ championId: row.championId, name: names.get(row.championId) ?? "Champion" })), winPct: 100 - row.winPct, games: row.games })),
  [tables, counterId, role, taken, pickable, banning, recById, names]);

  const trimmedQuery = query.trim();
  const foundCards = useMemo<PickCardData[]>(() => {
    if (!trimmedQuery) return [];
    const tierById = new Map(roleTierRows.map(r => [r.championId, r]));
    return searchChampions(names, trimmedQuery, taken).filter(c => ownedOrFree(c.championId)).map(c => {
      const rec = recById.get(c.championId);
      if (rec) return rec;
      const row = tierById.get(c.championId);
      return toPlainCard({ ...c, winPct: row?.winPct, games: row?.games });
    });
  }, [trimmedQuery, names, taken, pickable, banning, recById, roleTierRows]);

  // Freeze grid order while pointer is over the grid, keyboard focus is inside, or hover/lock is pending.
  const [pointerOver, setPointerOver] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const frozen = !trimmedQuery && tab === "recommended" && (pointerOver || focusInside || pending > 0 || locking > 0);
  const resetKey = `${tab}:${roleKey}:${trimmedQuery}`;
  const lastReset = useRef(resetKey);
  const [shownRec, setShownRec] = useState<PickCardData[]>(recommendedCards);
  const [pendingUpdate, setPendingUpdate] = useState(false);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const oldRectsRef = useRef<Map<number, DOMRect>>(new Map());

  const liveSig = useMemo(() => cardsSignature(recommendedCards), [recommendedCards]);
  const shownSig = useMemo(() => cardsSignature(shownRec), [shownRec]);

  useEffect(() => {
    const contextChanged = lastReset.current !== resetKey;
    if (contextChanged) {
      lastReset.current = resetKey;
      setShownRec(recommendedCards);
      setPendingUpdate(false);
      return;
    }
    if (liveSig === shownSig) {
      setPendingUpdate(false);
      return;
    }
    if (shownRec.length === 0 || !frozen) {
      oldRectsRef.current = captureRects(gridRef.current);
      setShownRec(recommendedCards);
      setPendingUpdate(false);
    } else {
      setPendingUpdate(true);
    }
  }, [resetKey, liveSig, shownSig, frozen, recommendedCards, shownRec.length]);

  const applyRefresh = () => {
    oldRectsRef.current = captureRects(gridRef.current);
    setShownRec(recommendedCards);
    setPendingUpdate(false);
  };

  useLayoutEffect(() => {
    const prevRects = oldRectsRef.current;
    oldRectsRef.current = new Map();
    const grid = gridRef.current;
    if (!grid || !prevRects.size || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
    const moving: HTMLElement[] = [];
    for (const el of grid.querySelectorAll<HTMLElement>("[data-champ-id]")) {
      const prev = prevRects.get(Number(el.dataset.champId));
      const next = el.getBoundingClientRect();
      if (prev) {
        const dx = prev.left - next.left;
        const dy = prev.top - next.top;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
          el.style.transition = "none";
          el.style.transform = `translate(${dx}px, ${dy}px)`;
          moving.push(el);
        }
      } else {
        el.style.transition = "none";
        el.style.opacity = "0";
        el.style.transform = "scale(.96)";
        moving.push(el);
      }
    }
    if (!moving.length) return;
    void grid.offsetHeight;
    const raf = window.requestAnimationFrame(() => {
      for (const el of moving) {
        el.style.transition = "transform 220ms var(--ui-ease), opacity 180ms ease";
        el.style.transform = "";
        el.style.opacity = "";
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [shownRec]);

  const lockable = select.canCommit(hovered);
  const action = banning ? "Ban" : "Lock in";
  const actionName = scouted && lockable ? `${action} ${names.get(hovered) ?? "this champion"}` : action;
  const busy = pending > 0 || locking > 0;
  const visibleCards = trimmedQuery ? foundCards : tab === "all" ? allCards : tab === "counters" ? counterCards : shownRec;
  const loading = !trimmedQuery && tab === "recommended" && validRole && !activeCurated && visibleCards.length === 0;
  const lane = scouting?.lane ?? null;
  const laneName = lane ? playerName(lane.enemy) : "";
  const summary = tab === "counters" && !trimmedQuery
    ? counterId ? `Counters for ${names.get(counterId) ?? "your opponent"}${laneName && `, played by ${laneName}`}` : lane ? `Lane opponent likely ${laneName}, ${percent(lane.probability)}%` : ""
    : banning
    ? scouted ? "Choose a champion here or in Likely enemy picks" : "Ban phase: select a champion to ban"
    : tab === "all" && !trimmedQuery
      ? "Every champion in this role, A to Z"
      : enemies.length > 0 || allies.length > 0
        ? ""
        : "Safe blind picks for your role";

  return <section className={`fa-card cs-picks${scouted && banning ? " is-banning" : ""}`}>
    <div className="fa-section-heading cs-picks-head">
      <div className="cs-picks-tools is-left">{controls}</div>
      <Tooltip label={lockable ? `${action} ${names.get(hovered) ?? "this champion"}` : banning ? "Select a champion to ban" : canLock ? "Select a champion to lock in" : "Wait for your pick turn"}>
        <button type="button" className={`cs-lock-in${banning ? " is-ban" : ""}`} disabled={!lockable || busy} aria-busy={!!locking}
          onClick={() => void select.commit(hovered)}>
          {banning ? <Ban size={16} aria-hidden /> : <LockKeyhole size={16} aria-hidden />}
          <span>{locking ? (banning ? "Banning…" : "Locking…") : actionName}</span>
        </button>
      </Tooltip>
      <div className="cs-picks-tools">
        <SearchField
          wrapperClassName="cs-search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder={scouted ? "Search" : "Search champion"}
          aria-label="Search champion"
          onClear={() => setQuery("")}
          clearOnEscape
        />
        <div className="fa-seg" role="group" aria-label="Suggestions">
          {(scouted ? SCOUTED_TABS : TABS).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={tab === value && !trimmedQuery} onClick={() => { setTab(value); setQuery(""); }}>{label}</button>
          ))}
        </div>
      </div>
    </div>

    <div className="cs-status-strip">
      <span className="cs-status-summary">
        {[summary, [...tables.values()].some(table => table.stale) && "Using saved matchup data"].filter(Boolean).join(". ")}
      </span>
      <div className="cs-status-right">
        {pendingUpdate ? (
          <div className="cs-freeze-chip" role="status" aria-live="polite">
            <span className="cs-freeze-dot" aria-hidden="true" />
            <span>Updated</span>
            <button type="button" className="cs-freeze-refresh" onClick={applyRefresh}>Refresh</button>
          </div>
        ) : tab === "recommended" && !trimmedQuery ? (
          <div className="cs-legend" aria-label="Badge key">
            <span className="cs-legend-item"><span className="cs-legend-ring is-ally" aria-hidden="true" />Your team</span>
            <span className="cs-legend-item"><span className="cs-legend-ring is-enemy" aria-hidden="true" />Enemy</span>
            <span className="cs-legend-item"><span className="cs-legend-ring is-hover" aria-hidden="true" />Hovering</span>
          </div>
        ) : null}
      </div>
    </div>

    {notice && <Notice tone="error">{notice}</Notice>}

    {loading ? (
      <Skeleton label="Loading suggestions" rows={3} height={64} />
    ) : !visibleCards.length ? (
      <EmptyState
        icon={scouted ? <SearchIcon size={20} aria-hidden /> : <Sparkles size={20} aria-hidden />}
        title={trimmedQuery ? `No champion matches "${trimmedQuery}"` : tab === "counters" ? counterId ? "No counter data for this matchup" : "Waiting for your lane opponent" : activeCurated?.message || "No suggestions right now"}
        action={tab === "recommended" && !trimmedQuery && validRole ? <button type="button" className="fa-secondary" onClick={() => setTab("all")}>Open All champions</button> : undefined}
      >
        {trimmedQuery ? "Try a different name or clear the search box." : tab === "counters" ? undefined : validRole ? "Switch to All to browse every available champion in this role." : undefined}
      </EmptyState>
    ) : (
      <div
        ref={gridRef}
        className="cs-pick-grid"
        role="group"
        aria-label="Champion suggestions"
        tabIndex={0}
        onPointerEnter={e => { if (e.pointerType !== "touch") setPointerOver(true); }}
        onPointerLeave={() => setPointerOver(false)}
        // Keyboard focus only: a clicked card keeps focus and would freeze the list for the rest of the draft.
        onFocusCapture={e => { if (e.target.matches(":focus-visible")) setFocusInside(true); }}
        onBlurCapture={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusInside(false); }}
      >
        {visibleCards.map(pick => (
          <PickCard
            key={pick.championId}
            pick={pick}
            names={names}
            hovered={pick.championId === hovered}
            pending={pick.championId === pending}
            locking={pick.championId === locking}
            takenFrozen={frozen && (taken.has(pick.championId) || !ownedOrFree(pick.championId))}
            busy={busy}
            compact={scouted}
            onSelect={id => void select.hover(id)}
          />
        ))}
      </div>
    )}
  </section>;
}
