import { useEffect, useMemo, useRef, useState } from "react";
import { Pin } from "lucide-react";
import { ChevronDown } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { NearViewport } from "../NearViewport";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { PinButton, TftCompDetail } from "./TftCompDetail";
import { level10Exclude, pickLevelAdd, type LevelAddMeta, type LevelPick } from "./levelAdds";
import {
  assetName, buildItems, compGroups, dataAge, failureCopy, fillDetails, isBoardChampion, pinnedVariant, planLabel, pickGroupLead, styleHint, styleIcon, tierGroup, tierLabel, traitRows,
  type Assets, type Comp, type Unit, type Source,
} from "./model";
import { invalidateCompListCache, loadGuideCompsProgress, loadTftCompDetail, type GuideSourceFailure } from "./tftGuideData";
import { casitaDetailKey, recheckGuideCompsState, unitTeams } from "./teamsModel";
import { useTftPin } from "./useTftPin";
import { useLevelRows } from "./useLevelAdds";
import type { Question, UnitTerm } from "./explorerQuery";

function Playstyle({ comp }: { comp: Comp }) {
  const label = planLabel(comp);
  const hint = styleHint(comp);
  if (!label) return null;
  return <Tooltip label={hint ?? label}>
    <span className="xp-team-style" tabIndex={0}><img src={styleIcon(comp)} alt="" />{label}</span>
  </Tooltip>;
}

function TeamBoard({ comp, units, assets }: { comp: Comp; units: Unit[]; assets?: Assets }) {
  return <ul className="xp-team-board" aria-label={`${comp.name} final board`}>
    {units.map(unit => {
      const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
      const items = buildItems(unit.items).slice(0, 3);
      const stars = unit.stars != null ? Math.min(3, Math.max(0, unit.stars)) : 0;
      return <li className="xp-team-board-unit" key={unit.api_name}>
        <span className="xp-team-board-art" data-cost={assets?.champion_costs[unit.api_name]}>
          {stars > 0 && <span className="xp-team-board-stars" aria-label={`${stars}-star`}>{Array.from({ length: stars }, (_, index) => <i key={index} aria-hidden />)}</span>}
          <span className="xp-team-board-hex"><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>
        </span>
        <span className={items.length ? "xp-team-board-items" : "xp-team-board-items is-empty"} aria-hidden="true">
          {items.map((id, index) => <Art key={index} id={id} asset={assets?.items[id]} />)}
        </span>
        <span className="xp-team-board-name">{name}</span>
      </li>;
    })}
  </ul>;
}

function LevelAddSlot({ level, state, pick, meta, assets, onRetry }: {
  level: 9 | 10; state: "loading" | "ready" | "error"; pick: LevelPick | null; meta?: LevelAddMeta; assets?: Assets; onRetry: () => void;
}) {
  if (state === "loading") return <span className="xp-team-add-skeleton" role="status" aria-label={`Loading level ${level} boards`}>
    <i /><i />
  </span>;
  if (state === "error") return <Tooltip label={`Couldn't load level ${level} boards. Click to retry.`}>
    <button type="button" className="xp-team-add is-empty" aria-label={`Retry level ${level} boards`} onClick={onRetry}>–</button>
  </Tooltip>;
  const savedNote = meta?.stale ? ` Saved ${dataAge(meta.fetched_at)}.` : "";
  if (!pick) return <Tooltip label={`Too few level ${level} boards.${savedNote}`}>
    <span className="xp-team-add is-empty" tabIndex={0} role="img" aria-label={`Too few level ${level} boards${savedNote}`}>–</span>
  </Tooltip>;
  const name = assetName(pick.unit, assets?.champions[pick.unit]);
  const summary = `${pick.boards.toLocaleString("en")} of ${pick.total.toLocaleString("en")} level ${level} boards (${Math.round(pick.share * 100)}%)`;
  const label = `${name}: ${summary}.${savedNote} Source: MetaTFT`;
  return <Tooltip label={label} content={<span className="xp-team-add-tip">
    <strong>{name}</strong>
    <span>{summary}</span>
    {meta?.stale && <small>Saved {dataAge(meta.fetched_at)}</small>}
    <small>Source: MetaTFT</small>
  </span>}>
    <span className="xp-team-add" tabIndex={0} role="img" aria-label={label}>
      <span className="xp-team-add-art" data-cost={assets?.champion_costs[pick.unit]}>
        <Art id={pick.unit} asset={assets?.champions[pick.unit]} />
      </span>
      <span className="xp-team-add-label">+{name}</span>
    </span>
  </Tooltip>;
}

