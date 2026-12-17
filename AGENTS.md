# Swapper — Project Instructions

## Mandatory UI Design Rule (Non-Negotiable)
Before designing, creating, editing, styling, wireframing, or reviewing **any UI** in this repository (React/TSX components, CSS, layouts, pages, overlays, flyouts, popovers, HTML mockups, or TFT/League screens), you **MUST read `docs/design.md`** first and follow it strictly — even if the user does not mention it.

- `docs/design.md` is the authoritative UI source of truth and overrides generic design-skill defaults (`design-taste-frontend`, `unslop`, etc.) or third-party references whenever they conflict.
- Use existing `--ui-*` tokens from `src/theme.css` and shared primitives from `src/full-app/ui/`.
- Verify the **Mandatory Pre-Ship UI Checklist** at the bottom of `docs/design.md` before finishing any UI work.

## App and Overlay Parity (Every Fix, Every Agent)
The desktop app (`src/full-app/`, TypeScript) and the in-game overlay (`src-tauri/src/overlay/`, Rust) show many of the same features through separate code. A fix in one does not reach the other.

- After any fix or behaviour change in one, look for the same feature in the other and check it for the same problem: logic, search, data, labels and copy.
- Same problem there: fix both in the same change, each with its own test. Do not leave it for later or for the user to find.
- No counterpart, or it is already right: say so in the report in one line.
- Match behaviour, not looks. App pages follow `docs/design.md`; overlay screens keep TFT's in-game look. A missing feature is not a bug: report it, do not build it unasked.
- Where logic is mirrored, leave a comment naming the other file (example: `searchTerms` in `src/full-app/tft/explorerQuery.ts` and `search_catalog` in `src-tauri/src/overlay/render/tft/stats.rs`).

## Project Rules
- **Set 19 inventory:** When adding Set 19-specific code, add it to `docs/set19.md`.
- **Architecture decisions:** Check `.adr/` before proposing or changing settled product/design behaviour; do not reopen settled ADRs unless the user asks.
- **Guide & counter copy:** For League of Legends comp counters or matchup/champion guide copy, read `.agents/skills/swapper-guide-quality/SKILL.md`.
- **Typecheck & preview:** Typecheck TypeScript changes with `npx tsc --noEmit`. Full-app preview harness: `src/full-app/full-app-preview.html` via `npm run dev`.
- **Rust & secrets:** Never run `cargo fmt`. Never read or print `.env` (`RIOT_API_KEY`).
