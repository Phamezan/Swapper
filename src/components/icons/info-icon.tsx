"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface InfoIconProps extends AnimatedIconProps {}

export const InfoIcon = forwardRef<AnimatedIconHandle, InfoIconProps>(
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
      // 1. Decoupled Upper Dot Hop: Inquisitive vertical leap with hang-time and squash landing
      const dotAnim = animate(
        ".info-dot",
        {
          y: [0, 0.8, -3.2, -3.0, 0.4, 0],
          scaleY: [1, 0.82, 1.25, 1.15, 0.88, 1],
          scaleX: [1, 1.18, 0.85, 0.9, 1.12, 1],
        },
        {
          duration: 0.78,
          ease: "easeInOut",
          times: [0, 0.14, 0.45, 0.62, 0.82, 1],
        },
      );

      // 2. Lower Stem: Vertical ink flex and slight compression
      const stemAnim = animate(
        ".info-stem",
        {
          scaleY: [1, 0.9, 1.08, 0.96, 1],
          y: [0, 0.5, -0.4, 0.2, 0],
        },
        {
          duration: 0.78,
          ease: "easeInOut",
          times: [0, 0.18, 0.5, 0.78, 1],
        },
      );

      // 3. Circular Badge Rim: Resonance ripple pulse
      const ringAnim = animate(
        ".info-ring",
        {
          scale: [1, 0.95, 1.05, 0.98, 1],
        },
        {
          duration: 0.78,
          ease: "easeInOut",
          times: [0, 0.18, 0.48, 0.75, 1],
        },
      );

      await Promise.all([dotAnim, stemAnim, ringAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".info-dot",
        { y: 0, scaleY: 1, scaleX: 1 },
        { type: "spring", stiffness: 400, damping: 22, mass: 0.5 },
      );
      animate(
        ".info-stem",
        { scaleY: 1, y: 0 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
      );
      animate(
        ".info-ring",
        { scale: 1 },
        { type: "spring", stiffness: 360, damping: 22, mass: 0.5 },
      );
      } catch {}
    }, [animate]);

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
        {/* Outer Circular Badge Rim */}
        <motion.circle
          className="info-ring"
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

        {/* Lower Info Stem */}
        <motion.line
          className="info-stem"
          x1="12"
          y1="16"
          x2="12"
          y2="12"
          stroke={cutoutColor}
          data-cutout={isSolid ? "stroke" : undefined}
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "16px",
            willChange: "transform",
          }}
        />

        {/* Inquisitive Upper Info Dot */}
        <motion.circle
          className="info-dot"
          cx="12"
          cy="8"
          r="1"
          fill={cutoutColor}
          data-cutout={isSolid ? "fill" : undefined}
          stroke="none"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "8px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

InfoIcon.displayName = "InfoIcon";
export default InfoIcon;
