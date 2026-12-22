import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Art, CardTip, cardFor } from "./TftHoverCard";
import { placeTone } from "./explorerStats";
import type { Assets } from "./model";

type Item = { key: string; id: string; name: string; avg: number; onHold?: () => void };

export function TftExplorerFrequency({ items, assets, onPreview }: {
  items: Item[]; assets: Assets; onPreview: (key: string | null) => void;
}) {
  const [hidden, setHidden] = useState(() => document.hidden);
  const [keyboard, setKeyboard] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const focused = useRef<string | null>(null);
  const hovered = useRef<string | null>(null);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  // An item that leaves the strip under the pointer or focus sends no leave or blur event.
  const keys = items.map(item => item.key).join("|");
  useEffect(() => {
    const present = new Set(keys.split("|"));
    const gone = (key: string | null) => key !== null && !present.has(key);
    if (!gone(hovered.current) && !gone(focused.current)) return;
    if (gone(hovered.current)) hovered.current = null;
    if (gone(focused.current)) { focused.current = null; setKeyboard(false); }
    onPreview(hovered.current ?? focused.current);
  }, [keys, onPreview]);
  useEffect(() => () => onPreview(null), [onPreview]);

  const moving = items.length >= 5;
  const renderItem = ({ key, id, name, avg, onHold }: Item, copy: boolean) => {
    const value = avg.toFixed(2);
    const content = <>
      <span className="xp-item"><Art id={id} asset={assets.items[id]} /></span>
      <span data-place-tone={placeTone(avg)}>{value}</span>
    </>;
    const pointer = {
      onPointerEnter: () => { hovered.current = key; onPreview(key); },
      onPointerLeave: () => { hovered.current = null; onPreview(focused.current); },
    };
    return <CardTip key={key} label={name} card={cardFor("item", id, assets)} side="top">
      {copy
        ? <span className="xp-frequency-item" aria-disabled={!onHold || undefined} {...pointer} onClick={onHold}>{content}</span>
        : <Button type="button" variant="ghost" className="xp-frequency-item"
            aria-label={`Hold ${name}. Average place ${value}`} aria-disabled={!onHold || undefined}
            {...pointer} onClick={onHold}
            onFocus={event => {
              if (!event.currentTarget.matches(":focus-visible")) return;
              focused.current = key;
              // Return to normal scroll so Tab can reach items that have drifted out of view.
              if (moving) setKeyboard(true);
              onPreview(key);
            }}
            onBlur={event => {
              focused.current = null;
              if (!viewport.current?.matches(":hover") && !viewport.current?.contains(event.relatedTarget)) setKeyboard(false);
              onPreview(hovered.current);
            }}>{content}</Button>}
    </CardTip>;
  };

  useLayoutEffect(() => {
    if (!keyboard || !viewport.current) return;
    const scroller = viewport.current;
    const item = document.activeElement;
    if (!item || !scroller.contains(item)) return;
    const bounds = scroller.getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    scroller.scrollLeft += Math.min(0, rect.left - bounds.left) + Math.max(0, rect.right - bounds.right);
  }, [keyboard]);

  return <section className="xp-frequency" aria-label="Most frequent items">
    <div className="xp-frequency-label"><strong>Most frequent</strong><span>Avg place</span></div>
    <div className="xp-frequency-viewport" ref={viewport} data-moving={moving || undefined}
      data-hidden={hidden || undefined} data-keyboard={keyboard || undefined}
      onPointerLeave={() => { if (!focused.current) setKeyboard(false); }}>
      <div className="xp-frequency-track">
        <div className="xp-frequency-group">{items.map(item => renderItem(item, false))}</div>
        {moving && <div className="xp-frequency-group xp-frequency-copy" aria-hidden="true">
          {items.map(item => renderItem(item, true))}
        </div>}
      </div>
    </div>
  </section>;
}
