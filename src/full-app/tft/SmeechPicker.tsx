import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { SearchField } from "@/components/ui/search-field";
import { Art } from "./TftBoard";
import { assetName, type Assets } from "./model";
import { SMEECH_BOARD_SIZE } from "./smeechSolver";
import "./smeech-picker.css";

const COST_FILTERS = [0, 1, 2, 3, 4, 5, 7] as const;

export type SmeechPickerChamp = { id: string; cost: number; name: string };

export const joinList = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;

export function SmeechPicker({
  assets,
  query,
  onQueryChange,
  cost,
  onCostChange,
  visibleChamps,
  cleanTeam,
  hoverId,
  onHover,
  focusId,
  onFocus,
  gainCountForHover,
  onToggleUnit,
  gridWidth,
  searchInputRef,
  gridWrapRef,
}: {
  assets: Assets;
  query: string;
  onQueryChange: (next: string) => void;
  cost: number;
  onCostChange: (next: number) => void;
  visibleChamps: SmeechPickerChamp[];
  cleanTeam: readonly string[];
  hoverId: string | null;
  onHover: (id: string | null) => void;
  focusId: string | null;
  onFocus: (id: string) => void;
  gainCountForHover: number;
  onToggleUnit: (id: string) => void;
  gridWidth: number;
  searchInputRef: RefObject<HTMLInputElement | null>;
  gridWrapRef: RefObject<HTMLDivElement | null>;
}) {
  // Keep 5 bigger portraits per row (from cc0563b4), sized dynamically to container width.
  const hexPerRow = 5;
  const hexGap = 4;
  const availW = Math.max(200, gridWidth - 12);
  const hexWidth = Math.max(38, Math.min(54, Math.floor((availW - hexGap * (hexPerRow - 1)) / (hexPerRow + 0.5))));

  const rows: SmeechPickerChamp[][] = [];
  for (let i = 0; i < visibleChamps.length; i += hexPerRow) {
    rows.push(visibleChamps.slice(i, i + hexPerRow));
  }
  const activeFocusId = visibleChamps.some(c => c.id === focusId) ? focusId : visibleChamps[0]?.id ?? null;

  function onHexKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const move: Record<string, number> = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index - hexPerRow,
      ArrowDown: index + hexPerRow,
      Home: 0,
      End: visibleChamps.length - 1,
    };
    const nextIdx = move[event.key];
    if (nextIdx === undefined) return;
    event.preventDefault();
    if (nextIdx < 0) {
      searchInputRef.current?.focus();
      return;
    }
    const target = visibleChamps[nextIdx];
    if (!target) return;
    onFocus(target.id);
    onHover(target.id);
    gridWrapRef.current?.querySelector<HTMLButtonElement>(`[data-champ-id="${target.id}"]`)?.focus();
  }

  return (
    <div className="smeech-pick">
      <SearchField
        ref={searchInputRef}
        aria-label="Search champions by name or trait"
        placeholder="Champion or trait"
        value={query}
        trailing={!query && <kbd>/</kbd>}
        onClear={() => onQueryChange("")}
        onChange={event => {
          onQueryChange(event.target.value);
          onHover(null);
        }}
        onKeyDown={event => {
          if (event.key === "Enter" && query) {
            const first = visibleChamps.find(c => !cleanTeam.includes(c.id));
            if (first) {
              event.preventDefault();
              onQueryChange("");
              onToggleUnit(first.id);
            }
          } else if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            onQueryChange("");
          } else if (event.key === "ArrowDown") {
            event.preventDefault();
            gridWrapRef.current?.querySelector<HTMLButtonElement>(".smeech-cz")?.focus();
          }
        }}
      />
      <div className="smeech-costs" role="group" aria-label="Filter by cost">
        {COST_FILTERS.map(c => (
          <button
            key={c}
            type="button"
            data-cost={c || undefined}
            aria-pressed={cost === c}
            onClick={() => onCostChange(c)}
          >
            {c || "All"}
          </button>
        ))}
      </div>
      <div
        ref={gridWrapRef}
        className="smeech-hex-scroll"
        onPointerLeave={() => onHover(null)}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onHover(null);
        }}
      >
        {visibleChamps.length ? (
          <div
            className="smeech-hex-grid"
            role="group"
            aria-label="Champions. Arrow keys move, Enter or Space adds or removes."
            style={{ "--sm-w": `${hexWidth}px`, "--sm-g": `${hexGap}px` } as CSSProperties}
          >
            {rows.map((row, rowIdx) => (
              <div className="smeech-hex-row" key={rowIdx}>
                {row.map((champ, colIdx) => {
                  const flatIndex = rowIdx * hexPerRow + colIdx;
                  const picked = cleanTeam.includes(champ.id);
                  const isHoveredOrFocused = hoverId === champ.id;
                  const gainCount =
                    isHoveredOrFocused && !picked && cleanTeam.length < SMEECH_BOARD_SIZE
                      ? gainCountForHover
                      : 0;
                  const traitNames = Object.keys(assets.champion_traits[champ.id] ?? {})
                    .filter(tid => assets.trait_colors[tid]?.[0] !== 4 && (assets.trait_breakpoints[tid]?.[0] ?? 0) > 0)
                    .map(tid => assetName(tid, assets.traits[tid]));
                  const label = `${champ.name}, ${champ.cost} cost, ${joinList(traitNames) || "no counting trait"}${picked ? ", selected" : ""}`;
                  return (
                    <button
                      key={champ.id}
                      type="button"
                      className={`smeech-cz${picked ? " is-picked" : ""}`}
                      data-champ-id={champ.id}
                      data-cost={champ.cost}
                      tabIndex={champ.id === activeFocusId ? 0 : -1}
                      aria-pressed={picked}
                      aria-label={label}
                      onClick={() => {
                        onFocus(champ.id);
                        onToggleUnit(champ.id);
                      }}
                      onPointerEnter={() => onHover(champ.id)}
                      onFocus={event => {
                        onFocus(champ.id);
                        if (event.currentTarget.matches(":focus-visible")) onHover(champ.id);
                      }}
                      onKeyDown={event => onHexKeyDown(event, flatIndex)}
                    >
                      <Art id={champ.id} asset={assets.champions[champ.id]} />
                      <span className="smeech-pips" aria-hidden="true">
                        {Array.from({ length: gainCount }, (_, i) => <i key={i} />)}
                      </span>
                      <span className="smeech-tick" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        ) : (
          <p className="smeech-empty-search">No champion or trait matches “{query}”.</p>
        )}
      </div>
    </div>
  );
}
