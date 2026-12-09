"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ArrowsSwapHorizontalIconProps extends AnimatedIconProps {}

export const ArrowsSwapHorizontalIcon = forwardRef<
  AnimatedIconHandle,
  ArrowsSwapHorizontalIconProps
>(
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
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;

      const topAnim = animate(
        ".swp-top",
        { x: [0, 2.6, 1.8, 0] },
        { duration: 0.78, ease: [0.22, 1, 0.36, 1], times: [0, 0.42, 0.72, 1] },
      );
      const botAnim = animate(
        ".swp-bot",
        { x: [0, -2.6, -1.8, 0] },
        { duration: 0.78, ease: [0.22, 1, 0.36, 1], times: [0, 0.42, 0.72, 1] },
      );

      await Promise.all([topAnim, botAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".swp-top, .swp-bot",
        { x: 0 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      } catch {}
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2100);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (trigger === "click") start();
      onClick?.(e);
    };

    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const c1 = originalColor ? "#10B981" : color;
    const c2 = originalColor ? "#0EA5E9" : color;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={isSolidDark ? strokeWidth * 1.15 : strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`inline-block select-none ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        {/* Top Right-Pointing Arrow */}
        <motion.g className="swp-top" stroke={c1} style={{ willChange: "transform" }}>
          <line x1="4.5" y1="8" x2="19.5" y2="8" />
          <polyline points="15.5 4.2 19.5 8 15.5 11.8" fill="none" />
        </motion.g>

        {/* Bottom Left-Pointing Arrow */}
        <motion.g className="swp-bot" stroke={c2} style={{ willChange: "transform" }}>
          <line x1="19.5" y1="16" x2="4.5" y2="16" />
          <polyline points="8.5 12.2 4.5 16 8.5 19.8" fill="none" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ArrowsSwapHorizontalIcon.displayName = "ArrowsSwapHorizontalIcon";
export default ArrowsSwapHorizontalIcon;
