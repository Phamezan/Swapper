"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ClockIconProps extends AnimatedIconProps {}

export const ClockIcon = forwardRef<AnimatedIconHandle, ClockIconProps>(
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
    const filled = (isLightTone ? "dark" : filledProp) as typeof filledProp;
    // Solid and Light fill fully; Colour keeps the artwork's own tones.
    const isFullFill = (filled === "dark" || filled === true) && !originalColor;
    const [scope, animate] = useAnimate();
    const dialStroke = originalColor ? "#475569" : color;
    const dialFill = originalColor ? "#F8FAFC" : (filled ? color : "none");
    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const isSolid = isSolidDark || Boolean(originalColor);
    const isLight = filled === "light";
    const handsColor = isSolidDark ? "var(--snapicon-cutout, var(--color-card, #FFFFFF))" : color;

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Subtle case micro-response (tactile crown/escapement feel)
      animate(
        ".clock-dial",
        { scale: [1, 1.03, 1] },
        { duration: 0.45, ease: [0.22, 1, 0.36, 1] },
      );

      // 2. Minute hand: Crisp 360° clockwise sweep with mechanical spring damping
      animate(
        ".clock-minute",
        { rotate: [0, 360] },
        {
          duration: 0.75,
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 3. Hour hand: Synchronously advances 1 hour (30°) as minute hand completes 360°
      animate(
        ".clock-hour",
        { rotate: 30 },
        {
          duration: 0.75,
          ease: [0.16, 1, 0.3, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".clock-dial",
        { scale: 1 },
        { type: "spring", stiffness: 300, damping: 24 },
      );

      // Smoothly return the hour hand without spinning the minute hand backward 360°
      animate(
        ".clock-hour",
        { rotate: 0 },
        { type: "spring", stiffness: 300, damping: 24 },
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
        {/* Outer Dial Case */}
        <motion.circle
          className="clock-dial"
          cx="12"
          cy="12"
          r="10"
          fill={originalColor ? dialFill : isSolid ? color : "none"}
          fillOpacity={isFullFill ? 1 : originalColor ? 0.9 : isLight ? 0.22 : 1}
          stroke={dialStroke}
          strokeWidth={strokeWidth}
          style={{
            originX: "12px", originY: "12px",
            transformBox: "view-box",
          }}
        />

        {/* Minute Hand (Resting at 12 o'clock) */}
        <motion.line
          className="clock-minute"
          x1="12"
          y1="12"
          x2="12"
          y2="6"
          stroke={handsColor} data-cutout={isSolidDark ? "stroke" : undefined}
          strokeWidth={strokeWidth}
          style={{
            originX: "12px", originY: "12px",
            transformBox: "view-box",
          }}
        />

        {/* Hour Hand (Resting at 4 o'clock for clear silhouette) */}
        <motion.line
          className="clock-hour"
          x1="12"
          y1="12"
          x2="15.5"
          y2="14"
          stroke={handsColor} data-cutout={isSolidDark ? "stroke" : undefined}
          strokeWidth={strokeWidth}
          style={{
            originX: "12px", originY: "12px",
            transformBox: "view-box",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

ClockIcon.displayName = "ClockIcon";
export default ClockIcon;