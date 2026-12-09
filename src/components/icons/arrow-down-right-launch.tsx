"use client";

import {
  forwardRef,
  useImperativeHandle,
  useCallback,
  useEffect,
  useId,
} from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ArrowDownRightLaunchIconProps extends AnimatedIconProps {}

export const ArrowDownRightLaunchIcon = forwardRef<
  AnimatedIconHandle,
  ArrowDownRightLaunchIconProps
>(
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
    const filled = (isLightTone ? "dark" : filledProp) as typeof filledProp;
    const [scope, animate] = useAnimate();
    const clipId = useId();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // Leaves in the direction it points, then arrives from the opposite side.
      // The jump between the two happens while it is invisible.
      await animate(
        ".lchdr-arr",
        { x: [0, 9, -9, 0], y: [0, 9, -9, 0], opacity: [1, 0, 0, 1] },
        { duration: 0.72, ease: "easeInOut", times: [0, 0.46, 0.47, 1] },
      );
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      animate(".lchdr-arr", { x: 0, y: 0, opacity: 1 }, { duration: 0.2 });
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2200);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (trigger === "click") start();
      onClick?.(e);
    };

    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const strokeCol = originalColor ? "#10B981" : color;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={isSolidDark ? strokeWidth * 1.15 : strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={`inline-block select-none ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          <clipPath id={clipId}>
            <rect x="2" y="2" width="20" height="20" rx="3" />
          </clipPath>
        </defs>

        <g clipPath={`url(#${clipId})`}>
          <motion.g
            className="lchdr-arr"
            stroke={strokeCol}
            style={{ willChange: "transform, opacity" }}
          >
            <line x1="6.5" y1="6.5" x2="17.5" y2="17.5" />
            <polyline points="8.5 17.5 17.5 17.5 17.5 8.5" fill="none" />
          </motion.g>
        </g>
        </g>
      </motion.svg>
    );
  },
);

ArrowDownRightLaunchIcon.displayName = "ArrowDownRightLaunchIcon";
export default ArrowDownRightLaunchIcon;
