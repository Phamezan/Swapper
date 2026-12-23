import type { RefObject } from "react";
import { ChevronLeft, ChevronRight, LockKeyhole, Settings2, X } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Notice } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { RetryImg } from "../ui/RetryImg";
import { Art } from "./TftBoard";
import { assetName, type Assets } from "./model";
import { GOLD_ICON } from "./toolIcons";
import { SMEECH_BOARD_SIZE, type SmeechSolvedBoard } from "./smeechSolver";
import type { SmeechAltKey } from "./smeech.worker";

const HIDE_COSTS = [4, 5, 7] as const;

export type HideState = { unlock: boolean; 4: boolean; 5: boolean; 7: boolean };
export type AltBoardsMap = Partial<Record<SmeechAltKey, SmeechSolvedBoard | null>>;

const joinList = (items: string[]) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
const shortUnitName = (name: string) =>
  name
    .replace("Renata Glasc", "Renata")
    .replace("Nunu & Willump", "Nunu")
    .replace("True Damage Akali", "TD Akali")
    .replace("Miss Fortune", "M. Fortune");

const boardSummary = (board: SmeechSolvedBoard) =>
  [
    board.remove.length ? `${board.remove.length} ${board.remove.length === 1 ? "swap" : "swaps"}` : "",
    board.emblems ? `${board.emblems} new ${board.emblems === 1 ? "emblem" : "emblems"}` : board.give.length ? "" : "no emblems",
  ].filter(Boolean).join(", ");

const coin = (gold: number) => (
  <span className="smeech-cost">
    <img src={GOLD_ICON} alt="" />
    {gold} gold
  </span>
);

