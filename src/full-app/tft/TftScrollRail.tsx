import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { sectionId } from "../PatchNotesModel";
import { WrenchIcon } from "../ui/icons";
import { Tooltip } from "../ui/Tooltip";
import { useRetryableSource } from "../../lib/retryReact";
import { CardTip } from "./TftHoverCard";
import { scrollToStop, useRailMarker, useScrollSpy } from "./scrollRail";
import type { TftRailSection, TftRailStop } from "./tftPatchModel";
import "../patch-notes.css";
import "./tft-patch-notes.css";

export function Mark({ icon, cost, trait, name, card }: { icon: string | null; cost: number | null; trait?: boolean; name?: string; card?: ReactNode }) {
  const img = useRetryableSource([icon]);
  if (!img.src) return null;
  const art = <img key={img.key} src={img.src} alt="" draggable={false} onError={img.onError} onLoad={img.onLoad} />;
  const mark = <span className={trait ? "tft-pn-hex" : "tft-pn-face"} data-cost={cost ?? undefined}>{art}</span>;
  if (!card || !name) return mark;
  return <CardTip label={name} card={card}>
    <span className="tft-pn-icon-trigger" tabIndex={0} role="img" aria-label={name}>{mark}</span>
  </CardTip>;
}

/** Section rail with nested stops, shared by TFT patch notes and the Tech Vault. `what` names the content in labels. */
export function ScrollRail({ sections, heading, what }: { sections: TftRailSection[]; heading: string; what: string }) {
  const rail = useRef<HTMLElement>(null);
  const aimed = useRef<string | null>(null);
  const active = useScrollSpy(rail, sections, .4, aimed);
  // Keyboard focus opens a section too. CSS focus selectors drop out mid-Tab and lose the next stop.
  const [peek, setPeek] = useState(-1);
  // The marker follows the active stop after its section has expanded.
  useRailMarker(rail, active);

  const go = (stop: TftRailStop, keyboard: boolean) => {
    const target = document.getElementById(stop.id);
    if (!target) return;
    aimed.current = stop.id;
    target.querySelector<HTMLButtonElement>(".pn-bugfix-toggle[aria-expanded=false]")?.click();
    if (keyboard) target.focus({ preventScroll: true });
    scrollToStop(target, .27);
  };
  const stopButton = (stop: TftRailStop, className: string, expanded?: boolean) => <Tooltip label={stop.label}>
    <Button variant="ghost" type="button" className={className} aria-label={`Read ${stop.label} ${what}`} aria-controls={stop.id}
      aria-current={stop.id === active.id ? "location" : undefined} aria-expanded={expanded} onClick={event => go(stop, event.detail === 0)}>
      <span className="pn-checkpoint-art" aria-hidden>
        {stop.id === sectionId("Bugfixes") ? <WrenchIcon size={18} /> : stop.icon?.url ? <Mark icon={stop.icon.url} cost={stop.icon.cost} trait={stop.trait} /> : stop.label.slice(0, 1)}
      </span>
      <span className="pn-checkpoint-name">{stop.label}</span>
      <i className="pn-checkpoint-tick" aria-hidden />
    </Button>
  </Tooltip>;
  return <nav ref={rail} className="pn-rail" aria-label={heading}>
    <p className="pn-rail-heading">{heading}</p>
    <div className="pn-rail-viewport"><div className="pn-rail-track">
      <span className="pn-rail-marker" aria-hidden />
      <ul className="tft-pn-rail-list">{sections.map((section, index) => {
        const open = index === active.section;
        return <li key={section.id} className={open || index === peek ? "is-open" : undefined}
          onFocus={event => { if (event.target.matches(":focus-visible")) setPeek(index); }}
          onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPeek(-1); }}>
          {stopButton(section, `pn-checkpoint${open ? " is-current" : ""}`, section.children.length ? open || index === peek : undefined)}
          {section.children.length > 0 && <ul className="tft-pn-rail-sub">{section.children.map(child =>
            <li key={child.id}>{stopButton(child, `pn-checkpoint is-child${child.id === active.id ? " is-current" : ""}`)}</li>)}</ul>}
        </li>;
      })}</ul>
    </div></div>
    <p className="pn-rail-position"><span>{String(active.section + 1).padStart(2, "0")}</span> / {String(sections.length).padStart(2, "0")}</p>
  </nav>;
}
