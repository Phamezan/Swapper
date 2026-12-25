import { useLayoutEffect, useMemo, useRef } from "react";
import { ChampionIcon } from "../runes/ChampionIcon";
import { RoleIcon } from "../runes/RoleIcon";
import { ComboChain } from "./ComboText";
import { ChampionArt } from "./MatchupStrip";
import { compCounterCountLabel, compCountersFor } from "./compCountersModel";
import { CHAMPION_NAMES, COMBO_TEXT_BY_ID, STYLES, VARIATIONS } from "./compsData";
import {
  ROLES,
  peakLabel,
  type Role,
  type Variation,
} from "./compsModel";
import { Tooltip } from "./ui/Tooltip";

const styleAnchorId = (name: string) => `cp-style-${name.toLowerCase().replace(/\s+/g, "-")}`;
const ROLE_SHORT: Record<Role, string> = { top: "Top", jungle: "Jng", mid: "Mid", bot: "Bot", support: "Sup" };
const STYLE_SHORT: Record<string, string> = {
  Engage: "Engage",
  Pick: "Pick",
  Poke: "Poke",
  "Protect the carry": "Protect",
};
const MAX_COUNTER_AVATARS = 3;

export function slotPick(v: Variation, role: Role) {
  const slot = v.slots.find(o => o.role === role)!;
  return slot.options.find(o => o.core) ?? slot.options[0];
}