export function SmeechResults({
  assets,
  cleanTeam,
  swaps,
  onSetSwaps,
  hide,
  onSetHide,
  ownedList,
  only,
  onSetOnly,
  filtersOpen,
  onToggleFilters,
  emblemsOpen,
  onToggleEmblems,
  emblemByTrait,
  onAddEmblem,
  onDropEmblem,
  onResetFilters,
  boards,
  done,
  slow,
  alts,
  altsPending,
  workerError,
  onRetryWorker,
  openBoard,
  onOpenBoard,
  onToggleUnit,
  onClearTeam,
  canUsePinned,
  onApplyPinned,
  notice,
  filterBtnRef,
  addEmblemBtnRef,
}: {
  assets: Assets;
  cleanTeam: readonly string[];
  swaps: boolean;
  onSetSwaps: (next: boolean) => void;
  hide: HideState;
  onSetHide: (next: HideState | ((prev: HideState) => HideState)) => void;
  ownedList: readonly string[];
  only: boolean;
  onSetOnly: (next: boolean) => void;
  filtersOpen: boolean;
  onToggleFilters: () => void;
  emblemsOpen: boolean;
  onToggleEmblems: () => void;
  emblemByTrait: ReadonlyMap<string, string>;
  onAddEmblem: (traitId: string) => void;
  onDropEmblem: (traitId: string) => void;
  onResetFilters: () => void;
  boards: readonly SmeechSolvedBoard[];
  done: boolean;
  slow: boolean;
  alts: AltBoardsMap;
  altsPending: boolean;
  workerError: boolean;
  onRetryWorker: () => void;
  openBoard: number | null;
  onOpenBoard: (index: number | null) => void;
  onToggleUnit: (id: string) => void;
  onClearTeam: () => void;
  canUsePinned: boolean;
  onApplyPinned: () => void;
  notice: string;
  filterBtnRef: RefObject<HTMLButtonElement | null>;
  addEmblemBtnRef: RefObject<HTMLButtonElement | null>;
}) {
  const activeFilterCount = Number(hide.unlock) + Number(hide[4]) + Number(hide[5]) + Number(hide[7]) + Number(only);

  function renderUnitCard(id: string, variant: "add" | "kept" | "rm") {
    const fullName = assetName(id, assets.champions[id]);
    const label = shortUnitName(fullName);
    const unlockText = variant === "add" ? assets.champion_cards?.[id]?.unlock : null;
    const costVal = assets.champion_costs[id];
    const tip = unlockText ? `${fullName} (Unlock: ${unlockText}). Click to add.` : variant === "add" ? `Add ${fullName} to your units` : fullName;
    const content = (
      <>
        <span className="smeech-unit-h" data-cost={costVal}>
          <Art id={id} asset={assets.champions[id]} />
          {unlockText && <span className="smeech-unit-lock" aria-hidden><LockKeyhole size={11} /></span>}
        </span>
        <span className="smeech-unit-n">{label}</span>
      </>
    );
    return (
      <Tooltip key={`${variant}-${id}`} label={tip}>
        {variant === "add" ? (
          <button
            type="button"
            className="smeech-unit"
            onClick={() => onToggleUnit(id)}
            aria-label={tip}
          >
            {content}
          </button>
        ) : (
          <span className={`smeech-unit${variant === "rm" ? " is-rm" : ""}`} tabIndex={0} aria-label={fullName}>
            {content}
          </span>
        )}
      </Tooltip>
    );
  }

  function renderEmblemLines(board: SmeechSolvedBoard) {
    if (!board.give.length) return null;
    return board.give.map(grant => (
      <div className="smeech-emline" key={`${grant.trait}-${grant.unit}`}>
        <RetryImg src={assets.items[grant.item]?.icon_url ?? undefined} alt="" />
        <b>{assetName(grant.trait, assets.traits[grant.trait])} Emblem on {assetName(grant.unit, assets.champions[grant.unit])}</b>
        <span>{grant.owned ? "yours" : "you need this one"}</span>
      </div>
    ));
  }

  return (
    <>
      <div className="smeech-bar">
        <div className="smeech-seg" role="group" aria-label="Team changes">
          <button
            type="button"
            aria-pressed={!swaps}
            onClick={() => onSetSwaps(false)}
          >
            Keep my team
          </button>
          <Tooltip label="The board may take out up to two of your units">
            <button
              type="button"
              aria-pressed={swaps}
              onClick={() => onSetSwaps(true)}
            >
              Allow 2 swaps
            </button>
          </Tooltip>
        </div>
        <Button
          ref={filterBtnRef}
          type="button"
          variant="outline"
          className="smeech-filter-btn"
          aria-expanded={filtersOpen}
          aria-controls="smeech-filters"
          onClick={onToggleFilters}
        >
          <Settings2 size={15} aria-hidden />
          Filters{activeFilterCount ? ` (${activeFilterCount})` : ""}
          {ownedList.map((tid, idx) => {
            const itemId = emblemByTrait.get(tid);
            const icon = itemId ? assets.items[itemId]?.icon_url : null;
            return icon ? <img key={`${tid}-${idx}`} src={icon} alt={`${assetName(tid, assets.traits[tid])} Emblem owned`} /> : null;
          })}
        </Button>
      </div>

      {filtersOpen && (
        <div className="smeech-filters" id="smeech-filters">
          <div className="smeech-frow">
            <b>Don’t add</b>
            <label className="smeech-switch-label">
              <Switch
                size="sm"
                checked={hide.unlock}
                onCheckedChange={checked => onSetHide(prev => ({ ...prev, unlock: checked }))}
              />
              Units to unlock
            </label>
            {HIDE_COSTS.map(c => (
              <label className="smeech-switch-label" key={c}>
                <Switch
                  size="sm"
                  checked={hide[c]}
                  onCheckedChange={checked => onSetHide(prev => ({ ...prev, [c]: checked }))}
                />
                {c}-cost
              </label>
            ))}
          </div>
          <div className="smeech-frow">
            <b>Your emblems</b>
            {ownedList.map((tid, idx) => {
              const itemId = emblemByTrait.get(tid);
              const tName = assetName(tid, assets.traits[tid]);
              return (
                <span className="smeech-emb-chip" key={`${tid}-${idx}`}>
                  {itemId && <RetryImg src={assets.items[itemId]?.icon_url ?? undefined} alt="" />}
                  {tName}
                  <button type="button" aria-label={`Remove ${tName} Emblem`} onClick={() => onDropEmblem(tid)}>
                    <X size={13} aria-hidden />
                  </button>
                </span>
              );
            })}
            <button
              ref={addEmblemBtnRef}
              type="button"
              className="smeech-link"
              aria-expanded={emblemsOpen}
              onClick={onToggleEmblems}
            >
              {emblemsOpen ? "Done" : "Add emblem"}
            </button>
          </div>
          {emblemsOpen && (
            <div className="smeech-emgrid" role="group" aria-label="Choose an emblem you own">
              {[...emblemByTrait.entries()]
                .sort(([a], [b]) => assetName(a, assets.traits[a]).localeCompare(assetName(b, assets.traits[b])))
                .map(([tid, itemId]) => {
                  const tName = assetName(tid, assets.traits[tid]);
                  return (
                    <Tooltip key={tid} label={`${tName} Emblem`}>
                      <button type="button" aria-label={`Add ${tName} Emblem`} onClick={() => onAddEmblem(tid)}>
                        <RetryImg src={assets.items[itemId]?.icon_url ?? undefined} alt="" />
                      </button>
                    </Tooltip>
                  );
                })}
            </div>
          )}
          <div className="smeech-frow">
            <label className="smeech-switch-label">
              <Switch
                size="sm"
                checked={only}
                onCheckedChange={onSetOnly}
              />
              Only use my emblems
            </label>
            {(activeFilterCount > 0 || ownedList.length > 0) && (
              <button type="button" className="smeech-link smeech-reset-link" onClick={onResetFilters}>
                Reset
              </button>
            )}
          </div>
        </div>
      )}

      <div className="smeech-res" aria-live="polite">
        {!cleanTeam.length ? (
          <div className="smeech-state">
            <h4>Nine traits, one champion</h4>
            <p>Click any champion you have. Boards that reach nine appear here from the first one.</p>
            {canUsePinned && (
              <div className="smeech-state-acts">
                <Button type="button" variant="outline" onClick={onApplyPinned}>
                  Use pinned comp
                </Button>
              </div>
            )}
          </div>
        ) : workerError ? (
          <div className="smeech-state">
            <Notice
              tone="error"
              action={<Button type="button" variant="outline" onClick={onRetryWorker}>Retry</Button>}
            >
              Couldn’t run the board search.
            </Notice>
          </div>
        ) : !boards.length && !done ? (
          slow ? (
            <div className="smeech-best">
              <div className="smeech-bh">
                <span className="smeech-cost">
                  <span className="smeech-spin" aria-hidden="true" />
                  Finding boards
                </span>
                <span className="smeech-bh-sub">You can keep clicking.</span>
              </div>
              <div className="smeech-skel-hex" aria-hidden="true">
                {Array.from({ length: 5 }, (_, i) => <i key={i} />)}
              </div>
            </div>
          ) : null
        ) : !boards.length ? (
          (() => {
            const slotsLeft = SMEECH_BOARD_SIZE - cleanTeam.length;
            const why = !swaps && cleanTeam.length === SMEECH_BOARD_SIZE
              ? "All nine slots are taken and your team is short of nine traits."
              : !swaps
                ? `Keeping all ${cleanTeam.length} of your units leaves ${slotsLeft} ${slotsLeft === 1 ? "slot" : "slots"}, and no ${slotsLeft === 1 ? "single addition reaches" : "additions reach"} nine traits${only ? " with your emblems" : ""}.`
                : "Even with two swaps, these units and settings stop short of nine traits.";
            const anyWay = Boolean(alts.swaps || alts.emblems || alts.filters);
            return (
              <div className="smeech-state">
                <h4>No board from here</h4>
                <p>{why}</p>
                <div className="smeech-state-acts">
                  {alts.swaps && (
                    <Button type="button" variant="default" onClick={() => onSetSwaps(true)}>
                      Allow 2 swaps: {alts.swaps.gold} gold
                    </Button>
                  )}
                  {alts.emblems && (
                    <Button type="button" variant="outline" onClick={() => onSetOnly(false)}>
                      Allow a new emblem: {alts.emblems.gold} gold
                    </Button>
                  )}
                  {alts.filters && (
                    <Button type="button" variant="outline" onClick={() => onSetHide({ unlock: false, 4: false, 5: false, 7: false })}>
                      Allow all units: {alts.filters.gold} gold
                    </Button>
                  )}
                  <Button type="button" variant="outline" onClick={onClearTeam}>
                    Clear units
                  </Button>
                </div>
                {!anyWay && !altsPending && <p>Take a unit out and boards come back.</p>}
              </div>
            );
          })()
        ) : openBoard != null && boards[openBoard] ? (
          (() => {
            const b = boards[openBoard];
            const unlocks = b.add.filter(id => assets.champion_cards?.[id]?.unlock);
            return (
              <div className="smeech-best">
                <div className="smeech-bh">
                  <Button type="button" variant="outline" onClick={() => onOpenBoard(null)}>
                    <ChevronLeft size={15} aria-hidden />
                    All boards
                  </Button>
                  {coin(b.gold)}
                  <span className="smeech-bh-sub">{boardSummary(b)}</span>
                </div>
                <div className="smeech-bu">
                  {b.kept.map(id => renderUnitCard(id, "kept"))}
                  {b.add.map(id => renderUnitCard(id, "add"))}
                </div>
                <dl className="smeech-lines">
                  {b.kept.length > 0 && (
                    <>
                      <dt>Keep</dt>
                      <dd>{joinList(b.kept.map(id => assetName(id, assets.champions[id])))}</dd>
                    </>
                  )}
                  {b.add.length > 0 && (
                    <>
                      <dt>Add</dt>
                      <dd>{joinList(b.add.map(id => assetName(id, assets.champions[id])))}</dd>
                    </>
                  )}
                  {b.remove.length > 0 && (
                    <>
                      <dt className="is-rm">Remove</dt>
                      <dd>{joinList(b.remove.map(id => assetName(id, assets.champions[id])))}</dd>
                    </>
                  )}
                  {unlocks.map(id => (
                    <div key={id} style={{ display: "contents" }}>
                      <dt>Unlock</dt>
                      <dd className="is-unlock">{assetName(id, assets.champions[id])}: {assets.champion_cards?.[id]?.unlock}</dd>
                    </div>
                  ))}
                </dl>
                {renderEmblemLines(b)}
              </div>
            );
          })()
        ) : (
          (() => {
            const best = boards[0];
            const unlocked = !best.add.length && !best.give.length && !best.remove.length;
            const names = (ids: string[]) => joinList(ids.map(id => assetName(id, assets.champions[id])));
            const differs = (alt: SmeechSolvedBoard) => {
              const inUnits = alt.add.filter(id => !best.add.includes(id));
              const outUnits = best.add.filter(id => !alt.add.includes(id));
              const freshEmb = alt.give.filter(g => !g.owned).map(g => `${assetName(g.trait, assets.traits[g.trait])} Emblem`).join(", ");
              const body = inUnits.length && outUnits.length
                ? `${names(inUnits)} for ${names(outUnits)}`
                : inUnits.length
                  ? `Add ${names(inUnits)}`
                  : outUnits.length
                    ? `Without ${names(outUnits)}`
                    : "Same units";
              return (
                <>
                  {alt.remove.length > 0 && <span className="smeech-alt-out">Take out {names(alt.remove)}. </span>}
                  {body}
                  {freshEmb ? `, ${freshEmb}` : ""}
                </>
              );
            };
            return (
              <>
                <div className="smeech-best">
                  <div className="smeech-bh">
                    {unlocked ? (
                      <span className="smeech-cost">Nothing to buy</span>
                    ) : (
                      <>
                        {coin(best.gold)}
                        <span className="smeech-bh-sub">{done ? boardSummary(best) : "Still checking"}</span>
                      </>
                    )}
                    <div className="smeech-bh-right">
                      <Button type="button" variant="outline" disabled={!done} onClick={() => onOpenBoard(0)}>
                        Details
                      </Button>
                    </div>
                  </div>
                  {!unlocked && (
                    <div className="smeech-bu">
                      {best.add.map(id => renderUnitCard(id, "add"))}
                      {best.remove.length > 0 && (
                        <>
                          <span className="smeech-sep" aria-label="take out">−</span>
                          {best.remove.map(id => renderUnitCard(id, "rm"))}
                        </>
                      )}
                    </div>
                  )}
                  {renderEmblemLines(best)}
                </div>
                {boards.slice(1).map((alt, i) => (
                  <button
                    key={`${alt.add.join()}-${alt.remove.join()}-${i}`}
                    type="button"
                    className="smeech-alt-row"
                    disabled={!done}
                    onClick={() => onOpenBoard(i + 1)}
                  >
                    {coin(alt.gold)}
                    <span className="smeech-alt-hs">
                      {alt.add.map(id => (
                        <i
                          key={id}
                          className={best.add.includes(id) ? undefined : "is-new"}
                          data-cost={assets.champion_costs[id]}
                        >
                          <Art id={id} asset={assets.champions[id]} />
                        </i>
                      ))}
                    </span>
                    <span className="smeech-alt-names">{differs(alt)}</span>
                    <ChevronRight size={15} aria-hidden />
                  </button>
                ))}
              </>
            );
          })()
        )}
      </div>

      {notice && <p className="tool-note" role="status">{notice}</p>}
    </>
  );
}
