"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface TargetIconProps extends AnimatedIconProps {}

export const TargetIcon = forwardRef<AnimatedIconHandle, TargetIconProps>(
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
      // 1. Center Bullseye Pip: High-velocity direct impact strike & pop
      const bullseyeAnim = animate(
        ".target-bullseye",
        {
          scale: [1, 0.5, 1.5, 0.88, 1.12, 1],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.2, 0.45, 0.7, 0.88, 1],
        },
      );

      // 2. Middle Ring: Concentric shockwave ripple
      const ringAnim = animate(
        ".target-mid-ring",
        {
          scale: [1, 0.9, 1.15, 0.96, 1.04, 1],
        },
        {
          duration: 0.75,
          delay: 0.05,
          ease: "easeInOut",
          times: [0, 0.22, 0.5, 0.72, 0.9, 1],
        },
      );

      // 3. Reticle Crosshair Ticks: Precision target lock snap
      const reticleAnim = animate(
        ".target-crosshairs",
        {
          scale: [1, 1.25, 0.92, 1.08, 1],
          opacity: [0.7, 1, 0.8, 1, 0.7],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.25, 0.55, 0.8, 1],
        },
      );

      await Promise.all([bullseyeAnim, ringAnim, reticleAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".target-bullseye",
        { scale: 1 },
        { type: "spring", stiffness: 380, damping: 22, mass: 0.5 },
      );
      animate(
        ".target-mid-ring",
        { scale: 1 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      animate(
        ".target-crosshairs",
        { scale: 1, opacity: 0.7 },
        { type: "spring", stiffness: 380, damping: 22, mass: 0.5 },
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
    const cutoutColor = isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : "none";
    const cutoutStroke = isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : color;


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
        {/* Stationary Outer Target Ring (Stable Base) */}
        <circle
          className="target-outer-ring"
          cx="12"
          cy="12"
          r="9.5"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled ? (isSolid ? 1 : 0.22) : 0}
          stroke={color}
          strokeWidth={strokeWidth}
        />

        {/* Concentric Middle Ring */}
        <motion.circle
          className="target-mid-ring"
          cx="12"
          cy="12"
          r="5.5"
          fill={cutoutColor}
          stroke={cutoutStroke}
          data-cutout={isSolid ? "both" : undefined}
          strokeWidth={strokeWidth}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />

        {/* Center High-Impact Bullseye Pip */}
        <motion.circle
          className="target-bullseye"
          cx="12"
          cy="12"
          r="2"
          fill={filled ? color : color}
          stroke="none"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />

        {/* Reticle Focus Crosshair Notches */}
        <motion.g
          className="target-crosshairs"
          opacity={0.7}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform, opacity",
          }}
        >
          <line x1="12" y1="1.5" x2="12" y2="4" strokeWidth={strokeWidth * 0.9} />
          <line x1="12" y1="20" x2="12" y2="22.5" strokeWidth={strokeWidth * 0.9} />
          <line x1="1.5" y1="12" x2="4" y2="12" strokeWidth={strokeWidth * 0.9} />
          <line x1="20" y1="12" x2="22.5" y2="12" strokeWidth={strokeWidth * 0.9} />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

TargetIcon.displayName = "TargetIcon";
export default TargetIcon;
