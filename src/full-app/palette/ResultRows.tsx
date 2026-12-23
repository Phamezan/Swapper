import { ChampionIcon } from "../../runes/ChampionIcon";
import { ProfileIcon } from "../ProfileIcon";
import { pageIcons } from "../gameNavigation";
import { DashboardIcon, PlayIcon, RefreshIcon, SwitchIcon } from "../ui/icons";
import { SHEET_ART, toolArt } from "./art";
import type { Result } from "./results";

type Props = { id: string; results: Result[]; active: number; onHover: (index: number) => void; onPick: (result: Result | undefined) => void };

/** One plain list: no frames, no chips, the selected row is only lighter. */
export function PaletteResults({ id, results, active, onHover, onPick }: Props) {
  return <div id={id} role="listbox" aria-label="Results" className="cp-rows">
    {results.map((result, index) => <div key={result.key} id={`palette-${index}`} role="option" aria-selected={index === active}
      aria-label={label(result)} className="cp-row" onMouseDown={event => event.preventDefault()}
      onPointerEnter={() => onHover(index)} onClick={() => onPick(result)}>
      <RowLead result={result} />
      <span className="cp-name">{result.name}</span>
      {result.kind === "player" && result.player.live && <span className="nav-badge live"><i aria-hidden />LIVE</span>}
      {sub(result) && <span className="cp-sub">{sub(result)}</span>}
      <span className="cp-go">{result.kind === "run" ? "use here" : result.kind === "try" ? "try" : "open"}</span>
    </div>)}
  </div>;
}

const sub = (result: Result) => "sub" in result ? result.sub : undefined;
const label = (result: Result) => result.kind === "try" ? `Try ${result.name}` : result.name;

function RowLead({ result }: { result: Result }) {
  switch (result.kind) {
    case "run": return <span className="cp-art"><img src={toolArt(result.tool)} alt="" /></span>;
    case "unit": return <span className="cp-art cp-hex"><img src={unitArt(result.id)} alt="" /></span>;
    case "ask": return <span className="cp-art cp-three" aria-hidden><i /><i /><i /></span>;
    case "champion": return <span className="cp-art"><ChampionIcon id={result.champion.id} name={result.champion.name} mode="desktop" /></span>;
    case "player": return <span className="cp-art"><ProfileIcon player={result.player} size={28} /></span>;
    case "page": {
      const Icon = pageIcons.get(result.page) ?? DashboardIcon;
      return <span className="cp-art"><Icon size={18} aria-hidden /></span>;
    }
    case "action": {
      const Icon = result.action === "switch" ? SwitchIcon : result.action === "refresh" ? RefreshIcon : PlayIcon;
      return <span className="cp-art"><Icon size={18} aria-hidden /></span>;
    }
    case "try": return <span className="cp-art"><i className="cp-try-dot" aria-hidden /></span>;
    case "table": return <span className="cp-art"><img src={SHEET_ART[`TFT Tools:${result.id}`]} alt="" /></span>;
  }
}

const unitArt = (id: string) => `https://assets.tftacademy.com/champions/champion_icons/${id === "DA_Ahri19" ? "DA_19_Ahri" : id}.webp`;
