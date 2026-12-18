import { useState, type CSSProperties, type MouseEvent } from "react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RankCrest } from "../runes/RankCrest";
import { RoleIcon } from "../runes/RoleIcon";
import { BrandIcon } from "../components/BrandIcon";
import { useLiveGame } from "./LiveGameData";
import { EyeOff } from "@/components/icons/lucide";
import { clock, crestSlug, hasRecord, isHidden, kda, pct, playerRowLabel, playerRowTooltip, rankLabel, roleOf, splitRiotId, titleCase, type Form, type Player, type TeamSummary, type LiveGameView } from "./LiveGameModel";
import { LiveGamePlayer } from "./LiveGamePlayer";
import { ChampionAbilitiesHover } from "./AbilityHover";
import { DamageIcon } from "./ui/DamageIcon";
import { Slot } from "./ui/Slot";
import { Tooltip } from "./ui/Tooltip";
import "./live-game.css";
import { UNSUPPORTED_GAME } from "./LiveGameModel";
import { Notice } from "./ui/States";

const roleNames: Record<string, string> = { top: "Top", jungle: "Jungle", mid: "Mid", adc: "Bot", support: "Support" };

/** Every player in the running game: rank, recent form, champion stats and,
 *  while this page is visible, live K/D/A and CS. */
export default function LiveGame({ championNames }: { championNames: Map<number, string> }) {
  const { view, error, loaded } = useLiveGame(true);
  return <LiveGameContent view={view} error={error} loaded={loaded} championNames={championNames} />;
}

