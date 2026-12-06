import { useEffect, useRef, type ReactNode } from "react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { ComboText, warmChampionAssets } from "./ComboText";
import { comboTextChampionIds } from "./comboTextModel";
import { playerLabel, type Role, type TeamPlayer } from "./compsModel";
import { Tooltip } from "./ui/Tooltip";

const ROLE_NAME: Record<Role, string> = { top: "Top", jungle: "Jungle", mid: "Mid", bot: "Bot", support: "Support" };
const profileIcon = (id: number) => `https://cdn.communitydragon.org/latest/profile-icon/${id}`;

export type CounterRowPick = { championId: number; name: string };
export type CounterRowPlayer = { player: TeamPlayer; sub?: boolean; champions?: readonly string[] };

export type CounterRowProps = {
  id: string;
  picks: readonly CounterRowPick[];
  role?: Role;
  text: string;
  names: ReadonlyMap<number, string>;
  condition?: string | null;
  who?: readonly CounterRowPlayer[];
  highlight?: boolean;
  into?: readonly CounterRowPick[];
  action?: ReactNode;
  drawer?: ReactNode;
  open?: boolean;
};

/** Shared counter row used on both the Comp detail page and the Counters tab. */
export function CounterRow({
  id,
  picks,
  role,
  text,
  names,
  condition,
  who = [],
  highlight = false,
  into = [],
  action,
  drawer,
  open = false,
}: CounterRowProps) {
  const rowRef = useRef<HTMLElement>(null);
  const warmIdsKey = [
    ...new Set([
      ...picks.map(p => p.championId),
      ...into.map(t => t.championId),
      ...comboTextChampionIds(text),
    ]),
  ].join(",");

  useEffect(() => {
    const el = rowRef.current;
    if (!el || !warmIdsKey) return;
    const warm = () => warmChampionAssets(warmIdsKey.split(",").map(Number));
    if (typeof IntersectionObserver === "undefined") { warm(); return; }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) {
          warm();
          observer.disconnect();
        }
      },
      { rootMargin: "160px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [warmIdsKey]);

  const title = picks.map(p => p.name).join(" + ");
  const hasInto = into.length > 0;
  const article = (
    <article
      ref={rowRef}
      className={`pc-row${highlight ? " mine" : ""}`}
      data-counter-row={id}
    >
      <div className={`pc-portraits${picks.length > 1 ? " is-duo" : ""}`}>
        {picks.map((pick, i) => (
          <div key={pick.championId} className="pc-portrait-wrap">
            <ChampionIcon id={pick.championId} name={pick.name} mode="desktop" />
            {role && i === picks.length - 1 && picks.length === 1 && (
              <Tooltip label={ROLE_NAME[role]}>
                <span className="pc-role-badge" aria-label={ROLE_NAME[role]}>
                  <RoleIcon role={role === "bot" ? "adc" : role} size={12} mode="desktop" />
                </span>
              </Tooltip>
            )}
          </div>
        ))}
      </div>
      <div className="pc-main">
        <div className="pc-head">
          <strong className="pc-name">{title}</strong>
          {condition && <span className="cp-pill cond">{condition}</span>}
          {who.map(({ player, sub, champions }) => {
            const label = playerLabel(player);
            const champNote = champions && champions.length > 0 && picks.length > 1 ? ` (${champions.join(" + ")})` : "";
            const display = sub ? `${label} (sub)` : label;
            const chip = (
              <span key={player.puuid} className={`pc-who-chip${sub ? " is-sub" : ""}`}>
                {player.profileIconId != null ? (
                  <img src={profileIcon(player.profileIconId)} alt="" />
                ) : (
                  <i aria-hidden="true">{label.charAt(0).toUpperCase()}</i>
                )}
                <span>{display}{champNote}</span>
              </span>
            );
            return champions && champions.length > 0 && picks.length > 1 ? (
              <Tooltip key={player.puuid} label={`${label} plays ${champions.join(" and ")}`}>
                {chip}
              </Tooltip>
            ) : chip;
          })}
          {hasInto && (
            <div className="pc-into" aria-label={`Applies into ${into.map(t => t.name).join(", ")}`}>
              <span className="pc-into-icons">
                {into.map(target => (
                  <Tooltip key={target.championId} label={`Into ${target.name}`}>
                    <span className="pc-into-item" data-into-id={target.championId}>
                      <ChampionIcon id={target.championId} name={target.name} mode="desktop" />
                    </span>
                  </Tooltip>
                ))}
              </span>
            </div>
          )}
          {action && <div className="pc-action">{action}</div>}
        </div>
        <p className="pc-text">
          <ComboText text={text} names={names} />
        </p>
      </div>
    </article>
  );

  if (!drawer) return article;
  return (
    <div className={`pc-row-wrap${open ? " open" : ""}`}>
      {article}
      {open && drawer}
    </div>
  );
}
