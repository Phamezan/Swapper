import { Fragment } from "react";
import { ArrowRight } from "@/components/icons/lucide";
import type { RuneRow, RuneTree } from "../runes/types";
import { AbilityHover } from "./AbilityHover";
import type { ChampionAbility } from "./types";

export type ChampionRuneCatalog = { trees: RuneTree[]; shards: RuneRow[] };

export function runeNames(catalog: ChampionRuneCatalog | null) {
  return new Map(catalog?.trees.flatMap(tree => [
    { id: tree.id, name: tree.name },
    ...tree.keystones,
    ...tree.rows.flatMap(row => row.runes),
  ]).concat(catalog.shards.flatMap(row => row.runes)).map(({ id, name }) => [id, name]));
}

const spells: Record<number, string> = {
  1: "Cleanse", 3: "Exhaust", 4: "Flash", 6: "Ghost", 7: "Heal",
  11: "Smite", 12: "Teleport", 13: "Clarity", 14: "Ignite", 21: "Barrier", 32: "Mark",
};
export const spellName = (id: number) => spells[id] ?? "Summoner spell";

export function ChampionSkill({ championId, abilities, skill }: { championId: number; abilities: ChampionAbility[]; skill: string }) {
  const ability = abilities.find(ability => ability.key === skill);
  return <AbilityHover championId={championId} abilityKey={skill} icon={ability?.icon}>
    <span className="cv-skill">{ability?.icon && <img src={ability.icon} alt="" />}<kbd>{skill}</kbd></span>
  </AbilityHover>;
}

export function SkillPriority({ championId, abilities, order }: { championId: number; abilities: ChampionAbility[]; order: string[] }) {
  return order.length ? <div className="cv-skill-priority">{order.map((skill, index) => <Fragment key={skill}>
    {index > 0 && <ArrowRight size={14} aria-hidden />}
    <ChampionSkill championId={championId} abilities={abilities} skill={skill} />
  </Fragment>)}</div> : <small>Skill max unavailable</small>;
}
