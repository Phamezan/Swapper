"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface StoreIconProps extends AnimatedIconProps {}

export const StoreIcon = forwardRef<AnimatedIconHandle, StoreIconProps>(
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
    const awningColor = originalColor ? "#EF4444" : color;
    const wallColor = originalColor ? "#64748B" : color;

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Awning canopy bounces with cheerful retail bounce
      const awningAnim = animate(
        ".store-awning",
        {
          y: [0, -2, 0.8, 0],
          scaleY: [1, 1.08, 0.96, 1],
        },
        {
          duration: 0.72,
          ease: "easeInOut",
        },
      );

      // 2. Entrance doorway flexes welcomingly
      const doorAnim = animate(
        ".store-doorway",
        {
          scaleX: [1, 1.15, 0.95, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
        },
      );

      await Promise.all([awningAnim, doorAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".store-awning", { y: 0, scaleY: 1 }, { duration: 0.25 });
      animate(".store-doorway", { scaleX: 1 }, { duration: 0.2 });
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

    const isSolid = filled === "dark" || filled === true;
    const activeCutout = cutoutColor ?? (isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : color);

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
        {/* Main Store Building Walls */}
        <path
          d="M 4 12 V 20 A 2 2 0 0 0 6 22 H 18 A 2 2 0 0 0 20 20 V 12"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled ? (isSolid ? 1 : 0.22) : 0}
          stroke={wallColor}
          strokeWidth={strokeWidth}
        />

        {/* Welcoming Center Entrance Doorway */}
        <motion.path
          className="store-doorway"
          fill="none"
          data-cutout={isSolid ? "stroke" : undefined}
          d="M 15 22 V 18 A 2 2 0 0 0 13 16 H 11 A 2 2 0 0 0 9 18 V 22"
          stroke={activeCutout}
          strokeWidth={strokeWidth}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "22px",
            willChange: "transform",
          }}
        />

        {/* Scalloped Awning Canopy Roof Group */}
        <motion.g
          className="store-awning" stroke={awningColor}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "7px",
            willChange: "transform",
          }}
        >
          {/* Awning Roof Crest */}
          <path
            d="M 2 7 L 6.41 2.59 A 2 2 0 0 1 7.83 2 H 16.17 A 2 2 0 0 1 17.59 2.59 L 22 7"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : filled ? 1 : 0}
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <line x1="2" y1="7" x2="22" y2="7" stroke={activeCutout} data-cutout={isSolid ? "stroke" : undefined} strokeWidth={strokeWidth} />
          {/* Scalloped Valance Flaps */}
          <path
            d="M 22 7 V 10 A 2 2 0 0 1 20 12 A 2.7 2.7 0 0 1 18.41 11.37 A 0.7 0.7 0 0 0 17.59 11.37 A 2.7 2.7 0 0 1 16 12 A 2.7 2.7 0 0 1 14.41 11.37 A 0.7 0.7 0 0 0 13.59 11.37 A 2.7 2.7 0 0 1 12 12 A 2.7 2.7 0 0 1 10.41 11.37 A 0.7 0.7 0 0 0 9.59 11.37 A 2.7 2.7 0 0 1 8 12 A 2.7 2.7 0 0 1 6.41 11.37 A 0.7 0.7 0 0 0 5.59 11.37 A 2.7 2.7 0 0 1 4 12 A 2 2 0 0 1 2 10 V 7"
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

StoreIcon.displayName = "StoreIcon";
export default StoreIcon;
