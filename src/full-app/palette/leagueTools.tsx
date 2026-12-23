import { Fragment, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, Clock3 } from "@/components/icons/lucide";
import { displayPatch } from "../../patchDisplay";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { TIER_OPTIONS, type ChampionOption, type ChampionOverviewView, type TierListView, type TierRow } from "../../runes/types";
import { abilityDetails, perRank, type Abilities, type Ability } from "../cooldownModel";
import { maxOrder } from "../champ-select-model";
import { runeNames, spellName, type ChampionRuneCatalog } from "../ChampionBuildParts";
import { mainRoles, ROLES } from "../championsModel";
import { liveCooldown, parseGuideText } from "../guideText";
import { loadMatchupGuide } from "../loadMatchupGuide";
import { cooldownRows, type CooldownRow } from "../matchupVisuals";
import { useChampionArt } from "../art";
import { AbilityIcon } from "../CooldownSheet";
import { Slot } from "../ui/Slot";
import { Tooltip } from "../ui/Tooltip";
import { fmtCount } from "../ui/format";
import { matchChampions, SPELL_KEYS, type ToolArg, type ToolId } from "./model";

const TIER = "emerald_plus";
const DEFAULT_ROLE = "mid";

const fetchRoleLists = (tier: string): Promise<Record<string, TierRow[]>> =>
  Promise.all(ROLES.map(role =>
    invoke<TierListView>("get_tier_list", { position: role, tier })
      .then(view => [role, view.rows] as [string, TierRow[]])
      .catch(() => [role, []] as [string, TierRow[]])))
    .then(entries => Object.fromEntries(entries) as Record<string, TierRow[]>);

export function useChampionRole(championId: number) {
  const query = useQuery({
    queryKey: ["get_tier_list", "roles", TIER],
    queryFn: () => fetchRoleLists(TIER),
    enabled: championId > 0,
    retry: false,
  });
  return {
    role: championId > 0 && query.data ? mainRoles(query.data).get(championId) ?? DEFAULT_ROLE : DEFAULT_ROLE,
    ready: championId <= 0 || !query.isPending,
  };
}

function useAbilities(championId: number) {
  return useQuery({
    queryKey: ["champion_abilities", championId],
    queryFn: () => invoke<Abilities>("champion_abilities", { championId }),
    enabled: championId > 0,
    retry: false,
  });
}

function useSpellIcon(championId: number, spellKey: string): string | null {
  const query = useAbilities(championId);
  const path = query.data?.spells.find(spell => spell.key === spellKey)?.iconPath ?? null;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setSrc(null); return; }
    if (path.startsWith("http") || path.startsWith("data:")) { setSrc(path); return; }
    let live = true;
    setSrc(null);
    void invoke<string>("ability_icon", { path }).then(data => { if (live) setSrc(data); }).catch(() => { if (live) setSrc(null); });
    return () => { live = false; };
  }, [path]);
  return src;
}

const num = (value: number) => String(Math.round(value * 100) / 100);

function shortCooldown(row: CooldownRow): string {
  const values = row.ranks.map(rank => rank.seconds);
  if (!values.length) return "–";
  if (values.every(value => value === values[0])) return `${num(values[0])} s`;
  if (values.length > 3) return `${num(values[0])}–${num(values[values.length - 1])} s`;
  return `${values.map(num).join(" / ")} s`;
}

/** Icon for a League tool in the overview, search rows and active tool chip. */
export function LeagueToolArt({ tool, championId }: { tool: ToolId; championId?: number }) {
  const cdChamp = tool === "cooldowns" ? (championId || 238) : 0;
  const rIcon = useSpellIcon(cdChamp, "R");
  if (tool === "matchup") return <ChampionIcon id={238} mode="desktop" />;
  if (tool === "build") return championId ? <ChampionIcon id={championId} mode="desktop" /> : <Slot kind="item" id={3118} size={22} />;
  return rIcon
    ? <span className="cp-ab-art"><img src={rIcon} alt="" /><kbd>R</kbd></span>
    : <Clock3 size={17} aria-hidden />;
}

/** Icon for a committed spell piece (`Q`, `W`, `E`, `R`) in the palette field. */
export function LeagueSpellPiece({ championId, spellIndex }: { championId: number; spellIndex: number }) {
  const letter = SPELL_KEYS[spellIndex] ?? "Q";
  const src = useSpellIcon(championId, letter);
  return <span className="cp-ab-piece">
    {src ? <img src={src} alt="" /> : <span className="cp-ab-fallback" aria-hidden />}
    <kbd>{letter}</kbd>
  </span>;
}

