# Swapper Design System (`docs/design.md`)

Authoritative design system for Swapper across its Desktop Fullsized App, Compact Flyout/Tray, In-Game Overlay, Ranked 5s Draft, and TFT screens.

---

## 1. Product Philosophy & Desired Experience

**Swapper is a high-density, desktop-first competitive gaming workspace.** It prioritizes fast access to actionable game information, effortless account switching, clear matchup and build analysis, and minimal interruption to the player's workflow. It should feel like precision native desktop software, never a web stats site stuffed inside an Electron/Tauri frame.

**Visual expression:** Carved matte obsidian surfaces, one sage-green accent (`#c5e39e`) reserved for actions and active state, structured Outfit typography, and official Riot game artwork supplying colour and recognition.

---

## 2. Design Authority, Legacy Code & Decision Tiers

### Legacy implementation is NOT visual authority
The existing codebase, older ADRs, and [visual-identity.md](visual-identity.md) are sources of **functional requirements and domain constraints**, not automatic proof of good visual design. Existing screens may contain legacy compromises or older styling experiments.

When designing or redesigning a feature:
- Start from the player's goal and time pressure (e.g., 30-second draft decision vs post-game review vs mid-rolldown TFT glance), not from copying an adjacent page.
- Preserve functional requirements, honest data, and Swapper's brand identity — not incidental legacy layouts.
- Prefer a coherent full-screen composition over individually flashy widgets.
- Reuse shared primitives (`src/full-app/ui/`) when they fit; adapt or propose a better pattern when an old one creates clutter, wasted space, or weak hierarchy.
- Consistency means applying the same **design principles** to different problems, not forcing every screen into identical boxes.

### Three-Tier Authority Model
Every rule in this document falls into one of three levels:

| Tier | Meaning | Examples |
|---|---|---|
| **Invariant** | Must always hold. Never violate without explicit user approval. | Obsidian + sage brand identity, honest data (never fabricate stats), `12px` readable text floor, accessibility & keyboard parity, `prefers-reduced-motion`, no `backdrop-filter` on scrolling/repeating items, Riot policy compliance. |
| **Default** | Follow unless the specific screen has a clear, justifiable reason to diverge. | Hairline Architect buttons, Carved Obsidian matte slabs, `24/16/14/12` type scale, `66px` match rows, `252px` sidebar rail, `14–16px` section rhythm, label-above-value metric strips. |
| **Contextual** | Decide per screen based on content priority, viewport width, and user task. | Grid column counts, page composition, split ratios, when a section uses an open hairline vs a slab, progressive disclosure of secondary details. |

Where a generic design skill (`design-taste-frontend`, `unslop`, etc.) or third-party reference (TFTAcademy, op.gg, Blitz) conflicts with an **Invariant** or **Default** here, **`docs/design.md` wins**. Use external design skills to elevate layout craft and hierarchy *within* Swapper's identity.

---

## 3. Surface Modes (Same Language, Different Jobs)

Swapper spans distinct surfaces with different attention budgets. They share one palette and typography, **not** identical density, dimensions, or interaction patterns:

| Surface | Player's Job | Design Priority |
|---|---|---|
| **Fullsized Desktop App** | Browsing, comparing builds, scouting Ranked 5s, reviewing matches, managing accounts and settings. | Structured scannability, comfortable click targets, clear information hierarchy, rich detail on demand. |
| **In-Game Overlay (League / TFT)** | Fast glances during champ select, loading, or 10-second rolldowns. | **Success = less time looking at it.** Minimal footprint, high figure-ground contrast, collapsible panels, single-click/hotkey actions, zero prose walls, zero accidental click capture. |
| **Compact Flyout & Tray Menu** | Instant account switch, quick client launch, quick rune push. | Compact single-column rhythm, immediate primary action, zero scroll clutter. |

---

## 4. Desktop-First UX & Interaction Standards

Treat Swapper as native Windows desktop software:

