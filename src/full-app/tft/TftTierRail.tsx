import { memo, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import { Art } from "./TftBoard";
import { carries, tierLabel, type Assets, type Comp, type CompGroup, type Fit, type Source, type Tier } from "./model";
import { scrollToStop, useRailMarker, useScrollSpy } from "./scrollRail";
import "../patch-notes.css";

export type RailTier = { tier: Tier; groups: CompGroup[] };
export const tierSectionId = (tier: Tier) => `tft-section-${tier}`;
// Same pick as the List row in TftCompList.tsx.
const mainUnit = (comp: Comp) => comp.units.find(unit => unit.api_name === comp.main_champion) ?? carries(comp)[0] ?? comp.units[0];

/** `fits` rates each lead id against the held components. Undefined when nothing is held. */
export const TftTierRail = memo(function TftTierRail({ tiers, source, fits, assets }: { tiers: RailTier[]; source: Source; fits?: Map<string, Fit>; assets?: Assets }) {
  const rail = useRef<HTMLElement>(null);
  const [peek, setPeek] = useState<Tier | null>(null);
  const sections = useMemo(() => tiers.map(({ tier }) => ({ id: tierSectionId(tier) })), [tiers]);
  const aimed = useRef<string | null>(null);
  const active = useScrollSpy(rail, sections, .2, aimed);
  useRailMarker(rail, active);

  const go = (target: HTMLElement | null | undefined, keyboard: boolean) => {
    if (!target) return;
    const control = ".tft-open-card, .tft-list-open, .tft-guide-row";
    if (keyboard) (target.matches(control) ? target : target.querySelector<HTMLElement>(control) ?? target).focus({ preventScroll: true });
    scrollToStop(target, .04);
  };
  const goComp = (id: string, keyboard: boolean) => {
    const target = rail.current?.parentElement?.querySelector<HTMLElement>(`[data-tft-group="${CSS.escape(id)}"]`);
    setPeek(null);
    go(target, keyboard);
    // A short ring says which comp the list landed on.
    target?.animate([{ outline: "2px solid var(--ui-focus-color)", outlineOffset: "2px" }, { outline: "2px solid transparent", outlineOffset: "2px" }], { duration: 1400, easing: "ease-in" });
  };

  return <nav ref={rail} className="pn-page pn-rail tft-rail" aria-label="Jump to tier" onMouseLeave={() => setPeek(null)}>
    <div className="pn-rail-track">
      <span className="pn-rail-marker" aria-hidden />
      <ul>{tiers.map(({ tier, groups }, index) => {
        const current = index === active.section;
        const open = peek === tier;
        const label = tierLabel(tier, source);
        const hits = fits && groups.filter(group => fits.get(group.comp.id) !== "none").length;
        const count = `${groups.length} ${groups.length === 1 ? "comp" : "comps"}`;
        return <li key={tier} data-tier={tier} onMouseEnter={() => setPeek(tier)}
          onFocus={event => { if (event.target.matches(":focus-visible")) setPeek(tier); }}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPeek(null); }}
          onKeyDown={event => {
            if (event.key !== "Escape") return;
            event.currentTarget.querySelector<HTMLButtonElement>(".pn-checkpoint")?.focus();
            setPeek(null);
          }}>
          <Button variant="ghost" type="button" className={`pn-checkpoint${current ? " is-current" : ""}`}
            aria-current={current ? "location" : undefined} aria-expanded={open}
            aria-label={`${label}, ${hits == null ? count : `${hits} of ${count} match`}`}
            onClick={event => {
              aimed.current = tierSectionId(tier);
              go(document.getElementById(aimed.current), event.detail === 0);
            }}>
            <b>{tier}</b>
            <small data-hit={hits ? true : undefined}>{hits == null ? groups.length : `${hits}/${groups.length}`}</small>
          </Button>
          {open && <div className="tft-rail-flyout" style={{ "--tft-rail-row": index } as CSSProperties}>
            <ul aria-label={`${label} comps`}>{groups.map(group => {
              const main = mainUnit(group.comp);
              return <li key={group.comp.id}>
                <Button variant="ghost" type="button" data-fit={fits?.get(group.comp.id)}
                  onClick={event => { aimed.current = tierSectionId(tier); goComp(group.comp.id, event.detail === 0); }}>
                  {main && <Art id={main.api_name} asset={assets?.champions[main.api_name]} />}
                  <span>{group.comp.name}</span>
                </Button>
              </li>;
            })}</ul>
          </div>}
        </li>;
      })}</ul>
    </div>
  </nav>;
});
