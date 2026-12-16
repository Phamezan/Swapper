import { useEffect, useMemo, useState } from "react";
import { Pin } from "lucide-react";
import { ChevronDown } from "@/components/icons/lucide";
import { Button } from "@/components/ui/button";
import { NearViewport } from "../NearViewport";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { PinButton, TftCompDetail } from "./TftCompDetail";
import { pickLevelAdd, type LevelPick } from "./levelAdds";
import {
  assetName, buildItems, compGroups, fillDetails, isBoardChampion, planLabel, relatedComps, STYLE_ICONS, styleHint, tierGroup, traitRows,
  type Assets, type Comp, type Unit,
} from "./model";
import { loadGuideComps, loadTftCompDetail } from "./tftGuideData";
import { unitTeams } from "./teamsModel";
import { useTftPin } from "./useTftPin";
import { useLevelRows } from "./useLevelAdds";
import type { Question, UnitTerm } from "./explorerQuery";

function Playstyle({ comp }: { comp: Comp }) {
  const label = planLabel(comp);
  const hint = styleHint(comp);
  if (!label) return null;
  const reroll = /reroll/i.test(comp.style ?? "");
  return <Tooltip label={hint ?? label}>
    <span className="xp-team-style" tabIndex={0}><img src={reroll ? STYLE_ICONS.reroll : STYLE_ICONS.boost} alt="" />{label}</span>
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

function LevelAddSlot({ level, state, pick, assets, onRetry }: {
  level: 9 | 10; state: "loading" | "ready" | "error"; pick: LevelPick | null; assets?: Assets; onRetry: () => void;
}) {
  if (state === "loading") return <span className="xp-team-add-skeleton" role="status" aria-label={`Loading level ${level} boards`}>
    <i /><i />
  </span>;
  if (state === "error") return <Tooltip label={`Couldn't load level ${level} boards. Click to retry.`}>
    <button type="button" className="xp-team-add is-empty" aria-label={`Retry level ${level} boards`} onClick={onRetry}>–</button>
  </Tooltip>;
  if (!pick) return <Tooltip label={`Too few level ${level} boards`}>
    <span className="xp-team-add is-empty" tabIndex={0} role="img" aria-label={`Too few level ${level} boards`}>–</span>
  </Tooltip>;
  const name = assetName(pick.unit, assets?.champions[pick.unit]);
  const summary = `${pick.boards.toLocaleString("en")} of ${pick.total.toLocaleString("en")} level ${level} boards (${Math.round(pick.share * 100)}%)`;
  const label = `${name}: ${summary}. Source: MetaTFT`;
  return <Tooltip label={label} content={<span className="xp-team-add-tip">
    <strong>{name}</strong>
    <span>{summary}</span>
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
  const tenPick = ten.state.status === "ready" && nine.state.status !== "loading"
    ? pickLevelAdd(ten.state.rows, boardUnits, ninePick ? [ninePick.unit] : [])
    : null;
  const nineState = nine.state.status;
  const tenState: "loading" | "ready" | "error" = ten.state.status === "error" ? "error"
    : ten.state.status === "ready" && nine.state.status !== "loading" ? "ready" : "loading";
  return <div className="xp-team-levels">
    <LevelAddSlot level={9} state={nineState} pick={ninePick} assets={assets} onRetry={nine.retry} />
    <LevelAddSlot level={10} state={tenState} pick={tenPick} assets={assets} onRetry={ten.retry} />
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
      <i data-tier={tier} aria-label={tier === "X" ? "Situational" : `${tier} tier`}>{tier}</i>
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
  const [comps, setComps] = useState<Comp[] | null>(null);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<Record<string, Comp>>({});
  const [detail, setDetail] = useState<Comp | null>(null);
  const pin = useTftPin();

  useEffect(() => {
    let active = true;
    setError("");
    void loadGuideComps().then(
      rows => { if (active) setComps(rows); },
      () => { if (active) { setComps([]); setError("Couldn't load guide comps."); } },
    );
    return () => { active = false; };
  }, []);

  // La Casita's tier list omits items and cells; fill those guide rows from their comp pages.
  useEffect(() => {
    if (!comps) return;
    const missing = comps.filter(comp => comp.source === "La Casita" && !details[comp.id]).slice(0, 40).map(comp => comp.id);
    if (!missing.length) return;
    let active = true;
    const load = (id: string) => loadTftCompDetail(id).then(row => {
      if (row && active) setDetails(prev => ({ ...prev, [row.id]: row }));
      return row;
    });
    void fillDetails(missing, load, () => {}, () => active).catch(() => {});
    return () => { active = false; };
  }, [comps, details]);

  const merged = useMemo(() => (comps ?? []).map(comp => details[comp.id] ?? comp), [comps, details]);
  const groups = useMemo(() => compGroups(unitTeams(merged, units, "", assets)), [merged, units, assets]);
  const assetsFor = (comp: Comp) => assets && (comp.set == null || assets.set === comp.set) ? assets : undefined;
  const names = units.map(id => assetName(id, assets?.champions[id]));
  const selectedNames = names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

  function openDetail(comp: Comp) {
    setDetail(comp);
  }

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!comps) return <Skeleton label="Loading guide comps" rows={5} height={84} />;
  if (!units.length) return <EmptyState title="Pick a unit to match guide comps">Add a unit to the question to see comps whose final board includes it.</EmptyState>;
  if (!groups.length) return <EmptyState title="No guide comps include these units">Try removing a unit or adding another.</EmptyState>;

  if (detail) {
    const variants = relatedComps(detail, merged);
    return <TftCompDetail comp={detail} assets={assetsFor(detail)} traits={traitRows(detail, assetsFor(detail))} variants={variants}
      onOpen={openDetail} onBack={() => setDetail(null)} onError={setError}
      pin={<PinButton pinned={pin.pinned === detail.id} busy={pin.busy} onPin={() => void pin.togglePin(detail.id)} />}
      backLabel="Teams" hideLevelPlan />;
  }

  return <div className="xp-team-shell">
    <div className="xp-team-intro">
      <h2>Teams with {selectedNames}</h2>
      <p>Guide comps whose final board includes {names.length === 1 ? "that unit" : "every selected unit"}. Level 9 and 10 additions use MetaTFT explorer data.</p>
    </div>
    <div className="xp-team-main">
      {pin.error && <Notice tone="error">{pin.error}</Notice>}
      <div className="xp-team-columns" aria-hidden="true">
        <div className="xp-team-columns-inner"><span>Lv 9</span><span>Lv 10</span></div>
      </div>
      <ul className="xp-team-list" aria-label="Guide comps with these units">
        {groups.map(group => {
          const comp = group.comp;
          const extra = Math.max(0, relatedComps(comp, merged).length - 1);
          return <TeamRow key={comp.id} comp={comp} assets={assetsFor(comp)} question={question} extra={extra}
            pinned={pin.pinned === comp.id} busy={pin.busy} onOpen={() => openDetail(comp)} onPin={() => void pin.togglePin(comp.id)} />;
        })}
      </ul>
    </div>
  </div>;
}
