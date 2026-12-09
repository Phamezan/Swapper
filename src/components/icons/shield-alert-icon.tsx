"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

const SHIELD_PATH =
  "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";

export interface ShieldAlertIconProps extends AnimatedIconProps {}

export const ShieldAlertIcon = forwardRef<AnimatedIconHandle, ShieldAlertIconProps>(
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
    const rawId = useId();
    const clipId = `shield-alert-clip-${rawId.replace(/:/g, "")}`;

    const isSolid = filled === "dark" || filled === true;
    const isFilledActive = Boolean(filled || originalColor);
    const liquidColor = color;

    const alertMarkColor = isSolid
      ? "var(--snapicon-cutout, var(--card, #FFFFFF))"
      : color;

    const start = useCallback(async () => {
      if (!scope.current) return;
      // 1. Fluid wave slosh only if toggled to fill
      if (isFilledActive) {
        animate(
          ".shield-water",
          {
            y: [0, -1, 0.5, 0],
            x: [0, -14, -6, -10],
          },
          {
            duration: 0.65,
            ease: [0.22, 1, 0.36, 1],
          },
        );
      }

      // 2. Shield: Defensive bracing shudder with tactile vibration
      const shieldAnim = animate(
        ".shield-body",
        {
          x: [0, -2, 2, -1.2, 0.6, 0],
          rotate: [0, -3.5, 3.5, -1.5, 0.8, 0],
          scale: [1, 1.05, 0.97, 1.02, 0.99, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.16, 0.38, 0.62, 0.82, 1],
        },
      );

      // 3. Exclamation Mark: Dynamic alert plunge with impact squash
      const alertAnim = animate(
        ".shield-alert-mark",
        {
          y: [0, -2.8, 1.2, -0.5, 0.2, 0],
          scaleY: [1, 1.22, 0.9, 1.06, 0.98, 1],
          scaleX: [1, 0.88, 1.1, 0.96, 1.02, 1],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.16, 0.38, 0.62, 0.82, 1],
        },
      );

      await Promise.all([shieldAnim, alertAnim]);
    }, [animate, isFilledActive]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".shield-body",
        { x: 0, rotate: 0, scale: 1 },
        { type: "spring", stiffness: 280, damping: 22, mass: 0.6 },
      );
      animate(
        ".shield-alert-mark",
        { y: 0, scaleX: 1, scaleY: 1 },
        { type: "spring", stiffness: 320, damping: 20, mass: 0.5 },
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
        className={`inline-block select-none transition-colors ${className}`}
        onHoverStart={trigger === "hover" ? start : undefined}
        onHoverEnd={trigger === "hover" ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          <clipPath id={clipId}>
            <path d={SHIELD_PATH} />
          </clipPath>
        </defs>

        {/* Liquid Wave Fill: visible only when toggled to fill */}
        {isFilledActive && (
          <g clipPath={`url(#${clipId})`}>
            <motion.path
              className="shield-water"
              d="M 0 3 C 4 0.5, 8 5.5, 12 3 C 16 0.5, 20 5.5, 24 3 C 28 0.5, 32 5.5, 36 3 C 40 0.5, 44 5.5, 48 3 L 48 32 L 0 32 Z"
              fill={liquidColor}
              fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
              stroke="none"
              initial={{ y: 0, x: 0 }}
            />
          </g>
        )}

        {/* Shield Contour */}
        <motion.path
          className="shield-body"
          d={SHIELD_PATH}
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        />

        {/* Tactical Alert Exclamation Mark — High contrast */}
        <motion.g
          className="shield-alert-mark"
          stroke={alertMarkColor}
          data-cutout={isSolid ? "stroke" : undefined}
          strokeWidth={isFilledActive ? Math.max(2.6, strokeWidth) : strokeWidth}
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          <line x1="12" x2="12" y1="8" y2="12" />
          <line x1="12" x2="12.01" y1="16" y2="16" />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

ShieldAlertIcon.displayName = "ShieldAlertIcon";
export default ShieldAlertIcon;
