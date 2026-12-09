"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface RotateCcwIconProps extends AnimatedIconProps {}

export const RotateCcwIcon = forwardRef<AnimatedIconHandle, RotateCcwIconProps>(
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
      // Full 360-degree counter-clockwise kinetic revolution with spring settle
      await animate(
        ".rotate-ccw-assembly",
        {
          rotate: [0, 20, -380, -356, -360],
          scale: [1, 0.94, 1.08, 0.98, 1],
        },
        {
          duration: 0.88,
          ease: "easeInOut",
          times: [0, 0.18, 0.72, 0.88, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".rotate-ccw-assembly",
        { rotate: 0, scale: 1 },
        { type: "spring", stiffness: 320, damping: 24 },
      );
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1900);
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
        {/* Counter-Clockwise Rotating Assembly — Centered at (12px, 12px) */}
        <motion.g
          className="rotate-ccw-assembly"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Counter-Clockwise Arc */}
          <path
            d="M 3 12 A 9 9 0 1 0 12 3 A 9.75 9.75 0 0 0 5.26 5.74 L 3 8"
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
          />
          {/* Arrowhead */}
          <polyline
            points="3 3 3 8 8 8"
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

RotateCcwIcon.displayName = "RotateCcwIcon";
export default RotateCcwIcon;