function TeamLevelAdds({ comp, question, boardUnits, assets }: {
  comp: Comp; question: Question; boardUnits: string[]; assets?: Assets;
}) {
  const nine = useLevelRows(comp.id, boardUnits, question, 9);
  const ten = useLevelRows(comp.id, boardUnits, question, 10);
  const ninePick = nine.state.status === "ready" ? pickLevelAdd(nine.state.rows, boardUnits) : null;
  const exclude = nine.state.status === "ready" && ten.state.status === "ready"
    ? level10Exclude({ ...nine.state, pick: ninePick }, ten.state)
    : [];
  const tenPick = ten.state.status === "ready" && nine.state.status !== "loading"
    ? pickLevelAdd(ten.state.rows, boardUnits, exclude)
    : null;
  const nineState = nine.state.status;
  const tenState: "loading" | "ready" | "error" = ten.state.status === "error" ? "error"
    : ten.state.status === "ready" && nine.state.status !== "loading" ? "ready" : "loading";
  return <div className="xp-team-levels">
    <LevelAddSlot level={9} state={nineState} pick={ninePick} meta={nine.state.status === "ready" ? nine.state : undefined} assets={assets} onRetry={nine.retry} />
    <LevelAddSlot level={10} state={tenState} pick={tenPick} meta={ten.state.status === "ready" ? ten.state : undefined} assets={assets} onRetry={ten.retry} />
  </div>;
}

function TeamRow({ comp, assets, question, pinned, busy, onOpen, onPin, extra }: {
  comp: Comp; assets?: Assets; question: Question; pinned: boolean; busy: boolean; onOpen: () => void; onPin: () => void; extra: number;
}) {
  const tier = tierGroup(comp);
  const board = useMemo(() => comp.units.filter(unit => isBoardChampion(unit.api_name, assets)), [comp, assets]);
  const boardIds = useMemo(() => board.map(unit => unit.api_name), [board]);
  return <li className="xp-team-row" data-tft-row={comp.id}>
    <div className="xp-team-row-head">
      <i data-tier={tier} aria-label={tierLabel(tier, comp.source)}>{tier}</i>
      <strong className="xp-team-name">{comp.name}</strong>
      {extra > 0 && <span className="xp-team-variants">+{extra}</span>}
      <Playstyle comp={comp} />
      <div className="xp-team-actions">
        <Button variant="ghost" type="button" className="xp-team-details" onClick={onOpen} aria-label={`Details for ${comp.name}`}>
          Details <ChevronDown size={14} aria-hidden />
        </Button>
        <Tooltip label={pinned ? "Pinned for next game" : "Pin comp"}>
          <Button type="button" variant="ghost" className="xp-team-pin" aria-pressed={pinned}
            aria-label={pinned ? `Unpin ${comp.name}` : `Pin ${comp.name}`} disabled={busy} onClick={onPin}>
            <Pin size={14} aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </div>
    <div className="xp-team-board-col">
      <TeamBoard comp={comp} units={board} assets={assets} />
    </div>
    <NearViewport className="xp-team-levels-wrap">
      <TeamLevelAdds comp={comp} question={question} boardUnits={boardIds} assets={assets} />
    </NearViewport>
  </li>;
}

