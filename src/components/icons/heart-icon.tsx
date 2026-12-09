"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect, useRef, useState, useId, useMemo } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate, AnimatePresence } from "motion/react";

export interface HeartIconProps extends AnimatedIconProps {
  /** Optional controlled liked state. If provided, heart fills and stays filled when true. */
  isLiked?: boolean;
}

const HEART_PATH =
  "M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z";

const INSTA_PALETTE = ["#FF2D55", "#F43F5E", "#FB7185", "#FF6B8B", "#FDA4AF"];

interface MiniHeartParticle {
  id: number;
  x: number;
  y: number;
  scale: number;
  rotate: number;
  color: string;
  delay: number;
  sizePx: number;
}

interface SparkleParticle {
  id: number;
  x: number;
  y: number;
  delay: number;
}

export const HeartIcon = forwardRef<AnimatedIconHandle, HeartIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      isLiked,
      filled: filledProp,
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
    const [scope, animate] = useAnimate();
    const rawId = useId();
    const clipId = `heart-clip-${rawId.replace(/:/g, "")}`;

    const isControlled = isLiked !== undefined || filled !== undefined;
    const [internalLiked, setInternalLiked] = useState(false);
    const activeLiked = isLiked !== undefined ? isLiked : (filled !== undefined ? filled : internalLiked);
    const isFirstRender = useRef(true);
    // Whether the heart is full when nothing is playing. Leaving a hover
    // returns to this, so a Colour heart stays full as it was on load.
    const restsFull = useRef(Boolean(activeLiked || originalColor));
    const shownLiked = useRef(activeLiked);
    const shownColor = useRef(originalColor);
    const [burstKey, setBurstKey] = useState(0);

    const baseSize = typeof size === "number" ? size : 24;
    const miniHeartSize = Math.max(10, Math.round(baseSize * 0.44));

    // Generate smooth Instagram-like vector mini hearts & sparkle dots
    const { miniHearts, sparkles } = useMemo(() => {
      if (burstKey === 0) return { miniHearts: [], sparkles: [] };

      const hearts: MiniHeartParticle[] = Array.from({ length: 7 }, (_, i) => {
        const spreadAngle = ((i - 3) / 3) * 0.65; // fan-out angles
        const distance = 30 + Math.random() * 32;
        return {
          id: i,
          x: Math.sin(spreadAngle) * distance + (Math.random() - 0.5) * 14,
          y: -Math.cos(spreadAngle) * distance - 8,
          scale: 0.7 + Math.random() * 0.45,
          rotate: (Math.random() - 0.5) * 36,
          color: INSTA_PALETTE[i % INSTA_PALETTE.length],
          delay: i * 0.02 + Math.random() * 0.04,
          sizePx: miniHeartSize,
        };
      });

      const spks: SparkleParticle[] = Array.from({ length: 4 }, (_, i) => ({
        id: i,
        x: (Math.random() - 0.5) * 44,
        y: -(Math.random() * 32 + 12),
        delay: Math.random() * 0.05,
      }));

      return { miniHearts: hearts, sparkles: spks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [burstKey, miniHeartSize]);

    const liquidColor = (color === "currentColor" || originalColor) ? "#F43F5E" : color;
    const heartStroke = originalColor ? "#EF4444" : (activeLiked ? liquidColor : color);

    // Hover double-thump pulse
    const start = useCallback(async () => {
      const pulseAnim = animate(
        scope.current,
        {
          scaleX: [1, 0.94, 1.18, 0.96, 1.06, 1],
          scaleY: [1, 1.06, 1.22, 0.94, 1.06, 1],
          y: [0, 1, -2.5, 0.5, -1, 0],
          rotate: [0, -2, 3, -1, 0, 0],
        },
        {
          duration: 0.65,
          ease: "easeInOut",
          times: [0, 0.12, 0.35, 0.58, 0.78, 1],
        },
      );

      const waterAnim = animate(
        ".heart-water",
        {
          y: [24, -1, 0.5, 0],
          x: [0, -14, -6, -10],
        },
        {
          duration: 0.68,
          ease: [0.22, 1, 0.36, 1],
        },
      );

      await Promise.all([pulseAnim, waterAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      animate(
        scope.current,
        { scaleX: 1, scaleY: 1, y: 0, rotate: 0 },
        { type: "spring", stiffness: 300, damping: 20, mass: 0.6 },
      );

      if (!restsFull.current) {
        animate(
          ".heart-water",
          { y: 24, x: 0 },
          { duration: 0.38, ease: [0.4, 0, 0.2, 1] },
        );
      }
    }, [animate, scope]);

    // Handle state transitions (Instagram-style juicy elastic pop on like)
    useEffect(() => {
      if (isFirstRender.current) {
        isFirstRender.current = false;
        if (activeLiked) {
          animate(".heart-water", { y: 0, x: -10 }, { duration: 0 });
        }
        return;
      }

      const likedChanged = shownLiked.current !== activeLiked;
      const colorChanged = shownColor.current !== originalColor;
      shownLiked.current = activeLiked;
      shownColor.current = originalColor;
      if (!likedChanged && !colorChanged) return;
      // A style change shows that style's resting look. A like or unlike on
      // its own follows the like.
      restsFull.current = Boolean(activeLiked || (colorChanged && originalColor));
      if (!likedChanged && restsFull.current) {
        animate(".heart-water", { y: 0, x: -10 }, { duration: 0 });
        return;
      }

      if (restsFull.current) {
        // Juicy elastic bounce
        animate(
          scope.current,
          {
            scale: [1, 0.76, 1.34, 0.93, 1.06, 1],
            y: [0, 1.5, -3, 0.8, -0.5, 0],
          },
          {
            duration: 0.52,
            ease: "easeInOut",
            times: [0, 0.16, 0.44, 0.7, 0.86, 1],
          },
        );
        animate(
          ".heart-water",
          { y: [24, -1, 0], x: [0, -12, -10] },
          { duration: 0.48, ease: [0.16, 1, 0.3, 1] },
        );
      } else {
        // Gentle deflate on unlike
        animate(
          scope.current,
          { scale: [1, 0.88, 1], y: 0 },
          { duration: 0.22, ease: "easeOut" },
        );
        animate(
          ".heart-water",
          { y: 24, x: 0 },
          { duration: 0.32, ease: [0.4, 0, 0.2, 1] },
        );
      }
    }, [activeLiked, originalColor, animate, scope]);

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
      const willBeLiked = !activeLiked;
      if (!isControlled) {
        setInternalLiked((prev) => !prev);
      }

      // If becoming liked, or if already liked and in trigger="click", trigger Insta burst & bounce
      if (willBeLiked || trigger === "click") {
        setBurstKey((k) => k + 1);
        if (trigger === "click" && activeLiked) {
          // Re-pop when clicked again
          animate(
            scope.current,
            {
              scale: [1, 0.8, 1.28, 0.95, 1],
              y: [0, 1, -2, 0.5, 0],
            },
            {
              duration: 0.45,
              ease: "easeInOut",
              times: [0, 0.18, 0.48, 0.78, 1],
            },
          );
        }
      }
      onClick?.(e);
    };

    return (
      <span className="relative inline-flex items-center justify-center" style={{ width: size, height: size, overflow: "visible" }}>
        {/* Instagram Heart Burst & Shockwave Rings */}
        <span className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-visible">
          <AnimatePresence>
            {burstKey > 0 && (
              <>
                {/* Expanding Luminous Ripple Halo */}
                <motion.span
                  key={`halo-${burstKey}`}
                  initial={{ scale: 0.5, opacity: 0.85 }}
                  animate={{ scale: 1.85, opacity: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.48, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute rounded-full border border-rose-500/60 pointer-events-none"
                  style={{ width: baseSize, height: baseSize }}
                />

                {/* Floating Instagram Vector Mini Hearts */}
                {miniHearts.map((p) => (
                  <motion.span
                    key={`mini-${burstKey}-${p.id}`}
                    initial={{ opacity: 0, x: 0, y: 0, scale: 0, rotate: 0 }}
                    animate={{
                      opacity: [0, 1, 1, 0],
                      x: [0, p.x * 0.45, p.x],
                      y: [0, p.y * 0.5, p.y],
                      scale: [0, p.scale, p.scale * 0.95, p.scale * 0.65],
                      rotate: [0, p.rotate * 0.5, p.rotate],
                    }}
                    exit={{ opacity: 0 }}
                    transition={{
                      duration: 0.72,
                      ease: [0.16, 1, 0.3, 1],
                      times: [0, 0.15, 0.65, 1],
                      delay: p.delay,
                    }}
                    className="absolute pointer-events-none"
                    style={{ width: p.sizePx, height: p.sizePx }}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill={p.color}
                      className="w-full h-full drop-shadow-[0_2px_5px_rgba(244,63,94,0.45)]"
                    >
                      <g opacity={isLightTone ? 0.28 : undefined}>
                      <path d={HEART_PATH} />
                      </g>
                    </svg>
                  </motion.span>
                ))}

                {/* Sparkle Micro-Dots */}
                {sparkles.map((sp) => (
                  <motion.span
                    key={`spk-${burstKey}-${sp.id}`}
                    initial={{ opacity: 0, x: 0, y: 0, scale: 0 }}
                    animate={{
                      opacity: [0, 0.9, 0],
                      x: sp.x,
                      y: sp.y,
                      scale: [0, 1.2, 0],
                    }}
                    exit={{ opacity: 0 }}
                    transition={{
                      duration: 0.5,
                      ease: "easeOut",
                      delay: sp.delay,
                    }}
                    className="absolute size-1 rounded-full bg-rose-300 pointer-events-none shadow-[0_0_6px_#fb7185]"
                  />
                ))}
              </>
            )}
          </AnimatePresence>
        </span>

        {/* Crisp Vector Main Heart with Fluid Surge */}
        <motion.svg
          ref={scope}
          xmlns="http://www.w3.org/2000/svg"
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={heartStroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`inline-block select-none transition-colors duration-200 ${className}`}
          style={{
            transformOrigin: "center center",
            willChange: "transform",
          }}
          onHoverStart={trigger === "hover" ? start : undefined}
          onHoverEnd={trigger === "hover" && !activeLiked ? stop : undefined}
          onClick={handleClick}
          {...props}
        >
          <g opacity={isLightTone ? 0.28 : undefined}>
          <defs>
            <clipPath id={clipId}>
              <path d={HEART_PATH} />
            </clipPath>
          </defs>

          {/* Hydrodynamic Liquid Wave Fill inside Heart Contour */}
          <g clipPath={`url(#${clipId})`}>
            <motion.path
              className="heart-water"
              d="M 0 3 C 4 0.5, 8 5.5, 12 3 C 16 0.5, 20 5.5, 24 3 C 28 0.5, 32 5.5, 36 3 C 40 0.5, 44 5.5, 48 3 L 48 32 L 0 32 Z"
              fill={liquidColor}
              stroke="none"
              initial={{ y: activeLiked || originalColor ? 0 : 24, x: 0 }}
            />
          </g>

          {/* Crisp Vector Heart Stroke */}
          <path d={HEART_PATH} />
          </g>
        </motion.svg>
      </span>
    );
  },
);

HeartIcon.displayName = "HeartIcon";
export default HeartIcon;