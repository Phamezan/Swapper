"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface GaugeIconProps extends AnimatedIconProps {}

export const GaugeIcon = forwardRef<AnimatedIconHandle, GaugeIconProps>(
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
    const isLight = filled === "light" && !originalColor;
    const activeCutout = "var(--snapicon-cutout, var(--color-card, #FFFFFF))";
    const accentColor = isSolidDark ? activeCutout : color;
    const dialFill = originalColor ? "#1E293B" : isSolidDark ? color : "none";
    const baseArcColor = originalColor ? "#475569" : isSolidDark ? accentColor : color;
    const activeArcColor = originalColor ? "#10B981" : accentColor;
    const redlineColor = originalColor ? "#F43F5E" : accentColor;
    const needleColor = originalColor ? "#F59E0B" : accentColor;
    const hubStroke = originalColor ? "#E2E8F0" : accentColor;
    const hubFill = originalColor ? "#334155" : isSolidDark ? color : "none";

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Precision Needle: Sweeps from cruising (-45°) to redline (+108°) with rev-limiter micro-flutter
      animate(
        ".gauge-needle",
        {
          rotate: [-45, 108, 94, 103, 98],
        },
        {
          duration: 0.68,
          times: [0, 0.46, 0.7, 0.86, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 2. Active Power Rim: Sweeps along the exact outer arc in lockstep with the needle
      animate(
        ".gauge-active-arc",
        {
          pathLength: [0.31, 0.95, 0.89, 0.93, 0.91],
          opacity: [0, 1, 0.9, 1, 0.95],
        },
        {
          duration: 0.68,
          times: [0, 0.46, 0.7, 0.86, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 3. Base Bezel: Dims slightly so the active power sweep pops with high contrast
      animate(
        ".gauge-base-arc",
        {
          opacity: [1, 0.28],
        },
        {
          duration: 0.25,
          ease: "easeOut",
        },
      );

      // 4. Inner Redline Zone Arc: Illuminates only when the needle enters high RPM
      animate(
        ".gauge-redline-zone",
        {
          pathLength: [0, 1],
          opacity: [0, 0.85, 0.55, 0.75],
        },
        {
          duration: 0.42,
          delay: 0.16,
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 5. Subtle mechanical torque lift on the whole dial housing at peak RPM
      animate(
        ".gauge-body",
        {
          scale: [1, 1.03, 1],
          rotate: [0, 1.8, -0.5, 0],
        },
        {
          duration: 0.55,
          times: [0, 0.45, 0.75, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".gauge-needle",
        { rotate: -45 },
        { duration: 0.38, ease: [0.22, 1, 0.36, 1] },
      );
      animate(
        ".gauge-active-arc",
        { pathLength: 0.31, opacity: 0 },
        { duration: 0.32, ease: [0.22, 1, 0.36, 1] },
      );
      animate(
        ".gauge-base-arc",
        { opacity: 1 },
        { duration: 0.3, ease: "easeOut" },
      );
      animate(
        ".gauge-redline-zone",
        { pathLength: 0, opacity: 0 },
        { duration: 0.2, ease: "easeOut" },
      );
      animate(
        ".gauge-body",
        { scale: 1, rotate: 0 },
        { duration: 0.25, ease: "easeOut" },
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
        <motion.g
          className="gauge-body"
          style={{
            originX: "12px", originY: "13.5px",
            transformBox: "view-box",
          }}
        >
          {/* Solid Dial Sector Fill when isSolidDark or originalColor */}
          {(isSolidDark || originalColor) && (
            <path
              d="M 3.34 18.5 A 10 10 0 1 1 20.66 18.5 L 12 13.5 Z"
              fill={dialFill}
              fillOpacity={isFullFill ? 1 : originalColor ? 0.94 : 1}
              stroke="none"
            />
          )}

          {/* 1. Base Dial Bezel Arc (240° sweep centered at 12, 13.5 with r=10) */}
          <motion.path
            className="gauge-base-arc"
            d="M 3.34 18.5 A 10 10 0 1 1 20.66 18.5"
            stroke={baseArcColor}
          />

          {/* 2. Synchronized Active Progress Arc (Overlays the exact r=10 bezel without extra stroke thickness) */}
          <motion.path
            className="gauge-active-arc"
            d="M 3.34 18.5 A 10 10 0 1 1 20.66 18.5"
            stroke={activeArcColor}
            initial={{ pathLength: 0.31, opacity: 0 }}
          />

          {/* 3. Crisp Inner Redline Sector (r=7, only appears in the high-RPM right quadrant on hover) */}
          <motion.path
            className="gauge-redline-zone"
            d="M 16.95 8.55 A 7 7 0 0 1 18.06 17"
            stroke={redlineColor}
            strokeWidth={strokeWidth * 0.75}
            initial={{ pathLength: 0, opacity: 0 }}
          />

          {/* 4. Precision Needle Group — Drawn vertically (0°) & rotated to -45° at rest for zero bounding-box skew */}
          <motion.g
            className="gauge-needle"
            initial={{ rotate: -45 }}
            style={{
              originX: "12px", originY: "13.5px",
              transformBox: "view-box",
            }}
          >
            {/* Needle Shaft */}
            <line
              x1="12"
              y1="11.7"
              x2="12"
              y2="6.2"
              stroke={needleColor}
              strokeWidth={strokeWidth}
            />
          </motion.g>

          {/* 5. Center Pinion Collar */}
          <circle
            cx="12"
            cy="13.5"
            r="1.8"
            fill={hubFill}
            fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
            stroke={hubStroke}
            strokeWidth={strokeWidth * 0.9}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

GaugeIcon.displayName = "GaugeIcon";
export default GaugeIcon;