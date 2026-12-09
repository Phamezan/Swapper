"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface LayersIconProps extends AnimatedIconProps {}

export const LayersIcon = forwardRef<AnimatedIconHandle, LayersIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      filled: filledProp = false,
      originalColor = false,
      onClick,
      cutoutColor: _cutoutColor,
      ...props
    },
    ref,
  ) => {
    // Light is the solid artwork in one soft tone, with no outline.
    const isLightTone = filledProp === "light";
    const filled = (isLightTone ? "dark" : filledProp) as typeof filledProp;
    // Solid and Light fill fully; Colour keeps the artwork's own tones.
    const isFullFill = (filled === "dark" || filled === true) && !originalColor;
    const [scope, animate] = useAnimate();
    const isLight = filled === "light";
    const isFilled = Boolean(filled);

    const start = useCallback(async () => {
      if (!scope.current) return;
      // Exploded isometric layer separation: top lifts high, middle floats midway, bottom anchors
      const topAnim = animate(
        ".layer-top",
        { y: [0, 0.4, -5.2, -4.8, -5] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );

      const midAnim = animate(
        ".layer-mid",
        { y: [0, 0.2, -2.6, -2.4, -2.5] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );

      await Promise.all([topAnim, midAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".layer-top, .layer-mid",
        { y: 0 },
        { type: "spring", stiffness: 350, damping: 26, mass: 0.6 },
      );
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    // trigger="loop": replay continuously until unmounted or trigger changes
    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1800);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`inline-block select-none ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={(e: React.MouseEvent<SVGSVGElement>) => {
          if (trigger === "click") start();
          onClick?.(e);
        }}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <motion.polygon
          className="layer-top"
          points="12 2 2 7 12 12 22 7 12 2"
          fill={isFilled ? color : "none"}
          fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
          strokeOpacity={isLight ? 0.22 : 1}
          style={{ willChange: "transform" }}
        />
        <motion.polyline
          className="layer-mid"
          points="2 12 12 17 22 12"
          fill="none"
          stroke={color}
          style={{ willChange: "transform" }}
        />
        <polyline
          className="layer-bot"
          points="2 17 12 22 22 17"
          fill="none"
          stroke={color}
        />
        </g>
      </motion.svg>
    );
  },
);

LayersIcon.displayName = "LayersIcon";
export default LayersIcon;
