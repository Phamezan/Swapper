"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface PlusIconProps extends AnimatedIconProps {}

export const PlusIcon = forwardRef<AnimatedIconHandle, PlusIconProps>(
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
      // 1. Crosshair 90° Ratchet Turn & Kinetic Pop
      const turnAnim = animate(
        ".plus-assembly",
        {
          rotate: [0, -18, 104, 88, 90],
          scale: [1, 0.9, 1.15, 0.97, 1],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.16, 0.6, 0.84, 1],
        },
      );

      // 2. Vertical Bar: Decoupled elongation pulse
      const vBarAnim = animate(
        ".plus-v-bar",
        {
          scaleY: [1, 1.25, 0.92, 1.06, 1],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.25, 0.55, 0.8, 1],
        },
      );

      // 3. Horizontal Bar: Decoupled elongation pulse (staggered)
      const hBarAnim = animate(
        ".plus-h-bar",
        {
          scaleX: [1, 1.25, 0.92, 1.06, 1],
        },
        {
          duration: 0.68,
          delay: 0.08,
          ease: "easeInOut",
          times: [0, 0.25, 0.55, 0.8, 1],
        },
      );

      await Promise.all([turnAnim, vBarAnim, hBarAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".plus-assembly",
        { rotate: 0, scale: 1 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
      );
      animate(
        ".plus-v-bar, .plus-h-bar",
        { scaleY: 1, scaleX: 1 },
        { duration: 0.2 },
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
        <motion.g
          className="plus-assembly"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Vertical Crossbar */}
          <motion.line
            className="plus-v-bar"
            x1="12"
            y1="5"
            x2="12"
            y2="19"
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "12px",
            }}
          />

          {/* Horizontal Crossbar */}
          <motion.line
            className="plus-h-bar"
            x1="5"
            y1="12"
            x2="19"
            y2="12"
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "12px",
            }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

PlusIcon.displayName = "PlusIcon";
export default PlusIcon;
