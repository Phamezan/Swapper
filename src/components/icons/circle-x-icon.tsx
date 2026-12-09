"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface CircleXIconProps extends AnimatedIconProps {}

export const CircleXIcon = forwardRef<AnimatedIconHandle, CircleXIconProps>(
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
    // Solid and Light fill fully; Colour keeps the artwork's own tones.
    const isFullFill = (filled === "dark" || filled === true) && !originalColor;
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Circle rim undergoes a firm rejection shudder
      const rimAnim = animate(
        ".circle-x-rim",
        {
          x: [0, -3.5, 3.5, -2, 1.5, 0],
          rotate: [0, -6, 6, -3, 1, 0],
        },
        {
          duration: 0.6,
          ease: "easeInOut",
        },
      );

      // 2. First slash strikes diagonally from top-right
      const slash1Anim = animate(
        ".circle-x-slash-1",
        {
          pathLength: [0, 1],
          scale: [0.6, 1.2, 1],
          rotate: [30, 0],
          opacity: [0.3, 1, 1],
        },
        {
          duration: 0.42,
          ease: "backOut",
        },
      );

      // 3. Second slash cross-cuts in counter-direction with delayed metallic snap
      const slash2Anim = animate(
        ".circle-x-slash-2",
        {
          pathLength: [0, 1],
          scale: [0.6, 1.2, 1],
          rotate: [-30, 0],
          opacity: [0.3, 1, 1],
        },
        {
          duration: 0.42,
          delay: 0.1,
          ease: "backOut",
        },
      );

      await Promise.all([rimAnim, slash1Anim, slash2Anim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".circle-x-rim", { x: 0, rotate: 0 }, { duration: 0.25 });
      animate(".circle-x-slash-1", { pathLength: 1, scale: 1, rotate: 0, opacity: 1 }, { duration: 0.2 });
      animate(".circle-x-slash-2", { pathLength: 1, scale: 1, rotate: 0, opacity: 1 }, { duration: 0.2 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2000);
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

    const isSolid = filled === "dark" || filled === true;
    const cutoutColor = isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : color;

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
        <motion.circle
          className="circle-x-rim"
          cx="12"
          cy="12"
          r="10"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        />
        <motion.path
          className="circle-x-slash-1"
          d="m15 9-6 6"
          stroke={cutoutColor}
          data-cutout={isSolid ? "stroke" : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform, opacity",
          }}
        />
        <motion.path
          className="circle-x-slash-2"
          d="m9 9 6 6"
          stroke={cutoutColor}
          data-cutout={isSolid ? "stroke" : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform, opacity",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

CircleXIcon.displayName = "CircleXIcon";
export default CircleXIcon;
