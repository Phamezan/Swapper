"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface Volume2IconProps extends AnimatedIconProps {}

export const Volume2Icon = forwardRef<AnimatedIconHandle, Volume2IconProps>(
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
      // 1. Bass subwoofer cone kicks forward with rhythmic recoil punch
      const coneAnim = animate(
        ".volume2-speaker",
        {
          x: [0, -2, 2.5, -1, 0],
          scale: [1, 0.94, 1.06, 0.98, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
        },
      );

      // 2. Primary inner sonic soundwave expands
      const wave1Anim = animate(
        ".volume2-wave-1",
        {
          scale: [0.6, 1.25, 0.95, 1],
          opacity: [0.2, 1, 0.8, 1],
          x: [-2, 1, 0],
        },
        {
          duration: 0.5,
          ease: "easeOut",
        },
      );

      // 3. High-output outer soundwave blasts out with delayed acoustic pressure
      const wave2Anim = animate(
        ".volume2-wave-2",
        {
          scale: [0.5, 1.35, 0.95, 1],
          opacity: [0, 0.4, 1, 1],
          x: [-3, 2, 0],
        },
        {
          duration: 0.55,
          delay: 0.08,
          ease: "easeOut",
        },
      );

      await Promise.all([coneAnim, wave1Anim, wave2Anim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".volume2-speaker", { x: 0, scale: 1 }, { duration: 0.25 });
      animate(".volume2-wave-1", { scale: 1, opacity: 1, x: 0 }, { duration: 0.2 });
      animate(".volume2-wave-2", { scale: 1, opacity: 1, x: 0 }, { duration: 0.2 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2100);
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
        {/* Subwoofer Speaker Body */}
        <motion.path
          className="volume2-speaker"
          d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"
          fill={filled ? color : "none"}
          fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : filled ? 1 : 0}
          style={{
            transformBox: "view-box",
            originX: "6px", originY: "12px",
            willChange: "transform",
          }}
        />

        {/* Medium Inner Soundwave */}
        <motion.path
          className="volume2-wave-1"
          d="M16 9a5 5 0 0 1 0 6"
          style={{
            transformBox: "view-box",
            originX: "14px", originY: "12px",
            willChange: "transform, opacity",
          }}
        />

        {/* Outer Pressure Shockwave */}
        <motion.path
          className="volume2-wave-2"
          d="M19.364 18.364a9 9 0 0 0 0-12.728"
          style={{
            transformBox: "view-box",
            originX: "14px", originY: "12px",
            willChange: "transform, opacity",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

Volume2Icon.displayName = "Volume2Icon";
export default Volume2Icon;
