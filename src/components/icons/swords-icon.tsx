"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface SwordsIconProps extends AnimatedIconProps {}

export const SwordsIcon = forwardRef<AnimatedIconHandle, SwordsIconProps>(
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
      const left = animate(
        ".sword-left",
        { rotate: [0, -14, 7, -2, 0], x: [0, -1.2, 0.8, 0] },
        { duration: 0.56, ease: [0.22, 1, 0.36, 1], times: [0, 0.3, 0.62, 0.85, 1] },
      );
      const right = animate(
        ".sword-right",
        { rotate: [0, 14, -7, 2, 0], x: [0, 1.2, -0.8, 0] },
        { duration: 0.56, ease: [0.22, 1, 0.36, 1], times: [0, 0.3, 0.62, 0.85, 1] },
      );
      await Promise.all([left, right]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".sword-left, .sword-right", { rotate: 0, x: 0 }, { type: "spring", stiffness: 320, damping: 24 });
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
        <motion.g
          className="sword-left"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px", willChange: "transform" }}
        >
          <path d="M14.5 17.5 3 6V3h3l11.5 11.5" />
          <path d="m13 19 6-6" />
          <path d="m16 16 4 4" />
          <path d="m19 21 2-2" />
        </motion.g>
        <motion.g
          className="sword-right"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px", willChange: "transform" }}
        >
          <path d="M9.5 6.5 14 2h3v3l-4.5 4.5" />
          <path d="m5 13 6 6" />
          <path d="m8 16-4 4" />
          <path d="m3 19 2 2" />
        </motion.g>
      </motion.svg>
    );
  },
);

SwordsIcon.displayName = "SwordsIcon";
export default SwordsIcon;
