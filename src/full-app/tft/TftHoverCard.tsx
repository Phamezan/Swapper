import type { ReactNode } from "react";
import { useRetryableSource } from "../../lib/retryReact";
import { Tooltip } from "../ui/Tooltip";
import {
  abilityParts, assetName, breakpointTone, effectRows, itemStats, manaLabel, unitSplashUrls, STATS, TONE_STAT,
  type Asset, type Assets,
} from "./model";
import { STAT_ICONS } from "./statIcons";
import "./tft-hover-card.css";

const AUGMENT_TIER_NAMES = ["Silver", "Gold", "Prismatic"];

export function Art({ id, asset }: { id: string; asset?: Asset }) {
  const url = asset?.icon_url ?? null;
  const img = useRetryableSource([url]);
  const name = assetName(id, asset);
  return <span className="tft-art" aria-hidden>
    {img.src
      ? <img key={img.key} src={img.src} alt="" draggable={false} loading="lazy"
          decoding="async" onError={img.onError} onLoad={img.onLoad} />
      : <span>{name.slice(0, 2)}</span>}
  </span>;
}

/** `numbers` colours the numbers TFTAcademy leaves untagged, as it does for items and augments. */
function Rich({ text, numbers = false }: { text: string; numbers?: boolean }) {
  return abilityParts(text).map((part, index) => {
    const statKey = TONE_STAT[part.tone ?? ""];
    const stat = statKey ? STATS[statKey] : undefined;
    const src = statKey ? STAT_ICONS[statKey] : undefined;
    return <span key={index} data-tone={part.tone}>{numbers && !part.tone
      ? part.text.split(/(\d[\d.,]*\d%?|\d%?)/).map((bit, at) => at % 2 ? <b key={at}>{bit}</b> : bit) : part.text}
      {stat && src && <img className="tft-stat-icon" src={src} alt={` ${stat.name}`} />}</span>;
  });
}

export function UnitCard({ id, assets, altItems = [] }: { id: string; assets?: Assets; altItems?: string[] }) {
  const champion = assets?.champions[id];
  const name = assetName(id, champion);
  const card = assets?.champion_cards?.[id];
  const splashes = unitSplashUrls(id, name);
  const splash = useRetryableSource(splashes);
  const ability = useRetryableSource([card?.ability_icon]);
  const cost = assets?.champion_costs[id];
  const traits = Object.keys(assets?.champion_traits?.[id] ?? {});
  const recommended = [...new Set(card?.recommended)].slice(0, 12);
  const showAbility = Boolean(card?.ability_name) || Boolean(card?.ability);
  const showIcon = Boolean(ability.src);
  const mana = manaLabel(card?.mana_start, card?.mana);
  return <div className="tft-unit-card" data-cost={cost}>
    <header className="tft-unit-splash">
      {splash.src && <img key={splash.key} src={splash.src} alt="" onError={splash.onError} onLoad={splash.onLoad} />}
      <div>
        <strong>{name}</strong>
        {(cost != null || card?.role) && <span className="tft-unit-role">
          {cost != null && <b className="tft-unit-cost">
            <svg className="tft-coin" viewBox="0 0 14 14" width="14" height="14" aria-hidden>
              <circle cx="7" cy="7" r="6" fill="currentColor" />
              <circle cx="7" cy="7" r="3.2" fill="none" stroke="var(--ui-surface-0)" strokeWidth="1.2" />
            </svg>
            {cost}
          </b>}
          {card?.role}
        </span>}
      </div>
    </header>
    {traits.length > 0 && <div className="tft-unit-traits">
      {traits.map(trait => <span key={trait}><Art id={trait} asset={assets?.traits[trait]} />{assetName(trait, assets?.traits[trait])}</span>)}
    </div>}
    {showAbility && <div className="tft-unit-ability" data-icon={showIcon || undefined}>
      {showIcon && <img key={ability.key} src={ability.src!} alt="" draggable={false} onError={ability.onError} onLoad={ability.onLoad} />}
      <strong>{card?.ability_name ?? "Ability"}</strong>
      {mana && <em>{mana}</em>}
      {card?.ability && <p className="tft-card-text"><Rich text={card.ability} /></p>}
    </div>}
    {card?.unlock && <div className="tft-unit-unlock">
      <strong>
        <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden>
          <rect x="2" y="6" width="10" height="7" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M4.5 6V4.2a2.5 2.5 0 0 1 5 0V6" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        Unlock Condition
      </strong>
      <p>{card.unlock}</p>
    </div>}
    {recommended.length > 0 && <div className="tft-unit-rec">
      <span>Recommended Items</span>
      <div>{recommended.map(item => <span className="tft-unit-item" key={item}>
        <Art id={item} asset={assets?.items[item]} />
      </span>)}</div>
    </div>}
    {altItems.length > 0 && <div className="tft-unit-rec tft-unit-alt">
      <span>Alt build</span>
      <div className="tft-unit-alt-list">{altItems.map((item, index) => <span className="tft-unit-alt-item" key={`${item}-${index}`}>
        <Art id={item} asset={assets?.items[item]} />
        <span>{assetName(item, assets?.items[item])}</span>
      </span>)}</div>
    </div>}
  </div>;
}

