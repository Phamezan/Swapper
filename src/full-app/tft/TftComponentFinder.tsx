import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { Art } from "./TftBoard";
import { LOOT_ICONS } from "./lootIcons";
import { assetName, availableItemFamilies, type Assets, type Comp, type Held, type ItemFamily } from "./model";

const MAX_HELD = 9;
const FAMILY_ICONS: Record<ItemFamily, string> = {
  components: LOOT_ICONS.component,
  completed: LOOT_ICONS.completed,
  artifacts: LOOT_ICONS.artifactAnvil,
  radiant: LOOT_ICONS.radiant,
  emblems: LOOT_ICONS.emblem,
};

export function TftComponentFinder({ assets, comps, held, onChange }: {
  assets: Assets; comps: readonly Comp[]; held: Held; onChange: (held: Held) => void;
}) {
  const [family, setFamily] = useState<ItemFamily>("components");
  const families = useMemo(() => availableItemFamilies(comps, assets), [comps, assets]);
  const active = families.find(item => item.id === family) ?? families[0];
  const set = (id: string, count: number) => {
    const { [id]: _, ...rest } = held;
    onChange(count > 0 ? { ...rest, [id]: Math.min(count, MAX_HELD) } : rest);
  };
  const heldIds = Object.keys(held);
  if (!families.length && !heldIds.length) return null;
  const ids = active?.ids ?? [];
  return <div className="tft-finder tft-finder-start" role="group" aria-label="Item opener">
    <div className="tft-finder-top">
      <span className="tft-finder-label">Item opener</span>
      {families.length > 0 && <div className="tft-finder-families" role="group" aria-label="Item family">
        {families.map(item => <Tooltip key={item.id} label={item.label}>
          <button type="button" aria-label={item.label} aria-pressed={active?.id === item.id}
            onClick={() => setFamily(item.id)}>
            <RetryImg src={FAMILY_ICONS[item.id]} alt="" draggable={false} />
          </button>
        </Tooltip>)}
      </div>}
      {heldIds.length > 0 && <div className="tft-finder-held" role="group" aria-label="Held items">
        {heldIds.map(id => {
          const name = assetName(id, assets.items[id]);
          return <span className="tft-finder-slot" key={id}>
            <Tooltip label={`${name}. Click to remove.`}>
              <button type="button" className="tft-finder-item" aria-pressed="true"
                aria-label={`Remove ${name}`}
                onClick={() => set(id, 0)}
                onContextMenu={event => { event.preventDefault(); set(id, 0); }}>
                <Art id={id} asset={assets.items[id]} />
              </button>
            </Tooltip>
            <button type="button" className="tft-finder-count" aria-label={`Remove ${name}`}
              onClick={() => set(id, 0)}>×</button>
          </span>;
        })}
        <Button variant="ghost" type="button" className="tft-button tft-finder-clear" onClick={() => onChange({})}>
          Clear
        </Button>
      </div>}
    </div>
    {ids.length > 0 && <div className="tft-finder-well">
      {ids.map(id => {
        const name = assetName(id, assets.items[id]);
        const count = held[id] ?? 0;
        return <span className="tft-finder-slot" key={id}>
          <Tooltip label={count ? `${name}. Click to unhold.` : name}>
            <button type="button" className="tft-finder-item" aria-pressed={count > 0}
              aria-label={count ? `${name}, held. Remove` : `Add ${name}`}
              onClick={() => set(id, count > 0 ? 0 : 1)}
              onContextMenu={event => { event.preventDefault(); set(id, count - 1); }}>
              <Art id={id} asset={assets.items[id]} />
            </button>
          </Tooltip>
          {count > 0 && <button type="button" className="tft-finder-count" aria-label={`Remove ${name}`}
            onClick={() => set(id, count - 1)}>{count}</button>}
        </span>;
      })}
    </div>}
  </div>;
}
