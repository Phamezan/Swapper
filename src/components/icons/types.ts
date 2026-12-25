import type { SVGProps } from "react";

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
  trigger?: "hover" | "manual";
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

