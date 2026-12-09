"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface SquareIconProps extends AnimatedIconProps {}

export const SquareIcon = forwardRef<AnimatedIconHandle, SquareIconProps>(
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
      await animate(
        ".square-frame",
        { scale: [1, 1.12, 0.96, 1] },
        { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".square-frame", { scale: 1 }, { type: "spring", stiffness: 340, damping: 24 });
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
        <motion.rect
          className="square-frame"
          width="18"
          height="18"
          x="3"
          y="3"
          rx="2"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />
      </motion.svg>
    );
  },
);

SquareIcon.displayName = "SquareIcon";
export default SquareIcon;
