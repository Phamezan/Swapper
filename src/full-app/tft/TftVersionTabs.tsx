import { Layers } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { Tooltip } from "../ui/Tooltip";
import { Art, CarryLayer } from "./TftBoard";
import { assetName, carries, planLabel, tierGroup, tierLabel, variantDiff, type Assets, type Comp, type Unit } from "./model";

/** Quiet non-interactive label shown when a comp has multiple versions. */
export function VersionCount({ count }: { count: number }) {
  if (count < 2) return null;
  return <span className="tft-version-count">
    <Layers size={13} aria-hidden />
    <span>{count} versions</span>
  </span>;
}

/** Stable DOM id for a version tab so its tabpanel can point back via `aria-labelledby`. */
export function versionTabId(prefix: string, id: string): string {
  return `${prefix}-${id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

/** Accessible version switcher shared by opened strip rows (`mode="tabs"`) and the comp guide (`mode="group"`).
 *  In and Out compare against `main`, which a filter may have taken out of `versions`. */
export function TftVersionTabs({ versions, main = versions[0], activeId, assets, showTier = true, label = "Versions", mode = "tabs", idPrefix, panelId, className, onPick }: {
  versions: readonly Comp[];
  main?: Comp;
  activeId: string;
  assets?: Assets;
  showTier?: boolean;
  label?: string;
  mode?: "tabs" | "group";
  idPrefix?: string;
  panelId?: string;
  className?: string;
  onPick: (comp: Comp) => void;
}) {
  if (versions.length < 2) return null;
  const isTabs = mode === "tabs";

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "Home" && event.key !== "End") return;
    const selector = isTabs ? '[role="tab"]' : "button";
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>(selector));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0 || !buttons.length) return;
    event.preventDefault();
    const nextIndex = event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
        : (current + (event.key === "ArrowRight" ? 1 : -1) + buttons.length) % buttons.length;
    const next = versions[nextIndex];
    if (!next) return;
    onPick(next);
    buttons[nextIndex]?.focus({ preventScroll: true });
  };

  return <div
    className={className ? `tft-version-tabs ${className}` : "tft-version-tabs"}
    role={isTabs ? "tablist" : "group"}
    aria-label={label}
    onKeyDown={handleKeyDown}
  >
    {versions.map(variant => {
      const selected = variant.id === activeId;
      const tier = tierGroup(variant);
      const hasTier = showTier && tier !== "X";
      const isMain = variant.id === main.id;
      const featured = carries(variant);
      const mainPlan = isMain ? planLabel(variant) : null;
      const diff = isMain ? null : variantDiff(main, variant, assets);
      const hasUnitDiff = Boolean(diff && (diff.addedUnits.length > 0 || diff.removedUnits.length > 0));
      const hasSummary = Boolean(diff && diff.summary.length > 0);

      const unitNames = (units: Unit[]) => units.map(unit => assetName(unit.api_name, assets?.champions[unit.api_name])).join(", ");
      const tip = [
        variant.name,
        diff?.addedUnits.length ? `In: ${unitNames(diff.addedUnits)}` : "",
        diff?.removedUnits.length ? `Out: ${unitNames(diff.removedUnits)}` : "",
      ].filter(Boolean).join(". ");

      return <Tooltip key={variant.id} label={tip}>
        <button
          type="button"
          id={idPrefix ? versionTabId(idPrefix, variant.id) : undefined}
          role={isTabs ? "tab" : undefined}
          aria-selected={isTabs ? selected : undefined}
          aria-pressed={isTabs ? undefined : selected}
          aria-controls={isTabs ? panelId : undefined}
          tabIndex={isTabs ? (selected ? 0 : -1) : undefined}
          className="tft-version-tab"
          data-tier={hasTier ? tier : undefined}
          onClick={() => onPick(variant)}
        >
          {featured.length > 0 && <span className="tft-strip-carries" aria-hidden="true">
            <CarryLayer units={featured} assets={assets} />
          </span>}
          <span className="tft-version-content">
            <span className="tft-version-tab-head">
              {hasTier && <b className="tft-version-tier" aria-label={tierLabel(tier, variant.source)}>{tier}</b>}
              <span className="tft-version-name">{variant.name}</span>
            </span>
            {isMain ? <>
              <span className="sr-only">Main version</span>
              {mainPlan && <span className="tft-version-diff">{mainPlan}</span>}
            </> : hasUnitDiff ? <span className="tft-version-diff">
              {diff!.addedUnits.length > 0 && <>
                <span className="tft-version-k">In</span>
                {diff!.addedUnits.map((unit, i) => {
                  const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
                  return <Tooltip key={`in-${i}`} label={name}>
                    <span className="tft-version-unit" role="img" aria-label={name}>
                      <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
                    </span>
                  </Tooltip>;
                })}
              </>}
              {diff!.removedUnits.length > 0 && <>
                <span className="tft-version-k">Out</span>
                {diff!.removedUnits.map((unit, i) => {
                  const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
                  return <Tooltip key={`out-${i}`} label={name}>
                    <span className="tft-version-unit" role="img" aria-label={name}>
                      <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
                    </span>
                  </Tooltip>;
                })}
              </>}
            </span> : hasSummary ? <span className="tft-version-diff tft-version-summary">
              {diff!.summary.map((part, i) => <span key={i}>{part}</span>)}
            </span> : null}
          </span>
        </button>
      </Tooltip>;
    })}
  </div>;
}
