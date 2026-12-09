"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface UserPlusIconProps extends AnimatedIconProps {}

export const UserPlusIcon = forwardRef<AnimatedIconHandle, UserPlusIconProps>(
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
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. User head nods from neck pivot while torso stays anchored
      const headAnim = animate(
        ".user-plus-head",
        {
          rotate: [0, -10, 7, -2, 0],
          y: [0, -0.8, 1.5, -0.3, 0],
        },
        {
          duration: 0.62,
          ease: "easeInOut",
          times: [0, 0.2, 0.5, 0.78, 1],
        },
      );

      // 2. Plus badge pops in with a crisp 90° spin-stamp
      const badgeAnim = animate(
        ".user-plus-badge",
        {
          scale: [1, 0.7, 1.3, 0.92, 1.04, 1],
          rotate: [0, -20, 95, 87, 91, 90],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.16, 0.42, 0.68, 0.85, 1],
        },
      );

      await Promise.all([headAnim, badgeAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".user-plus-head",
        { rotate: 0, y: 0 },
        { type: "spring", stiffness: 320, damping: 24, mass: 0.6 },
      );
      animate(
        ".user-plus-badge",
        { scale: 1, rotate: 0 },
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
          className="user-plus-head"
          cx="9"
          cy="7"
          r="4"
          style={{ transformBox: "view-box", originX: "9px", originY: "11px", willChange: "transform" }}
        />
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />

        <motion.g
          className="user-plus-badge"
          style={{ transformBox: "view-box", originX: "19px", originY: "11px", willChange: "transform" }}
        >
          <line x1="19" y1="8" x2="19" y2="14" />
          <line x1="22" y1="11" x2="16" y2="11" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

UserPlusIcon.displayName = "UserPlusIcon";
export default UserPlusIcon;
