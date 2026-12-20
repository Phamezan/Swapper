import { useSettingsVersion } from "../settingsEvents";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Switch } from "@/components/ui/switch";
import { Picker } from "../full-app/Picker";

const HOTKEY_OPTIONS = [[9, "Tab"], [16, "Shift"], [17, "Ctrl"], [18, "Alt"], ...Array.from({ length: 12 }, (_, i) => [112 + i, `F${i + 1}`])].map(([value, label]) => ({ value: String(value), label: String(label) }));

type Settings = {
  enabled: boolean;
  gold: boolean;
  objectives: boolean;
  skills: boolean;
  goldHotkey: number;
};

export function OverlaySettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const settingsVersion = useSettingsVersion();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let mounted = true;
    invoke<Settings>("get_overlay_settings").then(
      value => { if (mounted) setSettings(value); },
      reason => { if (mounted) setError(String(reason)); },
    );
    return () => { mounted = false; };
  }, [settingsVersion]);

  async function update(change: Partial<Settings>) {
    if (!settings || busy) return;
    setBusy(true);
    setError(null);
    try {
      setSettings(await invoke<Settings>("set_overlay_settings", { settings: { ...settings, ...change } }));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p role="alert">{error}</p>}
    {!settings && !error && <p role="status">Loading overlay settings…</p>}
    {settings && <>
      {([
        ["enabled", "In-game overlay"],
        ["gold", "Gold difference"],
        ["objectives", "Objective timers"],
        ["skills", "Skill level-up"],
      ] as const).map(([key, label]) => <div className="setting-row" key={key}>
        <div className="setting-copy"><label htmlFor={`overlay-${key}`}>{label}</label></div>
        <Switch id={`overlay-${key}`} checked={settings[key]} disabled={busy || (key !== "enabled" && !settings.enabled)} onCheckedChange={value => void update({ [key]: value })} />
      </div>)}
      <div className="setting-row">
        <div className="setting-copy"><label>Hold to show gold</label></div>
        <Picker label="Overlay hotkey" ariaLabel="Hold to show gold" value={String(settings.goldHotkey)} disabled={busy || !settings.enabled || !settings.gold} onChange={value => void update({ goldHotkey: Number(value) })} options={HOTKEY_OPTIONS} />
      </div>
      <p>Needs Borderless or Windowed mode. Exclusive Fullscreen is unsupported.</p>
      <p>Gold estimates held items only, not unspent gold or consumed or sold items. Skill hints need a cached build for your champion, role and rank: open a build in draft first. Champions with unusual ability ranks are omitted.</p>
    </>}
  </>;
}
