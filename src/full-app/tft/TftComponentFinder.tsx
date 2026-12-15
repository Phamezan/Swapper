import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, ITEM_FAMILIES, itemFamilyIds, type Assets, type Held, type ItemFamily } from "./model";

const MAX_HELD = 9;

export function TftComponentFinder({ assets, held, onChange }: {
  assets: Assets; held: Held; onChange: (held: Held) => void;
}) {
  const [family, setFamily] = useState<ItemFamily>("components");
  const set = (id: string, count: number) => {
    const { [id]: _, ...rest } = held;
    onChange(count > 0 ? { ...rest, [id]: Math.min(count, MAX_HELD) } : rest);
  };
  const ids = itemFamilyIds(family, assets);
  const heldCount = Object.keys(held).length;
  return <div className="tft-finder tft-finder-start" role="group" aria-label="Item start">
    <div className="tft-finder-top">
      <span className="tft-finder-label">Item start</span>
      <div className="tft-finder-families" role="group" aria-label="Item family">
        {ITEM_FAMILIES.map(item => <button key={item.id} type="button" aria-pressed={family === item.id}
          onClick={() => setFamily(item.id)}>{item.label}</button>)}
      </div>
      {heldCount > 0 && <Button variant="ghost" type="button" className="tft-button tft-finder-clear" onClick={() => onChange({})}>
        {heldCount} held · Clear
      </Button>}
    </div>
    <div className="tft-finder-well">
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
    </div>
  </div>;
}
