"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface DownloadIconProps extends AnimatedIconProps {}

export const DownloadIcon = forwardRef<AnimatedIconHandle, DownloadIconProps>(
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
    const clipId = useId();

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Arrow: Wind-up lift, plunges straight DOWN into tray cavity, loops above sky, and lands cleanly into resting position
      const arrowAnim = animate(
        ".download-arrow",
        {
          y: [0, -1.5, 18, -10, 1, 0],
          opacity: [1, 1, 0, 0, 1, 1],
        },
        {
          duration: 0.85,
          ease: "easeInOut",
          times: [0, 0.14, 0.45, 0.52, 0.82, 1],
        },
      );

      // 2. Tray: Physical impact cushion at the exact moment the arrow plunges in (t = 0.45)
      const trayAnim = animate(
        ".download-tray",
        {
          y: [0, -0.4, 1.4, -0.6, 0.2, 0],
          scaleX: [1, 0.98, 1.05, 0.98, 1.01, 1],
        },
        {
          duration: 0.85,
          ease: "easeInOut",
          times: [0, 0.14, 0.45, 0.65, 0.85, 1],
        },
      );

      await Promise.all([arrowAnim, trayAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".download-arrow",
        { y: 0, opacity: 1 },
        { type: "spring", stiffness: 320, damping: 24, mass: 0.6 },
      );
      animate(
        ".download-tray",
        { y: 0, scaleX: 1 },
        { type: "spring", stiffness: 320, damping: 24, mass: 0.6 },
      );
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    // trigger="loop": replay continuously until unmounted or trigger changes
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
        style={{ overflow: "hidden" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          {/* Clip path terminates at tray floor (y = 19) so arrow strictly enters INSIDE the tray cavity */}
          <clipPath id={clipId}>
            <rect x="0" y="-30" width="24" height="49" />
          </clipPath>
        </defs>

        {/* Arrow rendered first with tray cavity clip */}
        <g clipPath={`url(#${clipId})`}>
          <motion.g
            className="download-arrow"
            style={{
              transformBox: "view-box", originX: "12px", originY: "17px",
              willChange: "transform, opacity",
            }}
          >
            <path d="M12 17V3" />
            <path d="m6 11 6 6 6-6" />
          </motion.g>
        </g>

        {/* Tray rendered second (higher z-order) so bottom border is never overlapped */}
        <motion.path
          className="download-tray"
          d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"
          style={{
            transformBox: "view-box", originX: "12px", originY: "21px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

DownloadIcon.displayName = "DownloadIcon";
export default DownloadIcon;
