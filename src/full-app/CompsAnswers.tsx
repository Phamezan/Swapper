import { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { RuneIcon } from "../runes/RuneIcon";
import { SpellIcon } from "../runes/SpellIcon";
import { CounterRow } from "./CounterRow";
import { ChampionArt } from "./MatchupStrip";
import type { VodRequest } from "./MatchupVodEntry";
import {
  ANSWER_TABS,
  answerCountsByTab,
  filterRows,
  groupAnswers,
  runePageSummary,
  whoPlays,
  type AnswerFilterTab,
  type AnswerTab,
} from "./answersModel";
import { formatCounterNeed } from "./compCountersModel";
import { CHAMPION_NAMES, CURRENT_PATCH, REVIEWED_ANSWERS, championId, type Answer, type ReviewedAnswer } from "./compsData";
import type { TeamPlayer } from "./compsModel";
import { presetName, presetSelection, type ProRunePage } from "./proRunePages";
import { EmptyState } from "./ui/States";
import "./comps-answers.css";

const TABS: AnswerFilterTab[] = [
  "all",
  ...ANSWER_TABS.filter(t => t !== "draft" || REVIEWED_ANSWERS.some(a => a.kind === "draft")),
];
const TAB_LABEL: Record<AnswerFilterTab, string> = {
  all: "All",
  top: "Top",
  jungle: "Jungle",
  mid: "Mid",
  bot: "Bot",
  support: "Support",
  draft: "Draft",
};

function parseVod(url: string | null): { videoId: string; startSec?: number } | null {
  if (!url) return null;
  const id = url.match(/(?:youtu\.be\/|v=)([\w-]{6,})/)?.[1];
  if (!id) return null;
  const t = Number(url.match(/[?&]t=(\d+)/)?.[1]);
  return { videoId: id, ...(t ? { startSec: t } : {}) };
}

function CounterDrawer({
  answer,
  threat,
  onOpenVods,
}: {
  answer: ReviewedAnswer;
  threat: string[];
  onOpenVods?: (r: VodRequest) => void;
}) {
  const summary = runePageSummary(answer);
  const [save, setSave] = useState<Record<number, "saving" | "saved" | "error">>({});
  const [saveError, setSaveError] = useState("");
  const vodGames = answer.proGames.filter(g => parseVod(g.vod)).slice(0, 3);

  const playVod = (g: Answer["proGames"][number]) => {
    const v = parseVod(g.vod);
    if (!v || !onOpenVods) return;
    onOpenVods({
      champion: null,
      play: { videoId: v.videoId, title: g.teams, rankClaim: "Pro play", patch: g.patch, durationSec: 0, startSec: v.startSec, moments: [] },
    });
  };

  const icons = (page: ProRunePage, cls: string) => (
    <>
      <RuneIcon id={page.runes[0]} mode="desktop" className={`${cls} key`} />
      <span className="xa-runes-set">
        {page.runes.slice(1, 4).map(id => <RuneIcon key={id} id={id} mode="desktop" className={cls} />)}
      </span>
      <span className="xa-runes-set">
        {page.runes.slice(4, 6).map(id => <RuneIcon key={id} id={id} mode="desktop" className={cls} />)}
      </span>
      <span className="xa-runes-set shards">
        {page.runes.slice(6, 9).map(id => <RuneIcon key={id} id={id} mode="desktop" className={cls} />)}
      </span>
      <span className="xa-runes-set">
        {page.spells.map(id => <SpellIcon key={id} id={id} mode="desktop" className={cls} />)}
      </span>
    </>
  );

  const onSave = (page: ProRunePage, i: number) => {
    setSave(prev => ({ ...prev, [i]: "saving" }));
    setSaveError("");
    void invoke("save_rune_preset", {
      championId: championId(answer.answer[0]),
      name: presetName(threat.join(" + ") + (i ? " alt" : "")),
      selection: presetSelection(page),
    })
      .then(() => setSave(prev => ({ ...prev, [i]: "saved" })))
      .catch(() => {
        setSave(prev => ({ ...prev, [i]: "error" }));
        setSaveError("Couldn't save that preset. Try again.");
      });
  };

  const saveButton = (page: ProRunePage, i: number) =>
    !isTauri() ? null : save[i] === "saved" ? (
      <span className="xa-runes-saved">Saved as preset</span>
    ) : (
      <button type="button" className="cp-btn" disabled={save[i] === "saving"} onClick={() => onSave(page, i)}>
        {save[i] === "saving" ? "Saving…" : "Save as preset"}
      </button>
    );

  return (
    <div className="ans-drawer">
      <div className="ans-drawer-runes">
        {summary ? (
          <>
            <div className="ans-drawer-page">
              <div className="xa-runes-main">{icons(summary.primary, "xa-rune")}</div>
              <div className="ans-drawer-actions">
                <span className="cp-muted">Pro rune page</span>
                {saveButton(summary.primary, 0)}
              </div>
            </div>
            {summary.runnerUp && (
              <div className="ans-drawer-page is-alt">
                <div className="xa-runes-main">{icons(summary.runnerUp, "xa-rune sm")}</div>
                <div className="ans-drawer-actions">
                  <span className="cp-muted">Alternative page</span>
                  {saveButton(summary.runnerUp, 1)}
                </div>
              </div>
            )}
            {Object.values(save).includes("error") && (
              <span className="xa-runes-err" role="alert">{saveError || "Couldn't save that preset. Try again."}</span>
            )}
          </>
        ) : (
          <span className="cp-muted">No pro rune page on file for this matchup.</span>
        )}
      </div>

      <div className="ans-drawer-vods">
        {vodGames.length > 0 && onOpenVods ? (
          vodGames.map(g => (
            <button key={g.gameId} type="button" className="cp-vod-btn" onClick={() => playVod(g)}>
              <Play size={10} fill="currentColor" aria-hidden />
              <span>{g.teams}</span>
            </button>
          ))
        ) : (
          <span className="cp-muted">No VOD clip linked.</span>
        )}
      </div>
    </div>
  );
}

export function CompsAnswers({ team, onOpenVods }: { team: TeamPlayer[]; onOpenVods?: (r: VodRequest) => void }) {
  const [tab, setTab] = useState<AnswerFilterTab>("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [hideRest, setHideRest] = useState(false);

  const canJudge = team.some(p => p.pool && p.pool.length > 0);
  const hide = canJudge && hideRest;
  const counts = useMemo(() => answerCountsByTab(REVIEWED_ANSWERS, q, hide, team), [q, hide, team]);
  const tabPlayableCount = useMemo(() => answerCountsByTab(REVIEWED_ANSWERS, q, true, team)[tab], [q, team, tab]);
  const rows = useMemo(
    () => filterRows(groupAnswers(REVIEWED_ANSWERS, tab), q, hide, team),
    [tab, q, hide, team],
  );
  const elsewhere = TABS.filter((t): t is AnswerTab => t !== "all" && t !== tab && counts[t] > 0);

  return (
    <>
      <div className="ans-bar">
        <div className="ans-roles" role="tablist" aria-label="Counter roles">
          {TABS.map(t => (
            <span key={t} className="ans-role-wrap">
              {t === "draft" && <i aria-hidden="true" />}
              <button
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={tab === t ? "on" : ""}
                onClick={() => {
                  setTab(t);
                  setOpenId(null);
                }}
              >
                {t !== "all" && t !== "draft" && <RoleIcon role={t === "bot" ? "adc" : t} size={15} mode="desktop" />}
                <span>{TAB_LABEL[t]}</span>
                <em>{counts[t]}</em>
              </button>
            </span>
          ))}
        </div>
        {canJudge && (
          <button
            type="button"
            className="f-switch"
            role="switch"
            aria-checked={hideRest}
            onClick={() => setHideRest(prev => !prev)}
          >
            <i aria-hidden="true" />
            Only counters we play
            <em>{tabPlayableCount}</em>
          </button>
        )}
        <label className="ans-search">
          <input
            placeholder="Search a champion"
            value={q}
            onChange={e => setQ(e.target.value)}
            aria-label="Search threats and counters"
          />
          {q && (
            <button type="button" onClick={() => setQ("")} aria-label="Clear search">
              ✕
            </button>
          )}
        </label>
      </div>

      <div className="ans-list">
        {rows.map(row => {
          const lead = row.threat[0];
          const leadId = championId(lead);
          const draft = row.tab === "draft";
          return (
            <section
              key={row.key}
              className="ans-group ui-card"
              aria-label={`Counters into ${row.threat.join(" + ")}`}
            >
              <div className="ans-threat-anchor">
                <div className="ans-threat-bg" aria-hidden="true">
                  <ChampionArt id={leadId} name={lead} kind="splash" />
                </div>
                <div className="ans-threat-top">
                  {row.threat.map(n => (
                    <ChampionIcon key={n} id={championId(n)} name={n} mode="desktop" />
                  ))}
                  <strong>{row.threat.join(" + ")}</strong>
                </div>
                <small className="ans-threat-meta">
                  {!draft && <RoleIcon role={row.tab === "bot" ? "adc" : row.tab} size={13} mode="desktop" />}
                  <span>{draft ? "Draft threat" : `${TAB_LABEL[row.tab]} threat`}</span>
                </small>
              </div>
              <div className="ans-threat-rows">
                {row.answers.map(a => {
                  const { active, subs } = whoPlays(a, team);
                  const who = [
                    ...active.map(w => ({ player: w.player, sub: false })),
                    ...subs.map(w => ({ player: w.player, sub: true })),
                  ];
                  const isOpen = openId === a.id;
                  return (
                    <CounterRow
                      key={a.id}
                      id={a.id}
                      picks={a.answer.map(n => ({ championId: championId(n), name: n }))}
                      role={a.kind === "lane" ? a.role : undefined}
                      text={a.text}
                      names={CHAMPION_NAMES}
                      condition={formatCounterNeed(a.need, CHAMPION_NAMES)}
                      who={who}
                      highlight={active.length > 0}
                      open={isOpen}
                      action={
                        <button
                          type="button"
                          className="ans-expand-btn"
                          aria-expanded={isOpen}
                          onClick={() => setOpenId(isOpen ? null : a.id)}
                        >
                          {isOpen ? "Hide runes" : "Runes & VOD"}
                        </button>
                      }
                      drawer={<CounterDrawer answer={a} threat={row.threat} onOpenVods={onOpenVods} />}
                    />
                  );
                })}
              </div>
            </section>
          );
        })}

        {!rows.length && (
          <EmptyState
            title={
              q.trim()
                ? `No counter matches "${q.trim()}"`
                : hide
                  ? "No counters on your roster here"
                  : `No ${TAB_LABEL[tab]} counters yet`
            }
            action={
              <div className="ans-empty-actions">
                {elsewhere.map(t => (
                  <button key={t} type="button" className="cp-btn primary" onClick={() => setTab(t)}>
                    {TAB_LABEL[t]} · {counts[t]}
                  </button>
                ))}
                {(q.trim() || hide || tab !== "all") && (
                  <button
                    type="button"
                    className="cp-btn"
                    onClick={() => {
                      setQ("");
                      setHideRest(false);
                      setTab("all");
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            }
          >
            {elsewhere.length
              ? "It shows up under another tab:"
              : "Try clearing your search or turning off the team filter."}
          </EmptyState>
        )}
      </div>

      <p className="cp-muted">Pro: Leaguepedia, patches up to {CURRENT_PATCH}.</p>
    </>
  );
}