export function TftExplorerTeams({ assets, question }: { assets: Assets; question: Question }) {
  const units = useMemo(() => question.terms.filter((term): term is UnitTerm => term.kind === "unit" && !term.not).map(term => term.id), [question.terms]);
  const [comps, setComps] = useState<Comp[]>([]);
  const [loading, setLoading] = useState(true);
  const [failedSources, setFailedSources] = useState<GuideSourceFailure[]>([]);
  const [staleSources, setStaleSources] = useState<GuideSourceFailure[]>([]);
  const [listSets, setListSets] = useState<Partial<Record<Source, number | null>>>({});
  const [listFetchedAt, setListFetchedAt] = useState<Partial<Record<Source, number>>>({});
  const [casitaVersion, setCasitaVersion] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<Record<string, Comp>>({});
  const detailGenRef = useRef(0);
  const [detail, setDetail] = useState<Comp | null>(null);
  const pin = useTftPin();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailedSources([]);
    setStaleSources([]);
    setListSets({});
    setListFetchedAt({});
    void loadGuideCompsProgress(state => {
      if (!active) return;
      setComps(state.comps);
      setFailedSources(state.failed);
      setStaleSources(state.stale);
      setListSets(state.listSets);
      setListFetchedAt(state.listFetchedAt);
      const nextCasitaVersion = state.listVersions["La Casita"] ?? "";
      setCasitaVersion(prev => {
        if (prev !== nextCasitaVersion) {
          detailGenRef.current += 1;
          setDetails({});
        }
        return nextCasitaVersion;
      });
      setLoading(!state.done);
    }).catch(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [attempt]);

  // La Casita's tier list omits items and cells; fill those guide rows from their comp pages.
  useEffect(() => {
    if (!comps.length) return;
    const gen = detailGenRef.current;
    const rows = comps
      .filter(comp => comp.source === "La Casita" && !details[casitaDetailKey(comp, casitaVersion)])
      .slice(0, 40);
    if (!rows.length) return;
    const byId = new Map(rows.map(comp => [comp.id, comp]));
    let active = true;
    const load = (id: string) => loadTftCompDetail(id, expectedSetOf(id)).then(row => {
      const expected = byId.get(id);
      if (row && expected && active && detailGenRef.current === gen && row.set === expected.set) {
        const key = casitaDetailKey(expected, casitaVersion);
        setDetails(prev => ({ ...prev, [key]: row }));
      }
      return row;
    });
    function expectedSetOf(id: string) {
      return byId.get(id)?.set ?? null;
    }
    void fillDetails(rows.map(comp => comp.id), load, () => {}, () => active && detailGenRef.current === gen).catch(() => {});
    return () => { active = false; };
  }, [comps, details, casitaVersion]);

  const merged = useMemo(() => comps.map(comp => (
    comp.source === "La Casita" ? details[casitaDetailKey(comp, casitaVersion)] ?? comp : comp
  )), [comps, details, casitaVersion]);
  const groups = useMemo(() => {
    const matching = new Map(unitTeams(merged, units, "", assets).map((comp, index) => [comp.id, index]));
    return compGroups(merged).flatMap(group => {
      const matches = group.variants.filter(comp => matching.has(comp.id));
      return matches.length ? [{ ...group, comp: pickGroupLead(matches) }] : [];
    }).sort((a, b) => matching.get(a.comp.id)! - matching.get(b.comp.id)!);
  }, [merged, units, assets]);
  const assetsFor = (comp: Comp) => assets && (comp.set == null || assets.set === comp.set) ? assets : undefined;
  const names = units.map(id => assetName(id, assets?.champions[id]));
  const selectedNames = names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  const effectiveStaleSources = useMemo(
    () => recheckGuideCompsState({ stale: staleSources, failed: failedSources, listSets, listFetchedAt }, assets?.set),
    [staleSources, failedSources, listSets, listFetchedAt, assets?.set],
  );
  const partialSources = effectiveStaleSources.filter(row => !row.stale && !row.oldSet && row.kind != null);
  const savedSources = effectiveStaleSources.filter(row => row.stale || row.oldSet);
  const noticeParts: string[] = [];
  if (failedSources.length > 0) {
    noticeParts.push(...failedSources.map(row => `${failureCopy(row.source, row.kind)}.`));
  }
  if (partialSources.length > 0) {
    noticeParts.push(...partialSources.map(row => `Partial data (${failureCopy(row.source, row.kind)}).`));
  }
  if (savedSources.length > 0) {
    noticeParts.push(...savedSources.map(row => row.kind
      ? `Showing saved data for ${row.source} (${failureCopy(row.source, row.kind)}).`
      : `Showing saved data for ${row.source}.`));
  }
  const failedNotice = noticeParts.length > 0 ? <Notice
    tone={comps.length === 0 && !loading ? "error" : "warn"}
    action={<Button type="button" variant="outline" className="tft-button" onClick={() => {
      invalidateCompListCache([...failedSources, ...effectiveStaleSources].map(row => row.source));
      setAttempt(n => n + 1);
    }}>Retry</Button>}
  >{noticeParts.join(" ")}</Notice> : null;

  const errors = <>
    {error && <Notice tone="error">{error}</Notice>}
    {pin.error && <Notice tone="error">{pin.error}</Notice>}
  </>;

  if (loading && !comps.length) return <>{errors}<Skeleton label="Loading guide comps" rows={5} height={84} /></>;
  if (!comps.length && failedNotice) return <>{errors}{failedNotice}</>;
  if (!units.length) return <>{errors}<EmptyState title="Pick a unit to match guide comps">Add a unit to the question to see comps whose final board includes it.</EmptyState></>;
  if (!groups.length) return <>
    {errors}
    {failedNotice}
    <EmptyState title="No guide comps include these units">Try removing a unit or adding another.</EmptyState>
  </>;

  if (detail) {
    const open = (detail.source === "La Casita" ? details[casitaDetailKey(detail, casitaVersion)] : undefined) ?? detail;
    const variants = groups.find(group => group.variants.some(member => member.id === open.id))?.variants ?? [open];
    return <TftCompDetail comp={open} assets={assetsFor(open)} traits={traitRows(open, assetsFor(open))} variants={variants}
      onOpen={setDetail} onBack={() => setDetail(null)} onError={setError}
      pin={<PinButton pinned={pin.pinned === detail.id} busy={pin.busy} onPin={() => void pin.togglePin(detail.id)} />}
      detailNotice={errors}
      backLabel="Teams" hideLevelPlan />;
  }

  return <div className="xp-team-shell">
    <div className="xp-team-intro">
      <h2>Teams with {selectedNames}</h2>
      <p>Guide comps whose final board includes {names.length === 1 ? "that unit" : "every selected unit"}. Level 9 and 10 additions use MetaTFT explorer data.</p>
    </div>
    <div className="xp-team-main">
      {failedNotice}
      {errors}
      <div className="xp-team-columns" aria-hidden="true">
        <div className="xp-team-columns-inner"><span>Lv 9</span><span>Lv 10</span></div>
      </div>
      <ul className="xp-team-list" aria-label="Guide comps with these units">
        {groups.map(group => {
          const comp = group.comp;
          const extra = group.variants.length - 1;
          const pinnedComp = pinnedVariant(group, pin.pinned);
          return <TeamRow key={comp.id} comp={comp} assets={assetsFor(comp)} question={question} extra={extra}
            pinned={Boolean(pinnedComp)} busy={pin.busy} onOpen={() => { setError(""); setDetail(comp); }} onPin={() => void pin.togglePin(pinnedComp?.id ?? comp.id)} />;
        })}
      </ul>
    </div>
  </div>;
}
