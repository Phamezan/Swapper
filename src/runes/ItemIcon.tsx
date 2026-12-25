import { useGameIcon } from "./useGameIcon";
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
  const img = useGameIcon("item", id, mode);
  const info = useItemInfo(id, mode === "desktop" && !noTooltip && id > 0);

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
      onError={img.onError} onLoad={img.onLoad}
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
