/** Pure parser and plain-text formatter for tokenized combo texts (`{a:<championId>:<P|Q|W|E|R>}`). No IO. */
import type { ComboAbilityKey, ComboChainStep } from "./compsModel";

const TOKEN_WITH_PUNCT = /\{a:(\d+):([PQWER])\}([.,:]?)/g;
const TOKEN_ONLY = /\{a:(\d+):([PQWER])\}/g;

export type ComboTextPart =
  | { kind: "text"; text: string }
  | { kind: "ability"; championId: number; key: ComboAbilityKey; trailing: string };

/** Splits text into literal runs and ability tokens, keeping trailing punctuation attached to the token. */
export function parseComboText(text: string): ComboTextPart[] {
  const parts: ComboTextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(TOKEN_WITH_PUNCT)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push({ kind: "text", text: text.slice(cursor, start) });
    parts.push({
      kind: "ability",
      championId: Number(match[1]),
      key: match[2] as ComboAbilityKey,
      trailing: match[3] ?? "",
    });
    cursor = start + match[0].length;
  }
  if (cursor < text.length) parts.push({ kind: "text", text: text.slice(cursor) });
  return parts;
}

/** Plain-text rendering of tokenized combo text: each `{a:id:K}` becomes `<Champion Name> K` (e.g. "Milio E"). */
export function comboTextToPlain(text: string, names: ReadonlyMap<number, string>): string {
  return text.replace(TOKEN_ONLY, (_, rawId, key) => {
    const id = Number(rawId);
    const name = names.get(id) ?? `Champion ${id}`;
    return `${name} ${key}`;
  });
}

/** Unique positive champion IDs referenced in a combo text and/or cast-order chain. */
export function comboTextChampionIds(text: string, chain?: readonly ComboChainStep[]): number[] {
  const ids = new Set<number>();
  for (const match of text.matchAll(TOKEN_ONLY)) {
    const id = Number(match[1]);
    if (id > 0) ids.add(id);
  }
  if (chain) {
    for (const step of chain) {
      if (step.champion > 0) ids.add(step.champion);
    }
  }
  return [...ids];
}
