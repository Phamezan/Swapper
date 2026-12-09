"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect, useRef } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface BookmarkIconProps extends AnimatedIconProps {
  /** Optional controlled bookmarked state. If provided, bookmark fills and stays filled when true. */
  isBookmarked?: boolean;
}

// Strictly contained inside the 24x24 viewBox so nothing leaks past the icon bounds
const RIBBON_REST =
  "M19 21 L12 17 L5 21 V5 A2 2 0 0 1 7 3 H17 A2 2 0 0 1 19 5 Z";
const RIBBON_PULL =
  "M19 22.3 L12 18.6 L5 22.3 V5 A2 2 0 0 1 7 3 H17 A2 2 0 0 1 19 5 Z";
const RIBBON_SETTLE =
  "M19 20.4 L12 16.3 L5 20.4 V5 A2 2 0 0 1 7 3 H17 A2 2 0 0 1 19 5 Z";

export const BookmarkIcon = forwardRef<AnimatedIconHandle, BookmarkIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      filled: filledProp = false,
      isBookmarked,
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
    const [scope, animate] = useAnimate();
    const rawId = useId();
    const clipId = `bookmark-clip-${rawId.replace(/:/g, "")}`;

    const isFilledActive = Boolean(isBookmarked !== undefined ? isBookmarked : (filled || originalColor));
    const isFirstRender = useRef(true);
    const bookmarkStroke = originalColor ? "#1D4ED8" : color;
    const liquidColor = originalColor ? "#3B82F6" : color;

    useEffect(() => {
      if (isFirstRender.current) {
        isFirstRender.current = false;
        return;
      }
      if (isFilledActive) {
        animate(
          ".bookmark-water",
          { y: 0, x: -14 },
          { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
        );
      } else {
        animate(
          ".bookmark-water",
          { y: 22, x: 0 },
          { duration: 0.38, ease: [0.4, 0, 0.2, 1] },
        );
      }
    }, [animate, isFilledActive]);

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Water Fill: Rises from below the swallowtail tips to the top of the bookmark on hover
      animate(
        ".bookmark-water",
        {
          y: [22, 0],
          x: [0, -14],
        },
        {
          duration: 0.68,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 2. Synchronized outline kinetic morph
      animate(
        ".bookmark-shape",
        {
          d: [RIBBON_REST, RIBBON_PULL, RIBBON_SETTLE, RIBBON_REST],
        },
        {
          duration: 0.7,
          times: [0, 0.38, 0.72, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".bookmark-shape",
        { d: RIBBON_REST },
        { duration: 0.3, ease: [0.22, 1, 0.36, 1] },
      );

      // Smoothly drain the water level back down if not permanently filled
      if (!isFilledActive) {
        animate(
          ".bookmark-water",
          { y: 22, x: 0 },
          { duration: 0.38, ease: [0.4, 0, 0.2, 1] },
        );
      }
      } catch {}
    }, [animate, isFilledActive]);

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
        stroke={bookmarkStroke}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`inline-block select-none transition-colors ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" && !isFilledActive ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          <clipPath id={clipId}>
            <motion.path
              className="bookmark-shape"
              d={RIBBON_REST}
              initial={{ d: RIBBON_REST }}
            />
          </clipPath>
        </defs>

        {/* Clipped Liquid Wave Fill: surges with theme dark/current color on hover */}
        <g clipPath={`url(#${clipId})`}>
          <motion.path
            className="bookmark-water"
            d="M 0 3 C 4 0.5, 8 5.5, 12 3 C 16 0.5, 20 5.5, 24 3 C 28 0.5, 32 5.5, 36 3 C 38 1.8, 40 3, 42 3 L 42 28 L 0 28 Z"
            fill={liquidColor}
            stroke="none"
            initial={{ y: isFilledActive ? 0 : 22, x: 0 }}
          />
        </g>

        {/* Crisp Outer Ribbon Stroke */}
        <motion.path
          className="bookmark-shape"
          d={RIBBON_REST}
          initial={{ d: RIBBON_REST }}
        />
        </g>
      </motion.svg>
    );
  },
);

BookmarkIcon.displayName = "BookmarkIcon";
export default BookmarkIcon;