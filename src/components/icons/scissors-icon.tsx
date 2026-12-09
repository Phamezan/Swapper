"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ScissorsIconProps extends AnimatedIconProps {}

export const ScissorsIcon = forwardRef<AnimatedIconHandle, ScissorsIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      filled: filledProp = false,
      originalColor = false,
      cutoutColor,
      onClick,
      ...props
    },
    ref,
  ) => {
    // Light is the solid artwork in one soft tone, with no outline.
    const isLightTone = filledProp === "light";
    const [scope, animate] = useAnimate();
    const bladeStroke = originalColor ? "#64748B" : color;

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Upper blade hinges open and executes a crisp mechanical snip
      animate(
        ".scissors-upper",
        { rotate: [0, -16, 3, 0] },
        { duration: 0.42, ease: [0.16, 1, 0.3, 1] },
      );

      // 2. Lower blade hinges in opposition and shears cleanly shut
      animate(
        ".scissors-lower",
        { rotate: [0, 16, -3, 0] },
        { duration: 0.42, ease: [0.16, 1, 0.3, 1] },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".scissors-upper", { rotate: 0 }, { duration: 0.2 });
      animate(".scissors-lower", { rotate: 0 }, { duration: 0.2 });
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
        stroke={bladeStroke}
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
        {/* Upper Scissors Blade & Handle Assembly (Pivots around 12, 12) */}
        <motion.g
          className="scissors-upper"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          <circle cx="6" cy="6" r="3" />
          <path d="M 8.12 8.12 L 12 12 L 20 16.5" />
        </motion.g>

        {/* Lower Scissors Blade & Handle Assembly (Pivots in counter direction) */}
        <motion.g
          className="scissors-lower"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          <circle cx="6" cy="18" r="3" />
          <path d="M 8.12 15.88 L 12 12 L 20 7.5" />
        </motion.g>

        {/* Center Mechanical Fulcrum Pivot Screw */}
        <circle cx="12" cy="12" r="1.25" fill={color} stroke="none" />
        </g>
      </motion.svg>
    );
  },
);

ScissorsIcon.displayName = "ScissorsIcon";
export default ScissorsIcon;
