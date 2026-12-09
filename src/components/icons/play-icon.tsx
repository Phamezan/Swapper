"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface PlayIconProps extends AnimatedIconProps {}

export const PlayIcon = forwardRef<AnimatedIconHandle, PlayIconProps>(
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

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Play wedge: coil back -> snap forward -> subtle rebound -> settle
      animate(
        ".play-wedge",
        {
          x: [0, -2, 2.6, -0.4, 0],
          scaleX: [1, 0.88, 1.14, 0.98, 1],
          scaleY: [1, 1.08, 0.92, 1.02, 1],
        },
        {
          duration: 0.55,
          times: [0, 0.22, 0.5, 0.78, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 2. Inner pulse: emits at the exact moment the wedge snaps forward (~0.16s)
      animate(
        ".play-pulse-1",
        {
          opacity: [0, 0.95, 0],
          pathLength: [0.3, 1, 1],
          x: [-0.5, 2.2],
          scale: [0.82, 1.14],
        },
        {
          duration: 0.42,
          delay: 0.16,
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 3. Outer pulse: follows with harmonic stagger (~0.24s) and wider dissipation
      animate(
        ".play-pulse-2",
        {
          opacity: [0, 0.75, 0],
          pathLength: [0.25, 1, 1],
          x: [-0.5, 3.2],
          scale: [0.78, 1.2],
        },
        {
          duration: 0.48,
          delay: 0.24,
          ease: [0.16, 1, 0.3, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".play-wedge",
        { x: 0, scaleX: 1, scaleY: 1 },
        { duration: 0.2, ease: "easeOut" },
      );
      animate(
        ".play-pulse-1, .play-pulse-2",
        { opacity: 0, x: 0, scale: 0.8, pathLength: 0.3 },
        { duration: 0.18, ease: "easeOut" },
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
        {/* Forward Radiating Audio Pulses */}
        <motion.path
          className="play-pulse-1"
          d="M 20.5 8.5 A 4 4 0 0 1 20.5 15.5"
          initial={{ opacity: 0, pathLength: 0.3 }}
          style={{ transformBox: "view-box", originX: "20px", originY: "12px" }}
        />
        <motion.path
          className="play-pulse-2"
          d="M 23 5.5 A 7.5 7.5 0 0 1 23 18.5"
          initial={{ opacity: 0, pathLength: 0.25 }}
          style={{ transformBox: "view-box", originX: "20px", originY: "12px" }}
        />

        {/* Dynamic Play Wedge */}
        <motion.polygon
          className="play-wedge"
          points="6 3 20 12 6 21 6 3"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
          style={{ transformBox: "view-box", originX: "11px", originY: "12px" }}
        />
        </g>
      </motion.svg>
    );
  },
);

PlayIcon.displayName = "PlayIcon";
export default PlayIcon;