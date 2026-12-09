import type { SVGProps } from "react";

/** Standard stroke width for 24×24 outline icons */
export const DEFAULT_STROKE_WIDTH = 1.7;

/** Scale stroke to match DEFAULT_STROKE_WIDTH on non-24 viewBoxes */
export function scaledStrokeWidth(
  strokeWidth: number,
  viewBoxSize: number,
): number {
  return strokeWidth * (viewBoxSize / 24);
}

export type IconEasing =
  | "linear"
  | "easeIn"
  | "easeOut"
  | "easeInOut"
  | "circIn"
  | "circOut"
  | "circInOut"
  | "backIn"
  | "backOut"
  | "backInOut"
  | "anticipate";

export interface AnimatedIconProps
  extends Omit<
    SVGProps<SVGSVGElement>,
    | "ref"
    | "onAnimationStart"
    | "onAnimationEnd"
    | "onAnimationIteration"
    | "onDrag"
    | "onDragEnd"
    | "onDragEnter"
    | "onDragExit"
    | "onDragLeave"
    | "onDragOver"
    | "onDragStart"
    | "onDrop"
    | "values"
    // Motion 14 added an `fx` option of another type; React's SVG `fx` attribute
    // would make every installed icon fail to type-check.
    | "fx"
  > {
  /** Icon size in pixels or CSS string */
  size?: number | string;
  /** Icon color (defaults to currentColor) */
  color?: string;
  /** SVG stroke width */
  strokeWidth?: number;
  /** Additional CSS classes */
  className?: string;
  /** Trigger mode (default: hover) */
  trigger?: "hover" | "click" | "loop" | "manual";
  /** Whether the icon is rendered in solid/filled style (true / "dark" for pure solid silhouette, "light" for soft translucent tint) */
  filled?: boolean | "light" | "dark";
  /** Whether brand logo renders with its authentic multi-color brand palette */
  originalColor?: boolean;
  /** Explicit knockout color for negative-space cutout shapes (e.g. YouTube play triangle, Discord eyes, Twitch slits) */
  cutoutColor?: string;
}

export interface AnimatedIconHandle {
  startAnimation: () => void;
  stopAnimation: () => void;
}

/** Standard background cutout token for filled icons */
export const CUTOUT = "var(--snapicon-cutout, var(--card, #FFFFFF))";

/** Standard translucent fill opacity for light mode state */
export const LIGHT_FILL_OPACITY = 0.22;

/** Standard interval (ms) for trigger="loop" animations */
export const LOOP_INTERVAL_MS = 1800;

/** Helper to resolve fill styling tokens for an icon based on `filled` prop */
export function getFillTokens(filled?: boolean | "light" | "dark", color: string = "currentColor") {
  const isLight = filled === "light";
  const isSolidDark = filled === "dark" || filled === true;
  const isFilled = Boolean(filled);
  return {
    isLight,
    isSolidDark,
    isFilled,
    fillOpacity: isLight ? LIGHT_FILL_OPACITY : 1,
    cutout: isSolidDark ? CUTOUT : color,
  };
}
