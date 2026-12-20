import { pageLabel } from "./ui/pageNames";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import { Copy, Minus, Square, X } from "@/components/icons/lucide";
import { SearchField } from "@/components/ui/search-field";
import { AccountsIcon, DashboardIcon, PlayIcon, BackIcon, ForwardIcon, RefreshIcon, SearchIcon, SwitchIcon } from "./ui/icons";

import { ChampionIcon } from "../runes/ChampionIcon";
import type { ChampionOption } from "../runes/types";
import { ProfileIcon } from './ProfileIcon';
import { RECENT_KEY, readRecents, remember, savedPlayers, rankPlayers, type PlayerHit, type PlayerSearch, type Recent } from './playerModel';
import type { Snapshot } from './types';
import { fmtAgo } from '../runes/types';
import type { LocationSegment } from './locationTrail';
import './search.css';
import { UpdatePill } from '../settings/UpdateSection';
import { Tooltip } from './ui/Tooltip';
import { ClientDock, type ClientDockProps } from './ClientDock';
import { launchLabel } from './clientDockModel';
import { paletteColumns, stepActive } from './paletteModel';
import { gameOf, pageIcons } from "./gameNavigation";

type Props = {
  trail: LocationSegment[];
  onPickLocation: (page: string) => void;
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  champions: ChampionOption[];
  pages: string[];
  onPickChampion: (champion: ChampionOption) => void;
  onPickPage: (page: string) => void;
  onPickPlayer: (riotId: string) => void;
  snapshot?: Snapshot | null;
  /** Launches the client when closed, restarts it otherwise. */
  onRestart: ClientDockProps["onLaunch"];
  onSwitchAccount: () => void;
} & Omit<ClientDockProps, "onLaunch">;

type ActionId = 'launch' | 'switch' | 'refresh';
type Result = ({ kind: "champion"; champion: ChampionOption } | { kind: "page"; page: string } | { kind: 'action'; action: ActionId; label: string } | { kind: 'player'; player: PlayerHit }) & { group: string };
// Empty query: a wide three-column sheet. Typing: one focused list.
const WIDE_GROUPS = ['Recent', 'Pages', 'Actions'];
const WIDE_COLUMNS = ['Recent', 'Pages:league', 'Pages:tft', 'Actions'];
const LIST_GROUPS = ['Champions', 'Players', 'Pages', 'Actions'];
/** Pages break at the game boundary: League pages share a column, TFT and app pages the next. */
const pageColumn = (page: string) => gameOf(page) === 'league' ? 'Pages:league' : 'Pages:tft';

