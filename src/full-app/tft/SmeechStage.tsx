import type { CSSProperties, ReactNode } from "react";
import { X } from "@/components/icons/lucide";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, type Assets } from "./model";
import { SMEECH_ICON } from "./toolsData";
import {
  activeSmeechTraits,
  isUnlockableChampion,
  SMEECH_BOARD_SIZE,
  SMEECH_REQUIRED_TRAITS,
  type SmeechSolvedBoard,
} from "./smeechSolver";

const HEX_SHAPE = "27,1 53,16 53,46 27,61 1,46 1,16";
const RING_POINTS = "35,2 68,21 68,59 35,78 2,59 2,21";

export type SmeechTraitCell = {
  tid: string;
  kind: "on" | "plan" | "pre" | "lose" | "near";
  name: string;
  icon: string | null;
  n: number;
  step: number;
  tone: string;
  faces: { key: string; src: string | null; emblem: boolean }[];
  label: string;
};

export type SmeechStageModel = {
  cells: SmeechTraitCell[];
  on: string[];
  gain: string[];
  lose: string[];
  after: Record<string, number> | null;
  board: SmeechSolvedBoard | null;
  full: Record<string, number> | null;
  isDetail: boolean;
};

export function SmeechStage({
  assets,
  stage,
  cleanTeam,
  hoverId,
  narrow,
  here,
  arrive,
  isWorking,
  isDone,
  onToggleUnit,
  onClearHover,
  onClearTeam,
}: {
  assets: Assets;
  stage: SmeechStageModel;
  cleanTeam: readonly string[];
  hoverId: string | null;
  narrow: boolean;
  here: boolean;
  arrive: boolean;
  isWorking: boolean;
  isDone: boolean;
  onToggleUnit: (id: string) => void;
  onClearHover: () => void;
  onClearTeam: () => void;
}) {
  let sayContent: ReactNode = null;
  if (hoverId && !cleanTeam.includes(hoverId)) {
    const name = assetName(hoverId, assets.champions[hoverId]);
    const closer = cleanTeam.length < SMEECH_BOARD_SIZE && stage.after
      ? Object.keys(assets.champion_traits[hoverId] ?? {}).filter(tid =>
        assets.trait_colors[tid]?.[0] !== 4 &&
        (assets.trait_breakpoints[tid]?.[0] ?? 0) > 0 &&
        !stage.gain.includes(tid) &&
        !stage.on.includes(tid)
      )
      : [];
    sayContent = (
      <>
        <b>{name}</b>:{" "}
        {cleanTeam.length >= SMEECH_BOARD_SIZE
          ? "your board is full"
          : stage.gain.length
            ? <><b>{stage.on.length + stage.gain.length} of 9</b> with them</>
            : "no new trait yet"}
        {closer.length > 0 && `. Builds ${closer.map(tid => `${assetName(tid, assets.traits[tid])} ${stage.after?.[tid] ?? 0}/${assets.trait_breakpoints[tid]?.[0] ?? 1}`).join(", ")}`}
        {isUnlockableChampion(assets, hoverId) && ". Must be unlocked"}
      </>
    );
  } else if (hoverId) {
    const name = assetName(hoverId, assets.champions[hoverId]);
    sayContent = (
      <>
        <b>{name}</b>:{" "}
        {stage.lose.length
          ? <>without them, <b>{stage.on.length - stage.lose.length} of 9</b></>
          : "no trait depends on them"}
      </>
    );
  } else if (!cleanTeam.length) {
    sayContent = "Click the champions you have.";
  } else if (stage.isDetail && stage.board && stage.full) {
    sayContent = (
      <>
        This board has <b>{activeSmeechTraits(assets, stage.full).length} traits</b>. Dashed ones are not on your units yet.
      </>
    );
  } else if (stage.on.length >= SMEECH_REQUIRED_TRAITS) {
    sayContent = <><b>Your units already unlock Smeech.</b> Field them at level 9.</>;
  } else if (isWorking && !isDone) {
    sayContent = stage.board ? "Checking for cheaper boards." : "Finding boards.";
  } else if (stage.board) {
    sayContent = <>On your units now.<br /><b>Dashed</b>: what the best board adds.</>;
  } else if (isDone) {
    sayContent = <><b>No board reaches 9</b> with these settings.</>;
  }

  const slotPos = (index: number) => {
    if (narrow) {
      return { left: `${(index % 3) * 33.333}%`, top: `${Math.floor(index / 3) * 38}px`, width: "33.333%" };
    }
    const col = index < 5 ? index : index - 5 + 0.5;
    const row = index < 5 ? 0 : 88;
    const pct = 100 / 5.5;
    return { left: `${col * pct}%`, top: `${row}px`, width: `${pct}%` };
  };

  const haveCount = Math.min(SMEECH_REQUIRED_TRAITS, stage.on.length);
  const planCount = stage.board ? SMEECH_REQUIRED_TRAITS - haveCount : 0;

  return (
    <>
      <div className="smeech-head9">
        <h3>
          <b>{stage.on.length}</b>
          of 9 traits
        </h3>
        <p className="smeech-say" aria-live="polite">{sayContent}</p>
      </div>

      <div className="smeech-nine">
        {Array.from({ length: 9 }, (_, i) => {
          const cell = stage.cells[i];
          const pos = slotPos(i);
          if (!cell) {
            return (
              <div key={`sock-${i}`} className="smeech-sock" style={{ ...pos, "--sm-cell-w": pos.width } as CSSProperties} aria-hidden="true">
                <div className="smeech-hx">
                  <svg className="smeech-shape" viewBox="0 0 54 62" preserveAspectRatio="none">
                    <polygon points={HEX_SHAPE} />
                  </svg>
                </div>
              </div>
            );
          }
          return (
            <div
              key={cell.tid}
              className={`smeech-cell is-${cell.kind} is-in`}
              style={{ ...pos, "--sm-tone": cell.tone, "--sm-cell-w": pos.width } as CSSProperties}
              role="img"
              aria-label={cell.label}
            >
              <div className="smeech-hx">
                <svg className="smeech-shape" viewBox="0 0 54 62" preserveAspectRatio="none" aria-hidden="true">
                  <polygon points={HEX_SHAPE} />
                </svg>
                {cell.icon && <img className="smeech-ti" src={cell.icon} alt="" loading="lazy" decoding="async" />}
                <b>{cell.n}/{cell.step}</b>
                {cell.faces.length > 0 && (
                  <span className="smeech-faces" aria-hidden="true">
                    {cell.faces.map(f => f.src && (
                      <img key={f.key} className={f.emblem ? "is-em" : undefined} src={f.src} alt="" loading="lazy" decoding="async" />
                    ))}
                  </span>
                )}
              </div>
              <div className="smeech-nm">{cell.name}</div>
            </div>
          );
        })}

        <div
          className={`smeech-cell smeech-boss${here ? " is-here" : ""}${arrive ? " is-arrive" : ""}`}
          style={slotPos(9) as CSSProperties}
          role="img"
          aria-label={here ? "Smeech unlocked by your units" : `Smeech, locked, ${haveCount} of 9 traits on your units`}
        >
          <div className="smeech-hx">
            <svg viewBox="0 0 70 80" aria-hidden="true">
              {Array.from({ length: 9 }, (_, k) => (
                <polygon key={`bg-${k}`} pathLength={90} points={RING_POINTS} stroke="#333" strokeDasharray="8 90" strokeDashoffset={-k * 10} />
              ))}
              {Array.from({ length: haveCount }, (_, k) => (
                <polygon key={`on-${k}`} pathLength={90} points={RING_POINTS} stroke="#f5f5f5" strokeDasharray="8 90" strokeDashoffset={-k * 10} />
              ))}
              {Array.from({ length: planCount }, (_, k) => (
                <polygon key={`pl-${k}`} pathLength={90} points={RING_POINTS} stroke="#8d8d8d" strokeDasharray="3 2 3 90" strokeDashoffset={-(haveCount + k) * 10} />
              ))}
            </svg>
            <img src={SMEECH_ICON} alt="" loading="lazy" decoding="async" />
          </div>
          <div className="smeech-nm">{here ? "Unlocked" : "Smeech"}</div>
        </div>
      </div>

      <div className="smeech-mine" role="group" aria-label="Your units">
        {Array.from({ length: SMEECH_BOARD_SIZE }, (_, i) => {
          const id = cleanTeam[i];
          if (!id) return <span key={`empty-${i}`} className="smeech-slot" aria-hidden="true" />;
          const removed = Boolean(stage.board?.remove.includes(id));
          const name = assetName(id, assets.champions[id]);
          const tip = removed ? `${name}, this board takes them out. Click to remove.` : `Remove ${name}`;
          return (
            <Tooltip key={id} label={tip}>
              <button
                type="button"
                className={`smeech-slot is-full${removed ? " is-out" : ""}`}
                data-cost={assets.champion_costs[id]}
                aria-label={tip}
                onClick={() => {
                  onClearHover();
                  onToggleUnit(id);
                }}
              >
                <Art id={id} asset={assets.champions[id]} />
                {removed && <span className="smeech-minus" aria-hidden="true" />}
              </button>
            </Tooltip>
          );
        })}
        <span className="smeech-mine-cnt">{cleanTeam.length} of 9</span>
        {cleanTeam.length > 0 && (
          <Tooltip label="Clear your units">
            <button
              type="button"
              className="smeech-clear-btn"
              aria-label="Clear your units"
              onClick={onClearTeam}
            >
              <X size={16} aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>
    </>
  );
}