type Props = {
  tool: ToolId;
  args: ToolArg[];
  draft: string;
  invalid?: string;
  champions: ChampionOption[];
  pickerIndex: number;
  pickerMoved: boolean;
  onPickerHover: (index: number) => void;
  onArg: (args: ToolArg[]) => void;
  onOpenTool: (tool: ToolId, args: ToolArg[]) => void;
};

export function LeaguePaletteTool({ tool, args, draft, invalid, champions, pickerIndex, pickerMoved, onPickerHover, onArg, onOpenTool }: Props) {
  const champA = typeof args[0] === "number" ? champions.find(champ => champ.id === args[0]) : undefined;
  const champB = typeof args[1] === "number" ? champions.find(champ => champ.id === args[1]) : undefined;
  const trimmed = draft.trim();
  const pickList = trimmed
    ? matchChampions(champions, trimmed)
    : [...champions].sort((a, b) => a.name.localeCompare(b.name));
  const showActive = Boolean(trimmed) || pickerMoved;

  if (tool === "matchup") {
    if (args.length < 2) {
      const heading = args.length === 0 ? "Your champion" : "Enemy champion";
      const filtered = args.length === 1 ? pickList.filter(champ => champ.id !== args[0]) : pickList;
      return <ChampionFacePicker
        heading={heading}
        hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
        champions={filtered}
        active={showActive ? pickerIndex : -1}
        onHover={onPickerHover}
        onPick={champ => onArg([...args.slice(0, 1), champ.id])}
      />;
    }
    return <MatchupAnswer
      key={`${args[0]}-${args[1]}`}
      champion={champA ?? { id: Number(args[0]), name: String(args[0]) }}
      enemy={champB ?? { id: Number(args[1]), name: String(args[1]) }}
      onOpenSpell={(champId, spellIndex) => onOpenTool("cooldowns", [champId, spellIndex])}
    />;
  }

  if (tool === "build") {
    if (args.length < 1) {
      return <ChampionFacePicker
        heading="Champion"
        hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
        champions={pickList}
        active={showActive ? pickerIndex : -1}
        onHover={onPickerHover}
        onPick={champ => onArg([champ.id])}
      />;
    }
    return <BuildAnswer
      key={String(args[0])}
      champion={champA ?? { id: Number(args[0]), name: String(args[0]) }}
    />;
  }

  // cooldowns
  if (args.length < 1) {
    return <ChampionFacePicker
      heading="Champion"
      hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
      champions={pickList}
      active={showActive ? pickerIndex : -1}
      onHover={onPickerHover}
      onPick={champ => onArg([champ.id])}
    />;
  }
  const champion = champA ?? { id: Number(args[0]), name: String(args[0]) };
  const spellIndex = args.length > 1 && typeof args[1] === "number" ? args[1] : null;
  return <CooldownsAnswer
    key={`${champion.id}-${spellIndex ?? "all"}`}
    champion={champion}
    spellIndex={spellIndex}
    invalid={invalid}
    onPickSpell={index => onArg([champion.id, index])}
  />;
}

function ChampionFacePicker({ heading, hint, champions, active, onHover, onPick }: {
  heading: string; hint: string; champions: ChampionOption[]; active: number;
  onHover: (index: number) => void; onPick: (champion: ChampionOption) => void;
}) {
  return <div className="cp-tool cp-faces-wrap">
    <div className="cp-sh">
      <h2>{heading}</h2>
      <span className="cp-dim">{hint}</span>
    </div>
    {champions.length ? <div className="cp-faces" role="listbox" aria-label={heading}>
      {champions.map((champ, index) => <Tooltip key={champ.id} label={champ.name}>
        <button id={`palette-${index}`} type="button" role="option" aria-selected={index === active}
          aria-label={champ.name} className="cp-face" data-on={index === active || undefined}
          onMouseDown={event => event.preventDefault()}
          onPointerEnter={() => onHover(index)}
          onClick={() => onPick(champ)}>
          <ChampionIcon id={champ.id} name={champ.name} mode="desktop" />
        </button>
      </Tooltip>)}
    </div> : <p className="cp-dim">No matching champions.</p>}
  </div>;
}

function RetryLine({ message, onRetry }: { message: string; onRetry: () => void }) {
  return <div className="cp-error-line" role="alert">
    <span>{message}</span>
    <button type="button" className="cp-retry" onMouseDown={event => event.preventDefault()} onClick={onRetry}>Retry</button>
  </div>;
}

