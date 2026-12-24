import { useEffect, useRef, useState } from "react";
import { RetryImg } from "../ui/RetryImg";
import { Tooltip } from "../ui/Tooltip";

/** Source buttons that share a toolbar row. The page's CSS hides the names when the row runs out of
 *  room; only then does each button name itself on hover. */
export function SourceChips<T extends string>({ label, sources, icons, value, onChange }: {
  label: string; sources: readonly T[]; icons: Record<T, string>; value: T; onChange: (source: T) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [iconsOnly, setIconsOnly] = useState(false);
  useEffect(() => {
    const group = root.current;
    if (!group) return;
    const observer = new ResizeObserver(() => setIconsOnly(!group.querySelector("span")?.offsetWidth));
    observer.observe(group);
    return () => observer.disconnect();
  }, []);
  return <div className="tft-sources" role="group" aria-label={label} ref={root}>
    {sources.map(source => <Tooltip key={source} label={iconsOnly ? source : undefined} keepTrigger>
      <button type="button" className="tft-source-chip" aria-label={source} aria-pressed={source === value} onClick={() => onChange(source)}>
        <RetryImg src={icons[source]} alt="" /><span>{source}</span>
      </button>
    </Tooltip>)}
  </div>;
}
