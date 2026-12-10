import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { useSettingsVersion } from "../../settingsEvents";
import { Picker, type PickOption } from "../Picker";
import { PageHeader } from "../ui/PageHeader";
import { Skeleton } from "../ui/States";
import {
  FOLD_HOTKEYS, PLANNER_HOTKEYS, TFT_OPACITIES, TFT_SCALES, TFT_SOURCES,
  hotkeyCode, hotkeyLabel, parseHotkey, readTft, type TftOverlay,
} from "./overlaySettings";
import "./tft-comps.css";
import "./tft-overlay.css";

const CDN = "https://assets.tftacademy.com";
const champ = (id: string) => `${CDN}/champions/champion_icons/${id}.webp`;
const item = (id: string) => `${CDN}/items/${id}.webp`;
const augment = (id: string) => `${CDN}/augments/${id}.webp`;
const trait = (id: string) => `${CDN}/traits/${id}.webp`;

type Stored = { tft?: unknown };

const MODULES = [
  { id: "teamPlanner", title: "Team planner", description: "Hex board with best items and every Set 19 unit.", custom: "hotkey" },
  { id: "pinnedComp", title: "Pinned comp", description: "Early and final board of the comp you pinned.", custom: null },
  { id: "augmentTiers", title: "Augment tiers", description: "A tier letter under each augment choice.", custom: "source" },
  { id: "itemTiers", title: "Item & armory tiers", description: "Recipe list, plus tier letters on armories and anvils.", custom: null },
  { id: "stageTips", title: "Stage tips", description: "Level and roll reminders for your pinned comp.", custom: null },
  { id: "shopMarks", title: "Shop marks", description: "Marks shop units from Team planner or your pinned comp.", custom: "veil" },
] as const;

type ModuleId = (typeof MODULES)[number]["id"];

function Icon({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className={`tft-ov-fallback ${className}`.trim()} aria-hidden>{alt.slice(0, 1)}</span>;
  return <img src={src} alt="" draggable={false} className={className} onError={() => setFailed(true)} />;
}

function Unit({ id, cost, items = [] }: { id: string; cost: number; items?: string[] }) {
  return <span className="tft-unit" data-cost={cost}>
    <span className="tft-unit-frame"><span className="tft-art"><Icon src={champ(id)} alt={id} /></span></span>
    {items.length > 0 && <span className="tft-unit-items">{items.map(name => <span className="tft-art" key={name}><Icon src={item(name)} alt={name} /></span>)}</span>}
  </span>;
}

function Prismatic({ children }: { children: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const token = getComputedStyle(document.documentElement).getPropertyValue("--ui-prismatic").trim();
    const node = ref.current;
    if (!node || !token) return;
    node.style.backgroundImage = token;
    node.style.backgroundClip = "text";
    node.style.setProperty("-webkit-background-clip", "text");
    node.style.setProperty("-webkit-text-fill-color", "transparent");
  }, []);
  return <span ref={ref}>{children}</span>;
}

function Field({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: PickOption[]; disabled: boolean; onChange: (value: string) => void;
}) {
  const current = options.find(option => option.value === value)?.label ?? label;
  return <Picker className="tft-ov-pick" hideLabel label={label} value={value} options={options} disabled={disabled} onChange={onChange}
    trigger={<><span className="tft-ov-k">{label}</span><b>{current}</b></>} />;
}

