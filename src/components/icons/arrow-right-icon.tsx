"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ArrowRightIconProps extends AnimatedIconProps {}

export const ArrowRightIcon = forwardRef<AnimatedIconHandle, ArrowRightIconProps>(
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
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // Leaves in the direction it points, then arrives from the opposite side.
      // The jump between the two happens while it is invisible.
      await animate(
        ".arrow-assembly",
        { x: [0, 11, -11, 0], opacity: [1, 0, 0, 1] },
        { duration: 0.72, ease: "easeInOut", times: [0, 0.46, 0.47, 1] },
      );
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      animate(".arrow-assembly", { x: 0, opacity: 1 }, { duration: 0.2 });
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1800);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (trigger === "click") {
        start();
      }
      onClick?.(e);
    };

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
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        {/* Trailing Acceleration Jet Line */}
        <motion.line
          className="arrow-jet"
          x1="1"
          y1="12"
          x2="5"
          y2="12"
          stroke={color}
          strokeWidth={Math.max(1, strokeWidth * 0.7)}
          initial={{ opacity: 0 }}
        />

        {/* Master Arrow Assembly */}
        <motion.g
          className="arrow-assembly"
          style={{
            transformBox: "view-box",
            originX: "4px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Main Horizontal Shaft */}
          <line x1="5" y1="12" x2="19" y2="12" />

          {/* Articulated Chevron Arrowhead */}
          <motion.path
            className="arrow-head"
            d="M 12 5 L 19 12 L 12 19"
            style={{
              transformBox: "view-box",
              originX: "19px", originY: "12px",
              willChange: "transform",
            }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ArrowRightIcon.displayName = "ArrowRightIcon";
export default ArrowRightIcon;
