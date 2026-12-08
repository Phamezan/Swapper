export type AmbientChampions = Record<'champion' | 'player' | 'draft', number | null>;
const MATCHUP_ART_CHAMPION = 157; // Yasuo, shown before the user picks a champion.

/** The champion whose art backs the page, or null for the neutral client art. */
export function contextualChampion(page: string, ids: AmbientChampions, match: number | null): number | null {
  if (page.startsWith('Match:')) return match;
  if (page.startsWith('Player:')) return ids.player;
  if (page === 'Champion select') return ids.draft;
  if (page === 'Matchups') return ids.champion ?? MATCHUP_ART_CHAMPION;
  if (page === 'Tier list & Builds') return ids.champion;
  return null;
}
