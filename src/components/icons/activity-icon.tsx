"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface ActivityIconProps extends AnimatedIconProps {}

export const ActivityIcon = forwardRef<AnimatedIconHandle, ActivityIconProps>(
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
      // 1. Cardiovascular EKG Signal Sweep: Line scans dynamically across the horizon
      const ekgAnim = animate(
        ".activity-line",
        {
          pathLength: [0.35, 1, 0.9, 1],
          pathOffset: [0, 0.65, 0.95, 1],
        },
        {
          duration: 0.85,
          ease: "easeInOut",
        },
      );

      // 2. Pulse Peak Micro-Oscillation (Only the vertical R-wave & S-wave spikes flex, baseline is anchored)
      const spikesAnim = animate(
        ".activity-spikes",
        {
          scaleY: [1, 1.25, 0.92, 1.08, 1],
        },
        {
          duration: 0.75,
          ease: "easeInOut",
          times: [0, 0.28, 0.55, 0.8, 1],
        },
      );

      // 3. Leading Glow / Signal Dot tracking through the apex
      const dotAnim = animate(
        ".activity-lead",
        {
          opacity: [0, 1, 1, 0],
          scale: [0.4, 1.3, 1, 0.2],
        },
        {
          duration: 0.65,
          times: [0, 0.3, 0.7, 1],
          ease: "easeOut",
        },
      );

      await Promise.all([ekgAnim, spikesAnim, dotAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".activity-line", { pathLength: 1, pathOffset: 0 }, { duration: 0.25 });
      animate(".activity-spikes", { scaleY: 1 }, { type: "spring", stiffness: 320, damping: 22 });
      animate(".activity-lead", { opacity: 0, scale: 0 }, { duration: 0.15 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1600);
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
        {/* Signal Spark Dot tracking the active pulse */}
        <motion.circle
          className="activity-lead"
          cx="12"
          cy="12"
          r="1.5"
          fill={color}
          stroke="none"
          initial={{ opacity: 0, scale: 0 }}
        />

        {/* EKG Heartbeat Wave Assembly */}
        <motion.g
          className="activity-spikes"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          <motion.path
            className="activity-line"
            d="M 22 12 H 18 L 15 21 L 9 3 L 6 12 H 2"
            initial={{ pathLength: 1, pathOffset: 0 }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ActivityIcon.displayName = "ActivityIcon";
export default ActivityIcon;