/** Frameless window chrome: brand, history, the breadcrumb omnibox (Ctrl+K search), the client dock and window buttons. */
export function TitleBar(props: Props) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(open);
  openRef.current = open;
  const searchButton = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!open && returnFocus.current) { returnFocus.current = false; searchButton.current?.focus(); }
  }, [open]);
  const closeSearch = (restoreFocus = false) => { returnFocus.current = restoreFocus; setOpen(false); };
  const [maximized, setMaximized] = useState(false);
  const native = isTauri();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => { if (native) void getVersion().then(setVersion).catch(() => {}); }, [native]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.querySelector(".ob-scrim")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (openRef.current) closeSearch(true); else setOpen(true);
      }
      if (event.altKey && event.key === "ArrowLeft" && props.canBack) { event.preventDefault(); setOpen(false); props.onBack(); }
      if (event.altKey && event.key === "ArrowRight" && props.canForward) { event.preventDefault(); setOpen(false); props.onForward(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [props.canBack, props.canForward, props.onBack, props.onForward]);
  useEffect(() => {
    if (!native) return;
    const current = getCurrentWindow();
    const sync = () => void current.isMaximized().then(setMaximized).catch(() => {});
    sync();
    const stop = current.onResized(sync);
    return () => { void stop.then(unlisten => unlisten()); };
  }, [native]);
  const win = native ? getCurrentWindow() : null;
  return <header className="title-bar" data-tauri-drag-region>
    {open && <div className="palette-scrim" aria-hidden />}
    <div className="title-brand" data-tauri-drag-region><SwitchIcon size={28} /><span>Swapper</span>{version && <small className="title-version">v{version}</small>}</div>
    <div className="title-nav">
      <Tooltip label="Back (Alt+←)"><button className="title-icon" aria-label="Back" disabled={!props.canBack} onClick={props.onBack}><BackIcon size={16} /></button></Tooltip>
      <Tooltip label="Forward (Alt+→)"><button className="title-icon" aria-label="Forward" disabled={!props.canForward} onClick={props.onForward}><ForwardIcon size={16} /></button></Tooltip>
    </div>
    <div className="title-spacer" data-tauri-drag-region />
    <nav className={`title-location${open ? ' is-searching' : ''}`} aria-label="Location">
      {open ? <Palette {...props} onClose={closeSearch} /> : <Tooltip label={props.trail.map(segment => segment.label).join(' / ')}><div className="location-view">
        <button ref={searchButton} className="location-search-button" onClick={() => setOpen(true)} aria-label="Search (Ctrl+K)" aria-keyshortcuts="Control+k Meta+k"><kbd>Ctrl K</kbd></button>
        <ol className="location-trail">{props.trail.map((segment, index) => <li key={`${index}-${segment.label}`}>
          {index > 0 && <span className="location-separator" aria-hidden>/</span>}
          {segment.page ? <button className="location-segment" onClick={() => props.onPickLocation(segment.page!)}>{segment.label}</button>
            : <span className="location-segment" aria-current={index === props.trail.length - 1 ? "page" : undefined}>{segment.label}</span>}
        </li>)}</ol>
        <Tooltip label="Refresh stats"><button className="title-icon location-refresh" aria-label="Refresh stats" disabled={props.refreshing} onClick={props.onRefresh}><RefreshIcon size={14} className={props.refreshing ? "spin" : undefined} /></button></Tooltip>
      </div></Tooltip>}
    </nav>
    <div className="title-spacer" data-tauri-drag-region />
    <UpdatePill />
    <div className="title-dock" data-tauri-drag-region>
      <ClientDock target={props.target} state={props.state} onLaunch={props.onRestart} onOpenLive={props.onOpenLive} showHint={props.showHint} />
    </div>
    {win && <div className="window-buttons">
      <button aria-label="Minimize" onClick={() => void win.minimize()}><Minus size={15} /></button>
      <button aria-label={maximized ? "Restore" : "Maximize"} onClick={() => void win.toggleMaximize()}>{maximized ? <Copy size={12} /> : <Square size={12} />}</button>
      <button className="window-close" aria-label="Close" onClick={() => void win.close()}><X size={16} /></button>
    </div>}
  </header>;
}

const actionIcon = (action: ActionId) => action === 'switch' ? SwitchIcon : action === 'launch' ? PlayIcon : RefreshIcon;

