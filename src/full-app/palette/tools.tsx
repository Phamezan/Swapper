import type { CSSProperties } from "react";
import type { Assets } from "../tft/model";
import { AUGMENT_PATHS, AUGMENT_TIERS, type AugmentTierName } from "../tft/augmentOdds";
import {
  POOL_ROWS, RECIPE_COMPONENTS, RECIPE_GRID, SHOP_COSTS, SHOP_LEVELS, STAGE_DAMAGE, SURVIVOR_DAMAGE, XP_ROWS,
} from "../tft/toolsData";
import { COMPONENT_CODES, lootTables, oddsAfter, type ToolArg, type ToolId } from "./model";
import { TIER_ICON, componentArt } from "./art";
import { COST_ICONS } from "../tft/toolIcons";

const TIER_ACCENT: Record<AugmentTierName, string> = { Silver: "#c3d0da", Gold: "#eac06a", Prismatic: "#c8a8ff" };

type Props = { tool: ToolId; args: ToolArg[]; assets: Assets | null; onArg: (args: ToolArg[]) => void; onOpenTable: (id: string) => void };

export function PaletteTool({ tool, args, assets, onArg, onOpenTable }: Props) {
  switch (tool) {
    case "augment-odds": return <AugmentOdds args={args} onArg={onArg} />;
    case "shop": return <ShopOdds args={args} onArg={onArg} />;
    case "xp": return <XpToLevel args={args} onArg={onArg} />;
    case "pool": return <ChampionPool args={args} assets={assets} onArg={onArg} />;
    case "player-damage": return <PlayerDamage args={args} onArg={onArg} />;
    case "recipes": return <Recipes args={args} assets={assets} onArg={onArg} />;
    case "augment-loot": return <AugmentLoot onOpen={onOpenTable} />;
  }
}

const stages = ["2-1", "3-2", "4-2"];

function AugmentOdds({ args, onArg }: { args: ToolArg[]; onArg: (args: ToolArg[]) => void }) {
  const picked = args.filter((arg): arg is AugmentTierName => AUGMENT_TIERS.includes(arg as AugmentTierName));
  const next = picked.length;
  const odds = oddsAfter(picked);
  const done = picked.length === 3;
  const path = done ? pathChance(picked) : null;
  return <div className="cp-aug">
    <div className="cp-aug-sections">
      {stages.map((stage, index) => {
        const state = index < picked.length ? "set" : index === next ? "now" : "wait";
        const prior = oddsAfter(picked.slice(0, index))[picked[index]];
        return <section key={stage} data-state={state} data-tier={picked[index]}>
          <header>{stage}</header>
          {state === "set" && <div className="cp-aug-face">
            <img src={TIER_ICON[picked[index]]} alt="" width={112} height={112} />
            <b>{picked[index]}</b>
            <span className="cp-dim">was {prior}%</span>
          </div>}
          {state === "now" && <div className="cp-aug-choices">
            {AUGMENT_TIERS.map((tier, choiceIndex) => {
              const percent = odds[tier];
              return <button key={tier} type="button" disabled={!percent} data-tier={tier}
                onMouseDown={event => event.preventDefault()} onClick={() => onArg([...picked, tier])}>
                <img src={TIER_ICON[tier]} alt="" width={84} height={84} />
                <strong>{percent}%</strong><span>{tier}</span><kbd>{"sgp"[choiceIndex]}</kbd>
              </button>;
            })}
          </div>}
        </section>;
      })}
    </div>
    <div className="cp-aug-bar" aria-hidden>{AUGMENT_TIERS.map(tier => <i key={tier} data-tier={tier} style={{ flexGrow: done ? Number(tier === picked[2]) * 100 || 0.0001 : odds[tier] || 0.0001, background: TIER_ACCENT[tier] }} />)}</div>
    <p className="cp-say" aria-live="polite">{done
      ? <><b>{picked.join(", ")}</b> happens in <b>{path}</b> of games. Backspace takes one back.</>
      : picked.length ? <>{stages[picked.length]} odds after {picked.join(", then ")}.</>
        : <>First augment, at 2-1. Type or click the tier you were offered.</>}</p>
  </div>;
}

function pathChance(picked: AugmentTierName[]) {
  const path = AUGMENT_PATHS.find(entry => entry.first === picked[0] && entry.second === picked[1] && entry.third === picked[2]);
  return path?.chance ?? "0%";
}

