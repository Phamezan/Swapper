import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { Button } from "../components/ui/button";
import type { RunesPanel } from "../runes/RunesPanel";
import { ChampionSelect } from "./ChampionSelect";
import { useInGame } from "./LiveGameData";
import { draftStage } from "./LiveGameModel";
import { Skeleton } from "./ui/States";
import { PageHeader } from "./ui/PageHeader";
import { useSimulatorGate } from "./ranked5s/useSimulatorGate";

const LiveGame = lazy(() => import("./LiveGame"));
/** Dev builds only: a production build drops both imports, so the simulator never ships. */
const useGate = import.meta.env.DEV ? useSimulatorGate : null;
const Simulator = import.meta.env.DEV ? lazy(() => import("./ranked5s/Simulator")) : null;

export function DraftPage(props: ComponentProps<typeof RunesPanel>) {
  const inGame = useInGame();
  const [names, setNames] = useState(new Map<number, string>());
  const stage = draftStage(props.view?.phase, inGame);
  const gate = useGate?.(stage);
  useEffect(() => {
    let live = true;
    void props.championApi.list().then(list => { if (live) setNames(new Map(list.map(c => [c.id, c.name]))); }).catch(() => {});
    return () => { live = false; };
  }, []);
  if (stage === "live") return <><PageHeader title="Live game" /><Suspense fallback={<Skeleton label="Loading game" rows={5} height={56} />}><LiveGame championNames={names} /></Suspense></>;
  if (Simulator && gate?.simulating) return <Suspense fallback={<Skeleton label="Loading the simulator" rows={5} height={64} />}><Simulator {...props} onClose={gate.close} /></Suspense>;
  return <ChampionSelect {...props} idleAction={gate && <Button className="mt-7" variant="outline" size="lg" onClick={gate.open}>Simulate Ranked 5s</Button>} />;
}