function MatchupSide({ champion, align }: { champion: ChampionOption; align: "left" | "right" }) {
  const splash = useChampionArt(champion.id, "splash");
  return <div className={`cp-vs-side is-${align}`}>
    {splash && <img src={splash} alt="" draggable={false} />}
    <h2>{champion.name}</h2>
  </div>;
}

function MatchupCooldowns({ championId, query, onPickSpell }: {
  championId: number; query: ReturnType<typeof useAbilities>; onPickSpell: (champId: number, spellIndex: number) => void;
}) {
  if (query.isPending) {
    return <div className="cp-cds-side cp-cds-skeleton" aria-label="Loading cooldowns">
      {SPELL_KEYS.map(key => <span key={key} className="cp-sk-block" />)}
    </div>;
  }
  if (query.isError) {
    return <div className="cp-cds-side is-error">
      <RetryLine message="Cooldowns unavailable." onRetry={() => void query.refetch()} />
    </div>;
  }
  const rows = cooldownRows(query.data ?? null);
  return <div className="cp-cds-side">
    {SPELL_KEYS.map((key, index) => {
      const row = rows.find(item => item.key === key);
      const spell = query.data?.spells.find(item => item.key === key);
      return <Tooltip key={key} label={spell?.name || row?.name || key}>
        <button type="button" className="cp-cd-btn" onMouseDown={event => event.preventDefault()} onClick={() => onPickSpell(championId, index)}>
          <AbilityIcon path={spell?.iconPath ?? row?.iconPath ?? null} letter={key} />
          <span>{row ? shortCooldown(row) : "–"}</span>
        </button>
      </Tooltip>;
    })}
  </div>;
}

function resolveTipText(text: string, abilitiesMap: Record<number, Abilities | undefined>): string {
  return parseGuideText(text).map(part => {
    if ("text" in part) return part.text;
    if ("champion" in part && "key" in part) {
      const ability = abilitiesMap[part.champion]?.spells.find(spell => spell.key === part.key);
      return liveCooldown(ability, part.key);
    }
    return part.name;
  }).join("");
}

function MatchupAnswer({ champion, enemy, onOpenSpell }: {
  champion: ChampionOption; enemy: ChampionOption; onOpenSpell: (champId: number, spellIndex: number) => void;
}) {
  const { role, ready: roleReady } = useChampionRole(champion.id);
  const champAbilities = useAbilities(champion.id);
  const enemyAbilities = useAbilities(enemy.id);
  const guideQuery = useQuery({
    queryKey: ["get_matchup_guide", champion.id, enemy.id, role],
    queryFn: () => loadMatchupGuide(champion.id, enemy.id, role),
    enabled: roleReady && champion.id !== enemy.id,
    retry: false,
  });
  const result = guideQuery.data ?? null;
  const pairGuide = result?.guide && result.guide.champion === champion.id && result.guide.enemy === enemy.id && result.guide.lane === role
    ? result.guide
    : null;
  const abilitiesMap: Record<number, Abilities | undefined> = {
    [champion.id]: champAbilities.data,
    [enemy.id]: enemyAbilities.data,
  };
  return <div className="cp-vs-stage">
    <div className="cp-vs">
      <MatchupSide champion={champion} align="left" />
      <MatchupSide champion={enemy} align="right" />
      {pairGuide?.difficulty && <span className="cp-vs-diff">{pairGuide.difficulty}</span>}
    </div>
    <div className="cp-cds">
      <MatchupCooldowns championId={champion.id} query={champAbilities} onPickSpell={onOpenSpell} />
      <MatchupCooldowns championId={enemy.id} query={enemyAbilities} onPickSpell={onOpenSpell} />
    </div>
    {!roleReady || guideQuery.isPending ? <div className="cp-tips-skeleton" aria-label="Loading guide">
      <span className="cp-sk-line" />
      <span className="cp-sk-line is-short" />
    </div> : guideQuery.isError ? <div className="cp-tips-empty">
      <RetryLine message="Couldn't load the matchup guide." onRetry={() => void guideQuery.refetch()} />
    </div> : pairGuide ? <ul className="cp-tips">
      {pairGuide.keyTips.slice(0, 2).map((tip, index) => <li key={index}>{resolveTipText(tip.text, abilitiesMap)}</li>)}
    </ul> : <div className="cp-tips-empty">
      <p className="cp-dim">No written guide for this matchup.</p>
    </div>}
  </div>;
}

