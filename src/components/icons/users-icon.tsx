"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface UsersIconProps extends AnimatedIconProps {}

export const UsersIcon = forwardRef<AnimatedIconHandle, UsersIconProps>(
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
      // 1. Primary front user breathes with slight presence scale
      const frontAnim = animate(
        ".users-front",
        {
          scale: [1, 1.04, 0.98, 1],
        },
        {
          duration: 0.7,
          ease: "easeInOut",
        },
      );

      // 2. Secondary background user peeks outward to the right and steps forward
      const backAnim = animate(
        ".users-back",
        {
          x: [0, 2.5, -0.5, 0],
          y: [0, -1.2, 0.4, 0],
          scale: [1, 1.05, 0.97, 1],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
        },
      );

      await Promise.all([frontAnim, backAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".users-front", { scale: 1 }, { duration: 0.25 });
      animate(".users-back", { x: 0, y: 0, scale: 1 }, { duration: 0.25 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2200);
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
        {/* Secondary Background User (Peeks from behind) */}
        <motion.g
          className="users-back"
          style={{
            transformBox: "view-box",
            originX: "17px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Secondary Head Arc */}
          <path
            d="M 16 3.13 A 4 4 0 0 1 16 10.88"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled ? 0.2 : 0}
            stroke={color}
            strokeWidth={strokeWidth}
          />
          {/* Secondary Torso Arc */}
          <path
            d="M 23 21 V 19 A 4 4 0 0 0 20 15.13"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled ? 0.2 : 0}
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </motion.g>

        {/* Primary Foreground User */}
        <motion.g
          className="users-front"
          style={{
            transformBox: "view-box",
            originX: "9px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Main User Head */}
          <circle
            cx="9"
            cy="7"
            r="4"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : filled ? 1 : 0}
            stroke={color}
            strokeWidth={strokeWidth}
          />
          {/* Main User Torso */}
          <path
            d="M 17 21 V 19 C 17 16.79 15.21 15 13 15 H 5 C 2.79 15 1 16.79 1 19 V 21"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : filled ? 1 : 0}
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

UsersIcon.displayName = "UsersIcon";
export default UsersIcon;
