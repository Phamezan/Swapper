"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface CircleDotIconProps extends AnimatedIconProps {}

export const CircleDotIcon = forwardRef<AnimatedIconHandle, CircleDotIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.75,
      className = "",
      trigger = "hover",
      filled: _filled,
      originalColor: _originalColor,
      cutoutColor: _cutoutColor,
      onClick,
      ...props
    },
    ref,
  ) => {
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;
      const outer = animate(
        ".cdot-ring",
        { scale: [1, 1.09, 0.96, 1] },
        { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
      );
      const inner = animate(
        ".cdot-core",
        { scale: [1, 1.65, 0.85, 1] },
        { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
      );
      await Promise.all([outer, inner]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".cdot-ring, .cdot-core", { scale: 1 }, { type: "spring", stiffness: 320, damping: 22 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({ startAnimation: start, stopAnimation: stop }));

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
        <motion.circle
          className="cdot-ring"
          cx="12"
          cy="12"
          r="10"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />
        <motion.circle
          className="cdot-core"
          cx="12"
          cy="12"
          r="1.5"
          fill={color}
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />
      </motion.svg>
    );
  },
);

CircleDotIcon.displayName = "CircleDotIcon";
export default CircleDotIcon;
