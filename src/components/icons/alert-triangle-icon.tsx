"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface AlertTriangleIconProps extends AnimatedIconProps {}

const TRIANGLE_PATH =
  "M 10.29 3.86 L 1.82 18 A 2 2 0 0 0 3.55 21 H 20.45 A 2 2 0 0 0 22.18 18 L 13.71 3.86 A 2 2 0 0 0 10.29 3.86 Z";

export const AlertTriangleIcon = forwardRef<AnimatedIconHandle, AlertTriangleIconProps>(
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

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. High-Frequency Seismic Hazard Tremor on the Triangle Frame
      const frameAnim = animate(
        ".alert-frame",
        {
          rotate: [0, -7, 8, -5, 3, -1, 0],
          x: [0, -1.2, 1.4, -0.8, 0.5, 0],
          y: [0, 0.6, -0.4, 0.4, -0.2, 0],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.16, 0.35, 0.55, 0.72, 0.88, 1],
        },
      );

      // 2. Exclamation Point Stem: Sharp downward urgency jolt & recoil
      const stemAnim = animate(
        ".alert-stem",
        {
          y: [0, 2.2, -0.8, 0.3, 0],
          scaleY: [1, 1.25, 0.88, 1.05, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.22, 0.52, 0.78, 1],
        },
      );

      // 3. Exclamation Dot: Urgent impact blink
      const dotAnim = animate(
        ".alert-dot",
        {
          scale: [1, 0.7, 1.4, 0.9, 1],
          opacity: [1, 0.4, 1, 0.8, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.2, 0.5, 0.75, 1],
        },
      );

      await Promise.all([frameAnim, stemAnim, dotAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".alert-frame",
        { rotate: 0, x: 0, y: 0 },
        { type: "spring", stiffness: 380, damping: 22, mass: 0.5 },
      );
      animate(
        ".alert-stem",
        { y: 0, scaleY: 1 },
        { type: "spring", stiffness: 400, damping: 20, mass: 0.5 },
      );
      animate(
        ".alert-dot",
        { scale: 1, opacity: 1 },
        { duration: 0.2 },
      );
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1800);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (trigger === "click") {
        start();
      }
      onClick?.(e);
    };

    const isSolid = filled === "dark" || filled === true;
    const cutoutColor = isSolid ? "var(--snapicon-cutout, var(--color-card, #FFFFFF))" : color;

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
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <motion.g
          className="alert-frame"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "14px",
            willChange: "transform",
          }}
        >
          {/* Rounded Hazard Triangle Path */}
          <path
            d={TRIANGLE_PATH}
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
          />

          {/* Exclamation Stem (Hinged at 12px, 9px) */}
          <motion.line
            className="alert-stem"
            x1="12"
            y1="9"
            x2="12"
            y2="13"
            stroke={cutoutColor}
            data-cutout={isSolid ? "stroke" : undefined}
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "9px",
            }}
          />

          {/* Exclamation Bottom Dot */}
          <motion.line
            className="alert-dot"
            x1="12"
            y1="17"
            x2="12.01"
            y2="17"
            stroke={cutoutColor}
            data-cutout={isSolid ? "stroke" : undefined}
            strokeWidth={strokeWidth + 0.5}
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "17px",
            }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

AlertTriangleIcon.displayName = "AlertTriangleIcon";
export default AlertTriangleIcon;
