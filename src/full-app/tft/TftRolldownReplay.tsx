import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { useRetryableSource } from "../../lib/retryReact";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { assetName, unitSplashUrls, type Assets } from "./model";
import type { SavedGame, TrackRound, TrackShop } from "./dashboardModel";
import { isTrackedGame, longestDryRun, rolldownOdds, rollGoldByShop, shopLabels } from "./tftRecap";
import "./tft-rolldown-replay.css";

const STEP_MAX_MS = 900;
const STEP_MIN_MS = 420;
const REPLAY_MS = 9_000;
/** Shorter gaps happen in every rolldown. */
const DRY_RUN_MIN = 3;

function ShopCard({ id, wanted, index, assets }: { id: string | null; wanted: string[]; index: number; assets?: Assets }) {
  const champion = id ? assets?.champions[id] : undefined;
  const name = id ? assetName(id, champion) : "Card not read";
  const art = useRetryableSource(id ? [...unitSplashUrls(id, name), champion?.icon_url] : []);
  return <div className="tft-roll-card" data-cost={id ? assets?.champion_costs[id] : undefined} data-hit={(id && wanted.includes(id)) || undefined}
    style={{ "--card-i": index } as CSSProperties}>
    {art.src && <img key={art.key} src={art.src} alt="" draggable={false} onError={art.onError} onLoad={art.onLoad} />}
    <span>{name}</span>
  </div>;
}

export function ShopCards({ shop, wanted, assets }: { shop: TrackShop; wanted: string[]; assets?: Assets }) {
  return <div className="tft-roll-cards">
    {shop.units.slice(0, 5).map((id, index) => <ShopCard key={`${index}-${id}`} id={id} wanted={wanted} index={index} assets={assets} />)}
  </div>;
}

function nameList(ids: string[], assets?: Assets) {
  const names = ids.map(id => assetName(id, assets?.champions[id]));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
}

/** Plays a round's shops back like in game. Every shop drops into the wall below as a column. */
export function RolldownReplay({ game, round, wanted, assets, reduced }: {
  game: SavedGame; round: TrackRound; wanted: string[]; assets?: Assets; reduced: boolean;
}) {
  const shops = round.shops;
  const last = shops.length - 1;
  const [shown, setShown] = useState(reduced ? last : 0);
  const [playing, setPlaying] = useState(!reduced);
  const columns = useRef<(HTMLButtonElement | null)[]>([]);
  const labels = useMemo(() => shopLabels(round), [round]);
  const gold = useMemo(() => rollGoldByShop(round), [round]);
  const dry = useMemo(() => longestDryRun(shops, wanted), [shops, wanted]);
  const odds = useMemo(() => (isTrackedGame(game) ? rolldownOdds(game.track, round, wanted, assets) : null), [game, round, wanted, assets]);

  useEffect(() => {
    if (!playing) return;
    if (shown >= last) {
      setPlaying(false);
      return;
    }
    const step = Math.min(STEP_MAX_MS, Math.max(STEP_MIN_MS, REPLAY_MS / shops.length));
    const timer = setTimeout(() => setShown(shown + 1), step);
    return () => clearTimeout(timer);
  }, [playing, shown, last, shops.length]);

  const current = Math.min(shown, last);
  const done = current === last;
  const seen = shops.slice(0, current + 1).flatMap(shop => shop.units);
  const unknownOdds = wanted.filter(id => !odds?.ids.includes(id) && shops.some(shop => shop.units.includes(id)));

  const show = (index: number) => {
    setPlaying(false);
    setShown(index);
  };
  const onWallKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = event.key === "ArrowRight" ? Math.min(last, current + 1)
      : event.key === "ArrowLeft" ? Math.max(0, current - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (next == null) return;
    event.preventDefault();
    show(next);
    columns.current[next]?.focus();
  };

  return <div className="tft-roll" data-done={(done && !playing) || undefined}>
    <div className="tft-roll-bar">
      <div className="tft-roll-side">
        <p><strong>{labels[current]}</strong>{labels[current].startsWith("Roll") ? ` of ${round.rolls}` : labels[current].startsWith("Shop") ? ` of ${shops.length} read` : ""}</p>
        <p><strong className="is-gold">{gold[current]}</strong> gold rolled</p>
        <Button type="button" variant="outline" size="sm" className="tft-recap-btn" onClick={() => {
          if (!playing && done) setShown(0);
          setPlaying(!playing);
        }}>{playing ? "Pause" : done ? "Replay" : "Play"}</Button>
      </div>
      <ShopCards key={current} shop={shops[current]} wanted={wanted} assets={assets} />
    </div>

    <div className="tft-roll-body">
      <div className="tft-roll-wall-wrap" style={{ "--cols": shops.length } as CSSProperties}>
        <div className="tft-roll-wall" role="group" aria-label={`Every shop in ${round.round}`} onKeyDown={onWallKeyDown}>
          {shops.map((shop, index) => {
            const up = index <= current;
            const hits = shop.units.filter(id => id && wanted.includes(id));
            const rest = shop.units.filter(id => !id || !wanted.includes(id));
            const names = shop.units.map(id => (id ? assetName(id, assets?.champions[id]) : "not read")).join(", ");
            return <Tooltip key={index} label={up ? `${labels[index]}: ${names}` : undefined} keepTrigger>
              <button
                ref={node => { columns.current[index] = node; }}
                type="button"
                className="tft-roll-col"
                aria-label={`${labels[index]}: ${names}`}
                aria-current={index === current || undefined}
                tabIndex={index === current ? 0 : -1}
                onClick={() => show(index)}
              >
                {[...hits, ...rest].map((id, slot) => up && id
                  ? <span key={slot} className="tft-roll-tile" data-hit={slot < hits.length || undefined} data-cost={assets?.champion_costs[id]}>
                    <Art id={id} asset={assets?.champions[id]} />
                  </span>
                  : <span key={slot} className="tft-roll-tile" data-empty />)}
              </button>
            </Tooltip>;
          })}
        </div>
        <div className="tft-roll-dry" aria-hidden={!done || undefined}>
          {done && dry.length >= DRY_RUN_MIN && <span
            data-end={dry.start + dry.length > shops.length / 2 || undefined}
            style={{ gridColumn: `${dry.start + 1} / span ${dry.length}` }}
          >{dry.length} shops, none of your units</span>}
        </div>
      </div>

      <div className="tft-roll-yours">
        <h4>Your units offered</h4>
        <div className="tft-roll-faces">
          {wanted.map(id => {
            const count = seen.filter(unit => unit === id).length;
            const name = assetName(id, assets?.champions[id]);
            return <Tooltip key={id} label={`${name}: ${count} offered`}>
              <span className="tft-roll-face" data-cost={assets?.champion_costs[id]} data-seen={count > 0 || undefined}
                role="img" aria-label={`${name}: ${count} offered`}>
                <span key={count}><Art id={id} asset={assets?.champions[id]} /></span>
                <strong>{count}</strong>
              </span>
            </Tooltip>;
          })}
        </div>
        {done && odds && <p>
          {nameList(odds.ids, assets)} came up <b>{odds.seen} {odds.seen === 1 ? "time" : "times"}</b>. An average player would see <b>{odds.expected.toFixed(1)}</b>.
        </p>}
        {done && unknownOdds.length > 0 && <p>
          {nameList(unknownOdds, assets)} had to be unlocked first, so {unknownOdds.length === 1 ? "it has" : "they have"} no average.
        </p>}
      </div>
    </div>
  </div>;
}
