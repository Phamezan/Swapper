"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface MaximizeIconProps extends AnimatedIconProps {}

export const MaximizeIcon = forwardRef<AnimatedIconHandle, MaximizeIconProps>(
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
      // Crisp window-expansion outward slide with slight anticipation draw and smooth lock
      const tl = animate(
        ".max-tl",
        { x: [0, 0.5, -3, -2.6, -3], y: [0, 0.5, -3, -2.6, -3] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );
      const tr = animate(
        ".max-tr",
        { x: [0, -0.5, 3, 2.6, 3], y: [0, 0.5, -3, -2.6, -3] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );
      const bl = animate(
        ".max-bl",
        { x: [0, 0.5, -3, -2.6, -3], y: [0, -0.5, 3, 2.6, 3] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );
      const br = animate(
        ".max-br",
        { x: [0, -0.5, 3, 2.6, 3], y: [0, -0.5, 3, 2.6, 3] },
        { duration: 0.55, ease: "easeInOut", times: [0, 0.15, 0.7, 0.88, 1] },
      );

      await Promise.all([tl, tr, bl, br]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".max-tl, .max-tr, .max-bl, .max-br",
        { x: 0, y: 0 },
        { type: "spring", stiffness: 350, damping: 26, mass: 0.6 },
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
        <motion.path
          className="max-tl"
          d="M8 3H5a2 2 0 0 0-2 2v3"
          style={{ willChange: "transform" }}
        />
        <motion.path
          className="max-tr"
          d="M21 8V5a2 2 0 0 0-2-2h-3"
          style={{ willChange: "transform" }}
        />
        <motion.path
          className="max-bl"
          d="M3 16v3a2 2 0 0 0 2 2h3"
          style={{ willChange: "transform" }}
        />
        <motion.path
          className="max-br"
          d="M16 21h3a2 2 0 0 0 2-2v-3"
          style={{ willChange: "transform" }}
        />
        </g>
      </motion.svg>
    );
  },
);

MaximizeIcon.displayName = "MaximizeIcon";
export default MaximizeIcon;
