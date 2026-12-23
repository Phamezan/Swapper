import { Fragment, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight } from "@/components/icons/lucide";
import { displayPatch } from "../../patchDisplay";
import { ChampionIcon } from "../../runes/ChampionIcon";
import { ItemIcon } from "../../runes/ItemIcon";
import { SpellIcon } from "../../runes/SpellIcon";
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

export type ChampionRoleState = {
  role: string | null;
  status: "idle" | "loading" | "ready" | "error";
  retry: () => void;
};

type RoleLists = { lists: Record<string, TierRow[]>; complete: boolean };

/** Remembers whether a list was missing: the backend answers `unavailable` with empty rows instead of failing. */
async function fetchRoleLists(tier: string): Promise<RoleLists> {
  const views = await Promise.all(ROLES.map(role =>
    invoke<TierListView>("get_tier_list", { position: role, tier }).catch(() => null)));
  return {
    lists: Object.fromEntries(ROLES.map((role, index) => [role, views[index]?.rows ?? []])),
    complete: views.every(view => view != null && !view.unavailable),
  };
}

export function useChampionRole(championId: number): ChampionRoleState {
  const query = useQuery({
    // Own key: the tier list page caches the same lists without the missing ones marked.
    queryKey: ["get_tier_list", "palette-roles", TIER],
    queryFn: () => fetchRoleLists(TIER),
    enabled: championId > 0,
    retry: false,
  });
  const retry = () => void query.refetch();
  if (championId <= 0) return { role: null, status: "idle", retry };
  const known = query.data ? mainRoles(query.data.lists).get(championId) : undefined;
  if (known) return { role: known, status: "ready", retry };
  if (query.isFetching || !query.data) return { role: null, status: query.isError ? "error" : "loading", retry };
  // Mid is only a fallback once every list loaded without this champion.
  return query.data.complete ? { role: DEFAULT_ROLE, status: "ready", retry } : { role: null, status: "error", retry };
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
  const requestKey = `${championId}:${spellKey}:${path ?? ""}`;
  const [loaded, setLoaded] = useState<{ key: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!path) { setLoaded(null); return; }
    if (path.startsWith("http") || path.startsWith("data:")) { setLoaded({ key: requestKey, src: path }); return; }
    let live = true;
    setLoaded(null);
    void invoke<string>("ability_icon", { path })
      .then(data => { if (live) setLoaded({ key: requestKey, src: data }); })
      .catch(() => { if (live) setLoaded({ key: requestKey, src: null }); });
    return () => { live = false; };
  }, [path, requestKey]);
  return loaded?.key === requestKey ? loaded.src : null;
}

const num = (value: number) => String(Math.round(value * 100) / 100);

function shortCooldown(row: CooldownRow): string {
  const values = row.ranks.map(rank => rank.seconds);
  if (!values.length) return "–";
  if (values.every(value => value === values[0])) return `${num(values[0])} s`;
  if (values.length > 3) return `${num(values[0])}–${num(values[values.length - 1])} s`;
  return `${values.map(num).join(" / ")} s`;
}

/** Fixed game art (Zed, an item, Flash) from the shared icon cache; ability art only after a champion is chosen. */
export function LeagueToolArt({ tool, championId }: { tool: ToolId; championId?: number }) {
  const cdChamp = tool === "cooldowns" && championId ? championId : 0;
  const rIcon = useSpellIcon(cdChamp, "R");
  if (tool === "matchup") return <ChampionIcon id={238} mode="desktop" />;
  if (tool === "build") return championId ? <ChampionIcon id={championId} mode="desktop" /> : <ItemIcon id={3118} mode="desktop" noTooltip />;
  return rIcon
    ? <span className="cp-ab-art"><img src={rIcon} alt="" /><kbd>R</kbd></span>
    : <SpellIcon id={4} mode="desktop" />;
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
  listboxId: string;
  champions: ChampionOption[];
  pickerIndex: number;
  pickerMoved: boolean;
  roleState: ChampionRoleState;
  onPickerHover: (index: number) => void;
  onArg: (args: ToolArg[]) => void;
  onOpenTool: (tool: ToolId, args: ToolArg[]) => void;
};

