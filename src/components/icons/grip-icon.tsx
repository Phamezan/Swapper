"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface GripIconProps extends AnimatedIconProps {}

const DOTS: [number, number, number][] = [
  [9, 6, 0],
  [15, 6, 0.05],
  [9, 12, 0.09],
  [15, 12, 0.14],
  [9, 18, 0.18],
  [15, 18, 0.23],
];

export const GripIcon = forwardRef<AnimatedIconHandle, GripIconProps>(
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
      await Promise.all(
        DOTS.map(([, , delay], idx) =>
          animate(
            `.grip-dot-${idx}`,
            { scale: [1, 1.45, 0.9, 1], opacity: [1, 0.45, 1] },
            { duration: 0.48, delay, ease: "easeInOut" },
          ),
        ),
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".grip-dot", { scale: 1, opacity: 1 }, { duration: 0.2 });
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
        {DOTS.map(([cx, cy], idx) => (
          <motion.circle
            key={idx}
            className={`grip-dot grip-dot-${idx}`}
            cx={cx}
            cy={cy}
            r={1.15}
            fill={color}
            stroke="none"
            style={{ transformBox: "view-box", originX: `${cx}px`, originY: `${cy}px` }}
          />
        ))}
      </motion.svg>
    );
  },
);

GripIcon.displayName = "GripIcon";
export default GripIcon;
