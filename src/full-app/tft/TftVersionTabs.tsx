import { Layers } from "lucide-react";
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from "react";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, tierGroup, tierLabel, variantDiff, type Assets, type Comp } from "./model";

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
 *  Expects `versions[0]` to be the main version. */
export function TftVersionTabs({ versions, activeId, assets, showTier = true, label = "Versions", mode = "tabs", idPrefix, panelId, className, onPick }: {
  versions: readonly Comp[];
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
  const main = versions[0];
  const cols = Math.min(versions.length, 4);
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
    style={{ "--tft-versions": cols } as CSSProperties}
    onKeyDown={handleKeyDown}
  >
    {versions.map((variant, index) => {
      const selected = variant.id === activeId;
      const tier = tierGroup(variant);
      const isMain = index === 0;
      const diff = isMain ? null : variantDiff(main, variant, assets);
      const hasAdded = Boolean(diff && diff.addedUnits.length > 0);
      const hasSummary = Boolean(diff && diff.summary.length > 0);

      return <Tooltip key={variant.id} label={variant.name}>
        <button
          type="button"
          id={idPrefix ? versionTabId(idPrefix, variant.id) : undefined}
          role={isTabs ? "tab" : undefined}
          aria-selected={isTabs ? selected : undefined}
          aria-pressed={isTabs ? undefined : selected}
          aria-controls={isTabs ? panelId : undefined}
          tabIndex={isTabs ? (selected ? 0 : -1) : undefined}
          className="tft-version-tab"
          data-tier={showTier ? tier : undefined}
          onClick={() => onPick(variant)}
        >
          <span className="tft-version-tab-head">
            {showTier && <b className="tft-version-tier" aria-label={tierLabel(tier, variant.source)}>{tier}</b>}
            <span className="tft-version-name">{variant.name}</span>
          </span>
          {isMain ? <span className="tft-version-diff">Main version</span>
            : hasAdded ? <span className="tft-version-diff">
              <b className="tft-version-plus" aria-hidden>+</b>
              {diff!.addedUnits.map(unit => {
                const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
                return <Tooltip key={unit.api_name} label={name}>
                  <span className="tft-version-unit" role="img" aria-label={name}>
                    <Art id={unit.api_name} asset={assets?.champions[unit.api_name]} />
                  </span>
                </Tooltip>;
              })}
            </span>
            : hasSummary ? <span className="tft-version-diff tft-version-summary">
              {diff!.summary.map((part, i) => <span key={i}>{part}</span>)}
            </span>
            : null}
        </button>
      </Tooltip>;
    })}
  </div>;
}