/** Icon, name and sub-line above the per-kind body. */
function Card({ icon, fallbackIcon, name, nameClass, sub, augmentTier, traitTone, children }: {
  icon: string | null; fallbackIcon?: string; name: string; nameClass?: string; sub?: ReactNode;
  augmentTier?: string; traitTone?: string; children: ReactNode;
}) {
  const img = useRetryableSource([icon, fallbackIcon]);
  return <div className="tft-hover-card" data-augment-tier={augmentTier} data-trait-tone={traitTone}>
    <header className="tft-card-head">
      {img.src && <img key={img.key} src={img.src} alt="" draggable={false} onError={img.onError} onLoad={img.onLoad} />}
      <div>
        <strong className={nameClass}>{name}</strong>
        {sub && <span>{sub}</span>}
      </div>
    </header>
    {children}
  </div>;
}

function Texts({ asset }: { asset?: Asset }) {
  // A rule whose number only the game knows (TFTCurveTable) reads as a broken sentence.
  const rules = (asset?.rules ?? []).filter(rule => !rule.includes("<TFTCurveTable"));
  if (!asset?.description && !rules.length) return null;
  return <div className="tft-card-body">
    {asset?.description && <p className="tft-card-text"><Rich text={asset.description} numbers /></p>}
    {rules.map((rule, index) => <p key={index} className="tft-card-text tft-card-rule"><Rich text={rule} numbers /></p>)}
  </div>;
}

export function AugmentCard({ id, asset, fallbackIcon, children }: {
  id: string; asset?: Asset; fallbackIcon?: string; children?: ReactNode;
}) {
  const tier = AUGMENT_TIER_NAMES[(asset?.tier ?? 0) - 1];
  const prismatic = tier === "Prismatic" ? "ui-tier-prismatic" : undefined;
  return <Card icon={asset?.icon_url ?? null} fallbackIcon={fallbackIcon} name={assetName(id, asset)} nameClass={prismatic} augmentTier={tier}
    sub={tier && <span className="tft-card-chip"><span className={prismatic}>{tier}</span></span>}>
    <Texts asset={asset} />
    {children}
  </Card>;
}

export function ItemCard({ id, asset, assets }: { id: string; asset?: Asset; assets?: Assets | null }) {
  const recipe = asset?.composition ?? [];
  const stats = itemStats(asset?.stats);
  return <Card icon={asset?.icon_url ?? null} name={assetName(id, asset)}>
    {recipe.length > 0 && <div className="tft-card-recipe">
      {recipe.map((part, index) => <span key={index}>
        {index > 0 && <i aria-hidden>+</i>}
        <Art id={part} asset={assets?.items[part]} />{assetName(part, assets?.items[part])}
      </span>)}
    </div>}
    {stats.length > 0 && <ul className="tft-card-stats" aria-label="Item stats">{stats.map(stat => {
      const src = STAT_ICONS[stat.key];
      return <Tooltip key={stat.key} label={stat.name}>
        <li tabIndex={0} aria-label={`${stat.name} ${stat.value}`}>
          {src && <img src={src} alt="" aria-hidden />}
          <b>{stat.value}</b>
        </li>
      </Tooltip>;
    })}</ul>}
    <Texts asset={asset} />
  </Card>;
}

/** `count` is the fielded unit count on a comp board. Without it every breakpoint reads the same. */
export function TraitCard({ id, assets, count }: { id: string; assets?: Assets | null; count?: number }) {
  const asset = assets?.traits[id];
  const rows = effectRows(asset?.effects, assets?.trait_breakpoints?.[id]);
  const reached = count == null ? -1 : rows.reduce((best, row, index) => row.need != null && row.need <= count ? index : best, -1);
  const tones = rows.map((_, index) => breakpointTone(assets?.trait_colors?.[id]?.[index], index));
  const tone = count == null ? tones[tones.length - 1] : tones[reached];
  return <Card icon={asset?.icon_url ?? null} name={assetName(id, asset)} traitTone={tone}
    sub={count != null && <span className="tft-card-chip">{count} fielded</span>}>
    <Texts asset={asset && { ...asset, rules: [] }} />
    {rows.length > 0 && <ol className="tft-card-breaks">{rows.map((row, index) => <li key={index}
      data-state={count == null ? undefined : index === reached ? "active" : "idle"} data-trait-tone={tones[index]}>
      {row.need != null && <b>{row.need}</b>}
      <span className="tft-card-text">{row.text && !abilityParts(row.text).some(part => /[a-z0-9]/i.test(part.text))
        ? "Values show in game" : <Rich text={row.text} />}</span>
    </li>)}</ol>}
  </Card>;
}

/** Tooltip chrome around a card: opens on hover and on keyboard focus. */
export function CardTip({ label, card, side = "right", children }: {
  label?: string; card: ReactNode; side?: "top" | "right" | "bottom" | "left"; children: ReactNode;
}) {
  return <Tooltip label={label} content={card} side={side} className="tft-card-tip">{children}</Tooltip>;
}

export type CardKind = "unit" | "augment" | "item" | "trait";

/** Card for a catalog id, or null when the catalog cannot fill one. */
export function cardFor(kind: CardKind, id: string | undefined, assets: Assets | null | undefined, count?: number) {
  if (!id || !assets) return null;
  const table = kind === "unit" ? assets.champions : kind === "augment" ? assets.augments : kind === "item" ? assets.items : assets.traits;
  const asset = table[id];
  if (!asset) return null;
  if (kind === "unit") return <UnitCard key={id} id={id} assets={assets} />;
  if (kind === "augment") return <AugmentCard key={id} id={id} asset={asset} />;
  if (kind === "item") return <ItemCard key={id} id={id} asset={asset} assets={assets} />;
  return <TraitCard key={id} id={id} assets={assets} count={count} />;
}
