"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface SearchIconProps extends AnimatedIconProps {}

export const SearchIcon = forwardRef<AnimatedIconHandle, SearchIconProps>(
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
      style,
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
    const isSolid = isSolidDark || Boolean(originalColor);
    const isLight = filled === "light";
    const glintColor = isSolidDark ? "var(--snapicon-cutout, var(--color-card, #FFFFFF))" : color;

    const start = useCallback(async () => {
      // Smooth circular inspection arc pivoted from the handle
      await animate(
        scope.current,
        {
          x: [0, -1.5, 2, -0.5, 0],
          y: [0, -2, -1, 1, 0],
          rotate: [0, -14, 10, -4, 0],
          scale: [1, 1.08, 1.12, 1.04, 1],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.28, 0.6, 0.84, 1],
        },
      );
    }, [animate, scope]);

    const stop = useCallback(() => {
      // Spring physics prevents snapping when hover ends mid-scan
      animate(
        scope.current,
        { x: 0, y: 0, rotate: 0, scale: 1 },
        { type: "spring", stiffness: 280, damping: 22, mass: 0.6 },
      );
    }, [animate, scope]);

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
        style={{
          transformOrigin: "75% 75%",
          willChange: "transform",
          overflow: "visible",
          ...style,
        }}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={(e: React.MouseEvent<SVGSVGElement>) => {
          if (trigger === "click") start();
          onClick?.(e);
        }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <circle
          cx="11"
          cy="11"
          r="8"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
          strokeWidth={strokeWidth}
        />
        {/* Inner Optical Lens Reflection Glint when filled */}
        {isSolidDark && (
          <path
            d="M 7.5 7.5 A 5 5 0 0 1 14.5 7.5"
            stroke={glintColor}
            strokeWidth={1.8}
            fill="none"
            opacity={0.85}
          />
        )}
        <path d="m21 21-4.3-4.3" />
        </g>
      </motion.svg>
    );
  },
);

SearchIcon.displayName = "SearchIcon";
export default SearchIcon;
