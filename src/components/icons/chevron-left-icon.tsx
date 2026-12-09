"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ChevronLeftIconProps extends AnimatedIconProps {}

export const ChevronLeftIcon = forwardRef<
  AnimatedIconHandle,
  ChevronLeftIconProps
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
    // Solid and Light fill fully; Colour keeps the artwork's own tones.
    const isFullFill = (filled === "dark" || filled === true) && !originalColor;
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Primary Chevron: anticipation wind-up right -> snappy spring drive left
      const mainAnim = animate(
        ".chevron-left-main",
        {
          x: [0, 1.6, -3.4, 0.65, 0],
          scaleX: [1, 0.9, 1.12, 0.97, 1],
          scaleY: [1, 1.06, 0.94, 1.02, 1],
        },
        {
          duration: 0.72,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.18, 0.52, 0.8, 1],
        },
      );

      // 2. Kinetic Echo Trail: propagates leftward behind the main chevron
      const trailAnim = animate(
        ".chevron-left-trail",
        {
          x: [1.5, -5.5],
          opacity: [0, 0.55, 0],
          scale: [0.92, 1.04],
        },
        {
          duration: 0.65,
          delay: 0.08,
          ease: "easeOut",
        },
      );

      await Promise.all([mainAnim, trailAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".chevron-left-main",
        { x: 0, scaleX: 1, scaleY: 1 },
        { type: "spring", stiffness: 400, damping: 24 },
      );
      animate(
        ".chevron-left-trail",
        { x: 0, opacity: 0, scale: 1 },
        { duration: 0.18 },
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
        {/* Kinetic Echo Trail */}
        <motion.path
          className="chevron-left-trail"
          d="M 15 18 L 9 12 L 15 6"
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth * 0.8}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            opacity: 0,
            willChange: "transform, opacity",
          }}
        />

        {/* Primary Chevron */}
        <motion.path
          className="chevron-left-main"
          d={filled ? "M 15 18 L 9 12 L 15 6 Z" : "M 15 18 L 9 12 L 15 6"}
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled ? 0.22 : 0}
          stroke={color}
          strokeWidth={strokeWidth}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

ChevronLeftIcon.displayName = "ChevronLeftIcon";
export default ChevronLeftIcon;