export function CompsList({
  names,
  onSelect,
  filter,
  onFilterChange,
}: {
  names: ReadonlyMap<number, string>;
  onSelect: (v: Variation) => void;
  filter: string;
  onFilterChange: (filter: string) => void;
}) {
  const tabsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const tabs = tabsRef.current!;
    const active = tabs.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    if (!active) {
      tabs.style.removeProperty("--arch-width");
      return;
    }
    const measure = () => {
      tabs.style.setProperty("--arch-x", `${active.offsetLeft}px`);
      tabs.style.setProperty("--arch-y", `${active.offsetTop + active.offsetHeight - 2}px`);
      tabs.style.setProperty("--arch-width", `${active.offsetWidth}px`);
      tabs.style.setProperty("--arch-tone", active.style.getPropertyValue("--tone") || "var(--ui-brand)");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(tabs);
    for (const tab of tabs.children) observer.observe(tab);
    return () => observer.disconnect();
  }, [filter]);

  const resolvedNames = useMemo(() => {
    if (!names.size) return CHAMPION_NAMES;
    const merged = new Map(CHAMPION_NAMES);
    for (const [id, name] of names) merged.set(id, name);
    return merged;
  }, [names]);

  const sections = STYLES.map(style => {
    const vars = VARIATIONS.filter(v => v.style === style.name);
    return { style, vars, count: vars.length };
  });
  const allCount = sections.reduce((n, s) => n + s.count, 0);
  const shown = filter === "All" ? sections : sections.filter(s => s.style.name === filter);

  const renderCard = (v: Variation) => {
    const coreSlots = v.slots.filter(s => s.options.some(o => o.core));
    const coreRoles = new Set(coreSlots.map(s => s.role));
    const coreChamps = coreSlots.flatMap(s => s.options.filter(o => o.core)).slice(0, 2);
    const art = coreChamps.length ? coreChamps : [v.slots[2].options[0]];
    const combo = COMBO_TEXT_BY_ID.get(v.id);
    const counters = compCountersFor(v.id);
    const counterLabel = compCounterCountLabel(counters.length);
    const visibleCounters = counters.slice(0, MAX_COUNTER_AVATARS);
    const extraCounters = Math.max(0, counters.length - MAX_COUNTER_AVATARS);
    const peak = Math.max(v.power.early, v.power.mid, v.power.late);
    const renderSlot = (role: Role) => {
      const champion = slotPick(v, role);
      const isCore = coreRoles.has(role);
      return (
        <span key={role} className="cp-slot-col">
          <span className={isCore ? "core" : undefined}>
            <ChampionIcon
              id={champion.championId}
              name={champion.name}
              mode="desktop"
            />
          </span>
          <span className={isCore ? "cp-slot-role is-core" : "cp-slot-role"}>
            <RoleIcon role={role} size={12} mode="desktop" />
            <span>{ROLE_SHORT[role]}</span>
          </span>
        </span>
      );
    };

    return (
      <article key={v.id} className="cp-var">
        <button type="button" className="cp-var-open" onClick={() => onSelect(v)}>
          <span className={`cp-var-hero${art.length > 1 ? " duo" : ""}`}>
            <span className="cp-var-hero-art" aria-hidden="true">
              {art.map(o => (
                <ChampionArt key={o.championId} id={o.championId} name={o.name} kind="splash" />
              ))}
            </span>
            {v.tags.length > 0 && <span className="cp-var-tags">{v.tags.slice(0, 2).map(tag => <span key={tag}>{tag}</span>)}</span>}
          </span>

          <span className="cp-var-body">
            <span className="cp-var-h">
              <strong>{v.name}</strong>
              {combo?.chain?.length ? (
                <span className="cp-var-combo">
                  <ComboChain chain={combo.chain} names={resolvedNames} />
                </span>
              ) : null}
            </span>

            <span className="cp-lineup">{ROLES.map(renderSlot)}</span>
          </span>
        </button>

        <div className="cp-var-bottom">
          <div className="cp-var-foot">
            <span className="cp-var-spike" aria-label={`Power curve: ${peakLabel(v)}`}>
              <span className="cp-spike-bars" aria-hidden="true">
                {[v.power.early, v.power.mid, v.power.late].map((val, i) => (
                  <i key={i} className={val === peak ? "peak" : undefined} style={{ height: `${Math.max(24, val)}%` }} />
                ))}
              </span>
              <span>{peakLabel(v)}</span>
            </span>
            {counters.length > 0 && counterLabel && (
              <Tooltip
                label={counterLabel}
                content={
                  <span className="cp-counter-tip">
                    <b>{counterLabel}</b>
                    {counters.slice(0, 6).map(entry => {
                      const name = resolvedNames.get(entry.pick) ?? `Champion ${entry.pick}`;
                      return (
                        <span key={entry.id} className="cp-counter-tip-row">
                          <ChampionIcon id={entry.pick} name={name} mode="desktop" />
                          <span>{name}</span>
                        </span>
                      );
                    })}
                    {counters.length > 6 && <small>+{counters.length - 6} more</small>}
                  </span>
                }
              >
                <span className="cp-counter-stack" aria-label={counterLabel}>
                  {visibleCounters.map(entry => (
                    <span key={entry.id} className="cp-counter-av">
                      <ChampionIcon id={entry.pick} name={resolvedNames.get(entry.pick) ?? `Champion ${entry.pick}`} mode="desktop" />
                    </span>
                  ))}
                  {extraCounters > 0 && <span className="cp-counter-more">+{extraCounters}</span>}
                </span>
              </Tooltip>
            )}
          </div>
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="cp-filter-bar">
        <div ref={tabsRef} className="cp-archetypes" role="tablist" aria-label="Filter comp styles">
          <button
            type="button"
            role="tab"
            aria-selected={filter === "All"}
            className={`cp-arch-tab${filter === "All" ? " on" : ""}`}
            onClick={() => onFilterChange("All")}
          >
            <span>All</span>
            <em>{allCount}</em>
          </button>
          {sections.map(({ style, count }) => (
            <button
              key={style.name}
              type="button"
              role="tab"
              aria-selected={filter === style.name}
              className={`cp-arch-tab${filter === style.name ? " on" : ""}`}
              style={{ "--tone": style.tone } as React.CSSProperties}
              onClick={() => onFilterChange(style.name)}
            >
              <span>{STYLE_SHORT[style.name] ?? style.name}</span>
              <em>{count}</em>
            </button>
          ))}
        </div>
      </div>

      <div className="cp-styles-stack">
        {shown.map(({ style, vars }) => (
          <section
            key={style.name}
            id={styleAnchorId(style.name)}
            className="cp-style-sec"
            style={{ "--tone": style.tone } as React.CSSProperties}
            aria-label={style.name}
          >
            <div className="cp-style-hdr">
              <h2>{style.name}</h2>
              <p>{style.desc}</p>
            </div>

              <div className="cp-cards-grid">{vars.map(renderCard)}</div>
          </section>
        ))}
      </div>
    </>
  );
}