function BuildAnswer({ champion }: { champion: ChampionOption }) {
  const { role, ready: roleReady } = useChampionRole(champion.id);
  const splash = useChampionArt(champion.id, "splash");
  const overviewQuery = useQuery({
    queryKey: ["get_champion_overview", champion.id, role, TIER],
    queryFn: () => invoke<ChampionOverviewView>("get_champion_overview", { championId: champion.id, position: role, tier: TIER }),
    enabled: roleReady,
    retry: false,
  });
  const catalogQuery = useQuery({
    queryKey: ["full_app_rune_catalog"],
    queryFn: () => invoke<ChampionRuneCatalog>("full_app_rune_catalog"),
    retry: false,
  });
  const abilitiesQuery = useAbilities(champion.id);
  const names = catalogQuery.data ? runeNames(catalogQuery.data) : new Map<number, string>();
  const overview = overviewQuery.data ?? null;
  const build = overview?.build ?? null;
  const stats = overview?.stats ?? null;
  const order = build ? maxOrder(build.skillOrder, build.items.skillPriority) : [];
  const tierLabel = TIER_OPTIONS.find(option => option.value === (build?.fromTier || TIER))?.label ?? "Emerald+";

  const starters = build?.items.starters ?? [];
  const core = build?.items.items.slice(0, build.items.coreLen || 3) ?? [];
  const coreIds = new Set(core.map(item => item.id));
  const fourthOptions = build
    ? (overview?.itemStats?.slots[2]?.length
      ? overview.itemStats.slots[2]
      : build.items.options.filter(item => item.slot === 4)
    ).filter(item => !coreIds.has(item.id)).slice(0, 2)
    : [];

  return <div className="cp-split">
    <div className="cp-build-body">
      <div className="cp-build-head">
        <h2>{champion.name}</h2>
        <span className="cp-dim">{roleLabel(role)}</span>
      </div>
      {!roleReady || overviewQuery.isPending ? <div className="cp-build-skeleton" aria-label="Loading build">
        <span className="cp-sk-line" />
        <span className="cp-sk-line is-short" />
        <span className="cp-sk-line" />
      </div> : overviewQuery.isError ? <RetryLine message={`Couldn't load the build for ${champion.name}.`} onRetry={() => void overviewQuery.refetch()} />
        : !build ? <p className="cp-dim">No build available for {champion.name}.</p>
          : <>
            {build.runes && <div className="cp-build-line" aria-label="Runes">
              <Slot kind="rune" id={build.runes.keystone} size={46} label={names.get(build.runes.keystone)} />
              {build.runes.primaryRunes.map(id => <Slot key={id} kind="rune" id={id} size={30} label={names.get(id)} />)}
              <span className="cp-sep" aria-hidden />
              {build.runes.secondaryRunes.map(id => <Slot key={id} kind="rune" id={id} size={30} label={names.get(id)} />)}
            </div>}
            <div className="cp-build-line">
              <div className="cp-build-group" aria-label="Summoner spells">
                {build.spells.map((id, index) => <Slot key={`${id}-${index}`} kind="spell" id={id} size={36} label={`${spellName(id)} (${index ? "F" : "D"})`} />)}
              </div>
              {order.length > 0 && <>
                <span className="cp-sep" aria-hidden />
                <div className="cp-build-group" aria-label={`Skill order ${order.join(" then ")}`}>
                  {order.map((key, index) => {
                    const spell = abilitiesQuery.data?.spells.find(item => item.key === key);
                    return <Fragment key={key}>
                      {index > 0 && <ChevronRight size={14} className="cp-arrow" aria-hidden />}
                      <Tooltip label={spell?.name || key}>
                        <span className="cp-cd-mini"><AbilityIcon path={spell?.iconPath ?? null} letter={key} /></span>
                      </Tooltip>
                    </Fragment>;
                  })}
                </div>
              </>}
            </div>
            <div className="cp-build-items" aria-label="Items">
              {starters.length > 0 && <div className="cp-item-block">
                <span className="cp-dim">Start</span>
                <div className="cp-item-row">{starters.map(item => <span key={item.id} className="cp-item-stack">
                  <Slot kind="item" id={item.id} size={36} label={item.name} />
                  {item.count > 1 && <b>×{item.count}</b>}
                </span>)}</div>
              </div>}
              {starters.length > 0 && core.length > 0 && <ChevronRight size={14} className="cp-arrow cp-item-arrow" aria-hidden />}
              {core.length > 0 && <div className="cp-item-block">
                <span className="cp-dim">Core</span>
                <div className="cp-item-row">{core.map(item => <Slot key={item.id} kind="item" id={item.id} size={36} label={item.name} />)}</div>
              </div>}
              {fourthOptions.length > 0 && <>
                <ChevronRight size={14} className="cp-arrow cp-item-arrow" aria-hidden />
                <div className="cp-item-block">
                  <span className="cp-dim">Fourth</span>
                  <div className="cp-item-row">{fourthOptions.map(item => <Slot key={item.id} kind="item" id={item.id} size={36} label={item.name} />)}</div>
                </div>
              </>}
            </div>
            <p className="cp-dim cp-build-meta">
              {stats ? `Most picked in ${tierLabel}, patch ${displayPatch(stats.patch)}, ${fmtCount(stats.games)} games` : `Most picked in ${tierLabel}`}
            </p>
          </>}
    </div>
    <div className="cp-build-splash">
      {splash && <img src={splash} alt={`${champion.name} splash art`} draggable={false} />}
    </div>
  </div>;
}

