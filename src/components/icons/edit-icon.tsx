"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface EditIconProps extends AnimatedIconProps {}

export const EditIcon = forwardRef<AnimatedIconHandle, EditIconProps>(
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
      // 1. Stylus Pencil Scribble Gesture: Anchored at the tip (4px, 20px)
      const penAnim = animate(
        ".edit-pen",
        {
          rotate: [0, -15, 12, -8, 5, 0],
          x: [0, 1.2, -0.8, 1.0, -0.4, 0],
          y: [0, -0.5, 0.4, -0.2, 0.2, 0],
        },
        {
          duration: 0.85,
          ease: "easeInOut",
          times: [0, 0.18, 0.42, 0.65, 0.84, 1],
        },
      );

      // 2. Baseline Underline Rule: Synchronously draws across under the pencil tip
      const lineAnim = animate(
        ".edit-baseline",
        {
          pathLength: [0.2, 1, 1, 0.2],
          pathOffset: [0, 0, 0.4, 0],
        },
        {
          duration: 0.85,
          ease: "easeInOut",
          times: [0, 0.45, 0.75, 1],
        },
      );

      await Promise.all([penAnim, lineAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".edit-pen",
        { rotate: 0, x: 0, y: 0 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      animate(
        ".edit-baseline",
        { pathLength: 1, pathOffset: 0 },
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
        {/* Baseline Notebook Underline Rule */}
        <motion.path
          className="edit-baseline"
          d="M 11 20 H 21"
          initial={{ pathLength: 1 }}
        />

        {/* Stylus Pencil (Hinged at Nib Tip 4px, 20px) */}
        <motion.g
          className="edit-pen"
          style={{
            transformBox: "view-box",
            originX: "4px", originY: "20px",
            willChange: "transform",
          }}
        >
          {/* Main Pencil Body */}
          <path
            d="M 17 3 A 2.12 2.12 0 0 1 20 6 L 7 19 L 3 21 L 5 17 Z"
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled ? 0.15 : 0}
          />
          {/* Eraser Collar Seam */}
          <line x1="14.5" y1="5.5" x2="17.5" y2="8.5" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

EditIcon.displayName = "EditIcon";
export default EditIcon;