export function LiveGameContent({ view, error, loaded, championNames, readOnly = false }: {
  view: LiveGameView | null; error: string; loaded: boolean; championNames: Map<number, string>; readOnly?: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const player = view?.players.find(p => p.key === selected) ?? null;
  const selfSide = view?.players.find(p => p.isSelf)?.side;
  const fetched = view?.players.filter(p => p.status !== "pending").length ?? 0;
  if (view?.supported === false) return <Notice>{UNSUPPORTED_GAME}</Notice>;
  if (!view) {
    return <section className="empty lg-empty">
      <BrandIcon size={52} />
      <h2>{loaded ? "Loading game…" : "Reading game…"}</h2>
      <p>{error || "Players appear once the game loads."}</p>
    </section>;
  }
  const live = view.gameTime !== null || view.players.some(p => p.live !== null);
  return <div className="lg">
    <div className="lg-bar">
      <span className={`lg-status${live ? " is-live" : ""}`}><i aria-hidden />{view.queue || "Custom game"}</span>
      {view.gameTime !== null && <Tooltip label="Game time"><span className="lg-clock" tabIndex={0}>{clock(view.gameTime)}</span></Tooltip>}
      <small>{readOnly ? "Live roster from u.gg, rank and form from League Client" : fetched < view.players.length ? `Loading players ${fetched}/${view.players.length}…` : "Rank and form from the latest 20 Rift games"}</small>
      <span className="lg-averages">{(["blue", "red"] as const).map(side =>
        <Average key={side} side={side} summary={view[side]} players={view.players.filter(p => p.side === side).length} />)}</span>
    </div>
    {(["blue", "red"] as const).map(side => <Team key={side} side={side} summary={view[side]}
      players={view.players.filter(p => p.side === side)} live={live} onOpen={setSelected} />)}
    {player && <LiveGamePlayer player={player} championNames={championNames} enemy={!readOnly && player.side !== selfSide} onClose={() => setSelected(null)} />}
  </div>;
}

function Average({ side, summary, players }: { side: "blue" | "red"; summary: TeamSummary; players: number }) {
  return <Tooltip label={`Average Solo/Duo rank of the ${summary.ranked} ranked of ${players} players`}><span className={`lg-avg is-${side}`} tabIndex={0}>
    <RankCrest tier={summary.averageTier ? crestSlug(summary.averageTier) : "unranked"} size={28} mode="desktop" />
    <span><small>{side === "blue" ? "Blue average" : "Red average"}</small>
      <strong>{summary.averageTier ? `${titleCase(summary.averageTier)} ${summary.averageDivision}`.trim() : "Unranked"}</strong></span>
  </span></Tooltip>;
}

function Team({ side, summary, players, live, onOpen }: {
  side: "blue" | "red"; summary: TeamSummary; players: Player[]; live: boolean; onOpen: (key: string) => void;
}) {
  const kills = players.reduce((n, p) => n + (p.live?.kills ?? 0), 0);
  return <section className={`lg-team is-${side}${live ? "" : " is-pregame"}`} aria-label={`${titleCase(side)} team`}>
    <header className="lg-team-head">
      <h2>{side === "blue" ? "Blue team" : "Red team"}</h2>
      {players.some(p => p.isSelf) && <span className="lg-your-team">Your team</span>}
      {live && <span className="lg-team-score"><b className="lg-team-kills">{kills}</b><small>{kills === 1 ? "kill" : "kills"}</small></span>}
      <DamageBar physical={summary.physical} />
    </header>
    <div className="lg-cols" aria-hidden>
      <span className="lg-lane">Lane</span><span className="lg-player">Player</span><span className="lg-loadout">Loadout</span>
      <span className="lg-rank">Solo/Duo rank</span><span className="lg-form">Latest 20</span><span className="lg-oncha">On champion</span>
      {live && <span className="lg-live">Live KDA</span>}<span className="lg-scout">Scouting</span>
    </div>
    <ol>{players.map(p => <Row key={p.key} player={p} live={live} onOpen={() => onOpen(p.key)} />)}</ol>
  </section>;
}

/** Physical and magic damage dealers on the team, in League's damage colours and marks. */
export function DamageBar({ physical }: { physical: number | null }) {
  if (physical === null) return <span className="lg-dmg is-empty">Damage split appears once champions lock in</span>;
  return <Tooltip label={`About ${physical}% physical and ${100 - physical}% magic damage dealers (champion damage types)`}><span className="lg-dmg" tabIndex={0}>
    <span className="lg-dmg-part is-ad"><DamageIcon physical />AD <b>{physical}%</b></span>
    <i style={{ "--ad": `${physical}%` } as CSSProperties} aria-hidden />
    <span className="lg-dmg-part is-ap"><b>{100 - physical}%</b> AP<DamageIcon physical={false} /></span>
  </span></Tooltip>;
}

/** Win-rate micro bar: teal at 50% and above, coral below. */
function RateBar({ rate }: { rate: number }) {
  return <i className={`lg-rate-bar ${rate >= 50 ? "is-up" : "is-down"}`} style={{ "--rate": `${rate}%` } as CSSProperties} aria-hidden />;
}

/** KDA emphasis: 4+ stands out in sage, 3+ in primary text, under 2 recedes. */
export const kdaTier = (ratio: number) => ratio >= 4 ? "is-great" : ratio >= 3 ? "is-good" : ratio < 2 ? "is-low" : "";

function Record({ form, empty }: { form: Form | null | undefined; empty: string }) {
  if (!form?.games) return <span className="lg-quiet">{empty}</span>;
  const rate = pct(form.wins, form.games), ratio = kda(form);
  return <>
    <strong className={rate >= 50 ? "up" : "down"}>{rate}<span>%</span></strong>
    <RateBar rate={rate} />
    <small><span>{form.games} {form.games === 1 ? "game" : "games"}</span><span className={`lg-kda-ratio ${kdaTier(ratio)}`}>{ratio.toFixed(1)} KDA</span></small>
  </>;
}

// The abilities card is portalled, but React still bubbles its clicks through the row; only the portrait itself opens the drawer.
function keepPopoverClicks(event: MouseEvent<HTMLElement>) {
  if (!event.currentTarget.contains(event.target as Node)) event.stopPropagation();
}

function Row({ player: p, live, onOpen }: { player: Player; live: boolean; onOpen: () => void }) {
  const [name, tag] = splitRiotId(p.riotId || p.championName);
  const h = p.history;
  const loading = p.status === "pending";
  const assigned = roleOf(p.position);
  const hidden = isHidden(p);
  const lane = assigned || h?.mainRole?.[0] || "";
  const roleHint = h?.mainRole ? `Usually ${roleNames[h.mainRole[0]]} (${h.mainRole[1]} of ${h.form.games}, estimated)${assigned ? `; playing ${roleNames[assigned]}` : ""}` : assigned ? `Playing ${roleNames[assigned]}` : undefined;
  const soloGames = p.solo && hasRecord(p.solo) ? p.solo.wins + p.solo.losses : 0;
  return <li>
    <Tooltip label={playerRowTooltip(p)}><button className={`lg-row${p.isSelf ? " is-self" : ""}${hidden ? " is-hidden" : ""}${p.live?.dead ? " is-dead" : ""}`} onClick={onOpen} aria-haspopup="dialog"
      aria-label={playerRowLabel(p)}>
      <Tooltip label={roleHint}><span className="lg-lane">
        {lane ? <RoleIcon role={lane} size={16} mode="desktop" /> : <i className="lg-lane-none" />}
        <strong>{lane ? roleNames[lane] : "Unknown"}</strong>
      </span></Tooltip>
      <span className="lg-player" onClick={keepPopoverClicks}>
        <ChampionAbilitiesHover championId={p.championId} name={p.championName}>
          <span className="lg-portrait">
            <ChampionIcon id={p.championId} name={p.championName} mode="desktop" />
            {p.live && <b aria-label={`Level ${p.live.level}`}>{p.live.level}</b>}
          </span>
        </ChampionAbilitiesHover>
        <span className="lg-name">
          {hidden ? <strong className="lg-hidden-name"><EyeOff size={14} aria-hidden />Hidden player</strong>
            : <strong><span className="riot-name">{name}</span><span className="riot-tag">{tag}</span></strong>}
          <span className="lg-player-meta">{p.isSelf && <em className="lg-you">You</em>}<small>{p.championName}</small>{p.summonerLevel ? <small>Level {p.summonerLevel}</small> : null}</span>
        </span>
      </span>
      <span className="lg-loadout">
        <span className="lg-tiles">{p.spells.map((id, i) => <Slot key={i} kind="spell" id={id} size={24} />)}</span>
        <span className="lg-tiles">
          <Slot kind="rune" id={p.keystone} size={24} className="lg-tile-rune" />
          <Slot kind="rune" id={p.secondaryStyle} size={24} className="lg-tile-rune lg-tree" />
        </span>
      </span>
      {hidden ? <span className="lg-streamer"><EyeOff size={18} aria-hidden /><span><strong>Streamer mode</strong><small>Rank and match history are hidden for this player</small></span></span> : <>
      <span className={`lg-rank${!p.solo && !loading ? " is-unranked" : ""}`}>
        {loading ? <i className="lg-skel-bar" /> : <>
          {p.solo && <RankCrest tier={crestSlug(p.solo.tier)} size={32} mode="desktop" />}
          <span>
            <strong>{p.solo ? <>{rankLabel(p.solo)}<b>{p.solo.lp} LP</b></> : p.status === "skipped" ? <span className="lg-quiet">–</span> : "Unranked"}</strong>
            {soloGames > 0 && <RateBar rate={pct(p.solo!.wins, soloGames)} />}
            {(soloGames > 0 || p.flex) && <small className="lg-rank-record">
              {soloGames > 0 && <span>{p.solo!.wins}W {p.solo!.losses}L <span className={pct(p.solo!.wins, soloGames) >= 50 ? "up" : "down"}>{pct(p.solo!.wins, soloGames)}%</span></span>}
              {p.flex && <Tooltip label={`Ranked Flex: ${rankLabel(p.flex)}, ${p.flex.lp} LP`}><span className="lg-flex-badge">Flex {rankLabel(p.flex)}</span></Tooltip>}
            </small>}
          </span>
        </>}
      </span>
      <span className="lg-form">{loading ? <i className="lg-skel-bar" /> : <Record form={h?.form} empty={h ? "No Rift games" : "Unavailable"} />}</span>
      <span className="lg-oncha">{loading ? <i className="lg-skel-bar" /> : <Record form={h?.onChampion} empty={h ? "First game" : "Unavailable"} />}</span></>}
      {live && <span className="lg-live">{p.live ? <>
        <strong aria-label={`${p.live.kills} kills, ${p.live.deaths} deaths, ${p.live.assists} assists`}><span>{p.live.kills}</span><i>/</i><em>{p.live.deaths}</em><i>/</i><span>{p.live.assists}</span></strong>
        <small><span className="lg-cs"><b>{p.live.cs}</b> CS</span>{p.live.dead && <em className="lg-dead">Dead</em>}</small>
      </> : <span className="lg-quiet">Waiting</span>}</span>}
      <span className="lg-scout">
        {p.isBot ? <span className="lg-badge">Bot</span> : loading ? <i className="lg-skel-bar" />
          : p.badges.map(b => <Tooltip key={b.kind} label={b.detail}><span className={`lg-badge is-${b.kind}`}>{b.label}</span></Tooltip>)}
      </span>
    </button></Tooltip>
  </li>;
}