- **Continuous window resizing (`Contextual` layout):** Never hardcode fixed column counts (e.g., "always 3 columns") when the window narrows. Define a **minimum comfortable item width** and content priority, and drop columns or hide lower-priority columns (e.g., items -> CS -> lane opponent in match tables) before cramping or truncating primary content.
- **Minimum usable viewport & above-the-fold discipline:** Core content and primary actions must remain usable down to narrow desktop splits (~`900px` full app, ~`720px` stacked) without horizontal page scrollbars. Avoid tall decorative headers that push primary data (builds, runes, match rows, TFT boards) below the fold.
- **Keyboard & focus parity (`Invariant`):** Every interactive control — including hover-revealed shortcuts (such as the Title Bar Client Dock mini-dock) — must be reachable and operable via keyboard (`Tab`, arrow roving in pickers/tabs, `Enter`/`Space`, `Escape` to close and return focus to trigger). Always show clear `:focus-visible` sage rings (`--ui-focus`). Exception: an active search field is a plain filled box that shows focus with a lighter fill and the caret, never an outline or a ring; the command palette follows the same rule, with no white ring on its field.
- **Accessible tooltips (`Invariant`):** Use Swapper's shared `<Tooltip>` component instead of native `title=` attributes, ensuring both pointer hover and keyboard focus reveal the hint cleanly.
- **State & scroll hygiene:** Preserve navigation state cleanly across views; restore or keep sensible scroll behavior when switching tabs/filters; avoid layout shift when async icons, crests, or match rows hydrate.
- **Long-list & GPU performance (`Invariant`):** Keep paint static on scrolling lists and tables. `backdrop-filter` (`--ui-blur`) is permitted **only** on fixed chrome, popovers, command palette, and tooltips — never inside scrollable containers or repeated rows.
- **High-DPI & native chrome:** Use crisp SVG icons, integer border strokes (`1px`), and clean `46px` frameless title-bar drag regions with flush window controls. Respect `prefers-reduced-motion: reduce` (remove transform/movement and looping motion; preserve subtle opacity/color state cues).

---

## 5. Color System & Semantic Discipline

Canonical CSS variables live in `src/theme.css`. Reference `--ui-*` tokens directly rather than inventing ad-hoc hex values.

### Neutral Obsidian Surfaces (`Invariant`: no blue, purple, or neon ambient chrome)
| Role | Canonical Token (`src/theme.css`) | Resolved Base | Intended Use |
|---|---|---|---|
| Window frame / rail | `--ui-surface-0` | `#0b0b0d` | Outer frame, sidebar chrome (`#0e0e11` rail variant) |
| Page canvas | `--ui-surface-1` | `#131316` | Main scrolling workspace (`#111114` in `glass-context`) |
| Carved Slab (primary card) | `--ui-surface-2` | `#19191d` (`#16161a` matte slab) | Focal cards, match ledgers, account tiles |
| Raised surface / hover | `--ui-surface-3` / `--ui-surface-hover` | `#202025` / `#28282e` | Active neutral surfaces, row hover, `<kbd>` caps |
| Translucent inset well | `--ui-well` | `rgb(8 8 10 / .45)` | Subtle recessed inner areas over cards |
| Solid obsidian hardware well | *(local well surface)* | `#101013` / `#0c0c0f` | Deep recessed wells inside account cards, build stages, hardware dock, LP plot |
| Hairline borders | `--ui-line-1` / `--ui-line-2` / `--ui-line-3` | `white / .07`, `.11`, `.18` | Internal dividers -> slab/section edges -> strong interactive hairlines |

### Text Contrast (`Invariant`: passes 4.5:1 on slabs)
- `--ui-text-1` (`#F5F5F5`): primary titles, names, key values
- `--ui-text-2` (`#CECECE`): body copy, descriptions, nav items (overridden to `#c9c9d1` in `.dash-v2`)
- `--ui-text-3` (`#B4B4B4`): column labels, timestamps, sample counts, Riot `#tag` (overridden to `#9b9ba6` in `.dash-v2`)

### Brand Accent (`Invariant`: disciplined single accent)
- **Swapper Sage** (`--ui-brand: #c5e39e`, `--ui-brand-strong: #d6eeb5`, `--ui-brand-ink: #15200d`, `--ui-brand-tint: rgb(197 227 158 / .12)`, `--ui-brand-line: rgb(197 227 158 / .45)`).
- Reserved for primary actions, active navigation, active account indicator, LP progress, pick-rate emphasis, and focus rings.
- **Never** use sage for decorative icons, card background washes, or the closed Title Bar `Launch` button (which stays neutral so it does not compete on every page).
- **Never** use sage on neutral data chips, stat chips, or secondary buttons (`Pin`, `+N` variants). On cards and rows, sage marks only selection and match highlight.

