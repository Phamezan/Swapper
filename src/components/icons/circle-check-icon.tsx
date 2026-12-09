"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface CircleCheckIconProps extends AnimatedIconProps {}

export const CircleCheckIcon = forwardRef<AnimatedIconHandle, CircleCheckIconProps>(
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

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Circle rim squashes slightly with anticipation, then expands with elastic snap
      const circleAnim = animate(
        ".circle-check-rim",
        {
          scale: [1, 0.92, 1.07, 0.98, 1],
          rotate: [0, -15, 12, -4, 0],
        },
        {
          duration: 0.7,
          ease: "easeOut",
        },
      );

      // 2. Checkmark pops out from center with dynamic path stroke and overshoot
      const checkAnim = animate(
        ".circle-check-path",
        {
          pathLength: [0, 1],
          scale: [0.5, 1.25, 0.95, 1],
          opacity: [0.2, 1, 1, 1],
        },
        {
          duration: 0.55,
          delay: 0.1,
          ease: "backOut",
        },
      );

      await Promise.all([circleAnim, checkAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".circle-check-rim", { scale: 1, rotate: 0 }, { duration: 0.25 });
      animate(".circle-check-path", { pathLength: 1, scale: 1, opacity: 1 }, { duration: 0.2 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2000);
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
    const cutoutColor = isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : color;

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
        <motion.circle
          className="circle-check-rim"
          cx="12"
          cy="12"
          r="10"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />
        <motion.path
          className="circle-check-path"
          d="m9 12 2 2 4-4"
          stroke={cutoutColor}
          data-cutout={isSolid ? "stroke" : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform, opacity",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

CircleCheckIcon.displayName = "CircleCheckIcon";
export default CircleCheckIcon;
