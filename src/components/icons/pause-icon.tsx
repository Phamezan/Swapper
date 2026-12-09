"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface PauseIconProps extends AnimatedIconProps {}

export const PauseIcon = forwardRef<AnimatedIconHandle, PauseIconProps>(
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
    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const isSolid = isSolidDark || Boolean(originalColor);
    const isLight = filled === "light";

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Left Audio Caliper: Kinetic audio-pulse compression and resonant rebound
      animate(
        ".pause-bar-left",
        {
          scaleY: [1, 0.74, 1.08, 0.98, 1],
        },
        {
          duration: 0.52,
          times: [0, 0.25, 0.6, 0.82, 1],
          ease: "easeInOut",
        },
      );

      // 2. Right Audio Caliper: Mirror phase-delayed compression
      animate(
        ".pause-bar-right",
        {
          scaleY: [1, 0.74, 1.08, 0.98, 1],
        },
        {
          duration: 0.52,
          delay: 0.08,
          times: [0, 0.25, 0.6, 0.82, 1],
          ease: "easeInOut",
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".pause-bar-left, .pause-bar-right",
        { scaleY: 1 },
        { type: "spring", stiffness: 380, damping: 25, mass: 0.5 },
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
        {/* Left Caliper Bar */}
        <motion.rect
          className="pause-bar-left"
          x="6"
          y="4"
          width="4"
          height="16"
          rx="1.2"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={isSolid ? "none" : color}
          strokeWidth={isSolid ? 0 : strokeWidth}
          style={{
            originX: "8px", originY: "12px",
            transformBox: "view-box",
          }}
        />

        {/* Right Caliper Bar */}
        <motion.rect
          className="pause-bar-right"
          x="14"
          y="4"
          width="4"
          height="16"
          rx="1.2"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={isSolid ? "none" : color}
          strokeWidth={isSolid ? 0 : strokeWidth}
          style={{
            originX: "16px", originY: "12px",
            transformBox: "view-box",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

PauseIcon.displayName = "PauseIcon";
export default PauseIcon;