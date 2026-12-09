"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

// Pure Cubic Bezier longitude arcs from North Pole (12,2) to South Pole (12,22):
// Allows butter-smooth 60fps West -> East conveyor-belt morphing without scaleX pinching
const MERIDIAN_LIMB_WEST = "M 12 2 C -1.3 2, -1.3 22, 12 22";
const MERIDIAN_LEFT = "M 12 2 C 6.6 5.5, 6.6 18.5, 12 22";
const MERIDIAN_CENTER = "M 12 2 C 12 5.5, 12 18.5, 12 22";
const MERIDIAN_RIGHT = "M 12 2 C 17.4 5.5, 17.4 18.5, 12 22";
const MERIDIAN_LIMB_EAST = "M 12 2 C 25.3 2, 25.3 22, 12 22";

// Equator: Morphs from a flat horizon line into a 3D curved parallel when tilted
const EQUATOR_FLAT = "M 2 12 C 7 12, 17 12, 22 12";
const EQUATOR_CURVED = "M 2 12 C 7 14.2, 17 14.2, 22 12";

export interface GlobeIconProps extends AnimatedIconProps {}

export const GlobeIcon = forwardRef<AnimatedIconHandle, GlobeIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      filled: filledProp = false,
      originalColor = false,
      cutoutColor,
      onClick,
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
    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;
    const isLight = filled === "light" && !originalColor;
    const activeCutout =
      cutoutColor ?? "var(--snapicon-cutout, var(--card, #FFFFFF))";

    const sphereStroke = originalColor ? "#0369A1" : color;
    const sphereFill = originalColor ? "#0EA5E9" : filled ? color : "none";
    const gridStroke = originalColor
      ? "#E0F2FE"
      : isSolidDark
        ? activeCutout
        : color;
    const rawId = useId().replace(/:/g, "");
    const sphereClipId = `globe-sphere-clip-${rawId}`;

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Axial Obliquity Tilt: Cants smoothly into Earth's orbital tilt
      animate(
        ".globe-frame",
        {
          rotate: [0, -10, 0],
          scale: [1, 1.03, 1],
        },
        {
          duration: 0.75,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 2. 3D Equator Bow: Bends downward in perspective as the North Pole tilts toward viewer
      animate(
        ".globe-equator",
        {
          d: [EQUATOR_FLAT, EQUATOR_CURVED, EQUATOR_FLAT],
        },
        {
          duration: 0.75,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Unidirectional West -> East Longitudinal Conveyor Belt:
      // Incoming meridian wraps from the Western horizon (-r) into the Left resting slot
      animate(
        ".globe-meridian-incoming",
        {
          d: [MERIDIAN_LIMB_WEST, MERIDIAN_LEFT],
          opacity: [0, 1, 1],
        },
        {
          duration: 0.7,
          times: [0, 0.35, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // Left resting meridian sweeps across the Prime Meridian (center) into the Right resting slot
      animate(
        ".globe-meridian-mid",
        {
          d: [MERIDIAN_LEFT, MERIDIAN_CENTER, MERIDIAN_RIGHT],
        },
        {
          duration: 0.7,
          times: [0, 0.45, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );

      // Right resting meridian sweeps out to the Eastern horizon (+r) and disappears around the back
      animate(
        ".globe-meridian-outgoing",
        {
          d: [MERIDIAN_RIGHT, MERIDIAN_LIMB_EAST],
          opacity: [1, 1, 0],
        },
        {
          duration: 0.7,
          times: [0, 0.65, 1],
          ease: [0.16, 1, 0.3, 1],
        },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".globe-frame",
        { rotate: 0, scale: 1 },
        { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
      );
      animate(
        ".globe-equator",
        { d: EQUATOR_FLAT },
        { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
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
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          {/* Strictly masks all interior meridians & parallels inside the r=10 sphere so poles never bulge */}
          <clipPath id={sphereClipId}>
            <circle cx="12" cy="12" r="10" />
          </clipPath>
        </defs>

        <motion.g
          className="globe-frame"
          style={{
            transformBox: "view-box",
            originX: 0.5,
            originY: 0.5,
            willChange: "transform",
          }}
        >
          {/* Outer Planetary Horizon Ring */}
          <circle
            cx="12"
            cy="12"
            r="10"
            fill={sphereFill}
            fillOpacity={isFullFill ? 1 : originalColor ? 0.95 : isSolidDark ? 1 : isLight ? 0.22 : 0}
            stroke={isSolidDark ? "none" : sphereStroke}
            strokeWidth={isSolidDark ? 0 : strokeWidth}
          />

          {/* Interior Wireframe Grid (Inverted contrast color when filled!) */}
          <g clipPath={`url(#${sphereClipId})`}>
            {/* 3D Perspective Equator Parallel */}
            <motion.path
              className="globe-equator"
              d={EQUATOR_FLAT}
              stroke={gridStroke} data-cutout={isSolidDark ? "stroke" : undefined}
              strokeWidth={strokeWidth}
              fill="none"
              initial={{ d: EQUATOR_FLAT }}
            />

            {/* Meridian 1: Wraps around from West Limb -> Left Slot */}
            <motion.path
              className="globe-meridian-incoming"
              d={MERIDIAN_LIMB_WEST}
              stroke={gridStroke} data-cutout={isSolidDark ? "stroke" : undefined}
              strokeWidth={strokeWidth}
              fill="none"
              initial={{ d: MERIDIAN_LIMB_WEST, opacity: 0 }}
            />

            {/* Meridian 2: Sweeps across the face from Left Slot -> Center -> Right Slot */}
            <motion.path
              className="globe-meridian-mid"
              d={MERIDIAN_LEFT}
              stroke={gridStroke} data-cutout={isSolidDark ? "stroke" : undefined}
              strokeWidth={strokeWidth}
              fill="none"
              initial={{ d: MERIDIAN_LEFT }}
            />

            {/* Meridian 3: Sweeps from Right Slot -> East Limb */}
            <motion.path
              className="globe-meridian-outgoing"
              d={MERIDIAN_RIGHT}
              stroke={gridStroke} data-cutout={isSolidDark ? "stroke" : undefined}
              strokeWidth={strokeWidth}
              fill="none"
              initial={{ d: MERIDIAN_RIGHT, opacity: 1 }}
            />
          </g>
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

GlobeIcon.displayName = "GlobeIcon";
export default GlobeIcon;