### Semantic & Data Tokens (Separate Meaning, Even When Hues Align)
| Semantic Role | Token | Value | Notes |
|---|---|---|---|
| Match win / positive delta | `--ui-win` | `#5fcfb4` | Win edge bar, positive LP, strong win rate |
| Live client connected | `--ui-win` (telemetry role) | `#5fcfb4` | Strictly live connection state dot — conceptually distinct from win rate |
| Match loss / low win rate | `--ui-loss` | `#ef8f89` | Loss edge bar, negative LP, sub-50% WR |
| Ban rate | `--stat-ban` | `#f2a19d` | Dedicated ban-rate token (a high ban rate is contestation, not a "loss") |
| Warning / disconnected | `--ui-warn` | `#ffbe55` | Disconnected dot, stale data / offline client notice |
| Error / destructive action | `--ui-error` | `#ff7d76` | Failed switch, repair needed, danger button |
| Info | `--ui-info` | `#8fd0e6` | Sync status, informational notice |
| Physical / Magic / True damage | AD / AP / True | `#e06c4e` / `#4ea8de` / `#f2f2f4` | Always pair AD with `DamageIcon physical` (sword), AP with `DamageIcon` (wand), True with no icon |
| Tier scale | `--ui-tier-splus..d` | S+ `#f0b45a`, S `#b98cff`, A `#6fd29a`, B `#74a9ff`, C `#9aaec4`, D `#e08f8a` | Unboxed 2D tier letters and tier indicators |
| Draft sides (Ranked 5s / Live) | Blue / Red | `#0a96aa` / `#e5484d` | Semantic side/turn signals only — never washed panel backgrounds |

### Color Balance Policy (Calibrated Pick `R2-03C`)
- Containers, slabs, and chrome remain **neutral graphite** so official Riot assets supply visual richness.
- **Compact semantic chips** (e.g. `Skill`, `51.6% WR`, matchup outlook badges) may use **soft 10–14% tinted fills with a 40% matching hairline border** for rapid visual scanning.
- **Full-width alert banners/notices** stay on a neutral graphite surface (never a full tinted fill, which turns muddy over dark obsidian); their intentional accent is strictly a `3px` tone left edge, a faint `<= 10%` directional glow fading out across the left third, and a framed tone icon tile.

---

## 6. Typography, Copy & Anti-Slop Principles

**Font (`Invariant`):** `"Outfit", "Segoe UI", sans-serif` throughout, with `font-variant-numeric: tabular-nums` on all statistics, timers, LP, and counts.

### Type Scale (`Default` — Balanced Desktop Hierarchy `R2-04A`)
| Role | Default Size / Weight | Guidance |
|---|---|---|
| Page title (`h1`) | `24px / 700–750` (`-0.025em`) | One-row `PageHeader` |
| Section heading (`h2`) | `16px / 650` (`-0.015em`) | Plain title; no decorative status dots before headings |
| Headline stat figure | `18px–20px / 700` | Unboxed 2D tier letter up to `32px / 700` |
| Card / row primary | `14.5px–15.5px / 600–650` | Champion names, Riot IDs, KDA |
| Body / controls | `13px–14.5px / 400–600` | Primary readable text and buttons |
| Secondary metadata | `12px / 400–500` | **Invariant floor: `12px`** (only exception: `11px` single-letter ability/spell keycaps `Q/W/E/R`, `D/F`) |

### Copy & Text Usage (`Default` + Pragmatic Anti-Slop)
- **Label-above-value metric grids (`R2-02C`):** Prefer quiet `12px` muted (`#8d8d97`) sentence-case labels directly above aligned `16px/650` tabular values (`Win rate`, `Games`, `KDA`, `CS / min`). It scans cleanly without conversational bloat.
- **Sentence case by default:** Avoid `text-transform: uppercase; letter-spacing: 0.08em+` kickers and eyebrows. Preserve genuine acronyms and game notation (`KDA`, `LP`, `CS`, `WR`, `TFT`, `AD`, `AP`, `OTP`, `VOD`, `EUW`).
- **Clean metadata separation:** Avoid cramped multi-item middle-dot chains (`A · B · C · D`); prefer spaced flex/grid clusters or aligned columns. Use subtle separators only when they genuinely improve scan clarity.
- **Concise, useful copy:** Cut filler subtitles explaining obvious UI (`"Overview"`, `"Manage your accounts below"`), while keeping short contextual sublines that answer a real user question (e.g., sample size, patch version, or why data is stale). Prefer direct, plain punctuation over ornamental em-dash filler.
- **Honest data (`Invariant`):** Never fabricate stats, win rates, or percentiles not backed by real data sources.

