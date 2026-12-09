"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface RefreshCwIconProps extends AnimatedIconProps {}

export const RefreshCwIcon = forwardRef<AnimatedIconHandle, RefreshCwIconProps>(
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
      // 1. Silky 360-degree orbital rotation with smooth kinetic settle
      animate(
        ".refresh-rotor",
        { rotate: [0, 360] },
        {
          duration: 0.68,
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 2. Micro arrow tip snap upon full revolution
      animate(
        ".refresh-tips",
        { scale: [1, 1.15, 1] },
        {
          duration: 0.28,
          delay: 0.45,
          ease: "easeOut",
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".refresh-rotor", { rotate: 0 }, { duration: 0.25 });
      animate(".refresh-tips", { scale: 1 }, { duration: 0.15 });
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
        <motion.g
          className="refresh-rotor"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          {/* Upper Circular Arc */}
          <path d="M 21 12 A 9 9 0 0 0 6 5.3 L 3 8" />

          {/* Lower Circular Arc */}
          <path d="M 3 12 A 9 9 0 0 0 18 18.7 L 21 16" />

          {/* Arrowhead Tips (Snaps on full revolution) */}
          <motion.g
            className="refresh-tips"
            style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
          >
            <polyline points="3 3 3 8 8 8" />
            <polyline points="21 21 21 16 16 16" />
          </motion.g>
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

RefreshCwIcon.displayName = "RefreshCwIcon";
export default RefreshCwIcon;
