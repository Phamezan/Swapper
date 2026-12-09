"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface CloseIconProps extends AnimatedIconProps {}

export const CloseIcon = forwardRef<AnimatedIconHandle, CloseIconProps>(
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
      // 1. Scissor Shear Wind-Up & 90° Snapping Rotational Detent
      const rotateAnim = animate(
        ".close-assembly",
        {
          rotate: [0, -15, 105, 88, 90],
          scale: [1, 0.88, 1.14, 0.96, 1],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.18, 0.62, 0.85, 1],
        },
      );

      // 2. Diagonal Crossed Line 1 (Slash) Deflection
      const line1Anim = animate(
        ".close-slash",
        {
          scaleX: [1, 0.85, 1.15, 1],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.2, 0.65, 1],
        },
      );

      // 3. Diagonal Crossed Line 2 (Backslash) Deflection
      const line2Anim = animate(
        ".close-backslash",
        {
          scaleY: [1, 0.85, 1.15, 1],
        },
        {
          duration: 0.68,
          ease: "easeInOut",
          times: [0, 0.2, 0.65, 1],
        },
      );

      await Promise.all([rotateAnim, line1Anim, line2Anim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".close-assembly",
        { rotate: 0, scale: 1 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
      );
      animate(
        ".close-slash, .close-backslash",
        { scaleX: 1, scaleY: 1 },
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
        <motion.g
          className="close-assembly"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* Forward Slash */}
          <motion.line
            className="close-slash"
            x1="6"
            y1="6"
            x2="18"
            y2="18"
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "12px",
            }}
          />

          {/* Backward Slash */}
          <motion.line
            className="close-backslash"
            x1="6"
            y1="18"
            x2="18"
            y2="6"
            style={{
              transformBox: "view-box",
              originX: "12px", originY: "12px",
            }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

CloseIcon.displayName = "CloseIcon";
export default CloseIcon;
