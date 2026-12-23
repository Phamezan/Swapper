import { useEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getVersion } from "@tauri-apps/api/app";
import { Copy, Minus, Square, X } from "@/components/icons/lucide";
import { useQuery } from "@tanstack/react-query";
import { BackIcon, ForwardIcon, RefreshIcon, SwitchIcon } from "./ui/icons";
import type { ChampionOption } from "../runes/types";
import { launchLabel } from "./clientDockModel";
import type { Snapshot } from "./types";
import type { LocationSegment } from "./locationTrail";
import { tftAssetsOptions } from "./tft/queries";
import { Palette } from "./palette/Palette";
import "./search.css";
import { UpdatePill } from "../settings/UpdateSection";
import { Tooltip } from "./ui/Tooltip";
import { ClientDock, type ClientDockProps } from "./ClientDock";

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
  onPickMatchup?: (champion: ChampionOption, enemy: number, lane: string) => void;
  onPickPage: (page: string) => void;
  onPickPlayer: (riotId: string) => void;
  onOpenTftTable: (id: string) => void;
  /** The game the sidebar switch is on. */
  game: "league" | "tft";
  accountIcon?: string | null;
  snapshot?: Snapshot | null;
  /** Launches the client when closed, restarts it otherwise. */
  onRestart: ClientDockProps["onLaunch"];
  onSwitchAccount: () => void;
} & Omit<ClientDockProps, "onLaunch">;

/** Frameless window chrome: brand, history, the breadcrumb omnibox (Ctrl+K search), the client dock and window buttons. */
export function TitleBar(props: Props) {
  const [open, setOpen] = useState(false);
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
  const game = props.game;
  const assets = useQuery({ ...tftAssetsOptions(), enabled: game === "tft" });
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.querySelector(".ob-scrim")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (open) closeSearch(true); else setOpen(true);
      }
      if (event.altKey && event.key === "ArrowLeft" && props.canBack) { event.preventDefault(); setOpen(false); props.onBack(); }
      if (event.altKey && event.key === "ArrowRight" && props.canForward) { event.preventDefault(); setOpen(false); props.onForward(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [props.canBack, props.canForward, props.onBack, props.onForward, open]);
  useEffect(() => {
    if (!native) return;
    const current = getCurrentWindow();
    const sync = () => void current.isMaximized().then(setMaximized).catch(() => {});
    sync();
    const stop = current.onResized(sync);
    return () => { void stop.then(unlisten => unlisten()); };
  }, [native]);
  const win = native ? getCurrentWindow() : null;
  const closed = props.state === "closed";
  return <header className="title-bar" data-tauri-drag-region>
    {open && <div className="palette-scrim" aria-hidden />}
    <div className="title-brand" data-tauri-drag-region><SwitchIcon size={28} /><span>Swapper</span>{version && <small className="title-version">v{version}</small>}</div>
    <div className="title-nav">
      <Tooltip label="Back (Alt+←)"><button className="title-icon" aria-label="Back" disabled={!props.canBack} onClick={props.onBack}><BackIcon size={16} /></button></Tooltip>
      <Tooltip label="Forward (Alt+→)"><button className="title-icon" aria-label="Forward" disabled={!props.canForward} onClick={props.onForward}><ForwardIcon size={16} /></button></Tooltip>
    </div>
    <div className="title-spacer" data-tauri-drag-region />
    <nav className={`title-location${open ? " is-searching" : ""}`} aria-label="Location">
      {open ? <Palette
        key={game}
        game={game}
        champions={props.champions}
        pages={props.pages}
        snapshot={props.snapshot ?? null}
        assets={assets.data ?? null}
        accountIcon={props.accountIcon}
        launchLabel={closed ? launchLabel(props.target) : "Restart client"}
        onPickChampion={props.onPickChampion}
        onPickMatchup={props.onPickMatchup}
        onPickPage={props.onPickPage}
        onPickPlayer={props.onPickPlayer}
        onOpenTftTable={props.onOpenTftTable}
        onRestart={() => props.onRestart(undefined)}
        onRefresh={props.onRefresh}
        onSwitchAccount={props.onSwitchAccount}
        onClose={closeSearch} />
        : <Tooltip label={props.trail.map(segment => segment.label).join(" / ")}><div className="location-view">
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
