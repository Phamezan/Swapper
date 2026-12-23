import type { CSSProperties } from "react";
import { RotateCcw } from "@/components/icons/lucide";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { ProfileIcon } from "../ProfileIcon";
import { pageIcons } from "../gameNavigation";
import { DashboardIcon, RefreshIcon, SwitchIcon } from "../ui/icons";
import { markFor } from "../tft/TftToolMark";
import { LeagueToolArt } from "./leagueTools";
import { isLeagueTool } from "./model";
import { opensTable, type Result } from "./results";

type Props = { id: string; results: Result[]; active: number; onHover: (index: number) => void; onPick: (result: Result | undefined) => void; onUseHere: (result: Result) => void };

/** One plain list: no frames, no chips, the selected row is only lighter. */
export function PaletteResults({ id, results, active, onHover, onPick, onUseHere }: Props) {
  return <div id={id} role="listbox" aria-label="Results" className="cp-rows">
    {results.map((result, index) => <div key={result.key} id={`palette-${index}`} role="option" aria-selected={index === active}
      aria-keyshortcuts={result.kind === "run" ? "Tab" : undefined}
      aria-label={label(result)} className={`cp-row${result.kind === "ask" ? " is-follow" : ""}${result.kind === "note" ? " is-note" : ""}`}
      onMouseDown={event => event.preventDefault()} onPointerEnter={() => onHover(index)} onClick={() => onPick(result)}>
      <RowLead result={result} />
      <span className="cp-name">{result.name}</span>
      {result.kind === "player" && result.player.live && <span className="nav-badge live"><i aria-hidden />LIVE</span>}
      {sub(result) && <span className="cp-sub">{sub(result)}</span>}
      {result.kind === "unit" && result.cost != null && <span className="cp-cost">{result.cost}-cost</span>}
      {result.kind !== "note" && <span className="cp-go"><span className="cp-key"><kbd>Enter</kbd>{goLabel(result)}</span>
        {opensTable(result) && <span className="cp-key cp-here" onClick={event => { event.stopPropagation(); onUseHere(result); }}><kbd>Tab</kbd>Use here</span>}</span>}
    </div>)}
  </div>;
}

const sub = (result: Result) => "sub" in result ? result.sub : undefined;
const label = (result: Result) => result.kind === "try" ? `Try ${result.name}` : result.name;
const goLabel = (result: Result) => {
  if (result.kind === "run") return opensTable(result) ? "Open" : "Use here";
  if (result.kind === "try") return "Try";
  if (result.kind === "unit" || result.kind === "ask") return "Stats explorer";
  return "Open";
};

function RowLead({ result }: { result: Result }) {
  switch (result.kind) {
    case "run": return <span className="cp-art">{isLeagueTool(result.tool) ? <LeagueToolArt tool={result.tool} /> : markFor(result.tool)}</span>;
    case "unit": return <span className="cp-art cp-hex" style={{ "--k": `var(--ui-tft-cost-${result.cost ?? 1})` } as CSSProperties}>
      {result.iconUrl ? <img src={result.iconUrl} alt="" /> : null}
    </span>;
    case "ask": return <span className="cp-art" aria-hidden>
      {result.variant === "3 star" ? <span className="cp-stars">★★★</span>
        : result.variant === "2 star" ? <span className="cp-stars">★★</span>
          : <span className="cp-three"><i /><i /><i /></span>}
    </span>;
    case "champion": return <span className="cp-art"><ChampionIcon id={result.champion.id} name={result.champion.name} mode="desktop" /></span>;
    case "player": return <span className="cp-art"><ProfileIcon player={result.player} size={28} /></span>;
    case "page": {
      const Icon = pageIcons.get(result.page) ?? DashboardIcon;
      return <span className="cp-art"><Icon size={18} aria-hidden /></span>;
    }
    case "action": {
      const Icon = result.action === "switch" ? SwitchIcon : result.action === "refresh" ? RefreshIcon : RotateCcw;
      return <span className="cp-art"><Icon size={18} aria-hidden /></span>;
    }
    case "try": return <span className="cp-art"><i className="cp-try-dot" aria-hidden /></span>;
    case "note": return <span className="cp-art"><i className="cp-try-dot" aria-hidden /></span>;
    case "table": return <span className="cp-art">{markFor(result.id)}</span>;
  }
}
