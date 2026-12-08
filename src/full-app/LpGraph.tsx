import { useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { RankCrest } from "../runes/RankCrest";
import { crestForTier as crestSlug } from "./buildLogic";
import { lpGraph, rankProgress, type GraphPoint, type LpGraph as Graph } from "./dashboardModel";
import type { LpPoint } from "./types";
import { Tooltip } from "./ui/Tooltip";
import "./lp-graph.css";

const W = 400, H = 210;
/** A tier medallion this close to the endpoint is left out: the beacon already carries that crest. */
const BEACON_CLEARANCE = 24;

const signedLp = (lp: number) => <b><i className={lp >= 0 ? "up" : "down"} aria-hidden>{lp === 0 ? "–" : lp > 0 ? "▲" : "▼"}</i><span className="lp-graph-sr">{lp < 0 ? "Lost" : "Gained"} </span>{Math.abs(lp)} <small>LP</small></b>;
const signed = (lp: number) => `${lp > 0 ? "+" : lp < 0 ? "−" : "±"}${Math.abs(lp)}`;
const tone = (tier: string) => `var(--ui-tier-${crestSlug(tier)})`;
const DIV_NUM: Record<string, string> = { IV: "4", III: "3", II: "2", I: "1" };
const rankName = ({ tier, division }: Pick<LpPoint, "tier" | "division">) => `${tier.charAt(0)}${tier.slice(1).toLowerCase()} ${division}`.trim();
const shortRankName = ({ tier, division }: Pick<LpPoint, "tier" | "division">) => division && DIV_NUM[division] ? `${tier[0]}${DIV_NUM[division]}` : rankName({ tier, division: "" });
const date = (at: number) => new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const share = (value: number, of: number) => `${(100 * value / of).toFixed(2)}%`;
const at = (p: { x: number; y: number }) => ({ left: share(p.x, W), top: share(p.y, H) });

function Crest({ tier, size }: { tier: string; size: number }) {
  return <RankCrest tier={crestSlug(tier)} size={size} mode="desktop" />;
}

function Rank({ point }: { point: LpPoint }) {
  return <span className="lp-graph-rank" style={{ color: tone(point.tier) }}>
    <Crest tier={point.tier} size={20} /><span className="lp-graph-sr">{point.tier} </span>{rankName(point)} · {point.lp} LP
  </span>;
}

export function useLpGraph(history: LpPoint[] | undefined) {
  return useMemo(() => lpGraph(history, Date.now(), W, H), [history]);
}

/** Start → now (the scrubbed point, else the latest) → next target, kept compact beside the rank gauge. */
function Journey({ graph, node, scrubbing }: { graph: Graph; node: GraphPoint; scrubbing: boolean }) {
  const first = graph.points[0];
  const next = rankProgress(node.point);
  const net = node.score - first.score;
  return <div className="lp-graph-journey">
    <div className="lp-graph-stop">
      <small>Start · {date(first.point.at)}</small>
      <span style={{ color: tone(first.point.tier) }}><Crest tier={first.point.tier} size={16} />{shortRankName(first.point)} · {first.point.lp} LP</span>
    </div>
    <i className="lp-graph-link" aria-hidden />
    <div className="lp-graph-now" style={{ "--tone": tone(node.point.tier) } as CSSProperties}>
      <Crest tier={node.point.tier} size={30} />
      <div>
        <small>{scrubbing ? date(node.point.at) : "Now"}</small>
        <b style={{ color: tone(node.point.tier) }}>{rankName(node.point)} <em>{node.point.lp} LP</em></b>
        <span className={net >= 0 ? "up" : "down"}>{signed(net)} LP since start</span>
      </div>
    </div>
    <i className="lp-graph-link" aria-hidden />
    <div className="lp-graph-stop is-next" style={{ "--tone": tone(next.nextTier ?? node.point.tier) } as CSSProperties}>
      {next.next && next.nextTier ? <>
        <small>Next · {next.toNext} LP away</small>
        <span style={{ color: tone(next.nextTier) }}><Crest tier={next.nextTier} size={16} />{next.next}</span>
        <span className="lp-graph-progress" aria-hidden><i style={{ width: `${Math.min(100, node.point.lp)}%` }} /></span>
      </> : <><small>Apex ladder</small><span>Cut-offs move daily</span></>}
    </div>
  </div>;
}

/** Solo/Duo LP over the last 30 days, from the LP Swapper recorded. Hover or arrow keys scrub each drawn point. */
export function LpGraph({ graph }: { graph: Graph | null }) {
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  // Keep fragment ids simple and unique when multiple charts share a document.
  const id = `lp${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  if (!graph) return null;
  const { points, peak, gate } = graph;
  const first = points[0], last = points[points.length - 1];
  const active = hover == null ? null : points[hover];
  const stroke = `url(#${id}-tier)`;
  /** Moves the well's spotlight; pointer scrubbing follows the cursor, keys follow the point. */
  const spot = (x: number, y: number) => {
    plotRef.current?.style.setProperty("--mx", share(x, W));
    plotRef.current?.style.setProperty("--my", share(y, H));
  };
  const show = (index: number | null) => {
    setHover(index);
    if (index != null) spot(points[index].x, points[index].y);
  };
  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width * W;
    setHover(points.reduce((best, p, i) => Math.abs(p.x - x) < Math.abs(points[best].x - x) ? i : best, 0));
    spot(x, (event.clientY - box.top) / box.height * H);
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Escape") { show(null); return; }
    show(event.key === "Home" ? 0 : event.key === "End" ? points.length - 1
      : Math.max(0, Math.min(points.length - 1, (hover ?? points.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))));
  };
  const medals = graph.crossings.filter(c => !c.major || Math.hypot(c.x - last.x, c.y - last.y) >= BEACON_CLEARANCE);
  // Show clean per-point LP gain/loss numbers under the plot without colliding labels.
  const deltaStrip = (() => {
    const candidates = points.map((p, index) => ({ index, x: p.x, delta: p.delta }))
      .filter((item): item is { index: number; x: number; delta: number } => item.delta != null && item.delta !== 0);
    const minGap = 32;
    const chosen: typeof candidates = [];
    // Prioritize the latest point and larger LP swings when points are packed tightly.
    const ranked = [...candidates].sort((a, b) => (b.index === points.length - 1 ? 1 : 0) - (a.index === points.length - 1 ? 1 : 0) || Math.abs(b.delta) - Math.abs(a.delta));
    for (const item of ranked) {
      if (chosen.every(kept => Math.abs(kept.x - item.x) >= minGap)) chosen.push(item);
    }
    return chosen.sort((a, b) => a.x - b.x);
  })();
  const when = (p: GraphPoint) => graph.mode === "daily" ? date(p.point.at) : `${date(p.point.at)} · ${time(p.point.at)}`;
  const dates = [first, last].map((p, i) => ({ key: i, text: date(first.point.at) === date(last.point.at) ? time(p.point.at) : date(p.point.at), x: p.x }))
    .filter((label, i, all) => !i || label.text !== all[0].text);
  return <figure className="lp-graph" data-mode={graph.mode} data-density={points.length <= 7 ? "sparse" : "dense"} aria-label={`Solo/Duo LP over the last 30 days. Peak ${peak.tier} ${peak.division} ${peak.lp} LP.`}>
    <Journey graph={graph} node={active ?? last} scrubbing={!!active} />
    <div className="lp-graph-well">
      <div ref={plotRef} className="lp-graph-plot" tabIndex={0} role="group" aria-label="Recorded LP history. Use Left and Right arrows to explore, Home and End to jump, Escape to dismiss."
        onPointerMove={pick} onPointerLeave={() => show(null)} onFocus={() => show(points.length - 1)} onBlur={() => show(null)} onKeyDown={move}>
        {graph.guides.map(guide => <span key={guide.y} className={`lp-graph-guide${guide.major ? " is-major" : ""}${guide.gate ? " is-gate" : ""}`}
          style={{ top: share(guide.y, H), color: guide.gate && gate ? tone(gate.tier) : undefined }} aria-hidden>
          <i>{guide.tier && <Crest tier={guide.tier} size={guide.major ? 16 : 12} />}{guide.label}</i>
        </span>)}
        {graph.gaps.map(gap => <span key={gap.x1} className="lp-graph-idle" style={{ left: `calc(${share(gap.x1, W)} + 6px)`, width: `max(0px, calc(${share(gap.x2 - gap.x1, W)} - 12px))` }} aria-hidden>
          <small>{gap.days}d</small>
        </span>)}
        {/* Its own layer, blurred as a whole element: an SVG blur filter would stretch with the viewBox. */}
        <svg className="lp-graph-glow" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          {graph.segments.map(s => <path key={s.from} d={s.path} stroke={stroke} />)}
        </svg>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
          <defs>
            {/* Hard stops at tier lines: the line takes the color of the tier it is in. */}
            <linearGradient id={`${id}-tier`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
              {graph.tiers.flatMap(t => [<stop key={`${t.tier}a`} offset={t.from} style={{ stopColor: tone(t.tier) }} />, <stop key={`${t.tier}b`} offset={t.to} style={{ stopColor: tone(t.tier) }} />])}
            </linearGradient>
            <linearGradient id={`${id}-fade`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="white" stopOpacity=".14" />
              <stop offset="1" stopColor="white" stopOpacity="0" />
            </linearGradient>
            <mask id={`${id}-fill`}><rect width={W} height={H} fill={`url(#${id}-fade)`} /></mask>
          </defs>
          {graph.tiers.map(t => <rect key={t.tier} className="lp-graph-zone" y={t.from * H} width={W} height={(t.to - t.from) * H} style={{ fill: tone(t.tier) }} />)}
          {graph.ticks.map(t => <line key={t.y} className={`lp-graph-tick${t.major ? " is-major" : ""}`} x1={0} x2={t.major ? 7 : 3} y1={t.y} y2={t.y} />)}
          {points.map((p, i) => <line key={i} className="lp-graph-tick" x1={p.x} x2={p.x} y1={H} y2={H - 4} />)}
          {graph.envelope && <path className="lp-graph-envelope" d={graph.envelope} fill={stroke} />}
          {graph.mode !== "games" && points.filter(p => p.maxY > p.minY).map((p, i) =>
            <line key={i} className="lp-graph-range" x1={p.x} x2={p.x} y1={p.minY} y2={p.maxY} style={{ stroke: tone(p.point.tier) }} />)}
          <path className="lp-graph-area" d={`${graph.path} L${last.x.toFixed(1)},${H} L${first.x.toFixed(1)},${H} Z`} fill={stroke} mask={`url(#${id}-fill)`} />
          {graph.gaps.map(g => <line key={g.x1} className="lp-graph-bridge" x1={g.x1} y1={g.y1} x2={g.x2} y2={g.y2} stroke={stroke} />)}
          {graph.segments.map(s => <path key={s.from} className="lp-graph-line" d={s.path} pathLength={1} stroke={stroke}
            style={{ animationDelay: `${Math.round(points[s.from].x / W * 520)}ms` }} />)}
          <path className="lp-graph-packet" d={graph.path} pathLength={1000} />
          {active && <line className="lp-graph-cross" x1={active.x} x2={active.x} y1={0} y2={H} />}
        </svg>
        {/* HTML, not SVG: the stretched viewBox would squash circles and crests into ovals. */}
        {points.slice(0, -1).map((p, i) => <i key={i} className="lp-graph-node" style={{ ...at(p), color: tone(p.point.tier) }} aria-hidden />)}
        {medals.map(c => c.major
          ? <span key={`${c.x}`} className={`lp-graph-medal${c.up ? "" : " is-down"}`} style={{ ...at(c), color: tone(c.tier) }} aria-hidden><Crest tier={c.tier} size={13} /></span>
          : <i key={`${c.x}`} className={`lp-graph-pip${c.up ? "" : " is-down"}`} style={{ ...at(c), color: tone(c.tier) }} aria-hidden />)}
        <span className="lp-graph-beacon" style={{ ...at(last), color: tone(last.point.tier) }} aria-hidden><Crest tier={last.point.tier} size={14} /></span>
        {active && <i className="lp-graph-dot" style={{ ...at(active), color: tone(active.point.tier) }} aria-hidden />}
        <div className="lp-graph-tip" role="status" aria-atomic="true" hidden={!active} style={active ? { ...at(active),
          left: `clamp(0px, calc(${share(active.x, W)} + ${active.x > W / 2 ? "-168px" : "16px"}), calc(100% - 152px))`,
          transform: `translateY(${active.y > H / 2 ? "calc(-100% - 16px)" : "16px"})` } : undefined}>
          {active && <><small>{when(active)}</small>
          <Rank point={active.point} />
          <small>{active.games > 0 ? `${active.games} ${active.games === 1 ? "game" : "games"}` : "Recorded rank"}</small>
          {active.delta != null && <small className={active.delta >= 0 ? "up" : "down"}>{signed(active.delta)} LP</small>}</>}
        </div>
      </div>
      {deltaStrip.length > 0 && <div className="lp-graph-deltas" aria-hidden>
        {deltaStrip.map(item => <span key={item.index} className={`${item.delta > 0 ? "up" : "down"}${hover === item.index ? " is-active" : ""}`}
          style={{ left: share(item.x, W) }}>{signed(item.delta)}</span>)}
      </div>}
      <div className="lp-graph-dates" aria-hidden>
        {dates.map(label => <span key={label.key} style={{ left: share(label.x, W) }}>{label.text}</span>)}
      </div>
    </div>
    <Tooltip label="Changes in the LP Swapper recorded. Recording gaps may cover multiple games."><figcaption className="lp-graph-gains">
      <span className="lp-graph-peak">Peak <Rank point={peak} /></span>
      <span>Last 30d {graph.month == null ? "–" : signedLp(graph.month)}</span>
      <span>Last 7d {graph.week == null ? "–" : signedLp(graph.week)}</span>
    </figcaption></Tooltip>
  </figure>;
}
