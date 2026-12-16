/** Client mirror of `TftSettings` in src-tauri/src/overlay/mod.rs. Missing or bad fields fall back so an old settings file still opens. */

export const TFT_SCALES = [80, 100, 125, 150] as const;
export const TFT_OPACITIES = [60, 75, 85, 100] as const;
export const TFT_SOURCES = ["TFTAcademy", "MetaTFT", "TFT Handbook", "Experimental"] as const;

export type TftSource = (typeof TFT_SOURCES)[number];
export type TftSide = "left" | "right";

export type TftOverlay = {
  enabled: boolean;
  side: TftSide;
  scale: (typeof TFT_SCALES)[number];
  opacity: (typeof TFT_OPACITIES)[number];
  foldKey: number;
  foldAlt: boolean;
  startCollapsed: boolean;
  teamPlanner: boolean;
  plannerKey: number;
  plannerAlt: boolean;
  pinnedComp: boolean;
  augmentTiers: boolean;
  augmentSource: TftSource;
  itemTiers: boolean;
  stageTips: boolean;
  shopMarks: boolean;
  shopVeil: boolean;
  xpHelper: boolean;
  opponentMarks: boolean;
  visionRecording: boolean;
};

export const TFT_OVERLAY_DEFAULT: TftOverlay = {
  enabled: false,
  side: "left",
  scale: 100,
  opacity: 100,
  foldKey: 192,
  foldAlt: true,
  startCollapsed: false,
  teamPlanner: true,
  plannerKey: 49,
  plannerAlt: true,
  pinnedComp: true,
  augmentTiers: true,
  augmentSource: "TFTAcademy",
  itemTiers: true,
  stageTips: true,
  shopMarks: true,
  shopVeil: false,
  xpHelper: true,
  opponentMarks: true,
  visionRecording: import.meta.env?.DEV ?? false,
};

const FOLD_KEYS = new Set([9, 192, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);
const PLANNER_KEYS = new Set([49, 50, 51, 52, 53, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

function keyOf(value: unknown, allowed: Set<number>, fallback: number) {
  return typeof value === "number" && allowed.has(value) ? value : fallback;
}

export function readTft(raw: unknown): TftOverlay {
  const value = raw && typeof raw === "object" ? raw as Partial<TftOverlay> : {};
  const scale = TFT_SCALES.includes(value.scale as TftOverlay["scale"]) ? value.scale as TftOverlay["scale"] : TFT_OVERLAY_DEFAULT.scale;
  const opacity = TFT_OPACITIES.includes(value.opacity as TftOverlay["opacity"]) ? value.opacity as TftOverlay["opacity"] : TFT_OVERLAY_DEFAULT.opacity;
  return {
    enabled: value.enabled ?? TFT_OVERLAY_DEFAULT.enabled,
    side: oneOf(value.side, ["left", "right"] as const, TFT_OVERLAY_DEFAULT.side),
    scale,
    opacity,
    foldKey: keyOf(value.foldKey, FOLD_KEYS, TFT_OVERLAY_DEFAULT.foldKey),
    foldAlt: value.foldAlt ?? TFT_OVERLAY_DEFAULT.foldAlt,
    startCollapsed: value.startCollapsed ?? TFT_OVERLAY_DEFAULT.startCollapsed,
    teamPlanner: value.teamPlanner ?? TFT_OVERLAY_DEFAULT.teamPlanner,
    plannerKey: keyOf(value.plannerKey, PLANNER_KEYS, TFT_OVERLAY_DEFAULT.plannerKey),
    plannerAlt: value.plannerAlt ?? TFT_OVERLAY_DEFAULT.plannerAlt,
    pinnedComp: value.pinnedComp ?? TFT_OVERLAY_DEFAULT.pinnedComp,
    augmentTiers: value.augmentTiers ?? TFT_OVERLAY_DEFAULT.augmentTiers,
    augmentSource: oneOf(value.augmentSource, TFT_SOURCES, TFT_OVERLAY_DEFAULT.augmentSource),
    itemTiers: value.itemTiers ?? TFT_OVERLAY_DEFAULT.itemTiers,
    stageTips: value.stageTips ?? TFT_OVERLAY_DEFAULT.stageTips,
    shopMarks: value.shopMarks ?? TFT_OVERLAY_DEFAULT.shopMarks,
    shopVeil: value.shopVeil ?? TFT_OVERLAY_DEFAULT.shopVeil,
    xpHelper: value.xpHelper ?? TFT_OVERLAY_DEFAULT.xpHelper,
    opponentMarks: value.opponentMarks ?? TFT_OVERLAY_DEFAULT.opponentMarks,
    visionRecording: typeof value.visionRecording === "boolean" ? value.visionRecording : TFT_OVERLAY_DEFAULT.visionRecording,
  };
}

export function hotkeyCode(alt: boolean, key: number) {
  return `${alt ? "alt+" : ""}${key}`;
}

export function parseHotkey(value: string) {
  const alt = value.startsWith("alt+");
  return { alt, key: Number(alt ? value.slice(4) : value) };
}

export function keyName(key: number) {
  if (key === 192) return "`";
  if (key === 9) return "Tab";
  if (key >= 112 && key <= 123) return `F${key - 111}`;
  if (key >= 48 && key <= 57) return String(key - 48);
  return String(key);
}

export function hotkeyLabel(alt: boolean, key: number) {
  const name = keyName(key);
  return alt ? `Alt + ${name}` : name;
}

export function hotkeyOptions(keys: number[]) {
  return keys.map(key => ({ value: hotkeyCode(true, key), label: hotkeyLabel(true, key) }));
}

export const FOLD_HOTKEYS = hotkeyOptions([192, 9, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);
export const PLANNER_HOTKEYS = hotkeyOptions([49, 50, 51, 52, 53, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);
