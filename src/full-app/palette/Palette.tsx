import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "@/components/icons/lucide";
import { ChampionIcon } from "../../runes/ChampionIcon";
import type { ChampionOption } from "../../runes/types";
import type { Snapshot } from "../types";
import { RECENT_KEY, readRecents, remember, type Recent } from "../playerModel";
import type { Assets } from "../tft/model";
import { AUGMENT_TIERS, type AugmentTierName } from "../tft/augmentOdds";
import { COST_ICONS } from "../tft/toolIcons";
import { markFor, TIER_ICON } from "../tft/TftToolMark";
import { componentArt } from "./art";
import { LeaguePaletteTool, LeagueSpellPiece, LeagueToolArt, useChampionRole } from "./leagueTools";
import { usePlayerSearch } from "./playerSearch";
import { PaletteOverview, type FooterEntry } from "./Overview";
import { PaletteResults } from "./ResultRows";
import { PaletteTool } from "./tools";
import {
  feedTool, isLeagueTool, isUnfinished, lootTables, matchChampions, moveActive, overviewCells, overviewGroups,
  editRaw, pieceLabel, rawToolQuery, refuseMessage, stepBack, stepRow, toolComplete, toolDef, toolValues,
  type OverviewEntry, type PaletteGame, type ToolArg, type ToolId,
} from "./model";
import { committedTool, opensTable, resolve, tryRows, type Result } from "./results";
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
  onPickMatchup?: (champion: ChampionOption, enemy: number, lane: string) => void;
  onPickPage: (page: string) => void;
  onPickPlayer: (riotId: string) => void;
  onOpenTftTable: (id: string) => void;
  onRestart: () => void;
  onRefresh: () => void;
  onSwitchAccount: () => void;
  onClose: (restoreFocus?: boolean) => void;
};

