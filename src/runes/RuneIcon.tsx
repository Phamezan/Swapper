import { useGameIcon } from "./useGameIcon";

type Props = {
  id: number;
  mode: "desktop" | "remote";
  className?: string;
};

/** Rune art from the League client's game data: proxied on the phone, fetched
 *  over IPC in the desktop flyout, because the webview cannot reach the LCU. */
export function RuneIcon({ id, mode, className }: Props) {
  const img = useGameIcon("rune", id, mode);

  if (!img.src) return <span className={`rune-icon-fallback ${className ?? ""}`} aria-hidden />;
  return <img key={img.key} className={className} src={img.src} alt="" loading="lazy" draggable={false} onError={img.onError} onLoad={img.onLoad} />;
}
