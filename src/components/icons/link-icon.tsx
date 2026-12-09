"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface LinkIconProps extends AnimatedIconProps {}

export const LinkIcon = forwardRef<AnimatedIconHandle, LinkIconProps>(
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

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Subtle torsional twist as the chain slackens, then snaps rigid on lock
      animate(
        ".link-assembly",
        {
          rotate: [0, -6, 2.5, 0],
          scale: [1, 0.97, 1.03, 1],
        },
        {
          duration: 0.52,
          times: [0, 0.35, 0.72, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // 2. Upper-Right Link: Slackens inward along the 45° axis, then snaps taut into lock
      animate(
        ".link-upper",
        {
          x: [0, -1.4, 0.65, 0],
          y: [0, 1.4, -0.65, 0],
        },
        {
          duration: 0.52,
          times: [0, 0.35, 0.72, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Lower-Left Link: Mirror counter-motion (slackens inward, then pulls taut)
      animate(
        ".link-lower",
        {
          x: [0, 1.4, -0.65, 0],
          y: [0, -1.4, 0.65, 0],
        },
        {
          duration: 0.52,
          times: [0, 0.35, 0.72, 1],
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 4. Tactile Lock Spark: Fires perpendicularly across the interlocking joint at the exact snap moment (t = 0.72)
      animate(
        ".link-spark",
        {
          scale: [0.3, 1.25, 0.8],
          opacity: [0, 1, 0],
        },
        {
          duration: 0.32,
          delay: 0.22,
          times: [0, 0.45, 1],
          ease: "easeOut",
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".link-assembly",
        { rotate: 0, scale: 1 },
        { duration: 0.22, ease: "easeOut" },
      );
      animate(
        ".link-upper, .link-lower",
        { x: 0, y: 0 },
        { duration: 0.22, ease: [0.22, 1, 0.36, 1] },
      );
      animate(
        ".link-spark",
        { scale: 0.3, opacity: 0 },
        { duration: 0.15, ease: "easeOut" },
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
        <motion.g
          className="link-assembly"
          style={{
            originX: "12px", originY: "12px",
            transformBox: "view-box",
          }}
        >
          {/* Upper-Right Interlocking Chain Loop */}
          <motion.path
            className="link-upper"
            d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"
          />

          {/* Lower-Left Interlocking Chain Loop */}
          <motion.path
            className="link-lower"
            d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"
          />

          {/* Micro-Tension Lock Ticks (Perpendicular to the 45° chain axis, only visible on snap) */}
          <motion.g
            className="link-spark"
            initial={{ scale: 0.3, opacity: 0 }}
            style={{
              originX: "12px", originY: "12px",
              transformBox: "view-box",
            }}
          >
            <line x1="7.5" y1="7.5" x2="6.2" y2="6.2" strokeWidth={strokeWidth * 0.85} />
            <line x1="16.5" y1="16.5" x2="17.8" y2="17.8" strokeWidth={strokeWidth * 0.85} />
          </motion.g>
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

LinkIcon.displayName = "LinkIcon";
export default LinkIcon;