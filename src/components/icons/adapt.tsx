import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ForwardRefExoticComponent,
  type RefAttributes,
} from "react";
import type { AnimatedIconHandle, AnimatedIconProps } from "./types";

export type SnapAdapterProps = AnimatedIconProps & {
  absoluteStrokeWidth?: boolean;
};

const INTERACTIVE_PARENT =
  'button, a, [role="button"], [role="menuitem"], [role="option"], [role="tab"], label';

const useIsoLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

export function adaptSnapIcon(
  IconComponent: ForwardRefExoticComponent<AnimatedIconProps & RefAttributes<AnimatedIconHandle>>,
  displayName: string,
  defaults?: {
    baseClassName?: string;
    strokeWidth?: number;
    ariaHiddenByDefault?: boolean;
  },
) {
  const defaultStroke = defaults?.strokeWidth ?? 1.75;
  const baseClassName = defaults?.baseClassName;
  const ariaHiddenByDefault = defaults?.ariaHiddenByDefault ?? false;

  const Adapted = forwardRef<AnimatedIconHandle, SnapAdapterProps>(
    (
      {
        size = 24,
        strokeWidth = defaultStroke,
        className,
        trigger,
        absoluteStrokeWidth: _absoluteStrokeWidth,
        style,
        ...props
      },
      ref,
    ) => {
      const snapId = useId();
      const innerRef = useRef<AnimatedIconHandle>(null);
      const [parentDriven, setParentDriven] = useState(false);

      useImperativeHandle(ref, () => ({
        startAnimation: () => innerRef.current?.startAnimation(),
        stopAnimation: () => innerRef.current?.stopAnimation(),
      }));

      useIsoLayoutEffect(() => {
        if (trigger !== undefined && trigger !== "hover") {
          setParentDriven(false);
          return;
        }
        const selector = `[data-snap-icon="${snapId.replace(/"/g, '\\"')}"]`;
        const svg = document.querySelector(selector);
        const parent = svg?.closest<HTMLElement>(INTERACTIVE_PARENT);
        if (!parent) {
          setParentDriven(false);
          return;
        }
        setParentDriven(true);
        const isDisabled = () =>
          ("disabled" in parent && Boolean((parent as HTMLButtonElement).disabled)) ||
          parent.getAttribute("aria-disabled") === "true";
        const onEnter = () => {
          if (!isDisabled()) innerRef.current?.startAnimation();
        };
        const onLeave = () => {
          innerRef.current?.stopAnimation();
        };
        parent.addEventListener("mouseenter", onEnter, { passive: true });
        parent.addEventListener("mouseleave", onLeave, { passive: true });
        return () => {
          parent.removeEventListener("mouseenter", onEnter);
          parent.removeEventListener("mouseleave", onLeave);
        };
      }, [snapId, trigger]);

      const mergedClass = [baseClassName, className].filter(Boolean).join(" ") || undefined;
      const resolvedTrigger = trigger ?? (parentDriven ? "manual" : "hover");
      const ariaHidden =
        props["aria-hidden"] !== undefined
          ? props["aria-hidden"]
          : ariaHiddenByDefault && !props["aria-label"]
            ? true
            : undefined;
      const dataAttr = { "data-snap-icon": snapId } as Record<string, string>;

      return (
        <IconComponent
          ref={innerRef}
          size={size}
          strokeWidth={strokeWidth}
          className={mergedClass}
          trigger={resolvedTrigger}
          aria-hidden={ariaHidden}
          style={style ? { overflow: "visible", ...style } : { overflow: "visible" }}
          {...dataAttr}
          {...props}
        />
      );
    },
  );

  Adapted.displayName = displayName;
  return Adapted;
}
