import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useSettingsVersion } from "../../settingsEvents";
import { Picker, type PickOption } from "../Picker";
import { PageHeader } from "../ui/PageHeader";
import { Notice, Skeleton } from "../ui/States";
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
const splash = (id: string) => `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/assets/characters/${id}/skins/base/images/${id}_splash_centered_0.jpg`;

type Stored = { tft?: unknown };

const MODULES = [
  { id: "teamPlanner", title: "Team planner", description: "Build a team or edit your pinned board. Click a unit to target 3★.", custom: "hotkey" },
  { id: "pinnedComp", title: "Comps", description: "Browse four sources and pin a team to the planner.", custom: null },
  { id: "augmentTiers", title: "Augment tiers", description: "Choose your default source. Switch sources in the panel.", custom: "source" },
  { id: "itemTiers", title: "Items", description: "Check recipes and item tiers, including four-item anvil choices.", custom: null },
  { id: "stageTips", title: "Planner guide", description: "Show early teams, item priority, augments and stage tips when available.", custom: null },
  { id: "shopMarks", title: "Shop marks", description: "Mark units in your plan or pinned comp.", custom: "veil" },
  { id: "xpHelper", title: "XP helper", description: "See the cost to level up and your remaining gold.", custom: null },
] as const;

type ModuleId = (typeof MODULES)[number]["id"];