export function LeaguePaletteTool({ tool, args, draft, invalid, listboxId, champions, pickerIndex, pickerMoved, roleState, onPickerHover, onArg, onOpenTool }: Props) {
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
        listboxId={listboxId}
        heading={heading}
        hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
        champions={filtered}
        active={showActive ? pickerIndex : -1}
        onHover={onPickerHover}
        onPick={champ => onArg([...args.slice(0, 1), champ.id])}
      />;
    }
    if (invalid) return <div className="cp-tool"><p className="cp-dim">{invalid}</p></div>;
    return <MatchupAnswer
      key={`${args[0]}-${args[1]}`}
      champion={champA ?? { id: Number(args[0]), name: String(args[0]) }}
      enemy={champB ?? { id: Number(args[1]), name: String(args[1]) }}
      roleState={roleState}
      onOpenSpell={(champId, spellIndex) => onOpenTool("cooldowns", [champId, spellIndex])}
    />;
  }

  if (tool === "build") {
    if (args.length < 1) {
      return <ChampionFacePicker
        listboxId={listboxId}
        heading="Champion"
        hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
        champions={pickList}
        active={showActive ? pickerIndex : -1}
        onHover={onPickerHover}
        onPick={champ => onArg([champ.id])}
      />;
    }
    if (invalid) return <div className="cp-tool"><p className="cp-dim">{invalid}</p></div>;
    return <BuildAnswer
      key={String(args[0])}
      champion={champA ?? { id: Number(args[0]), name: String(args[0]) }}
      roleState={roleState}
    />;
  }

  // cooldowns
  if (args.length < 1) {
    return <ChampionFacePicker
      listboxId={listboxId}
      heading="Champion"
      hint={invalid || (trimmed ? "Enter picks the highlighted champion" : "Type a name, or click")}
      champions={pickList}
      active={showActive ? pickerIndex : -1}
      onHover={onPickerHover}
      onPick={champ => onArg([champ.id])}
    />;
  }
  if (invalid) return <div className="cp-tool"><p className="cp-dim">{invalid}</p></div>;
  const champion = champA ?? { id: Number(args[0]), name: String(args[0]) };
  const spellIndex = args.length > 1 && typeof args[1] === "number" ? args[1] : null;
  return <CooldownsAnswer
    key={`${champion.id}-${spellIndex ?? "all"}`}
    champion={champion}
    spellIndex={spellIndex}
    onPickSpell={index => onArg([champion.id, index])}
  />;
}

