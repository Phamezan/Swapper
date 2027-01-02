import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Info } from "@/components/icons/lucide";
import { useSettingsVersion } from "../../settingsEvents";
import { PageHeader } from "../ui/PageHeader";
import { Notice, Skeleton } from "../ui/States";
import { Tooltip } from "../ui/Tooltip";
import TftOverlayScene from "./TftOverlayScene";
import { readTft, type TftOverlay } from "./overlaySettings";
import "./tft-comps.css";
import "./tft-overlay.css";

const HOW_IT_WORKS = [
  "Swapper reads your screen and the game's log file. It never reads the game's memory.",
  "Some other apps do read memory. Riot is ending that for approved apps in April 2027, so we built the overlay without it.",
  "Reading the screen is harder, and this is an early version, so it will sometimes miss or misread things.",
];

type Stored = { tft?: unknown };

function Row({ title, text, checked, disabled, onChange }: {
  title: string; text: string; checked: boolean; disabled: boolean; onChange: (checked: boolean) => void;
}) {
  return <div className="tft-ov-row">
    <div><strong>{title}</strong><p>{text}</p></div>
    <Switch aria-label={title} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </div>;
}

function HowItWorks() {
  return <Tooltip side="bottom" className="tft-ov-how-tip" label={HOW_IT_WORKS.join(" ")} content={<>
    <strong>How the overlay works</strong>
    {HOW_IT_WORKS.map(text => <p key={text}>{text}</p>)}
  </>}>
    <button type="button" className="tft-ov-how">Early version<Info size={15} aria-hidden /></button>
  </Tooltip>;
}

export default function TftOverlaySettings() {
  const [stored, setStored] = useState<Stored | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const version = useSettingsVersion();
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    void invoke<Stored>("get_overlay_settings")
      .then(value => { if (live) { setStored(value); setLoading(false); } })
      .catch(reason => { if (live) { setError(String(reason)); setLoading(false); } });
    return () => { live = false; };
  }, [version, attempt]);
  const tft = stored ? readTft(stored.tft) : null;
  const reload = () => setAttempt(n => n + 1);
  async function update(patch: Partial<TftOverlay>) {
    if (!stored || !tft || busy) return;
    const previous = stored;
    const next = { ...stored, tft: { ...tft, ...patch } };
    setStored(next);
    setBusy(true);
    setError("");
    try { setStored(await invoke<Stored>("set_overlay_settings", { settings: next })); }
    catch (reason) { setStored(previous); setError(String(reason)); }
    finally { setBusy(false); }
  }
  const locked = busy || !tft?.enabled;
  return <div className="tft-ov">
    <PageHeader leading={<><h1>Overlay</h1><HowItWorks /></>} />
    {tft && error && <Notice tone="error">{error}</Notice>}
    {!tft ? error && !loading
      ? <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>{error}</Notice>
      : <Skeleton label="Loading overlay settings" rows={4} height={72} /> : <div className="tft-ov-layout">
      <div className="tft-ov-settings">
        <section className="tft-ov-card">
          <Row title="In-game overlay" text="Needs Borderless or Windowed mode." checked={tft.enabled} disabled={busy} onChange={enabled => void update({ enabled })} />
        </section>
        <section className="tft-ov-card">
          <Row title="Next opponent marks" text="A plate beside each player TFT marks with swords." checked={tft.opponentMarks} disabled={locked} onChange={opponentMarks => void update({ opponentMarks })} />
        </section>
        <section className="tft-ov-card">
          <Row title="Shop marks" text="Mark units in your plan or pinned comp." checked={tft.shopMarks} disabled={locked} onChange={shopMarks => void update({ shopMarks })} />
          <Row title="Dim other units" text="Darken shop units outside the plan." checked={tft.shopVeil} disabled={locked || !tft.shopMarks} onChange={shopVeil => void update({ shopVeil })} />
        </section>
        <section className="tft-ov-card">
          <Row title="XP helper" text="See the cost to level up and your remaining gold." checked={tft.xpHelper} disabled={locked} onChange={xpHelper => void update({ xpHelper })} />
        </section>
        {import.meta.env.DEV && <section className="tft-ov-card">
          <Row title="Record TFT vision" text="Save local game HUD crops for replay. Keeps up to five games." checked={tft.visionRecording} disabled={busy} onChange={visionRecording => void update({ visionRecording })} />
        </section>}
      </div>
      <div className="tft-ov-stage-wrap">
        <TftOverlayScene tft={tft} />
      </div>
    </div>}
  </div>;
}
