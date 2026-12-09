"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface BarChartIconProps extends AnimatedIconProps {}

export const BarChartIcon = forwardRef<AnimatedIconHandle, BarChartIconProps>(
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
      // 1. Bar 1 (Left) Elastic Surge from Ground Baseline
      const bar1Anim = animate(
        ".barchart-bar-1",
        {
          scaleY: [0.2, 1.28, 0.9, 1.06, 1],
        },
        {
          duration: 0.68,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.38, 0.68, 0.86, 1],
        },
      );

      // 2. Bar 2 (Center) Staggered Peak Surge
      const bar2Anim = animate(
        ".barchart-bar-2",
        {
          scaleY: [0.18, 1.22, 0.92, 1.05, 1],
        },
        {
          duration: 0.72,
          delay: 0.08,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.38, 0.68, 0.86, 1],
        },
      );

      // 3. Bar 3 (Right) Staggered Surge
      const bar3Anim = animate(
        ".barchart-bar-3",
        {
          scaleY: [0.2, 1.25, 0.9, 1.06, 1],
        },
        {
          duration: 0.7,
          delay: 0.16,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.38, 0.68, 0.86, 1],
        },
      );

      await Promise.all([bar1Anim, bar2Anim, bar3Anim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".barchart-bar-1, .barchart-bar-2, .barchart-bar-3",
        { scaleY: 1 },
        { type: "spring", stiffness: 350, damping: 22 },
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

    const isSolid = filled || originalColor;
    const barWidth = isSolid ? strokeWidth * 1.45 : strokeWidth;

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
        {/* Grounded Static Baseline */}
        <line
          x1="3"
          y1="20"
          x2="21"
          y2="20"
          stroke={originalColor ? "#8E8E93" : color}
        />

        {/* Bar 1 (Left): Anchored at (6.5px, 19.5px) */}
        <motion.line
          className="barchart-bar-1"
          x1="6.5"
          y1="19.5"
          x2="6.5"
          y2="13.5"
          stroke={originalColor ? "#5AC8FA" : color}
          strokeWidth={barWidth}
          style={{
            transformBox: "view-box",
            originX: "6.5px", originY: "19.5px",
            willChange: "transform",
          }}
        />

        {/* Bar 2 (Center): Anchored at (12px, 19.5px) */}
        <motion.line
          className="barchart-bar-2"
          x1="12"
          y1="19.5"
          x2="12"
          y2="4.5"
          stroke={originalColor ? "#007AFF" : color}
          strokeWidth={barWidth}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "19.5px",
            willChange: "transform",
          }}
        />

        {/* Bar 3 (Right): Anchored at (17.5px, 19.5px) */}
        <motion.line
          className="barchart-bar-3"
          x1="17.5"
          y1="19.5"
          x2="17.5"
          y2="9.5"
          stroke={originalColor ? "#30D158" : color}
          strokeWidth={barWidth}
          style={{
            transformBox: "view-box",
            originX: "17.5px", originY: "19.5px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

BarChartIcon.displayName = "BarChartIcon";
export default BarChartIcon;