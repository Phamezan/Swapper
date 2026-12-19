import { AccountsIcon } from './ui/icons';
import type { PlayerHit } from './playerModel';
import { useRetryableSource } from '../lib/retryReact';

export function ProfileIcon({ player, size = 32 }: { player: Pick<PlayerHit, 'riotId' | 'icon'>; size?: number }) {
  const img = useRetryableSource([player.icon]);
  return img.src ? <img key={img.key} className="search-profile-icon" src={img.src} width={size} height={size} alt="" onError={img.onError} onLoad={img.onLoad} />
    : <span className="search-profile-icon is-fallback" style={{ width: size, height: size }} aria-label="Profile icon unavailable"><AccountsIcon size={Math.round(size * .55)} aria-hidden /></span>;
}
