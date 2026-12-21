import { useRetryableSource } from "../../lib/retryReact";
import { Tooltip } from "../ui/Tooltip";
import { Art, Board } from "./TftBoard";
import {
  assetName, buildItems, itemHolders, SOURCE_ICONS, syncBeachPopInstruments, variantDiff,
  type Assets, type Comp,
} from "./model";
import "./tft-comp-preview.css";
import "./tft-comps.css";

export function CompPreview({ comp, base, assets }: {
  comp: Comp;
  base?: Comp;
  assets?: Assets;
}) {
  const hasPositions = comp.units.some(unit => unit.board_index != null && unit.board_index < 28);
  const boardUnits = hasPositions ? syncBeachPopInstruments(comp.units, assets) : comp.units;
  const holders = itemHolders(comp, assets);
  const sourceIcon = useRetryableSource([SOURCE_ICONS[comp.source]]);
  const isVariant = Boolean(base && base.id !== comp.id);
  const addedUnits = isVariant ? variantDiff(base!, comp, assets).addedUnits : [];
  const removedUnits = isVariant ? variantDiff(comp, base!, assets).addedUnits : [];
  const addedIds = addedUnits.length ? new Set(addedUnits.map(unit => unit.api_name)) : undefined;

  return <div className="tft-preview">
    <div className="tft-preview-main">
      <div className="tft-preview-head">
        <h3>Final board</h3>
      </div>
      <div className="tft-preview-board">
        <Board units={boardUnits} assets={assets} id={comp.id} added={addedIds} />
      </div>
      {(addedUnits.length > 0 || removedUnits.length > 0) && <div className="tft-preview-swap">
        {addedUnits.length > 0 && <div className="tft-preview-swap-group">
          <span>Added</span>
          {addedUnits.map(unit => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            return <Tooltip key={unit.api_name} label={name}>
              <span className="tft-preview-swap-unit" role="img" aria-label={name}>
                <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
              </span>
            </Tooltip>;
          })}
        </div>}
        {removedUnits.length > 0 && <div className="tft-preview-swap-group">
          <span>Removed</span>
          {removedUnits.map(unit => {
            const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
            return <Tooltip key={unit.api_name} label={name}>
              <span className="tft-preview-swap-unit" role="img" aria-label={name}>
                <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
              </span>
            </Tooltip>;
          })}
        </div>}
      </div>}
    </div>
    <div className="tft-preview-holders">
      <div className="tft-preview-holders-head">
        <h3>Item holders</h3>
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
  </div>;
}
