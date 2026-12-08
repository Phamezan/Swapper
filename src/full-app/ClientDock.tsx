import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useRiotClientIcon } from "../riotIcon";
import lolIcon from "../assets/client-icons/lol.png";
import tftIcon from "../assets/client-icons/tft.svg";
import { dockActionLabel, dockLabel, launchLabel, otherTargets, shownTarget, type ClientState, type DockTarget } from "./clientDockModel";
import { RefreshIcon } from "./ui/icons";
import { PuffballHint, dismissHint } from "./ui/PuffballHint";
import { Tooltip } from "./ui/Tooltip";
import "./client-dock.css";

const DOCK_HINT = "titlebar-client-dock";

export type ClientDockProps = {
  target: DockTarget;
  state: ClientState;
  /** Launches the client when closed, restarts it otherwise (the shared restart flow). */
  onLaunch: (target?: DockTarget) => void;
  onOpenLive: () => void;
  /** Pause the first-run coachmark on pages showing their own PuffballHint. */
  showHint?: boolean;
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

/** Direct client action, with a shortcut to the live view during draft or play. */
export function ClientDock({ target, state, onLaunch, onOpenLive, showHint = true }: ClientDockProps) {
  const game = shownTarget(target, state);
  const action = dockActionLabel(state, game);
  const live = state === "champ_select" || state === "in_game";
  const busy = state === "launching" || state === "restarting";
  const hasShortcuts = !live && !busy;
  const canRestart = state === "connected" || state === "trouble";
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const intent = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mainButton = useRef<HTMLButtonElement>(null);
  const shortcuts = useRef<HTMLDivElement>(null);
  const shortcutsId = useId();
  const open = hasShortcuts && !dismissed && (hovered || focused);

  const dismiss = useCallback(() => {
    clearTimeout(intent.current);
    if (shortcuts.current?.contains(document.activeElement)) mainButton.current?.focus();
    setDismissed(true);
  }, []);
  useEffect(() => () => clearTimeout(intent.current), []);
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") dismiss(); };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [open, dismiss]);

  const button = <button ref={mainButton} type="button" className="dock-action" disabled={busy}
    aria-label={action} aria-expanded={hasShortcuts ? open : undefined} aria-controls={hasShortcuts ? shortcutsId : undefined}
    onClick={() => { dismissHint(DOCK_HINT); if (live) onOpenLive(); else onLaunch(); }}>
    <span key={state}>{dockLabel(state)}</span>
    <span key={game} className="game-emblem" aria-hidden>
      <EmblemMark target={game} />
      {canRestart || live ? <i key={state} className="emblem-dot" /> : null}
      {(canRestart || state === "restarting") && <RefreshIcon className="emblem-refresh" size={12} />}
    </span>
  </button>;

  return <div className={`client-dock is-${state}`} data-target={game}
    onPointerEnter={event => {
      if (!hasShortcuts || event.pointerType === "touch") return;
      intent.current = setTimeout(() => { dismissHint(DOCK_HINT); setDismissed(false); setHovered(true); }, 140);
    }}
    onPointerLeave={() => { clearTimeout(intent.current); setHovered(false); }}
    onFocus={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) { setDismissed(false); setFocused(true); }
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
    <PuffballHint id={DOCK_HINT} active={showHint && hasShortcuts && !open} side="bottom" align="end"
      title="Quick game launcher" body="Click to launch or restart your default game, or hover to open another Riot game once.">
      {button}
    </PuffballHint>
    {hasShortcuts && <div ref={shortcuts} id={shortcutsId} className="dock-shortcuts" data-open={open} inert={!open}>
      <div className="dock-shortcut-pill" role="group" aria-label="Launch another game">
        {otherTargets(target).map(game => <Tooltip key={game} label={launchLabel(game)} side="bottom">
          <button type="button" className="dock-shortcut" aria-label={launchLabel(game)} onClick={() => { dismissHint(DOCK_HINT); dismiss(); onLaunch(game); }}>
            <EmblemMark target={game} />
          </button>
        </Tooltip>)}
      </div>
    </div>}
  </div>;
}
