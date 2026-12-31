// Scene list for scripts/screenshots.mjs. Each scene reaches a UI state on a dev-only preview page and saves one or more PNGs.
// Preview pages mock Tauri IPC with invented data: full app (1280x820), tray flyout and setup (400x640), phone remote (390x844).
const FULL = "/src/full-app/full-app-preview.html";
const DRAFT = "/src/full-app/champ-select-preview.html";
const FLYOUT = "/src/flyout-preview.html";
const SETUP = "/src/onboarding/onboarding-preview.html";
const NAV = 'nav[aria-label="League pages"]';
const SEARCH = ".title-location input";

const full = async ctx => ctx.viewport(1280, 820);
const flyout = async ctx => ctx.viewport(400, 640);

// A scene that only loads a URL, waits for a selector and saves one file.
const simple = (file, url, selector, viewport = full, after) => ({
  files: [file],
  async run(ctx) { await viewport(ctx); await ctx.go(url, selector); if (after) await after(ctx); await ctx.shot(file); },
});

const fullPage = (file, query, selector, after) => simple(file, FULL + query, selector, full, after);
const sidebar = (file, label, selector, query = "") => fullPage(file, query, ".match-row", async ctx => { await ctx.nav(label); await ctx.page.visible(selector); });

const hoverTftLpNode = index => async ctx => {
  await ctx.page.visible(".tft-dash-point");
  const point = await ctx.page.evaluate(`(() => {
    const field = document.querySelector(".tft-dash-field");
    const node = field?.querySelectorAll(".tft-dash-point")[${index}];
    if (!field || !node) return null;
    const r = node.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!point) throw new Error("TFT LP node not found");
  await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  await ctx.page.visible(".tft-dash-lp-card");
};

const openSearch = async (ctx, text) => {
  await ctx.page.click(".location-search-button");
  await ctx.page.visible(SEARCH);
  if (text) await ctx.page.type(SEARCH, text);
};

const OL = ".tft-ov-stage-wrap .tft-ov-scene";
const overlayPick = async (ctx, label, option) => {
  await ctx.page.click(`.tft-ov [aria-label^="${label}:"]`);
  await ctx.page.click(`.fa-picker-popover[aria-label="${label}"] .fa-picker-option`, option);
  await ctx.page.wait(`!!document.querySelector('.fa-picker-popover[aria-label="${label}"]') === false`);
};
const overlaySwitch = async (ctx, label, checked) => {
  const selector = `.tft-ov [role="switch"][aria-label="${label}"]`;
  await ctx.page.click(selector);
  await ctx.page.wait(`document.querySelector(${JSON.stringify(selector)})?.getAttribute("aria-checked") === "${checked}"`, `${label} switch ${checked}`);
};
const overlayIssues = `(() => {
      const scene = document.querySelector(${JSON.stringify(OL)});
      const sr = scene.getBoundingClientRect();
      const parts = [".tft-ov-panel", ".tft-ov-players", ".tft-ov-board", ".tft-ov-xp", ".tft-ov-shop"]
        .map(selector => [selector, scene.querySelector(selector)]).filter(([, el]) => el)
        .filter(([selector, el]) => selector !== ".tft-ov-xp" || el.dataset.on === "true")
        .filter(([, el]) => {
          if (!el.getClientRects().length) return false;
          let node = el;
          while (node && node !== scene.parentElement) {
            if (Number(getComputedStyle(node).opacity) === 0) return false;
            node = node.parentElement;
          }
          return true;
        })
        .map(([selector, el]) => [selector, el.getBoundingClientRect()]);
      const out = [];
      for (const [name, r] of parts) {
        if (r.left < sr.left - 1 || r.right > sr.right + 1 || r.top < sr.top - 1 || r.bottom > sr.bottom + 1) out.push(name + " outside scene");
      }
      for (let i = 0; i < parts.length; i += 1) for (let j = i + 1; j < parts.length; j += 1) {
        const [an, a] = parts[i], [bn, b] = parts[j];
        if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(an + " overlaps " + bn);
      }
      const panel = scene.querySelector(".tft-ov-panel");
      if (panel && panel.scrollHeight > panel.clientHeight + 1) out.push("panel clips content " + panel.scrollHeight + ">" + panel.clientHeight);
      for (const el of document.querySelectorAll(".tft-ov *")) {
        if (el.closest(".tft-ov-panel")) continue;
        if (!el.getClientRects().length || !Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) continue;
        if (parseFloat(getComputedStyle(el).fontSize) < 12) out.push("small text: " + el.className + " " + el.textContent.trim().slice(0, 20));
      }
      const main = scene.closest(".dashboard-main");
      if (main && main.scrollWidth > main.clientWidth + 1) out.push("page scrolls sideways");
      return [...new Set(out)];
    })()`;
const overlayScene = (file, { viewport = full, steps } = {}) => ({
  files: [file],
  async run(ctx) {
    await viewport(ctx);
    await ctx.go(`${FULL}?page=TFT%20Overlay`, OL);
    if (steps) await steps(ctx);
    await ctx.page.evaluate(`document.querySelector(".tft-ov-stage-wrap")?.scrollIntoView({ block: "start" })`);
    await ctx.page.settle();
    const issues = await ctx.page.evaluate(overlayIssues);
    if (issues.length) throw new Error(`${file}: ${issues.join("; ")}`);
    await ctx.shot(file);
  },
});

// Replaces the mocked IPC so the VOD library has rows (same approach as the e2e suite).
const vodLibrary = `(() => {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const base = { title: 'League replay', rankClaim: 'Challenger', region: 'KR', patch: '26.21', durationSec: 1620, moments: [], lane: 'mid' };
  const own = ['Faker', 'Chovy', undefined, 'Ruler', 'Showmaker', undefined, 'Peyz'].map((player, i) =>
    ({ ...base, champion: 103, enemy: i % 2 ? 238 : 157, videoId: 'vod-sample-' + i, player, uploaded: '2026-11-0' + (i + 1), title: 'Ahri vs ' + (i % 2 ? 'Zed' : 'Yasuo') }));
  window.__TAURI_INTERNALS__.invoke = (cmd, args, options) => cmd === 'get_all_vods' ? Promise.resolve(own)
    : cmd === 'get_champion_vods' ? Promise.resolve(args.championId === 103 ? own : [])
    : cmd === 'get_matchup_vods' ? Promise.resolve(args.championId === 103 && args.enemyChampionId === 238 ? own.filter(v => v.enemy === 238) : [])
    : invoke(cmd, args, options);
})()`;

const scrollMain = (ctx, to) => ctx.page.evaluate(`(() => { const m = [...document.querySelectorAll('.dashboard-main, .main-panel, .fa-draft-page, main')].find(el => el.scrollHeight > el.clientHeight + 20 && /auto|scroll/.test(getComputedStyle(el).overflowY)); if (m) m.scrollTop = ${to}; return !!m; })()`);

// Phone remote: the page talks to the PC over fetch and a WebSocket, both replaced in the page before it loads.
const REMOTE_ICONS = { 266: "Aatrox", 64: "LeeSin", 103: "Ahri", 222: "Jinx", 412: "Thresh", 122: "Darius", 238: "Zed", 81: "Ezreal", 89: "Leona", 86: "Garen", 54: "Malphite", 157: "Yasuo" };
const remoteScene = (file, status, game, after) => ({
  files: [file],
  async run(ctx) {
    await ctx.viewport(390, 844);
    const base = { state: "available", message: null, tailscaleInstalled: true, tailscaleRunning: true, leagueRunning: true, lcuConnected: true };
    const script = `(() => {
      const status = ${JSON.stringify({ ...base, ...status })}, game = ${JSON.stringify(game)};
      const champions = ${JSON.stringify(Object.entries(REMOTE_ICONS).map(([id, alias]) => ({ id: Number(id), name: alias.replace(/([a-z])([A-Z])/g, '$1 $2'), positions: ["top"] })))};
      const json = body => Promise.resolve(new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }));
      window.WebSocket = class { constructor() { setTimeout(() => { this.onopen?.(); this.onmessage?.({ data: JSON.stringify({ type: "status", status }) }); }, 30); } close() {} };
      const realFetch = window.fetch.bind(window);
      window.fetch = (url, init) => {
        const path = String(url);
        if (path.startsWith("/api/status")) return json(status);
        if (path.startsWith("/api/game")) return json(game);
        if (path.startsWith("/api/champions")) return json(champions);
        return realFetch(url, init);
      };
    })()`;
    const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: script });
    try {
      await ctx.go("/remote.html", ".remote-shell");
      await ctx.page.settle();
      if (after) await after(ctx);
      await ctx.shot(file);
    } finally { await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }); }
  },
});
const selectState = (extra = {}) => ({ gameId: 1, actionKind: "pick", selectedChampionId: null, prepickChampionId: null, canComplete: false, canPrepick: false, availableChampionIds: Object.keys(REMOTE_ICONS).map(Number), ...extra });

const matchTabs = ["Overview", "Scoreboard", "Loadout", "Stats", "Graphs"];
const settingsTabs = ["General", "Runes", "Overlay", "Remote", "About"];

export const scenes = [
  // ---- Dashboard and shell states ----
  fullPage("dashboard", "", ".match-row"),
  fullPage("dashboard-scrolled", "", ".match-row", ctx => scrollMain(ctx, 99999)),
  fullPage("dashboard-lp-graph-hover", "?lp=month", ".lp-graph svg", async ctx => {
    const box = await ctx.page.evaluate("(() => { const r = document.querySelector('.lp-graph svg').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
    await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...box });
    await ctx.page.text(".lp-graph-tip", "LP");
  }),
  fullPage("dashboard-update-available", "?update", ".update-pill"),
  fullPage("dashboard-stale", "?stale", ".podium-dot.is-off", async ctx => { await ctx.page.visible(".ui-notice.is-warn"); await ctx.page.text(".ui-notice.is-warn", "League offline."); }),
  fullPage("dashboard-loading", "?loading", '[aria-label="Loading today"]', async ctx => { await ctx.page.visible(".podium-rank-skeleton"); }),
  fullPage("dashboard-signed-out", "?disconnected", ".ui-empty"),
  fullPage("dashboard-no-games", "?empty", ".ui-dash-empty"),
  fullPage("dashboard-no-ranked-games", "?no-solo", ".match-row"),
  fullPage("dashboard-game-just-ended", "?ended", ".match-row .match-kda", async ctx => { await ctx.page.wait("document.querySelector('.match-row .match-kda')?.textContent.includes('7 / 2 / 9')"); await new Promise(r => setTimeout(r, 800)); await scrollMain(ctx, 480); }),
  fullPage("accounts-empty", "?empty-accounts", ".nav-group", async ctx => { await ctx.nav("Accounts"); await ctx.page.visible(".fa-accounts, .empty-state, .ui-empty"); }),

  // ---- Account picker and switching ----
  fullPage("account-picker", "", ".match-row", async ctx => { await ctx.page.click(".podium-switch"); await ctx.page.visible(".account-picker"); }),
  fullPage("account-switching", "?switching", ".nav-group"),

  // ---- Match detail ----
  {
    files: matchTabs.map(tab => `match-detail-${tab.toLowerCase()}`),
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row");
      await ctx.page.click(".match-champ");
      await ctx.page.visible(".md-page .md-comparison");
      for (const tab of matchTabs) {
        await ctx.page.click(".md-tabs button", tab);
        await ctx.page.wait(`document.querySelector('#md-tab-${tab}')?.getAttribute('aria-selected') === 'true'`);
        await scrollMain(ctx, 0);
        await ctx.shot(`match-detail-${tab.toLowerCase()}`);
      }
    },
  },

  // ---- Comps ----
  {
    files: ["comps-board", "comps-board-paged", "comps-detail", "comps-detail-full", "comps-vod-player", "comps-pools", "comps-answers", "comps-pro-meta"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row"); await ctx.nav("Comps");
      await ctx.page.visible(".cp-var");
      await ctx.shot("comps-board");
      await ctx.viewport(1280, 1800);
      await ctx.page.evaluate("document.querySelector('#cp-style-pick')?.scrollIntoView({ block: 'start' })");
      await ctx.page.settle();
      await ctx.shot("comps-board-paged");
      await ctx.viewport(1280, 820);
      await ctx.page.evaluate("document.querySelector('.dashboard-main')?.scrollTo({ top: 0 })");
      await ctx.page.evaluate("document.querySelector('.cp-var-open')?.click()");
      await ctx.page.visible(".cp-rail-hero");
      await ctx.shot("comps-detail");
      // Full height, to check the two detail columns stay balanced.
      await ctx.viewport(1280, 1800); await ctx.page.settle(); await ctx.shot("comps-detail-full"); await ctx.viewport(1280, 820);
      // A pro game's VOD opens on the VODs page in the full player; come back to Comps afterwards.
      await ctx.page.evaluate("document.querySelector('.cp-vod-btn')?.click()");
      await ctx.page.visible(".mv-player-view");
      await ctx.shot("comps-vod-player");
      await ctx.page.evaluate("document.querySelector('.mv-back')?.click()");
      await ctx.page.visible(".cp-rail-hero");
      await ctx.page.evaluate("document.querySelector('.cp-counters')?.scrollIntoView({ block: 'start' })");
      await ctx.page.settle();
      await ctx.shot("comps-pools");
      await ctx.page.evaluate("[...document.querySelectorAll('.cp-counters .ans-roles button')].find(b => b.textContent.includes('Mid'))?.click()");
      await ctx.page.settle();
      await ctx.shot("comps-answers");
      await ctx.page.evaluate("document.querySelector('.cp-head-back')?.click()");
      await ctx.page.visible(".cp-var");
      await ctx.page.evaluate("[...document.querySelectorAll('.cp-tabs-main button')].find(b => b.textContent.includes('Pro meta'))?.click()");
      await ctx.page.visible(".cp-meta-grid");
      await ctx.shot("comps-pro-meta");
    },
  },
  {
    files: ["comps-solo"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL + "?comps=solo", ".match-row"); await ctx.nav("Comps");
      await ctx.page.visible(".cp-var");
      await ctx.shot("comps-solo");
    },
  },
  // ---- Tier list ----
  sidebar("tier-list", "Tier list", ".cv-tier-table tbody tr"),
  {
    files: ["tier-list-champion-overview", "tier-list-duos", "tier-list-duos-wide"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row"); await ctx.nav("Tier list");
      await ctx.page.visible(".cv-tier-table tbody tr");
      await ctx.page.click(".cv-tier-champ", "Aatrox");
      await ctx.page.visible(".cv-detail .cv-build");
      await ctx.shot("tier-list-champion-overview");
      await ctx.page.click(".cv-back");
      await ctx.page.visible(".cv-tier-table tbody tr");
      await ctx.page.evaluate("document.querySelector('.cv-role-tabs button[aria-label=\"Bot\"]')?.click()");
      await ctx.page.visible(".cv-duos-toggle");
      await ctx.page.evaluate("document.querySelector('.cv-duos-toggle')?.click()");
      await ctx.page.visible(".fa-duo-table tbody tr");
      await ctx.shot("tier-list-duos");
      // The banner is fixed width, so a wide window is where the row layout can fall apart.
      await ctx.viewport(1680, 900); await ctx.shot("tier-list-duos-wide"); await ctx.viewport(1280, 820);
    },
  },

  // ---- Matchups ----
  sidebar("matchups-champion-grid", "Matchups", ".fa-matchup-empty"),
  {
    files: ["matchups-opponent-pick", "matchups-opponent-all", "matchups-build", "matchups-guide-empty"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL + "?matchup-roles", ".match-row"); await ctx.nav("Matchups");
      await ctx.page.visible(".fa-matchup-empty");
      await ctx.page.click(".fa-quick-pick");
      await ctx.page.visible(".fa-matchup-picks .cs-slot.is-empty");
      await ctx.shot("matchups-opponent-pick");
      await ctx.page.click(".fa-show-all");
      await ctx.page.visible('.fa-show-all[aria-pressed="true"]');
      await ctx.shot("matchups-opponent-all");
      await ctx.page.click(".fa-show-all");
      await ctx.page.click('.fa-champion-card[data-champion-id="103"]');
      await ctx.page.text('[aria-label="Matchup"]', "Ahri");
      await ctx.page.visible(".fa-build-section");
      await ctx.shot("matchups-build");
      await ctx.page.click('.mg-workspace-tabs button[role="tab"]', "Guide");
      await ctx.page.visible(".mg-guide-view");
      await ctx.shot("matchups-guide-empty");
    },
  },
  {
    files: ["matchups-guide-ahri-vs-zed", "matchups-build-ahri-vs-zed"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL + "?draft-guide", NAV);
      await ctx.nav("Draft");
      await ctx.page.click(".cs-matchup-guide > summary");
      await ctx.page.click(".cs-guide-footer button", "Open full guide");
      await ctx.page.text('.mg-workspace-tabs [aria-selected="true"]', "Guide");
      await ctx.page.visible(".mg-summary");
      await ctx.shot("matchups-guide-ahri-vs-zed");
      await ctx.page.click('.mg-workspace-tabs button[role="tab"]', "Build");
      await ctx.page.visible(".fa-build-section");
      await ctx.shot("matchups-build-ahri-vs-zed");
    },
  },

  // ---- VODs ----
  {
    files: ["vods-library"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row");
      await ctx.page.evaluate(vodLibrary);
      await ctx.nav("VODs");
      await ctx.page.visible(".mv-vod-row");
      await ctx.shot("vods-library");
    },
  },

  {
    files: ["menu-champions", "menu-rank"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row");
      await ctx.page.evaluate(vodLibrary);
      await ctx.nav("VODs");
      await ctx.page.visible(".mv-vod-row");
      for (const [text, file] of [["All champions", "menu-champions"], ["Rank", "menu-rank"]]) {
        await ctx.page.click("button.fa-picker, button[aria-haspopup]", text);
        await ctx.page.visible(".fa-picker-popover");
        await ctx.page.settle();
        await ctx.shot(file);
        await ctx.key("Escape", 27);
      }
    },
  },
  {
    files: ["menu-rune-tree"],
    async run(ctx) {
      await full(ctx); await ctx.go("/src/full-app/champ-select-preview.html?fixture=locked", ".fa-build-section .fa-rune-tree .fa-picker");
      await ctx.page.click(".fa-build-section .fa-rune-tree .fa-picker");
      await ctx.page.visible(".fa-tree-picker .fa-picker-option");
      await ctx.page.settle();
      await ctx.shot("menu-rune-tree");
    },
  },

  // ---- Patch notes ----
  sidebar("patch-notes", "Patch notes", ".pn-entry"),
  fullPage("patch-notes-scrolled", "", ".match-row", async ctx => { await ctx.nav("Patch notes"); await ctx.page.visible(".pn-entry"); await scrollMain(ctx, 900); }),
  {
    files: ["patch-notes-previous"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row"); await ctx.nav("Patch notes");
      await ctx.page.visible(".pn-entry");
      await ctx.page.click('.pn-patch-switch [aria-label="Patch 26.20, Previous"]');
      await ctx.page.text(".pn-patch-line h2", "Patch 26.20");
      await ctx.shot("patch-notes-previous");
    },
  },

  // ---- Draft: champion select and live game inside the full app ----
  fullPage("draft-empty", "?page=Champion%20select", ".fa-draft-empty"),
  fullPage("draft-champ-select-in-app", "?draft-guide", NAV, async ctx => { await ctx.nav("Draft"); await ctx.page.visible(".cs-matchup-guide"); }),
  fullPage("live-game", "?live=1", ".lg-team", ctx => ctx.page.wait("document.querySelectorAll('.lg-row').length === 10")),
  fullPage("live-game-scrolled", "?live=1", ".lg-team", async ctx => { await ctx.page.wait("document.querySelectorAll('.lg-row').length === 10"); await scrollMain(ctx, 99999); }),
  fullPage("live-game-pregame", "?live=1&live-stress&live-pregame", ".lg-row"),
  fullPage("live-game-long-names", "?live=1&live-stress", ".lg-row"),
  {
    files: ["draft-unsupported-mode", "live-game-unsupported-mode"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".nav-group");
      await ctx.page.evaluate("window.previewGamePhase('ChampSelect', false)");
      await ctx.page.text(".fa-draft-page", "Summoner's Rift");
      await ctx.shot("draft-unsupported-mode");
      await ctx.page.evaluate("window.previewGamePhase('GameStart', false)");
      await ctx.page.text(".ui-notice", "Summoner's Rift");
      await ctx.shot("live-game-unsupported-mode");
    },
  },

  // ---- Champion select fixtures (standalone draft preview) ----
  ...["planning", "hover", "locked", "locked-blind", "hidden-roles", "locked-guide"].map(fixture =>
    simple(`champ-select-${fixture}`, `${DRAFT}?fixture=${fixture}`, fixture === "planning" || fixture === "hidden-roles" ? ".cs-band" : fixture === "hover" ? ".cs-pick" : ".fa-build-section")),
  simple("champ-select-matchup-guide-open", `${DRAFT}?fixture=locked-guide`, ".cs-matchup-guide", full, ctx => ctx.page.click(".cs-matchup-guide > summary")),
  simple("champ-select-locked-record-only", `${DRAFT}?fixture=locked&record`, ".cs-guide-record-only"),

  // ---- Accounts and settings ----
  sidebar("accounts", "Accounts", ".fa-account-card"),
  {
    files: settingsTabs.map(tab => `settings-${tab.toLowerCase()}`),
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row"); await ctx.nav("Settings");
      await ctx.page.visible(".fa-settings-content");
      for (const tab of settingsTabs) {
        await ctx.page.click('.fa-settings-tabs [role="tab"]', tab);
        await ctx.page.wait(`document.querySelector('#settings-tab-${tab.toLowerCase()}')?.getAttribute('aria-selected') === 'true'`);
        await ctx.shot(`settings-${tab.toLowerCase()}`);
      }
    },
  },

  // ---- Command palette ----
  fullPage("palette-overview-league", "", ".match-row", async ctx => { await openSearch(ctx); await ctx.page.visible(".cp-cols"); }),
  {
    files: ["palette-overview-tft"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(`${FULL}?page=TFT%20Comps`, ".tft-list-open, .tft-card");
      await openSearch(ctx);
      await ctx.page.visible(".cp-cols");
      await ctx.shot("palette-overview-tft");
    },
  },
  fullPage("palette-no-results", "?page=Dashboard", ".match-row", async ctx => { await openSearch(ctx, "nothing-will-match"); await ctx.page.visible(".cp-row"); }),
  fullPage("palette-champion-search", "?page=Dashboard", ".match-row", async ctx => { await openSearch(ctx, "Ahri"); await ctx.page.text(".cp-row .cp-name", "Ahri"); }),
  fullPage("palette-player-search", "?page=Dashboard", ".match-row", async ctx => { await openSearch(ctx, "Player 1"); await ctx.page.visible(".cp-row .search-profile-icon"); }),
  {
    files: [
      "palette-league-matchup-picker", "palette-league-matchup-ahri-zed",
      "palette-league-build-ahri", "palette-league-cooldowns-zed",
      "palette-league-cooldowns-zed-r",
      "palette-900-league-matchup", "palette-900-league-build", "palette-900-league-cooldowns",
    ],
    async run(ctx) {
      const waitImgs = () => ctx.page.evaluate("Promise.race([Promise.all([...document.querySelectorAll('.cp-dialog img')].map(i => { if (!i.complete) i.loading = 'eager'; return i.complete ? null : new Promise(r => { i.onload = i.onerror = r; }); })), new Promise(r => setTimeout(r, 6000))])");
      await ctx.viewport(1280, 820);
      await ctx.go(`${FULL}?page=Dashboard`, ".match-row");
      await openSearch(ctx, "matchup");
      await ctx.page.visible(".cp-row");
      await ctx.key("Enter", 13);
      await ctx.page.visible(".cp-faces .cp-face");
      await waitImgs();
      await ctx.shot("palette-league-matchup-picker");
      await ctx.page.type(".cp-typed input", "ahri zed");
      await ctx.page.visible(".cp-vs-side img");
      await ctx.page.visible(".cp-tips li");
      await waitImgs();
      await ctx.shot("palette-league-matchup-ahri-zed");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-league-matchup");
      await ctx.viewport(1280, 820);
      await ctx.key("Escape", 27);
      await ctx.key("Escape", 27);
      await openSearch(ctx, "build ahri");
      await ctx.page.visible(".cp-build-items");
      await ctx.page.visible(".cp-build-splash img");
      await waitImgs();
      await ctx.shot("palette-league-build-ahri");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-league-build");
      await ctx.viewport(1280, 820);
      await ctx.key("Escape", 27);
      await ctx.key("Escape", 27);
      await openSearch(ctx, "cd zed");
      await ctx.page.visible(".cp-cdbig-btn strong");
      await waitImgs();
      await ctx.shot("palette-league-cooldowns-zed");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-league-cooldowns");
      await ctx.viewport(1280, 820);
      await ctx.page.type(".cp-typed input", " r");
      await ctx.page.visible(".cp-ranks");
      await waitImgs();
      await ctx.shot("palette-league-cooldowns-zed-r");
    },
  },
  {
    files: [
      "palette-tft-search-jax", "palette-tft-search-augment", "palette-tft-augment-sg", "palette-tft-augment-sgp",
      "palette-tft-shop", "palette-tft-xp", "palette-tft-pool", "palette-tft-damage",
      "palette-tft-recipes", "palette-tft-augment-loot",
    ],
    async run(ctx) {
      const tft = async (text, wait) => {
        await full(ctx);
        await ctx.go(`${FULL}?page=TFT%20Comps`, ".tft-list-open, .tft-card");
        await openSearch(ctx, text);
        await ctx.page.visible(wait);
      };
      await tft("jax", ".cp-row .cp-hex");
      await ctx.shot("palette-tft-search-jax");
      await tft("augment", ".cp-row");
      await ctx.page.text(".cp-row .cp-name", "Augment tier odds");
      await ctx.page.evaluate("[...document.querySelectorAll('.cp-row')].find(row => row.textContent.includes('Augment tier odds')).dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))");
      await ctx.shot("palette-tft-search-augment");
      await tft("aug", ".cp-row");
      await ctx.key("Tab", 9);
      await ctx.page.visible(".cp-aug");
      await ctx.page.type(".cp-typed input", "sg");
      await ctx.page.text(".cp-say", "4-2");
      await ctx.shot("palette-tft-augment-sg");
      await ctx.page.type(".cp-typed input", "p");
      await ctx.page.text(".cp-say", "Silver, Gold, Prismatic");
      await ctx.shot("palette-tft-augment-sgp");
      await tft("shop 4 8", ".cp-shop");
      await ctx.page.text(".cp-sh h2", "4-cost at level 8");
      await ctx.shot("palette-tft-shop");
      await tft("xp 5 8", ".cp-steps");
      await ctx.page.text(".cp-sh h2", "Level 5 to 8");
      await ctx.shot("palette-tft-xp");
      await tft("pool 4", ".cp-pips");
      await ctx.page.text(".cp-sh h2", "4-cost pool");
      await ctx.shot("palette-tft-pool");
      await tft("damage 4 3", ".pd-answer strong");
      await ctx.page.text(".pd-answer", "7 from stage 4 plus 3 from 3 units");
      await ctx.shot("palette-tft-damage");
      await tft("recipes bo v", ".cp-rec");
      await ctx.page.text(".cp-rec-made h2", "Titan's Resolve");
      await ctx.shot("palette-tft-recipes");
      await tft("augment loot", ".cp-row");
      await ctx.key("Enter", 13);
      await ctx.page.visible(".cp-loot");
      await ctx.shot("palette-tft-augment-loot");
    },
  },
  {
    files: ["palette-900-league", "palette-900-tft", "palette-900-augment", "palette-900-search"],
    async run(ctx) {
      await ctx.viewport(900, 700);
      await ctx.go(`${FULL}?page=Dashboard`, ".match-row");
      await openSearch(ctx);
      await ctx.page.visible(".cp-cols");
      await ctx.shot("palette-900-league");
      await ctx.viewport(1280, 820);
      await ctx.go(`${FULL}?page=TFT%20Comps`, ".tft-list-open, .tft-card");
      await openSearch(ctx);
      await ctx.page.visible(".cp-cols");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-tft");
      await ctx.key("Escape", 27);
      await ctx.viewport(1280, 820);
      await ctx.go(`${FULL}?page=TFT%20Comps`, ".tft-list-open, .tft-card");
      await openSearch(ctx, "aug");
      await ctx.page.visible(".cp-row");
      await ctx.key("Tab", 9);
      await ctx.page.type(".cp-typed input", "sg");
      await ctx.page.text(".cp-say", "4-2");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-augment");
      await ctx.key("Escape", 27);
      await ctx.viewport(1280, 820);
      await ctx.go(`${FULL}?page=TFT%20Comps`, ".tft-list-open, .tft-card");
      await openSearch(ctx, "jax");
      await ctx.page.visible(".cp-row .cp-hex");
      await ctx.viewport(900, 700);
      await ctx.shot("palette-900-search");
    },
  },
  fullPage("champion-page", "", ".match-row", async ctx => { await openSearch(ctx, "Ahri"); await ctx.page.visible(".cp-row .champion-icon"); await ctx.key("Enter", 13); await ctx.page.visible(".cv-hero h1"); await ctx.page.visible(".cv-detail .cv-build"); }),
  fullPage("player-profile", "", ".match-row", async ctx => {
    await openSearch(ctx, "Player 1#DEMO"); await ctx.page.visible(".cp-row .search-profile-icon"); await ctx.key("Enter", 13);
    await ctx.page.visible(".player-match-list .player-match");
  }),
  fullPage("player-profile-live", "?profile-live", ".match-row", async ctx => {
    await openSearch(ctx, "Player 1#DEMO"); await ctx.page.visible(".cp-row .search-profile-icon"); await ctx.key("Enter", 13);
    await ctx.page.visible(".player-match-list .player-match");
  }),
  fullPage("player-profile-no-record", "?profile-no-record", ".match-row", async ctx => {
    await openSearch(ctx, "Player 1#DEMO"); await ctx.page.visible(".cp-row .search-profile-icon"); await ctx.key("Enter", 13);
    await ctx.page.visible(".player-identity");
  }),

  // ---- TFT ----
  fullPage("tft-dashboard", "?page=TFT%20Dashboard", ".tft-match"),
  {
    files: ["tft-dashboard-history-medium", "tft-dashboard-history-wide"],
    async run(ctx) {
      await full(ctx);
      try {
        for (const [width, file] of [[1650, "tft-dashboard-history-medium"], [2050, "tft-dashboard-history-wide"]]) {
          await ctx.viewport(width, 1000);
          await ctx.go(FULL + "?page=TFT%20Dashboard", ".tft-match-others .tft-unit");
          await ctx.page.settle();
          const bad = await ctx.page.evaluate(`[...document.querySelectorAll('.tft-match-others')].filter(row => {
            const boxes = [...row.children].map(el => el.getBoundingClientRect());
            return row.scrollWidth > row.clientWidth || boxes.some((box, i) => i && box.left < boxes[i - 1].right);
          }).length`);
          if (bad) throw new Error(`${bad} boards overlap or are cut off at ${width}px`);
          await ctx.shot(file);
        }
      } finally { await ctx.viewport(1280, 820); }
    },
  },
  fullPage("tft-dashboard-scrolled", "?page=TFT%20Dashboard", ".tft-match", ctx => scrollMain(ctx, 99999)),
  fullPage("tft-dashboard-lobby-still-playing", "?page=TFT%20Dashboard&tft-dashboard=still-playing", ".tft-match", async ctx => {
    await ctx.page.click(".tft-match");
    await ctx.page.visible(".tft-lobby-row[data-still-playing]");
  }),
  fullPage("tft-dashboard-unavailable", "?page=TFT%20Dashboard&tft-dashboard=unavailable", ".ui-notice"),
  fullPage("tft-dashboard-stale-matches", "?page=TFT%20Dashboard&tft-dashboard=stale-matches", ".tft-match"),
  fullPage("tft-dashboard-augment-tip", "?page=TFT%20Dashboard", ".tft-match", async ctx => {
    await ctx.page.click(".tft-match");
    await ctx.page.visible(".tft-lobby-meta .tft-augs");
    await ctx.page.evaluate("document.querySelector('.tft-lobby-meta .tft-augs')?.scrollIntoView({ block: 'center' })");
    const { x, y } = await ctx.page.evaluate(`(() => { const r = document.querySelector('.tft-lobby-meta .tft-augs > *').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - 1, y });
    await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await ctx.page.visible(".tft-card-tip .tft-card-text");
  }),
  fullPage("tft-dashboard-match-open", "?page=TFT%20Dashboard", ".tft-match", async ctx => {
    await ctx.page.click(".tft-match");
    await ctx.page.visible(".tft-lobby-row");
    await ctx.page.evaluate("document.querySelector('.tft-match-entry')?.scrollIntoView({ block: 'start' })");
    await ctx.page.settle();
  }),
  fullPage("tft-player", "?page=TFT%20Dashboard", ".tft-match", async ctx => {
    await ctx.page.click(".tft-match");
    await ctx.page.visible(".tft-lobby-open");
    await ctx.page.click('.tft-lobby-open[aria-label="Open Player 1#DEMO"]');
    await ctx.page.text(".tft-dash-title h1", "Player 1#DEMO");
    await ctx.page.click(".tft-match");
    await ctx.page.visible('.tft-lobby-open[aria-label="Open Swapper Demo#EUW"]');
    const wrong = await ctx.page.evaluate(`[...document.querySelectorAll(".tft-lobby-who em, .tft-dash-tabs button, .tft-lobby-meta, .tft-match-replay")].map(el => el.textContent).filter(text => /You|Augments|Replay/.test(text)).join()`);
    if (wrong) throw new Error(`Player page shows own-account parts: ${wrong}`);
    await ctx.page.click('.tft-lobby-open[aria-label="Open Swapper Demo#EUW"]');
    await ctx.page.text(".tft-dash-title h1", "Teamfight Tactics");
    await ctx.page.click(".tft-match");
    await ctx.page.click('.tft-lobby-open[aria-label="Open Player 1#DEMO"]');
    await ctx.page.visible(".tft-dash-back");
    await ctx.page.visible(".tft-match");
    await ctx.page.evaluate("document.activeElement.blur()");
    await ctx.page.settle();
  }),
  fullPage("tft-dashboard-lp-hover", "?page=TFT%20Dashboard", ".tft-match", async ctx => {
    await hoverTftLpNode(7)(ctx);
    await ctx.page.text(".tft-dash-lp-more", "+1 more game");
  }),
  fullPage("tft-dashboard-lp-hover-right", "?page=TFT%20Dashboard", ".tft-match", ctx => hoverTftLpNode(19)(ctx)),
  ...[
    { file: "tft-dashboard-finish-mid", mode: "finish", waitMs: 1250, extraCheck: async ctx => {
      if (await ctx.page.evaluate("document.querySelector('.tft-finish-skip')?.textContent !== 'Skip'")) throw new Error("Finish has no Skip button");
      await ctx.key("Tab", 9);
      if (await ctx.page.evaluate("!document.activeElement?.closest('.tft-finish')")) throw new Error("Tab left the finish dialog");
    } },
    { file: "tft-dashboard-finish-landing", mode: "finish", waitExpression: "!!document.querySelector('.tft-finish[data-phase=\"result\"] .tft-finish-burst i')", extraCheck: ctx => ctx.page.evaluate("document.querySelectorAll('.tft-finish-burst i').forEach(i => i.getAnimations().forEach(a => { a.pause(); a.currentTime = 200; }))") },
    { file: "tft-dashboard-finish-lp", mode: "finish", waitExpression: "(() => { const root = document.querySelector('.tft-finish[data-phase=\"result\"]'); return !!root && document.querySelector('.tft-finish-total')?.textContent === '41LP' && document.querySelector('.tft-finish-lp-line')?.textContent === '+34 LPDiamond IV, 59 LP to Diamond III'; })()", settleAnims: true, extraCheck: async ctx => {
      if (await ctx.page.evaluate("document.querySelector('.tft-finish-skip')?.textContent !== 'Continue'")) throw new Error("Result finish has no Continue button");
      if (await ctx.page.evaluate("!document.activeElement?.closest('.tft-finish')")) throw new Error("Focus escaped the finish dialog");
      await ctx.page.evaluate("window.dispatchEvent(new Event('blur'))");
      await ctx.page.settle();
      if (await ctx.page.evaluate("!document.querySelector('.tft-finish[data-phase=\"result\"]')")) throw new Error("Switching windows closed the result");
    } },
    { file: "tft-dashboard-finish-change", mode: "finish-change", waitExpression: "(() => { const root = document.querySelector('.tft-finish[data-phase=\"result\"]'); return !!root && document.querySelector('.tft-finish-lp-line')?.textContent === '+34 LP'; })()", settleAnims: true, extraCheck: async ctx => {
      if (await ctx.page.evaluate("!!document.querySelector('.tft-finish-total, .tft-finish-progress')")) throw new Error("Total or bar shown without LP history proof");
    } },
    { file: "tft-dashboard-finish-no-lp", mode: "finish-no-lp", waitExpression: "!!document.querySelector('.tft-finish[data-phase=\"result\"] .tft-finish-me')", settleAnims: true, extraCheck: async ctx => {
      if (await ctx.page.evaluate("!!document.querySelector('.tft-finish-lp')")) throw new Error("LP shown without LP data");
    } },
    { file: "tft-dashboard-finish-double", mode: "finish-double", waitExpression: "(() => { const root = document.querySelector('.tft-finish[data-phase=\"result\"]'); return !!root && document.querySelector('.tft-finish-lp-line')?.textContent === '+18 LP'; })()", settleAnims: true, extraCheck: async ctx => {
      const check = await ctx.page.evaluate("({ rows: document.querySelectorAll('.tft-finish-row').length, labels: [...document.querySelectorAll('.tft-finish-name')].map(el => el.textContent) })");
      if (check.rows !== 8) throw new Error(`Double Up finish showed ${check.rows} rows instead of 8`);
      if (!check.labels.includes("You") || !check.labels.includes("Your partner")) throw new Error("Double Up missing You/Your partner labels");
      if (await ctx.page.evaluate("!!document.querySelector('.tft-finish-total, .tft-finish-progress')")) throw new Error("Double Up counted LP");
    } },
    { file: "tft-dashboard-finish-incomplete", mode: "finish-incomplete", waitExpression: "!!document.querySelector('.tft-finish[data-phase=\"result\"] .tft-finish-me')", settleAnims: true, extraCheck: async ctx => {
      const check = await ctx.page.evaluate("({ rows: document.querySelectorAll('.tft-finish-row').length, names: [...document.querySelectorAll('.tft-finish-name')].map(el => el.textContent), myUnits: document.querySelectorAll('.tft-finish-my-board .tft-unit').length, hasLp: !!document.querySelector('.tft-finish-lp'), hasDur: document.querySelector('.tft-finish-kicker')?.textContent.includes(':') })");
      if (check.rows !== 5) throw new Error(`Incomplete lobby showed ${check.rows} rows instead of 5`);
      if (!check.names.includes("Player 1")) throw new Error("Nameless player should read Player 1");
      if (check.myUnits !== 4) throw new Error(`Expected 4 fallback units, got ${check.myUnits}`);
      if (check.hasLp || check.hasDur) throw new Error("Incomplete finish showed missing LP or duration");
    } },
    { file: "tft-dashboard-finish-reduced", mode: "finish", reduced: true, waitExpression: "!!document.querySelector('.tft-finish[data-phase=\"result\"][data-reduced] .tft-finish-lobby') && !!document.querySelector('.tft-finish-me')", extraCheck: async ctx => {
      if (await ctx.page.evaluate("!!document.querySelector('.tft-finish-burst')")) throw new Error("Reduced motion showed burst");
      if (await ctx.page.evaluate("document.querySelectorAll('.tft-finish-row').length !== 8")) throw new Error("Reduced motion hid lobby rows");
    } },
    { file: "tft-dashboard-finish-worst-1100", mode: "finish-worst", size: [1100, 700], waitExpression: "(() => { const root = document.querySelector('.tft-finish[data-phase=\"result\"]'); return !!root && document.querySelector('.tft-finish-total')?.textContent === '41LP'; })()", settleAnims: true, extraCheck: async ctx => {
      const counts = await ctx.page.evaluate("({ rows: document.querySelectorAll('.tft-finish-row').length, rowUnits: Math.min(...[...document.querySelectorAll('.tft-finish-row-units')].map(el => el.querySelectorAll('.tft-unit').length)), myUnits: document.querySelectorAll('.tft-finish-my-board .tft-unit').length, myItems: Math.min(...[...document.querySelectorAll('.tft-finish-my-board .tft-unit')].map(el => el.querySelectorAll('.tft-unit-items .tft-art').length)) })");
      if (counts.rows !== 8 || counts.rowUnits !== 13 || counts.myUnits !== 13 || counts.myItems !== 3) throw new Error(`Worst case counts mismatch: ${JSON.stringify(counts)}`);
    } },
    { file: "tft-dashboard-finish-wide", mode: "finish", size: [1500, 950], waitExpression: "(() => { const root = document.querySelector('.tft-finish[data-phase=\"result\"]'); return !!root && document.querySelector('.tft-finish-total')?.textContent === '41LP'; })()", settleAnims: true },
    { file: "tft-dashboard-finish-still-playing", mode: "finish-still-playing", waitExpression: "!!document.querySelector('.tft-finish[data-phase=\"result\"] .tft-finish-live-tag')", settleAnims: true, extraCheck: async ctx => {
      const tags = await ctx.page.evaluate("[...document.querySelectorAll('.tft-finish-live-tag')].map(el => el.textContent)");
      if (tags.length !== 2 || tags.some(t => t !== "Alive when you left")) throw new Error(`Expected 2 Alive when you left rows in finish, got ${JSON.stringify(tags)}`);
    } },
  ].map(({ file, mode, size = [1280, 820], waitMs, waitExpression, reduced, settleAnims, extraCheck }) => ({
    files: [file],
    async run(ctx) {
      await ctx.viewport(size[0], size[1]);
      if (reduced) await ctx.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: 'localStorage.setItem("swapper.tft.finish.a", JSON.stringify({ id: 9000, at: 0 }));',
      });
      try {
        await ctx.go(`${FULL}?page=TFT%20Dashboard&tft-dashboard=${mode}`, ".tft-match");
        // Cache every portrait first so the screenshot capture cannot outlast the finish.
        const cache = expression => ctx.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, 15_000);
        await cache(`Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))])`);
        await cache(`(() => { for (const i of document.images) if (!i.complete) i.loading = "eager"; return Promise.race([Promise.all([...document.images].map(i => i.complete || new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 6000))]); })()`);
        await ctx.page.evaluate('localStorage.setItem("swapper.tft.finish.a", JSON.stringify({ id: 0, at: 0 })); document.querySelector(".tft-dash-refresh").click()');
        await ctx.page.visible(".tft-finish");
        if (waitMs != null) await new Promise(resolve => setTimeout(resolve, waitMs));
        else await ctx.page.wait(waitExpression);
        if (settleAnims) {
          // Let the landing burst clear naturally before freezing settled state.
          await new Promise(resolve => setTimeout(resolve, 1100));
          await ctx.page.evaluate("document.querySelectorAll('.tft-finish *').forEach(el => el.getAnimations().forEach(a => { try { a.finish(); } catch {} }))");
          await ctx.page.settle();
        }
        if (extraCheck) await extraCheck(ctx);
        const issues = await ctx.page.evaluate(`(() => {
          const root = document.querySelector(".tft-finish");
          if (!root) return ["missing .tft-finish"];
          const rr = root.getBoundingClientRect();
          const out = [];
          const overlaps = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
          const inside = (r, outer, tol = 1.5) => r.left >= outer.left - tol && r.right <= outer.right + tol && r.top >= outer.top - tol && r.bottom <= outer.bottom + tol;
          if (root.scrollHeight > root.clientHeight + 1) out.push("vertical overflow " + root.scrollHeight + ">" + root.clientHeight);
          if (root.scrollWidth > root.clientWidth + 1) out.push("horizontal overflow " + root.scrollWidth + ">" + root.clientWidth);
          const rows = [...root.querySelectorAll(".tft-finish-row")];
          const rowRects = rows.map(el => el.getBoundingClientRect());
          for (let i = 0; i < rowRects.length; i += 1) {
            if (!inside(rowRects[i], rr)) out.push("row " + i + " outside finish");
            for (let j = i + 1; j < rowRects.length; j += 1) {
              if (overlaps(rowRects[i], rowRects[j])) out.push("row " + i + " overlaps row " + j);
            }
            const who = rows[i].querySelector(".tft-finish-row-who");
            const hp = rows[i].querySelector(".tft-finish-hp");
            if (who && hp && Number(getComputedStyle(hp).opacity) > 0.5 && overlaps(who.getBoundingClientRect(), hp.getBoundingClientRect())) {
              out.push("row " + i + " name overlaps hp");
            }
            const name = rows[i].querySelector(".tft-finish-name");
            if (name && name.scrollWidth > name.clientWidth + 2) out.push("row " + i + " name clipped: " + name.textContent);
            for (const unit of rows[i].querySelectorAll(".tft-unit")) {
              const ur = unit.getBoundingClientRect();
              if (!inside(ur, rowRects[i], 3) || !inside(ur, rr)) out.push("row " + i + " unit clipped");
            }
          }
          const foot = root.querySelector(".tft-finish-foot")?.getBoundingClientRect();
          const lobby = root.querySelector(".tft-finish-lobby")?.getBoundingClientRect();
          const me = root.querySelector(".tft-finish-me")?.getBoundingClientRect();
          if (me && !inside(me, rr, 4)) out.push("right column outside finish");
          if (foot && lobby && overlaps(foot, lobby)) out.push("footer overlaps lobby");
          if (foot && me && overlaps(foot, me)) out.push("footer overlaps right column");
          for (const unit of root.querySelectorAll(".tft-finish-my-board .tft-unit")) {
            if (!inside(unit.getBoundingClientRect(), rr, 2)) out.push("my board unit clipped");
          }
          for (const el of root.querySelectorAll("*")) {
            if (el.closest(".tft-finish-sr, .tft-finish-burst, .tft-finish-backdrop")) continue;
            if (!el.getClientRects().length) continue;
            if (!Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) continue;
            const fs = parseFloat(getComputedStyle(el).fontSize);
            if (fs < 12) out.push("small text (" + fs + "px): " + el.textContent.trim().slice(0, 24));
            if (!inside(el.getBoundingClientRect(), rr, 2)) out.push("text outside finish: " + el.textContent.trim().slice(0, 24));
          }
          for (const img of root.querySelectorAll("img")) {
            if (img.complete && img.naturalWidth === 0) out.push("broken image: " + img.src);
          }
          return [...new Set(out)];
        })()`);
        if (issues.length) throw new Error(`${file}: ${issues.join("; ")}`);
        await ctx.shot(file);
      } finally {
        if (reduced) await ctx.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] }).catch(() => {});
        await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await ctx.page.evaluate('localStorage.removeItem("swapper.tft.finish.a")').catch(() => {});
      }
    },
  })),
  // ---- TFT Post-game recap ----
  ...(() => {
    const recapAudit = `(() => {
      const root = document.querySelector(".tft-recap-dialog, .tft-finish[data-recap]");
      if (!root) return ["missing recap root"];
      const rr = root.getBoundingClientRect();
      const out = [];
      const overlaps = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
      const inside = (r, outer, tol = 2) => r.left >= outer.left - tol && r.right <= outer.right + tol && r.top >= outer.top - tol && r.bottom <= outer.bottom + tol;
      if (root.scrollHeight > root.clientHeight + 1) out.push("vertical overflow " + root.scrollHeight + ">" + root.clientHeight);
      if (root.scrollWidth > root.clientWidth + 1) out.push("horizontal overflow " + root.scrollWidth + ">" + root.clientWidth);
      const top = root.querySelector(".tft-recap-top")?.getBoundingClientRect();
      const bar = root.querySelector(".tft-recap-bar")?.getBoundingClientRect();
      const main = root.querySelector(".tft-recap-main")?.getBoundingClientRect();
      if (top && main && overlaps(top, main)) out.push("top bar overlaps main");
      if (bar && main && overlaps(bar, main)) out.push("bottom bar overlaps main");
      const fan = root.querySelector(".tft-recap-board-fan");
      if (fan && !inside(fan.getBoundingClientRect(), rr, 4)) out.push("board fan clipped outside recap");
      for (const hex of root.querySelectorAll(".tft-recap-big-hex")) {
        if (!inside(hex.getBoundingClientRect(), rr, 4)) out.push("inspector hex clipped outside recap");
      }
      for (const el of root.querySelectorAll("*")) {
        if (el.closest(".tft-finish-sr, .tft-finish-backdrop")) continue;
        if (!el.getClientRects().length) continue;
        if (!Array.from(el.childNodes).some(n => n.nodeType === 3 && n.textContent.trim())) continue;
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 12) out.push("small text (" + fs + "px): " + el.textContent.trim().slice(0, 24));
        if (!inside(el.getBoundingClientRect(), rr, 3)) out.push("text outside recap: " + el.textContent.trim().slice(0, 24));
      }
      for (const img of root.querySelectorAll("img")) {
        if (img.complete && img.naturalWidth === 0) out.push("broken image: " + img.src);
      }
      return [...new Set(out)];
    })()`;
    const settleRecap = async ctx => {
      await new Promise(resolve => setTimeout(resolve, 480));
      await ctx.page.evaluate("document.querySelectorAll('.tft-recap-shell *, .tft-finish *').forEach(el => el.getAnimations().forEach(a => { try { a.finish(); } catch {} }))");
      await ctx.page.settle();
    };
    // The replay plays by itself: jump to its last shop.
    const finishRolls = async ctx => {
      await ctx.page.evaluate('document.querySelector(".tft-roll-col:last-child").click()');
      await ctx.page.visible(".tft-roll[data-done]");
    };
    const cacheImgs = async ctx => {
      const cache = expression => ctx.cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, 15_000);
      await cache(`Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))])`);
      await cache(`(() => { for (const i of document.images) if (!i.complete) i.loading = "eager"; return Promise.race([Promise.all([...document.images].map(i => i.complete || new Promise(r => { i.onload = i.onerror = r; }))), new Promise(r => setTimeout(r, 5000))]); })()`);
    };
    const openFromHistory = async (ctx, mode, size = [1280, 820], reduced = false, steps) => {
      await ctx.viewport(size[0], size[1]);
      if (reduced) await ctx.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
      try {
        await ctx.go(`${FULL}?page=TFT%20Dashboard&tft-dashboard=${mode}`, ".tft-match");
        await ctx.page.click(".tft-match");
        await ctx.page.visible(".tft-recap-open");
        await ctx.page.click(".tft-recap-open");
        await ctx.page.visible(".tft-recap-shell");
        if (steps) await steps(ctx);
        await cacheImgs(ctx);
        await settleRecap(ctx);
        const issues = await ctx.page.evaluate(recapAudit);
        if (issues.length) throw new Error(issues.join("; "));
      } catch (err) {
        if (reduced) await ctx.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] }).catch(() => {});
        throw err;
      }
    };
    const cleanupReduced = async (ctx, reduced) => {
      if (reduced) await ctx.cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] }).catch(() => {});
    };
    return [
      {
        files: ["tft-recap-entry"],
        async run(ctx) {
          await full(ctx);
          const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
            source: 'localStorage.setItem("swapper.tft.finish.a", JSON.stringify({ id: 9000, at: 0 }));',
          });
          try {
            await ctx.go(`${FULL}?page=TFT%20Dashboard&tft-dashboard=recap-entry`, ".tft-match");
            await ctx.page.evaluate('localStorage.setItem("swapper.tft.finish.a", JSON.stringify({ id: 0, at: 0 })); document.querySelector(".tft-dash-refresh").click()');
            await ctx.page.visible(".tft-finish");
            await ctx.page.wait('!!document.querySelector(".tft-finish[data-phase=\\"result\\"] .tft-finish-recap-btn")');
            await new Promise(resolve => setTimeout(resolve, 1100));
            await cacheImgs(ctx);
            await ctx.page.evaluate("document.querySelectorAll('.tft-finish *').forEach(el => el.getAnimations().forEach(a => { try { a.finish(); } catch {} }))");
            await ctx.page.settle();
            await ctx.shot("tft-recap-entry");
          } finally {
            await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
            await ctx.page.evaluate('localStorage.removeItem("swapper.tft.finish.a")').catch(() => {});
          }
        },
      },
      {
        files: ["tft-recap-gold", "tft-recap-result", "tft-recap-gold-detail", "tft-recap-rank", "tft-recap-rank-detail"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-gold");
          await ctx.page.wait('document.querySelector(".tft-recap-finding h2")?.textContent.includes("gold rolled")');
          await ctx.shot("tft-recap-gold");

          await ctx.page.click(".tft-recap-chapter-tab", "Result");
          await ctx.page.wait('document.querySelector(".tft-recap-shell")?.dataset.chapter === "result"');
          await settleRecap(ctx);
          const ri = await ctx.page.evaluate(recapAudit); if (ri.length) throw new Error("tft-recap-result: " + ri.join("; "));
          await ctx.shot("tft-recap-result");

          await ctx.page.click(".tft-recap-chapter-tab", "Gold");
          await ctx.page.wait('document.querySelector(".tft-recap-shell")?.dataset.chapter === "gold"');
          await ctx.page.click(".tft-recap-primary");
          await ctx.page.visible(".tft-recap-gold-detail");
          await finishRolls(ctx);
          await cacheImgs(ctx);
          await settleRecap(ctx);
          const gdi = await ctx.page.evaluate(recapAudit); if (gdi.length) throw new Error("tft-recap-gold-detail: " + gdi.join("; "));
          await ctx.shot("tft-recap-gold-detail");

          await ctx.page.click(".tft-recap-chapter-tab", "Diamond+ boards");
          await ctx.page.wait('document.querySelector(".tft-recap-finding h2")?.textContent.includes("average")');
          await settleRecap(ctx);
          const rki = await ctx.page.evaluate(recapAudit); if (rki.length) throw new Error("tft-recap-rank: " + rki.join("; "));
          await ctx.shot("tft-recap-rank");

          await ctx.page.click(".tft-recap-primary");
          await ctx.page.visible(".tft-recap-board-inspector");
          await ctx.page.wait('!!document.querySelector(".tft-recap-stat-row")');
          await cacheImgs(ctx);
          await settleRecap(ctx);
          const rdi = await ctx.page.evaluate(recapAudit); if (rdi.length) throw new Error("tft-recap-rank-detail: " + rdi.join("; "));
          await ctx.shot("tft-recap-rank-detail");
        },
      },
      {
        files: ["tft-recap-shop", "tft-recap-shop-detail"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-unlucky");
          await ctx.page.wait('document.querySelector(".tft-recap-finding h2")?.textContent.includes("Unlucky")');
          await ctx.shot("tft-recap-shop");

          await ctx.page.click(".tft-recap-cta button", "See the shop odds");
          await ctx.page.visible(".tft-recap-shop-detail");
          await cacheImgs(ctx);
          await settleRecap(ctx);
          const sdi = await ctx.page.evaluate(recapAudit); if (sdi.length) throw new Error("tft-recap-shop-detail: " + sdi.join("; "));
          await ctx.shot("tft-recap-shop-detail");

          await ctx.page.click(".tft-recap-shell button", "Back to shop luck");
          await ctx.page.click(".tft-recap-cta button", "Watch the 4-2 rolldown");
          await ctx.page.visible(".tft-roll:not([data-done])");
          await ctx.page.visible(".tft-roll-col:nth-child(3)[aria-current]");
        },
      },
      {
        files: ["tft-recap-shops-25"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-shops25", [1280, 820], false, async c => {
            await c.page.click(".tft-recap-chapter-tab", "Gold");
            await c.page.click(".tft-recap-primary");
            await c.page.wait('document.querySelectorAll(".tft-roll-col").length === 25');
            await finishRolls(c);
          });
          await ctx.shot("tft-recap-shops-25");
        },
      },
      {
        files: ["tft-recap-untracked"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-untracked");
          await ctx.page.visible(".tft-recap-untracked");
          await ctx.shot("tft-recap-untracked");
        },
      },
      {
        files: ["tft-recap-double"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-double");
          const hasRank = await ctx.page.evaluate('[...document.querySelectorAll(".tft-recap-chapter-tab")].some(el => el.textContent.includes("boards"))');
          if (hasRank) throw new Error("Double Up recap should not show rank chapter");
          await ctx.shot("tft-recap-double");
        },
      },
      {
        files: ["tft-recap-1100", "tft-recap-1100-rolldown"],
        async run(ctx) {
          await openFromHistory(ctx, "recap-gold", [1100, 700]);
          await ctx.shot("tft-recap-1100");
          await ctx.page.click(".tft-recap-primary");
          await finishRolls(ctx);
          await cacheImgs(ctx);
          await settleRecap(ctx);
          const issues = await ctx.page.evaluate(recapAudit); if (issues.length) throw new Error("tft-recap-1100-rolldown: " + issues.join("; "));
          await ctx.shot("tft-recap-1100-rolldown");
        },
      },
      {
        files: ["tft-recap-reroll", "tft-recap-reroll-stars", "tft-recap-reroll-after", "tft-recap-reroll-shop"],
        async run(ctx) {
          const pick = async (round, file) => {
            await ctx.page.click(`.tft-recap-hex-stop[aria-label^="${round},"]`);
            if (file !== "tft-recap-reroll-shop") await finishRolls(ctx);
            await cacheImgs(ctx);
            await settleRecap(ctx);
            const issues = await ctx.page.evaluate(recapAudit); if (issues.length) throw new Error(`${file}: ${issues.join("; ")}`);
            await ctx.shot(file);
          };
          await openFromHistory(ctx, "recap-reroll", [1100, 700]);
          await ctx.page.click(".tft-recap-chapter-tab:nth-child(2)");
          await settleRecap(ctx);
          await ctx.shot("tft-recap-reroll");
          await ctx.page.click(".tft-recap-primary");
          await ctx.page.click('.tft-recap-stage-tab:nth-child(3)');
          await pick("4-3", "tft-recap-reroll-stars");
          await pick("4-6", "tft-recap-reroll-after");
          await pick("4-5", "tft-recap-reroll-shop");
        },
      },
      {
        files: ["tft-recap-reduced"],
        async run(ctx) {
          try {
            await openFromHistory(ctx, "recap-gold", [1280, 820], true);
            await ctx.shot("tft-recap-reduced");
          } finally {
            await cleanupReduced(ctx, true);
          }
        },
      },
    ];
  })(),
  fullPage("tft-comps", "?page=TFT%20Comps", ".tft-list-row"),
  {
    files: ["tft-comps-item-start"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
      await ctx.page.click(".tft-itemstart");
      await ctx.page.visible(".tft-itemstart-pop .tft-finder-families");
      await ctx.shot("tft-comps-item-start");
    },
  },
  {
    files: ["tft-comps-held"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
      await ctx.page.click(".tft-itemstart");
      await ctx.page.visible(".tft-itemstart-pop .tft-finder-families");
      await ctx.page.click('.tft-itemstart-pop button[aria-label="Add Tear of the Goddess"]');
      await ctx.page.click('.tft-itemstart-pop button[aria-label="Completed"]');
      await ctx.page.visible('.tft-itemstart-pop button[aria-label="Add Infinity Edge"]');
      await ctx.page.click('.tft-itemstart-pop button[aria-label="Add Infinity Edge"]');
      await ctx.page.visible(".tft-itemstart-held-item");
      await ctx.page.click(".tft-itemstart");
      await ctx.page.visible(".tft-finder-summary");
      await ctx.shot("tft-comps-held");
    },
  },
  {
    files: ["tft-comps-no-tiers"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
      await ctx.page.click(".tft-source-chip", "Experimental");
      await ctx.page.wait('Array.from(document.querySelectorAll(".tft-source-chip")).some(e => e.getAttribute("aria-pressed") === "true" && e.textContent.includes("Experimental"))', "Experimental source");
      await ctx.page.visible(".tft-list:not([data-tier]) .tft-list-row");
      await ctx.shot("tft-comps-no-tiers");
      await ctx.page.evaluate('localStorage.removeItem("swapper.tft.source")');
    },
  },
  {
    files: ["tft-comps-wide"],
    async run(ctx) {
      await ctx.viewport(1900, 1000);
      try {
        await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
        const wrapped = await ctx.page.evaluate("[...document.querySelectorAll('.tft-list-rest-cell')].filter(cell => new Set([...cell.querySelectorAll('.tft-list-hex')].map(el => Math.round(el.getBoundingClientRect().top))).size > 1).length");
        if (wrapped) throw new Error(`${wrapped} boards wrap in a wide window`);
        await ctx.shot("tft-comps-wide");
      } finally { await ctx.viewport(1280, 820); }
    },
  },
  {
    files: ["tft-comps-narrow"],
    async run(ctx) {
      await ctx.viewport(1100, 700);
      await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
      const wrapped = await ctx.page.evaluate("[...document.querySelectorAll('.tft-list-rest-cell, .tft-list-traits-cell')].filter(cell => new Set([...cell.querySelectorAll('.tft-list-hex, .tft-trait')].map(el => Math.round(el.getBoundingClientRect().top))).size > 1).length");
      if (wrapped) throw new Error(`${wrapped} boards or trait rows wrap beside the tier rail`);
      await ctx.shot("tft-comps-narrow");
      await ctx.viewport(1280, 820);
    },
  },
  {
    files: ["tft-comps-cards", "tft-comps-cards-hover"],
    async run(ctx) {
      await full(ctx);
      const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: 'localStorage.setItem("swapper.tft.view", "cards");',
      });
      try {
        await ctx.go(FULL + "?page=TFT%20Comps", ".tft-card");
        await ctx.shot("tft-comps-cards");
        const point = await ctx.page.evaluate(`(() => {
          const card = document.querySelector('.tft-card:has(.tft-card-stage[data-covered="true"])') ?? document.querySelector(".tft-card");
          const r = card?.getBoundingClientRect();
          return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
        })()`);
        if (!point) throw new Error("TFT comp card not found");
        await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        await ctx.page.wait('getComputedStyle(document.querySelector(\'.tft-card:has(.tft-card-stage[data-covered="true"]) .tft-board\') ?? document.querySelector(".tft-card .tft-board")).opacity === "1"', "hovered card board");
        await ctx.shot("tft-comps-cards-hover");
      } finally {
        await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await ctx.page.evaluate('localStorage.removeItem("swapper.tft.view")');
      }
    },
  },
  {
    files: ["tft-comps-strip", "tft-comps-strip-open", "tft-comps-strip-variant"],
    async run(ctx) {
      await full(ctx);
      const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: 'localStorage.setItem("swapper.tft.view", "strip");',
      });
      try {
        await ctx.go(FULL + "?page=TFT%20Comps", ".tft-strip-family .tft-guide-row");
        await ctx.shot("tft-comps-strip");
        await ctx.page.click(".tft-strip-family .tft-guide-row");
        await ctx.page.visible(".tft-strip-family[data-open] .tft-preview-board");
        await ctx.shot("tft-comps-strip-open");
        await ctx.page.click('.tft-strip-family[data-open] [role="tab"]:nth-child(2)');
        await ctx.page.visible('.tft-strip-family[data-open] [role="tab"]:nth-child(2)[aria-selected="true"]');
        await ctx.shot("tft-comps-strip-variant");
      } finally {
        await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await ctx.page.evaluate('localStorage.removeItem("swapper.tft.view")');
      }
    },
  },
  fullPage("tft-comp-detail", "?page=TFT%20Comps", ".tft-list-row", async ctx => {
    await ctx.page.click(".tft-list-open");
    await ctx.page.visible(".tft-detail .tft-board-open");
    if (!await ctx.page.evaluate(`(() => {
      const row = document.querySelector(".tft-carry-build");
      const labels = row ? [...row.querySelectorAll(".tft-carry-build-group > small")].map(el => el.textContent) : [];
      return labels.join("|") === "Main|Alt" && !document.querySelector(".tft-carry-seg");
    })()`)) throw new Error("Carry builds should show Main and Alt together");
    if (!await ctx.page.evaluate(`(() => {
      const panel = document.querySelector(".tft-aug-panel");
      return !!panel && !panel.querySelector(".tft-aug-rarity")
        && panel.querySelectorAll(".tft-aug-row").length === 10
        && panel.querySelector(".tft-aug-all")?.textContent === "See all 11";
    })()`)) throw new Error("Augment panel should show 10 ranked rows without tier headings");
  }),
  {
    files: ["tft-sources-hover", "tft-sources-wide", "tft-augment-sources-wide"],
    async run(ctx) {
      const oneRow = async (row, named) => {
        const seen = await ctx.page.evaluate(`(() => { const row = document.querySelector('${row}'); return { height: row.offsetHeight, overflow: row.scrollWidth > row.clientWidth, width: row.clientWidth, parts: [...row.children].map(el => Math.round(el.getBoundingClientRect().width)).join(), named: !!row.querySelector('.tft-source-chip span').offsetWidth }; })()`);
        if (seen.height > 40 || seen.overflow || seen.named !== named) throw new Error(`${row}: ${JSON.stringify(seen)}`);
      };
      await full(ctx);
      try {
        await ctx.go(FULL + "?page=TFT%20Comps", ".tft-list-row");
        for (const width of [1280, 1100]) { await ctx.viewport(width, 820); await ctx.page.settle(); await oneRow(".tft-comps-toolbar-row", false); }
        await ctx.viewport(1280, 820);
        const point = await ctx.page.evaluate("(() => { const r = document.querySelector('.tft-source-chip[aria-label=MetaTFT]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()");
        await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        await ctx.page.text(".ui-tooltip", "MetaTFT");
        await ctx.page.settle();
        await ctx.shot("tft-sources-hover");
        for (const width of [1740, 1920]) { await ctx.viewport(width, 1000); await ctx.page.settle(); await oneRow(".tft-comps-toolbar-row", true); }
        await ctx.shot("tft-sources-wide");
        await ctx.go(FULL + "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list", ".tool-aug");
        await oneRow(".tool-aug-bar", true);
        await ctx.shot("tft-augment-sources-wide");
        await ctx.viewport(1280, 820);
        await ctx.page.settle();
        await oneRow(".tool-aug-bar", false);
      } finally { await ctx.viewport(1280, 820); }
    },
  },
  fullPage("tft-comps-offline", "?page=TFT%20Comps&tft-state=offline", ".tft-comps .ui-notice"),
  {
    files: ["tft-explorer-flickerblades-any", "tft-explorer-flickerblades-stars", "tft-explorer-flickerblades-count", "tft-explorer-placement-suggestions", "tft-explorer-typed-exclusion"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Stats%20explorer", ".xp-start");
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "flickerblades");
      await ctx.page.click(".xp-suggestions [role=option]", "Flickerblades");
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "kayle");
      await ctx.page.click(".xp-suggestions [role=option]");
      await ctx.page.visible('.xp-loadout .xp-pip.is-any[aria-pressed="true"]');
      await ctx.page.visible(".xp-slot.is-filled");
      await ctx.shot("tft-explorer-flickerblades-any");
      await ctx.page.click('.xp-pip[aria-label="2-star"]');
      await ctx.page.click('.xp-pip[aria-label="2-star"]');
      await ctx.page.visible('.xp-pip[aria-label="2-star or more"][aria-pressed="true"]');
      await ctx.shot("tft-explorer-flickerblades-stars");
      await ctx.page.click(".xp-count");
      await ctx.page.visible(".xp-count-menu");
      await ctx.page.settle();
      await ctx.shot("tft-explorer-flickerblades-count");
      await ctx.key("Escape", 27);
      await ctx.page.click(".xp-head-button", "Reset");
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "flickerblades");
      await ctx.page.click(".xp-suggestions [role=option]", "Flickerblades");
      await ctx.page.type('input[aria-label="Add exclusion"]', "kayle 2+ 3 items");
      await ctx.page.text(".xp-suggestions [role=option]", "2+ star, 3 items");
      await ctx.shot("tft-explorer-typed-exclusion");
      await ctx.key("Enter", 13);
      await ctx.page.visible('.xp-exclusions-list .xp-pip[aria-label="2-star or more"][aria-pressed="true"]');
      await ctx.page.text(".xp-exclusions-list .xp-count", "3");
      await ctx.page.click(".xp-head-button", "Reset");
      await ctx.page.click('.xp-start button[aria-label="Kayle"]');
      await ctx.page.visible(".xp-finish-col");
      await ctx.page.visible(".xp-suggest");
      await ctx.shot("tft-explorer-placement-suggestions");
    },
  },
  {
    files: ["tft-explorer-item-menu", "tft-explorer-swap-menu"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Stats%20explorer", ".xp-start");
      await ctx.page.click('.xp-start button[aria-label="Kayle"]');
      await ctx.page.visible(".xp-answer:not([aria-busy]) .xp-table tbody tr");
      await ctx.page.click(".xp-slot");
      await ctx.page.visible(".xp-items .xp-grid b");
      await ctx.page.settle();
      const games = await ctx.page.evaluate("[...document.querySelectorAll('.xp-items section:first-child button')].map(b => Number(/([\\d,]+) games/.exec(b.ariaLabel)?.[1].replaceAll(',', '') ?? 0))");
      if (!games[0] || games.some((n, i) => n > games[i - 1])) throw new Error("Items are not sorted by games: " + games);
      await ctx.shot("tft-explorer-item-menu");
      await ctx.key("Escape", 27);
      await ctx.page.click(".xp-swap");
      await ctx.page.visible(".xp-swap-popover .fa-picker-option");
      await ctx.page.settle();
      await ctx.shot("tft-explorer-swap-menu");
    },
  },
  {
    files: ["tft-explorer-start", "tft-explorer", "tft-explorer-rank", "tft-explorer-builds", "tft-explorer-units", "tft-explorer-traits", "tft-explorer-expanded", "tft-explorer-units-expanded", "tft-explorer-filter", "tft-explorer-variants", "tft-explorer-exclude", "tft-explorer-items-rest", "tft-explorer-items-hover", "tft-explorer-items", "tft-explorer-narrow", "tft-explorer-compact", "tft-explorer-wide", "tft-explorer-two-units", "tft-explorer-min-games", "tft-explorer-jazz", "tft-explorer-braum", "tft-explorer-scope", "tft-explorer-board"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Stats%20explorer", ".xp-start");
      await ctx.shot("tft-explorer-start");
      await ctx.page.click('.xp-start button[aria-label="Kayle"]');
      await ctx.page.visible(".xp-headline");
      await ctx.page.visible(".xp-table tbody tr");
      await ctx.shot("tft-explorer");
      const headers = await ctx.page.evaluate("[...document.querySelectorAll('.xp-table thead th')].slice(0,6).map(th => th.textContent)");
      if (headers.join("|") !== "Unit & Item|Avg place|Place change|Top 4 rate|Win rate|Frequency") throw new Error(headers.join("|"));
      const cells = await ctx.page.evaluate("[...document.querySelectorAll('.xp-table tbody tr:first-child :is(.is-avg,.is-diff,.is-top4,.is-win,.xp-freq strong,.xp-freq span)')].map(el => el.textContent)");
      if (cells.join("|") !== "4.15|−0.03|57.6%|9.8%|16,130|74.4%") throw new Error(cells.join("|"));
      if (await ctx.page.evaluate("document.querySelector('.xp-family')?.hasAttribute('data-tooltip')")) throw new Error("Redundant All tooltip");
      if (await ctx.page.evaluate("!!document.querySelector('button.xp-loadout-name')")) throw new Error("A single champion has nothing to switch to");
      const globals = await ctx.page.evaluate("Array.from(document.querySelectorAll('.xp-global-cell > small'), el => el.textContent)");
      if (globals.join("|") !== "Rank|Patch|Date") throw new Error("Unexpected explorer globals " + globals);
      const dayOptions = await ctx.page.evaluate("Array.from(document.querySelectorAll('.xp-global-cell .xp-steps button'), el => el.textContent)");
      if (dayOptions.join("|") !== "19.2|19.1c|1 day|3 days") throw new Error("Unexpected explorer day options " + dayOptions);
      // Exercise Radix through real input, including a wheel event over the menu.
      const menuChecks = async (trigger, menu, selected, file) => {
        const open = async () => { await ctx.page.click(trigger); await ctx.page.visible(menu); };
        const closed = () => ctx.page.wait(`!document.querySelector('${menu}')`, "closed " + menu);
        await open();
        await ctx.page.click(trigger);
        await closed();
        await open();
        await ctx.page.click(".tft-page-meta");
        await closed();
        await open();
        await ctx.key("Escape", 27);
        await closed();
        await open();
        await ctx.page.settle();
        const point = await ctx.page.evaluate(`(() => {
          const r = document.querySelector('${menu}').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })()`);
        const scroll = () => ctx.page.evaluate("document.querySelector('.dashboard-main').scrollTop");
        const before = await scroll();
        for (const deltaY of [800, 800, -800, -800]) {
          await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaY, deltaX: 0 });
          await ctx.page.settle();
          if (await scroll() !== before) throw new Error(menu + " scrolled the underlying page");
        }
        if (file) await ctx.shot(file);
        if (selected) {
          await ctx.page.click(menu + " " + selected);
          await closed();
        }
      };
      await menuChecks(".xp-swap", ".xp-swap-popover");
      await ctx.key("Escape", 27);
      await menuChecks(".xp-rank-trigger", ".xp-rank-pop");
      await ctx.page.visible('.xp-rank-pop .fa-picker-option[aria-pressed="true"] .fa-picker-count');
      await ctx.shot("tft-explorer-rank");
      const contrast = await ctx.page.evaluate(`(() => {
        const menu = document.querySelector(".xp-rank-pop");
        const luminance = color => color.match(/[0-9]+/g).slice(0, 3).reduce((sum, channel, i) => {
          const c = channel / 255;
          return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
        }, 0);
        for (const row of menu.querySelectorAll('[aria-pressed="true"]')) {
          const style = getComputedStyle(row);
          if (style.borderTopColor !== "rgba(0, 0, 0, 0)" || (!row.matches(":hover") && style.backgroundColor !== "rgba(0, 0, 0, 0)")) throw new Error("Boxed rank selection");
        }
        const bg = luminance(getComputedStyle(menu).backgroundColor);
        return Math.min(...[...menu.querySelectorAll(".fa-picker-label, .fa-picker-count, .fa-picker-option > span:not(.fa-picker-count)")]
          .map(el => (luminance(getComputedStyle(el).color) + 0.05) / (bg + 0.05)));
      })()`);
      if (!(contrast >= 4.5)) throw new Error("Rank contrast " + contrast);
      await ctx.key("Escape", 27);
      const expanded = async file => {
        await ctx.page.evaluate("document.querySelector('.xp-expand').click()");
        await ctx.page.visible(".xp-detail");
        if (!await ctx.page.evaluate(`(() => {
          const detail = document.querySelector(".xp-detail");
          const buttons = [...detail.querySelectorAll("button")];
          return !document.querySelector(".xp-warning, .xp-foot > span")
            && detail.textContent.includes("99% range for avg place")
            && getComputedStyle(detail).borderLeftWidth === "0px"
            && buttons.map(b => b.textContent).join("|") === "Add filter|Exclude"
            && buttons.every(b => {
              const r = b.getBoundingClientRect();
              return r.height >= 30 && b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
            });
        })()`)) throw new Error("Broken row details in " + file);
        await ctx.shot(file);
        await ctx.page.evaluate("document.querySelector('.xp-expand').click()");
      };
      await expanded("tft-explorer-expanded");
      for (const [tab, title, sort] of [["Builds", "Build", "diff"], ["Units", "Unit", "top4"], ["Traits", "Trait", "win"], ["Items", "Unit & Item"]]) {
        await ctx.page.evaluate(`[...document.querySelectorAll('.xp-tabs [role=tab]')].find(t => t.textContent === "${tab}").click()`);
        const view = tab.toLowerCase();
        await ctx.page.visible(`.xp-answer:not([aria-busy]) .xp-table[data-view="${view}"] tbody tr`);
        await ctx.page.text(".xp-table .is-subject", title);
        if (sort) {
          await ctx.page.evaluate(`document.querySelector('.xp-table thead .is-${sort} button').click()`);
          await ctx.page.visible(`.xp-table th.is-${sort}[aria-sort="${sort === "diff" ? "ascending" : "descending"}"]`);
          await ctx.shot("tft-explorer-" + view);
          if (view === "units") await expanded("tft-explorer-units-expanded");
        }
      }
      // Leave space below Filters so Radix opens across Exclude and exercises the stacking regression.
      await ctx.viewport(1280, 920);
      for (const [section, file] of [["Filters", "filter"], ["Exclude", "exclude"]]) {
        if (file === "filter") await ctx.key("/", 191);
        else await ctx.page.evaluate(`document.querySelector('.xp-block[aria-label="${section}"] input').focus({ preventScroll: true })`);
        await ctx.cdp.send("Input.insertText", { text: "f" });
        await ctx.page.visible(".xp-suggestions [role=option]");
        await ctx.page.settle();
        if (!await ctx.page.evaluate(`(() => {
          const menu = document.querySelector(".xp-suggestions");
          const r = menu.getBoundingClientRect();
          const exclude = document.querySelector('.xp-block[aria-label="Exclude"] input').getBoundingClientRect();
          return ("${file}" !== "filter" || (exclude.top > r.top && exclude.bottom < r.bottom))
            && document.querySelectorAll(".xp-filters input[role=combobox]").length === 2
            && [...document.querySelectorAll(".xp-filters input")].every(input => {
              const b = input.getBoundingClientRect();
              const y = b.top + b.height / 2;
              return y < r.top || y > r.bottom || menu.contains(document.elementFromPoint(b.left + 5, y));
            });
        })()`)) throw new Error("Explorer search fields overlap their menu");
        await ctx.shot("tft-explorer-" + file);
        for (const [key, code, index] of [["ArrowDown", 40, 1], ["ArrowUp", 38, 0]]) {
          await ctx.key(key, code);
          if (!await ctx.page.evaluate(`(() => {
            const field = document.querySelector('.xp-block[aria-label="${section}"] input');
            const row = document.querySelectorAll(".xp-suggestions [role=option]")[${index}];
            return document.activeElement === field && row?.getAttribute("aria-selected") === "true"
              && field.getAttribute("aria-activedescendant") === row.id;
          })()`)) throw new Error(section + " lost keyboard selection on " + key);
        }
        await ctx.key("Escape", 27);
        const dismissed = await ctx.page.evaluate(`({
          open: !!document.querySelector(".xp-suggestions"),
          focus: document.activeElement.getAttribute("aria-label"),
          query: document.activeElement.value
        })`);
        if (dismissed.open || dismissed.query !== "f")
          throw new Error(section + " failed Escape " + JSON.stringify(dismissed));
        await ctx.cdp.send("Input.insertText", { text: "zzzzzz" });
        await ctx.page.visible(".xp-suggestions [role=status]");
        await ctx.key("Enter", 13);
        if (!await ctx.page.evaluate(`!document.querySelector(".xp-suggestions [role=option]") && document.activeElement.value === "fzzzzzz"`))
          throw new Error(section + " applied a stale match");
        await ctx.key("Escape", 27);
        await ctx.key("Escape", 27);
      }
      // Real mouse clicks: leaving the search and clicking back in must reopen the list and keep it open.
      const clickAt = async (target) => {
        const point = await ctx.page.evaluate(`(() => { const r = ${target}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        for (const type of ["mousePressed", "mouseReleased"]) await ctx.cdp.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
        await ctx.page.settle();
      };
      const searchInput = `document.querySelector('.xp-block[aria-label="Filters"] input')`;
      await clickAt(searchInput);
      await ctx.cdp.send("Input.insertText", { text: "gnar" });
      await ctx.page.visible(".xp-suggestions [role=option]");
      await clickAt(`document.querySelector("h1")`);
      if (await ctx.page.evaluate(`!!document.querySelector(".xp-suggestions")`)) throw new Error("Explorer search stayed open after a click outside");
      await clickAt(searchInput);
      const rows = await ctx.page.evaluate(`[...document.querySelectorAll(".xp-suggestions [role=option]")].map(row => row.innerText.replace(/\\s+/g, " ").trim())`);
      if (rows.slice(0, 5).join("|") !== "Gnar|Gnar 3 items|Gnar 3 star|Gnar 2 star|Gnar Excluded") throw new Error("Explorer search lost its rows after a click back in: " + rows.join("|"));
      await ctx.shot("tft-explorer-variants");
      await clickAt(`document.querySelectorAll(".xp-suggestions [role=option]")[4]`);
      if (!await ctx.page.evaluate(`/Gnar/.test(document.querySelector('.xp-block[aria-label="Exclude"]').innerText)`)) throw new Error("Gnar Excluded did not reach the Exclude list");
      await ctx.page.evaluate(`document.querySelector('.xp-block[aria-label="Exclude"] button[aria-label*="Gnar"]').click()`);
      await ctx.viewport(1280, 820);
      await ctx.page.evaluate("document.activeElement.blur()");
      await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
      await ctx.shot("tft-explorer-items-rest");
      const strip = ".xp-specials-viewport";
      const stripItems = strip + " button.xp-specials-item";
      const names = () => ctx.page.evaluate(`Array.from(document.querySelectorAll("${stripItems}"), b => b.ariaLabel).join("|")`);
      const order = await names();
      const visibleRows = await ctx.page.evaluate(`(() => {
        const bottom = Math.min(innerHeight, document.querySelector(".xp-ledger").getBoundingClientRect().bottom);
        const top = document.querySelector(".xp-table thead").getBoundingClientRect().bottom;
        return [...document.querySelectorAll('.xp-table tbody tr:not(.xp-more)')].filter(row => {
          const r = row.getBoundingClientRect();
          return r.top >= top && r.bottom <= bottom;
        }).length;
      })()`);
      if (visibleRows < 5) throw new Error(`Item strip left ${visibleRows} full rows visible`);
      const pageTop = () => ctx.page.evaluate("document.querySelector('.dashboard-main').scrollTop");
      const beforeHover = await pageTop();
      const point = await ctx.page.evaluate(`(() => {
        const viewport = document.querySelector("${strip}").getBoundingClientRect();
        return [...document.querySelectorAll("${strip} .xp-specials-item")].flatMap(item => {
          const r = item.getBoundingClientRect();
          const x = r.left + r.width / 2, y = r.top + r.height / 2;
          return x > viewport.left + 5 && x < viewport.right - 5 && item.contains(document.elementFromPoint(x, y)) ? [{ x, y }] : [];
        }).at(-2);
      })()`);
      if (!point) throw new Error("No visible strip item to hover");
      await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await ctx.page.visible('.xp-table tr[data-preview]');
      if (!await ctx.page.evaluate('document.querySelector(".xp-table tr[data-preview]").getBoundingClientRect().bottom <= innerHeight'))
        throw new Error("Strip hover left the highlighted row below the viewport");
      await ctx.shot("tft-explorer-items-hover");
      if (await pageTop() !== beforeHover || !await ctx.page.evaluate(`getComputedStyle(document.querySelector(".xp-specials-track")).animationPlayState === "paused"`))
        throw new Error("Strip hover moved the page or failed to pause");
      await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
      await ctx.page.evaluate('document.querySelector(".xp-table thead .is-avg button").click()');
      if (await names() !== order) throw new Error("Table sort reordered the item strip");
      await ctx.page.evaluate("document.querySelector('.xp-family[aria-pressed=true]').focus({ preventScroll: true })");
      await ctx.key("Tab", 9);
      if (!await ctx.page.evaluate(`document.activeElement.matches("${stripItems}") && !!document.querySelector(".xp-table tr[data-preview]")`))
        throw new Error("Strip item did not preview its row from the keyboard");
      await ctx.page.evaluate('document.activeElement.blur(); document.querySelector(".xp-table thead .is-freq button").click(); document.querySelector(".xp-ledger").scrollTop = 0');
      if (!await ctx.page.evaluate(`!!document.querySelector('.xp-suggest-avg')`)) throw new Error("No suggested filters on the Items view");
      const special = await ctx.page.evaluate(`Array.from(document.querySelectorAll("${stripItems}"), b => b.ariaLabel)`);
      if (!special.some(label => /Emblem/.test(label)) || !special.some(label => /Radiant/.test(label))) throw new Error(`Strip lacks a category: ${special.join(", ")}`);
      await ctx.page.type(".xp-row-search input", "red");
      if (await names() !== order) throw new Error("Search changed the item strip");
      await ctx.shot("tft-explorer-items");
      await ctx.page.evaluate("document.querySelector('.xp-family[aria-pressed=true]').focus({ preventScroll: true })");
      await ctx.key("Tab", 9);
      if (!await ctx.page.evaluate(`document.activeElement.matches("${stripItems}")`)) throw new Error("Strip item did not receive Tab");
      for (const type of ["rawKeyDown", "keyUp"]) {
        await ctx.cdp.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32 });
      }
      await ctx.page.visible(".xp-slot.is-filled");
      await ctx.page.click(".xp-head-button", "Undo");
      await ctx.page.wait("!document.querySelector('.xp-slot.is-filled')", "Undo removed the held item");
      await ctx.page.visible('.xp-answer:not([aria-busy]) .xp-specials');
      await ctx.page.click(".xp-row-search .sw-search-clear");
      await ctx.viewport(900, 820);
      await ctx.shot("tft-explorer-narrow");
      await ctx.viewport(720, 820);
      await ctx.page.evaluate("document.querySelector('.xp-table').scrollIntoView({ block: 'start' })");
      await ctx.shot("tft-explorer-compact");
      await ctx.page.evaluate("document.querySelector('.xp').scrollIntoView({ block: 'start' })");
      await ctx.viewport(1600, 900);
      await ctx.shot("tft-explorer-wide");
      if (!await ctx.page.evaluate(`(() => {
        const [rank, patch, date] = Array.from(document.querySelectorAll(".xp-global-cell"), el => el.getBoundingClientRect());
        return rank.width <= 280 && patch.left - rank.right <= 20 && date.left - patch.right <= 20 && date.top === rank.top;
      })()`)) throw new Error("Global filters stretched across the wide explorer");
      // The captured two-unit answer is for Zac + Yorick, with no star or item requirement.
      await ctx.page.click('.xp-loadout-x');
      await ctx.page.click('.xp-start button[aria-label="Zac"]');
      await ctx.page.click('.xp-pip.is-any');
      await ctx.page.click('.xp-count');
      await ctx.page.click('.xp-count-menu .fa-picker-option', 'Any');
      await ctx.page.click('.xp-tabs [role=tab]:nth-child(2)');
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "yorick");
      await ctx.page.click(".xp-suggestions [role=option]");
      await ctx.page.visible(".xp-loadout[data-selected]");
      await ctx.page.visible('.xp-answer:not([aria-busy]) .xp-table tbody tr');
      await ctx.shot("tft-explorer-two-units");
      const picked = "document.querySelector('.xp-loadout[data-selected] .xp-loadout-name').textContent";
      const first = await ctx.page.evaluate(picked);
      await ctx.page.click(".xp-loadout:not([data-selected]) .xp-loadout-name");
      await ctx.page.settle();
      if (await ctx.page.evaluate(picked) === first) throw new Error("Clicking a card did not pick it");
      await ctx.page.click(".xp-loadout:not([data-selected]) .xp-loadout-name");
      await ctx.page.settle();
      await ctx.page.evaluate("document.querySelector('.xp-min-games [role=slider]').focus()");
      await ctx.key("ArrowRight", 39);
      await ctx.key("ArrowRight", 39);
      await ctx.page.text(".xp-min-stops [data-on]", "50");
      await ctx.shot("tft-explorer-min-games");
      await ctx.key("Home", 36);
      const exclude = '.xp-block[aria-label="Exclude"] input';
      await ctx.page.type(exclude, "4 jaz");
      await ctx.page.text(".xp-suggestions [aria-selected=true] strong", "4 Jazz");
      await ctx.shot("tft-explorer-jazz");
      await ctx.key("Enter", 13);
      await ctx.page.text(".xp-exclusion-info strong", "4 Jazz");
      await ctx.page.type(exclude, "jg");
      await ctx.page.visible(".xp-suggestions [role=option]");
      await ctx.key("ArrowDown", 40);
      await ctx.key("Enter", 13);
      await ctx.page.click(".xp-exclusion-info .xp-pick");
      await ctx.page.visible(".xp-menu .fa-picker-option");
      await ctx.shot("tft-explorer-scope");
      await ctx.page.click(".xp-menu .fa-picker-option:last-child");
      await ctx.page.text(".xp-exclusion-info .xp-pick", "Any unit");
      await ctx.page.type(exclude, "braum 3");
      await ctx.page.visible(".xp-suggestions [role=option]");
      await ctx.key("Enter", 13);
      await ctx.page.click('.xp-exclusions-list .xp-slot');
      await ctx.page.visible(".xp-items input");
      await ctx.page.settle();
      await ctx.page.evaluate("document.querySelector('.xp-items input').focus()");
      await ctx.cdp.send("Input.insertText", { text: "warmog" });
      await ctx.page.visible(".xp-items .xp-grid button");
      await ctx.key("Enter", 13);
      await ctx.page.visible(".xp-exclusions-list .xp-slot.is-filled");
      // The fixture has no answer here. Its notice shortens the page, which moves an open menu.
      await ctx.page.visible(".xp .ui-notice");
      await ctx.page.click(".xp-exclusions-list .xp-count");
      // The menu animates open; clicking mid-animation can land on the wrong option.
      await ctx.page.settle();
      await ctx.page.click(".xp-count-menu .fa-picker-option", "2+");
      await ctx.page.text(".xp-exclusions-list .xp-count", "2+");
      await ctx.shot("tft-explorer-braum");
      await ctx.page.type(exclude, "board");
      await ctx.page.text(".xp-suggestions [role=option]", "Placement 1–4");
      await ctx.shot("tft-explorer-board");
    },
  },
  fullPage("tft-tools", "?page=TFT%20Tools", ".tft-tools .tool-table", async ctx => {
    if (await ctx.page.evaluate("(() => { const s = getComputedStyle(document.querySelector('.tool-level[aria-pressed=\"true\"]')); return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.boxShadow !== 'none' || s.borderTopColor !== 'rgba(0, 0, 0, 0)'; })()")) throw new Error("The chosen shop level is boxed again");
    if (await ctx.page.evaluate("document.querySelectorAll('.tool-nav-tools:not([hidden]) .tool-nav-tool').length !== document.querySelectorAll('.tool-nav-tools:not([hidden]) .tool-nav-mark').length")) throw new Error("A tool in the list has no icon");
  }),
  {
    files: ["tft-tools-wide", "tft-tools-field-focus"],
    async run(ctx) {
      await ctx.viewport(1900, 1000);
      try {
        await ctx.go(FULL + "?page=TFT%20Tools", ".tool-sim-slot.is-empty img");
        const gap = await ctx.page.evaluate("(() => { const shop = document.querySelector('.tool-sim-shop'); const box = shop.parentElement.getBoundingClientRect(); const cards = shop.querySelectorAll('.tool-sim-slot'); return Math.abs((box.right - cards[4].getBoundingClientRect().right) - (cards[0].getBoundingClientRect().left - box.left)); })()");
        if (gap > 2) throw new Error(`Shop cards leave ${gap}px more room on one side`);
        await ctx.shot("tft-tools-wide");
        await ctx.page.click('.tool-stepper-input[aria-label="Copies owned"]');
        const rings = await ctx.page.evaluate("(() => { const input = document.activeElement; return [input, input.parentElement].filter(el => { const s = getComputedStyle(el); return (s.outlineStyle !== 'none' && s.outlineWidth !== '0px') || s.boxShadow !== 'none'; }).map(el => el.className); })()");
        if (rings.length) throw new Error(`Focus ring inside the field: ${rings.join(", ")}`);
        await ctx.shot("tft-tools-field-focus");
      } finally { await ctx.viewport(1280, 820); }
    },
  },
  {
    files: ["tft-tools-roll-sim"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Tools", ".tft-tools .tool-table");
      await ctx.page.evaluate(`(() => {
        let seed = 29;
        Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
        document.activeElement?.blur();
      })()`);
      await ctx.page.click(".tool-target-picker");
      await ctx.page.type(".fa-picker-popover input", "vayne");
      await ctx.key("Enter", 13);
      await ctx.page.text(".tool-target-picker", "Vayne");
      await ctx.page.evaluate("document.activeElement?.blur()");
      for (let i = 0; i < 7; i += 1) await ctx.key("d", 68);
      await ctx.page.text(".tool-sim-msg", "7 rolls, 3 Vayne");
      await new Promise(resolve => setTimeout(resolve, 900));
      await ctx.page.evaluate("document.querySelector('.tool-sim')?.scrollIntoView({ block: 'start' })");
      await ctx.page.settle();
      await ctx.shot("tft-tools-roll-sim");
    },
  },
  fullPage("tft-tools-narrow", "?page=TFT%20Tools", ".tft-tools .tool-table", async ctx => {
    await ctx.viewport(900, 820);
    await ctx.page.settle();
  }),
  fullPage("tft-tools-shop-failed", "?page=TFT%20Tools&tft-assets=fail", ".tft-tools .tool-shop", async ctx => {
    await ctx.page.visible(".ui-notice");
  }),
  fullPage("tft-tools-augments-stale", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list&tft-ratings=stale", ".tool-tier-board", async ctx => {
    await ctx.page.visible(".ui-notice");
  }),
  fullPage("tft-tools-augments-missing", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list&tft-ratings=missing-metatft", ".tool-aug-bar", async ctx => {
    await ctx.page.click('.tool-aug-bar [aria-label*="MetaTFT"]');
    await ctx.page.visible(".ui-notice");
  }),
  fullPage("tft-tools-loot", "?page=TFT%20Tools&tft-tab=augments&tft-table=slightly-magic-roll", ".tft-tools .tool-loot-sheet"),
  fullPage("tft-tools-player-damage", "?page=TFT%20Tools&tft-tab=odds&tft-table=player-damage", ".tft-tools .pd"),
  fullPage("tft-tools-cheat-code-narrow", "?page=TFT%20Tools&tft-tab=augments&tft-table=cheat-code", ".tool-cheat", async ctx => {
    await ctx.viewport(900, 820);
    await ctx.page.settle();
  }),
  fullPage("tft-tools-cheat-code", "?page=TFT%20Tools&tft-tab=augments&tft-table=cheat-code", ".tool-cheat"),
  fullPage("tft-tools-tech-vault", "?page=TFT%20Tools&tft-tab=set19&tft-table=tech-vault", ".tool-vault"),
  fullPage("tft-tools-encounters", "?page=TFT%20Tools&tft-tab=set19&tft-table=encounters", ".tft-tools .enc-grid"),
  fullPage("tft-tools-pve", "?page=TFT%20Tools&tft-tab=loot&tft-table=pve", ".tool-groups", async ctx => {
    await ctx.page.evaluate(`(() => {
      document.querySelector('#stage-5-dragon .tool-group-toggle')?.click();
      document.querySelector('#stages-6-elder-dragon .tool-group-toggle')?.click();
      document.querySelector('#stage-5-dragon')?.scrollIntoView({ block: 'center' });
    })()`);
  }),
  fullPage("tft-tools-orbs", "?page=TFT%20Tools&tft-tab=loot&tft-table=orbs", ".tool-groups", async ctx => {
    await ctx.page.evaluate(`(() => {
      document.querySelector('#gold-orb-stages-2-3 .tool-group-toggle')?.click();
      document.querySelector('#gold-orb-stages-2-3')?.scrollIntoView({ block: 'start' });
    })()`);
  }),
  fullPage("tft-tools-prismatic", "?page=TFT%20Tools&tft-tab=set19&tft-table=prismatic", ".quest", async ctx => {
    await ctx.page.evaluate(`document.querySelector('#pentakill')?.scrollIntoView({ block: 'center' })`);
  }),
  fullPage("tft-tools-prismatic-narrow", "?page=TFT%20Tools&tft-tab=set19&tft-table=prismatic", ".quest", async ctx => {
    await ctx.cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 900, deviceScaleFactor: 1, mobile: false });
    await ctx.page.evaluate(`document.querySelector('#ionic-spark')?.scrollIntoView({ block: 'start' })`);
    await ctx.page.settle();
  }),
  {
    files: [
      "smeech-builder-start",
      "smeech-builder-4-units",
      "smeech-builder-board-open",
      "smeech-builder-hover-pips",
      "smeech-builder-no-board",
      "smeech-builder-swaps-emblem",
      "smeech-builder-nine-reached",
      "smeech-builder-guides",
      "smeech-builder-narrow-4-units",
      "smeech-builder-narrow-no-board",
      "smeech-builder-narrow-nine-reached",
    ],
    async run(ctx) {
      const clickChamp = id => ctx.page.click(`.smeech-cz[data-champ-id="${id}"]`);
      const pickAll = async ids => { for (const id of ids) await clickChamp(id); };
      const four = ["DA_Kayn19", "DA_Kobuko19", "DA_Ziggs19", "DA_Katarina19"];
      const moreFour = ["DA_Gnar19", "DA_Olaf19", "DA_Elise19", "DA_Taric19"];
      const nine = [...four, "DA_Elise19", "DA_Gnar19", "DA_Yunara19", "DA_Annie19", "DA_Samira19"];

      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Tools&tft-tab=set19&tft-table=smeech-unlock", ".smeech-hex-grid .smeech-cz");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-start");

      await pickAll(four);
      await ctx.page.visible(".smeech-best .smeech-cost");
      await ctx.page.text(".smeech-best .smeech-cost", "7 gold");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-4-units");

      // Hover an unpicked champion to show trait dots on hover only.
      const point = await ctx.page.evaluate(`(() => {
        const r = document.querySelector('.smeech-cz[data-champ-id="DA_Elise19"]')?.getBoundingClientRect();
        return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      if (point) await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await ctx.page.settle();
      await ctx.shot("smeech-builder-hover-pips");
      await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });

      await ctx.page.click(".smeech-bh-right button");
      await ctx.page.visible(".smeech-lines");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-board-open");

      // Narrow 900x700 4 units
      await ctx.viewport(900, 700);
      await ctx.page.click(".smeech-bh button");
      await ctx.page.visible(".smeech-alt-row");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-narrow-4-units");

      // Back to 1280x820 -> 8 units + Pentakill emblem + hide 4/5/7 -> no board
      await ctx.viewport(1280, 820);
      await pickAll(moreFour);
      await ctx.page.click(".smeech-filter-btn");
      await ctx.page.visible("#smeech-filters");
      await ctx.page.evaluate(`(() => {
        const labels = [...document.querySelectorAll('#smeech-filters .smeech-switch-label')];
        for (const text of ['4-cost', '5-cost', '7-cost', 'Only use my emblems']) {
          labels.find(l => l.textContent?.includes(text))?.querySelector('[data-slot="switch"]')?.click();
        }
      })()`);
      await ctx.page.click("#smeech-filters .smeech-link");
      await ctx.page.click('[aria-label="Add Pentakill Emblem"]');
      await ctx.page.visible(".smeech-state h4");
      await ctx.page.text(".smeech-state h4", "No board from here");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-no-board");

      await ctx.viewport(900, 700);
      await ctx.page.settle();
      await ctx.shot("smeech-builder-narrow-no-board");

      // Swaps + emblem
      await ctx.viewport(1280, 820);
      await ctx.page.evaluate(`document.querySelector('[aria-label="Team changes"] button:nth-child(2)')?.click()`);
      await ctx.page.text(".smeech-best .smeech-cost", "3 gold");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-swaps-emblem");

      // Nine reached
      await ctx.page.click(".smeech-reset-link");
      await ctx.page.click(".smeech-filter-btn");
      await ctx.page.evaluate(`document.querySelector('[aria-label="Team changes"] button:nth-child(1)')?.click()`);
      await ctx.page.click(".smeech-clear-btn");
      await pickAll(nine);
      await ctx.page.text(".smeech-head9 b", "9");
      await ctx.page.text(".smeech-best .smeech-cost", "Nothing to buy");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-nine-reached");

      await ctx.viewport(900, 700);
      await ctx.page.settle();
      await ctx.shot("smeech-builder-narrow-nine-reached");

      // Comp guides tab
      await ctx.viewport(1280, 820);
      await ctx.page.click('.smeech-tabs button[role="tab"]:nth-child(2)');
      await ctx.page.visible(".smeech-boards .smeech-row");
      await ctx.page.settle();
      await ctx.shot("smeech-builder-guides");
    },
  },
  fullPage("tft-augment-sources", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list", ".tool-aug", async ctx => {
    const point = await ctx.page.evaluate(`(async () => {
      const el = document.querySelector('#augment-DA_19_PyramidScheme');
      el?.scrollIntoView({ block: 'center' });
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const r = el?.getBoundingClientRect();
      return r && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    if (point) await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
    await ctx.page.visible(".tool-aug-rating");
    await ctx.page.text(".tool-aug-rating strong", "S tier");
    await ctx.page.text(".tool-aug-rating strong", "B tier");
  }),
  fullPage("tft-augment-rarity", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list", ".tool-aug", async ctx => {
    await ctx.page.click('[aria-label="Augment rarity"] button:nth-child(4)');
    await ctx.page.visible('[aria-label="Augment rarity"] button:nth-child(4)[aria-pressed="true"]');
    await ctx.page.settle();
  }),
  fullPage("tft-augment-narrow", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list", ".tool-aug", async ctx => {
    await ctx.viewport(900, 700);
    await ctx.page.settle();
  }),
  fullPage("tft-tools-search", "?page=TFT%20Tools&tft-search=true%20damage", ".tool-suggest-option"),
  fullPage("tft-augment-search", "?page=TFT%20Tools&tft-tab=augments&tft-table=augment-list", ".tool-aug", async ctx => {
    await ctx.page.click(".tool-aug-search input");
    await ctx.cdp.send("Input.insertText", { text: "scheme" });
    await ctx.page.settle();
  }),
  fullPage("tft-patch-notes", "?page=TFT%20Patch%20notes", ".tft-pn .tft-pn-card"),
  {
    files: ["tft-patch-dev-note", "tft-patch-unit-dev-note"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Patch%20notes", ".tft-pn .tft-pn-card");
      await ctx.page.evaluate("document.querySelector('.tft-pn-dev')?.scrollIntoView({ block: 'center' })");
      await ctx.page.visible(".tft-pn-dev .tft-pn-bubble");
      await ctx.shot("tft-patch-dev-note");
      await ctx.page.click(".tft-pn-card .tft-pn-note-btn");
      await ctx.page.visible(".tft-pn-shelf:not([hidden]) .tft-pn-bubble");
      await ctx.page.evaluate("document.querySelector('.tft-pn-shelf:not([hidden])').scrollIntoView({ block: 'center' })");
      await ctx.page.settle();
      await ctx.shot("tft-patch-unit-dev-note");
    },
  },
  overlayScene("tft-overlay-settings"),
  overlayScene("tft-overlay-settings-right-scale", {
    steps: async ctx => {
      // Checks every frame of growing, sliding, shrinking and sliding back.
      await ctx.page.evaluate(`(() => {
        const seen = window.__ovIssues = new Set();
        window.__ovFrames = 0;
        const check = () => { window.__ovFrames += 1; for (const issue of ${overlayIssues.trim()}) seen.add(issue); if (window.__ovIssues) requestAnimationFrame(check); };
        check();
      })()`);
      for (const [label, value] of [["Scale", "150%"], ["Side", "Right"], ["Scale", "80%"], ["Side", "Left"], ["Side", "Right"], ["Scale", "150%"]]) {
        await overlayPick(ctx, label, value);
        await new Promise(resolve => setTimeout(resolve, 380));
      }
      const { issues, frames } = await ctx.page.evaluate(`(() => { const issues = [...window.__ovIssues]; window.__ovIssues = null; return { issues, frames: window.__ovFrames }; })()`);
      if (frames < 60) throw new Error(`only ${frames} frames checked`);
      if (issues.length) throw new Error(`while moving: ${issues.join("; ")}`);
      await ctx.page.wait(`document.querySelector(${JSON.stringify(OL)})?.dataset.side === "right"`);
    },
  }),
  overlayScene("tft-overlay-settings-folded", {
    steps: async ctx => {
      await overlayPick(ctx, "Opacity", "60%");
      await overlaySwitch(ctx, "Start folded", "true");
      await ctx.page.wait(`!!document.querySelector(".tft-ov-panel[data-folded='true']")`);
    },
  }),
  overlayScene("tft-overlay-settings-marks-off", {
    steps: async ctx => {
      await overlaySwitch(ctx, "Next opponent marks", "false");
      await overlaySwitch(ctx, "Shop marks", "false");
      await ctx.page.wait(`!!document.querySelector(".tft-ov-panel")`);
    },
  }),
  overlayScene("tft-overlay-settings-veil", {
    steps: async ctx => {
      await ctx.page.click('.tft-ov-card button[aria-controls="shopMarks-custom"]');
      await overlaySwitch(ctx, "Shop veil", "true");
      await ctx.page.wait(`document.querySelector(${JSON.stringify(OL)})?.dataset.veil === "true"`);
    },
  }),
  overlayScene("tft-overlay-settings-off", {
    steps: async ctx => {
      await overlaySwitch(ctx, "In-game overlay", "false");
      await ctx.page.wait(`document.querySelector(${JSON.stringify(OL)})?.dataset.enabled === "false"`);
      await ctx.page.text(".tft-ov-off", "Overlay is off");
      await ctx.page.wait(`getComputedStyle(document.querySelector(".tft-ov-panel")).visibility === "hidden"`);
    },
  }),
  overlayScene("tft-overlay-settings-1100-right-scale", {
    viewport: ctx => ctx.viewport(1100, 700),
    steps: async ctx => {
      await overlayPick(ctx, "Side", "Right");
      await overlayPick(ctx, "Scale", "150%");
      await ctx.page.wait(`document.querySelector(${JSON.stringify(OL)})?.dataset.side === "right"`);
      await new Promise(resolve => setTimeout(resolve, 320));
    },
  }),
  overlayScene("tft-overlay-settings-narrow", {
    viewport: ctx => ctx.viewport(900, 820),
  }),
  fullPage("tft-overlay-settings-failed", "?page=TFT%20Overlay&tft-overlay-settings=fail", ".tft-ov .ui-notice"),

  // ---- Phone remote (390x844) ----
  remoteScene("remote-offline", { state: "disconnected", lcuConnected: false, leagueRunning: false }, { phase: "None", queueTimeSeconds: null, readyCheck: false, championSelect: null, message: null }),
  remoteScene("remote-idle", {}, { phase: "None", queueTimeSeconds: null, readyCheck: false, championSelect: null, message: null }),
  remoteScene("remote-queue", {}, { phase: "Matchmaking", queueTimeSeconds: 42, readyCheck: false, championSelect: null, message: null }),
  remoteScene("remote-ready-check", {}, { phase: "ReadyCheck", queueTimeSeconds: null, readyCheck: true, championSelect: null, message: null }),
  remoteScene("remote-champ-select-pick", {}, { phase: "ChampSelect", queueTimeSeconds: null, readyCheck: false, championSelect: selectState(), message: null }),
  remoteScene("remote-champ-select-hover", {}, { phase: "ChampSelect", queueTimeSeconds: null, readyCheck: false, championSelect: selectState({ selectedChampionId: 103, canComplete: true }), message: null }),

  // ---- Tray flyout (400x640) ----
  simple("flyout-accounts", FLYOUT, ".account-row.is-active", flyout),
  simple("flyout-client-closed", `${FLYOUT}?client=closed`, ".account-row.is-active", flyout),
  simple("flyout-settings", FLYOUT, ".account-row.is-active", flyout, async ctx => { await ctx.page.click('button[aria-label="Settings"]'); await ctx.page.visible(".settings-panel, .fa-settings-content, .settings-tabs, .settings-tab"); }),
  simple("flyout-champ-select-planning", `${FLYOUT}?fixture=planning`, ".runes-panel", flyout),
  simple("flyout-champ-select-locked", `${FLYOUT}?fixture=locked`, ".runes-panel", flyout),

  // ---- Setup re-run from Settings in the Fullsized App ----
  {
    files: ["setup-full-app", "setup-full-app-in-game", "setup-full-app-skip"],
    async run(ctx) {
      await full(ctx); await ctx.go(FULL, ".match-row"); await ctx.nav("Settings");
      await ctx.page.visible(".fa-settings-content");
      await ctx.page.click("button", "Run setup again");
      await ctx.page.visible('.ob-card [role="radio"]');
      await ctx.shot("setup-full-app");
      await ctx.page.click(".ob-card button", "Next");
      await ctx.page.text("#ob-title", "In game");
      await ctx.shot("setup-full-app-in-game");
      await ctx.page.click(".ob-card button", "Skip setup");
      await ctx.page.visible('[role="alertdialog"]');
      await ctx.shot("setup-full-app-skip");
      await ctx.key("Escape", 27);
    },
  },

  // ---- First-run setup (400x640) ----
  {
    files: ["setup-usage", "setup-in-game", "setup-extras", "setup-skip-confirm"],
    async run(ctx) {
      await flyout(ctx); await ctx.go(SETUP, '.ob-card [role="radio"]');
      await ctx.shot("setup-usage");
      await ctx.page.click(".ob-card button", "Next");
      await ctx.page.text("#ob-title", "In game");
      await ctx.shot("setup-in-game");
      await ctx.page.click(".ob-card button", "Next");
      await ctx.page.text("#ob-title", "Extras");
      await ctx.shot("setup-extras");
      await ctx.page.click(".ob-card button", "Skip setup");
      await ctx.page.visible('[role="alertdialog"]');
      await ctx.shot("setup-skip-confirm");
    },
  },
  {
    files: ["tft-comps-rail-flyout"],
    async run(ctx) {
      await full(ctx);
      const { identifier } = await ctx.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
        source: 'localStorage.setItem("swapper.tft.view", "cards");',
      });
      try {
        await ctx.go(FULL + "?page=TFT%20Comps", ".tft-rail");
        const point = await ctx.page.evaluate(`(() => {
          const items = [...document.querySelectorAll(".tft-rail .pn-rail-track > ul > li")];
          const r = (items[1] ?? items[0])?.getBoundingClientRect();
          return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
        })()`);
        if (!point) throw new Error("TFT tier rail not found");
        await ctx.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        await ctx.page.visible(".tft-rail-flyout");
        await ctx.shot("tft-comps-rail-flyout");
      } finally {
        await ctx.cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
        await ctx.page.evaluate('localStorage.removeItem("swapper.tft.view")');
      }
    },
  },
  {
    files: ["tft-explorer-loading"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Stats%20explorer", ".xp-start");
      await ctx.page.click('.xp-start button[aria-label="Kayle"]');
      await ctx.page.visible(".xp-headline:not([data-blank])");
      await ctx.page.evaluate(`(() => {
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd, ...rest) => cmd === "tft_explorer" ? new Promise(() => {}) : invoke(cmd, ...rest);
      })()`);
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "taric");
      await ctx.page.click(".xp-suggestions [role=option]", "Taric");
      await ctx.page.visible(".xp-headline[data-blank]");
      await ctx.shot("tft-explorer-loading");
    },
  },
  {
    files: ["explorer-rail-one", "explorer-rail-two"],
    async run(ctx) {
      await full(ctx);
      await ctx.go(FULL + "?page=TFT%20Stats%20explorer", ".xp-start");
      // Reuse Kayle's captured Units answer when Guinsoo's or an exclusion is added so both states show the table and suggestions.
      await ctx.page.evaluate(`(() => {
        const invoke = window.__TAURI_INTERNALS__.invoke;
        window.__TAURI_INTERNALS__.invoke = (cmd, args, ...rest) => {
          if (cmd !== "tft_explorer") return invoke(cmd, args, ...rest);
          const req = args.request;
          return invoke(cmd, args, ...rest).catch(() => {
            const params = req.params.filter(([k]) => k !== "unit_item_unique" && k !== "unit_unique" && k !== "unit_tier_numitems_unique");
            if (req.path === "units_unique" || req.path === "total") {
              return invoke(cmd, { ...args, request: { ...req, params: [...params, ["unit_tier_numitems_unique", "DA_Kayle19-1_2_3"]] } }, ...rest);
            }
            throw "offline";
          });
        };
      })()`);
      // app-one: one 4-cost champion (Kayle), 2-star, one item held, item count set (3), suggestions visible, Units tab.
      await ctx.page.click('.xp-start button[aria-label="Kayle"]');
      await ctx.page.visible(".xp-answer:not([aria-busy]) .xp-table tbody tr");
      await ctx.page.click(".xp-slot");
      await ctx.page.visible(".xp-items input");
      await ctx.page.evaluate("document.querySelector('.xp-items input').focus()");
      await ctx.cdp.send("Input.insertText", { text: "guinsoo" });
      await ctx.page.visible(".xp-items .xp-grid button");
      await ctx.key("Enter", 13);
      await ctx.page.visible(".xp-slot.is-filled");
      await ctx.page.click('.xp-tabs [role="tab"]', "Units");
      await ctx.page.visible(".xp-answer:not([aria-busy]) .xp-table tbody tr");
      await ctx.page.visible(".xp-suggest");
      await ctx.page.settle();
      await ctx.shot("explorer-rail-one");
      // app-two: two champions plus one excluded champion, Units tab with results visible.
      await ctx.page.type('.xp-block[aria-label="Filters"] input', "taric");
      await ctx.page.click(".xp-suggestions [role=option]", "Taric");
      await ctx.page.wait("document.querySelectorAll('.xp-filters-list .xp-loadout').length === 2", "two champions");
      await ctx.page.type('.xp-block[aria-label="Exclude"] input', "braum");
      await ctx.page.click(".xp-suggestions [role=option]", "Braum");
      await ctx.page.visible(".xp-exclusions-list .xp-loadout");
      await ctx.page.visible(".xp-answer:not([aria-busy]) .xp-table tbody tr");
      await ctx.page.evaluate("document.querySelector('.dashboard-main')?.scrollTo({ top: 0 })");
      await ctx.page.settle();
      await ctx.shot("explorer-rail-two");
    },
  },
];
