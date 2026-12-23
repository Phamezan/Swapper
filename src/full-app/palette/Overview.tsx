import { useMemo } from "react";
import { RotateCcw, User } from "@/components/icons/lucide";
import { RefreshIcon } from "../ui/icons";
import { pageIcons } from "../gameNavigation";
import { toolArt, SHEET_ART } from "./art";
import { LeagueToolArt } from "./leagueTools";
import { isLeagueTool, type OverviewEntry, type OverviewGroup, type ToolId } from "./model";

export type FooterEntry = { id: string; name: string };

type Props = {
  id: string;
  groups: OverviewGroup[];
  active: number;
  footer: FooterEntry[];
  activeFooter: number;
  accountIcon?: string | null;
  onHover: (index: number) => void;
  onOpen: (entry: OverviewEntry) => void;
  onAction: (id: string) => void;
};

/** One icon per entry, so a glance names every door. */
function EntryArt({ entry }: { entry: OverviewEntry }) {
  if (entry.kind === "tool") {
    const id = entry.id as ToolId;
    return isLeagueTool(id) ? <LeagueToolArt tool={id} /> : <img src={toolArt(id)} alt="" />;
  }
  if (entry.kind === "loot") return <img src={toolArt("augment-loot")} alt="" />;
  if (entry.kind === "table") return <img src={SHEET_ART[`TFT Tools:${entry.id}`]} alt="" />;
  const Icon = pageIcons.get(entry.id);
  return Icon ? <Icon size={18} aria-hidden /> : null;
}

export function PaletteOverview({ id, groups, active, footer, activeFooter, accountIcon, onHover, onOpen, onAction }: Props) {
  const offsets = useMemo(() => {
    const out: number[] = [];
    let running = 0;
    for (const group of groups) { out.push(running); running += group.entries.length; }
    return out;
  }, [groups]);
  return <div id={id} role="listbox" aria-label="All tools and pages" className="cp-over">
    <div className="cp-cols">
      {groups.map((group, groupIndex) => <div key={group.title} role="group" aria-label={group.title}>
        <h3>{group.title}</h3>
        {group.entries.map((entry, entryIndex) => {
          const index = offsets[groupIndex] + entryIndex;
          const label = `${entry.name}, ${entry.kind === "tool" || entry.kind === "loot" ? "opens here" : "opens a page"}`;
          return <div key={`${entry.kind}:${entry.id}`} id={`palette-${index}`} role="option" aria-selected={index === active}
            aria-label={label} className="cp-item" onMouseDown={event => event.preventDefault()}
            onPointerEnter={() => onHover(index)} onClick={() => onOpen(entry)}>
            <span className="cp-art"><EntryArt entry={entry} /></span>
            <span className="cp-name">{entry.name}</span>
            {entry.kind === "tool" && entry.hint && <span className="cp-hint">{entry.hint}</span>}
            {entry.kind === "loot" && entry.hint && <span className="cp-hint">{entry.hint}</span>}
          </div>;
        })}
      </div>)}
    </div>
    <div className="cp-foot">
      {footer.map((entry, index) => <div key={entry.id} id={`palette-${activeFooterIndex(groups, index)}`} role="option"
        aria-selected={index === activeFooter} className="cp-act" onMouseDown={event => event.preventDefault()}
        onPointerEnter={() => onHover(entryCount(groups) + index)} onClick={() => onAction(entry.id)}>
        <span className="cp-art">{entry.id === "switch"
          ? (accountIcon ? <img src={accountIcon} alt="" /> : <User size={17} aria-hidden />)
          : entry.id === "refresh" ? <RefreshIcon size={17} aria-hidden />
            : <RotateCcw size={17} aria-hidden />}</span>
        <span>{entry.name}</span>
      </div>)}
    </div>
  </div>;
}

const entryCount = (groups: OverviewGroup[]) => groups.reduce((sum, group) => sum + group.entries.length, 0);
const activeFooterIndex = (groups: OverviewGroup[], index: number) => entryCount(groups) + index;
