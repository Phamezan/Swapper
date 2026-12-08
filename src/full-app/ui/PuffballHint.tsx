import { useEffect, useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { RUN_EVENT } from "../../onboarding/onboardingModel";
import { Puffball } from "./Puffball";
import "./puffball-hint.css";

const PREFIX = "swapper.hint.";
/** Dispatched on `window` with the hint id (or null after a reset) so mounted hints follow storage. */
const CHANGE_EVENT = "swapper:hint-change";

type HintStorage = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
type Side = "top" | "right" | "bottom" | "left";

function hintStorage(): HintStorage | null {
  try { return window.localStorage; } catch { return null; }
}

function announce(id: string | null) {
  try { window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: id })); } catch { /* no window (tests, SSR) */ }
}

export function isHintDismissed(id: string, storage = hintStorage()): boolean {
  try { return storage?.getItem(PREFIX + id) === "1"; } catch { return false; }
}

export function dismissHint(id: string, storage = hintStorage()) {
  try { storage?.setItem(PREFIX + id, "1"); } catch { /* storage full or blocked: still hidden for this session */ }
  announce(id);
}

export function resetHints(storage = hintStorage()) {
  try {
    if (storage) {
      // Backwards, so removals don't shift the keys still to visit.
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (key?.startsWith(PREFIX)) storage.removeItem(key);
      }
    }
  } catch { /* nothing to reset */ }
  announce(null);
}

// "Run setup again" replays first-run guidance; Settings is open then, so this can't wait for a hint to mount.
if (typeof window !== "undefined") window.addEventListener(RUN_EVENT, () => resetHints());

/** Where Puffball looks from the card, per side the card ends up on: toward the highlighted target. */
const GAZE: Record<Side, { x: number; y: number }> = {
  top: { x: 0.2, y: 0.9 },
  bottom: { x: 0.2, y: -0.9 },
  left: { x: 0.95, y: 0.15 },
  right: { x: -0.95, y: 0.15 },
};

type Props = {
  id: string;
  /** Whether the target is usable right now; an inactive hint hides but stays unseen. */
  active: boolean;
  title: string;
  body: string;
  side?: Side;
  align?: "start" | "center" | "end";
  /** One element that accepts a ref and spreads extra props onto its root (Radix `asChild`). */
  children: ReactNode;
};

/** One-time, non-blocking coachmark: Puffball points at `children` until "Got it", Escape, or using the target. */
export function PuffballHint({ id, active, title, body, side = "top", align = "start", children }: Props) {
  const [dismissed, setDismissed] = useState(() => isHintDismissed(id));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(() => typeof ResizeObserver === "undefined");
  const [card, setCard] = useState<HTMLDivElement | null>(null);
  const [placed, setPlaced] = useState<Side>(side);
  const open = active && visible && !dismissed;

  useEffect(() => {
    setDismissed(isHintDismissed(id));
    const onChange = (event: Event) => {
      const changed = (event as CustomEvent<string | null>).detail;
      if (changed === id) setDismissed(true);
      else if (changed === null) setDismissed(false);
    };
    window.addEventListener(CHANGE_EVENT, onChange);
    return () => window.removeEventListener(CHANGE_EVENT, onChange);
  }, [id]);

  // Embedded views stay mounted behind `display: none` when on other pages; only open while the target has layout.
  useEffect(() => {
    if (!anchor || typeof ResizeObserver === "undefined") return;
    const sync = () => {
      const box = anchor.getBoundingClientRect();
      setVisible(box.width > 0 && box.height > 0);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(anchor);
    return () => observer.disconnect();
  }, [anchor]);

  // Radix flips the card when it doesn't fit; follow it so Puffball keeps looking at the target.
  useEffect(() => {
    if (!card) return;
    const sync = () => setPlaced((card.dataset.side as Side | undefined) ?? side);
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(card, { attributes: true, attributeFilter: ["data-side"] });
    return () => observer.disconnect();
  }, [card, side]);

  const dismiss = () => {
    setDismissed(true);
    dismissHint(id);
  };

  // The tree stays the same open or closed, so the target never remounts (and keeps focus) when the hint goes away.
  return <Popover.Root modal={false} open={open} onOpenChange={next => { if (!next) dismiss(); }}>
    <Popover.Anchor ref={setAnchor} asChild data-puffball-spotlight={open ? "true" : undefined} onClick={open ? dismiss : undefined}>{children}</Popover.Anchor>
    <Popover.Portal>
      <Popover.Content ref={setCard} className="puffball-hint" side={side} align={align} sideOffset={14} collisionPadding={12}
        aria-labelledby={`puffball-hint-${id}`}
        onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => event.preventDefault()} onFocusOutside={event => event.preventDefault()}>
        {/* "loading" is the calm awake pose: a gentle bob with twinkles (there is no idle state). */}
        <Puffball state="loading" size={60} gazeTarget={GAZE[placed]} className="puffball-hint-mascot" />
        <div className="puffball-hint-copy">
          <strong id={`puffball-hint-${id}`}>{title}</strong>
          <p>{body}</p>
          <button type="button" className="puffball-hint-dismiss" onClick={dismiss}>Got it</button>
        </div>
        <Popover.Arrow className="puffball-hint-arrow" width={16} height={8} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
