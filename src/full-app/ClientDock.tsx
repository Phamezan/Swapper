import { useRef, useState } from "react";
import { Popover } from "radix-ui";
import { ChevronDown } from "lucide-react";
import { useRiotClientIcon } from "../riotIcon";
import lolIcon from "../assets/client-icons/lol.png";
import tftIcon from "../assets/client-icons/tft.svg";
import { RefreshIcon, SettingsIcon, SwitchIcon, PlayIcon } from "./ui/icons";
import { DOCK_GAME_NAMES, dockLabel, dockSubline, primaryAction, shownTarget, type ClientState, type DockTarget } from "./clientDockModel";
import "./client-dock.css";

export type ClientDockProps = {
  target: DockTarget;
  state: ClientState;
  accountName?: string | null;
  region?: string | null;
  /** Launches the client when closed, restarts it otherwise (the shared restart flow). */
  onLaunch: () => void;
  onSwitchAccount: () => void;
  onOpenSettings: () => void;
  onOpenLive: () => void;
};

/** Original two-stroke V in VALORANT red; no bundled file needed. */
const ValorantMark = () => <svg className="emblem-mark" viewBox="0 0 24 24" aria-hidden>
  <path fill="#ff4655" d="M2.5 5 13.6 19H8.9L2.5 11z" />
  <path fill="#ff4655" d="M21.5 5v6l-2.4 3h-4.7z" />
</svg>;

/** Neutral fallback when the installed Riot Client's own icon can't be read. */
const RiotFallbackMark = () => <svg className="emblem-mark" viewBox="0 0 24 24" aria-hidden>
  <path fill="#ece9e2" d="M4 8.2 13.6 4l6.4 2.2-.9 9.4-2.6.3-.4-5.2-1.4.2.4 5.2-2.4.3-.5-5-1.4.2.5 5-2.2.3-.4-4.4L7.6 13l.5 3.6-2.1.3z" />
  <path fill="#ece9e2" d="m8.4 18 11.2-1.2.3 2.6L8.7 20.6z" />
</svg>;

function EmblemMark({ target }: { target: DockTarget }) {
  const riotIcon = useRiotClientIcon();
  if (target === "league") return <img className="emblem-mark" src={lolIcon} alt="" />;
  if (target === "tft") return <img className="emblem-mark" src={tftIcon} alt="" />;
  if (target === "valorant") return <ValorantMark />;
  return riotIcon ? <img className="emblem-mark" src={riotIcon} alt="" /> : <RiotFallbackMark />;
}

/** The game's mark inside a 24px orbital ring whose stroke tells the client state. */
export function GameEmblem({ target, state }: { target: DockTarget; state: ClientState }) {
  return <span className={`game-emblem is-${state}`} data-target={target} aria-hidden>
    <svg className="emblem-ring" viewBox="0 0 24 24">
      <circle className="ring-track" cx="12" cy="12" r="11" />
      <circle className="ring-arc" cx="12" cy="12" r="11" pathLength={100} />
    </svg>
    <EmblemMark target={target} />
    {state === "connected" && <i className="emblem-dot" />}
  </span>;
}

/** Popover body: which game, who is signed in, and the three client actions. */
export function DockPanel({ target, state, accountName, region, onAction }: Pick<ClientDockProps, "target" | "state" | "accountName" | "region"> & {
  onAction: (action: "primary" | "switch" | "settings") => void;
}) {
  const game = shownTarget(target, state);
  return <>
    <div className="dock-panel-head">
      <GameEmblem target={game} state={state} />
      <div className="dock-panel-copy">
        <strong>{DOCK_GAME_NAMES[game]}{region && <span className="dock-region">{region}</span>}</strong>
        <span>{dockSubline(state, game, accountName)}</span>
      </div>
    </div>
    <div className="dock-panel-actions">
      <button type="button" disabled={state === "launching"} onClick={() => onAction("primary")}>
        {state === "closed" ? <PlayIcon size={16} aria-hidden /> : <RefreshIcon size={16} aria-hidden />}{primaryAction(state, game)}
      </button>
      <button type="button" onClick={() => onAction("switch")}><SwitchIcon size={16} aria-hidden />Switch account</button>
      <button type="button" onClick={() => onAction("settings")}><SettingsIcon size={16} aria-hidden />Client settings</button>
    </div>
  </>;
}

/** Title bar client dock: a quiet launch chip when closed, a borderless status otherwise. */
export function ClientDock(props: ClientDockProps) {
  const { target, state, onLaunch, onOpenLive } = props;
  const [open, setOpen] = useState(false);
  // A panel action moves focus elsewhere (the account picker, a page); don't pull it back to the trigger.
  const acted = useRef(false);
  const game = shownTarget(target, state);
  const label = dockLabel(state, game);
  const live = state === "champ_select" || state === "in_game";
  const run = (action: "primary" | "switch" | "settings") => {
    acted.current = true;
    setOpen(false);
    if (action === "primary") onLaunch();
    else if (action === "switch") props.onSwitchAccount();
    else props.onOpenSettings();
  };
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Anchor asChild>
      <div className={`client-dock is-${state}`} data-target={game}>
        {state === "closed" ? <div className="dock-chip">
            <button type="button" className="dock-launch" onClick={onLaunch}><GameEmblem target={game} state={state} /><span>{label}</span></button>
            <Popover.Trigger asChild><button type="button" className="dock-chevron" aria-label="Client options"><ChevronDown size={15} aria-hidden /></button></Popover.Trigger>
          </div>
          : live ? <button type="button" className="dock-status" onClick={onOpenLive} aria-label={`${label}, open ${state === "in_game" ? "live game" : "champion select"}`}>
            <GameEmblem target={game} state={state} /><span>{label}</span>
          </button>
          : <Popover.Trigger asChild><button type="button" className="dock-status" aria-label={`${label}, client options`}>
            <GameEmblem target={game} state={state} /><span>{label}</span><ChevronDown className="dock-caret" size={15} aria-hidden />
          </button></Popover.Trigger>}
      </div>
    </Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="account-picker ui-popover client-dock-menu" aria-label="Client" side="bottom" align="end" sideOffset={8} collisionPadding={12}
        onCloseAutoFocus={event => { if (acted.current) { acted.current = false; event.preventDefault(); } }}>
        <DockPanel {...props} onAction={run} />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
