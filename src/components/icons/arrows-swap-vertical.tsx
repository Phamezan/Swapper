"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ArrowsSwapVerticalIconProps extends AnimatedIconProps {}

export const ArrowsSwapVerticalIcon = forwardRef<
  AnimatedIconHandle,
  ArrowsSwapVerticalIconProps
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

      const leftAnim = animate(
        ".swv-l",
        { y: [0, -2.6, -1.8, 0] },
        { duration: 0.78, ease: [0.22, 1, 0.36, 1], times: [0, 0.42, 0.72, 1] },
      );
      const rightAnim = animate(
        ".swv-r",
        { y: [0, 2.6, 1.8, 0] },
        { duration: 0.78, ease: [0.22, 1, 0.36, 1], times: [0, 0.42, 0.72, 1] },
      );

      await Promise.all([leftAnim, rightAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".swv-l, .swv-r",
        { y: 0 },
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
    const c2 = originalColor ? "#F43F5E" : color;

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
        {/* Left Upward Arrow */}
        <motion.g className="swv-l" stroke={c1} style={{ willChange: "transform" }}>
          <line x1="8" y1="19.5" x2="8" y2="4.5" />
          <polyline points="4.2 8.5 8 4.5 11.8 8.5" fill="none" />
        </motion.g>

        {/* Right Downward Arrow */}
        <motion.g className="swv-r" stroke={c2} style={{ willChange: "transform" }}>
          <line x1="16" y1="4.5" x2="16" y2="19.5" />
          <polyline points="12.2 15.5 16 19.5 19.8 15.5" fill="none" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ArrowsSwapVerticalIcon.displayName = "ArrowsSwapVerticalIcon";
export default ArrowsSwapVerticalIcon;
