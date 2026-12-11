import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, type Assets, type Held } from "./model";

const MAX_HELD = 9;

export function TftComponentFinder({ ids, assets, held, onChange }: {
  ids: string[]; assets: Assets; held: Held; onChange: (held: Held) => void;
}) {
  const set = (id: string, count: number) => {
    const { [id]: _, ...rest } = held;
    onChange(count > 0 ? { ...rest, [id]: Math.min(count, MAX_HELD) } : rest);
  };
  return <div className="tft-finder" role="group" aria-label="Held components">
    <span className="tft-finder-label">Components</span>
    <div className="tft-finder-well">
      {ids.map(id => {
        const name = assetName(id, assets.items[id]);
        const count = held[id] ?? 0;
        return <span className="tft-finder-slot" key={id}>
          <Tooltip label={count ? `${name}. Click for one more.` : name}>
            <button type="button" className="tft-finder-item" aria-pressed={count > 0}
              aria-label={count ? `${name}, ${count} held. Add one` : `Add ${name}`}
              onClick={() => set(id, count + 1)}
              onContextMenu={event => { event.preventDefault(); set(id, count - 1); }}>
              <Art id={id} asset={assets.items[id]} />
            </button>
          </Tooltip>
          {count > 0 && <button type="button" className="tft-finder-count" aria-label={`Remove one ${name}`}
            onClick={() => set(id, count - 1)}>{count}</button>}
        </span>;
      })}
    </div>
    {Object.keys(held).length > 0 && <Button variant="ghost" type="button" className="tft-button tft-finder-clear" onClick={() => onChange({})}>Clear</Button>}
  </div>;
}