function Preview({ id, tft }: { id: ModuleId; tft: TftOverlay }) {
  if (id === "teamPlanner") return <div className="tft-ov-glass">
    <header>Team planner <kbd>{hotkeyLabel(tft.plannerAlt, tft.plannerKey)}</kbd><span style={{ marginLeft: "auto" }}>Front row</span></header>
    <div className="tft-ov-units">
      <Unit id="DA_Pyke19" cost={5} />
      <Unit id="DA_Vayne19" cost={4} items={["DA_GuinsoosRageblade", "DA_InfinityEdge", "DA_LastWhisper"]} />
      <Unit id="DA_Graves19" cost={4} />
      <Unit id="DA_Zac19" cost={4} />
    </div>
    <div className="tft-ov-traits">
      <b><Icon src={trait("DA_Jazz19")} alt="Jazz" />3 Jazz</b>
      <b><Icon src={trait("DA_KDA19")} alt="K/DA" />2 K/DA</b>
    </div>
  </div>;
  if (id === "pinnedComp") return <div className="tft-ov-glass">
    <header>Vayne Graves <span style={{ marginLeft: "auto" }}>Pinned · TFT Academy</span></header>
    <div className="tft-ov-line"><em>Early · Lv 6</em><Unit id="DA_Lux19" cost={2} /><Unit id="DA_Elise19" cost={2} /><Unit id="DA_Annie19" cost={2} /><Unit id="DA_Ekko19" cost={3} /></div>
    <div className="tft-ov-line"><em>Final · Lv 8</em><Unit id="DA_Pyke19" cost={5} /><Unit id="DA_Vayne19" cost={4} /><Unit id="DA_Graves19" cost={4} /><Unit id="DA_Zac19" cost={4} /></div>
  </div>;
  if (id === "augmentTiers") return <div className="tft-ov-augs">
    <Augment src={augment("DA_GlassCannon_Gold")} name="Glass Cannon II" tier="S" />
    <Augment src={augment("DA_Staffsmith")} name="Staffsmith" tier="A" />
    <Augment src={augment("DA_Olaf19_HeroAugment")} name="Axe Crescendo" tier="B" prismatic />
  </div>;
  if (id === "itemTiers") return <div className="tft-ov-glass">
    <Recipe parts={["DA_Component_BFSword", "DA_Component_SparringGloves"]} result="DA_InfinityEdge" name="Infinity Edge" />
    <Recipe parts={["DA_Component_RecurveBow", "DA_Component_NeedlesslyLargeRod"]} result="DA_GuinsoosRageblade" name="Guinsoo's Rageblade" />
    <Recipe parts={["DA_Component_BFSword", "DA_Component_NegatronCloak"]} result="DA_Bloodthirster" name="Bloodthirster" />
  </div>;
  if (id === "stageTips") return <div className="tft-ov-stage">
    <b>Stage 4-1</b>
    <div className="tft-ov-tip"><strong>Level to 8</strong><p>Roll at level 8 for Vayne and Graves.</p></div>
  </div>;
  return <div className="tft-ov-shop">
    <Shop id="DA_Vayne19" name="Vayne" cost="4g" marked />
    <Shop id="DA_Graves19" name="Graves" cost="4g" marked />
    <Shop id="DA_Lux19" name="Lux" cost="2g" />
  </div>;
}

function Augment({ src, name, tier, prismatic = false }: { src: string; name: string; tier: string; prismatic?: boolean }) {
  return <div className="tft-ov-aug">
    <i><Icon src={src} alt={name} />{prismatic ? <Prismatic>{name}</Prismatic> : name}</i>
    <span className="tft-ov-tier" data-tier={tier}>{tier}</span>
  </div>;
}

function Recipe({ parts, result, name }: { parts: string[]; result: string; name: string }) {
  return <div className="tft-ov-recipe">
    <Icon src={item(parts[0])} alt={parts[0]} />+<Icon src={item(parts[1])} alt={parts[1]} />=
    <Icon className="is-result" src={item(result)} alt={name} /><strong>{name}</strong>
  </div>;
}

function Shop({ id, name, cost, marked = false }: { id: string; name: string; cost: string; marked?: boolean }) {
  return <div className={`tft-ov-shop-card${marked ? " is-marked" : ""}`}>
    <Icon src={champ(id)} alt={name} />
    {marked && <i aria-hidden>★</i>}
    <span>{name}<b>{cost}</b></span>
  </div>;
}