---

## 7. Assets vs Text Balance

**Principle:** Prefer official Riot assets (`RankCrest`, `RoleIcon`, `Slot`, `DamageIcon`, `LaunchTargetPicker` game marks, champion splashes/portraits) wherever they speed recognition, with clean graceful fallbacks when offline or uncached.

- **Text over splash art (`Invariant`):** Champion splash art may provide quiet atmospheric presence (default ~`28%–36%` opacity, feathered/masked away from copy), **always** paired with a protective obsidian gradient scrim behind any overlaid text so contrast stays crisp on bright skins.
- **Icons own identity; tooltips own long names:** In high-density rows and build runways, let crisp item/spell/rune icons carry visual identity and put full names/descriptions in `<Tooltip>` rather than wrapping truncated text under every icon.
- **When to pair icons with labels:** In pickers where unfamiliar users or fast glances benefit from explicit naming (e.g., Rank bracket picker), pair official crests with full tier names (`Gold+`, `Emerald+`, `Diamond+`) rather than cryptic abbreviations (`Em+`, `Dia+`).
- **Keep game marks recognizable:** Retain the 4 authentic game icons (`Riot Client`, `League`, `TFT`, `VALORANT`) on launch pickers; do not flatten them into text-only buttons.

### TFT & Game-System Assets
- **Bundled, one source per asset:** Stat icons (`src/full-app/tft/statIcons.ts` ↔ overlay `tft/stats/`), loot and item-family icons (`lootIcons.ts` ↔ overlay `tft/loot/`), and shop action icons (`src/full-app/tft/cheatIcons/`). The app and the native overlay use the same files. Bundle them locally so they work offline; never hotlink at runtime.
- **Source:** CommunityDragon (`raw.communitydragon.org/latest/...`). Before bundling, confirm the URL returns 200 and the image is the right one; record the source URL in the commit or `docs/set19.md`.
- **Assets over text pills:** Any control or chip that names a game thing (item family, stat, shop action, augment, trait) shows its asset as a square icon button sized like its neighbours, with the name in `<Tooltip>` / `aria-label`. Counts are corner badges, never text buttons like `Items · 3`.
- **Stat values:** Official stat icon + value (`45%`, `300`) in a neutral chip. Stat chips are never tinted. `DamageIcon` stays for League damage-type splits only.
- **No official asset:** Use the house icon in a semantic tone (Sell = `Trash2` in `--ui-loss`), not an invented glyph.
- **No look-alikes side by side:** If two official assets read the same at a glance (e.g. the `?` random-loot icons), swap one for clearer art or add a label.
- **Wireframes use the real files:** Doop frames upload the bundled assets; no stand-in shapes.

---

## 8. Calibrated Component Defaults (With Rationale)

The dimensions below are **Defaults** from Round 1 + Round 2 calibration — follow them unless a screen's constraints clearly call for an adaptation.

