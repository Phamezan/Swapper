"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface FileTextIconProps extends AnimatedIconProps {}

export const FileTextIcon = forwardRef<AnimatedIconHandle, FileTextIconProps>(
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
      // 1. Document Sheet Aerodynamic Float & Tilt
      const sheetAnim = animate(
        ".file-sheet",
        {
          y: [0, -1.6, 0.5, 0],
          rotate: [0, -2.5, 1.5, 0],
          scale: [1, 1.04, 0.98, 1],
        },
        {
          duration: 0.85,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.28, 0.65, 1],
        },
      );

      // 2. Dog-Ear Corner Crease Flex (Stays anchored to corner seam)
      const foldAnim = animate(
        ".file-fold",
        {
          scale: [1, 1.15, 0.94, 1],
        },
        {
          duration: 0.75,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Staggered Left-to-Right Typewriter Lines
      const line1Anim = animate(
        ".file-line-1",
        { pathLength: [0, 1], opacity: [0.35, 1] },
        { duration: 0.45, delay: 0.08, ease: "easeOut" },
      );

      const line2Anim = animate(
        ".file-line-2",
        { pathLength: [0, 1], opacity: [0.35, 1] },
        { duration: 0.48, delay: 0.18, ease: "easeOut" },
      );

      const line3Anim = animate(
        ".file-line-3",
        { pathLength: [0, 1], opacity: [0.35, 1] },
        { duration: 0.48, delay: 0.28, ease: "easeOut" },
      );

      await Promise.all([
        sheetAnim,
        foldAnim,
        line1Anim,
        line2Anim,
        line3Anim,
      ]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".file-sheet",
        { y: 0, rotate: 0, scale: 1 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      animate(
        ".file-fold",
        { scale: 1 },
        { type: "spring", stiffness: 380, damping: 22, mass: 0.5 },
      );
      animate(
        ".file-line-1, .file-line-2, .file-line-3",
        { pathLength: 1, opacity: 1 },
        { duration: 0.2 },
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
      const id = setInterval(() => start(), 1900);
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
    const strokeCol = originalColor ? "#007AFF" : color;
    const sheetFill = originalColor
      ? "rgba(0, 122, 255, 0.10)"
      : filled
        ? color
        : "none";
    const cutoutCol = isSolid && !originalColor ? "var(--snapicon-cutout, var(--color-card, #FFFFFF))" : strokeCol;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={strokeCol}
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
        <motion.g
          className="file-sheet"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Main Document Body with Cut Corner */}
          <path
            d="M 14 2 H 6 A 2 2 0 0 0 4 4 V 20 A 2 2 0 0 0 6 22 H 18 A 2 2 0 0 0 20 20 V 8 Z"
            fill={sheetFill}
            fillOpacity={isFullFill ? 1 : filled && !isSolid && !originalColor ? 0.22 : undefined}
          />

          {/* Folded Dog-Ear Triangular Corner (Hinged at 14px, 8px) */}
          <motion.path
            className="file-fold"
            d="M 14 2 V 6 A 2 2 0 0 0 16 8 H 20"
            stroke={cutoutCol}
            data-cutout={isSolid ? "stroke" : undefined}
            style={{
              transformBox: "view-box",
              originX: "17px", originY: "5px",
              willChange: "transform",
            }}
          />

          {/* Staggered Left-to-Right Live-Writing Content Lines */}
          <motion.line
            className="file-line-1"
            x1="8"
            y1="9"
            x2="10"
            y2="9"
            stroke={cutoutCol}
            data-cutout={isSolid ? "stroke" : undefined}
            initial={{ pathLength: 1 }}
          />
          <motion.line
            className="file-line-2"
            x1="8"
            y1="13"
            x2="16"
            y2="13"
            stroke={cutoutCol}
            data-cutout={isSolid ? "stroke" : undefined}
            initial={{ pathLength: 1 }}
          />
          <motion.line
            className="file-line-3"
            x1="8"
            y1="17"
            x2="16"
            y2="17"
            stroke={cutoutCol}
            data-cutout={isSolid ? "stroke" : undefined}
            initial={{ pathLength: 1 }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

FileTextIcon.displayName = "FileTextIcon";
export default FileTextIcon;