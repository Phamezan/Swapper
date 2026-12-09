"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface PanelRightOpenIconProps extends AnimatedIconProps {}

export const PanelRightOpenIcon = forwardRef<AnimatedIconHandle, PanelRightOpenIconProps>(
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
      const chev = animate(
        ".panel-chevron",
        { x: [0, -2.2, 0.4, 0] },
        { duration: 0.48, ease: [0.22, 1, 0.36, 1] },
      );
      const rail = animate(
        ".panel-rail",
        { x: [0, -1, 0] },
        { duration: 0.48, ease: [0.22, 1, 0.36, 1] },
      );
      await Promise.all([chev, rail]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".panel-chevron, .panel-rail", { x: 0 }, { type: "spring", stiffness: 320, damping: 24 });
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
        <rect width="18" height="18" x="3" y="3" rx="2" />
        <motion.path className="panel-rail" d="M15 3v18" />
        <motion.path className="panel-chevron" d="m10 15-3-3 3-3" />
      </motion.svg>
    );
  },
);

PanelRightOpenIcon.displayName = "PanelRightOpenIcon";
export default PanelRightOpenIcon;
