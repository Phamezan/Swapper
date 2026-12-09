"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface CopyIconProps extends AnimatedIconProps {}

export const CopyIcon = forwardRef<AnimatedIconHandle, CopyIconProps>(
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
    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const isSolid = isSolidDark || Boolean(originalColor);
    const isLight = filled === "light";

    const start = useCallback(async () => {
      if (!scope.current) return;
      // Front sheet slides down and right, back sheet scales
      animate(
        ".copy-front",
        {
          x: [0, 2, 0],
          y: [0, -2, 0],
        },
        {
          duration: 0.45,
          ease: "easeInOut",
        },
      );

      animate(
        ".copy-back",
        {
          x: [0, -1.5, 0],
          y: [0, 1.5, 0],
        },
        {
          duration: 0.45,
          ease: "easeInOut",
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".copy-front, .copy-back",
        { x: 0, y: 0 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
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
        {/* Back Sheet */}
        <motion.rect
          className="copy-back"
          width="14"
          height="14"
          x="8"
          y="8"
          rx="2"
          ry="2"
          fill={isSolid ? color : "none"} fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
          stroke={color}
          strokeWidth={strokeWidth}
        />

        {/* Front Sheet */}
        {isSolid ? (
          <motion.rect
            className="copy-front"
            width="13"
            height="13"
            x="3"
            y="3"
            rx="2"
            ry="2"
            fill={color}
            stroke="var(--snapicon-cutout, var(--color-card, #FFFFFF))"
            strokeWidth={2}
          />
        ) : (
          <motion.path
            className="copy-front"
            d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
          />
        )}
        </g>
      </motion.svg>
    );
  },
);

CopyIcon.displayName = "CopyIcon";
export default CopyIcon;
