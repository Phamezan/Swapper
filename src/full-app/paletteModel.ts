/** Result indexes per non-empty column, in column order. `groups` is each flat result's group. */
export function paletteColumns(groups: string[], order: string[]): number[][] {
  return order.map(group => groups.flatMap((g, index) => g === group ? [index] : [])).filter(column => column.length > 0);
}

/** Moves the active index: dy within its column, dx to the same row (clamped) of a neighbouring column. */
export function stepActive(columns: number[][], active: number, dx: number, dy: number): number {
  const at = columns.findIndex(column => column.includes(active));
  if (at < 0) return columns[0]?.[0] ?? 0;
  const row = columns[at].indexOf(active);
  const column = columns[Math.max(0, Math.min(at + dx, columns.length - 1))];
  return column[Math.max(0, Math.min(row + dy, column.length - 1))];
}
