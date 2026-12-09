"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface TrophyIconProps extends AnimatedIconProps {}

export const TrophyIcon = forwardRef<AnimatedIconHandle, TrophyIconProps>(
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
        ".trophy-cup",
        { y: [0, -2.2, 0.4, 0], rotate: [0, -7, 6, -2, 0], scale: [1, 1.06, 1] },
        { duration: 0.62, ease: [0.22, 1, 0.36, 1] },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".trophy-cup", { y: 0, rotate: 0, scale: 1 }, { type: "spring", stiffness: 320, damping: 22 });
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
        <path d="M8 21h8" />
        <motion.g
          className="trophy-cup"
          style={{ transformBox: "view-box", originX: "12px", originY: "17px", willChange: "transform" }}
        >
          <path d="M12 17v4" />
          <path d="M7 4h10v5a5 5 0 0 1-10 0z" />
          <path d="M17 5h3v2a4 4 0 0 1-4 4" />
          <path d="M7 5H4v2a4 4 0 0 0 4 4" />
        </motion.g>
      </motion.svg>
    );
  },
);

TrophyIcon.displayName = "TrophyIcon";
export default TrophyIcon;
