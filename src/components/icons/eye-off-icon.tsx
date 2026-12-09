"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface EyeOffIconProps extends AnimatedIconProps {}

export const EyeOffIcon = forwardRef<AnimatedIconHandle, EyeOffIconProps>(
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

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Compact diagonal privacy blind slash draws rapidly across
      animate(
        ".eyeoff-slash",
        { pathLength: [0, 1], opacity: [0.2, 1] },
        { duration: 0.3, ease: [0.16, 1, 0.3, 1] },
      );

      // 2. Eyelid contours perform an interactive biological squint
      animate(
        ".eyeoff-contours",
        { scaleY: [1, 0.35, 1], scaleX: [1, 1.05, 1] },
        { duration: 0.45, ease: "easeInOut" },
      );

      // 3. Central pupil iris contracts into concealed blind state
      animate(
        ".eyeoff-pupil",
        { scale: [1, 0.25, 0.45], opacity: [1, 0.2, 0.4] },
        { duration: 0.35, ease: "easeOut" },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".eyeoff-slash",
        { pathLength: 1, opacity: 1 },
        { duration: 0.2 },
      );
      animate(
        ".eyeoff-contours",
        { scaleY: 1, scaleX: 1 },
        { duration: 0.2, ease: "easeOut" },
      );
      animate(
        ".eyeoff-pupil",
        { scale: 1, opacity: 1 },
        { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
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
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <motion.g
          className="eyeoff-contours"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          {/* Upper Eye Contour Arc */}
          <path d="M 10.733 5.076 A 10.744 10.744 0 0 1 21.938 11.651 A 1 1 0 0 1 21.938 12.347 A 10.747 10.747 0 0 1 20.494 14.837" />

          {/* Lower Eye Contour Arc */}
          <path d="M 17.479 17.499 A 10.75 10.75 0 0 1 2.062 12.348 A 1 1 0 0 1 2.062 11.652 A 10.75 10.75 0 0 1 6.508 6.509" />
        </motion.g>

        {/* Central Pupil (Conceals as privacy blind draws) */}
        <motion.path
          className="eyeoff-pupil"
          d="M 14.084 14.158 A 3 3 0 0 1 9.842 9.916"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />

        {/* Compact Diagonal Concealment Blind Slash Line */}
        <motion.line
          className="eyeoff-slash"
          x1="3.5"
          y1="3.5"
          x2="20.5"
          y2="20.5"
        />
        </g>
      </motion.svg>
    );
  },
);

EyeOffIcon.displayName = "EyeOffIcon";
export default EyeOffIcon;
