"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface MinusIconProps extends AnimatedIconProps {}

export const MinusIcon = forwardRef<AnimatedIconHandle, MinusIconProps>(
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
      // 1. Elastic Taut-String Snap: Compression -> High-velocity elongation -> Damped bounce
      await animate(
        ".minus-bar",
        {
          scaleX: [1, 0.72, 1.28, 0.94, 1.04, 1],
          scaleY: [1, 1.38, 0.78, 1.1, 0.96, 1],
          y: [0, 1.2, -1.5, 0.6, -0.2, 0],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.16, 0.45, 0.7, 0.86, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".minus-bar",
        { scaleX: 1, scaleY: 1, y: 0 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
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
        <motion.line
          className="minus-bar"
          x1="5"
          y1="12"
          x2="19"
          y2="12"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

MinusIcon.displayName = "MinusIcon";
export default MinusIcon;