function PieceArt({ tool, value, index, all, champions }: { tool: ToolId; value: ToolArg; index: number; all: ToolArg[]; champions: ChampionOption[] }) {
  if (isLeagueTool(tool)) {
    if (tool === "cooldowns" && index === 1) {
      return <LeagueSpellPiece championId={Number(all[0])} spellIndex={Number(value)} />;
    }
    const id = Number(value);
    const name = champions.find(champ => champ.id === id)?.name;
    return <ChampionIcon id={id} name={name} mode="desktop" />;
  }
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

/** One calm overview, a search list, and the TFT and League tools that run inside the palette. */
export function Palette(props: PaletteProps) {
  const { game, onClose } = props;
  const [query, setQuery] = useState("");
  const [tool, setTool] = useState<ToolId | null>(null);
  const [args, setArgs] = useState<ToolArg[]>([]);
  const [toolError, setToolError] = useState("");
  const [note, setNote] = useState("");
  const [active, setActive] = useState(0);
  const [pickerIndex, setPickerIndex] = useState(0);
  const [pickerMoved, setPickerMoved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const noteTimer = useRef(0);
  /** What was typed before the field switched to a tool, so a "#" can turn it back into a player search. */
  const typed = useRef<string | null>(null);
  const toolWord = useRef<string | null>(null);
  const pendingOpen = useRef<{ tool: ToolId; champA: ChampionOption; enemyId?: number } | null>(null);
  const rowsId = "palette-results";
  const overId = "palette-overview";
  const lootId = "palette-loot";
  const facesId = "palette-faces";
  const mode = tool ? "tool" : query.trim() ? "search" : "over";
  const search = usePlayerSearch(query, props.snapshot, mode === "search");
  const [recents, setRecents] = useState<Recent[]>(() => { try { return readRecents(localStorage.getItem(RECENT_KEY)); } catch { return []; } });
  const lootList = useMemo(() => mode === "tool" && tool === "augment-loot" ? lootTables() : [], [mode, tool]);

  useEffect(() => {
    input.current?.focus();
    const outside = (event: PointerEvent) => { if (!dialog.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener("pointerdown", outside);
    return () => {
      window.clearTimeout(noteTimer.current);
      document.removeEventListener("pointerdown", outside);
    };
  }, [onClose]);
  useEffect(() => { setActive(0); }, [query, tool]);
  useEffect(() => { setPickerIndex(0); setPickerMoved(false); }, [query, tool, args.length]);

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
    typed.current = null;
    toolWord.current = null;
    pendingOpen.current = null;
    setTool(id); setArgs(values); setQuery(""); setToolError(""); setNote("");
    window.requestAnimationFrame(() => input.current?.focus());
  };
  const toOverview = () => {
    if (!tool && !query) return false;
    typed.current = null;
    toolWord.current = null;
    pendingOpen.current = null;
    setTool(null); setArgs([]); setQuery(""); setToolError(""); setNote("");
    window.requestAnimationFrame(() => input.current?.focus());
    return true;
  };

  const results = useMemo<Result[]>(() => mode === "search"
    ? resolveWithExamples(game, query, props.pages, props.assets, props.champions, search.players, props.launchLabel, search.pending)
    : [], [mode, query, game, props.pages, props.assets, props.champions, search.players, search.pending, props.launchLabel]);
  const emptySearch = mode === "search" && results.length > 0 && results[0].kind === "try";

  const groups = useMemo(() => mode === "over" ? overviewGroups(game, props.pages) : [], [mode, game, props.pages]);
  const entries = useMemo(() => groups.flatMap(group => group.entries), [groups]);
  const cells = useMemo(() => overviewCells(groups.map(group => group.entries.length), 3), [groups]);
  const footer = useMemo<FooterEntry[]>(() => [
    { id: "switch", name: "Switch account" },
    { id: "restart", name: props.launchLabel },
    { id: "refresh", name: "Refresh stats" },
  ], [props.launchLabel]);

  // Clamp selection when async results shrink.
  useEffect(() => {
    if (mode !== "search") return;
    setActive(current => Math.min(current, Math.max(0, results.length - 1)));
  }, [mode, results.length]);

  // Keep the selected row visible when moving with arrows.
  useEffect(() => {
    if (mode === "tool" && tool !== "augment-loot") return;
    document.getElementById(`palette-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, mode, tool]);

  const openPage = (id: string) => {
    if (id.startsWith("TFT Tools:")) props.onOpenTftTable(id.slice("TFT Tools:".length));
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

  const runHere = (result: Result) => {
    if (result.kind !== "run") return;
    const word = query.trim();
    enterTool(result.tool, result.values);
    if (toolDef(result.tool)?.names.includes(word.toLowerCase())) toolWord.current = word;
  };
  const pick = (result: Result | undefined) => {
    if (!result || result.kind === "note") return;
    switch (result.kind) {
      case "page": return openPage(result.page);
      case "run": return opensTable(result) ? openPage(`TFT Tools:${result.tool}`) : runHere(result);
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
    pendingOpen.current = null;
    if (tool) {
      if (tool === "augment-loot") return;
      const kept = editRaw(typed.current, query, text);
      if (text.includes("#")) {
        const raw = kept ?? rawToolQuery(tool, args, text, props.champions, toolWord.current ?? undefined);
        typed.current = null;
        toolWord.current = null;
        setTool(null); setArgs([]); setToolError(""); setNote(""); setQuery(raw);
        return;
      }
      typed.current = kept;
      const fed = feedTool(tool, args, text, props.champions);
      setArgs(fed.args);
      setToolError(fed.error);
      setNote("");
      setQuery(fed.draft);
      return;
    }
    const committed = committedTool(game, text, props.champions);
    if (committed) {
      enterTool(committed.id);
      if (committed.rest) {
        const fed = feedTool(committed.id, [], committed.rest, props.champions);
        setArgs(fed.args);
        setToolError(fed.error);
        setQuery(fed.draft);
        typed.current = text;
        toolWord.current = text.slice(0, text.length - committed.rest.length).trim() || null;
      }
      return;
    }
    setQuery(text);
  };

  const onDialogKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault(); event.stopPropagation();
      if (!toOverview()) onClose(true);
    }
  };

  /** No answer while the last value is wrong or only half typed. */
  const invalid = toolError || (tool && isUnfinished(tool, args, query, props.champions) ? refuseMessage(tool) : "");
  const currentValues = tool ? (toolError ? args : toolValues(tool, args, query, props.champions)) : [];
  const leagueTool = tool != null && isLeagueTool(tool);
  const roleChampId = leagueTool && (tool === "matchup" || tool === "build") && typeof currentValues[0] === "number"
    ? currentValues[0]
    : 0;
  const roleState = useChampionRole(roleChampId);

  const openLeagueTarget = (activeTool: ToolId, champA: ChampionOption, enemyId?: number, lane?: string | null) => {
    pendingOpen.current = null;
    if (activeTool === "matchup" && enemyId != null) {
      if (props.onPickMatchup && lane) props.onPickMatchup(champA, enemyId, lane);
      else props.onPickChampion(champA);
    } else {
      props.onPickChampion(champA);
    }
    onClose(true);
  };

  useEffect(() => {
    const pending = pendingOpen.current;
    if (!pending) return;
    if (tool !== pending.tool || invalid || currentValues[0] !== pending.champA.id
      || (pending.tool === "matchup" && currentValues[1] !== pending.enemyId)) {
      pendingOpen.current = null;
      return;
    }
    if (roleState.status === "ready" && roleState.role) {
      openLeagueTarget(pending.tool, pending.champA, pending.enemyId, roleState.role);
    } else if (roleState.status === "error") {
      pendingOpen.current = null;
      flash("Couldn't load the lane. Retry first.");
    }
  }, [tool, invalid, currentValues, roleState.status, roleState.role]);

  const showFacePicker = leagueTool && ((tool === "matchup" && args.length < 2 && currentValues.length < 2)
    || ((tool === "build" || tool === "cooldowns") && args.length < 1 && currentValues.length < 1));
  const faceList = useMemo(() => {
    if (!showFacePicker) return [];
    const trimmed = query.trim();
    const list = trimmed
      ? matchChampions(props.champions, trimmed)
      : [...props.champions].sort((a, b) => a.name.localeCompare(b.name));
    return tool === "matchup" && typeof args[0] === "number" ? list.filter(champ => champ.id !== args[0]) : list;
  }, [showFacePicker, query, props.champions, tool, args]);

  const onKeyDown = (event: React.KeyboardEvent) => {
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
      if (event.key === "Tab" && !event.shiftKey && results[active]?.kind === "run") { event.preventDefault(); runHere(results[active]); return; }
      return;
    }
    if (!tool) return;
    if (tool === "augment-loot") {
      if (event.key === "ArrowDown") { event.preventDefault(); setActive(current => stepRow(current, lootList.length, 1)); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setActive(current => stepRow(current, lootList.length, -1)); return; }
      if (event.key === "Enter" && lootList[active]) { event.preventDefault(); openPage(`TFT Tools:${lootList[active].id}`); return; }
    }
    if (showFacePicker && faceList.length && event.key.startsWith("Arrow")) {
      const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
      if (!horizontal || !query) {
        event.preventDefault();
        const grid = dialog.current?.querySelector(".cp-faces");
        const cols = grid ? Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(" ").filter(Boolean).length) : 1;
        const delta = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : event.key === "ArrowDown" ? cols : -cols;
        setPickerMoved(true);
        const next = Math.min(Math.max(0, pickerIndex + delta), faceList.length - 1);
        setPickerIndex(next);
        document.getElementById(`palette-${next}`)?.scrollIntoView({ block: "nearest" });
        return;
      }
    }
    if (event.key === "Backspace" && !query) {
      pendingOpen.current = null;
      if (!args.length) { event.preventDefault(); typed.current = null; toolWord.current = null; setTool(null); setArgs([]); setToolError(""); setNote(""); return; }
      event.preventDefault();
      typed.current = null;
      setArgs(stepBack(args));
      setToolError("");
      return;
    }
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (tool === "augment-loot") return;
    if (showFacePicker && (query.trim() || pickerMoved) && faceList[pickerIndex]) {
      const picked = faceList[pickerIndex];
      typed.current = null;
      setArgs([...args, picked.id]);
      setQuery("");
      setToolError("");
      setNote("");
      return;
    }
    if (invalid) { flash(invalid); return; }
    const values = toolValues(tool, args, query, props.champions);
    if (!values.length) { flash(refuseMessage(tool) || detail?.hint || "Pick a value first"); return; }
    if (leagueTool) {
      const champA = props.champions.find(champ => champ.id === Number(values[0]));
      if (!champA) { flash(refuseMessage(tool)); return; }
      if (tool === "matchup") {
        const enemyId = Number(values[1]);
        if (values.length < 2) { flash("Pick an enemy champion"); return; }
        if (roleState.status === "loading") {
          pendingOpen.current = { tool, champA, enemyId };
          flash("Finding the lane…");
          return;
        }
        if (roleState.status === "error") {
          flash("Couldn't load the lane. Retry first.");
          return;
        }
        openLeagueTarget(tool, champA, enemyId, roleState.role);
        return;
      }
      openLeagueTarget(tool, champA);
      return;
    }
    props.onOpenTftTable(tool);
    onClose(true);
  };

  const activeFooter = mode === "over" && active >= entries.length ? active - entries.length : -1;
  const shownNote = toolError || note;
  const hasListbox = mode === "over" || mode === "search" || tool === "augment-loot" || (showFacePicker && faceList.length > 0);
  const listboxId = mode === "over" ? overId : tool === "augment-loot" ? lootId : showFacePicker ? facesId : rowsId;
  const activeOption = mode === "over" ? (entries.length ? `palette-${active}` : undefined)
    : tool === "augment-loot" ? (lootList[active] ? `palette-${active}` : undefined)
      : showFacePicker ? ((query.trim() || pickerMoved) && faceList[pickerIndex] ? `palette-${pickerIndex}` : undefined)
        : results[active] ? `palette-${active}` : undefined;
  const statusText = mode !== "search" ? null
    : search.message ? search.message
      : search.pending ? "Searching players…"
        : emptySearch ? "Try a champion, page or a full Riot ID: Name#TAG."
          : results[0]?.kind === "note" ? null
            : "Type Name#TAG for an exact player";

  return <div ref={dialog} className="cp-dialog" role="dialog" aria-modal="true" aria-label="Command palette" data-mode={mode}
    onKeyDown={onDialogKeyDown}
    onMouseDown={event => {
      if (!(event.target as Element).closest("input, button, a, select, textarea, [tabindex]")) event.preventDefault();
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onClose(); }}>
    <div className="cp-query">
      {game === "tft"
        ? <svg className="cp-lens" viewBox="0 0 24 24" aria-hidden><path d="M10 2.5l6.5 3.75v7.5L10 17.5l-6.5-3.75v-7.5zM15.5 15l5.5 6" /></svg>
        : <Search size={20} className="cp-lens" aria-hidden />}
      {tool && detail && <span className="cp-pieces">
        <span className="cp-piece is-tool">{leagueTool
          ? <LeagueToolArt tool={tool} championId={tool === "build" || tool === "cooldowns" ? (typeof currentValues[0] === "number" ? currentValues[0] : undefined) : undefined} />
          : markFor(tool)}<span>{detail.name}</span></span>
        {args.map((value, index) => <button key={`${String(value)}-${index}`} type="button" className="cp-piece is-arg"
          aria-label={`Remove ${pieceLabel(tool, value, index, currentValues, props.champions)}`}
          onMouseDown={event => event.preventDefault()} onClick={() => { typed.current = null; setArgs(args.slice(0, index)); setQuery(""); setToolError(""); }}>
          <PieceArt tool={tool} value={value} index={index} all={currentValues} champions={props.champions} />
        </button>)}
      </span>}
      <div className="cp-typed">
        <input ref={input} role="combobox" aria-expanded={hasListbox} aria-autocomplete="list" aria-label="Search"
          aria-controls={hasListbox ? listboxId : undefined}
          aria-activedescendant={hasListbox ? activeOption : undefined}
          autoComplete="off" spellCheck={false} maxLength={128} value={query}
          placeholder={tool ? (toolComplete(tool, args, query, props.champions) ? "" : detail?.hint) : placeholderFor(game)}
          onChange={event => onFieldChange(event.target.value)} onKeyDown={onKeyDown} />
      </div>
      <span className="cp-note" role="status" aria-live="polite" data-on={shownNote ? "true" : undefined}>{shownNote}</span>
      {(tool || query) && <button type="button" className="cp-clear" aria-label="Clear" onMouseDown={event => event.preventDefault()}
        onClick={() => { typed.current = null; toolWord.current = null; pendingOpen.current = null; setTool(null); setArgs([]); setQuery(""); setToolError(""); setNote(""); input.current?.focus(); }}><X size={15} aria-hidden /></button>}
    </div>
    {mode === "over" && <PaletteOverview id={overId} groups={groups} active={active} footer={footer} activeFooter={activeFooter}
      accountIcon={props.accountIcon} onHover={setActive} onOpen={openEntry} onAction={runAction} />}
    {mode === "search" && <PaletteResults id={rowsId} results={results} active={active} onHover={setActive} onPick={pick} onUseHere={runHere} />}
    {emptySearch && <p className="cp-sr" role="status" aria-live="polite">No matches for {query.trim()}. Showing examples.</p>}
    {statusText && <p className="cp-status" role="status"><span>{statusText}</span>
      {search.players.length > 0 && !search.message && !search.pending && <span>Players from OP.GG</span>}</p>}
    {mode === "tool" && tool && (leagueTool
      ? <LeaguePaletteTool tool={tool} args={currentValues} draft={query} invalid={invalid || undefined}
        listboxId={facesId} champions={props.champions} pickerIndex={pickerIndex} pickerMoved={pickerMoved} roleState={roleState}
        onPickerHover={index => { setPickerMoved(true); setPickerIndex(index); }}
        onArg={next => { typed.current = null; pendingOpen.current = null; setArgs(next); setQuery(""); setToolError(""); setNote(""); }}
        onOpenTool={enterTool} />
      : <PaletteTool tool={tool} args={currentValues} invalid={invalid || undefined}
        assets={props.assets} lootId={lootId} active={active} onHover={setActive}
        onArg={next => { typed.current = null; setArgs(next); setQuery(""); setToolError(""); }} onOpenTable={id => openPage(`TFT Tools:${id}`)} />)}
  </div>;
}

const placeholderFor = (game: PaletteGame) => game === "tft"
  ? "Search, or ask: jax 3 star, 4 cost level 8"
  : "Search, or ask: ahri zed, build ahri, Name#TAG";

function resolveWithExamples(game: PaletteGame, query: string, pages: string[], assets: Assets | null, champions: ChampionOption[], players: import("../playerModel").PlayerHit[], launchLabel: string, pending: boolean): Result[] {
  const found = resolve({ game, text: query, pages, assets, champions, players, launchLabel });
  // Examples only when nothing matched for sure: Enter must not swap a player name for an example.
  return found.length || pending || query.includes("#") ? found : tryRows(game);
}
