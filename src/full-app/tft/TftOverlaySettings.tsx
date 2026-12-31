import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useSettingsVersion } from "../../settingsEvents";
import { PageHeader } from "../ui/PageHeader";
import { Notice, Skeleton } from "../ui/States";
import TftOverlayScene from "./TftOverlayScene";
import { readTft, type TftOverlay } from "./overlaySettings";
import "./tft-comps.css";
import "./tft-overlay.css";

type Stored = { tft?: unknown };

const MODULES = [
  { id: "shopMarks", title: "Shop marks", description: "Mark units in your plan or pinned comp.", custom: "veil" },
  { id: "xpHelper", title: "XP helper", description: "See the cost to level up and your remaining gold.", custom: null },
] as const;

type ModuleId = (typeof MODULES)[number]["id"];

function Custom({ tft, disabled, onChange }: {
  tft: TftOverlay; disabled: boolean; onChange: (patch: Partial<TftOverlay>) => void;
}) {
  return <><p>Dim shop units outside the plan.</p><Switch aria-label="Shop veil" checked={tft.shopVeil} disabled={disabled} onCheckedChange={shopVeil => onChange({ shopVeil })} /></>;
}

export default function TftOverlaySettings() {
  const [stored, setStored] = useState<Stored | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ModuleId | null>(null);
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
    <PageHeader title="Overlay" />
    {tft && error && <Notice tone="error">{error}</Notice>}
    {!tft ? error && !loading
      ? <Notice tone="error" action={<Button type="button" variant="outline" className="tft-button" onClick={reload}>Retry</Button>}>{error}</Notice>
      : <Skeleton label="Loading overlay settings" rows={4} height={72} /> : <div className="tft-ov-layout">
      <div className="tft-ov-settings">
        <div className="tft-ov-global">
          <div className="tft-ov-master">
            <div><strong>In-game overlay</strong><p>Needs Borderless or Windowed mode.</p></div>
            <Switch aria-label="In-game overlay" checked={tft.enabled} disabled={busy} onCheckedChange={enabled => void update({ enabled })} />
          </div>
          <div className="tft-ov-master">
            <div><strong>Next opponent marks</strong><p>A plate beside each player TFT marks with swords.</p></div>
            <Switch aria-label="Next opponent marks" checked={tft.opponentMarks} disabled={locked} onCheckedChange={opponentMarks => void update({ opponentMarks })} />
          </div>
          {import.meta.env.DEV && <div className="tft-ov-master">
            <div><strong>Record TFT vision</strong><p>Save local game HUD crops for replay. Keeps up to five games.</p></div>
            <Switch aria-label="Record TFT vision" checked={tft.visionRecording} disabled={busy} onCheckedChange={visionRecording => void update({ visionRecording })} />
          </div>}
        </div>
        <div className="tft-ov-grid">{MODULES.map(module => {
          const on = tft[module.id];
          return <article className="tft-ov-card" key={module.id}>
            <div className="tft-ov-body">
              <div className="tft-ov-head"><h3>{module.title}</h3>
                <Switch aria-label={module.title} checked={on} disabled={locked} onCheckedChange={value => void update({ [module.id]: value })} />
              </div>
              <p>{module.description}</p>
              {module.custom && <div className="tft-ov-foot">
                <Button type="button" variant="outline" className="tft-button" aria-expanded={open === module.id} aria-controls={`${module.id}-custom`} disabled={locked || !on} onClick={() => setOpen(current => current === module.id ? null : module.id)}>Customize</Button>
                {open === module.id && <div className="tft-ov-custom" id={`${module.id}-custom`}><Custom tft={tft} disabled={locked || !on} onChange={patch => void update(patch)} /></div>}
              </div>}
            </div>
          </article>;
        })}</div>
      </div>
      <div className="tft-ov-stage-wrap">
        <TftOverlayScene tft={tft} />
      </div>
    </div>}
  </div>;
}