| Component | Default Pattern | Why It Works & How to Adapt |
|---|---|---|
| **Buttons** (`1A`) | **Hairline Architect:** `3px` radius, `32–34px` height (`28–30px` compact), sentence case `13px`. Primary = drawn sage plate (`13%` fill / `60%` border); Secondary = `1px` crisp white hairline; Danger = coral hairline; Ghost = underline on hover. | Keeps actions razor-sharp without glossy fills competing against game artwork. For an already-active state like *"Signed in"*, render a quiet status label/pill (not a dashed "disabled/broken" button — reserve dashed hairlines for truly unavailable actions). |
| **Surfaces & Elevation** (`2B`, `10C`) | **Carved Obsidian Flush + Open Canvas Hairlines:** Flat matte slabs (`#16161a`, `1px solid #25252b`, `8px` radius) with sunken `#101013` wells (`6px` radius) and zero decorative shadows. Open secondary sections separated by `1px solid #25252b` hairlines. | Eliminates card-inside-card bloat. Functional elevation (`--ui-elev-2` / `--ui-elev-3`) is still appropriate where overlapping layers (popovers, menus, dialogs, command palette) need clear separation from content beneath. |
| **Navigation & Tabs** (`3C`, `8C`) | **Editorial Hairline Rule:** Box-free sidebar nav (`40px` rows, `#c5e39e` text + `2px` vertical sage left tick when active); `2px` sage underline for page tabs; `4px` hairline-joined segmented toggles. Sidebar default `252–260px` with feathered top splash behind `68px` active portrait. | Removes noisy pill boxes from chrome so the active page reads effortlessly. On narrow viewports, prioritize workspace width by tightening or collapsing rail chrome rather than crushing main tables. |
| **Notices & Alerts** (`4A`) | **Left-Edge Tone Slab:** Neutral `#16161a` slab, `3px` tone left edge, faint directional left glow (`<= 10%`), framed `26px` tone icon tile, optional right-aligned Hairline action button. | Avoids muddy tinted backgrounds while signaling severity immediately. |
| **Match History & Data Tables** (`5A`, `R2-05B`) | **Hairline Ledger:** Single framed `#16161a` ledger (`1px` row dividers, `3px` win/loss left edge). Default ~`64–66px` row height (`42px` champ, `19px` spells, `26px` keystone, `28px` item slots + `26px` round trinket, `26px` opponent). | Balances dense scan speed with comfortable click targets. Drop lower-priority columns progressively on narrower widths instead of shrinking icons to unreadable sizes. |
| **Account Cards** (`6C`, `R2-06A`) | **Compact Recessed Dossier Tile:** Matte `#16161a` card (`2px` sage top crown on active account), top row with the region flag + code (`RegionFlag`) and a state chip only for active, switching or needs repair, `#101013` recessed well holding `44px` Riot avatar + connection dot + inline `18px` rank crest/LP, footer with 4-game icon dock + `Swap` action (or quiet `Signed in` state). | Keeps identity, rank, and game override scannable. Adapt grid column count to available width (min ~`280px` per tile); reduce columns before cramping content. |
| **Item / Rune / Spell Slots & Build Runway** (`7A`, `R2-07C`) | **Beveled Obsidian Slots + Stage Compartments:** Framed square sockets (`max(4px, 20%)` radius, subtle top highlight over `#0b0b0d`), round runes/trinkets, recessed framed empty sockets. Build Runway groups `Core 3` (`36px` slots) beside sunken `4th` / `5th` option wells (`26px` slots + WR% + sample count). | Empty sockets never read as broken voids; grouping core vs situational choices beats long arrow chains. |
| **Champion Hero & KPIs** (`8A`, `R2-01A`) | **Quiet Atmospheric Fade + Unboxed 2D Tier:** Right-masked splash (`~36%` opacity + protective scrim), `62px` portrait, `24px` Q/W/E/R slots, big unboxed `32px/700` coloured tier letter + rank, open headline KPIs, and AD/AP/True damage bar. | Keeps builds/tabs above the fold while letting champion identity shine immediately. |
| **Popovers, Pickers & Command Palette** (`9A`, `R2-09C`) | **Smoked Glass Dropdowns:** Every dropdown uses the shared shell in `src/full-app/picker.css`: `--ui-glass` over `--ui-glass-blur`, `18px` radius, `--ui-glass-edge` instead of a border, pill trigger, pill search (`--ui-glass-well`), `11px` rows with a `--ui-glass-hover` wash for hover and keyboard focus. The selected row is bold with a tick, never filled or boxed. Do not give a dropdown its own surface. Rank bracket picker uses a `3×2` pad (`22px` official crest + full bracket name, metallic active tier highlight, gently dimmed lower tiers) + range/keycap footer. | Tactile, fast to scan with both pointer and keyboard (`←`/`→`/`Enter`/`Esc`), zero cryptic tier abbreviations. |
| **Empty States, Skeletons & Hints** (`10B`, `10C`) | **Open Editorial States:** Hairline-separated open canvas copy (clear title, one useful sentence, Hairline CTA) instead of heavy dashed boxes; static low-contrast content-shaped skeletons (no shimmer); non-blocking `PuffballHint` coachmarks that auto-dismiss on use. | Keeps zero-data and loading states calm and honest without visual clutter. |

