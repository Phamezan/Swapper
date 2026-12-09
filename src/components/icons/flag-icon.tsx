"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface FlagIconProps extends AnimatedIconProps {}

export const FlagIcon = forwardRef<AnimatedIconHandle, FlagIconProps>(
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
      // 1. Unified Mast & Hoist Tension Flex (Anchored at ground base 4px, 22px)
      const mastAnim = animate(
        ".flag-mast",
        {
          rotate: [0, 2.5, -1.8, 0.8, 0],
        },
        {
          duration: 0.9,
          ease: [0.22, 1, 0.36, 1],
          times: [0, 0.24, 0.54, 0.8, 1],
        },
      );

      // 2. Aerodynamic Pennant Billow (Strictly anchored along hoist x=4 so it never detaches from pole)
      const clothAnim = animate(
        ".flag-cloth",
        {
          skewY: [0, -7, 6, -3.5, 1.5, 0],
          scaleX: [1, 0.92, 1.07, 0.96, 1.02, 1],
        },
        {
          duration: 0.9,
          ease: "easeInOut",
          times: [0, 0.2, 0.44, 0.68, 0.86, 1],
        },
      );

      // 3. Internal Wind Ripple Contour
      const rippleAnim = animate(
        ".flag-ripple",
        {
          x: [0, 1.6, -0.8, 0.4, 0],
          opacity: [0.3, 0.65, 0.25, 0.5, 0.3],
        },
        {
          duration: 0.9,
          ease: "easeInOut",
        },
      );

      await Promise.all([mastAnim, clothAnim, rippleAnim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".flag-mast",
        { rotate: 0 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      animate(
        ".flag-cloth",
        { skewY: 0, scaleX: 1 },
        { type: "spring", stiffness: 340, damping: 22, mass: 0.5 },
      );
      animate(
        ".flag-ripple",
        { x: 0, opacity: 0.3 },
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

    const isSolidDark = filled === "dark" || filled === true;
    const isSolid = isSolidDark || originalColor;
    const flagCol = originalColor ? "#FF9500" : color;
    const poleCol = originalColor ? "#8E8E93" : color;
    const cutoutColor = isSolidDark ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : flagCol;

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
          className="flag-mast"
          style={{
            transformBox: "view-box",
            originX: "4px", originY: "22px",
            willChange: "transform",
          }}
        >
          {/* Waving Fabric Pennant (Hinged along hoist x=4px) */}
          <motion.g
            className="flag-cloth"
            style={{
              transformBox: "view-box",
              originX: "4px", originY: "9.5px",
              willChange: "transform",
            }}
          >
            <path
              d="M 4 15 C 7.5 13.5 11 16.5 15 15 C 17.5 14 19.5 15 20 15 V 4 C 19.5 4 17.5 3 15 4 C 11 5.5 7.5 2.5 4 4 Z"
              fill={isSolid ? flagCol : "none"}
              fillOpacity={isFullFill ? 1 : filled ? (isSolidDark ? 1 : 0.22) : originalColor ? 0.2 : 0}
              stroke={flagCol}
            />
            {/* Internal Fabric Wave Crease */}
            <motion.line
              className="flag-ripple"
              x1="11.5"
              y1="5.4"
              x2="11.5"
              y2="13.8"
              stroke={originalColor && isSolid ? "#FFFFFF" : cutoutColor}
              data-cutout={isSolidDark && !originalColor ? "stroke" : undefined}
              strokeWidth={Math.max(1, strokeWidth * 0.6)}
              style={{ opacity: 0.3 }}
            />
          </motion.g>

          {/* Grounded Flagpole */}
          <line x1="4" y1="22" x2="4" y2="2" stroke={poleCol} />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

FlagIcon.displayName = "FlagIcon";
export default FlagIcon;