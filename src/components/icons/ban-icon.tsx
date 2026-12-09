"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface BanIconProps extends AnimatedIconProps {}

export const BanIcon = forwardRef<AnimatedIconHandle, BanIconProps>(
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
      const ring = animate(
        ".ban-ring",
        { scale: [1, 1.08, 0.96, 1], rotate: [0, -8, 6, 0] },
        { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
      );
      const slash = animate(
        ".ban-slash",
        { pathLength: [0, 1], opacity: [0.4, 1] },
        { duration: 0.4, ease: "easeOut" },
      );
      await Promise.all([ring, slash]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".ban-ring", { scale: 1, rotate: 0 }, { type: "spring", stiffness: 320, damping: 24 });
        animate(".ban-slash", { pathLength: 1, opacity: 1 }, { duration: 0.2 });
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
          className="ban-ring"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px", willChange: "transform" }}
        >
          <circle cx="12" cy="12" r="10" />
          <motion.path className="ban-slash" d="m4.9 4.9 14.2 14.2" />
        </motion.g>
      </motion.svg>
    );
  },
);

BanIcon.displayName = "BanIcon";
export default BanIcon;
