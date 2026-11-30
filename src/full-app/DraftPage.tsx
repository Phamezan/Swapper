import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { Button } from "../components/ui/button";
import type { RunesPanel } from "../runes/RunesPanel";
import { ChampionSelect } from "./ChampionSelect";
import { useInGame } from "./LiveGameData";
import { draftStage } from "./LiveGameModel";
import { Skeleton } from "./ui/States";
import { PageHeader } from "./ui/PageHeader";

const LiveGame = lazy(() => import("./LiveGame"));
/** Dev builds only: a production build drops the import, so the simulator never ships. */
const Simulator = import.meta.env.DEV ? lazy(() => import("./ranked5s/Simulator")) : null;

export function DraftPage(props: ComponentProps<typeof RunesPanel>) {
  const inGame = useInGame();
  const [names, setNames] = useState(new Map<number, string>());
  const [simulating, setSimulating] = useState(false);
  const stage = draftStage(props.view?.phase, inGame);
  useEffect(() => {
    let live = true;
    void props.championApi.list().then(list => { if (live) setNames(new Map(list.map(c => [c.id, c.name]))); }).catch(() => {});
    return () => { live = false; };
  }, []);
  // The real draft wins: the simulator closes and stays closed.
  useEffect(() => { if (stage !== "idle") setSimulating(false); }, [stage]);
  if (stage === "live") return <><PageHeader title="Live game" /><Suspense fallback={<Skeleton label="Loading game" rows={5} height={56} />}><LiveGame championNames={names} /></Suspense></>;
  if (Simulator && simulating && stage === "idle") return <Suspense fallback={<Skeleton label="Loading the simulator" rows={5} height={64} />}><Simulator {...props} onClose={() => setSimulating(false)} /></Suspense>;
  return <ChampionSelect {...props} idleAction={Simulator && <Button className="mt-7" variant="outline" size="lg" onClick={() => setSimulating(true)}>Simulate Ranked 5s</Button>} />;
}
