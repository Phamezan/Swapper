export type HistoryEntry<Page extends string = string, Game extends string = string> = { page: Page; game: Game };
export type ShellHistory<Page extends string = string, Game extends string = string> = { stack: HistoryEntry<Page, Game>[]; index: number };

/** Points the current entry at another page and drops equal neighbours, so every Back or Forward step moves. */
export function replaceCurrentPage<Page extends string, Game extends string>(
  history: ShellHistory<Page, Game>, page: Page,
): ShellHistory<Page, Game> {
  const { stack, index } = history;
  const entry = { ...stack[index], page };
  const same = (other?: HistoryEntry<Page, Game>) => other?.page === page && other.game === entry.game;
  const before = stack.slice(0, same(stack[index - 1]) ? index - 1 : index);
  const after = stack.slice(same(stack[index + 1]) ? index + 2 : index + 1);
  return { stack: [...before, entry, ...after], index: before.length };
}