function ChampionFacePicker({ listboxId, heading, hint, champions, active, onHover, onPick }: {
  listboxId: string; heading: string; hint: string; champions: ChampionOption[]; active: number;
  onHover: (index: number) => void; onPick: (champion: ChampionOption) => void;
}) {
  return <div className="cp-tool cp-faces-wrap">
    <div className="cp-sh">
      <h2>{heading}</h2>
      <span className="cp-dim">{hint}</span>
    </div>
    {champions.length ? <div id={listboxId} className="cp-faces" role="listbox" aria-label={heading}>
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
      const path = spell?.iconPath ?? row?.iconPath ?? null;
      return <Tooltip key={key} label={spell?.name || row?.name || key}>
        <button type="button" className="cp-cd-btn" onMouseDown={event => event.preventDefault()} onClick={() => onPickSpell(championId, index)}>
          <AbilityIcon key={`${championId}:${key}:${path ?? ""}`} path={path} letter={key} />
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

function MatchupAnswer({ champion, enemy, roleState, onOpenSpell }: {
  champion: ChampionOption; enemy: ChampionOption; roleState: ChampionRoleState;
  onOpenSpell: (champId: number, spellIndex: number) => void;
}) {
  const roleReady = roleState.status === "ready" && Boolean(roleState.role);
  const role = roleState.role ?? "";
  const champAbilities = useAbilities(champion.id);
  const enemyAbilities = useAbilities(enemy.id);
  const guideQuery = useQuery({
    queryKey: ["get_matchup_guide", champion.id, enemy.id, role],
    queryFn: () => loadMatchupGuide(champion.id, enemy.id, role),
    enabled: roleReady && champion.id !== enemy.id,
    retry: false,
  });
  const result = guideQuery.data ?? null;
  const pairGuide = roleReady && result?.guide && result.guide.champion === champion.id && result.guide.enemy === enemy.id && result.guide.lane === role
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
    {roleState.status === "error" ? <div className="cp-tips-empty">
      <RetryLine message="Couldn't load the lane." onRetry={roleState.retry} />
    </div> : !roleReady || guideQuery.isPending ? <div className="cp-tips-skeleton" aria-label="Loading guide">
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

function BuildAnswer({ champion, roleState }: { champion: ChampionOption; roleState: ChampionRoleState }) {
  const roleReady = roleState.status === "ready" && Boolean(roleState.role);
  const role = roleState.role ?? "";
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
  const overview = roleReady ? overviewQuery.data ?? null : null;
  const build = overview?.build ?? null;
  const stats = overview?.stats ?? null;
  const order = build ? maxOrder(build.skillOrder, build.items.skillPriority) : [];

  const fromWider = Boolean(build?.fromTier);
  const sourceTier = build?.fromTier || TIER;
  const tierLabel = TIER_OPTIONS.find(option => option.value === sourceTier)?.label ?? null;
  const buildGames = build
    ? (build.items.coreGames > 0 ? build.items.coreGames : build.items.games > 0 ? build.items.games : null)
    : null;
  const footerParts = build ? [
    tierLabel ? `Most picked in ${tierLabel}` : "Most picked",
    !fromWider && stats?.patch ? `patch ${displayPatch(stats.patch)}` : null,
    buildGames != null ? `${fmtCount(buildGames)} games` : null,
  ].filter(Boolean) : [];

  const starters = build?.items.starters ?? [];
  const core = build?.items.items.slice(0, build.items.coreLen || 3) ?? [];
  const coreIds = new Set(core.map(item => item.id));
  const sameItemStatsTier = build && (overview?.itemStats?.fromTier ?? null) === (build.fromTier ?? null);
  const fourthOptions = build
    ? (sameItemStatsTier && overview?.itemStats?.slots[2]?.length
      ? overview.itemStats.slots[2]
      : build.items.options.filter(item => item.slot === 4)
    ).filter(item => !coreIds.has(item.id)).slice(0, 2)
    : [];

  return <div className="cp-split">
    <div className="cp-build-body">
      <div className="cp-build-head">
        <h2>{champion.name}</h2>
        {roleReady && <span className="cp-dim">{roleLabel(role)}</span>}
      </div>
      {roleState.status === "error" ? <RetryLine message="Couldn't load the lane." onRetry={roleState.retry} />
        : !roleReady || overviewQuery.isPending ? <div className="cp-build-skeleton" aria-label="Loading build">
          <span className="cp-sk-line" />
          <span className="cp-sk-line is-short" />
          <span className="cp-sk-line" />
        </div> : overviewQuery.isError || (overview?.unavailable && !build)
          ? <RetryLine message={`Couldn't load the build for ${champion.name}.`} onRetry={() => void overviewQuery.refetch()} />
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
                      const path = spell?.iconPath ?? null;
                      return <Fragment key={key}>
                        {index > 0 && <ChevronRight size={14} className="cp-arrow" aria-hidden />}
                        <Tooltip label={spell?.name || key}>
                          <span className="cp-cd-mini"><AbilityIcon key={`${champion.id}:${key}:${path ?? ""}`} path={path} letter={key} /></span>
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
              {footerParts.length > 0 && <p className="cp-dim cp-build-meta">{footerParts.join(", ")}</p>}
            </>}
    </div>
    <div className="cp-build-splash">
      {splash && <img src={splash} alt={`${champion.name} splash art`} draggable={false} />}
    </div>
  </div>;
}

const roleLabel = (role: string) => ({ top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" }[role] ?? role);

function CooldownsAnswer({ champion, spellIndex, onPickSpell }: {
  champion: ChampionOption; spellIndex: number | null; onPickSpell: (index: number) => void;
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
    const path = ability?.iconPath ?? row?.iconPath ?? null;
    return <div className="cp-split">
      <div className="cp-build-body">
        <div className="cp-spell-head">
          <AbilityIcon key={`${champion.id}:${key}:${path ?? ""}`} path={path} letter={key} />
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
      <span className="cp-dim">Base cooldowns. Press q, w, e or r</span>
    </div>
    <div className="cp-cdbig">
      {SPELL_KEYS.map((key, index) => {
        const row = rows.find(item => item.key === key);
        const ability = sheet?.spells.find(item => item.key === key);
        const path = ability?.iconPath ?? row?.iconPath ?? null;
        return <button key={key} type="button" className="cp-cdbig-btn"
          onMouseDown={event => event.preventDefault()} onClick={() => onPickSpell(index)}>
          <AbilityIcon key={`${champion.id}:${key}:${path ?? ""}`} path={path} letter={key} />
          <strong>{row ? shortCooldown(row) : "–"}</strong>
          <span>{ability?.name || row?.name || key}</span>
        </button>;
      })}
    </div>
  </div>;
}