function Icon({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <span className={`tft-ov-fallback ${className}`.trim()} aria-hidden>{alt.slice(0, 1)}</span>;
  return <img src={src} alt="" draggable={false} className={className} onError={() => setFailed(true)} />;
}

function Unit({ id, cost, items = [], twoStar }: { id: string; cost: number; items?: string[]; twoStar?: boolean }) {
  return <span className="tft-unit" data-cost={cost}>
    <span className="tft-unit-frame"><span className="tft-art"><Icon src={champ(id)} alt={id} /></span></span>
    {twoStar && <span className="tft-ov-stars">★★</span>}
    {items.length > 0 && <span className="tft-unit-items">{items.map(name => <span className="tft-art" key={name}><Icon src={item(name)} alt={name} /></span>)}</span>}
  </span>;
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
      <Unit id="DA_Vayne19" cost={4} twoStar items={["DA_InfinityEdge", "DA_GuinsoosRageblade", "DA_LastWhisper"]} />
      <Unit id="DA_Locke19" cost={4} twoStar />
      <Unit id="DA_Swain19" cost={3} twoStar />
      <Unit id="DA_Camille19" cost={2} twoStar />
    </div>
    <div className="tft-ov-traits">
      <b><Icon src={trait("DA_DemonVision19")} alt="Rock" />7 Rock</b>
      <b><Icon src={trait("DA_Trickshot19")} alt="Trickshot" />3 Trickshot</b>
    </div>
  </div>;
  if (id === "pinnedComp") return <div className="tft-ov-glass tft-ov-pinned">
    <header>Rock Vayne <span style={{ marginLeft: "auto" }}>Pinned · TFTAcademy</span></header>
    <div className="tft-ov-line"><em>Early · Lv 6</em><Unit id="DA_Swain19" cost={3} /><Unit id="DA_Camille19" cost={2} /><Unit id="DA_Varus19" cost={1} /><Unit id="DA_Olaf19" cost={1} /><Unit id="DA_Draven19" cost={3} /></div>
    <div className="tft-ov-line"><em>Final · Lv 9</em><Unit id="DA_Pyke19" cost={5} /><Unit id="DA_Vayne19" cost={4} twoStar /><Unit id="DA_Locke19" cost={4} twoStar /><Unit id="DA_Swain19" cost={3} twoStar /><Unit id="DA_Draven19" cost={3} twoStar /><Unit id="DA_Kaisa19" cost={3} /></div>
  </div>;
  if (id === "augmentTiers") return <div className="tft-ov-augs">
    <Augment src={augment("DA_SmallGrabBag")} name="Small Grab Bag" tier="S" />
    <Augment src={augment("DA_SwordSmith1")} name="Swordsmith" tier="A" />
    <Augment src={augment("DA_Olaf19_HeroAugment")} name="Axe Crescendo" tier="B" prismatic />
  </div>;
  if (id === "itemTiers") return <div className="tft-ov-glass">
    <Recipe parts={["DA_Component_BFSword", "DA_Component_SparringGloves"]} result="DA_InfinityEdge" name="Infinity Edge" />
    <Recipe parts={["DA_Component_RecurveBow", "DA_Component_NeedlesslyLargeRod"]} result="DA_GuinsoosRageblade" name="Guinsoo's Rageblade" />
    <Recipe parts={["DA_Component_BFSword", "DA_Component_NegatronCloak"]} result="DA_Bloodthirster" name="Bloodthirster" />
  </div>;
  if (id === "stageTips") return <div className="tft-ov-stage">
    <b>Stage 4-1</b>
    <div className="tft-ov-tip"><strong>Level to 8</strong><p>Roll down until Vayne is 2★.</p></div>
  </div>;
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

function Augment({ src, name, tier, prismatic = false }: { src: string; name: string; tier: string; prismatic?: boolean }) {
  return <div className="tft-ov-aug">
    <i><Icon src={src} alt={name} /><span className={prismatic ? "ui-tier-prismatic" : undefined}>{name}</span></i>
    <span className="tft-ov-tier" data-tier={tier}>{tier}</span>
  </div>;
}

function Recipe({ parts, result, name }: { parts: string[]; result: string; name: string }) {
  return <div className="tft-ov-recipe">
    <Icon src={item(parts[0])} alt={parts[0]} />+<Icon src={item(parts[1])} alt={parts[1]} />=
    <Icon className="is-result" src={item(result)} alt={name} /><strong>{name}</strong>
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

function Custom({ kind, tft, disabled, onChange }: {
  kind: "hotkey" | "source" | "veil"; tft: TftOverlay; disabled: boolean; onChange: (patch: Partial<TftOverlay>) => void;
}) {
  if (kind === "hotkey") return <Field label="Hotkey" disabled={disabled} value={hotkeyCode(tft.plannerAlt, tft.plannerKey)} options={PLANNER_HOTKEYS}
    onChange={value => { const next = parseHotkey(value); onChange({ plannerAlt: next.alt, plannerKey: next.key }); }} />;
  if (kind === "source") return <Field label="Source" disabled={disabled} value={tft.augmentSource} options={TFT_SOURCES.map(source => ({ value: source, label: source === "TFTAcademy" ? "TFT Academy" : source }))}
    onChange={value => onChange({ augmentSource: value as TftOverlay["augmentSource"] })} />;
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
    {CHEAT_TIERS.map((name, tier) => <Button key={name} type="button" className="fa-secondary tft-button" disabled={disabled} onClick={() => send({ tier, stage: Number(stage) })}>{name}</Button>)}
    <span className="tft-ov-test-sep" aria-hidden />
    {CHEAT_ACTIONS.map(action => <Button key={action} type="button" className="fa-secondary tft-button" disabled={disabled} onClick={() => send({ action })}>{action}</Button>)}
    <Button type="button" className="fa-secondary tft-button" disabled={disabled} onClick={() => send({})}>Stop</Button>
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
          <Field label="Fold key" disabled={locked} value={hotkeyCode(tft.foldAlt, tft.foldKey)} options={FOLD_HOTKEYS} onChange={value => { const next = parseHotkey(value); void update({ foldAlt: next.alt, foldKey: next.key }); }} />
          <span className="tft-ov-fold">Start folded <Switch aria-label="Start folded" checked={tft.startCollapsed} disabled={locked} onCheckedChange={startCollapsed => void update({ startCollapsed })} /></span>
        </div>
        <div className="tft-ov-master">
          <div><strong>Next opponent marks</strong><p>A plate beside each player TFT marks with swords.</p></div>
          <Switch aria-label="Next opponent marks" checked={tft.opponentMarks} disabled={locked} onCheckedChange={opponentMarks => void update({ opponentMarks })} />
        </div>
        <div className="tft-ov-master">
          <div><strong>Record TFT vision</strong><p>Save local game HUD crops for replay. Keeps up to five games.</p></div>
          <Switch aria-label="Record TFT vision" checked={tft.visionRecording} disabled={busy} onCheckedChange={visionRecording => void update({ visionRecording })} />
        </div>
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
              <Button type="button" className="fa-secondary tft-button" aria-expanded={open === module.id} aria-controls={`${module.id}-custom`} disabled={locked || !on} onClick={() => setOpen(current => current === module.id ? null : module.id)}>Customize</Button>
              {open === module.id && <div className="tft-ov-custom" id={`${module.id}-custom`}><Custom kind={module.custom} tft={tft} disabled={locked || !on} onChange={patch => void update(patch)} /></div>}
            </div>}
          </div>
        </article>;
      })}</div>
    </>}
  </div>;
}