### Domain-Specific Approved Patterns (from `.adr/`)
- **Obsidian Ascent LP Graph (`.adr/2026-12-06-obsidian-ascent-rank-graph.md`):** Recessed `#09090c` plot well, event-paced X-axis with capped idle corridors, rank-first Y-axis with official Riot crests, and restrained tier-glow traveling pulse (gated strictly on `prefers-reduced-motion: no-preference`).
- **TFT Views (`.adr/2026-12-10-tft-wireframe-picks.md`):** Same obsidian + sage + Outfit visual language; boards are **hexagons** (never squares); overview-first comp view with final board prominent; left-side single tabbed overlay; no stats for Legend augments or game-state comp recommendations until Riot approval.

---

## 9. Motion, Tactility & Interaction Feel (Not Dull, Not Gimmicky)

A matte obsidian interface feels **dull and lifeless** when buttons give zero press feedback, popovers teleport from the wrong origin, sibling tooltips stall on every hover, and transitions rely on sluggish default CSS easings. Conversely, over-animated dashboards feel slow. Follow Emil Kowalski's design-engineering craft principles so Swapper feels **responsive, tactile, and alive** through compounding unseen details.

### The 4-Question Motion Gate (Before Adding Any Animation)
Every motion must survive all four checks:

1. **Frequency (`Invariant`):**
   | Frequency | Rule | Swapper Examples |
   |---|---|---|
   | **100+ times/day or keyboard-initiated** | **No animation. Ever.** Instant feels fastest. | Keyboard shortcut jumps, overlay hotkey summon, rapid arrow roving |
   | **Tens of times/day** | Ultra-fast, near-imperceptible tactile feedback (`100–160ms`). | Button press, row hover, tab indicator glide, segmented switch, role filter |
   | **Occasional** | Crisp standard transition (`125–250ms`; dialogs/toasts up to `350–400ms`; exits faster than enters). | `Ctrl+K` command palette open/close and its content changes, account picker popover, Rank Hardware Dock, switching overlay, notices/toasts, expanding Pro & OTP drawer |
   | **Rare / first-time** | **Delight budget:** restrained polish, gentle stagger (`30–60ms`, non-blocking), or subtle spring physics allowed. | First-run onboarding, Puffball coachmarks, account switch completion, rank-up milestone |
2. **Purpose:** Must serve one concrete job — **Feedback**, **Spatial consistency**, **State indication**, **Preventing a jarring teleport**, or **Rare delight**. Never *"because it looks cool"*.
3. **Speed:** Standard UI transitions stay **under `300ms`** (press feedback `100–160ms`, tooltips/small popovers `125–200ms`, dropdowns/selects `150–250ms`, modals/toasts `200–400ms`). Make exits slightly faster than enters (e.g., `180ms` in / `130ms` out).
4. **Function:** Never animate functional data the player is actively reading under time pressure (e.g., live draft timers or ban rows only move when the underlying rank/data actually changes).

### Tactile Craft Standards (`Default` — What Makes Swapper Feel Alive)
- **Strong custom easing curves (never `ease-in`):** Built-in `ease-in` starts slow right when the user is watching and makes the app feel laggy.
  - Enter / exit / press feedback: `cubic-bezier(0.23, 1, 0.32, 1)` (strong ease-out) or `--ui-ease: cubic-bezier(.2, .7, .2, 1)`.
  - On-screen morph / sliding indicator (sidebar tick, tab underline, Crest Hardware Dock spotlight): `cubic-bezier(0.77, 0, 0.175, 1)` (strong ease-in-out) or a tight critically damped spring.
  - Hover / color-only shift: `120–150ms ease`.
  - Continuous progress (switching bar, hold-to-confirm fill): `linear`.