const roleLabel = (role: string) => ({ top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" }[role] ?? role);

function CooldownsAnswer({ champion, spellIndex, invalid, onPickSpell }: {
  champion: ChampionOption; spellIndex: number | null; invalid?: string; onPickSpell: (index: number) => void;
}) {
  const query = useAbilities(champion.id);
  const splash = useChampionArt(champion.id, "splash");
  if (query.isPending) {
    return <div className="cp-tool">
      <div className="cp-sh"><h2>{champion.name}</h2><span className="cp-dim">Loading cooldowns…</span></div>
      <div className="cp-cdbig">{SPELL_KEYS.map(key => <span key={key} className="cp-sk-card" />)}</div>
    </div>;
  }
  if (query.isError) {
    return <div className="cp-tool">
      <div className="cp-sh"><h2>{champion.name}</h2></div>
      <RetryLine message={`Couldn't load cooldowns for ${champion.name}.`} onRetry={() => void query.refetch()} />
    </div>;
  }
  const sheet = query.data;
  const rows = cooldownRows(sheet ?? null);
  if (spellIndex != null) {
    const key = SPELL_KEYS[spellIndex];
    const ability: Ability | undefined = sheet?.spells.find(spell => spell.key === key);
    const row = rows.find(item => item.key === key);
    const ranks = row?.ranks ?? [];
    const range = ability ? perRank(ability.ranges) : "";
    const details = ability ? abilityDetails(ability) : [];
    const text = ability?.tooltip || ability?.description || "";
    return <div className="cp-split">
      <div className="cp-build-body">
        <div className="cp-spell-head">
          <AbilityIcon path={ability?.iconPath ?? row?.iconPath ?? null} letter={key} />
          <h2>{ability?.name || key}</h2>
        </div>
        <p className="cp-dim">{champion.name} {key}, {row?.recharge ? "recharge" : "cooldown"} by rank in seconds</p>
        {ranks.length > 0 ? <div className="cp-ranks">
          {ranks.map(entry => <div key={entry.rank}><span>Rank {entry.rank}</span><b>{num(entry.seconds)}</b></div>)}
        </div> : <p className="cp-dim">No cooldown reported.</p>}
        {text && <p className="cp-spell-text">{text}</p>}
        {(details.length > 0 || range) && <p className="cp-dim cp-build-meta">{details.length ? details.join("  ") : `Range ${range}`}</p>}
      </div>
      <div className="cp-build-splash">
        {splash && <img src={splash} alt={`${champion.name} splash art`} draggable={false} />}
      </div>
    </div>;
  }
  return <div className="cp-tool">
    <div className="cp-sh">
      <h2>{champion.name}</h2>
      <span className="cp-dim">{invalid || "Base cooldowns. Press q, w, e or r"}</span>
    </div>
    <div className="cp-cdbig">
      {SPELL_KEYS.map((key, index) => {
        const row = rows.find(item => item.key === key);
        const ability = sheet?.spells.find(item => item.key === key);
        return <button key={key} type="button" className="cp-cdbig-btn"
          onMouseDown={event => event.preventDefault()} onClick={() => onPickSpell(index)}>
          <AbilityIcon path={ability?.iconPath ?? row?.iconPath ?? null} letter={key} />
          <strong>{row ? shortCooldown(row) : "–"}</strong>
          <span>{ability?.name || row?.name || key}</span>
        </button>;
      })}
    </div>
  </div>;
}
