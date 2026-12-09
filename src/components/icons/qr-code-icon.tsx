"use client";

import { forwardRef, useImperativeHandle, useCallback, useEffect, useId } from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";
import { motion, useAnimate, stagger } from "motion/react";

export interface QrCodeIconProps extends AnimatedIconProps {}

export const QrCodeIcon = forwardRef<AnimatedIconHandle, QrCodeIconProps>(
  (
    {
      size = 24,
      color = "currentColor",
      strokeWidth = 1.25,
      className = "",
      trigger = "hover",
      filled: filledProp = true,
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
    const uid = useId().replace(/:/g, "");
    const laserGlowId = `qr-laser-glow-${uid}`;

    const start = useCallback(async () => {
      if (!scope.current) return;

      // 1. Master Matrix Rig: Anticipation squeeze -> Focus pop -> Settle
      const masterAnim = animate(
        ".qr-master-rig",
        {
          scale: [1, 0.93, 1.05, 0.98, 1],
          rotate: [0, -1.2, 1.8, -0.4, 0],
        },
        {
          duration: 0.88,
          ease: "easeInOut",
          times: [0, 0.18, 0.48, 0.76, 1],
        },
      );

      // 2. Staggered Finder Reticles (TL -> TR -> BL): Sequential autofocus lock
      const findersAnim = animate(
        ".qr-finder",
        {
          scale: [1, 1.15, 0.92, 1.03, 1],
        },
        {
          duration: 0.72,
          delay: stagger(0.06),
          ease: "easeInOut",
          times: [0, 0.25, 0.55, 0.8, 1],
        },
      );

      // 3. Laser Scan Beam: Sweeps down and back with glowing tracking
      const laserAnim = animate(
        ".qr-laser-beam",
        {
          y: [0, 19, 0],
          opacity: [0, 1, 1, 0],
        },
        {
          duration: 0.82,
          ease: "easeInOut",
          times: [0, 0.48, 0.78, 1],
        },
      );

      // 4. Data Modules: Optical twinkle flicker
      const dataAnim = animate(
        ".qr-data-module",
        {
          scale: [1, 0.75, 1.25, 0.95, 1],
          opacity: [1, 0.4, 1, 0.8, 1],
        },
        {
          duration: 0.78,
          delay: stagger(0.012, { startDelay: 0.08 }),
          ease: "easeInOut",
          times: [0, 0.25, 0.5, 0.75, 1],
        },
      );

      await Promise.all([masterAnim, findersAnim, laserAnim, dataAnim]);
    }, [animate, scope]);

    const stop = useCallback(() => {
      if (!scope.current) return;

      try {
       animate(
        ".qr-master-rig",
        { scale: 1, rotate: 0 },
        { type: "spring", stiffness: 380, damping: 24, mass: 0.55 },
      );
      animate(
        ".qr-finder",
        { scale: 1 },
        { type: "spring", stiffness: 420, damping: 22, mass: 0.45 },
      );
      animate(
        ".qr-laser-beam",
        { y: 0, opacity: 0 },
        { duration: 0.15 },
      );
      animate(
        ".qr-data-module",
        { scale: 1, opacity: 1 },
        { type: "spring", stiffness: 400, damping: 24, mass: 0.4 },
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

    const activeColor = originalColor ? "#0EA5E9" : color;
    const laserColor = originalColor ? "#06B6D4" : activeColor;

    return (
      <motion.svg
        ref={scope}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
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
        <defs>
          <filter id={laserGlowId} x="-20%" y="-50%" width="140%" height="200%">
            <feGaussianBlur stdDeviation="0.75" result="blur" />
            <feComposite in="SourceGraphic" in2="blur" operator="over" />
          </filter>
        </defs>

        {/* Master QR Matrix Rig centered at 12px 12px */}
        <motion.g
          className="qr-master-rig"
          style={{
            transformBox: "view-box",
            originX: "12px", originY: "12px",
            willChange: "transform",
          }}
        >
          {/* ========================================== */}
          {/* 1. TOP-LEFT FINDER PATTERN (7x7 Target Lock) */}
          {/* ========================================== */}
          <motion.g
            className="qr-finder"
            style={{
              transformBox: "view-box",
              originX: "5.5px", originY: "5.5px",
              willChange: "transform",
            }}
          >
            <rect x="2" y="2" width="7" height="7" rx="1.5" fill={activeColor} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1} />
            <rect x="3" y="3" width="5" height="5" rx="0.8" fill={filled && !originalColor ? "var(--color-card, #FFFFFF)" : "#FFFFFF"} />
            <rect x="4.5" y="4.5" width="2" height="2" rx="0.4" fill={activeColor} />
          </motion.g>

          {/* ========================================== */}
          {/* 2. TOP-RIGHT FINDER PATTERN (7x7 Target Lock) */}
          {/* ========================================== */}
          <motion.g
            className="qr-finder"
            style={{
              transformBox: "view-box",
              originX: "18.5px", originY: "5.5px",
              willChange: "transform",
            }}
          >
            <rect x="15" y="2" width="7" height="7" rx="1.5" fill={activeColor} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1} />
            <rect x="16" y="3" width="5" height="5" rx="0.8" fill={filled && !originalColor ? "var(--color-card, #FFFFFF)" : "#FFFFFF"} />
            <rect x="17.5" y="4.5" width="2" height="2" rx="0.4" fill={activeColor} />
          </motion.g>

          {/* ========================================== */}
          {/* 3. BOTTOM-LEFT FINDER PATTERN (7x7 Target Lock) */}
          {/* ========================================== */}
          <motion.g
            className="qr-finder"
            style={{
              transformBox: "view-box",
              originX: "5.5px", originY: "18.5px",
              willChange: "transform",
            }}
          >
            <rect x="2" y="15" width="7" height="7" rx="1.5" fill={activeColor} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1} />
            <rect x="3" y="16" width="5" height="5" rx="0.8" fill={filled && !originalColor ? "var(--color-card, #FFFFFF)" : "#FFFFFF"} />
            <rect x="4.5" y="17.5" width="2" height="2" rx="0.4" fill={activeColor} />
          </motion.g>

          {/* ========================================== */}
          {/* 4. ISO QR DATA MODULES & TIMING TRACKS     */}
          {/* ========================================== */}
          <g className="qr-data-modules">
            {/* Timing Tracks */}
            <motion.rect className="qr-data-module" x="11" y="5" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "11.5px", originY: "5.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="13" y="5" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "13.5px", originY: "5.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="5" y="11" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "5.5px", originY: "11.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="5" y="13" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "5.5px", originY: "13.5px", willChange: "transform" }} />

            {/* Bottom-Right Alignment Marker */}
            <motion.g className="qr-data-module" style={{ transformBox: "view-box", originX: "18.5px", originY: "18.5px", willChange: "transform" }}>
              <rect x="15" y="15" width="7" height="7" rx="1.5" fill={activeColor} fillOpacity={isFullFill ? 1 : filled === "light" ? 0.22 : 1} />
              <rect x="16" y="16" width="5" height="5" rx="0.8" fill={filled && !originalColor ? "var(--color-card, #FFFFFF)" : "#FFFFFF"} />
              <rect x="17.5" y="17.5" width="2" height="2" rx="0.4" fill={activeColor} />
            </motion.g>

            {/* Center & Format Data Blocks */}
            <motion.rect className="qr-data-module" x="11" y="2" width="2" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "12px", originY: "2.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="2" y="11" width="1" height="2" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "2.5px", originY: "12px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="11" y="11" width="2" height="2" rx="0.4" fill={activeColor} style={{ transformBox: "view-box", originX: "12px", originY: "12px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="14" y="11" width="1" height="2" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "14.5px", originY: "12px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="11" y="14" width="2" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "12px", originY: "14.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="8" y="11" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "8.5px", originY: "11.5px", willChange: "transform" }} />
            <motion.rect className="qr-data-module" x="11" y="8" width="1" height="1" rx="0.2" fill={activeColor} style={{ transformBox: "view-box", originX: "11.5px", originY: "8.5px", willChange: "transform" }} />
          </g>

          {/* ========================================== */}
          {/* 5. GLOWING OPTICAL LASER SCANNER BEAM      */}
          {/* ========================================== */}
          <motion.g
            className="qr-laser-beam"
            initial={{ opacity: 0, y: 2 }}
            style={{
              transformBox: "view-box",
              willChange: "transform, opacity",
            }}
          >
            <line
              x1="1.5"
              y1="2"
              x2="22.5"
              y2="2"
              stroke={laserColor}
              strokeWidth={2}
              strokeLinecap="round"
              filter={`url(#${laserGlowId})`}
            />
            <line
              x1="3"
              y1="2"
              x2="21"
              y2="2"
              stroke="#FFFFFF"
              strokeWidth={0.8}
              strokeLinecap="round"
              opacity={0.9}
            />
          </motion.g>
        </motion.g>
        </g>
      </motion.svg>
    );
  },
);

QrCodeIcon.displayName = "QrCodeIcon";
export default QrCodeIcon;