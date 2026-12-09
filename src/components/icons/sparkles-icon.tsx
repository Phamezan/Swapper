"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface SparklesIconProps extends AnimatedIconProps {}

export const SparklesIcon = forwardRef<AnimatedIconHandle, SparklesIconProps>(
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
    const isSolid = filled || originalColor;

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Central Star: Silky 90-degree starlight realignment (zero rubbery bounce)
      animate(
        ".sparkle-main",
        {
          rotate: [0, 90],
          opacity: [1, 0.75, 1],
          scale: [1, 1.03, 1],
        },
        {
          duration: 0.68,
          ease: [0.16, 1, 0.3, 1], // Restrained Apple/Linear cubic bezier
        },
      );

      // 2. Top-Right Satellite: Celestial optical twinkle & micro-ray drift
      animate(
        ".sparkle-top",
        {
          rotate: [0, -45],
          opacity: [0.65, 1, 0.5, 1],
          x: [0, 0.8, 0],
          y: [0, -0.8, 0],
        },
        {
          duration: 0.62,
          delay: 0.04,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Bottom-Left Satellite: Phase-offset scintillation & counter-twist
      animate(
        ".sparkle-bottom",
        {
          rotate: [0, 45],
          opacity: [0.55, 1, 0.65, 1],
          x: [0, -0.65, 0],
          y: [0, 0.65, 0],
        },
        {
          duration: 0.66,
          delay: 0.08,
          ease: [0.22, 1, 0.36, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".sparkle-main",
        { rotate: 0, opacity: 1, scale: 1 },
        { duration: 0.25, ease: [0.22, 1, 0.36, 1] },
      );
      animate(
        ".sparkle-top, .sparkle-bottom",
        { rotate: 0, opacity: 1, x: 0, y: 0 },
        { duration: 0.25, ease: [0.22, 1, 0.36, 1] },
      );
      } catch {}
    }, [animate, scope]);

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

    const s1Color = originalColor ? "#F59E0B" : color;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1}
        stroke={isSolid ? color : color}
        strokeWidth={isSolid ? 1 : strokeWidth}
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
        {/* Main Center Sparkle Star */}
        <motion.g
          className="sparkle-main" fill={originalColor ? s1Color : undefined} stroke={s1Color}
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          <path
            d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"
            fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1}
            stroke={isSolid ? "none" : color}
          />
          {isSolid && (
            <circle
              cx="12"
              cy="12"
              r="1.4"
              fill="var(--snapicon-cutout, var(--color-card, #FFFFFF))"
              stroke="none"
            />
          )}
        </motion.g>

        {/* Top Right Satellite Sparkle */}
        <motion.path
          className="sparkle-top"
          d="M19 2.5 L19.7 4.3 L21.5 5 L19.7 5.7 L19 7.5 L18.3 5.7 L16.5 5 L18.3 4.3 Z"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1}
          stroke={isSolid ? "none" : color}
          style={{ transformBox: "view-box", originX: "19px", originY: "5px" }}
        />

        {/* Bottom Left Satellite Sparkle */}
        <motion.path
          className="sparkle-bottom"
          d="M5 16.5 L5.7 18.3 L7.5 19 L5.7 19.7 L5 21.5 L4.3 19.7 L2.5 19 L4.3 18.3 Z"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1}
          stroke={isSolid ? "none" : color}
          style={{ transformBox: "view-box", originX: "5px", originY: "19px" }}
        />
        </g>
      </motion.svg>
    );
  },
);

SparklesIcon.displayName = "SparklesIcon";
export default SparklesIcon;
