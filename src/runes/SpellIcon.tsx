import { useGameIcon } from "./useGameIcon";

type Props = {
  id: number;
  mode: "desktop" | "remote";
  className?: string;
};

/** Summoner-spell art from the League client's game data: proxied on the
 *  phone, fetched over IPC in the desktop flyout, like the rune icons. */
export function SpellIcon({ id, mode, className }: Props) {
  const img = useGameIcon("spell", id, mode);

  if (id <= 0 || !img.src) return <span className={`spell-icon-fallback ${className ?? ""}`} aria-hidden />;
  return <img key={img.key} className={`spell-icon ${className ?? ""}`} src={img.src} alt="" loading="lazy" draggable={false} onError={img.onError} onLoad={img.onLoad} />;
}
