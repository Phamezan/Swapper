import { AnimatePresence, motion } from "motion/react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RankCrest } from "../runes/RankCrest";
import { useInGame, useLiveGame } from "./LiveGameData";
import { clock, crestSlug, rankLabel, splitRiotId, UNSUPPORTED_GAME, type Rank, type TeamSummary } from "./LiveGameModel";
import { Tooltip } from "./ui/Tooltip";
import "./live-game-compact.css";

/** The flyout's Live Game view: stacked Blue & Red team cards with full player
 *  names, champion icons, average rank, and Solo/Duo rank pills. */
export function LiveGameCompact() {
  return useInGame() ? <Card /> : null;
}

function Card() {
  const { view } = useLiveGame(false);
  const stateKey = view?.supported === false ? "unsupported" : !view ? "loading" : `loaded-${view.gameId}`;

  return (
    <AnimatePresence mode="wait" initial={false}>
      {view?.supported === false ? (
        <motion.section
          key={stateKey}
          className="lgc lgc-empty"
          aria-label="Live game"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="lgc-wait">{UNSUPPORTED_GAME}</p>
        </motion.section>
      ) : !view ? (
        <motion.section
          key={stateKey}
          className="lgc"
          aria-label="Live game"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="lgc-meta">
            <span className="lgc-queue">Loading match…</span>
          </div>
          <div className="lgc-teams lgc-skeleton" aria-hidden>
            {(["blue", "red"] as const).map(side => (
              <div key={side} className={`lgc-team is-${side}`}>
                <div className="lgc-team-head">
                  <span className="lgc-team-title"><i />{side === "blue" ? "Blue team" : "Red team"}</span>
                </div>
                <ol>
                  {[0, 1, 2, 3, 4].map(i => (
                    <li key={i} className="lgc-skel-row">
                      <span className="lgc-skel-icon" />
                      <span className="lgc-skel-bar" />
                      <span className="lgc-skel-rank" />
                    </li>
                  ))}
                </ol>
              </div>
            ))}
          </div>
        </motion.section>
      ) : (
        <motion.section
          key={stateKey}
          className="lgc"
          aria-label="Live game"
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="lgc-meta">
            <span className="lgc-queue">{view.queue}</span>
            {view.gameTime !== null && view.gameTime > 0 && (
              <span className="lgc-clock">{clock(view.gameTime)}</span>
            )}
          </div>
          <div className="lgc-teams">
            {(["blue", "red"] as const).map(side => {
              const teamPlayers = view.players.filter(p => p.side === side);
              const summary: TeamSummary = side === "blue" ? view.blue : view.red;
              const avgLabel = summary.averageTier
                ? shortTierDivision(summary.averageTier, summary.averageDivision)
                : null;
              return (
                <section key={side} className={`lgc-team is-${side}`} aria-label={`${side === "blue" ? "Blue" : "Red"} team`}>
                  <div className="lgc-team-head">
                    <span className="lgc-team-title">
                      <i aria-hidden />
                      {side === "blue" ? "Blue team" : "Red team"}
                    </span>
                    {avgLabel && (
                      <Tooltip label={`Team average: ${summary.averageTier} ${summary.averageDivision}`.trim()}>
                        <span className="lgc-team-avg" tabIndex={0}>
                          <RankCrest tier={crestSlug(summary.averageTier)} size={15} mode="desktop" />
                          <span>Avg {avgLabel}</span>
                        </span>
                      </Tooltip>
                    )}
                  </div>
                  <ol>
                    {teamPlayers.map((p, idx) => {
                      const [name, tag] = splitRiotId(p.riotId || p.championName);
                      const tooltipText = `${p.riotId || p.championName} · ${p.championName} · ${rankLabel(p.solo)}`;
                      return (
                        <Tooltip key={p.key} label={tooltipText}>
                          <motion.li
                            className={p.isSelf ? "is-self" : undefined}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.18, delay: Math.min(idx * 0.028, 0.14), ease: [0.22, 1, 0.36, 1] }}
                          >
                            <ChampionIcon id={p.championId} name={p.championName} mode="desktop" />
                            <span className="lgc-identity">
                              <span className="lgc-name-row">
                                <span className="lgc-name">{name}</span>
                                {tag && <span className="lgc-tag">{tag}</span>}
                                {p.isSelf && <em className="lgc-you">You</em>}
                              </span>
                            </span>
                            <AnimatePresence mode="popLayout" initial={false}>
                              {p.status === "pending" ? (
                                <motion.span
                                  key="pending"
                                  className="lgc-rank is-pending"
                                  aria-label="Loading rank"
                                  initial={{ opacity: 0 }}
                                  animate={{ opacity: 1 }}
                                  exit={{ opacity: 0 }}
                                  transition={{ duration: 0.14 }}
                                >
                                  …
                                </motion.span>
                              ) : (
                                <motion.span
                                  key="resolved"
                                  className={`lgc-rank${p.solo ? "" : " is-unranked"}`}
                                  aria-label={rankLabel(p.solo)}
                                  initial={{ opacity: 0, scale: 0.88 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={{ opacity: 0, scale: 0.88 }}
                                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                                >
                                  {p.solo && <RankCrest tier={crestSlug(p.solo.tier)} size={18} mode="desktop" />}
                                  <small>{shortRank(p.solo)}</small>
                                </motion.span>
                              )}
                            </AnimatePresence>
                          </motion.li>
                        </Tooltip>
                      );
                    })}
                  </ol>
                </section>
              );
            })}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

function shortTierDivision(tier: string, division: string): string {
  const upper = tier.toUpperCase();
  if (upper === "GRANDMASTER") return "GM";
  if (upper === "CHALLENGER") return "C";
  if (upper === "MASTER") return "M";
  const div = (({ I: "1", II: "2", III: "3", IV: "4" }) as Record<string, string>)[division] ?? "";
  return upper.charAt(0) + div;
}

/** "E3", "GM", "U" (unranked): compact rank code for the flyout rows. */
function shortRank(rank: Rank | null): string {
  if (!rank) return "Unranked";
  return shortTierDivision(rank.tier, rank.division);
}
