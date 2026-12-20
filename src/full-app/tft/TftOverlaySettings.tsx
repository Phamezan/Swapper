import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useSettingsVersion } from "../../settingsEvents";
import { Picker, type PickOption } from "../Picker";
import { useRetryableSource } from "../../lib/retryReact";
import { PageHeader } from "../ui/PageHeader";
import { Notice, Skeleton } from "../ui/States";
import {
  FOLD_HOTKEYS, TFT_OPACITIES, TFT_SCALES, TFT_SOURCES,
  hotkeyCode, parseHotkey, readTft, type TftOverlay,
} from "./overlaySettings";
import "./tft-comps.css";
import "./tft-overlay.css";

const splash = (id: string) => `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/${id}/skins/base/images/${id}_splash_centered_0.jpg`;

type Stored = { tft?: unknown };

const MODULES = [
  { id: "shopMarks", title: "Shop marks", description: "Mark units in your plan or pinned comp.", custom: "veil" },
  { id: "xpHelper", title: "XP helper", description: "See the cost to level up and your remaining gold.", custom: null },
] as const;

type ModuleId = (typeof MODULES)[number]["id"];

function Icon({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const img = useRetryableSource([src]);
  if (!img.src) return <span className={`tft-ov-fallback ${className}`.trim()} aria-hidden>{alt.slice(0, 1)}</span>;
  return <img key={img.key} src={img.src} alt="" draggable={false} className={className} onError={img.onError} onLoad={img.onLoad} />;
}

function Field({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: PickOption[]; disabled: boolean; onChange: (value: string) => void;
}) {
  const current = options.find(option => option.value === value)?.label ?? label;
  return <Picker className="tft-ov-pick" hideLabel label={label} value={value} defaultValue={options[0]?.value} options={options} disabled={disabled} onChange={onChange}
    trigger={<><span className="tft-ov-k">{label}</span><b>{current}</b></>} />;
}

function Preview({ id, tft }: { id: ModuleId; tft: TftOverlay }) {
  if (id === "xpHelper") return <div className="tft-ov-xp">
    <div><Coin />28<span>to level</span></div>
    <div><Coin />52<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="var(--ui-text-3)" strokeWidth="2.4" strokeLinecap="round"><path d="m9 6 6 6-6 6" /></svg>24<span>left</span></div>
  </div>;
  return <div className="tft-ov-shop" data-veil={tft.shopVeil}>
    <Shop id="vayne" name="Vayne" cost="4g" marked />
    <Shop id="kaisa" name="Kai'Sa" cost="3g" />
    <Shop id="camille" name="Camille" cost="2g" marked />
  </div>;
}

function Coin() {
  return <svg width="14" height="14" viewBox="0 0 16 16" fill="var(--ui-gold)">
    <ellipse cx="8" cy="9.5" rx="6.5" ry="4" opacity=".55" />
    <ellipse cx="8" cy="7" rx="6.5" ry="4" />
  </svg>;
}

function Shop({ id, name, cost, marked = false }: { id: string; name: string; cost: string; marked?: boolean }) {
  return <div className={`tft-ov-shop-card${marked ? " is-marked" : ""}`}>
    <Icon src={splash(id)} alt={name} />
    {marked && <i aria-hidden>★</i>}
    <span>{name}<b>{cost}</b></span>
  </div>;
}

function Custom({ tft, disabled, onChange }: {
  tft: TftOverlay; disabled: boolean; onChange: (patch: Partial<TftOverlay>) => void;
}) {
  return <><p>Dim shop units outside the plan.</p><Switch aria-label="Shop veil" checked={tft.shopVeil} disabled={disabled} onCheckedChange={shopVeil => onChange({ shopVeil })} /></>;
}

const CHEAT_TIERS = ["Silver", "Gold", "Prismatic"];
const CHEAT_STAGES = [2, 3, 4, 5, 6].map(stage => ({ value: String(stage), label: stage === 6 ? "6+" : String(stage) }));
const CHEAT_ACTIONS = ["Roll", "Buy", "Lvl", "Sell"];

/** Dev only: fakes picking Cheat Code (the overlay rolls the stage's code with the real odds) and fakes shop actions. */
function CheatCodeTest({ disabled, onError }: { disabled: boolean; onError: (message: string) => void }) {
  const [stage, setStage] = useState("2");
  const send = (args: { tier?: number; stage?: number; action?: string }) =>
    void invoke("simulate_tft_cheat_code", args).catch(reason => onError(String(reason)));
  return <div className="tft-ov-controls tft-ov-test">
    <strong>Test Cheat Code</strong>
    <Field label="Stage" disabled={disabled} value={stage} options={CHEAT_STAGES} onChange={setStage} />
    {CHEAT_TIERS.map((name, tier) => <Button key={name} type="button" variant="outline" className="tft-button" disabled={disabled} onClick={() => send({ tier, stage: Number(stage) })}>{name}</Button>)}
    <span className="tft-ov-test-sep" aria-hidden />
    {CHEAT_ACTIONS.map(action => <Button key={action} type="button" variant="outline" className="tft-button" disabled={disabled} onClick={() => send({ action })}>{action}</Button>)}
    <Button type="button" variant="outline" className="tft-button" disabled={disabled} onClick={() => send({})}>Stop</Button>
  </div>;
}

export default function TftOverlaySettings() {
  const [stored, setStored] = useState<Stored | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<ModuleId | null>(null);
  const version = useSettingsVersion();
  useEffect(() => {
    let live = true;
    void invoke<Stored>("get_overlay_settings").then(value => { if (live) setStored(value); }).catch(reason => { if (live) setError(String(reason)); });
    return () => { live = false; };
  }, [version]);
  const tft = stored ? readTft(stored.tft) : null;
  async function update(patch: Partial<TftOverlay>, resetPosition = false) {
    if (!stored || !tft || busy) return;
    setBusy(true);
    setError("");
    try { setStored(await invoke<Stored>("set_overlay_settings", { settings: { ...stored, tft: { ...tft, ...patch } }, resetPosition })); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }
  const locked = busy || !tft?.enabled;
  return <div className="tft-ov">
    <PageHeader title="Overlay" />
    {error && <Notice tone="error">{error}</Notice>}
    {!tft ? <Skeleton label="Loading overlay settings" rows={4} height={72} /> : <>
      <div className="tft-ov-global">
        <div className="tft-ov-master">
          <div><strong>In-game overlay</strong><p>Needs Borderless or Windowed mode.</p></div>
          <Switch aria-label="In-game overlay" checked={tft.enabled} disabled={busy} onCheckedChange={enabled => void update({ enabled })} />
        </div>
        <div className="tft-ov-controls">
          <strong>Panel</strong>
          <Field label="Side" disabled={locked} value={tft.side} options={[{ value: "left", label: "Left" }, { value: "right", label: "Right" }]} onChange={side => void update({ side: side as TftOverlay["side"] }, true)} />
          <Field label="Scale" disabled={locked} value={String(tft.scale)} options={TFT_SCALES.map(scale => ({ value: String(scale), label: `${scale}%` }))} onChange={scale => void update({ scale: Number(scale) as TftOverlay["scale"] })} />
          <Field label="Opacity" disabled={locked} value={String(tft.opacity)} options={TFT_OPACITIES.map(opacity => ({ value: String(opacity), label: `${opacity}%` }))} onChange={opacity => void update({ opacity: Number(opacity) as TftOverlay["opacity"] })} />
          <Field label="Augment source" disabled={locked} value={tft.augmentSource} options={TFT_SOURCES.map(source => ({ value: source, label: source === "TFTAcademy" ? "TFT Academy" : source }))} onChange={value => void update({ augmentSource: value as TftOverlay["augmentSource"] })} />
          <Field label="Fold key" disabled={locked} value={hotkeyCode(tft.foldAlt, tft.foldKey)} options={FOLD_HOTKEYS} onChange={value => { const next = parseHotkey(value); void update({ foldAlt: next.alt, foldKey: next.key }); }} />
          <span className="tft-ov-fold">Start folded <Switch aria-label="Start folded" checked={tft.startCollapsed} disabled={locked} onCheckedChange={startCollapsed => void update({ startCollapsed })} /></span>
        </div>
        <div className="tft-ov-master">
          <div><strong>Next opponent marks</strong><p>A plate beside each player TFT marks with swords.</p></div>
          <Switch aria-label="Next opponent marks" checked={tft.opponentMarks} disabled={locked} onCheckedChange={opponentMarks => void update({ opponentMarks })} />
        </div>
        {import.meta.env.DEV && <div className="tft-ov-master">
          <div><strong>Record TFT vision</strong><p>Save local game HUD crops for replay. Keeps up to five games.</p></div>
          <Switch aria-label="Record TFT vision" checked={tft.visionRecording} disabled={busy} onCheckedChange={visionRecording => void update({ visionRecording })} />
        </div>}
        {import.meta.env.DEV && <CheatCodeTest disabled={locked} onError={setError} />}
      </div>
      <div className="tft-ov-grid">{MODULES.map(module => {
        const on = tft[module.id];
        return <article className="tft-ov-card" key={module.id}>
          <div className="tft-ov-preview" aria-hidden><Preview id={module.id} tft={tft} /></div>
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
    </>}
  </div>;
}
