import { CHEAT_CODE_STAGES } from "./cheatCodeData.ts";

export const CHEAT_CODE_TIER_LABELS = ["Silver", "Gold", "Prismatic"] as const;
export type CheatCodeTier = 0 | 1 | 2;

export function clampCheatTier(value: number): CheatCodeTier {
  return Math.min(2, Math.max(0, Math.trunc(value))) as CheatCodeTier;
}

export function cheatCodeBeats(steps: readonly string[]) {
  return Array.from({ length: Math.ceil(steps.length / 4) }, (_, beat) => {
    const start = beat * 4;
    const end = Math.min(start + 4, steps.length);
    return {
      start,
      label: `${start + 1}-${end}`,
      steps: steps.slice(start, end).map((action, offset) => ({
        action,
        index: start + offset,
        number: start + offset + 1,
      })),
    };
  });
}

export function cheatCodePatchNote(dataPatch: string, toolsPatch: string): string | null {
  return dataPatch !== toolsPatch ? `${dataPatch} numbers` : null;
}

export function cheatTierRewards(
  stage: (typeof CHEAT_CODE_STAGES)[number],
  tier: CheatCodeTier,
) {
  return stage.rewards[clampCheatTier(tier)];
}
