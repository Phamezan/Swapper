import type { KeyboardEvent } from "react";
import { GameEmblem } from "../components/GameEmblem";
import { nextGameIndex } from "./gameSwitchKeys";
import { APP_PAGES, GAMES, type AppPage, type GameId } from "./gameNavigation";

/** League | TFT segmented control: a radiogroup with one tab stop and arrow/Home/End selection. */
export function GameSwitch({ game, onGame }: { game: GameId; onGame: (game: GameId) => void }) {
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = nextGameIndex(GAMES.length, GAMES.findIndex(entry => entry.id === game), event.key);
    if (next == null) return;
    event.preventDefault();
    onGame(GAMES[next].id);
    event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[next]?.focus();
  };
  return <div className="game-switch" role="radiogroup" aria-label="Game" onKeyDown={move}>
    {GAMES.map(entry => <button key={entry.id} type="button" role="radio" aria-checked={entry.id === game}
      aria-label={entry.name} tabIndex={entry.id === game ? 0 : -1} onClick={() => onGame(entry.id)}>
      <GameEmblem target={entry.icon} /><span aria-hidden>{entry.label}</span>
    </button>)}
  </div>;
}

/** Accounts and Settings: app-wide pages pinned at the sidebar's foot, beside each other. */
export function SidebarFoot({ app, onApp }: { app?: AppPage; onApp: (page: AppPage) => void }) {
  return <div className="sidebar-foot" role="group" aria-label="Swapper">
    {APP_PAGES.map(({ id, icon: Icon }) => <button key={id} type="button" aria-current={app === id ? "page" : undefined} onClick={() => onApp(id)}>
      <Icon size={18} aria-hidden />{id}
    </button>)}
  </div>;
}
