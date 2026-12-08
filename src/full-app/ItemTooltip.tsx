import { useMemo } from "react";
import { parseItemDescription, type ItemInfo, type ItemSpan } from "./itemDetails";

function Spans({ spans }: { spans: ItemSpan[] }) {
  return <>
    {spans.map((span, i) =>
      span.kind === "text"
        ? <span key={i}>{span.text}</span>
        : <span key={i} className={`ui-item-t-${span.kind}`}>{span.text}</span>)}
  </>;
}

/** Rich League item hover card: name, gold cost, optional contextual note, stats, and passives/actives. */
export function ItemTooltipContent({ name, info, note }: {
  name: string;
  info: ItemInfo | null;
  note?: string;
}) {
  const parsed = useMemo(() => parseItemDescription(info?.description ?? ""), [info?.description]);
  const hasRich = (info?.price ?? 0) > 0 || parsed.stats.length > 0 || parsed.blocks.length > 0 || Boolean(note);
  if (!hasRich) return name;

  return <div className="ui-item-tip">
    <header className="ui-item-tip-head">
      <strong>{name}</strong>
      {(info?.price ?? 0) > 0 && <span className="ui-item-tip-gold">{info!.price.toLocaleString("en-US")}g</span>}
    </header>
    {note && <p className="ui-item-tip-note">{note}</p>}
    {parsed.stats.length > 0 && (
      <ul className="ui-item-tip-stats">
        {parsed.stats.map((line, i) => <li key={i}><Spans spans={line} /></li>)}
      </ul>
    )}
    {parsed.blocks.length > 0 && (
      <div className="ui-item-tip-body">
        {parsed.blocks.map((block, i) => (
          <p key={i} className={block.muted ? "is-muted" : undefined}>
            {block.heading && (
              <span className={`ui-item-tip-heading is-${block.heading.kind}`}>
                {block.heading.kind === "active" ? `Active — ${block.heading.text}` : block.heading.text}
              </span>
            )}
            {block.heading && block.spans.length > 0 && "\n"}
            <Spans spans={block.spans} />
          </p>
        ))}
      </div>
    )}
  </div>;
}
