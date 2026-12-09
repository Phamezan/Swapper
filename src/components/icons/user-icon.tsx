"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface UserIconProps extends AnimatedIconProps {}

export const UserIcon = forwardRef<AnimatedIconHandle, UserIconProps>(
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
    const isLight = filled === "light";

    const start = useCallback(async () => {
      if (!scope.current) return;
      // Body stays anchored; head performs an expressive curiosity tilt and double-nod greeting
      await animate(
        ".user-head",
        {
          rotate: [0, -14, 12, -4, 3, 0],
          x: [0, -1, 0.5, -0.2, 0.1, 0],
          y: [0, -1.5, 2.2, -0.6, 0.8, 0],
        },
        {
          duration: 0.72,
          ease: "easeInOut",
          times: [0, 0.2, 0.48, 0.7, 0.86, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".user-head",
        { rotate: 0, x: 0, y: 0 },
        { type: "spring", stiffness: 320, damping: 24, mass: 0.6 },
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
        <motion.circle
          className="user-head"
          cx="12"
          cy="7"
          r="4"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
          style={{ transformBox: "view-box", originX: "12px", originY: "11px", willChange: "transform" }}
        />
        <path
          className="user-body"
          d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
        />
        </g>
      </motion.svg>
    );
  },
);

UserIcon.displayName = "UserIcon";
export default UserIcon;
