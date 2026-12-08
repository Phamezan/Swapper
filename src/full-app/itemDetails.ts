import { useEffect, useState } from "react";

export type ItemInfo = {
  name: string;
  price: number;
  description: string;
};

export type ItemSpanKind =
  | "text"
  | "attention"
  | "passive"
  | "active"
  | "ap"
  | "ad"
  | "true"
  | "health"
  | "mana"
  | "gold"
  | "keyword"
  | "muted";

export type ItemSpan = { text: string; kind: ItemSpanKind };

export type ItemBlock = {
  heading?: { text: string; kind: "passive" | "active" | "title" };
  spans: ItemSpan[];
  muted?: boolean;
};

export type ParsedItemDescription = {
  stats: ItemSpan[][];
  blocks: ItemBlock[];
};

const PLACEHOLDER_NAME = /^Item\s+\d+$/;

/** True when a label is missing or just a numeric fallback like "Item 4645". */
export function isPlaceholderItemName(name?: string | null): boolean {
  const trimmed = name?.trim() ?? "";
  return !trimmed || PLACEHOLDER_NAME.test(trimmed);
}

/** Prefer a real caller-provided name, else catalog name, else numeric fallback. */
export function resolveItemName(id: number, provided?: string | null, info?: ItemInfo | null): string {
  if (!isPlaceholderItemName(provided)) return provided!.trim();
  if (info?.name?.trim()) return info.name.trim();
  return `Item ${id}`;
}

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};

function decodeEntities(text: string): string {
  return text
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos);/g, m => ENTITIES[m] ?? m)
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : "";
    });
}

function tagKind(rawTag: string): ItemSpanKind | null {
  switch (rawTag.toLowerCase()) {
    case "attention":
    case "b":
    case "buffedstat":
    case "ornnbonus":
      return "attention";
    case "passive":
    case "spellpassive":
    case "unique":
    case "jadeunique":
    case "raritylegendary":
    case "raritymythic":
    case "raritygeneric":
    case "spellname":
    case "prismatic":
      return "passive";
    case "active":
      return "active";
    case "magicdamage":
    case "scaleap":
      return "ap";
    case "physicaldamage":
    case "scalead":
    case "scalelethality":
    case "armorpen":
    case "scalecrit":
    case "danger":
      return "ad";
    case "truedamage":
      return "true";
    case "healing":
    case "scalehealth":
    case "health":
    case "lifesteal":
    case "omnivamp":
      return "health";
    case "scalemana":
      return "mana";
    case "shield":
    case "speed":
    case "ms":
    case "attackspeed":
    case "scalearmor":
    case "scalemr":
    case "gold":
    case "scalelevel":
      return "gold";
    case "keyword":
    case "keywordmajor":
    case "keywordstealth":
    case "status":
    case "onhit":
      return "keyword";
    case "rules":
    case "jaderules":
    case "jadelimit":
    case "flavortext":
      return "muted";
    default:
      return null;
  }
}

function tokenizeInline(fragment: string): ItemSpan[] {
  const spans: ItemSpan[] = [];
  const stack: ItemSpanKind[] = [];
  const push = (rawText: string) => {
    const text = decodeEntities(rawText).replace(/[ \t\r]+/g, " ");
    if (!text) return;
    const kind = stack[stack.length - 1] ?? "text";
    const last = spans[spans.length - 1];
    if (last && last.kind === kind) last.text += text;
    else spans.push({ text, kind });
  };

  const tokenRe = /<(\/)?([a-zA-Z0-9_-]+)(?:\s[^>]*)?\/?>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(fragment)) !== null) {
    if (match.index > lastIndex) push(fragment.slice(lastIndex, match.index));
    const closing = Boolean(match[1]);
    const name = match[2];
    const lower = name.toLowerCase();
    if (lower === "br" || lower === "li") {
      push("\n");
    } else {
      const mapped = tagKind(name);
      if (mapped) {
        if (closing) {
          const idx = stack.lastIndexOf(mapped);
          if (idx >= 0) stack.splice(idx, 1);
        } else {
          stack.push(mapped);
        }
      }
    }
    lastIndex = tokenRe.lastIndex;
  }
  if (lastIndex < fragment.length) push(fragment.slice(lastIndex));

  // Trim leading/trailing whitespace and clean spacing around line breaks.
  for (const span of spans) {
    span.text = span.text.replace(/ *\n */g, "\n");
  }
  while (spans.length && !spans[0].text.trim()) spans.shift();
  while (spans.length && !spans[spans.length - 1].text.trim()) spans.pop();
  if (spans.length) {
    spans[0].text = spans[0].text.replace(/^\s+/, "");
    spans[spans.length - 1].text = spans[spans.length - 1].text.replace(/\s+$/, "");
  }
  return spans.filter(s => s.text.length > 0);
}

