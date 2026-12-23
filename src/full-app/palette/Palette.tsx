import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "@/components/icons/lucide";
import type { ChampionOption } from "../../runes/types";
import type { Snapshot } from "../types";
import { RECENT_KEY, readRecents, remember, type Recent } from "../playerModel";
import type { Assets } from "../tft/model";
import { AUGMENT_TIERS, type AugmentTierName } from "../tft/augmentOdds";
import { COST_ICONS } from "../tft/toolIcons";
import { componentArt, TIER_ICON, toolArt } from "./art";
import { usePlayerSearch } from "./playerSearch";
import { PaletteOverview, type FooterEntry } from "./Overview";
import { PaletteResults } from "./ResultRows";
import { PaletteTool } from "./tools";
import {
  feedTool, moveActive, overviewCells, overviewGroups, pieceLabel, refuseMessage, stepBack, stepRow,
  toolComplete, toolDef, toolValues, type OverviewEntry, type PaletteGame, type ToolArg, type ToolId,
} from "./model";
import { committedTool, resolve, tryRows, type Result } from "./results";
import "./palette.css";

export type PaletteProps = {
  game: PaletteGame;
  champions: ChampionOption[];
  /** The app's visible page list, so pages hidden in the sidebar stay hidden here. */
  pages: string[];
  snapshot: Snapshot | null;
  assets: Assets | null;
  accountIcon?: string | null;
  launchLabel: string;
  onPickChampion: (champion: ChampionOption) => void;
  onPickPage: (page: string) => void;
  onPickPlayer: (riotId: string) => void;
  onOpenTftTable: (id: string) => void;
  onRestart: () => void;
  onRefresh: () => void;
  onSwitchAccount: () => void;
  onClose: (restoreFocus?: boolean) => void;
};

function PieceArt({ tool, value, index, all }: { tool: ToolId; value: ToolArg; index: number; all: ToolArg[] }) {
  if (tool === "augment-odds" && AUGMENT_TIERS.includes(value as AugmentTierName)) {
    return <img src={TIER_ICON[value as AugmentTierName]} alt="" />;
  }
  if (tool === "recipes") return <img src={componentArt(value as number)} alt="" />;
  if (tool === "shop") {
    return index === 0 && all.length > 1
      ? <img src={COST_ICONS[Math.min(Math.max(Number(value), 1), 5) - 1]} alt="" />
      : <span className="cp-piece-lv">{String(value)}</span>;
  }
  if (tool === "xp") return <span className="cp-piece-lv">{String(value)}</span>;
  if (tool === "pool") {
    const cost = Number(value);
    return cost <= 5
      ? <img src={COST_ICONS[Math.max(cost, 1) - 1]} alt="" />
      : <span className="cp-piece-lv">{String(value)}</span>;
  }
  if (tool === "player-damage") return <><span className="cp-piece-lv">{String(value)}</span><small>{index ? "units" : "stage"}</small></>;
  return <>{String(value)}</>;
}

