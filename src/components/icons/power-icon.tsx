"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface PowerIconProps extends AnimatedIconProps {}

export const PowerIcon = forwardRef<AnimatedIconHandle, PowerIconProps>(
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

    const isSolidDark =
      (filled === "dark" || filled === true) && !originalColor;
    const isLightFill = filled === "light" && !originalColor;
    const cutoutColor = "var(--snapicon-cutout, var(--card, #FFFFFF))";

    const powerEmerald = "#10B981";
    const mainColor = originalColor ? powerEmerald : color;
    const stalkColor = originalColor
      ? "#059669"
      : isSolidDark
        ? color
        : color;

    const start = useCallback(async () => {
      if (!scope.current) return;

      // 1. Tactile Plunger Switch: Crisp mechanical press down & spring detent rebound
      const stalkAnim = animate(
        ".power-stalk-group",
        {
          y: [0, 2.2, -0.55, 0.15, 0],
          scaleY: [1, 0.86, 1.08, 0.98, 1],
        },
        {
          duration: 0.65,
          times: [0, 0.24, 0.58, 0.82, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 2. Outer C-Ring + Inner Energy Core: Receives current & expands on ignition
      const ringAnim = animate(
        ".power-ring-assembly",
        {
          scale: [1, 0.94, 1.06, 0.99, 1],
          y: [0, 0.7, -0.25, 0],
        },
        {
          duration: 0.68,
          times: [0, 0.22, 0.56, 0.82, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Radial Ignition Shockwave Ring
      const surgeAnim = animate(
        ".power-surge-wave",
        {
          scale: [0.82, 1.32],
          opacity: [0, 0.75, 0],
        },
        {
          duration: 0.58,
          delay: 0.08,
          ease: "easeOut",
        },
      );

      await Promise.all([stalkAnim, ringAnim, surgeAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;

      try {
       animate(
        ".power-stalk-group",
        { y: 0, scaleY: 1 },
        { type: "spring", stiffness: 400, damping: 22 },
      );
      animate(
        ".power-ring-assembly",
        { scale: 1, y: 0 },
        { type: "spring", stiffness: 360, damping: 24 },
      );
      animate(
        ".power-surge-wave",
        { opacity: 0, scale: 0.82 },
        { duration: 0.15 },
      );
      } catch {}
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2100);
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
        stroke={mainColor}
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
        {/* Expanding Radial Ignition Wave */}
        <motion.circle
          className="power-surge-wave"
          cx="12"
          cy="13"
          r="8.5"
          fill="none"
          stroke={mainColor}
          strokeWidth={strokeWidth * 0.65}
          initial={{ opacity: 0, scale: 0.82 }}
          style={{
            transformBox: "fill-box",
            originX: "center", originY: "center",
            pointerEvents: "none",
          }}
        />

        {/* Power C-Ring + Inner Energy Core (Never blends or swallows the top gap) */}
        <motion.g
          className="power-ring-assembly"
          style={{
            transformBox: "fill-box",
            originX: "center", originY: "center",
            willChange: "transform",
          }}
        >
          {/* Contained Inner Core Disc for Light / Dark / OriginalColor Modes */}
          {(filled || originalColor) && (
            <circle
              cx="12"
              cy="13"
              r="6.2"
              fill={mainColor}
              fillOpacity={isFullFill ? 1 : isSolidDark ? 1 : originalColor ? 0.2 : isLightFill ? 0.2 : 0}
              stroke="none"
            />
          )}

          {/* Outer IEC Power C-Arc (Centered at (12, 13) with a wide, unmistakable top gap) */}
          <path
            d="M17.66 7.34a8 8 0 1 1-11.32 0"
            fill="none"
            stroke={mainColor}
            strokeWidth={strokeWidth * 1.05}
          />
        </motion.g>

        {/* Central Actuating Switch Plunger with Cutout Separation Collar */}
        <motion.g
          className="power-stalk-group"
          style={{
            transformBox: "fill-box",
            originX: "center", originY: "top",
            willChange: "transform",
          }}
        >
          {/* Knockout Collar so the plunger never blends into the filled core in Dark Mode */}
          {(isSolidDark || isLightFill || originalColor) && (
            <line
              x1="12"
              y1="2.5"
              x2="12"
              y2="12.2"
              stroke={cutoutColor}
              strokeWidth={strokeWidth * 2.4}
              data-cutout="stroke"
            />
          )}

          {/* Crisp Vertical Power Plunger Stalk */}
          <line
            x1="12"
            y1="2.5"
            x2="12"
            y2="12"
            stroke={stalkColor}
            strokeWidth={strokeWidth * 1.15}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

PowerIcon.displayName = "PowerIcon";
export default PowerIcon;
