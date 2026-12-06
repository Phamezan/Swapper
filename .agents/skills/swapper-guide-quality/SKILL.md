---
name: swapper-guide-quality
description: Coach-voice quality bar for every Swapper League of Legends guide or counter text. Use when fetching, writing, rewriting or reviewing Swapper comp counters (src/full-app/compCounters.json, compsData.ts reviewed answers) or swapper-guides Markdown guides (guides/, general/, enemies/). Bans League Wiki tooltip recitals and edge-case disclaimers, checks current-patch roles, and gives the exact token and schema rules for both repositories.
---

# Swapper guide quality

Swapper guides are read in champion select and in lane by a high-elo player. Every line must sound like a strong teammate on voice comms: why this pick works, what to do with it, and when. It must never read like a League Wiki tooltip.

This skill applies to:

- `Swapper/src/full-app/compCounters.json` (comp counters shown by `CounterRow`)
- `Swapper/src/full-app/compsData.ts` reviewed answers and `counterTexts.json` lane counters
- `swapper-guides/guides/<Champion>/<Enemy>-<lane>.md`, `general/<Champion>-<lane>.md` and `enemies/<Enemy>.md`

## 1. Coach voice

Write each line to answer one question: why does this pick win the draft, the lane or the fight, and how do I play it?

- Lead with the payoff, then the mechanic that delivers it. "Takes mid priority and punishes the dive" beats "Ability X has property Y".
- Name the plan: priority, roams, side lane pressure, peel, pick, counter-engage, siege, scaling.
- Name the trigger: what to hold the key spell for, where to stand, which enemy cast to wait for.
- Mention a mechanic only when it changes a decision. "Hold W for the Rell leap" is coaching. "W lasts 2 seconds" is a tooltip.
- A limit is worth a few words only when it flips the decision for this matchup. Example: Milio R not cleansing knockups matters against Rakan. A generic exception list never does.
- One idea per sentence. Plain teammate prose. No hype, no filler, no hedging.

## 2. Red flags (rewrite on sight)

Wiki-disclaimer and tooltip patterns:

- "It does not stop blinks", "displacement immune dashes are the exception", "untargetable dashes do not set them off"
- "A dash that is already moving is not stopped"
- "It catches one dash per enemy", "per cast", or any other rules-lawyer clause about edge cases
- Raw durations and numbers recited for their own sake: "for 1.75 seconds", "lasts 4 seconds", "2.5 seconds later", "up to 3 seconds"
- Lines that only restate the tooltip ("X knocks up and grounds") without saying why it wins
- Lines that mention a counterpick ability but never explain how it beats the enemy lane or comp (see Taliyah below)

Format red flags:

- Literal em dash (U+2014). Use a comma, colon, period or "so".
- Markdown or HTML in text (`**`, `_x_`, backticks, links, tags).
- Win rates, percentages, "N of N", or the words "game" and "games" in counter text (the Swapper test regex rejects them; say "fight", "lane", "late" instead of "late game").
- Ranking or justifying with pro win rate. Frequency of a pattern is the signal, never win rate.

## 3. Role accuracy

Every counter and guide must use the champion's real current-patch role for that job.

- Check the role against current high-elo and pro play before writing. Stale or off-meta roles are bugs.
- Pick the role that delivers the counter. A support Poppy is the anti-dash peel pick; a top Poppy is the lane counter to Ambessa.
- Known calibrations:
  - Poppy: `support` (anti-dash peel, counter-engage) or `top` (lane counter to dashing top laners). Never `jungle`.
  - Naafiri: `mid`.
  - Olaf: `top` in Swapper counters (also played jungle).
  - Shen: `support` when the point is `Shen W` / `Shen R` peel.
  - Taliyah, Lissandra, Cassiopeia, Vex, Malzahar, Anivia, Galio, Mel, Yasuo (as the wall answer): `mid`.
  - Kindred, Vi, Skarner, Elise, Trundle: `jungle`.
  - Taric, Tahm Kench, Braum, Milio, Janna, Rakan, Nautilus, Rell, Blitzcrank: `support`.
- Roles in `compCounters.json` are `top | jungle | mid | bot | support`. Roles in swapper-guides lanes are `top | jungle | mid | adc | support`.

## 4. Bad to good calibration

| Pick | Bad (wiki voice) | Good (coach voice) |
| --- | --- | --- |
| Poppy | Role `jungle`. "When their engage has to dash in, {a:78:W} cuts it off and knocks them up before they arrive. It does not stop blinks or displacement immune dashes." | Role `support`. "Poppy is a strong anti-dash pick: {a:78:W} denies their dash engage outright. In tight jungle and river skirmishes, {a:78:E} into a wall is a guaranteed stun on whoever dives." |
| Cassiopeia | "{a:69:W} grounds everyone standing in it, so dashes and blinks cannot be cast there. A dash that is already moving is not stopped." | "Cassiopeia plays for mid priority and punishes anyone who overextends. {a:69:W} grounds them, so they cannot dash out or dash in to start their engage." |
| Lissandra | "{a:127:R} is point and click and knocks its target out of a dash before the stun, so a dive can be stopped halfway. Displacement immune dashes are the exception." | "Reliable CC in {a:127:R} and {a:127:W} shuts down hard divers like Jarvan IV, Vi or Naafiri the moment they land. The same lockdown pins hypercarries like Jinx or Zeri." |
| Taliyah vs Naafiri + Orianna | Only says "{a:950:R} over the stones of {a:163:E} ends in a stun." No lane or draft reason. | "Taliyah's waveclear, range and low cooldowns take mid priority from Orianna, who cannot follow her roams without losing the wave. In fights, {a:163:E} in front of your carries stuns Naafiri when she dives in with the ball." |

