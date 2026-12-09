"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect, useRef } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface LockIconProps extends AnimatedIconProps {
  /** Optional controlled lock state. If false, shackle opens and stays open. If true, shackle locks shut. */
  isLocked?: boolean;
}

export const LockIcon = forwardRef<AnimatedIconHandle, LockIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      isLocked,
      filled: filledProp,
      originalColor,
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
    const clipId = useId();
    const isControlled = isLocked !== undefined;
    const isFirstRender = useRef(true);

    const start = useCallback(() => {
      if (!scope.current) return;
      // 1. Shackle lifts smoothly up while right leg retracts to create a wide open gap on the right
      animate(
        ".lock-shackle",
        {
          y: -3,
          pathLength: 0.74,
        },
        {
          y: {
            type: "spring",
            stiffness: 300,
            damping: 20, // Smooth, controlled spring — no crazy wobble
            mass: 0.7,
          },
          pathLength: {
            duration: 0.22,
            ease: [0.22, 1, 0.36, 1],
          },
        },
      );

      // 2. Subtle downward recoil on the lock body as the shackle pops up
      animate(
        ".lock-body",
        {
          y: [0, 0.8, 0],
          scaleY: [1, 0.96, 1],
          scaleX: [1, 1.02, 1],
        },
        {
          duration: 0.32,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      // 3. Keyhole subtle click
      animate(
        ".lock-keyhole",
        { scale: 1.2, y: -0.4 },
        { type: "spring", stiffness: 320, damping: 18 },
      );
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       // 1. Shackle slides back down and right leg locks back into the body
      animate(
        ".lock-shackle",
        {
          y: 0,
          pathLength: 1,
        },
        {
          y: {
            type: "spring",
            stiffness: 400,
            damping: 24,
            mass: 0.65,
          },
          pathLength: {
            duration: 0.18,
            ease: "easeOut",
          },
        },
      );

      // 2. Subtle lock-shut thud on the body
      animate(
        ".lock-body",
        {
          y: [0, 1, 0],
          scaleY: [1, 0.95, 1],
          scaleX: [1, 1.03, 1],
        },
        {
          duration: 0.26,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      animate(
        ".lock-keyhole",
        { scale: 1, y: 0 },
        { type: "spring", stiffness: 350, damping: 20 },
      );
      } catch {}
    }, [animate]);

    // Handle controlled state transitions (isLocked={false} unlocks & stays open, isLocked={true} locks shut)
    useEffect(() => {
      if (!isControlled) return;

      if (isFirstRender.current) {
        isFirstRender.current = false;
        if (!isLocked) {
          animate(".lock-shackle", { y: -3, pathLength: 0.74 }, { duration: 0 });
        }
        return;
      }

      if (!isLocked) {
        start();
      } else {
        stop();
      }
    }, [isLocked, isControlled, start, stop, animate]);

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
      if (trigger === "click" && !isControlled) {
        start();
      }
      onClick?.(e);
    };

    const isSolid = filled === "dark" || filled === true;
    const cutoutColor = isSolid ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : color;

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
        onHoverStart={trigger === "hover" && (!isControlled || isLocked) ? start : undefined}
        onHoverEnd={trigger === "hover" && (!isControlled || isLocked) ? stop : undefined}
        onClick={handleClick}
        style={{ overflow: "visible" }}
        {...props}
      >
        <g opacity={isLightTone ? 0.28 : undefined}>
        <defs>
          {/* 
            Hard cutoff at y = 11 (the exact top border of the lock body).
            Nothing from the shackle can EVER cross inside the lock body!
          */}
          <clipPath id={clipId}>
            <rect x="-4" y="-10" width="32" height="21" />
          </clipPath>
        </defs>

        {/* Shackle strictly clipped at y = 11 */}
        <g clipPath={`url(#${clipId})`}>
          {/* 
            M7 14.5 starts inside the clipped zone so when it lifts by y: -3, 
            the left leg ends at 11.5 (still touching y=11, zero gap, zero crossing!).
            Meanwhile, pathLength: 0.74 pulls the right leg up to y=5.5 (a 5.5px open gap!).
          */}
          <motion.path
            className="lock-shackle"
            d="M7 14.5V7a5 5 0 0 1 10 0v4"
            initial={{ y: 0, pathLength: 1 }}
          />
        </g>

        {/* Padlock Body Housing */}
        <motion.g
          className="lock-body"
          style={{ transformBox: "view-box", originX: "12px", originY: "22px" }}
        >
          <rect
            width="18"
            height="11"
            x="3"
            y="11"
            rx="2"
            ry="2"
            fill={filled || originalColor ? color : "none"}
            fillOpacity={isFullFill ? 1 : filled && !isSolid ? 0.22 : undefined}
            stroke={color}
            strokeWidth={strokeWidth}
          />
          <motion.circle
            className="lock-keyhole"
            cx="12"
            cy="16"
            r="1.2"
            fill={cutoutColor}
            data-cutout={isSolid ? "fill" : undefined}
            stroke="none"
            style={{ transformBox: "view-box", originX: "12px", originY: "16px" }}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

LockIcon.displayName = "LockIcon";
export default LockIcon;