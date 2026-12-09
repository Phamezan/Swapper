"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface SlidersHorizontalIconProps extends AnimatedIconProps {}

export const SlidersHorizontalIcon = forwardRef<AnimatedIconHandle, SlidersHorizontalIconProps>(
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
      // 1. Top slider pin glides smoothly along rail
      const slider1 = animate(
        ".slider-pin-1",
        {
          x: [0, -5, 3, -1, 0],
          scaleY: [1, 1.15, 0.95, 1],
        },
        {
          duration: 0.8,
          ease: "easeInOut",
        },
      );

      // 2. Middle slider pin glides in opposing direction
      const slider2 = animate(
        ".slider-pin-2",
        {
          x: [0, 6, -3, 1, 0],
          scaleY: [1, 1.15, 0.95, 1],
        },
        {
          duration: 0.85,
          delay: 0.08,
          ease: "easeInOut",
        },
      );

      // 3. Bottom slider pin glides with staggered rhythm
      const slider3 = animate(
        ".slider-pin-3",
        {
          x: [0, -4, 2, -0.5, 0],
          scaleY: [1, 1.15, 0.95, 1],
        },
        {
          duration: 0.8,
          delay: 0.16,
          ease: "easeInOut",
        },
      );

      await Promise.all([slider1, slider2, slider3]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".slider-pin", { x: 0, scaleY: 1 }, { duration: 0.25 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2200);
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
        {/* Rail 1 (Top) */}
        <line x1="21" y1="4" x2="3" y2="4" stroke={color} strokeWidth={strokeWidth} opacity="0.4" />
        <motion.line
          className="slider-pin slider-pin-1"
          x1="14"
          y1="2"
          x2="14"
          y2="6"
          stroke={color}
          strokeWidth={strokeWidth * 1.3}
          style={{
            transformBox: "view-box",
            originX: "14px", originY: "4px",
            willChange: "transform",
          }}
        />

        {/* Rail 2 (Middle) */}
        <line x1="21" y1="12" x2="3" y2="12" stroke={color} strokeWidth={strokeWidth} opacity="0.4" />
        <motion.line
          className="slider-pin slider-pin-2"
          x1="8"
          y1="10"
          x2="8"
          y2="14"
          stroke={color}
          strokeWidth={strokeWidth * 1.3}
          style={{
            transformBox: "view-box",
            originX: "8px", originY: "12px",
            willChange: "transform",
          }}
        />

        {/* Rail 3 (Bottom) */}
        <line x1="21" y1="20" x2="3" y2="20" stroke={color} strokeWidth={strokeWidth} opacity="0.4" />
        <motion.line
          className="slider-pin slider-pin-3"
          x1="16"
          y1="18"
          x2="16"
          y2="22"
          stroke={color}
          strokeWidth={strokeWidth * 1.3}
          style={{
            transformBox: "view-box",
            originX: "16px", originY: "20px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

SlidersHorizontalIcon.displayName = "SlidersHorizontalIcon";
export default SlidersHorizontalIcon;
