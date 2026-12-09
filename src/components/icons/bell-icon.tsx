"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

const BELL_BODY = "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9 Z";

export interface BellIconProps extends AnimatedIconProps {}

export const BellIcon = forwardRef<AnimatedIconHandle, BellIconProps>(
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
    const [scope, animate] = useAnimate();
    const rawId = useId();
    const clipId = `bell-clip-${rawId.replace(/:/g, "")}`;

    const isFilledActive = Boolean(filled || originalColor);
    const bellStroke = originalColor ? "#D97706" : color;
    const liquidColor = originalColor ? "#F59E0B" : color;
    const clapperColor = originalColor ? "#B45309" : color;

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Fluid slosh only if toggled to fill
      if (isFilledActive) {
        animate(
          ".bell-water",
          {
            y: [0, -1, 0.5, 0],
            x: [0, -14, -6, -10],
          },
          {
            duration: 0.65,
            ease: [0.22, 1, 0.36, 1],
          },
        );
      }

      // 2. Bell body swings back and forth
      const bodyAnim = animate(
        ".bell-body",
        {
          rotate: [0, -18, 14, -10, 6, -2, 0],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
        },
      );

      // 3. Clapper wiggles with slight delay
      const clapperAnim = animate(
        ".bell-clapper",
        {
          x: [0, -3, 3, -2, 1, 0],
        },
        {
          duration: 0.65,
          delay: 0.05,
          ease: "easeInOut",
        },
      );

      await Promise.all([bodyAnim, clapperAnim]);
    }, [animate, isFilledActive]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".bell-body",
        { rotate: 0 },
        { type: "spring", stiffness: 300, damping: 20 },
      );
      animate(
        ".bell-clapper",
        { x: 0 },
        { type: "spring", stiffness: 350, damping: 25 },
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
        className={`inline-block select-none transition-colors ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          <clipPath id={clipId}>
            <path d={BELL_BODY} />
          </clipPath>
        </defs>

        <motion.g
          className="bell-body"
          style={{ transformBox: "view-box", originX: "12px", originY: "3px", willChange: "transform" }}
        >
          {/* Hydrodynamic Liquid Wave Fill: visible only when toggled to fill */}
          {isFilledActive && (
            <g clipPath={`url(#${clipId})`}>
              <motion.path
                className="bell-water"
                d="M 0 3 C 4 0.5, 8 5.5, 12 3 C 16 0.5, 20 5.5, 24 3 C 28 0.5, 32 5.5, 36 3 C 40 0.5, 44 5.5, 48 3 L 48 32 L 0 32 Z"
                fill={liquidColor}
                stroke="none"
                initial={{ y: 0, x: 0 }}
              />
            </g>
          )}

          {/* Crisp Vector Bell Contour */}
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" stroke={bellStroke} />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" className="bell-clapper" stroke={clapperColor} />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

BellIcon.displayName = "BellIcon";
export default BellIcon;
