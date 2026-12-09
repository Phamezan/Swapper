"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ExternalLinkIconProps extends AnimatedIconProps {}

export const ExternalLinkIcon = forwardRef<AnimatedIconHandle, ExternalLinkIconProps>(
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
      // 1. Diagonal Egress Arrow: Pulls back into window cavity -> Launches outward -> Magnetic snap
      const arrowAnim = animate(
        ".ext-arrow",
        {
          x: [0, -2, 4.2, 3.2, -0.4, 0],
          y: [0, 2, -4.2, -3.2, 0.4, 0],
          scale: [1, 0.92, 1.12, 1.02, 0.98, 1],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.18, 0.48, 0.72, 0.88, 1],
        },
      );

      // 2. Window Container Frame: Reactive recoil flex
      const frameAnim = animate(
        ".ext-frame",
        {
          scale: [1, 0.96, 1.03, 0.99, 1],
          x: [0, 0.8, -0.6, 0.2, 0],
          y: [0, -0.8, 0.6, -0.2, 0],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.2, 0.5, 0.78, 1],
        },
      );

      await Promise.all([arrowAnim, frameAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".ext-arrow",
        { x: 0, y: 0, scale: 1 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.5 },
      );
      animate(
        ".ext-frame",
        { scale: 1, x: 0, y: 0 },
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
        {/* Window Container Frame */}
        <motion.path
          className="ext-frame"
          d="M 18 13 V 19 A 2 2 0 0 1 16 21 H 5 A 2 2 0 0 1 3 19 V 8 A 2 2 0 0 1 5 6 H 11"
          style={{
            transformBox: "view-box",
            originX: "10px", originY: "14px",
            willChange: "transform",
          }}
        />

        {/* Diagonal Egress Arrow (Shaft + Chevron Head) */}
        <motion.g
          className="ext-arrow"
          style={{
            transformBox: "view-box",
            originX: "21px", originY: "3px",
            willChange: "transform",
          }}
        >
          <line x1="15" y1="9" x2="21" y2="3" />
          <polyline points="15 3 21 3 21 9" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ExternalLinkIcon.displayName = "ExternalLinkIcon";
export default ExternalLinkIcon;
