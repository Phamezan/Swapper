"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface BulletListIconProps extends AnimatedIconProps {}

export const BulletListIcon = forwardRef<
  AnimatedIconHandle,
  BulletListIconProps
>(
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
    const [scope, animate] = useAnimate();

    const start = useCallback(async () => {
      if (!scope.current) return;

      // Staggered bullet pop + line slide-in
      const r1 = animate(".lst-1", { x: [-2, 0], opacity: [0.35, 1] }, { duration: 0.42, ease: [0.22, 1, 0.36, 1] });
      const r2 = animate(".lst-2", { x: [-2, 0], opacity: [0.35, 1] }, { duration: 0.42, delay: 0.1, ease: [0.22, 1, 0.36, 1] });
      const r3 = animate(".lst-3", { x: [-2, 0], opacity: [0.35, 1] }, { duration: 0.42, delay: 0.2, ease: [0.22, 1, 0.36, 1] });

      await Promise.all([r1, r2, r3]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(
        ".lst-1, .lst-2, .lst-3",
        { x: 0, opacity: 1 },
        { type: "spring", stiffness: 360, damping: 24, mass: 0.5 },
      );
      } catch {}
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 2200);
      return () => {
        clearInterval(id);
        stop();
      };
    }, [trigger, start, stop]);

    const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
      if (trigger === "click") start();
      onClick?.(e);
    };

    const isSolidDark = (filled === "dark" || filled === true) && !originalColor;

    const dotColor = originalColor ? "#2563EB" : color;
    const lineColor = originalColor ? "#334155" : color;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={isSolidDark ? strokeWidth * 1.15 : strokeWidth}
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
        <motion.g className="lst-1" style={{ willChange: "transform, opacity" }}>
          <circle cx="4.8" cy="6.5" r="1.45" fill={dotColor} stroke="none" />
          <line x1="9.2" y1="6.5" x2="20" y2="6.5" stroke={lineColor} />
        </motion.g>

        <motion.g className="lst-2" style={{ willChange: "transform, opacity" }}>
          <circle cx="4.8" cy="12" r="1.45" fill={dotColor} stroke="none" />
          <line x1="9.2" y1="12" x2="20" y2="12" stroke={lineColor} />
        </motion.g>

        <motion.g className="lst-3" style={{ willChange: "transform, opacity" }}>
          <circle cx="4.8" cy="17.5" r="1.45" fill={dotColor} stroke="none" />
          <line x1="9.2" y1="17.5" x2="20" y2="17.5" stroke={lineColor} />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

BulletListIcon.displayName = "BulletListIcon";
export default BulletListIcon;
