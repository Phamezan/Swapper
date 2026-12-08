import { useCallback, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Dialog } from "radix-ui";
import type { DockTarget } from "./clientDockModel";

type Ask = "ask" | "defer" | "unsaved";

export const CLOSE_RUNNING_GAME = {
  title: "Close running game?",
  body: "Restarting now will close the running game and can disconnect an active match.",
};

const COPY: Record<Ask, { title: string; body: string }> = {
  defer: CLOSE_RUNNING_GAME,
  ask: { title: "Restart during champion select?", body: "Restarting now dodges champion select and can cost LP." },
  unsaved: { title: "Save this account first", body: "Save this account in Accounts first. Then Swapper can restart for you." },
};

/** Ask for confirmation when the backend plan reports champion select or a running game. */
export function useRestartClient(restart: (target?: DockTarget, force?: boolean) => boolean) {
  const [ask, setAsk] = useState<{ kind: Ask; target?: DockTarget } | null>(null);
  const restartRef = useRef(restart);
  restartRef.current = restart;
  const request = useCallback(async (target?: DockTarget) => {
    // An unreadable plan asks instead of restarting on a guess.
    const plan = await invoke<string>("restart_plan").catch(() => "ask");
    if (plan === "defer" || plan === "ask") setAsk({ kind: plan, target });
    else if (!restartRef.current(target)) setAsk({ kind: "unsaved" });
  }, []);
  const confirm = () => {
    if (ask && ask.kind !== "unsaved") {
      setAsk(restartRef.current(ask.target, ask.kind === "defer") ? null : { kind: "unsaved" });
    }
  };
  const dialog = <Dialog.Root open={ask !== null} onOpenChange={open => { if (!open) setAsk(null); }}>
    {ask && <Dialog.Portal container={document.querySelector(".fa-frame")}>
      <Dialog.Overlay className="restart-scrim" />
      <Dialog.Content className="restart-dialog ui-card is-raised" aria-describedby="restart-body">
        <Dialog.Title>{COPY[ask.kind].title}</Dialog.Title>
        <Dialog.Description id="restart-body">{COPY[ask.kind].body}</Dialog.Description>
        <div className="restart-actions">
          {ask.kind !== "unsaved" && <button type="button" className="fa-primary is-compact" onClick={confirm}>Restart anyway</button>}
          <Dialog.Close className="fa-secondary is-compact">{ask.kind === "unsaved" ? "OK" : "Cancel"}</Dialog.Close>
        </div>
      </Dialog.Content>
    </Dialog.Portal>}
  </Dialog.Root>;
  return { request, dialog };
}
