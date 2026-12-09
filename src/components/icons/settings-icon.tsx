"use client";

import { forwardRef, useImperativeHandle, useCallback, useId, useEffect } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate } from "motion/react";

const GEAR_PATH =
  "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z";

export interface SettingsIconProps extends AnimatedIconProps {}

export const SettingsIcon = forwardRef<AnimatedIconHandle, SettingsIconProps>(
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
    const maskId = `settings-hole-${useId().replace(/:/g, "")}`;
    const isLight = filled === "light";
    const isSolidDark = filled === "dark" || filled === true;

    const start = useCallback(async () => {
      if (!scope.current?.querySelector(".settings-gear")) return;
      await animate(
        ".settings-gear",
        { rotate: [0, -15, 105, 90], scale: [1, 0.94, 1.05, 1] },
        { duration: 0.7, ease: "easeInOut", times: [0, 0.18, 0.78, 1] },
      );
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current?.querySelector(".settings-gear")) return;
      animate(
        ".settings-gear",
        { rotate: 0, scale: 1 },
        { type: "spring", stiffness: 260, damping: 22, mass: 0.6 },
      );
    }, [animate, scope]);

    useImperativeHandle(ref, () => ({ startAnimation: start, stopAnimation: stop }));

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
      if (trigger === "click") start();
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
        {isSolidDark && (
          <defs>
            <mask id={maskId} maskUnits="userSpaceOnUse" x="-2" y="-2" width="28" height="28">
              <rect x="-2" y="-2" width="28" height="28" fill="white" />
              <circle cx="12" cy="12" r="3" fill="black" />
            </mask>
          </defs>
        )}
        <motion.g
          className="settings-gear"
          style={{ transformBox: "view-box", originX: "12px", originY: "12px" }}
        >
          <path
            d={GEAR_PATH}
            fill={filled ? color : "none"}
            fillOpacity={isFullFill ? 1 : isLight ? 0.22 : 1}
            stroke={filled ? "none" : color}
            strokeWidth={strokeWidth}
            mask={isSolidDark ? `url(#${maskId})` : undefined}
          />
          <circle
            cx="12"
            cy="12"
            r="3"
            fill={isLight ? color : "none"}
            stroke={isSolidDark ? "var(--snapicon-cutout, var(--card, #FFFFFF))" : isLight ? "none" : color}
            strokeWidth={strokeWidth}
            data-cutout={isSolidDark ? "stroke" : isLight ? "fill" : undefined}
          />
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

SettingsIcon.displayName = "SettingsIcon";
export default SettingsIcon;
