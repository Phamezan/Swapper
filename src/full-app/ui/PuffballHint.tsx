import { useEffect, useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { RUN_EVENT } from "../../onboarding/onboardingModel";
import { MisoSprite } from "./DashboardEmpty";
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

/** One-time, non-blocking coachmark: Miso points at `children` until "Got it", Escape, or using the target. */
export function PuffballHint({ id, active, title, body, side = "top", align = "start", children }: Props) {
  const [dismissed, setDismissed] = useState(() => isHintDismissed(id));
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [visible, setVisible] = useState(() => typeof ResizeObserver === "undefined");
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

  const dismiss = () => {
    setDismissed(true);
    dismissHint(id);
  };

  // The tree stays the same open or closed, so the target never remounts (and keeps focus) when the hint goes away.
  return <Popover.Root modal={false} open={open} onOpenChange={next => { if (!next) dismiss(); }}>
    <Popover.Anchor ref={setAnchor} asChild data-puffball-spotlight={open ? "true" : undefined} onClick={open ? dismiss : undefined}>{children}</Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="puffball-hint" side={side} align={align} sideOffset={14} collisionPadding={12}
        aria-labelledby={`puffball-hint-${id}`}
        onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => event.preventDefault()} onFocusOutside={event => event.preventDefault()}>
        <MisoSprite state="perk-up" iterations={1} thenState="sit" size="xs" className="puffball-hint-mascot" />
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
