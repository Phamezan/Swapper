// Dev only: never imported by a production build (see DraftPage).
import type { ComponentProps } from "react";
import { useState } from "react";
import { Button } from "../../components/ui/button";
import type { RunesPanelProps } from "../../runes/RunesPanelProps";
import { ChampionSelect } from "../ChampionSelect";
import { Picker, ROLES as ROLE_OPTIONS } from "../Picker";
import { Skeleton } from "../ui/States";
import { myTurn, type SimConfig } from "./simDraft";
import { simTier, useSimulator, useSimView, useSimWorld } from "./useSimulator";
import type { ScoutRole } from "./types";
import "./simulator.css";

const SEATS = ["1st on your team", "2nd", "3rd", "4th", "Last"].map((label, i) => ({ value: String(i), label }));
const SIDES = [{ value: "first", label: "First pick" }, { value: "second", label: "Second pick" }];
const ROLE_CHOICES = ROLE_OPTIONS.map(([value, label]) => ({ value, label }));
const START: SimConfig = { role: "mid", seat: 0, firstPick: true };

/** A Ranked 5s draft without League: the real page over an in-memory draft. Nothing here writes to the client. */
export default function Simulator({ onClose, ...props }: RunesPanelProps & { onClose: () => void }) {
  const [tier, setTier] = useState(simTier(props.view));
  const world = useSimWorld(props, tier);
  if (!world) return <div className="sim-shell"><Skeleton label="Loading the simulator" rows={5} height={64} /></div>;
  return <Running {...props} world={world} tier={tier} onTierChange={setTier} onClose={onClose} />;
}

function Running({ world, tier, onClose, ...props }: RunesPanelProps & { world: NonNullable<ReturnType<typeof useSimWorld>>; tier: string; onClose: () => void }) {
  const sim = useSimulator(world, START);
  const { view, build, setSpell, setPosition, setAutoApply } = useSimView(props.view, tier, sim, world.names);
  return <div className="sim-shell">
    <ChampionSelect key={sim.run} {...props} view={view} loading={false} busy={false} error={null} shopNotice={null}
      source={{ draft: sim.draft, at: sim.at, scout: sim.scout, actions: sim.actions, build }}
      onPositionChange={setPosition} onPickSpell={setSpell} onToggleAutoApply={setAutoApply} />
    <Bar sim={sim} onClose={onClose} />
  </div>;
}

function Bar({ sim, onClose }: { sim: ReturnType<typeof useSimulator>; onClose: () => void }) {
  const { config, phase } = sim.state;
  const change = (patch: Partial<SimConfig>) => sim.restart({ ...config, ...patch });
  const picker = (props: ComponentProps<typeof Picker>) => <Picker key={props.label} {...props} />;
  return <section className="sim-bar" aria-label="Draft simulator">
    <Button variant="outline" size="lg" disabled={phase !== "idle"} onClick={sim.start}>Start draft</Button>
    <Button variant="outline" size="lg" disabled={!!myTurn(sim.state) || phase === "final"} onClick={sim.skip}>Skip to my turn</Button>
    <Button variant="outline" size="lg" onClick={() => sim.restart()}>Restart</Button>
    {picker({ label: "Your role", value: config.role, defaultValue: START.role, options: ROLE_CHOICES, onChange: role => change({ role: role as ScoutRole }) })}
    {picker({ label: "You pick", value: String(config.seat), defaultValue: String(START.seat), options: SEATS, onChange: seat => change({ seat: Number(seat) }) })}
    {picker({ label: "Your team", value: config.firstPick ? "first" : "second", defaultValue: START.firstPick ? "first" : "second", options: SIDES, onChange: side => change({ firstPick: side === "first" }) })}
    <Button variant="outline" size="lg" onClick={onClose}>Close simulator</Button>
  </section>;
}
