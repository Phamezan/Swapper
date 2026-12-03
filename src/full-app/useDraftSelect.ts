import { useEffect, useRef, useState } from "react";
import type { DraftActions } from "./draftActions";

export type DraftSelect = {
  /** The champion being hovered or locked right now; 0 when none. */
  pending: number; locking: number;
  notice: string;
  canChoose: (id: number) => boolean;
  canCommit: (id: number) => boolean;
  hover: (id: number) => Promise<void>;
  commit: (id: number) => Promise<void>;
};

/** The one way to select and to confirm a pick or ban, shared by the champion grid and the ban list. */
export function useDraftSelect({ actions, banning, taken, pickable, canLock, picking }: {
  actions: DraftActions; banning: boolean; taken: ReadonlySet<number>; pickable: ReadonlySet<number>; canLock: boolean; /** The champion grid is on the page. */ picking: boolean;
}): DraftSelect {
  const [pending, setPending] = useState(0);
  const [locking, setLocking] = useState(0);
  const [notice, setNotice] = useState("");
  const acting = useRef(false);
  useEffect(() => { if (!picking) setNotice(""); }, [picking]);
  const canChoose = (id: number) => id > 0 && !taken.has(id) && (banning || !pickable.size || pickable.has(id));
  const canCommit = (id: number) => id > 0 && !taken.has(id) && (banning || (canLock && pickable.has(id)));
  const run = async (id: number, setBusy: (id: number) => void, work: () => Promise<unknown>) => {
    acting.current = true;
    setBusy(id); setNotice("");
    try { await work(); }
    catch (reason) { setNotice(String(reason)); }
    finally { setBusy(0); acting.current = false; }
  };
  return {
    pending, locking, notice, canChoose, canCommit,
    hover: async id => { if (!acting.current && canChoose(id)) await run(id, setPending, () => actions.hover(id, banning)); },
    commit: async id => {
      if (!acting.current && canCommit(id)) await run(id, setLocking, async () => { await actions.hover(id, banning); await actions.commit(id, banning); });
    },
  };
}