/** One calm overview, a search list, and the six TFT tools that run inside the palette. */
export function Palette(props: PaletteProps) {
  const { game, onClose } = props;
  const [query, setQuery] = useState("");
  const [tool, setTool] = useState<ToolId | null>(null);
  const [args, setArgs] = useState<ToolArg[]>([]);
  const [note, setNote] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const noteTimer = useRef(0);
  const rowsId = "palette-results";
  const overId = "palette-overview";
  const search = usePlayerSearch(query, props.snapshot);
  const [recents, setRecents] = useState<Recent[]>(() => { try { return readRecents(localStorage.getItem(RECENT_KEY)); } catch { return []; } });

  useEffect(() => {
    input.current?.focus();
    const outside = (event: PointerEvent) => { if (!dialog.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [onClose]);
  useEffect(() => setActive(0), [query, tool]);

  const flash = (message: string) => {
    setNote(message);
    window.clearTimeout(noteTimer.current);
    noteTimer.current = window.setTimeout(() => setNote(""), 1800);
  };
  const save = (next: Recent[]) => {
    setRecents(next);
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Storage can be disabled; search still works. */ }
  };

  const enterTool = (id: ToolId, values: ToolArg[] = []) => {
    setTool(id); setArgs(values); setQuery(""); setNote("");
    window.requestAnimationFrame(() => input.current?.focus());
  };
  const toOverview = () => {
    if (!tool && !query) return false;
    setTool(null); setArgs([]); setQuery(""); setNote("");
    return true;
  };

  const mode = tool ? "tool" : query.trim() ? "search" : "over";

  const results = useMemo<Result[]>(() => mode === "search"
    ? resolveWithExamples(game, query, props.pages, props.assets, props.champions, search.players, props.launchLabel)
    : [], [mode, query, game, props.pages, props.assets, props.champions, search.players]);

  const groups = useMemo(() => mode === "over" ? overviewGroups(game, props.pages) : [], [mode, game, props.pages]);
  const entries = useMemo(() => groups.flatMap(group => group.entries), [groups]);
  const cells = useMemo(() => overviewCells(groups.map(group => group.entries.length), 3), [groups]);
  const footer = useMemo<FooterEntry[]>(() => [
    { id: "switch", name: "Switch account" },
    { id: "restart", name: props.launchLabel },
    { id: "refresh", name: "Refresh stats" },
  ], [props.launchLabel]);

  const openPage = (id: string) => {
    if (id.startsWith("TFT Tools:")) props.onOpenTftTable(id.slice("TFT Tools:".length));
    else if (id.startsWith("TFT Stats explorer:")) props.onPickPage(id);
    else props.onPickPage(id);
    onClose(true);
  };
  const runAction = (id: string) => {
    if (id === "switch") { onClose(); props.onSwitchAccount(); return; }
    if (id === "refresh") props.onRefresh(); else props.onRestart();
    onClose(true);
  };
  const openEntry = (entry: OverviewEntry) => {
    if (entry.kind === "tool") return enterTool(entry.id as ToolId);
    if (entry.kind === "loot") return enterTool("augment-loot");
    if (entry.kind === "table") return openPage(`TFT Tools:${entry.id}`);
    if (entry.kind === "page") return openPage(entry.id);
    runAction(entry.id);
  };

  const pick = (result: Result | undefined) => {
    if (!result) return;
    switch (result.kind) {
      case "page": return openPage(result.page);
      case "run": return enterTool(result.tool, result.values);
      case "unit": return openPage(`TFT Stats explorer:${result.id}`);
      case "ask": return openPage(`TFT Stats explorer:${result.id}:${result.variant}`);
      case "champion": props.onPickChampion(result.champion); save(remember(recents, { kind: "champion", champion: result.champion })); return onClose(true);
      case "player": save(remember(recents, { kind: "player", riotId: result.player.riotId })); props.onPickPlayer(result.player.riotId); return onClose(true);
      case "action": return runAction(result.action);
      case "table": return openPage(`TFT Tools:${result.id}`);
      case "try": setQuery(result.words.join(" ")); input.current?.focus(); return;
    }
  };

  const detail = tool ? toolDef(tool) : undefined;

  const onFieldChange = (text: string) => {
    if (tool) {
      if (tool === "augment-loot") return;
      const fed = feedTool(tool, args, text);
      setArgs(fed.args);
      if (fed.error) flash(fed.error);
      setQuery(fed.draft);
      return;
    }
    const committed = committedTool(game, text);
    if (committed) {
      enterTool(committed.id);
      if (committed.rest) {
        const id = committed.id;
        const fed = feedTool(id, [], committed.rest);
        setArgs(fed.args);
        setQuery(fed.draft);
        if (fed.error) flash(fed.error);
      }
      return;
    }
    setQuery(text);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (!toOverview()) onClose(true);
      return;
    }
    if (mode === "over") {
      if (event.key.startsWith("Arrow")) { event.preventDefault(); setActive(current => moveActive(cells, current, event.key)); }
      else if (event.key === "Enter") {
        event.preventDefault();
        const entry = active < entries.length ? entries[active] : footer[active - entries.length];
        if (entry) (active < entries.length ? openEntry(entry as OverviewEntry) : runAction(entry.id));
      }
      return;
    }
    if (mode === "search") {
      if (event.key === "ArrowDown") { event.preventDefault(); setActive(current => stepRow(current, results.length, 1)); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setActive(current => stepRow(current, results.length, -1)); return; }
      if (event.key === "Enter") { event.preventDefault(); pick(results[active]); return; }
      return;
    }
    if (!tool) return;
    if (event.key === "Backspace" && !query) {
      if (!args.length) { event.preventDefault(); setTool(null); setArgs([]); setNote(""); return; }
      event.preventDefault();
      setArgs(stepBack(args));
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (tool === "augment-loot") return;
    const values = toolValues(tool, args, query);
    if (!values.length) { flash(refuseMessage(tool) || detail?.hint || "Pick a value first"); return; }
    props.onOpenTftTable(tool);
    onClose(true);
  };

  const activeFooter = mode === "over" && active >= entries.length ? active - entries.length : -1;
  const currentValues = tool ? toolValues(tool, args, query) : [];

  return <div ref={dialog} className="cp-dialog" role="dialog" aria-modal="true" aria-label="Command palette" data-mode={mode}
    onMouseDown={event => {
      if (!(event.target as Element).closest("input, button, a, select, textarea, [tabindex]")) event.preventDefault();
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onClose(); }}>
    <div className="cp-query">
      {game === "tft"
        ? <svg className="cp-lens" viewBox="0 0 24 24" aria-hidden><path d="M10 2.5l6.5 3.75v7.5L10 17.5l-6.5-3.75v-7.5zM15.5 15l5.5 6" /></svg>
        : <Search size={20} className="cp-lens" aria-hidden />}
      {tool && detail && <span className="cp-pieces">
        <span className="cp-piece is-tool"><img src={toolArt(tool)} alt="" /><span>{detail.name}</span></span>
        {args.map((value, index) => <button key={`${String(value)}-${index}`} type="button" className="cp-piece is-arg"
          aria-label={`Remove ${pieceLabel(tool, value, index, currentValues)}`}
          onMouseDown={event => event.preventDefault()} onClick={() => setArgs(args.slice(0, index))}>
          <PieceArt tool={tool} value={value} index={index} all={currentValues} />
        </button>)}
      </span>}
      <div className="cp-typed">
        <input ref={input} role="combobox" aria-expanded aria-autocomplete="list" aria-label="Search"
          aria-controls={mode === "over" ? overId : rowsId}
          aria-activedescendant={mode === "over" ? (entries.length ? `palette-${active}` : undefined) : results[active] ? `palette-${active}` : undefined}
          autoComplete="off" spellCheck={false} maxLength={128} value={query}
          placeholder={tool ? (toolComplete(tool, args, query) ? "" : detail?.hint) : placeholderFor(game)}
          onChange={event => onFieldChange(event.target.value)} onKeyDown={onKeyDown} />
      </div>
      <span className="cp-note" role="status" data-on={note ? "true" : undefined}>{note}</span>
      {(tool || query) && <button type="button" className="cp-clear" aria-label="Clear" onMouseDown={event => event.preventDefault()}
        onClick={() => { setTool(null); setArgs([]); setQuery(""); input.current?.focus(); }}><X size={15} aria-hidden /></button>}
    </div>
    {mode === "over" && <PaletteOverview id={overId} groups={groups} active={active} footer={footer} activeFooter={activeFooter}
      accountIcon={props.accountIcon} onHover={setActive} onOpen={openEntry} onAction={runAction} />}
    {mode === "search" && <PaletteResults id={rowsId} results={results} active={active} onHover={setActive} onPick={pick} />}
    {mode === "search" && (search.pending || search.message) && <p className="cp-status" role="status">{search.message ?? "Searching players…"}</p>}
    {mode === "tool" && tool && <PaletteTool tool={tool as ToolId} args={currentValues} assets={props.assets}
      onArg={next => { setArgs(next); setQuery(""); }} onOpenTable={props.onOpenTftTable} />}
  </div>;
}

const placeholderFor = (game: PaletteGame) => game === "tft"
  ? "Search, or ask: jax 3 star, 4 cost level 8"
  : "Search, or ask: ahri, Name#TAG";

function resolveWithExamples(game: PaletteGame, query: string, pages: string[], assets: Assets | null, champions: ChampionOption[], players: import("../playerModel").PlayerHit[], launchLabel: string): Result[] {
  const found = resolve({ game, text: query, pages, assets, champions, players, launchLabel });
  return found.length ? found : tryRows(game);
}