const HEADING_RE =
  /^\s*<(passive|active|unique|jadeUnique|spellPassive|spellName|rarityLegendary|rarityMythic|rarityGeneric)>([\s\S]*?)<\/\1>\s*(?::\s*)?(?:<br\s*\/?>\s*)*/i;

/** Parses League's `<mainText>` XML item description into structured stats and formatted effect blocks. */
export function parseItemDescription(raw: string): ParsedItemDescription {
  if (!raw || !raw.trim()) return { stats: [], blocks: [] };
  let body = raw.replace(/<\/?mainText>/gi, "").trim();

  // Extract <stats>...</stats> lines.
  const stats: ItemSpan[][] = [];
  body = body.replace(/<stats>([\s\S]*?)<\/stats>/gi, (_, inner: string) => {
    for (const part of inner.split(/<br\s*\/?>|<\/?li>/i)) {
      const line = tokenizeInline(part);
      if (line.length) stats.push(line);
    }
    return "";
  });

  // Normalize consecutive breaks and list items into paragraph splits.
  const chunks = body
    .replace(/<\/li>/gi, "<br><br>")
    .replace(/<li>/gi, "")
    .split(/(?:<br\s*\/?>\s*){2,}/i)
    .map(c => c.trim())
    .filter(Boolean);

  const blocks: ItemBlock[] = [];
  for (const chunk of chunks) {
    let rest = chunk;
    let heading: ItemBlock["heading"];
    const headMatch = HEADING_RE.exec(rest);
    if (headMatch) {
      const tag = headMatch[1].toLowerCase();
      const title = tokenizeInline(headMatch[2]).map(s => s.text).join("").trim();
      if (title) {
        heading = {
          text: title,
          kind: tag === "active" ? "active" : tag === "passive" || tag === "spellpassive" ? "passive" : "title",
        };
      }
      rest = rest.slice(headMatch[0].length).trim();
    }
    const spans = tokenizeInline(rest);
    if (!heading && !spans.length) continue;
    const muted = !heading && spans.length > 0 && spans.every(s => s.kind === "muted");
    blocks.push({ heading, spans, muted });
  }

  return { stats, blocks };
}

// ---------- Shared cached catalog store ----------

let catalog: Map<number, ItemInfo> | null = null;
let inflight: Promise<Map<number, ItemInfo>> | null = null;
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

function toMap(raw: Record<string, ItemInfo>): Map<number, ItemInfo> {
  const next = new Map<number, ItemInfo>();
  for (const [key, value] of Object.entries(raw)) {
    const id = Number(key);
    if (id > 0 && value && typeof value.name === "string") {
      next.set(id, {
        name: value.name,
        price: Number(value.price) || 0,
        description: typeof value.description === "string" ? value.description : "",
      });
    }
  }
  return next;
}

function namesToMap(raw: Record<string, string>): Map<number, ItemInfo> {
  const next = new Map<number, ItemInfo>();
  for (const [key, name] of Object.entries(raw)) {
    const id = Number(key);
    if (id > 0 && typeof name === "string" && name.trim()) {
      next.set(id, { name, price: 0, description: "" });
    }
  }
  return next;
}

/** Loads the full item details map once and shares it across all components. */
export function loadItemDetails(): Promise<Map<number, ItemInfo>> {
  if (catalog && catalog.size > 0) return Promise.resolve(catalog);
  if (inflight) return inflight;
  inflight = import("@tauri-apps/api/core")
    .then(async ({ invoke }) => {
      try {
        const raw = await invoke<Record<string, ItemInfo>>("full_app_item_details");
        return toMap(raw ?? {});
      } catch {
        const names = await invoke<Record<string, string>>("full_app_item_names");
        return namesToMap(names ?? {});
      }
    })
    .then(map => {
      if (map.size > 0) {
        catalog = map;
        notify();
      }
      return map;
    })
    .catch(() => new Map<number, ItemInfo>())
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Synchronous cache lookup, for render paths that already subscribed. */
export function cachedItemInfo(id: number): ItemInfo | null {
  return id > 0 ? catalog?.get(id) ?? null : null;
}

/** Resolves an item's name, gold price, and description from the shared catalog. */
export function useItemInfo(id: number, enabled = true): ItemInfo | null {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!enabled || id <= 0) return;
    if (catalog && catalog.size > 0) return;
    const onChange = () => setTick(n => n + 1);
    listeners.add(onChange);
    void loadItemDetails();
    return () => {
      listeners.delete(onChange);
    };
  }, [enabled, id]);
  return enabled && id > 0 ? cachedItemInfo(id) : null;
}
