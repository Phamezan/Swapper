import { useRiotClientIcon } from "../riotIcon";
import lolIcon from "../assets/client-icons/lol.png";
import tftIcon from "../assets/client-icons/tft.svg";
import type { LaunchTarget } from "../app/types";

/** Original two-stroke V in VALORANT red; no bundled file needed. */
const ValorantMark = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden focusable="false">
    <path fill="#ff4655" d="M2.5 5 13.6 19H8.9L2.5 11z" />
    <path fill="#ff4655" d="M21.5 5v6l-2.4 3h-4.7z" />
  </svg>
);

/** Neutral fallback when the installed Riot Client's own icon can't be read. */
const RiotFallbackMark = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden focusable="false">
    <path fill="#ece9e2" d="M4 8.2 13.6 4l6.4 2.2-.9 9.4-2.6.3-.4-5.2-1.4.2.4 5.2-2.4.3-.5-5-1.4.2.5 5-2.2.3-.4-4.4L7.6 13l.5 3.6-2.1.3z" />
    <path fill="#ece9e2" d="m8.4 18 11.2-1.2.3 2.6L8.7 20.6z" />
  </svg>
);

export function GameEmblem({ target, className = "game-emblem-mark" }: { target: LaunchTarget; className?: string }) {
  const riotIcon = useRiotClientIcon();
  if (target === "league") return <img className={className} src={lolIcon} alt="" draggable={false} />;
  if (target === "tft") return <img className={className} src={tftIcon} alt="" draggable={false} />;
  if (target === "valorant") return <ValorantMark className={className} />;
  return riotIcon ? <img className={className} src={riotIcon} alt="" draggable={false} /> : <RiotFallbackMark className={className} />;
}
