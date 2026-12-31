/** Client mirror of `TftSettings` in src-tauri/src/overlay/mod.rs. Missing or bad fields fall back so an old settings file still opens. */

export type TftOverlay = {
  enabled: boolean;
  shopMarks: boolean;
  shopVeil: boolean;
  xpHelper: boolean;
  opponentMarks: boolean;
  visionRecording: boolean;
  cheatBannerCollapsed: boolean;
};

export const TFT_OVERLAY_DEFAULT: TftOverlay = {
  enabled: false,
  shopMarks: true,
  shopVeil: false,
  xpHelper: true,
  opponentMarks: true,
  cheatBannerCollapsed: false,
  visionRecording: import.meta.env?.DEV ?? false,
};

export function readTft(raw: unknown): TftOverlay {
  const value = raw && typeof raw === "object" ? raw as Partial<TftOverlay> : {};
  return {
    enabled: value.enabled ?? TFT_OVERLAY_DEFAULT.enabled,
    shopMarks: value.shopMarks ?? TFT_OVERLAY_DEFAULT.shopMarks,
    shopVeil: value.shopVeil ?? TFT_OVERLAY_DEFAULT.shopVeil,
    xpHelper: value.xpHelper ?? TFT_OVERLAY_DEFAULT.xpHelper,
    opponentMarks: value.opponentMarks ?? TFT_OVERLAY_DEFAULT.opponentMarks,
    cheatBannerCollapsed: typeof value.cheatBannerCollapsed === "boolean" && value.cheatBannerCollapsed,
    visionRecording: typeof value.visionRecording === "boolean" ? value.visionRecording : TFT_OVERLAY_DEFAULT.visionRecording,
  };
}
