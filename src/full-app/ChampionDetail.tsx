import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { DamageIcon } from "./ui/DamageIcon";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft } from "@/components/icons/lucide";
import { ChampionIcon } from "../runes/ChampionIcon";
import { CachedBadge } from "../runes/CachedBadge";
import { fmtPct, type ChampionCountersView, type ChampionOption, type ChampionOverviewView, type DamageSplit } from "../runes/types";
import { displayPatch } from "../patchDisplay";
import { useChampionArt } from "./art";
import { BuildPanel } from "./BuildPanel";
import { abilities as abilityCache, runeCatalog } from "./championsCache";
import { useRetry } from "../lib/retryReact";
import { ChampionSkill, type ChampionRuneCatalog } from "./ChampionBuildParts";
import { ChampionItemsStats } from "./ChampionItemsStats";
import { ChampionProBuilds } from "./ChampionProBuilds";
import { ChampionMatchupStrip } from "./MatchupStrip";
import type { ChampionAbility } from "./types";
import { fmtCount } from "./ui/format";
import { Notice } from "./ui/States";

const tabs = ["Build", "Items", "Pro & OTP"] as const;

export function ChampionDetail({ champion, champions, role, roleLabel, tier, patch, filters, overview, counters, loading, error, onBack, onMatchup }: {
  champion: ChampionOption; champions: ChampionOption[]; role: string; roleLabel: string; tier: string; patch?: string | null;
  filters: ReactNode; overview: ChampionOverviewView | null; counters: ChampionCountersView | null; loading: boolean;
  error: string; onBack: () => void; onMatchup: (id: number) => void;
}) {
  const [tab, setTab] = useState<(typeof tabs)[number]>("Build");
  const [abilities, setAbilities] = useState<ChampionAbility[]>(() => abilityCache.peek(String(champion.id)) ?? []);
  const [catalog, setCatalog] = useState<ChampionRuneCatalog | null>(() => runeCatalog.peek("all") ?? null);
  const retry = useRetry();
  const splash = useChampionArt(champion.id, "splash");
  const stats = overview?.stats;
  const version = stats?.patch || patch;
  const bracket = `${role}-${tier}`;
  useEffect(() => {
    let active = true;
    void abilityCache.load(String(champion.id), () => invoke<ChampionAbility[]>("full_app_abilities", { championId: champion.id })).then(value => {
      retry.settled();
      if (active) setAbilities(value);
    }).catch(() => { retry.retry(`abilities:${champion.id}`); });
    void runeCatalog.load("all", () => invoke<ChampionRuneCatalog>("full_app_rune_catalog")).then(value => {
      retry.settled();
      if (active) setCatalog(value);
    }).catch(() => { retry.retry("rune_catalog"); });
    return () => { active = false; };
  }, [champion.id, retry.tick]);

  return <div className="cv-page cv-detail" data-ui style={splash ? { "--cv-splash": `url("${splash}")` } as CSSProperties : undefined}>
    <header className="cv-hero">
      <div className="cv-hero-tools">
        <button className="cv-back" type="button" onClick={onBack}><ArrowLeft size={16} aria-hidden />Tier list</button>
        <div>{filters}{version && <span className="cv-patch"><span className="sr-only">Patch </span>{displayPatch(version)}</span>}</div>
      </div>
      <div className="cv-hero-main">
        <div className="cv-identity">
          <ChampionIcon id={champion.id} name={champion.name} mode="desktop" />
          <div><h1>{champion.name}</h1>
            <div className="cv-hero-skills">{["Q", "W", "E", "R"].map(skill => <ChampionSkill key={skill} championId={champion.id} abilities={abilities} skill={skill} />)}</div>
          </div>
          {stats?.tier && <div className="cv-hero-tier"><strong data-tier={stats.tier}>{stats.tier}</strong>
            {stats.rank != null && <small>#{stats.rank}{stats.rankTotal != null && ` of ${stats.rankTotal}`} {roleLabel}</small>}
          </div>}
        </div>
        {stats ? <dl className="cv-hero-stats">
          {([["Win rate", fmtPct(stats.winPct)], ["Pick", fmtPct(stats.pickPct)], ["Ban", fmtPct(stats.banPct)], ["Games", fmtCount(stats.games)]] as const).map(([label, value]) =>
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl> : <small role="status">{loading ? "Loading champion stats…" : "Stats unavailable for this role and rank."}</small>}
      </div>
      <div className="cv-hero-bottom">
        <nav className="cv-detail-tabs" aria-label="Champion views">{tabs.map(value =>
          <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{value}</button>)}</nav>
        {overview?.damage && <DamageBar damage={overview.damage} />}
      </div>
    </header>
    {error && <Notice tone="error">{error}</Notice>}
    {tab === "Build" && <>
      <BuildPanel key={`build-${bracket}`} championId={champion.id} name={champion.name} lane={role} tier={tier}
        build={overview?.build ?? null} loading={loading} preview championPreview={{ abilities, catalog, stats: overview?.itemStats, keystones: overview?.keystones }} />
      {counters?.stale && <CachedBadge stale updatedAt={counters.updatedAt} />}
      <ChampionMatchupStrip key={`matchups-${bracket}`} counters={counters} onPick={onMatchup} />
    </>}
    {tab === "Items" && <ChampionItemsStats key={bracket} stats={overview?.itemStats} loading={loading} />}
    {tab === "Pro & OTP" && <ChampionProBuilds key={role} championId={champion.id} lane={role} {...{ champions, abilities, catalog }} />}
  </div>;
}

function DamageBar({ damage }: { damage: DamageSplit }) {
  const parts = [["Physical", damage.physical], ["Magic", damage.magic], ["True", damage.trueDamage]] as const;
  return <div className="cv-damage">
    <div><strong>Damage split</strong><ul>{parts.map(([kind, value]) => <li key={kind} data-damage={kind}>
      {kind !== "True" && <DamageIcon physical={kind === "Physical"} />}{kind}<b>{value.toFixed(0)}%</b>
    </li>)}</ul></div>
    <div className="cv-damage-bar" aria-hidden>{parts.filter(([, value]) => value > 0).map(([kind, value]) =>
      <span key={kind} data-damage={kind} style={{ flex: value }} />)}</div>
  </div>;
}
