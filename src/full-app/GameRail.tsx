import { useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { GameEmblem } from "../components/GameEmblem";
import { APP_PAGES, GAMES, type AppPage, type GameId } from "./gameNavigation";
import { Tooltip } from "./ui/Tooltip";

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  const last = buttons.length - 1;
  const next = event.key === "Home" ? 0 : event.key === "End" ? last
    : (index + (event.key === "ArrowDown" ? 1 : last)) % buttons.length;
  buttons[next].focus();
}

export function GameRail({ game, app, onGame, onApp }: {
  game: GameId; app?: AppPage; onGame: (game: GameId) => void; onApp: (page: AppPage) => void;
}) {
  const [focusedGame, setFocusedGame] = useState<GameId | null>(null);
  return <nav className="game-rail" aria-label="Games">
    <div className="game-rail-games" onKeyDown={moveFocus} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocusedGame(null);
    }}>
      {GAMES.map(entry => <Tooltip key={entry.id} label={entry.name} side="right">
        <Button type="button" className="game-rail-tile" variant="ghost" size="icon"
          aria-label={entry.name} aria-current={!app && entry.id === game ? "page" : undefined}
          tabIndex={entry.id === (focusedGame ?? game) ? 0 : -1}
          onFocus={() => setFocusedGame(entry.id)} onClick={() => onGame(entry.id)}>
          <GameEmblem target={entry.icon} />
        </Button>
      </Tooltip>)}
    </div>
    <div className="game-rail-foot" role="group" aria-label="Swapper">
      {APP_PAGES.map(({ id, icon: Icon }) => <Tooltip key={id} label={id} side="right">
        <Button type="button" className="game-rail-tile" variant="ghost" size="icon"
          aria-label={id} aria-current={app === id ? "page" : undefined} onClick={() => onApp(id)}>
          <Icon size={20} aria-hidden />
        </Button>
      </Tooltip>)}
    </div>
  </nav>;
}
