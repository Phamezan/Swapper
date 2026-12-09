"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface MoreHorizontalIconProps extends AnimatedIconProps {}

const DOTS: [number, number][] = [
  [5, 0],
  [12, 0.08],
  [19, 0.16],
];

export const MoreHorizontalIcon = forwardRef<AnimatedIconHandle, MoreHorizontalIconProps>(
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
        DOTS.map(([, delay], idx) =>
          animate(
            `.more-dot-${idx}`,
            { y: [0, -2.4, 0.5, 0], scale: [1, 1.25, 1] },
            { duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] },
          ),
        ),
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".more-dot", { y: 0, scale: 1 }, { type: "spring", stiffness: 350, damping: 22 });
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
        {DOTS.map(([cx], idx) => (
          <motion.circle
            key={idx}
            className={`more-dot more-dot-${idx}`}
            cx={cx}
            cy="12"
            r="1.25"
            fill={color}
            stroke="none"
            style={{ transformBox: "view-box", originX: `${cx}px`, originY: "12px" }}
          />
        ))}
      </motion.svg>
    );
  },
);

MoreHorizontalIcon.displayName = "MoreHorizontalIcon";
export default MoreHorizontalIcon;
