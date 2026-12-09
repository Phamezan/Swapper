"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface WifiIconProps extends AnimatedIconProps {}

export const WifiIcon = forwardRef<AnimatedIconHandle, WifiIconProps>(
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
    const [scope, animate] = useAnimate();

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Base dot beacon pulse
      animate(
        ".wifi-dot",
        { scale: [1, 1.5, 1] },
        { duration: 0.25, ease: "easeOut" },
      );

      // 2. Cascade outward radio broadcast waves sequentially
      animate(
        ".wifi-wave-1",
        {
          opacity: [0.2, 1],
          scale: [0.94, 1.06, 1],
        },
        { duration: 0.32, delay: 0.06, ease: [0.22, 1, 0.36, 1] },
      );

      animate(
        ".wifi-wave-2",
        {
          opacity: [0.2, 1],
          scale: [0.95, 1.05, 1],
        },
        { duration: 0.34, delay: 0.14, ease: [0.22, 1, 0.36, 1] },
      );

      animate(
        ".wifi-wave-3",
        {
          opacity: [0.2, 1],
          scale: [0.96, 1.04, 1],
        },
        { duration: 0.36, delay: 0.22, ease: [0.22, 1, 0.36, 1] },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".wifi-wave-1, .wifi-wave-2, .wifi-wave-3",
        { opacity: 1, scale: 1 },
        { duration: 0.22, ease: "easeOut" },
      );
      animate(".wifi-dot", { scale: 1 }, { duration: 0.2 });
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
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        {/* Outermost Broadcast Wave */}
        <motion.path
          className="wifi-wave-3"
          d="M 2 8.5 A 14.5 14.5 0 0 1 22 8.5"
          style={{ transformBox: "view-box", originX: "12px", originY: "20px" }}
        />

        {/* Middle Broadcast Wave */}
        <motion.path
          className="wifi-wave-2"
          d="M 5.5 12.5 A 9.5 9.5 0 0 1 18.5 12.5"
          style={{ transformBox: "view-box", originX: "12px", originY: "20px" }}
        />

        {/* Inner Broadcast Wave */}
        <motion.path
          className="wifi-wave-1"
          d="M 8.8 16.5 A 4.5 4.5 0 0 1 15.2 16.5"
          style={{ transformBox: "view-box", originX: "12px", originY: "20px" }}
        />

        {/* Base Beacon Origin Dot */}
        <motion.circle
          className="wifi-dot"
          cx="12"
          cy="20"
          r="1"
          fill={color}
          style={{ transformBox: "view-box", originX: "12px", originY: "20px" }}
        />
        </g>
      </motion.svg>
    );
  },
);

WifiIcon.displayName = "WifiIcon";
export default WifiIcon;
