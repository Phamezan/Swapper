"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

export interface GridIconProps extends AnimatedIconProps {}

export const GridIcon = forwardRef<AnimatedIconHandle, GridIconProps>(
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
      // Diagonal Modular Wave Cascade:
      // Tile 1 (Top-Left, t = 0)
      const q1Anim = animate(
        ".grid-tile-1",
        {
          scale: [1, 1.18, 0.92, 1.05, 1],
        },
        {
          duration: 0.6,
          ease: "easeInOut",
          times: [0, 0.35, 0.65, 0.85, 1],
        },
      );

      // Tile 2 (Top-Right, t = 0.08)
      const q2Anim = animate(
        ".grid-tile-2",
        {
          scale: [1, 1.18, 0.92, 1.05, 1],
        },
        {
          duration: 0.6,
          delay: 0.08,
          ease: "easeInOut",
          times: [0, 0.35, 0.65, 0.85, 1],
        },
      );

      // Tile 3 (Bottom-Left, t = 0.08 synchronized diagonal partner)
      const q3Anim = animate(
        ".grid-tile-3",
        {
          scale: [1, 1.18, 0.92, 1.05, 1],
        },
        {
          duration: 0.6,
          delay: 0.08,
          ease: "easeInOut",
          times: [0, 0.35, 0.65, 0.85, 1],
        },
      );

      // Tile 4 (Bottom-Right, t = 0.16 destination apex)
      const q4Anim = animate(
        ".grid-tile-4",
        {
          scale: [1, 1.18, 0.92, 1.05, 1],
        },
        {
          duration: 0.6,
          delay: 0.16,
          ease: "easeInOut",
          times: [0, 0.35, 0.65, 0.85, 1],
        },
      );

      await Promise.all([q1Anim, q2Anim, q3Anim, q4Anim]);
    }, [animate]);

    const stop = useCallback(() => {
      if (!scope.current) return;
      try {
       animate(".grid-tile-1", { scale: 1 }, { type: "spring", stiffness: 350, damping: 24 });
      animate(".grid-tile-2", { scale: 1 }, { type: "spring", stiffness: 350, damping: 24 });
      animate(".grid-tile-3", { scale: 1 }, { type: "spring", stiffness: 350, damping: 24 });
      animate(".grid-tile-4", { scale: 1 }, { type: "spring", stiffness: 350, damping: 24 });
      } catch {}
    }, [animate]);

    useImperativeHandle(ref, () => ({
      startAnimation: start,
      stopAnimation: stop,
    }));

    useEffect(() => {
      if (trigger !== "loop") return;
      start();
      const id = setInterval(() => start(), 1700);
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
        {/* Quadrant 1 (Top-Left) */}
        <motion.rect
          className="grid-tile-1"
          x="3"
          y="3"
          width="7"
          height="7"
          rx="1"
          style={{
            transformBox: "view-box",
            originX: "6.5px", originY: "6.5px",
            willChange: "transform",
          }}
        />

        {/* Quadrant 2 (Top-Right) */}
        <motion.rect
          className="grid-tile-2"
          x="14"
          y="3"
          width="7"
          height="7"
          rx="1"
          style={{
            transformBox: "view-box",
            originX: "17.5px", originY: "6.5px",
            willChange: "transform",
          }}
        />

        {/* Quadrant 3 (Bottom-Left) */}
        <motion.rect
          className="grid-tile-3"
          x="3"
          y="14"
          width="7"
          height="7"
          rx="1"
          style={{
            transformBox: "view-box",
            originX: "6.5px", originY: "17.5px",
            willChange: "transform",
          }}
        />

        {/* Quadrant 4 (Bottom-Right) */}
        <motion.rect
          className="grid-tile-4"
          x="14"
          y="14"
          width="7"
          height="7"
          rx="1"
          style={{
            transformBox: "view-box",
            originX: "17.5px", originY: "17.5px",
            willChange: "transform",
          }}
        />
        </g>
      </motion.svg>
    );
  },
);

GridIcon.displayName = "GridIcon";
export default GridIcon;
