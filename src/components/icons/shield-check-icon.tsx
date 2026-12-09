"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

const SHIELD_PATH =
  "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";

export interface ShieldCheckIconProps extends AnimatedIconProps {}

export const ShieldCheckIcon = forwardRef<AnimatedIconHandle, ShieldCheckIconProps>(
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
    const rawId = useId();
    const clipId = `shield-check-clip-${rawId.replace(/:/g, "")}`;

    const isSolid = filled === "dark" || filled === true;
    const isFilledActive = Boolean(filled || originalColor);
    const liquidColor = color;

    const checkmarkColor = isSolid
      ? "var(--snapicon-cutout, var(--card, #FFFFFF))"
      : color;

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Fluid slosh only if toggled to fill
      if (isFilledActive) {
        animate(
          ".shield-water",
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

      // 2. Shield container flexes with defensive armor pulse
      animate(
        ".shield-body",
        {
          scale: [1, 1.08, 0.96, 1.02, 1],
        },
        {
          duration: 0.5,
          ease: "easeOut",
        },
      );

      // 3. Checkmark draws itself energetically via pathLength
      animate(
        ".shield-check",
        {
          pathLength: [0, 1],
          opacity: [0, 1],
        },
        {
          duration: 0.42,
          delay: 0.1,
          ease: [0.16, 1, 0.3, 1],
        },
      );
    }, [animate, isFilledActive]);

    const stop = useCallback(async () => {
      if (!scope.current) return;
      try {
       animate(".shield-body", { scale: 1 }, { duration: 0.2, ease: "easeOut" });
      animate(".shield-check", { pathLength: 1, opacity: 1 }, { duration: 0.2, ease: "easeOut" });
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
            <path d={SHIELD_PATH} />
          </clipPath>
        </defs>

        {/* Liquid Wave Fill: visible only when toggled to fill */}
        {isFilledActive && (
          <g clipPath={`url(#${clipId})`}>
            <motion.path
              className="shield-water"
              d="M 0 3 C 4 0.5, 8 5.5, 12 3 C 16 0.5, 20 5.5, 24 3 C 28 0.5, 32 5.5, 36 3 C 40 0.5, 44 5.5, 48 3 L 48 32 L 0 32 Z"
              fill={liquidColor}
              fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
              stroke="none"
              initial={{ y: 0, x: 0 }}
            />
          </g>
        )}

        {/* Shield Contour */}
        <motion.path
          className="shield-body"
          d={SHIELD_PATH}
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />

        {/* Dynamic Verification Checkmark — High contrast against filled background */}
        <motion.path
          className="shield-check"
          d="m9 12 2 2 4-4"
          stroke={checkmarkColor}
          data-cutout={isSolid ? "stroke" : undefined}
          strokeWidth={isFilledActive ? Math.max(2.6, strokeWidth) : strokeWidth}
          initial={{ pathLength: 1, opacity: 1 }}
        />
        </g>
      </motion.svg>
    );
  },
);

ShieldCheckIcon.displayName = "ShieldCheckIcon";
export default ShieldCheckIcon;
