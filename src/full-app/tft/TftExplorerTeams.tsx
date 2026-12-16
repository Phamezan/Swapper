import { useEffect, useMemo, useState } from "react";
import { Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import { Art, TraitChip } from "./TftBoard";
import { PinButton, TftCompDetail } from "./TftCompDetail";
import { assetName, carries, compGroups, fillDetails, planLabel, relatedComps, STYLE_ICONS, styleHint, tierGroup, traitRows, type Assets, type Comp } from "./model";
import { loadGuideComps, loadTftCompDetail } from "./tftGuideData";
import { unitTeams } from "./teamsModel";
import { useTftPin } from "./useTftPin";
import type { Question, UnitTerm } from "./explorerQuery";

function TeamCarries({ comp, assets }: { comp: Comp; assets?: Assets }) {
  return <span className="xp-team-carries" aria-hidden>
    {carries(comp).map(unit => {
      const name = assetName(unit.api_name, assets?.champions[unit.api_name]);
      return <span className="xp-team-carry" key={unit.api_name} data-cost={assets?.champion_costs[unit.api_name]} title={name}>
        <span className="xp-team-hex"><Art id={unit.api_name} asset={assets?.champions[unit.api_name]} /></span>
        {unit.items.length > 0 && <span className="xp-team-items">{unit.items.slice(0, 3).map((id, index) =>
          <Art key={index} id={id} asset={assets?.items[id]} />)}</span>}
      </span>;
    })}
  </span>;
}

function Playstyle({ comp }: { comp: Comp }) {
  const label = planLabel(comp);
  const hint = styleHint(comp);
  if (!label) return null;
  const reroll = /reroll/i.test(comp.style ?? "");
  return <Tooltip label={hint ?? label}>
    <span className="xp-team-style" tabIndex={0}><img src={reroll ? STYLE_ICONS.reroll : STYLE_ICONS.boost} alt="" />{label}</span>
  </Tooltip>;
}

export function TftExplorerTeams({ assets, question, onOpenComp, onDetailOpen }: {
  assets: Assets; question: Question; onOpenComp?: (id: string) => void;
  onDetailOpen?: (open: boolean) => void;
}) {
  const units = useMemo(() => question.terms.filter((term): term is UnitTerm => term.kind === "unit" && !term.not).map(term => term.id), [question.terms]);
  const [comps, setComps] = useState<Comp[] | null>(null);
  const [error, setError] = useState("");
  const [details, setDetails] = useState<Record<string, Comp>>({});
  const [selected, setSelected] = useState<Comp | null>(null);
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

  useEffect(() => { onDetailOpen?.(selected != null); }, [selected, onDetailOpen]);
  useEffect(() => () => onDetailOpen?.(false), [onDetailOpen]);

  if (error) return <Notice tone="error">{error}</Notice>;
  if (!comps) return <Skeleton label="Loading guide comps" rows={5} height={84} />;
  if (!units.length) return <EmptyState title="Pick a unit to match guide comps">Add a unit to the question to see comps whose final board includes it.</EmptyState>;
  if (!groups.length) return <EmptyState title="No guide comps include these units">Try removing a unit or adding another.</EmptyState>;

  if (selected) {
    const variants = relatedComps(selected, merged);
    return <TftCompDetail comp={selected} assets={assets} traits={traitRows(selected, assets)} variants={variants}
      onOpen={comp => { setSelected(comp); onOpenComp?.(comp.id); }}
      onBack={() => setSelected(null)} onError={setError}
      pin={<PinButton pinned={pin.pinned === selected.id} busy={pin.busy} onPin={() => void pin.togglePin(selected.id)} />}
      backLabel="Teams" />;
  }

  return <div className="xp-team-layout">
    {pin.error && <Notice tone="error">{pin.error}</Notice>}
    <ul className="xp-team-list" aria-label="Guide comps with these units">
      {groups.map(group => {
        const comp = group.comp;
        const traits = traitRows(comp, assets).slice(0, 5);
        const tier = tierGroup(comp);
        const extra = Math.max(0, relatedComps(comp, merged).length - 1);
        return <li key={comp.id} className="xp-team-row">
          <button type="button" className="xp-team-open" onClick={() => { setSelected(comp); onOpenComp?.(comp.id); }}>
            <TeamCarries comp={comp} assets={assets} />
            <span className="xp-team-copy">
              <span className="xp-team-title">
                <i data-tier={tier} aria-label={tier === "X" ? "Situational" : `${tier} tier`}>{tier}</i>
                <strong>{comp.name}</strong>
                {extra > 0 && <span className="xp-team-variants">+{extra}</span>}
              </span>
              <Playstyle comp={comp} />
              {traits.length > 0 && <span className="xp-team-traits">{traits.map(row =>
                <TraitChip compact key={row.id} row={row} asset={assets.traits[row.id]} assets={assets} />)}</span>}
            </span>
          </button>
          <Tooltip label={pin.pinned === comp.id ? "Pinned for next game" : "Pin comp"}>
            <Button type="button" variant="ghost" className="xp-team-pin" aria-pressed={pin.pinned === comp.id}
              aria-label={pin.pinned === comp.id ? `Unpin ${comp.name}` : `Pin ${comp.name}`}
              disabled={pin.busy} onClick={() => void pin.togglePin(comp.id)}>
              <Pin size={14} aria-hidden />
            </Button>
          </Tooltip>
        </li>;
      })}
    </ul>
  </div>;
}
