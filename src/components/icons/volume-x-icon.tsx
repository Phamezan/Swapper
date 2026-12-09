"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface VolumeXIconProps extends AnimatedIconProps {}

export const VolumeXIcon = forwardRef<AnimatedIconHandle, VolumeXIconProps>(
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

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Speaker cone has punchy audio-cutoff subwoofer recoil
      animate(
        ".volumex-cone",
        {
          x: [0, -2.2, 0.8, 0],
          scale: [1, 0.92, 1.03, 1],
        },
        { duration: 0.38, ease: "easeOut" },
      );

      // 2. First diagonal strike-through slash draws across
      animate(
        ".volumex-slash-1",
        { pathLength: [0, 1], opacity: [0.2, 1] },
        { duration: 0.22, ease: [0.16, 1, 0.3, 1] },
      );

      // 3. Second diagonal cross slash draws in to complete the Mute X
      animate(
        ".volumex-slash-2",
        { pathLength: [0, 1], opacity: [0.2, 1] },
        { duration: 0.22, delay: 0.08, ease: [0.16, 1, 0.3, 1] },
      );

      // 4. Mute X group has tactile lock scale pop
      animate(
        ".volumex-x-group",
        {
          scale: [0.8, 1.2, 1],
          rotate: [0, -8, 0],
        },
        { duration: 0.4, ease: [0.16, 1, 0.3, 1] },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".volumex-cone", { x: 0, scale: 1 }, { duration: 0.2 });
      animate(
        ".volumex-slash-1, .volumex-slash-2",
        { pathLength: 1, opacity: 1 },
        { duration: 0.15 },
      );
      animate(".volumex-x-group", { scale: 1, rotate: 0 }, { duration: 0.2 });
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
        {/* Speaker Hardware Cone */}
        <motion.polygon
          className="volumex-cone"
          points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1}
          style={{ transformBox: "view-box", originX: "6px", originY: "12px" }}
        />

        {/* Mute Cross Group (Centered at 19px, 12px) */}
        <motion.g
          className="volumex-x-group"
          style={{ transformBox: "view-box", originX: "19px", originY: "12px" }}
        >
          {/* First Diagonal Mute Strike Slash */}
          <motion.line
            className="volumex-slash-1"
            x1="22"
            y1="9"
            x2="16"
            y2="15"
          />

          {/* Second Diagonal Mute Cross Slash */}
          <motion.line
            className="volumex-slash-2"
            x1="16"
            y1="9"
            x2="22"
            y2="15"
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

VolumeXIcon.displayName = "VolumeXIcon";
export default VolumeXIcon;