export function Palette({ champions, pages, snapshot, onPickChampion, onPickPage, onPickPlayer, onRestart, onRefresh, onSwitchAccount, target, state, onClose }: Props & { onClose: (restoreFocus?: boolean) => void }) {
  const closed = state === 'closed';
  const launchAction = closed ? launchLabel(target) : "Restart client";
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const [recents, setRecents] = useState<Recent[]>(() => { try { return readRecents(localStorage.getItem(RECENT_KEY)); } catch { return []; } });
  const [lookup, setLookup] = useState<(PlayerSearch & { query: string }) | null>(null);
  const [localLookup, setLocalLookup] = useState<(PlayerSearch & { query: string }) | null>(null);
  const [pending, setPending] = useState(false);
  const q = query.trim();
  const wide = !q;
  useEffect(() => {
    input.current?.focus();
    const outside = (event: PointerEvent) => { if (!dialog.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, []);
  useEffect(() => {
    let live = true;
    setPending(Boolean(q));
    invoke<PlayerSearch>('full_app_search_players', { query: q, online: false })
      .then(result => { if (live) setLocalLookup({ ...result, query: q }); }).catch(() => {});
    if (q.length < 2) { setPending(false); return () => { live = false; }; }
    const timer = setTimeout(() => {
      invoke<PlayerSearch>('full_app_search_players', { query: q, online: true }).then(result => { if (live) setLookup({ ...result, query: q }); })
        .catch(() => { if (live) setLookup({ connected: false, players: [], message: null, query: q }); })
        .finally(() => { if (live) setPending(false); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  useEffect(() => () => { void invoke('full_app_search_players', { query: '', online: false }).catch(() => {}); }, []);
  const playerHits = useMemo(() => {
    if (!q) return [];
    const saved = savedPlayers(snapshot, q);
    const remote = lookup?.query === q ? lookup.players : [];
    const local = localLookup?.query === q ? localLookup.players : [];
    const recent = recents.filter((r): r is Extract<Recent, { kind: 'player' }> => r.kind === 'player')
      .map(r => ({ riotId: r.riotId, icon: null, level: null, ally: null, lastPlayed: null }));
    return rankPlayers([...remote, ...local, ...saved, ...recent], q);
  }, [snapshot, q, lookup, localLookup, recents]);
  const groups = wide ? WIDE_GROUPS : LIST_GROUPS;
  const results = useMemo<Result[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: [ActionId, string, string[]][] = [
      ['launch', launchAction, ['restart client', 'restart riot client', 'launch', 'open client']],
      ['switch', 'Switch account', ['accounts']],
      ['refresh', 'Refresh stats', ['reload']],
    ];
    const byGroup: Record<string, Result[]> = {
      Pages: pages.filter(page => !q || pageLabel(page).toLowerCase().includes(q) || page.toLowerCase().includes(q)).map(page => ({ kind: "page", page, group: 'Pages' })),
      Actions: actions.filter(([, label, words]) => !q || [label.toLowerCase(), ...words].some(word => word.includes(q)))
        .map(([action, label]) => ({ kind: 'action', action, label, group: 'Actions' })),
      Champions: q ? champions
        .filter(c => c.name.toLowerCase().includes(q))
        .sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
        .slice(0, 8)
        .map(champion => ({ kind: "champion", champion, group: 'Champions' })) : [],
      Players: playerHits.map(player => ({ kind: 'player', player, group: 'Players' })),
      Recent: q ? [] : recents.map(r => r.kind === 'champion' ? { ...r, group: 'Recent' }
        : { kind: 'player', player: localLookup?.query === '' ? localLookup.players.find(p => p.riotId.toLowerCase() === r.riotId.toLowerCase()) ?? { riotId: r.riotId, icon: null, level: null, ally: null, lastPlayed: null }
          : { riotId: r.riotId, icon: null, level: null, ally: null, lastPlayed: null }, group: 'Recent' }),
    };
    // Flat order matches render order, so one index drives both keys and aria-activedescendant.
    return (q ? LIST_GROUPS : WIDE_GROUPS).flatMap(group => byGroup[group]);
  }, [query, champions, pages, playerHits, recents, localLookup, launchAction]);
  const columns = useMemo(() => paletteColumns(results.map(result => result.kind === 'page' ? pageColumn(result.page) : result.group), WIDE_COLUMNS), [results]);
  useEffect(() => setActive(0), [query, results.length]);
  useEffect(() => { document.getElementById(`palette-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active]);
  function save(next: Recent[]) { setRecents(next); try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* Storage can be disabled; search still works. */ } }
  const pick = (result: Result | undefined) => {
    if (!result) return;
    if (result.kind === "champion") { save(remember(recents, { kind: 'champion', champion: result.champion })); onPickChampion(result.champion); }
    else if (result.kind === 'player') { save(remember(recents, { kind: 'player', riotId: result.player.riotId })); onPickPlayer(result.player.riotId); }
    else if (result.kind === 'action') {
      // The account picker takes focus itself; returning it to the omnibox would close the picker again.
      if (result.action === 'switch') { onClose(); onSwitchAccount(); return; }
      if (result.action === 'refresh') onRefresh(); else onRestart();
    }
    else onPickPage(result.page);
    onClose(true);
  };
  const option = (result: Result, i: number, group: string) => {
    const Icon = result.kind === 'page' ? pageIcons.get(result.page) ?? DashboardIcon : result.kind === 'action' ? actionIcon(result.action) : AccountsIcon;
    const key = result.kind === 'page' ? result.page : result.kind === 'action' ? result.action : result.kind === 'champion' ? result.champion.id : result.player.riotId;
    const player = result.kind === 'player' ? result.player : null;
    const seen = player?.lastPlayed && player.ally != null ? `${player.ally ? 'Played with you' : 'Played against you'} ${fmtAgo(player.lastPlayed)}` : null;
    // The wide sheet's columns are narrow: details fold into the subline so the name keeps the full row.
    const playerLine = seen ?? (wide && player?.level != null ? `Level ${player.level}` : group === 'Recent' ? 'Recent search' : 'Player profile');
    const row = <div className="palette-option" data-control={wide ? undefined : "result"} key={key} id={`palette-${i}`} role="option" aria-selected={i === active}
      onPointerDown={event => event.preventDefault()}
      onPointerEnter={() => setActive(i)} onClick={() => pick(result)}>
      {result.kind === 'champion' ? wide
          ? <><ChampionIcon id={result.champion.id} name={result.champion.name} mode="desktop" /><span className="palette-player-copy"><span>{result.champion.name}</span><small>Build and counters</small></span></>
          : <><ChampionIcon id={result.champion.id} name={result.champion.name} mode="desktop" /><span>{result.champion.name}</span><small>Build and counters</small></>
        : result.kind === 'action' ? <><span className="palette-nav-icon"><Icon size={19} aria-hidden /></span><span>{result.label}</span></>
        : result.kind === 'page' ? <><span className="palette-nav-icon"><Icon size={19} aria-hidden /></span><span>{pageLabel(result.page)}</span>{!wide && <small>Page</small>}</>
        : <><ProfileIcon player={result.player} /><span className="palette-player-copy"><span>{result.player.riotId}</span><small>{playerLine}</small></span>{result.player.live && <span className="nav-badge live"><i aria-hidden />LIVE</span>}{!wide && result.player.level != null && <small>Level {result.player.level}</small>}</>}
    </div>;
    // A truncated Riot ID stays readable on hover without wrapping the row.
    return player && wide ? <Tooltip key={key} label={player.riotId}>{row}</Tooltip> : row;
  };
  return <div ref={dialog} className="location-search" onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onClose();
    }} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); }
    }}>
      <SearchField
        ref={input}
        variant="flush"
        wrapperClassName="palette-input"
        leading={<SearchIcon size={16} aria-hidden />}
        value={query}
        maxLength={128}
        placeholder="Search champions, players, pages…"
        aria-label="Search champions, pages and players"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded
        aria-controls="palette-results"
        aria-activedescendant={results[active] ? `palette-${active}` : undefined}
        onClear={() => { setQuery(""); input.current?.focus(); }}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={event => {
          const step = { ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowLeft: [-1, 0] }[event.key];
          // Left and right only switch columns in the wide sheet; while typing they move the caret.
          if (step && (wide || step[0] === 0)) { event.preventDefault(); setActive(i => stepActive(wide ? columns : [results.map((_, index) => index)], i, step[0], step[1])); }
          else if (event.key === "Enter") { event.preventDefault(); pick(results[active]); }
        }}
      />
      <div className={`palette${wide ? ' is-wide' : ''}`} data-control={wide ? undefined : "results"}>
      <div className="palette-hint"><span>{q ? pending ? 'Searching players…' : playerHits.length ? 'Player suggestions via OP.GG' : 'Jump to a page, or type to search' : 'Jump to a page, or type to search'}</span>
        <span className="palette-keys" aria-hidden>{wide && <><kbd>←</kbd><kbd>→</kbd>Column</>}<kbd>↑</kbd><kbd>↓</kbd>Move<kbd>↵</kbd>Open<kbd>Esc</kbd>Close</span>
        {recents.length > 0 && <button onClick={() => { save([]); input.current?.focus(); }}>Clear recent</button>}</div>
      <div id="palette-results" role="listbox" aria-label="Search results" className={wide ? 'palette-columns' : undefined}>
        {groups.map(group => {
          const hits = results.map((result, index) => ({ result, index })).filter(({ result }) => result.group === group);
          if (wide && !hits.length) return <div className="palette-column is-empty" role="presentation" key={group}><h3 aria-hidden="true">{group}</h3>
            <p className="palette-column-hint">{group === 'Recent' ? 'Champions and players you open show up here' : 'Nothing here yet'}</p></div>;
          return hits.length > 0 && <div role="group" aria-label={group} key={group} className={wide ? `palette-column is-${group.toLowerCase()}` : undefined}><h3 aria-hidden="true">{group}</h3>
            {wide && group === 'Pages' ? <div className="palette-page-grid">
              {(['Pages:league', 'Pages:tft'] as const).map(column => <div key={column} className="palette-page-col" role="presentation">
                {hits.filter(({ result }) => result.kind === 'page' && pageColumn(result.page) === column).map(({ result, index }) => option(result, index, group))}
              </div>)}
            </div>
              : hits.map(({ result, index }) => option(result, index, group))}</div>;
        })}
      </div>
      {!results.length && <div className="palette-empty" role="status"><SearchIcon size={24} /><strong>{pending ? 'Searching…' : 'No results found'}</strong><span>Try a champion, page or a full Riot ID: Name#TAG.</span></div>}
      {q && (results.length > 0 || lookup?.query === q && lookup.message) && <p className="palette-player-status" role="status">{lookup?.query === q && lookup.message ? lookup.message : 'Search by name, or use Name#TAG for an exact League Client lookup.'}</p>}
      </div>
  </div>;
}
