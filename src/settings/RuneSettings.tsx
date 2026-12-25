import { useState } from "react";
import { Info } from "@/components/icons/lucide";
import { Switch } from "@/components/ui/switch";
import { Picker } from "../full-app/Picker";
import { TIER_OPTIONS } from "../runes/types";


type Props = {
  autoApply: boolean;
  onAutoApplyChange: (enabled: boolean) => void;
  applySpells: boolean;
  onApplySpellsChange: (enabled: boolean) => void;
  importItems: boolean;
  onImportItemsChange: (enabled: boolean) => void;
  runeTier: string;
  busy: boolean;
  onRuneTierChange: (tier: string) => void;
};

export function RuneSettings({
  autoApply,
  onAutoApplyChange,
  applySpells,
  onApplySpellsChange,
  importItems,
  onImportItemsChange,
  runeTier,
  busy,
  onRuneTierChange,
}: Props) {
  const [openInfo, setOpenInfo] = useState<string | null>(null);
  const toggle = (key: string) => setOpenInfo(openInfo === key ? null : key);

  return (
    <>
      {[
        { key: "runes", id: "auto-runes-switch", label: "Auto-apply recommended runes", about: "About Auto-apply recommended runes",
          help: "Applies the recommended rune page when you lock in. Off by default.", checked: autoApply, change: onAutoApplyChange },
        { key: "spells", id: "spells-switch", label: "Apply spells with runes", about: "About Apply summoner spells with runes",
          help: "Sets recommended summoner spells with a preset or pro build, even with auto-apply off. Flash keeps your key.", checked: applySpells, change: onApplySpellsChange },
        { key: "items", id: "items-switch", label: "Import item build", about: "About Import item build",
          help: "Adds the preset's items to the League shop with runes, even with auto-apply off. Only one Swapper set is kept and removed after the game; your sets are never touched.", checked: importItems, change: onImportItemsChange },
      ].map(({ key, id, label, about, help, checked, change }) => (
        <div key={key} className="setting-row">
          <div className="setting-copy">
            <label htmlFor={id}>{label}</label>
            <button className="info-button" aria-label={about} aria-expanded={openInfo === key} onClick={() => toggle(key)}><Info size={13} /></button>
            {openInfo === key && <p>{help}</p>}
          </div>
          <Switch id={id} checked={checked} disabled={busy} onCheckedChange={change} aria-label={label} />
        </div>
      ))}

      <div className="setting-row">
        <div className="setting-copy">
          <label>Use builds from</label>
          <button className="info-button" aria-label="About the rune rank filter" aria-expanded={openInfo === "tier"} onClick={() => toggle("tier")}><Info size={13} /></button>
          {openInfo === "tier" && <p>Stats for this rank bracket from op.gg. Narrower brackets have fewer games.</p>}
        </div>
        <Picker label="Use builds from" value={runeTier} disabled={busy} onChange={onRuneTierChange} options={TIER_OPTIONS} />
      </div>
    </>
  );
}
