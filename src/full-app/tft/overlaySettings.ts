/** Client mirror of `TftSettings` in src-tauri/src/overlay/mod.rs. Missing or bad fields fall back so an old settings file still opens. */

export const TFT_SCALES = [80, 100, 125, 150] as const;
export const TFT_OPACITIES = [60, 75, 85, 100] as const;
/** Mirrored by `TftSource` in src-tauri/src/overlay/mod.rs. Experimental is only a comp source, not an overlay augment source. */
export const TFT_SOURCES = ["TFTAcademy", "MetaTFT", "TFT Handbook"] as const;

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
  augmentSource: TftSource;
  shopMarks: boolean;
  shopVeil: boolean;
  xpHelper: boolean;
  opponentMarks: boolean;
  visionRecording: boolean;
  cheatBannerCollapsed: boolean;
};

export const TFT_OVERLAY_DEFAULT: TftOverlay = {
  enabled: false,
  side: "left",
  scale: 100,
  opacity: 100,
  foldKey: 192,
  foldAlt: true,
  startCollapsed: false,
  augmentSource: "TFTAcademy",
  shopMarks: true,
  shopVeil: false,
  xpHelper: true,
  opponentMarks: true,
  cheatBannerCollapsed: false,
  visionRecording: import.meta.env?.DEV ?? false,
};

const FOLD_KEYS = new Set([9, 192, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);

/** Windows owns these chords, so the overlay cannot claim them. Mirrors `reserved_fold_hotkey` in src-tauri/src/overlay/mod.rs. */
export function isReservedHotkey(alt: boolean, key: number) {
  return alt && (key === 9 || key === 27 || key === 115);
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? value as T : fallback;
}

export function readTft(raw: unknown): TftOverlay {
  const value = raw && typeof raw === "object" ? raw as Partial<TftOverlay> : {};
  const scale = TFT_SCALES.includes(value.scale as TftOverlay["scale"]) ? value.scale as TftOverlay["scale"] : TFT_OVERLAY_DEFAULT.scale;
  const opacity = TFT_OPACITIES.includes(value.opacity as TftOverlay["opacity"]) ? value.opacity as TftOverlay["opacity"] : TFT_OVERLAY_DEFAULT.opacity;
  const rawFoldKey = typeof value.foldKey === "number" && FOLD_KEYS.has(value.foldKey) ? value.foldKey : null;
  const foldAlt = typeof value.foldAlt === "boolean" ? value.foldAlt : TFT_OVERLAY_DEFAULT.foldAlt;
  const foldKey = rawFoldKey ?? TFT_OVERLAY_DEFAULT.foldKey;
  const foldValid = (rawFoldKey !== null || value.foldKey === undefined) && !isReservedHotkey(foldAlt, foldKey);
  return {
    enabled: value.enabled ?? TFT_OVERLAY_DEFAULT.enabled,
    side: oneOf(value.side, ["left", "right"] as const, TFT_OVERLAY_DEFAULT.side),
    scale,
    opacity,
    foldKey: foldValid ? foldKey : TFT_OVERLAY_DEFAULT.foldKey,
    foldAlt: foldValid ? foldAlt : TFT_OVERLAY_DEFAULT.foldAlt,
    startCollapsed: value.startCollapsed ?? TFT_OVERLAY_DEFAULT.startCollapsed,
    augmentSource: oneOf(value.augmentSource, TFT_SOURCES, TFT_OVERLAY_DEFAULT.augmentSource),
    shopMarks: value.shopMarks ?? TFT_OVERLAY_DEFAULT.shopMarks,
    shopVeil: value.shopVeil ?? TFT_OVERLAY_DEFAULT.shopVeil,
    xpHelper: value.xpHelper ?? TFT_OVERLAY_DEFAULT.xpHelper,
    opponentMarks: value.opponentMarks ?? TFT_OVERLAY_DEFAULT.opponentMarks,
    cheatBannerCollapsed: typeof value.cheatBannerCollapsed === "boolean" && value.cheatBannerCollapsed,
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
  return keys.filter(key => !isReservedHotkey(true, key)).map(key => ({ value: hotkeyCode(true, key), label: hotkeyLabel(true, key) }));
}

export const FOLD_HOTKEYS = hotkeyOptions([192, 9, ...Array.from({ length: 12 }, (_, i) => 112 + i)]);