function ShopOdds({ args, onArg }: { args: ToolArg[]; onArg: (args: ToolArg[]) => void }) {
  const two = args.length > 1;
  const cost = two ? (args[0] as number) : null;
  const level = two ? (args[1] as number) : (args[0] as number | undefined) ?? 8;
  const row = SHOP_LEVELS.find(entry => entry.level === level) ?? SHOP_LEVELS[7];
  const pool = cost != null ? POOL_ROWS.find(entry => entry.cost === cost) : undefined;
  return <div className="cp-tool">
    <div className="cp-sh">
      <h2>{cost != null ? `${cost}-cost at level ${level}` : `Level ${level} shop`}</h2>
      <span className="cp-dim">{pool ? `${pool.copies} copies of each, ${pool.units} champions at the start` : row.xp != null ? `${row.xp} XP to level ${level + 1}` : "Last XP level"}</span>
    </div>
    <div className="cp-shop">
      {SHOP_COSTS.map((value, index) => <button key={value} type="button" className="cp-card" data-cost={value} data-on={cost === value || undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => onArg([value, level])}>
        <b>{row.odds[index] ?? 0}%</b><span>{value}-cost</span>
      </button>)}
    </div>
    <div className="cp-label">{cost ?? 4}-cost chance per shop slot, by level</div>
    <div className="cp-ladder" style={{ "--k": `var(--ui-tft-cost-${cost ?? 4})` } as CSSProperties}>
      {SHOP_LEVELS.filter(entry => entry.level > 1).map(entry => {
        const percent = entry.odds[(cost ?? 4) - 1] ?? 0;
        return <button key={entry.level} type="button" data-on={entry.level === level || undefined}
          onMouseDown={event => event.preventDefault()} onClick={() => onArg(cost != null ? [cost, entry.level] : [entry.level])}>
          {percent}%<i style={{ height: `${percent * 0.9}%` }} />Lv {entry.level}
        </button>;
      })}
    </div>
  </div>;
}

/** Total XP to stand at a level, from the one XP table the Tools page reads. */
const XP_TOTAL: Record<number, number> = { 1: 0, ...Object.fromEntries(XP_ROWS.map(row => [row.level, row.total])) };

function XpToLevel({ args, onArg }: { args: ToolArg[]; onArg: (args: ToolArg[]) => void }) {
  const [from, to] = args.length > 1 ? [args[0] as number, args[1] as number] : [Math.max(1, ((args[0] as number | undefined) ?? 8) - 1), (args[0] as number | undefined) ?? 8];
  const need = XP_TOTAL[to] - XP_TOTAL[from];
  return <div className="cp-tool">
    <div className="cp-sh"><h2>{to === from ? `Level ${to}` : `Level ${from} to ${to}`}</h2><span className="cp-dim">Buying XP: 4 gold for 4 XP</span></div>
    <div className="cp-answer"><strong>{need}</strong><span>XP</span><strong className="cp-gold">{Math.ceil(need / 4) * 4}</strong><span>gold, {Math.ceil(need / 4)} buys of 4 XP</span></div>
    <div className="cp-steps">
      {XP_ROWS.map(row => <button key={row.level} type="button" data-on={row.level > from && row.level <= to || undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => onArg(from === to || row.level <= from ? [row.level] : [from, row.level])}>
        <span className="cp-lv">{row.level}</span><b>+{row.gain}</b><small>{row.total}</small>
      </button>)}
    </div>
  </div>;
}

function ChampionPool({ args, assets, onArg }: { args: ToolArg[]; assets: Assets | null; onArg: (args: ToolArg[]) => void }) {
  const cost = (args[0] as number | undefined) ?? 4;
  const row = POOL_ROWS.find(entry => entry.cost === cost) ?? POOL_ROWS[3];
  const who = assets ? Object.keys(assets.champions).filter(id => (assets.champion_costs[id] ?? 0) === cost).sort((a, b) => assets.champions[a].name.localeCompare(assets.champions[b].name)) : [];
  return <div className="cp-tool">
    <div className="cp-sh"><h2>{cost}-cost pool</h2><span className="cp-dim">{row.units} champions and {row.pool} copies at the start. {row.unlocks} more unlock, up to {row.max} copies</span></div>
    <div className="cp-answer"><strong>{row.copies}</strong><span>copies of each champion, 9 of them make ★★★</span></div>
    <div className="cp-pips" aria-hidden>{Array.from({ length: row.copies }, (_, index) => <i key={index} className={index < 9 ? "is-on" : undefined} />)}</div>
    <div className="cp-holders">{who.map(id => <span key={id} className="cp-holder">
      <img src={assets?.champions[id].icon_url ?? ""} alt={assets?.champions[id].name ?? id} />
    </span>)}</div>
    <div className="cp-pick">
      {[1, 2, 3, 4, 5, 7].map(value => <button key={value} type="button" data-on={value === cost || undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => onArg([value])}>
        {value <= 5 ? <img src={COST_ICONS[value - 1]} alt="" /> : <span className="cp-lv">{value}</span>}<span>{value}-cost</span>
      </button>)}
    </div>
  </div>;
}

