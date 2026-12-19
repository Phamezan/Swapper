import { ChevronRight } from "@/components/icons/lucide";
import { useRetryableSource } from "../../lib/retryReact";
import { Button } from "@/components/ui/button";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board } from "./TftBoard";
import {
  assetName, buildItems, itemHolders, SOURCE_ICONS, syncBeachPopInstruments,
  type Assets, type Comp,
} from "./model";
import "./tft-comp-preview.css";
import "./tft-comps.css";

export function CompPreview({ comp, assets, onOpen }: {
  comp: Comp;
  assets?: Assets;
  onOpen: (comp: Comp) => void;
}) {
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  const boardUnits = hasPositions ? syncBeachPopInstruments(comp.units, assets) : comp.units;
  const holders = itemHolders(comp, assets);
  const sourceIcon = useRetryableSource([SOURCE_ICONS[comp.source]]);

  return <section className="tft-preview" aria-label={`${comp.name} preview`}>
    <header className="tft-preview-head">
      <div>
        <h2>{comp.name}</h2>
        <span>Final board</span>
      </div>
      <Button type="button" className="fa-primary tft-button tft-preview-open" onClick={() => onOpen(comp)}>
        <ChevronRight size={15} aria-hidden />
        Open guide
      </Button>
    </header>
    <div className="tft-preview-board">
      <Board units={boardUnits} assets={assets} id={comp.id} />
    </div>
    <div className="tft-preview-holders">
      <div className="tft-preview-holders-head">
        <h2>Item holders</h2>
        <span className="tft-preview-source">
          {sourceIcon.src && <img key={sourceIcon.key} src={sourceIcon.src} alt="" draggable={false} onError={sourceIcon.onError} onLoad={sourceIcon.onLoad} />}
          {comp.source}
        </span>
      </div>
      {holders.length > 0
        ? <div className="tft-preview-holder-list" role="list">
          {holders.map(unit => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            const items = buildItems(unit.items).slice(0, 3);
            return <div className="tft-preview-holder" role="listitem" key={unit.api_name}>
              <span className="tft-preview-champ"><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>
              <b>{name}</b>
              <span className="tft-preview-items">
                {items.map((id, index) => {
                  const itemName = assetName(id, assets?.items[id]);
                  return <Tooltip key={`${id}-${index}`} label={itemName}>
                    <span className="tft-preview-item" tabIndex={0} role="img" aria-label={itemName}>
                      <Art id={id} asset={assets?.items[id]} />
                    </span>
                  </Tooltip>;
                })}
              </span>
            </div>;
          })}
        </div>
        : <p className="tft-preview-none">No items assigned.</p>}
    </div>
  </section>;
}
