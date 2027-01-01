import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { useRetryableSource } from "../../lib/retryReact";
import { Tooltip } from "../ui/Tooltip";
import { Art } from "./TftBoard";
import { Portrait } from "./TftDashUnits";
import { assetName, unitSplashUrls, type Assets } from "./model";
import type { SavedGame, TrackRound, TrackShop } from "./dashboardModel";
import { isShopChampion, isTrackedGame, longestDryRun, openUnits, rolldownOdds, rolldownTargets, rollGoldByShop, rollsAfterStars, shopLabels, threeStarMoments, type RollsAfterStars } from "./tftRecap";
import "./tft-rolldown-replay.css";

const STEP_MAX_MS = 900;
const STEP_MIN_MS = 420;
const REPLAY_MS = 9_000;
/** Shorter gaps happen in every rolldown. */
const DRY_RUN_MIN = 3;

export function StarPips() {
  return <span className="tft-roll-pips" aria-hidden><i /><i /><i /></span>;
}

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

const percent = (chance: number) => chance < 0.01 ? "under 1%" : chance > 0.99 ? "over 99%" : `${Math.round(chance * 100)}%`;

const shopPhrase = (label: string) => label === "Start" ? "in the first shop"
  : label === "Free roll" ? "on a free roll"
    : label.startsWith("Roll") ? `on ${label}` : `in ${label.toLowerCase()}`;

function RolledOn({ after }: { after: RollsAfterStars }) {
  if (after.rolls === 0) return after.atLeast ? null : <>You didn’t roll again after hitting your core units.</>;
  return <>You rolled <b>{after.atLeast ? "at least " : ""}{after.rolls} {after.rolls === 1 ? "time" : "times"}</b> even after hitting your core units. Total of <b className="is-gold">{after.rolls * 2} gold</b>.</>;
}

/** The round's new 3-stars, for rounds without a replay. */
export function StarUnits({ ids, last, assets }: { ids: string[]; last: RollsAfterStars | null; assets?: Assets }) {
  return <div className="tft-recap-star-units">
    <div>{ids.map(id => <Portrait key={id} unit={{ api_name: id, stars: 3 }} assets={assets} tips />)}</div>
    {last && (last.rolls > 0 || !last.atLeast) && <p><RolledOn after={last} /></p>}
  </div>;
}

/** 3-stars reached during a replayed round and what was rolled after the last one. */
function StarStory({ game, round, wanted, assets }: { game: SavedGame; round: TrackRound; wanted: string[]; assets?: Assets }) {
  if (!isTrackedGame(game)) return null;
  const labels = shopLabels(round);
  const here = threeStarMoments(game.track, wanted, assets).filter(moment => moment.round === round);
  const shopsHit = [...new Set(here.map(moment => moment.shop))];
  const after = rollsAfterStars(game, assets);
  const finishedBefore = after && game.track.rounds.indexOf(after.last.round) < game.track.rounds.indexOf(round);
  return <>
    {shopsHit.map(shop => <p key={shop ?? "round"}>
      You hit <b>3-star</b> {nameList(here.filter(moment => moment.shop === shop).map(moment => moment.id), assets)}{" "}
      {shop != null ? shopPhrase(labels[shop]) : "this round"}.{" "}
      {after?.last.round === round && after.last.shop === shop && <RolledOn after={after} />}
    </p>)}
    {finishedBefore && round.rolls > 0 && <p>
      Your 3-stars were all done by {after.last.round.round}, before {round.rolls === 1 ? "this roll" : `these ${round.rolls} rolls`}.
    </p>}
  </>;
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
  const tracked = isTrackedGame(game) ? game.track : null;
  const openAt = useMemo(() => {
    const open = tracked && openUnits(tracked, wanted, assets);
    return (shop: number) => (open ? open(round, shop) : wanted);
  }, [tracked, round, wanted, assets]);
  const moments = useMemo(() => (tracked ? threeStarMoments(tracked, wanted, assets).filter(moment => moment.round === round) : []), [tracked, round, wanted, assets]);
  const dry = useMemo(() => longestDryRun(shops, wanted, openAt), [shops, wanted, openAt]);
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
  const open = openAt(current);
  // The last copy's own shop still counts as open, so its 3 stars show from the shop they were hit in.
  const isDone = (id: string) => !open.includes(id) || moments.some(moment => moment.id === id && moment.shop != null && moment.shop <= current);
  const seen = shops.slice(0, current + 1).flatMap(shop => shop.units);
  const offered = (id: string) => shops.some(shop => shop.units.includes(id));
  const unknownOdds = wanted.filter(id => !isShopChampion(id, assets) && offered(id));
  const targets = tracked ? rolldownTargets(tracked, round, wanted, assets) : wanted;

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

    <div className="tft-roll-body" style={{ "--cols": shops.length } as CSSProperties}>
      <div className="tft-roll-wall-wrap">
        <div className="tft-roll-wall" data-stars={moments.some(moment => moment.shop != null) || undefined} role="group" aria-label={`Every shop in ${round.round}`} onKeyDown={onWallKeyDown}>
          {shops.map((shop, index) => {
            const up = index <= current;
            const hits = shop.units.filter(id => id && wanted.includes(id));
            const rest = shop.units.filter(id => !id || !wanted.includes(id));
            const names = shop.units.map(id => (id ? assetName(id, assets?.champions[id]) : "not read")).join(", ");
            const starred = moments.filter(moment => moment.shop === index).map(moment => moment.id);
            const label = `${labels[index]}: ${names}${starred.length ? `. ${nameList(starred, assets)} hit 3 stars` : ""}`;
            return <Tooltip key={index} label={up ? label : undefined} keepTrigger>
              <button
                ref={node => { columns.current[index] = node; }}
                type="button"
                className="tft-roll-col"
                aria-label={label}
                aria-current={index === current || undefined}
                tabIndex={index === current ? 0 : -1}
                onClick={() => show(index)}
              >
                {up && starred.length > 0 && <StarPips />}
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
          {wanted.filter(id => targets.includes(id) || offered(id)).map(id => {
            const count = seen.filter(unit => unit === id).length;
            const name = assetName(id, assets?.champions[id]);
            const starred = isDone(id);
            const label = `${name}: ${count} offered${starred ? ", 3 stars done" : ""}`;
            return <Tooltip key={id} label={label}>
              <span className="tft-roll-face" data-cost={assets?.champion_costs[id]} data-seen={count > 0 || starred || undefined}
                role="img" aria-label={label}>
                {starred && <StarPips />}
                <span key={count}><Art id={id} asset={assets?.champions[id]} /></span>
                <strong>{count}</strong>
              </span>
            </Tooltip>;
          })}
        </div>
        {done && <StarStory game={game} round={round} wanted={wanted} assets={assets} />}
        {done && odds && <p>
          {nameList(odds.ids, assets)} showed up <b>{odds.seen} {odds.seen === 1 ? "time" : "times"}</b>. The average is <b>{odds.expected.toFixed(1)}</b>.
        </p>}
        {done && odds && <p>
          If nobody contested you, the chance to see {odds.seen >= odds.expected ? odds.seen : odds.seen + 1} or more was <b className="is-gold">{percent(odds.seen >= odds.expected ? odds.chance : odds.chanceMore)}</b>.
        </p>}
        {done && unknownOdds.length > 0 && <p>
          {nameList(unknownOdds, assets)} {unknownOdds.length === 1 ? "isn’t" : "aren’t"} counted here, because you have to unlock {unknownOdds.length === 1 ? "that champion" : "those champions"} first.
        </p>}
      </div>
    </div>
  </div>;
}