function PlayerDamage({ args, onArg }: { args: ToolArg[]; onArg: (args: ToolArg[]) => void }) {
  const stage = args[0] as number | undefined;
  const units = args[1] as number | undefined;
  const base = stage ? (STAGE_DAMAGE[stage - 1] ?? 0) : 0;
  const total = stage ? base + (units ?? 0) * SURVIVOR_DAMAGE : null;
  return <div className="cp-tool">
    {stage ? <div className="cp-sh"><h2>Stage {stage}{units === undefined ? "" : `, ${units} units left`}</h2><span className="cp-dim">Base {base}, plus {SURVIVOR_DAMAGE} for each surviving enemy unit</span></div>
      : <div className="cp-sh"><h2>Player damage after a loss</h2><span className="cp-dim">Stage base damage plus {SURVIVOR_DAMAGE} per surviving enemy unit</span></div>}
    {stage && <><div className="cp-answer"><strong className="cp-loss">{total}</strong><span>{units === undefined ? "base damage, add the units" : "damage"}</span></div>
      <div className="cp-hp" aria-hidden><i style={{ width: `${Math.max(0, 100 - (total ?? 0))}%` }} /></div></>}
    <span className="cp-label">Stage</span>
    <div className="cp-pick">{STAGE_DAMAGE.map((damage, index) => <button key={index} type="button" data-on={stage === index + 1 || undefined}
      onMouseDown={event => event.preventDefault()} onClick={() => onArg([index + 1, ...(units === undefined ? [] : [units])])}>
      <b>{index + 1}</b><span>{damage}</span>
    </button>)}</div>
    <span className="cp-label">Surviving enemy units</span>
    <div className="cp-pick">{Array.from({ length: 11 }, (_, value) => <button key={value} type="button" data-on={units === value || undefined} disabled={!stage}
      onMouseDown={event => event.preventDefault()} onClick={() => stage && onArg([stage, value])}><b>{value}</b></button>)}</div>
  </div>;
}

function ComponentHead({ index }: { index: number }) {
  const component = RECIPE_COMPONENTS[index];
  const code = COMPONENT_CODES[index] ?? "";
  const lower = component.name.toLowerCase();
  return <>
    <img src={component.icon} alt="" />
    <span><b>{code}</b>{lower.slice(code.length)}</span>
  </>;
}

function Recipes({ args, assets, onArg }: { args: ToolArg[]; assets: Assets | null; onArg: (args: ToolArg[]) => void }) {
  const row = args[0] as number | undefined;
  const col = args[1] as number | undefined;
  const made = row !== undefined && col !== undefined ? RECIPE_GRID[row]?.[col] : undefined;
  const madeAsset = made && assets
    ? Object.values(assets.items).find(item => item.name.toLowerCase() === made.name.toLowerCase())
    : undefined;
  return <div className="cp-rec">
    <div className="cp-rec-grid" role="grid" aria-label="Item recipes">
      <div className="cp-rec-head" aria-hidden>
        <span className="cp-rec-corner" />
        {RECIPE_COMPONENTS.map((component, index) => <button key={component.name} type="button" data-on={col === index || undefined}
          onMouseDown={event => event.preventDefault()} onClick={() => onArg(row === undefined ? [index] : [row, index])}>
          <ComponentHead index={index} />
        </button>)}
      </div>
      {RECIPE_GRID.map((line, index) => <div key={index} className="cp-rec-line">
        <button type="button" className="cp-rec-idx" data-on={row === index || undefined}
          onMouseDown={event => event.preventDefault()} onClick={() => onArg([index])}>
          <ComponentHead index={index} />
        </button>
        {line.map((cell, cellIndex) => {
          const hit = row === index && col === cellIndex;
          const inLine = !hit && ((row === index && col === undefined) || (col === cellIndex && row === undefined));
          return <button key={cellIndex} type="button" data-on={hit || undefined} data-in-line={inLine || undefined}
            aria-label={cell.name} onMouseDown={event => event.preventDefault()} onClick={() => onArg([index, cellIndex])}>
            <img src={cell.icon} alt="" />
          </button>;
        })}
      </div>)}
    </div>
    <div className="cp-rec-made">
      {made ? <>
        <img src={made.icon} alt="" width={84} height={84} />
        <h2>{made.name}</h2>
        <div className="cp-rec-parts">
          <img src={componentArt(row as number)} alt="" /><span>+</span><img src={componentArt(col as number)} alt="" />
        </div>
        {madeAsset?.description && <p className="cp-rec-desc">{madeAsset.description}</p>}
      </> : <>
        <h2>{row === undefined ? "Two components" : `${RECIPE_COMPONENTS[row]?.name} + ?`}</h2>
        <p className="cp-dim">Type the underlined letters, or click the grid.</p>
      </>}
    </div>
  </div>;
}

function AugmentLoot({ onOpen }: { onOpen: (id: string) => void }) {
  return <div className="cp-tool cp-loot">
    {lootTables().map(table => <button key={table.id} type="button" className="cp-loot-row"
      onMouseDown={event => event.preventDefault()} onClick={() => onOpen(table.id)}>
      <span>{table.title}</span><span className="cp-dim">{table.blurb}</span>
    </button>)}
  </div>;
}