- **Responsive press feedback on every pressable:** Buttons, actionable chips, and clickable tiles scale subtly on `:active` (`transform: scale(0.97)` for buttons/controls, `scale(0.985)` for larger tiles; `transition: transform 140ms cubic-bezier(0.23, 1, 0.32, 1)`).
- **Never animate from `scale(0)`:** Entering popovers, menus, and tooltips start from `scale(0.95–0.97)` + `opacity: 0` (nothing materializes from zero).
- **Origin-aware popovers:** Anchored popovers (Account Picker, Rank Hardware Dock, Client Dock mini-dock, tooltips) set `transform-origin` to their trigger (`var(--radix-popover-content-transform-origin)`). Centered dialogs/modals keep `transform-origin: center`.
- **Instant subsequent tooltips:** First tooltip waits briefly for intent, then enters in `125ms`. Once open, moving across adjacent item/spell/game icons opens subsequent tooltips **instantly (`0ms`)** so scanning a 6-item build feels effortless.
- **Interruptible CSS transitions over `@keyframes`:** For rapidly toggled elements (toggles, toasts, dock states, expanding rows), use CSS transitions or springs so mid-flight clicks retarget smoothly instead of snapping back to frame 0.
- **Smooth state-swap crossfade:** When a button or status chip swaps text/icon state (e.g., `Launch` -> `Launching…` -> `Connected`, `Apply` -> `Applied`), a brief `160–200ms` `opacity` + `filter: blur(2px)` bridge turns an abrupt swap into one cohesive transition.
- **Asymmetric timing for destructive/deliberate actions:** Deliberate when preventing slips (e.g., optional hold-to-confirm via `clip-path: inset(0 100% 0 0)`), snappy (`180ms` ease-out) on release/cancel.
- **Eased splash & edge fades:** Fade champion splash art and scrims with multi-stop eased gradients rather than harsh 2-stop linear gradients so no hard seam appears.
- **Gate hover transforms:** Wrap decorative hover transforms (`scale(1.03)` splash zoom, `translateY(-2px)` card lift) in `@media (hover: hover) and (pointer: fine)` so touch/phone-remote views never get stuck.

### Motion Performance & Reduced Motion (`Invariant`)
- **Compositor-only properties:** Animate `transform` and `opacity` (plus `clip-path` for deliberate reveals/fills). Never animate `width`, `height`, `top`, `left`, `margin`, or `padding` on hot paths.
- **Never write `transition: all`:** Always list the exact properties transitioned (`transition: transform 140ms ..., border-color 140ms ...`).
- **No per-frame React state or inherited CSS var churn:** Drive drag/scrub/spotlight transforms directly on the moving element or via refs, not by mutating an inherited CSS custom property on a large parent container.
- **`prefers-reduced-motion: reduce` means gentler, not broken:** Remove movement, scale/translate lifts, sliding travel, bounce, and looping pulses; keep short opacity/color transitions (`120ms ease`) so state changes remain legible.

---

## 10. Mandatory Pre-Ship UI Checklist (Craft + UX Effectiveness)

Verify **UX quality**, **motion feel**, and **system alignment** before finishing any UI change:

### UX & Task Effectiveness
- [ ] **Primary action & hierarchy:** Is the most important information and primary action immediately obvious within 2 seconds?
- [ ] **Coherent screen composition:** Do sections work together cleanly without competing focal points or unnecessary card nesting?
- [ ] **Resize resilience:** Does the layout adapt cleanly across wide and narrow desktop window widths without cramping readable text or clipping controls?
- [ ] **Keyboard & discoverability:** Can every interactive control (including hover-revealed shortcuts and tooltips) be discovered and operated via keyboard with clear focus indicators?
- [ ] **Real states covered:** Are loading (static skeleton), empty, stale/offline, error, and long-text/missing-asset fallback states designed cleanly?

### Motion & Interaction Feel
- [ ] **Not dull:** Pressable controls have subtle `:active` feedback (`scale(0.97)`), popovers scale from their trigger (`scale(0.95–0.97)`), and sibling tooltips switch instantly after the first opens.
- [ ] **Not sluggish:** Every animation passed the 4-question gate; `100+/day` keyboard actions (hotkeys) have **zero** open/close animation; UI transitions stay `< 300ms` using strong `ease-out` (never `ease-in`); exits are faster than enters.
- [ ] **Interruptible & GPU-clean:** Exact properties listed (no `transition: all`), `transform`/`opacity` only, transitions preferred over `@keyframes` for dynamic UI, and `prefers-reduced-motion: reduce` removes movement while keeping gentle opacity/color cues.

### Visual System & Performance
- [ ] **Tokens & color discipline:** Uses `--ui-*` / `--stat-ban` tokens from `src/theme.css`; neutral obsidian surfaces; sage reserved for actions/active state; no tinted full alert fills or off-palette blue/purple chrome.
- [ ] **Text & data craft:** `>= 12px` floor (except `11px` single-letter keycaps), Outfit + `tabular-nums`, sentence case by default (real acronyms preserved), concise scannable copy, honest data only.
- [ ] **Assets & contrast:** Real Riot assets where meaningful with graceful fallbacks; multi-stop eased protective scrim behind any text over splash art.
- [ ] **Desktop performance:** Zero `backdrop-filter` on scrolling/repeating elements.