function Custom({ kind, tft, disabled, onChange }: {
  kind: "hotkey" | "source" | "veil"; tft: TftOverlay; disabled: boolean; onChange: (patch: Partial<TftOverlay>) => void;
}) {
  if (kind === "hotkey") return <Field label="Hotkey" disabled={disabled} value={hotkeyCode(tft.plannerAlt, tft.plannerKey)} options={PLANNER_HOTKEYS}
    onChange={value => { const next = parseHotkey(value); onChange({ plannerAlt: next.alt, plannerKey: next.key }); }} />;
  if (kind === "source") return <Field label="Source" disabled={disabled} value={tft.augmentSource} options={TFT_SOURCES.map(source => ({ value: source, label: source === "TFTAcademy" ? "TFT Academy" : "MetaTFT" }))}
    onChange={value => onChange({ augmentSource: value as TftOverlay["augmentSource"] })} />;
  return <><p>Dim shop units outside the plan.</p><Switch aria-label="Shop veil" checked={tft.shopVeil} disabled={disabled} onCheckedChange={shopVeil => onChange({ shopVeil })} /></>;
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
  async function update(patch: Partial<TftOverlay>) {
    if (!stored || !tft || busy) return;
    setBusy(true);
    setError("");
    try { setStored(await invoke<Stored>("set_overlay_settings", { settings: { ...stored, tft: { ...tft, ...patch } } })); }
    catch (reason) { setError(String(reason)); }
    finally { setBusy(false); }
  }
  const locked = busy || !tft?.enabled;
  return <div className="tft-ov">
    <PageHeader title="Overlay" />
    {error && <p role="alert">{error}</p>}
    {!tft ? <Skeleton label="Loading overlay settings" rows={4} height={72} /> : <>
      <div className="tft-ov-global">
        <div className="tft-ov-master">
          <div><strong>In-game overlay</strong><p>Needs Borderless or Windowed mode.</p></div>
          <Switch aria-label="In-game overlay" checked={tft.enabled} disabled={busy} onCheckedChange={enabled => void update({ enabled })} />
        </div>
        <Separator orientation="vertical" className="tft-ov-sep" decorative />
        <div className="tft-ov-controls">
          <Field label="Side" disabled={locked} value={tft.side} options={[{ value: "left", label: "Left" }, { value: "right", label: "Right" }]} onChange={side => void update({ side: side as TftOverlay["side"] })} />
          <Field label="Scale" disabled={locked} value={String(tft.scale)} options={TFT_SCALES.map(scale => ({ value: String(scale), label: `${scale}%` }))} onChange={scale => void update({ scale: Number(scale) as TftOverlay["scale"] })} />
          <Field label="Opacity" disabled={locked} value={String(tft.opacity)} options={TFT_OPACITIES.map(opacity => ({ value: String(opacity), label: `${opacity}%` }))} onChange={opacity => void update({ opacity: Number(opacity) as TftOverlay["opacity"] })} />
          <Field label="Fold" disabled={locked} value={hotkeyCode(tft.foldAlt, tft.foldKey)} options={FOLD_HOTKEYS} onChange={value => { const next = parseHotkey(value); void update({ foldAlt: next.alt, foldKey: next.key }); }} />
          <span className="tft-ov-fold">Start collapsed <Switch aria-label="Start collapsed" checked={tft.startCollapsed} disabled={locked} onCheckedChange={startCollapsed => void update({ startCollapsed })} /></span>
        </div>
      </div>
      <div className="tft-ov-grid">{MODULES.map(module => {
        const on = tft[module.id];
        return <article className="tft-ov-card" key={module.id}>
          <div className="tft-ov-preview" aria-hidden><Preview id={module.id} tft={tft} /><small>Preview</small></div>
          <div className="tft-ov-body">
            <div className="tft-ov-head"><h3>{module.title}</h3>
              <Switch aria-label={module.title} checked={on} disabled={locked} onCheckedChange={value => void update({ [module.id]: value })} />
            </div>
            <p>{module.description}</p>
            {module.custom && <div className="tft-ov-foot">
              <Button type="button" className="fa-secondary tft-button" aria-expanded={open === module.id} aria-controls={`${module.id}-custom`} disabled={locked || !on} onClick={() => setOpen(current => current === module.id ? null : module.id)}>Customize</Button>
              {open === module.id && <div className="tft-ov-custom" id={`${module.id}-custom`}><Custom kind={module.custom} tft={tft} disabled={locked || !on} onChange={patch => void update(patch)} /></div>}
            </div>}
          </div>
        </article>;
      })}</div>
    </>}
  </div>;
}
