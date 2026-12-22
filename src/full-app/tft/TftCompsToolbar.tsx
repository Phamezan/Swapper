import { useMemo, useRef, useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { Button } from "@/components/ui/button";
import { SearchField } from "@/components/ui/search-field";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { Art } from "./TftBoard";
import { TftComponentFinder } from "./TftComponentFinder";
import { LOOT_ICONS } from "./lootIcons";
import { availableItemFamilies, PLAY_STYLES, type Assets, type Comp, type Held, type OverviewView, type PlayStyle } from "./model";

const VIEW_OPTIONS: { id: OverviewView; label: string }[] = [
  { id: "list", label: "List" },
  { id: "cards", label: "Boards" },
  { id: "strip", label: "Strip" },
];

function ItemStartControl({ assets, comps, held, onChange }: {
  assets: Assets; comps: readonly Comp[]; held: Held; onChange: (held: Held) => void;
}) {
  const [open, setOpen] = useState(false);
  const families = useMemo(() => availableItemFamilies(comps, assets), [comps, assets]);
  const heldIds = Object.keys(held);
  if (!families.length && !heldIds.length) return null;

  return <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <Button type="button" variant="outline" className="tft-button tft-itemstart"
          aria-label={heldIds.length ? `Item start, ${heldIds.length} held` : "Item start"}>
          <RetryImg src={LOOT_ICONS.component} alt="" className="tft-itemstart-icon" />
          <span>Item start</span>
          {heldIds.length > 0 && <span className="tft-itemstart-held" aria-hidden>
            {heldIds.slice(0, 3).map(id => <span key={id} className="tft-itemstart-held-item">
              <Art id={id} asset={assets.items[id]} />
              {held[id] > 1 && <b>{held[id]}</b>}
            </span>)}
            {heldIds.length > 3 && <span className="tft-itemstart-more">+{heldIds.length - 3}</span>}
          </span>}
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="tft-itemstart-pop" side="bottom" align="start" sideOffset={8} collisionPadding={12}>
          <TftComponentFinder assets={assets} comps={comps} held={held} onChange={onChange} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>;
}

export function TftCompsToolbar({
  query, onQuery, playStyle, onPlayStyle, finderAssets, comps, held, onHeld,
  setNumber, updatedLabel, view, onView, summary,
}: {
  query: string; onQuery: (value: string) => void;
  playStyle: PlayStyle; onPlayStyle: (value: PlayStyle) => void;
  finderAssets?: Assets; comps: readonly Comp[]; held: Held; onHeld: (held: Held) => void;
  setNumber?: number; updatedLabel?: string;
  view: OverviewView; onView: (view: OverviewView) => void;
  summary?: ReactNode;
}) {
  const meta = (setNumber != null || updatedLabel) && <div className="tft-comps-toolbar-meta">
    {setNumber != null && <span className="tft-set">Set {setNumber}</span>}
    {updatedLabel && <span className="tft-updated">{updatedLabel}</span>}
  </div>;
  const row = useRef<HTMLDivElement>(null);
  // The Clear button leaves with the last held item, so focus moves on first.
  const clearHeld = () => {
    row.current?.querySelector<HTMLElement>(".tft-itemstart, input")?.focus();
    onHeld({});
  };
  return <div className="tft-comps-toolbar">
    <div className="tft-comps-toolbar-row" ref={row}>
      <SearchField wrapperClassName="tft-comps-search" aria-label="Search comps, units, traits"
        placeholder="Find comp, unit or trait" value={query}
        onChange={event => onQuery(event.target.value)} onClear={() => onQuery("")} clearOnEscape />
      <div className="tft-well tft-playstyle" role="group" aria-label="Play style">
        {PLAY_STYLES.map(style => <button key={style.id} type="button" className="tft-glyph tft-playstyle-btn"
          aria-pressed={playStyle === style.id} onClick={() => onPlayStyle(style.id)}>{style.label}</button>)}
      </div>
      {finderAssets && <ItemStartControl assets={finderAssets} comps={comps} held={held} onChange={onHeld} />}
      {Object.keys(held).length > 0 && <Tooltip label="Clear held components">
        <Button type="button" variant="ghost" className="tft-button tft-itemstart-clear"
          aria-label="Clear held components" onClick={clearHeld}>Clear</Button>
      </Tooltip>}
      <span className="tft-comps-toolbar-spacer" />
      {!summary && meta}
      <div className="tft-well tft-view-toggle" role="group" aria-label="View">
        {VIEW_OPTIONS.map(({ id, label }) => <button key={id} type="button" className="tft-glyph tft-view-btn"
          aria-pressed={view === id} onClick={() => onView(id)}>{label}</button>)}
      </div>
    </div>
    {summary && <div className="tft-comps-toolbar-sub"><p className="tft-finder-summary" role="status">{summary}</p>{meta}</div>}
  </div>;
}
