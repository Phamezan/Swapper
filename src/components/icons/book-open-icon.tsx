"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle } from "react";
import { motion, useAnimate } from "motion/react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export interface BookOpenIconProps extends AnimatedIconProps {}

export const BookOpenIcon = forwardRef<AnimatedIconHandle, BookOpenIconProps>(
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
        ".book-left",
        { rotate: [0, -7, 2, 0], x: [0, -0.6, 0] },
        { duration: 0.55, ease: [0.22, 1, 0.36, 1] },
      );
      const right = animate(
        ".book-right",
        { rotate: [0, 7, -2, 0], x: [0, 0.6, 0] },
        { duration: 0.55, delay: 0.05, ease: [0.22, 1, 0.36, 1] },
      );
      await Promise.all([left, right]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
        animate(".book-left, .book-right", { rotate: 0, x: 0 }, { type: "spring", stiffness: 300, damping: 24 });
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
        <motion.path
          className="book-left"
          d="M12 7a4 4 0 0 0-4-4H3a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h6a3 3 0 0 1 3 3V7Z"
          style={{ transformBox: "view-box", originX: "12px", originY: "18px", willChange: "transform" }}
        />
        <motion.path
          className="book-right"
          d="M12 7a4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3V7Z"
          style={{ transformBox: "view-box", originX: "12px", originY: "18px", willChange: "transform" }}
        />
      </motion.svg>
    );
  },
);

BookOpenIcon.displayName = "BookOpenIcon";
export default BookOpenIcon;
