import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RECENT_KEY, readRecents, rankPlayers, savedPlayers, type PlayerHit, type PlayerSearch, type Recent } from "../playerModel";
import type { Snapshot } from "../types";

/** Local hits at once, OP.GG after 250 ms, saved players and stored recents ranked together.
 *  Runs only while `enabled` (search mode) and cancels pending searches when disabled. */
export function usePlayerSearch(query: string, snapshot: Snapshot | null, enabled: boolean) {
  const q = enabled ? query.trim() : "";
  const [lookup, setLookup] = useState<(PlayerSearch & { query: string }) | null>(null);
  const [local, setLocal] = useState<(PlayerSearch & { query: string }) | null>(null);
  const [pending, setPending] = useState(false);
  const [recents] = useState<Recent[]>(() => { try { return readRecents(localStorage.getItem(RECENT_KEY)); } catch { return []; } });

  useEffect(() => {
    if (!q) {
      setPending(false);
      setLookup(null);
      setLocal(null);
      void invoke("full_app_search_players", { query: "", online: false }).catch(() => {});
      return;
    }
    let live = true;
    setPending(true);
    invoke<PlayerSearch>("full_app_search_players", { query: q, online: false })
      .then(result => { if (live) setLocal({ ...result, query: q }); }).catch(() => {});
    if (q.length < 2) { setPending(false); return () => { live = false; }; }
    const timer = setTimeout(() => {
      invoke<PlayerSearch>("full_app_search_players", { query: q, online: true }).then(result => { if (live) setLookup({ ...result, query: q }); })
        .catch(() => { if (live) setLookup({ connected: false, players: [], message: null, query: q }); })
        .finally(() => { if (live) setPending(false); });
    }, 250);
    return () => { live = false; clearTimeout(timer); };
  }, [q]);
  useEffect(() => () => { void invoke("full_app_search_players", { query: "", online: false }).catch(() => {}); }, []);

  const players = useMemo<PlayerHit[]>(() => {
    if (!q) return [];
    const saved = savedPlayers(snapshot, q);
    const remote = lookup?.query === q ? lookup.players : [];
    const near = local?.query === q ? local.players : [];
    const recent = recents.filter((r): r is Extract<Recent, { kind: "player" }> => r.kind === "player")
      .map(r => ({ riotId: r.riotId, icon: null, level: null, ally: null, lastPlayed: null }));
    return rankPlayers([...remote, ...near, ...saved, ...recent], q);
  }, [snapshot, q, lookup, local, recents]);

  return { players, pending: enabled && pending, message: lookup?.query === q ? lookup.message : null };
}
