"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ArrowStepBackwardIconProps extends AnimatedIconProps {}

export const ArrowStepBackwardIcon = forwardRef<
  AnimatedIconHandle,
  ArrowStepBackwardIconProps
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

      const arrAnim = animate(
        ".stpb-arr",
        { x: [0, -2.4, 0] },
        { duration: 0.65, ease: [0.22, 1, 0.36, 1] },
      );
      const barAnim = animate(
        ".stpb-bar",
        { x: [0, -1.2, 0] },
        { duration: 0.45, delay: 0.22, ease: "easeOut" },
      );

      await Promise.all([arrAnim, barAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".stpb-arr, .stpb-bar",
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
    const arrColor = originalColor ? "#2563EB" : color;
    const barColor = originalColor ? "#475569" : color;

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
        <motion.line
          className="stpb-bar"
          x1="4.5"
          y1="6.5"
          x2="4.5"
          y2="17.5"
          stroke={barColor}
          style={{ willChange: "transform" }}
        />

        <motion.g className="stpb-arr" stroke={arrColor} style={{ willChange: "transform" }}>
          <line x1="20" y1="12" x2="8.8" y2="12" />
          <polyline points="13.2 7.5 8.6 12 13.2 16.5" fill="none" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ArrowStepBackwardIcon.displayName = "ArrowStepBackwardIcon";
export default ArrowStepBackwardIcon;