## 5. Format rules: Swapper comp counters

File: `src/full-app/compCounters.json` (CRLF line endings, 2-space JSON). Shape is `{ counters, comps, traits }`; types live in `src/full-app/compCountersModel.ts`; invariants in `src/full-app/compCounters.test.mjs`.

- Counter fields: `id`, `pick` (champion id), `role`, `text`, then either `against` (nonempty champion ids, specific counter) or `trait` (one of the `TRAIT_HEADINGS` keys: `dashes`, `engage-dash`, `mobility`, `projectile-ult`, `attacks`, `shields`, `soft-cc`, `catch`). Optional `need: { support: <name | id | "enchanter"> }`.
- Never add `claims` or `reason`. Never pick a banned champion: Singed 27, Teemo 17, Morgana 25, K'Sante 897.
- A comp's counter list never repeats a pick and never uses a champion that is core in that comp. A trait counter must match at least one default lineup member through `traits`.
- Ability tokens: `{a:<championId>:<P|Q|W|E|R>}`. The id must exist in `CHAMPION_NAMES` (`src/full-app/compsData.ts`) and should be the pick or one of the champions it counters. Trailing `.`, `,` or `:` attaches to the token when rendered (`comboTextModel.ts`). No other braces anywhere.
- Text is 1 to 2 sentences, short enough to scan in `CounterRow` during champion select. Say why the pick works in draft, lane or fight, and how to use the key spell.
- Text must not match `/\d+(\.\d+)?%|\d+ of \d+|\bgames?\b|win ?rate|—/i`.
- Trait counters are generic across comps: write them about the trait (dashes, projectile ults, auto attackers), not about one enemy.

Reviewed answers in `compsData.ts` take their text from `counterTexts.json`; the same voice, token and banned-pattern rules apply there.

## 6. Format rules: swapper-guides Markdown

Source of truth: `swapper-guides/README.md` and `swapper-guides/scripts/validate.mjs`. Follow the house examples in `guides/Ahri/Zed-mid.md` and `guides/Ahri/Akali-mid.md`.

- Paths and names use exact display names from `champions.json`. The path must match frontmatter, including case.
- Matchup guide frontmatter: `champion`, `enemy`, `lane`, `patch` (quoted, e.g. `"26.21"`), `reviewed` (boolean), `difficulty` (`Easy`, `Medium`, `Hard`, `Skill matchup`), `favoredWhen`, `sources`.
- General guide frontmatter: `champion`, `lane`, `patch`, `reviewed`, `sources` (no `enemy`, `difficulty`, `favoredWhen`). Shared enemy file: only `enemy`, and any of the four phase headings.
- Six `##` sections: `Key tips`, `Overview`, `Early lane`, `Mid lane`, `Win condition`, `Itemization`.
- Exactly three key tips. At least two of `Early lane`, `Mid lane`, `Win condition` hold two or more main pair tips each.
- A tip is one `- ` bullet line, wrapped lines indented two spaces, then metadata indented two spaces: `sources` (required, vetted ids from `authors.yml` also listed in frontmatter), optional `heading`, `patch`, `abilities`, `items`, `outdated`.
- Every ability named in the tip text needs its `Champion.KEY` in `abilities`; only guide participants are allowed. Every current item named needs its id in `items`.
- Text is plain text. No Markdown, no HTML, no links. Never write literal durations ("20 seconds", "20s", "two seconds"); use `{cd:<championId>:<Q|W|E|R>}` cooldown tokens, which must name a participant. Passive cooldown tokens are invalid.
- Sources must be vetted authors with allowed hosts. Research falls back to YouTube transcripts and lolmatchups.gg before leaving a gap. Never invent a source or a player claim.
- Tips must be self-contained. Never refer to "the chart", "the plan" or "the source".

## 7. Authoring and review checklist

Run this for every new or changed entry, and for every entry in a review pass.

1. Role: is this the champion's real current-patch role for this counter or lane? Fix stale roles (Poppy jungle, Naafiri jungle) first.
2. Reason: does the line say why the pick wins draft, lane or fight? If it only describes a spell, rewrite it.
3. Action: does the line tell the player what to hold, where to stand or what to wait for?
4. Disclaimers: delete every edge-case clause and every raw duration unless it flips the decision in this exact matchup.
5. Length: counters are 1 to 2 sentences; guide tips are one idea each.
6. Tokens: every `{a:id:KEY}` or `{cd:id:KEY}` uses a real champion id, a valid key, and a participant of this counter or guide.
7. Format: no em dash, no Markdown or HTML, no win rates, no "game" or "games" in counter text.
8. Structure: Swapper ids, `against`, `trait`, `need`, `comps` and `traits` unchanged unless the task says so; swapper-guides frontmatter, six sections, three key tips and metadata valid.
9. Verify:
   - Swapper: `npx tsc --noEmit` and `node --test src/full-app/compCounters.test.mjs src/full-app/compsModel.test.mjs src/full-app/compsData.test.mjs`.
   - swapper-guides: `npm test` and `npm run build`.
