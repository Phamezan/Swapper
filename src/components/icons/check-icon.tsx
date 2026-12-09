"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface CheckIconProps extends AnimatedIconProps {}

export const CheckIcon = forwardRef<AnimatedIconHandle, CheckIconProps>(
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
      // 1. Calligraphic Ink Path Draw: Subtle dip & draw so checkmark never vanishes completely
      const pathAnim = animate(
        ".check-path",
        {
          pathLength: [0.25, 1],
          opacity: [0.7, 1],
        },
        {
          duration: 0.55,
          ease: "easeInOut",
        },
      );

      // 2. Apex Impact Squish & Spring Pop
      const scaleAnim = animate(
        ".check-assembly",
        {
          scale: [0.92, 0.92, 1.15, 0.97, 1],
          y: [0, 0.8, -1.5, 0.4, 0],
        },
        {
          duration: 0.72,
          ease: "easeInOut",
          times: [0, 0.25, 0.55, 0.8, 1],
        },
      );

      // 3. Victory Glint Sparkle at Apex Tip (t = 0.5)
      const sparkAnim = animate(
        ".check-spark",
        {
          scale: [0, 1.3, 0],
          opacity: [0, 1, 0],
        },
        {
          duration: 0.42,
          delay: 0.38,
          ease: "easeOut",
        },
      );

      await Promise.all([pathAnim, scaleAnim, sparkAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".check-path",
        { pathLength: 1, opacity: 1 },
        { duration: 0.2 },
      );
      animate(
        ".check-assembly",
        { scale: 1, y: 0 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
      );
      animate(
        ".check-spark",
        { scale: 0, opacity: 0 },
        { duration: 0.15 },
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
        className={`inline-block select-none ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        {/* Victory Glint Sparkle at Apex Tip (20px, 6px) */}
        <motion.path
          className="check-spark"
          d="M 20 6 C 20 6.6 20.3 7 21 7 C 20.3 7 20 7.4 20 8 C 20 7.4 19.7 7 19 7 C 19.7 7 20 6.6 20 6 Z"
          fill={color}
          stroke="none"
          initial={{ scale: 0, opacity: 0 }}
          style={{ transformBox: "view-box", originX: "20px", originY: "7px" }}
        />

        <motion.g
          className="check-assembly"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "14px",
            willChange: "transform",
          }}
        >
          {/* Pristine Single Checkmark Path */}
          <motion.path
            className="check-path"
            d="M 4 12.5 L 9.5 18 L 20 6"
            initial={{ pathLength: 1 }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

CheckIcon.displayName = "CheckIcon";
export default CheckIcon;
