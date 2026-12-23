import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { SearchField } from "@/components/ui/search-field";
import type { Assets } from "./model";
import { searchTools, type SmeechRow, type ToolHit } from "./toolsSearch";
import { TOOL_TABS } from "./toolsData";
import "./tool-search.css";

export function ToolSearch({ augments, initialQuery, markFor, onPick, onSearchActive, smeech, assets }: {
  augments: Assets["augments"] | undefined; initialQuery: string; markFor: (tableId: string) => ReactNode; onPick: (hit: ToolHit) => void;
  onSearchActive?: () => void; smeech?: SmeechRow[]; assets?: Assets | null;
}) {
  const input = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(Boolean(initialQuery));
  const [active, setActive] = useState(0);
  const hits = useMemo(() => searchTools(query, augments, smeech, assets), [query, augments, smeech, assets]);
  const shown = open && Boolean(query.trim());

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (!event.ctrlKey || event.altKey || event.key.toLowerCase() !== "f") return;
      event.preventDefault();
      onSearchActive?.();
      input.current?.focus();
      input.current?.select();
      setOpen(true);
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, []);
  useEffect(() => { if (shown) document.getElementById(`${list}-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active, shown, list]);

  function type(value: string) {
    if (value.trim()) onSearchActive?.();
    setQuery(value);
    setActive(0);
    setOpen(true);
  }

  function pick(hit: ToolHit) {
    type("");
    onPick(hit);
  }

  function onKeyDown(event: ReactKeyboardEvent) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      if (!shown) setOpen(true);
      else if (hits.length) setActive(index => (index + step + hits.length) % hits.length);
    } else if (event.key === "Enter" && shown && hits[active]) {
      event.preventDefault();
      pick(hits[active]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (shown) setOpen(false);
      else type("");
    }
  }

  return <div className="tool-search">
    <SearchField ref={input} aria-label="Search all tools" aria-keyshortcuts="Control+F" placeholder="Search all tools" value={query}
      role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={list}
      aria-activedescendant={shown && hits[active] ? `${list}-${active}` : undefined}
      trailing={!query && <kbd>Ctrl F</kbd>} onClear={() => { type(""); input.current?.focus(); }}
      onChange={event => type(event.target.value)} onKeyDown={onKeyDown}
      onFocus={() => { onSearchActive?.(); setOpen(true); }} onClick={() => { onSearchActive?.(); setOpen(true); }} onBlur={() => setOpen(false)} />
    {shown && <div className="tool-suggest" data-control="results" onPointerDown={event => event.preventDefault()}>
      <div id={list} role="listbox" aria-label="Search results">
        {hits.map((hit, index) => <div className="tool-suggest-option" data-control="result" key={`${hit.table.id}-${hit.anchor}`} id={`${list}-${index}`}
          role="option" aria-selected={index === active} onPointerMove={() => setActive(index)} onClick={() => pick(hit)}>
          {hit.icon ? <img src={hit.icon} alt="" loading="lazy" /> : markFor(hit.table.id)}
          <span className="tool-suggest-copy"><strong data-augment-tier={hit.tier ?? undefined}><span className={hit.tier === 3 ? "ui-tier-prismatic" : undefined}>{hit.label}</span></strong>
            <small>{hit.group && hit.group !== hit.section ? `${hit.section}, ${hit.group}` : hit.section}</small></span>
          <span className="tool-suggest-tab">{TOOL_TABS.find(tab => tab.id === hit.table.tab)?.label}</span>
        </div>)}
      </div>
      {!hits.length && <div className="tool-suggest-empty" role="status">No matches. Try an item, augment, or checkpoint such as True Damage 60.</div>}
    </div>}
  </div>;
}
