import { useEffect, useState } from "react";
import { cachedIcon, loadIcon } from "./iconLoader";
import { scheduleRetry } from "../lib/retry";
import { useRetryableSource, useRetryTick } from "../lib/retryReact";
import { resolveItemName, useItemInfo } from "../full-app/itemDetails";
import { ItemTooltipContent } from "../full-app/ItemTooltip";
import { Tooltip } from "../full-app/ui/Tooltip";

type Props = {
  id: number;
  /** The item's display name; used as the image title and alt text. */
  name?: string;
  mode: "desktop" | "remote";
  className?: string;
  /** Omit the inner tooltip when an outer wrapper (like `Slot`) owns it. */
  noTooltip?: boolean;
};

/** Item art from the League client's game data: proxied on the phone, fetched
 *  over IPC in the desktop flyout, like the rune and spell icons. The name and
 *  description are shown on hover and to screen readers. */
export function ItemIcon({ id, name, mode, className, noTooltip }: Props) {
  const key = `item:${id}`;
  const tick = useRetryTick();
  const [src, setSrc] = useState<string | null>(() =>
    mode === "remote" && id > 0 ? `/api/item/icon/${id}` : cachedIcon(key) ?? null,
  );
  const img = useRetryableSource([src]);
  const info = useItemInfo(id, mode === "desktop" && !noTooltip && id > 0);

  useEffect(() => {
    if (id <= 0) {
      setSrc(null);
      return;
    }
    if (mode !== "desktop") {
      setSrc(`/api/item/icon/${id}`);
      return;
    }
    const cached = cachedIcon(key);
    if (cached) {
      setSrc(cached);
      return;
    }
    let live = true;
    void loadIcon(key, () =>
      import("@tauri-apps/api/core").then(({ invoke }) => invoke<string>("item_icon", { id })),
    )
      .then((data) => {
        if (live) setSrc(data);
      })
      .catch(() => { scheduleRetry(); });
    return () => {
      live = false;
    };
  }, [id, key, mode, tick]);

  const label = resolveItemName(id, name, info);
  if (id <= 0) return <span className={`item-icon-fallback ${className ?? ""}`} aria-hidden />;
  const node = !img.src ? (
    <span
      className={`item-icon-fallback ${className ?? ""}`}
      role="img" aria-label={label}
    />
  ) : (
    <img
      key={img.key}
      className={`item-icon ${className ?? ""}`}
      src={img.src}
      alt={label}
      loading="lazy"
      draggable={false}
      onError={img.onError}
    />
  );
  if (noTooltip) return node;
  const hasRich = mode === "desktop" && Boolean((info?.price ?? 0) > 0 || info?.description?.trim());
  return (
    <Tooltip
      label={label}
      content={hasRich ? <ItemTooltipContent name={label} info={info} /> : undefined}
      className={hasRich ? "is-item" : undefined}
    >
      {node}
    </Tooltip>
  );
}
