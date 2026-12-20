import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as logic from "./matchupVodModel.ts";
import * as guide from "./matchupGuide.ts";
import * as youtube from './youtubePlayer.ts';
import * as miniPlayer from './miniPlayer.ts';
import { ahriVsZedVods } from "./fixtures/ahriVsZedVods.ts";

const photos = {};
function harness(file, component, vods = ahriVsZedVods, championVods = vods.map(vod => ({ ...vod, enemy: 238, lane: "mid" })), extra = {}) {
  const states = [], effects = [], focus = [], domRefs = new Set(), messages = [], listeners = new Map(), timers = new Map(), fullscreen = [], scrolls = [], events = new Map();
  const contentWindow = { postMessage: (data, origin) => messages.push({ data: JSON.parse(data), origin }) };
  const browser = { innerWidth: 1600, innerHeight: 900, addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name), setInterval: fn => { timers.set('interval', fn); return 'interval'; }, clearInterval: name => timers.delete(name), setTimeout: fn => { timers.set('timeout', fn); return 'timeout'; }, clearTimeout: name => timers.delete(name) };
  const documentListeners = new Map();
  const fakeDocument = { fullscreenElement: null, addEventListener: (name, fn) => documentListeners.set(name, fn), removeEventListener: name => documentListeners.delete(name), exitFullscreen: async () => { fullscreen.push('element off'); fakeDocument.fullscreenElement = null; } };
  const tauriWindow = { maximized: false, isMaximized: async () => tauriWindow.maximized, toggleMaximize: async () => { tauriWindow.maximized = !tauriWindow.maximized; fullscreen.push(tauriWindow.maximized ? 'maximize' : 'unmaximize'); },
    setFullscreen: async on => { fullscreen.push(`window ${on ? 'on' : 'off'}`); } };
  let cursor = 0, pending = [], props, request, requestKey;
  const react = {
    useMemo: fn => fn(), useId: () => "test-id", useRef(initial) { const i = cursor++; return states[i] ??= { current: initial }; },
    useState(initial) { const i = cursor++; if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial; return [states[i], value => { states[i] = typeof value === 'function' ? value(states[i]) : value; }]; },
    useEffect(fn, deps) { const i = cursor++; if (!effects[i] || deps.some((dep, j) => dep !== effects[i].deps[j])) pending.push(() => { effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() }; }); },
  };
  const jsx = (type, props) => ({ type, props });
  const queryCache = new Map(), queryErrors = new Map(), querySeq = new Map(), queryRuns = new Map();
  const queryHash = key => JSON.stringify(key);
  const matchesQuery = (key, hash) => key === hash || key.startsWith(`${hash.slice(0, -1)},`);
  function makeQueryHook(options) {
    const key = queryHash(options.queryKey);
    const enabled = options.enabled !== false;
    react.useEffect(() => {
      if (!enabled) return;
      const run = () => {
        const id = (querySeq.get(key) ?? 0) + 1;
        querySeq.set(key, id);
        let request;
        try { request = Promise.resolve(options.queryFn()); } catch (error) { request = Promise.reject(error); }
        return request.then(data => {
          if (querySeq.get(key) === id) { queryErrors.delete(key); queryCache.set(key, data); }
          return data;
        }, error => {
          if (querySeq.get(key) === id) queryErrors.set(key, error);
          throw error;
        });
      };
      const set = queryRuns.get(key) ?? new Set();
      set.add(run); queryRuns.set(key, set);
      if (!queryCache.has(key)) void run().catch(() => {});
      return () => { set.delete(run); if (!set.size) queryRuns.delete(key); };
    }, [key, enabled]);
    return { data: enabled ? queryCache.get(key) : undefined, isSuccess: enabled && queryCache.has(key) && !queryErrors.has(key), isError: enabled && queryErrors.has(key),
      refetch: () => {
        queryCache.delete(key); queryErrors.delete(key); querySeq.set(key, (querySeq.get(key) ?? 0) + 1);
        return Promise.allSettled([...(queryRuns.get(key) ?? [])].map(run => run()));
      } };
  }
  const queryClient = {
    getQueryData: key => queryCache.get(queryHash(key)),
    setQueryData: (key, data) => { queryCache.set(queryHash(key), data); },
    invalidateQueries: async ({ queryKey } = {}) => {
      const hash = queryHash(queryKey);
      for (const key of [...queryCache.keys()]) if (matchesQuery(key, hash)) queryCache.delete(key);
      for (const key of [...queryErrors.keys()]) if (matchesQuery(key, hash)) queryErrors.delete(key);
      for (const key of [...querySeq.keys()]) if (matchesQuery(key, hash)) querySeq.set(key, (querySeq.get(key) ?? 0) + 1);
      const runs = [];
      for (const [key, set] of queryRuns) if (matchesQuery(key, hash)) for (const run of [...set]) runs.push(run());
      await Promise.allSettled(runs);
    },
  };
  const modules = {
    "@tanstack/react-query": { useQuery: makeQueryHook, useQueryClient: () => queryClient },
    "@tauri-apps/api/event": { listen: async (name, fn) => { events.set(name, fn); return () => events.delete(name); } },
    "../components/ui/button": { Button: "shared-button" },
    "@tauri-apps/api/core": { isTauri: () => true, invoke: async () => [{ id: 103, name: "Ahri" }, { id: 238, name: "Zed" }, { id: 157, name: "Yasuo" }] },
    "../runes/ChampionIcon": { ChampionIcon: "champion-icon" }, "../runes/RoleIcon": { RoleIcon: "role-icon" }, "./VodMomentArt": { VodMomentArt: "event-art" },
    react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" }, "@/components/icons/lucide": { Play: "play", Flag: "flag", ChevronRight: "chevron", ArrowLeft: "back-icon", TriangleAlert: "triangle-alert" },
    "./matchupVodModel": logic, "./matchupGuide": guide, "./loadMatchupVods": { loadMatchupVods: async () => vods, loadChampionVods: async () => championVods, loadAllVods: extra.loadAllVods ?? (async () => championVods.map(vod => ({ ...vod, champion: vod.champion ?? (vod.enemy === 103 ? 238 : 103) }))) },
    "./Picker": { ChampionPicker: "champion-picker", Picker: "picker", ROLES: [["mid", "Mid"], ["top", "Top"]] }, "./NearViewport": { NearEnd: "near-end" },
    './miniPlayer': miniPlayer, './youtubePlayer': youtube, './YoutubeVodPlayer': { YoutubeVodPlayer: 'youtube-player' },
    "./art": { useChampionArt: (id, kind) => id ? `/art/${kind}-${id}.jpg` : null }, "./GuideSourceButton": { GuideSourceButton: "source-button" },
    "./VodPlayer": { VodPlayer: "player-identity" }, "./PlayerPhoto": { usePlayerPhoto: name => photos[name] ?? null }, "../runes/TeamLogo": { TeamLogo: "team-logo" }, "../runes/RankCrest": { RankCrest: "rank-crest" },
    "./ui/States": { Skeleton: "skeleton", Notice: "notice" }, "./ui/Tooltip": { Tooltip: "tooltip" }, "./MomentIcon": { MomentIcon: "moment-icon" }, "@tauri-apps/api/window": { getCurrentWindow: () => tauriWindow }, "./MatchupGuideContent": { GuideSectionContent: "guide-content" },
    "./MatchupGuideSummary": { MatchupGuideSummary: "summary" }, "./TradeWindows": { TradeWindows: "trades" }, "./PowerSpikeTimeline": { PowerSpikeTimeline: "spikes" },
    "../lib/retry": { scheduleRetry() {}, retryImageUrl: url => url },
    "../lib/retryReact": {
      useRetry: () => ({ tick: 0, retry() {}, settled() {} }),
      useRetryableSource(candidates) {
        const [failed, setFailed] = react.useState([]);
        const src = candidates.find(url => url && !failed.includes(url)) ?? null;
        return { src, key: src ?? "", onError() { if (src) setFailed([...failed, src]); }, onLoad() {}, failed: !src };
      },
    },
  };
  const source = readFileSync(new URL(file, import.meta.url), "utf8");
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText + (["RowThumb", "VodFacts"].includes(component) ? `\nexports.${component} = ${component};` : "");
  const exports = {};
  new Function("require", "exports", "window", 'location', 'document', code)(name => modules[name] ?? {}, exports, browser, { origin: 'http://tauri.localhost' }, fakeDocument);
  const render = value => {
    props = value ?? props; cursor = 0; if (component === 'MatchupVods') {
      const key = `${props.champion?.id}-${props.enemy?.id}-${props.lane}`;
      if (key !== requestKey) { requestKey = key; request = { champion: props.champion ?? null, enemy: props.enemy, lane: props.lane }; }
    }
    const tree = exports[component](component === 'MatchupVods' ? { ...props, request } : props);
    for (const ref of domRefs) ref.current = null;
    for (const node of nodes(tree)) if (node.props.ref && typeof node.props.ref === "object") {
      const ref = node.props.ref; domRefs.add(ref); ref.current = { closest: () => null, contentWindow, querySelector: () => null, contains: () => false, focus: () => focus.push(node.props["data-vod-id"] ?? node.props.className), children: [], scrollHeight: 0, clientHeight: 0,
        requestFullscreen: async () => { fullscreen.push('element on'); fakeDocument.fullscreenElement = ref.current; } };
    }
    pending.splice(0).forEach(fn => fn()); return tree;
  };
  return { browser, render, tauriWindow, focus, messages, contentWindow, timers, fullscreen, fakeDocument, documentListeners, events, receive(event) { listeners.get('message')?.(event); }, unmount() { effects.forEach(effect => effect?.cleanup?.()); }, async flush() { for (let i = 0; i < 5; i++) await new Promise(setImmediate); return render(); } };
}
// The player's header is a prop like its children; walk both.
function nodes(tree) { return !tree || typeof tree !== "object" ? [] : Array.isArray(tree) ? tree.flatMap(nodes) : [tree, ...nodes(tree.props?.header), ...nodes(tree.props?.children)]; }
function text(tree) { return typeof tree === "string" || typeof tree === "number" ? String(tree) : !tree || typeof tree !== "object" ? "" : Array.isArray(tree) ? tree.map(text).join("") : text(tree.props?.children); }
const props = { champion: { id: 103, name: "Ahri" }, enemy: { id: 238, name: "Zed" }, lane: "mid", onGuideSection() {} };

test('the VOD library reloads after background refresh and removes its listener on unmount', async () => {
  const vods = [{ ...ahriVsZedVods[0], champion: 103, enemy: 238, lane: 'mid' }];
  const h = harness('./MatchupVods.tsx', 'MatchupVods', vods, vods);
  h.render(props);
  assert.equal(nodes(await h.flush()).filter(node => node.props.className === 'mv-vod-row').length, 1);
  vods.push({ ...vods[0], videoId: 'newVod00001' });
  assert.ok(h.events.has('vod_library_changed'));
  h.events.get('vod_library_changed')();
  assert.equal(nodes(await h.flush()).filter(node => node.props.className === 'mv-vod-row').length, 2);
  h.unmount();
  await new Promise(setImmediate);
  assert.equal(h.events.size, 0);
});

test('a library change during the first VOD read restarts it and ignores the older result', async () => {
  const first = { ...ahriVsZedVods[0], champion: 103, enemy: 238, lane: 'mid' };
  let releaseOld, releaseNew, calls = 0;
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [first], [first], {
    loadAllVods: () => { calls += 1; return new Promise(resolve => { if (calls === 1) releaseOld = resolve; else releaseNew = resolve; }); },
  });
  h.render(props);
  assert.equal(calls, 1);
  assert.ok(h.events.has('vod_library_changed'), "listener registered before the first read");
  h.events.get('vod_library_changed')();
  await h.flush();
  assert.equal(calls, 2);
  releaseNew([first, { ...first, videoId: 'newVod00001' }]);
  assert.equal(nodes(await h.flush()).filter(node => node.props.className === 'mv-vod-row').length, 2);
  releaseOld([first]);
  assert.equal(nodes(await h.flush()).filter(node => node.props.className === 'mv-vod-row').length, 2);
});

test('moment cards render roster portraits and unnamed replays show a rank crest', async () => {
  const vod = { ...ahriVsZedVods[0], player: undefined, result: undefined, moments: [{ atSec: 30, label: 'Ahri takes down Zed', kind: 'kill' }] };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod]);
  h.render(props);
  nodes(await h.flush()).find(node => node.props.className === 'mv-vod-row').props.onClick();
  const tree = h.render();
  const art = nodes(tree).find(node => node.type === 'event-art');
  const portraits = harness('./VodMomentArt.tsx', 'VodMomentArt').render(art.props);
  assert.deepEqual(nodes(portraits).filter(node => node.type === 'champion-icon').map(node => node.props.id), [103, 238]);
  const identity = harness('./VodPlayer.tsx', 'VodPlayer').render({ vod });
  const avatar = nodes(identity).find(node => node.props.className === 'mv-avatar');
  assert.equal(nodes(avatar).find(node => node.type === 'rank-crest').props.size, 26);
  assert.match(text(identity), /replay/);
});

test('question-mark players read as a rank replay with no player photo', () => {
  const tree = harness('./VodPlayer.tsx', 'VodPlayer').render({ vod: { ...ahriVsZedVods[0], player: ' ? ', team: undefined, playerImage: '/unknown.png' } });
  assert.doesNotMatch(text(tree), /\?/);
  assert.equal(text(tree), 'Challenger replay');
  assert.equal(nodes(tree).some(node => node.type === 'img'), false);
});

test('unnamed events get ordinal art and death events retain their explicit kind', () => {
  const h = harness('./VodMomentArt.tsx', 'VodMomentArt');
  const tree = h.render({ moment: { label: 'Caught at river', kind: 'death' }, champions: [], index: 7 });
  assert.equal(text(nodes(tree).find(node => node.props.className === 'mv-event-number')), '');
  assert.equal(tree.props['data-kind'], 'death');
  assert.equal(nodes(tree).find(node => node.type === 'moment-icon').props.kind, 'death');
});

test("VODs start as a five-game list and Back restores focus to the opened row", async () => {
  const h = harness("./MatchupVods.tsx", "MatchupVods");
  h.render(props);
  let tree = await h.flush();
  assert.equal(nodes(tree).filter(node => node.props.className === "mv-vod-row").length, 5);
  assert.equal(nodes(tree).some(node => node.props.className === "mv-frame"), false);
  assert.doesNotMatch(text(tree), /Played as/);
  nodes(tree).filter(node => node.props.className === "mv-vod-row")[2].props.onClick();
  tree = h.render();
  {
    const info = nodes(tree).find(node => node.props.className === "mv-game-info");
    const wrapper = nodes(tree).find(node => node.props.children === info);
    assert.equal(wrapper.props.label, ahriVsZedVods[2].title, "the YouTube title is a tooltip, not a second heading");
  }
  assert.equal(h.focus[h.focus.length - 1], "mv-back");
  nodes(tree).find(node => node.props.className === "mv-back").props.onClick();
  tree = h.render();
  assert.equal(nodes(tree).filter(node => node.props.className === "mv-vod-row").length, 5);
  assert.equal(h.focus[h.focus.length - 1], logic.vodKey(ahriVsZedVods[2]));
});

test("Escape leaves the media view without triggering the parent matchup navigation", async () => {
  const h = harness("./MatchupVods.tsx", "MatchupVods");
  h.render(props);
  const list = await h.flush();
  nodes(list).find(node => node.props.className === "mv-vod-row").props.onClick();
  const player = h.render();
  let prevented = false, stopped = false;
  player.props.onKeyDown({ key: "Escape", preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented && stopped, true);
  assert.equal(nodes(h.render()).filter(node => node.props.className === "mv-vod-row").length, 5);
  assert.equal(h.focus[h.focus.length - 1], logic.vodKey(ahriVsZedVods[0]));
});

test("fixture playback stays inert while moment tags navigate to their exact guide section", async () => {
  const sections = [];
  const h = harness("./MatchupVods.tsx", "MatchupVods");
  h.render({ ...props, onGuideSection: section => sections.push(section) });
  const list = await h.flush();
  nodes(list).find(node => node.props.className === "mv-vod-row").props.onClick();
  const tree = h.render();
  assert.ok(nodes(tree).filter(node => node.props.className === 'mv-moment').every(node => node.props.disabled));
  const player = nodes(tree).find(node => node.type === 'youtube-player');
  const preview = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer').render(player.props);
  assert.match(text(preview), /Preview, no video/);
  assert.equal(nodes(preview).some(node => node.type === 'iframe'), false);
  nodes(tree).find(node => node.props.className === "mv-section-link").props.onClick();
  assert.deepEqual(sections, ["early-lane"]);
});

test('moment clicks seek repeatedly and the mini player can reopen or close', async () => {
  let reopened = 0;
  const real = { ...ahriVsZedVods[0], fixture: undefined, videoId: 'A_b-cD12345' };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [real]);
  h.render({ ...props, onReopen: () => reopened++ });
  nodes(await h.flush()).find(node => node.props.className === 'mv-vod-row').props.onClick();
  let tree = h.render();
  const moment = nodes(tree).find(node => node.props.className === 'mv-moment');
  moment.props.onClick(); tree = h.render();
  let player = nodes(tree).find(node => node.type === 'youtube-player');
  assert.equal(player.props.seek.moment.atSec, 184);
  assert.equal(player.props.seek.serial, 1);
  nodes(tree).filter(node => node.props.className === 'mv-moment')[1].props.onClick();
  tree = h.render({ ...props, active: false, onReopen: () => reopened++ });
  assert.match(tree.props.className, /is-mini/);
  player = nodes(tree).find(node => node.type === 'youtube-player');
  assert.equal(player.props.seek.serial, 2);
  assert.equal(player.props.mini, true, 'the mini player drops fullscreen and the bigger controls');
  player.props.onReopen();
  assert.equal(reopened, 1);
  player.props.onClose();
  assert.equal(h.render(), null);
});

const timeline = tree => nodes(tree).find(node => node.props.onJump);
const control = (tree, label) => nodes(tree).find(node => node.props.label === label);
const realVod = { ...ahriVsZedVods[0], fixture: undefined, videoId: 'A_b-cD12345' };

test('the playing moment is highlighted in the feed with its kind icon', async () => {
  const vod = { ...realVod, moments: realVod.moments.map((moment, i) => i === 1 ? { ...moment, kind: 'dragon' } : moment) };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod]);
  h.render(props);
  nodes(await h.flush()).find(node => node.props.className === 'mv-vod-row').props.onClick();
  let tree = h.render();
  assert.equal(nodes(tree).some(node => node.props.className === 'is-active'), false);
  nodes(tree).find(node => node.type === 'youtube-player').props.onMomentChange(1);
  tree = h.render();
  const active = nodes(tree).filter(node => node.type === 'li' && node.props.className === 'is-active');
  assert.equal(active.length, 1);
  const row = nodes(active[0]).find(node => node.props.className === 'mv-moment');
  assert.equal(row.props['aria-current'], true);
  assert.match(text(row), new RegExp(vod.moments[1].label));
  assert.equal(nodes(row).find(node => node.type === 'event-art').props.moment.kind, 'dragon');
});

test('keyboard shortcuts drive the player and fullscreen covers the window until Esc', async () => {
  const changes = [];
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  let tree = h.render({ vod: realVod, seek: null, onMomentChange: index => changes.push(index) });
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 600, duration: 1746, playerState: 2 } }) });
  tree = h.render();
  assert.equal(changes.at(-1), logic.currentMomentIndex(realVod.moments, 600));
  const press = (key, target = { tagName: 'DIV' }) => {
    const result = { prevented: false, stopped: false };
    tree.props.onKeyDown({ key, target, preventDefault() { result.prevented = true; }, stopPropagation() { result.stopped = true; } });
    tree = h.render();
    return result;
  };
  press('k');
  assert.equal(h.messages.pop().data.func, 'playVideo');
  press('j');
  assert.deepEqual(h.messages.pop().data.args, [590, true]);
  press('ArrowRight');
  assert.deepEqual(h.messages.pop().data.args, [595, true]);
  press(']');
  assert.equal(h.messages.pop().data.func, 'playVideo');
  assert.deepEqual(h.messages.pop().data.args, [logic.adjacentMoment(realVod.moments, 595, 1).atSec, true], '] jumps to the next key moment');
  const sent = h.messages.length;
  assert.equal(press('k', { tagName: 'INPUT' }).prevented, false);
  assert.equal(h.messages.length, sent, 'keys typed into a field are left alone');

  press('f');
  tree = await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ['window on', 'element on']);
  assert.match(tree.props.className, /is-fullscreen/);
  assert.equal(control(tree, 'Exit full screen'), undefined);
  assert.deepEqual(press('Escape'), { prevented: true, stopped: true }, 'Esc leaves fullscreen, not the VOD');
  tree = await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ['element off', 'window off']);
  assert.doesNotMatch(tree.props.className, /is-fullscreen/);
  assert.deepEqual(press('Escape'), { prevented: false, stopped: false }, 'a later Esc closes the VOD as before');

  press('f');
  tree = await h.flush();
  h.fullscreen.splice(0);
  h.fakeDocument.fullscreenElement = null;
  h.documentListeners.get('fullscreenchange')();
  tree = await h.flush();
  tree = h.render();
  assert.deepEqual(h.fullscreen.splice(0), ['window off'], 'the browser leaving element fullscreen also restores the window');
  assert.doesNotMatch(tree.props.className, /is-fullscreen/);
  assert.deepEqual(press('Escape'), { prevented: true, stopped: true }, 'the Esc that made the browser leave fullscreen does not also close the VOD');

  press('f');
  tree = await h.flush();
  h.fullscreen.splice(0);
  tree = h.render({ vod: realVod, seek: null, mini: true });
  tree = await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ['element off', 'window off'], 'switching to the mini player leaves fullscreen');
  press('f');
  tree = await h.flush();
  assert.deepEqual(h.fullscreen, [], 'the mini player ignores the fullscreen key');
});

test('element fullscreen waits for the native resize and native errors stay visible', async () => {
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  let finishResize;
  h.tauriWindow.setFullscreen = () => new Promise(resolve => { finishResize = resolve; });
  let tree = h.render({ vod: realVod, seek: null });
  const entering = control(tree, 'Full screen').props.onClick();
  await h.flush();
  assert.deepEqual(h.fullscreen, [], 'the element must not capture the old window size');
  finishResize();
  await entering;
  tree = await h.flush();
  assert.deepEqual(h.fullscreen, ['element on']);
  h.tauriWindow.setFullscreen = async () => { throw new Error('permission denied'); };
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  tree = await h.flush();
  assert.match(text(tree), /Couldn't leave fullscreen\. Try again\./);
  control(tree, 'Full screen').props.onClick();
  tree = await h.flush();
  assert.doesNotMatch(text(tree), /permission denied/);
});

test('player receives trusted progress, jumps to moments and shows a failed embed with a way out', () => {
  const vod = { ...ahriVsZedVods[0], fixture: undefined, videoId: 'A_b-cD12345' };
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  let tree = h.render({ vod, seek: null });
  const iframe = nodes(tree).find(node => node.type === 'iframe');
  assert.match(iframe.props.src, /controls=1&fs=0.*origin=http%3A%2F%2Ftauri.localhost/);
  iframe.props.onLoad();
  assert.deepEqual(h.messages.pop(), { data: { event: 'listening', id: 1 }, origin: youtube.YOUTUBE_ORIGIN });
  h.receive({ source: h.contentWindow, origin: 'https://evil.io', data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 99 } }) });
  assert.ok(timeline(h.render()).props.disabled);
  h.timers.get('timeout')();
  tree = h.render();
  assert.match(text(tree), /Video unavailable or slow to load/);
  assert.equal(nodes(tree).find(node => node.type === 'source-button').props.url, 'https://www.youtube.com/watch?v=A_b-cD12345&t=0', 'the notice offers YouTube itself');
  assert.equal(timeline(tree), undefined, 'no rail without the player connection');
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: 'infoDelivery', info: { currentTime: 184, duration: 1746, playerState: 1 } }) });
  tree = h.render();
  assert.doesNotMatch(text(tree), /Video unavailable/);
  assert.deepEqual([timeline(tree).props.disabled, timeline(tree).props.current, timeline(tree).props.duration], [false, 184, 1746]);
  timeline(tree).props.onJump(412);
  assert.equal(h.messages.pop().data.func, 'playVideo');
  assert.deepEqual(h.messages.pop().data.args, [412, true]);
  assert.equal(timeline(h.render()).props.current, 412, 'jumps show on the rail immediately');
  h.render({ vod, seek: { moment: vod.moments[1], serial: 1 } });
  assert.equal(h.messages.pop().data.func, 'playVideo');
  assert.deepEqual(h.messages.pop().data.args, [vod.moments[1].atSec, true]);
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: 'onError', info: 150 }) });
  assert.match(text(h.render()), /Video unavailable or slow to load/, 'an embed error shows the notice too');
  h.unmount();
  assert.equal(h.timers.size, 0);
});

test('a VOD without moments gets no rail and no sidebar; one with moments gets both, and fullscreen renders video only', async () => {
  const sidebar = 'key-moments';
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  let tree = h.render({ vod: { ...realVod, moments: [] }, seek: null, header: 'header', children: sidebar });
  assert.equal(timeline(tree), undefined);
  assert.equal(nodes(tree).some(node => node.props.className === 'mv-side'), false, 'the picture takes the full width');
  assert.equal(tree.props.style['--mv-bars'], 1, 'a slim bar under the picture keeps fullscreen bottom right');
  assert.ok(control(tree, 'Full screen'));
  assert.equal(control(tree, 'Show key moments'), undefined, 'no moments, nothing to reopen');
  tree = h.render({ vod: realVod, seek: null, header: 'header', children: sidebar });
  assert.ok(timeline(tree));
  assert.equal(tree.props.style['--mv-bars'], 1);
  assert.equal(text(nodes(tree).find(node => node.props.className === 'mv-side')), sidebar);
  control(tree, 'Full screen').props.onClick();
  tree = await h.flush();
  assert.equal(nodes(tree).some(node => node.type === 'header'), false, 'fullscreen drops the page header');
  assert.equal(nodes(tree).some(node => ['mv-rail-row', 'mv-side', 'mv-notice'].includes(node.props.className)), false);
  assert.equal(timeline(tree), undefined);
  assert.equal(tree.props.style['--mv-bars'], 0);
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  tree = await h.flush();
  assert.ok(timeline(tree));
  assert.ok(nodes(tree).some(node => node.props.className === 'mv-side'));
  h.render({ vod: realVod, seek: null, mini: true, header: 'header', children: sidebar });
  tree = await h.flush();
  assert.deepEqual([timeline(tree), nodes(tree).some(node => node.props.className === 'mv-watch-header' || node.props.className === 'mv-side')], [undefined, false], 'the mini player is just the video');
});

test('the player header shows the facts once and the sidebar only exists with moments', async () => {
  const vod = { ...ahriVsZedVods[0], player: 'Peng', team: 'MKOI', rankClaim: 'EUW Challenger', result: 'W', uploaded: '2020-03-04' };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod, { ...ahriVsZedVods[1], moments: [] }]);
  h.render(props);
  let tree = await h.flush();
  rows(tree)[0].props.onClick();
  tree = h.render();
  const facts = nodes(tree).find(node => node.type?.name === 'VodFacts');
  assert.equal(text(facts.type(facts.props)), `Patch ${vod.patch}Mar 4, 2020`);
  assert.equal(text(nodes(tree).find(node => node.props.className === 'mv-chapters').props.children[0]), `Key moments${vod.moments.length} [ ] jump F fullscreen`, 'the count appears once, in the sidebar header');
  assert.doesNotMatch(text(tree), /Match room|Match story|Match timeline/);
  nodes(tree).find(node => node.props.className === 'mv-back').props.onClick();
  tree = h.render();
  rows(tree)[1].props.onClick();
  tree = h.render();
  assert.equal(nodes(tree).some(node => node.props.className === 'mv-chapters'), false);
});

test("player identity shows a pro's desktop team logo and an unnamed player's rank crest; a named solo player's rank sits in the facts", () => {
  const h = harness("./VodPlayer.tsx", "VodPlayer");
  let tree = h.render({ vod: { ...ahriVsZedVods[0], team: "T1" } });
  const team = nodes(tree).find(node => node.type === "team-logo");
  assert.equal(team.props.team, "T1");
  assert.equal(team.props.mode, "desktop");
  assert.equal(nodes(tree).some(node => node.type === "rank-crest"), false);
  tree = h.render({ vod: { ...ahriVsZedVods[0], team: undefined, rankClaim: "Grandmaster" } });
  assert.equal(nodes(tree).some(node => node.type === "team-logo" || node.type === "rank-crest"), false);
  tree = h.render({ vod: { ...ahriVsZedVods[0], player: undefined, team: undefined, rankClaim: "Grandmaster" } });
  const crest = nodes(tree).find(node => node.type === "rank-crest");
  assert.equal(crest.props.tier, "grandmaster");
  assert.equal(crest.props.mode, "desktop");
});

test("missing and failed player photos show initials rather than a broken image", () => {
  const h = harness("./VodPlayer.tsx", "VodPlayer");
  const vod = { ...ahriVsZedVods[0], player: "Fixture Pro 1" };
  const avatar = tree => nodes(tree).find(node => node.props.className === "mv-avatar");
  assert.equal(text(avatar(h.render({ vod }))), "FP");
  photos["Fixture Pro 1"] = "data:image/png;base64,AAAA";
  const image = nodes(h.render({ vod })).find(node => node.type === "img");
  delete photos["Fixture Pro 1"];
  assert.equal(image.props.src, "data:image/png;base64,AAAA", "the CDN headshot fills the avatar");
  image.props.onError();
  const failed = h.render();
  assert.equal(nodes(failed).some(node => node.type === "img"), false);
  assert.equal(text(avatar(failed)), "FP");
});

test("an empty champion library asks for another champion without filters", async () => {
  const h = harness("./MatchupVods.tsx", "MatchupVods", [], []);
  h.render({ ...props, enemy: undefined, lane: undefined });
  const tree = await h.flush();
  assert.match(text(tree), /No Ahri VODs yet./);
  assert.equal(nodes(tree).some(node => node.props.className === "mv-filters"), true);
});

const rows = tree => nodes(tree).filter(node => node.props.className === "mv-vod-row");
const labelled = (tree, label) => nodes(tree).find(node => node.props?.label === label && node.props.onChange);

test("the library pages a large matchup list and filters every Ahri VOD across opponents", async () => {
  const { ahriChampionVods: every } = await import("./fixtures/ahriChampionVods.ts");
  const zed = every.filter(vod => vod.enemy === 238 && vod.lane === "mid");
  const h = harness("./MatchupVods.tsx", "MatchupVods", zed, every);
  h.render({ ...props, enemy: undefined, lane: undefined });
  let tree = await h.flush();
  assert.equal(rows(tree).length, 60, "a long list renders its first step only");
  assert.equal(text(nodes(tree).find(node => node.props.className === "mv-match-count")), `${every.length.toLocaleString("en")} VODs`);
  assert.ok(labelled(tree, "Opponent"));
  const patches = rows(tree).map(row => every.find(vod => logic.vodKey(vod) === row.props["data-vod-id"]).patch);
  assert.ok(patches.every((patch, i) => !i || logic.comparePatch(patches[i - 1], patch) >= 0), "newest patch first by default");
  nodes(tree).find(node => node.type === "near-end").props.onNear();
  tree = h.render();
  assert.equal(rows(tree).length, 120, "scrolling near the end renders the next step");

  assert.match(text(tree), /VODs/);
  assert.equal(text(nodes(tree).find(node => node.props.className === "mv-match-count")), `${every.length.toLocaleString("en")} VODs`);
  assert.equal(rows(tree).length, 120, "paging retains the next step");
  const opponents = labelled(tree, "Opponent").props.options;
  assert.deepEqual([opponents[1].label, opponents[1].count], ["Zed", zed.length + every.filter(vod => vod.enemy === 238 && vod.lane !== "mid").length], "opponents are ordered by games, with portraits and a separate count");
  assert.equal(opponents[1].icon.props.id, 238);

  labelled(tree, "Opponent").props.onChange("157");
  labelled(tree, "Players").props.onChange(true);
  labelled(tree, "Rank").props.onChange("grandmaster");
  tree = h.render();
  const filters = { ...logic.ANY_VOD, enemy: 157, named: true, tier: "grandmaster" };
  const expected = logic.filterVods(every, filters);
  assert.ok(expected.length > 1);
  assert.deepEqual(rows(tree).map(row => row.props["data-vod-id"]), expected.slice(0, 60).map(vod => logic.vodKey(vod)));
  assert.equal(text(nodes(tree).find(node => node.props.className === "mv-match-count")), `${expected.length.toLocaleString("en")} VODs`);
  assert.deepEqual(labelled(tree, "Players").props.options.map(option => option[2]),
    [false, true].map(named => every.filter(vod => logic.vodMatches(vod, { ...filters, named })).length), "each option counts what choosing it would show");
  assert.ok(rows(tree).every(row => /vs Yasuo/.test(row.props["aria-label"])));

  labelled(tree, "Patch").props.onChange("1.1");
  tree = h.render();
  assert.match(text(tree), /No VODs match these filters/);
  nodes(tree).find(node => node.props.className === "mv-text-button").props.onClick();
  tree = h.render();
  assert.equal(rows(tree).length, 60);
  assert.equal(labelled(tree, "Sort"), undefined, "VODs are always newest patch first");
  assert.equal(labelled(tree, "Opponent").props.value, "0");
});

test("a VOD from another matchup keeps its moments but cannot open this matchup's guide", async () => {
  const other = { ...ahriVsZedVods[0], enemy: 157, lane: "mid" }, same = { ...ahriVsZedVods[1], enemy: 238, lane: "mid" };
  const h = harness("./MatchupVods.tsx", "MatchupVods", [], [other, same]);
  h.render(props);
  let tree = await h.flush();
  labelled(tree, "Champion");
  nodes(tree).find(node => node.props.className === 'mv-matchup-scope').props.children[1].props.onClick();
  tree = h.render();
  const open = id => { rows(tree).find(row => row.props["data-vod-id"] === id).props.onClick(); return h.render(); };
  let player = open(logic.vodKey(other));
  assert.ok(nodes(player).some(node => node.props.className === "mv-moment"));
  assert.equal(nodes(player).some(node => node.props.className === "mv-section-link"), false);
  nodes(player).find(node => node.props.className === "mv-back").props.onClick();
  tree = h.render();
  player = open(logic.vodKey(same));
  assert.ok(nodes(player).some(node => node.props.className === "mv-section-link"));
});

test("segment end leaves fullscreen before showing actions below the video", async () => {
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  let tree = h.render({ vod: { ...realVod, startSec: 100, endSec: 900 }, seek: null, children: 'moments' });
  control(tree, 'Full screen').props.onClick();
  tree = await h.flush();
  assert.equal(nodes(tree).some(n => n.type === 'button' || n.props.className === 'mv-side'), false);
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: { event: 'infoDelivery', info: { currentTime: 901, playerState: 1 } } });
  h.render();
  tree = await h.flush();
  assert.doesNotMatch(tree.props.className, /is-fullscreen/);
  assert.ok(h.messages.some(m => m.data.func === 'pauseVideo'));
  assert.match(text(tree), /Game over/);
  assert.equal(nodes(nodes(tree).find(n => n.props.className === 'mv-frame mv-embed')).some(n => n.props.className === 'mv-game-over'), false);
});

test("a maximized window is restored before fullscreen and maximized again after it", async () => {
  const h = harness("./YoutubeVodPlayer.tsx", "YoutubeVodPlayer");
  h.tauriWindow.maximized = true;
  let tree = h.render({ vod: realVod, seek: null });
  control(tree, "Full screen").props.onClick();
  tree = await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ["unmaximize", "window on", "element on"], "a maximized borderless window would keep its taskbar-high gap");
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  tree = await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ["element off", "window off", "maximize"]);
  control(tree, "Full screen").props.onClick();
  tree = await h.flush();
  tree.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} });
  await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ["unmaximize", "window on", "element on", "element off", "window off", "maximize"]);
  h.tauriWindow.maximized = false;
  control(h.render(), "Full screen").props.onClick();
  await h.flush();
  assert.deepEqual(h.fullscreen.splice(0), ["window on", "element on"], "a normal window is left as it is");
});

test("opening a guide from a VOD starts on the requested slide", () => {
  const h = harness("./MatchupGuideCarousel.tsx", "MatchupGuideCarousel");
  const tree = h.render({ ...props, initialSection: "mid-lane", guide: null, loading: false, abilities: {}, tier: "emerald_plus", matchup: null });
  assert.equal(text(nodes(tree).find(node => node.props.role === "tab" && node.props["aria-selected"])), "Mid lane");
  assert.equal(nodes(tree).filter(node => node.props.role === "tabpanel" && !node.props.hidden).length, 1);
});

test("general fallback warns that tips are not specific to the selected matchup", () => {
  const guide = { champion: 103, lane: "mid", keyTips: [] };
  const h = harness("./MatchupGuideCarousel.tsx", "MatchupGuideCarousel");
  const tree = h.render({ ...props, guide, loading: false, abilities: {}, tier: "emerald_plus", matchup: null });
  const banner = nodes(tree).find(n => n.props.role === "status");
  assert.equal(text(banner), "No Ahri vs Zed guide yet. Showing the general Ahri guide, so tips aren't specific to this matchup.");
  assert.match(banner.props.className, /ui-notice is-warn/);
  assert.equal(nodes(banner).find(n => n.type === "triangle-alert").props["aria-hidden"], true);
  assert.equal(nodes(banner).some(n => n.type === "button"), false);
  assert.equal(nodes(tree).find(n => n.type === "summary").props.guide, guide);
  const content = nodes(tree).filter(n => n.type === "guide-content");
  assert.equal(content.length, 4);
  assert.equal(content[0].props.section, "overview");
  assert.equal(content[0].props.showAuthors, false, "the summary already credits the authors");
  for (const guide of [{ champion: 103, enemy: 238, keyTips: [] }, null]) {
    const tree = h.render({ ...props, guide, loading: false, abilities: {}, tier: "emerald_plus", matchup: null });
    assert.equal(nodes(tree).some(n => n.props.role === "status"), false);
  }
});

test("compact VOD action uses the primary shared button and emphasizes the count", async () => {
  const opened = [];
  const h = harness("./MatchupVodEntry.tsx", "MatchupVodEntry");
  h.render({ ...props, compact: true, onWatch: request => opened.push(request) });
  const tree = await h.flush();
  const button = nodes(tree).find(n => n.type === "shared-button");
  assert.equal(button.props.variant, "secondary");
  assert.equal(text(button), `Watch ${ahriVsZedVods.length} VODs`);
  assert.equal(text(nodes(button).find(n => n.type === "b")), String(ahriVsZedVods.length));
  assert.equal(nodes(button).find(n => n.type === "play").props["aria-hidden"], true);
  button.props.onClick();
  assert.deepEqual(opened, [{ champion: props.champion, enemy: props.enemy, lane: props.lane }]);
});

test("library rows show the player or rank and region, a result badge and moments only when known", async () => {
  const named = { ...ahriVsZedVods[0], videoId: "named-row-1", title: "(MKOI Peng) Ahri Mid vs Zed - EUW Challenger Patch 26.19", player: "Peng", team: "MKOI", result: "W", rankClaim: "Challenger" };
  const unnamed = { ...ahriVsZedVods[0], videoId: "plain-row-1", title: "Ahri Mid vs Zed - KR Master Patch 26.18", player: "?", team: undefined, result: undefined, rankClaim: "Master", patch: "26.18", moments: [] };
  const h = harness("./MatchupVods.tsx", "MatchupVods", [named, unnamed]);
  h.render(props);
  const tree = await h.flush();
  const [first, second] = rows(tree);
  assert.equal(text(nodes(tree).find(node => node.props.className === "mv-vod-head").props.children.at(-1)), "Result");
  assert.equal(nodes(tree).find(node => node.props.children === first).props.label, named.title, "the full title stays available as a tooltip");
  assert.equal(first.props["data-result"], "win");
  assert.match(first.props["aria-label"], /^Watch Peng \(MKOI\), Ahri vs Zed, Mid\. EUW Challenger, patch /);
  assert.equal(text(nodes(first).find(node => node.type === "strong")), "Peng");
  assert.equal(text(nodes(first).find(node => node.props.className === "mv-team-tag")), "MKOI");
  assert.equal(text(nodes(first).find(node => node.props.className === "mv-cell-rank")), "ChallengerEUW");
  assert.equal(text(nodes(first).find(node => node.props.className === "mv-result-badge is-win")), "Win");
  const thumbnail = nodes(first).find(node => node.type?.name === "RowThumb");
  const thumbTree = harness('./MatchupVods.tsx', 'RowThumb').render(thumbnail.props);
  assert.equal(text(nodes(thumbTree).find(node => node.props.className === "mv-thumb-moments")), String(named.moments.length));
  assert.ok(first.props["aria-label"].includes(`${named.moments.length} key moments`));
  assert.equal(text(nodes(first).find(node => node.props.className === "mv-cell-chips")), "Win");
  assert.equal(text(nodes(second).find(node => node.type === "strong")), "Ranked replay", "an unknown player is labelled as a replay");
  assert.equal(nodes(second).find(node => node.type === "strong").props.className, "is-unnamed");
  assert.equal(text(nodes(second).find(node => node.props.className === "mv-cell-rank")), "MasterKR");
  assert.equal(second.props["data-result"], undefined);
  assert.equal(nodes(second).some(node => String(node.props.className).startsWith("mv-result-badge")), false, "no result shows nothing, not a dash");
  const emptyThumb = nodes(second).find(node => node.type?.name === "RowThumb");
  assert.equal(nodes(harness('./MatchupVods.tsx', 'RowThumb').render(emptyThumb.props)).some(node => node.props.className === "mv-thumb-moments"), false, "zero moments shows nothing");
  assert.doesNotMatch(text(second), /Unlisted|–/);
});


test("banner filters stay available below and above eight VODs", async () => {
  for (const count of [7, 8]) {
    const list = Array.from({ length: count }, (_, i) => ({ ...ahriVsZedVods[0], videoId: `count-${i}`, enemy: 238, lane: "mid" }));
    const h = harness('./MatchupVods.tsx', 'MatchupVods', list, list);
    h.render(props);
    const tree = await h.flush();
    assert.equal(nodes(tree).some(node => node.props.label === 'Players'), true);
  }
});


test("opponent side is separate, labelled, restricted to the same lane and cannot link the guide", async () => {
  const own = { ...ahriVsZedVods[0], enemy: 238, lane: 'mid' };
  const other = { ...own, videoId: 'reverse-mid', enemy: 103 };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [], [own, other, { ...other, videoId: 'reverse-top', lane: 'top' }]);
  h.render(props);
  let tree = await h.flush();
  assert.equal(rows(tree).length, 1);
  const perspective = labelled(tree, 'Perspective');
  assert.equal(perspective.props.options[1][1], 'From Zed’s side');
  assert.equal(perspective.props.options[1][2], 1);
  perspective.props.onChange(true);
  tree = h.render();
  assert.deepEqual(rows(tree).map(row => row.props['data-vod-id']), ['reverse-mid@0']);
  assert.equal(nodes(tree).find(node => node.props.className === 'mv-vod-list').props['aria-label'], 'From Zed’s side');
  rows(tree)[0].props.onClick(); tree = h.render();
  assert.equal(nodes(tree).some(node => node.props.className === 'mv-section-link'), false);
});

test("estimated patch tooltip and upload age are visible on the row", async () => {
  const vod = { ...ahriVsZedVods[0], patchEstimated: true, uploaded: '2020-03-04' };
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod]);
  h.render(props);
  const tree = await h.flush();
  assert.match(text(rows(tree)[0]), /26.21est\..*Mar 4, 2020/);
  assert.ok(nodes(tree).some(node => node.type === 'tooltip' && node.props.label === 'Estimated from the upload date'));
});

test("champion picker hands the selected champion to the section", async () => {
  const chosen = [];
  const h = harness('./MatchupVods.tsx', 'MatchupVods');
  h.render({ ...props, onChampionChange: champion => chosen.push(champion) });
  const tree = await h.flush();
  labelled(tree, 'Champion').props.onChange('238');
  assert.deepEqual(chosen, [{ id: 238, name: 'Zed' }]);
});

test("matchup entry opens the exact champion, opponent and lane or browses all when empty", async () => {
  for (const vods of [ahriVsZedVods, []]) {
    const opened = [];
    const h = harness('./MatchupVodEntry.tsx', 'MatchupVodEntry', vods);
    h.render({ ...props, onWatch: request => opened.push(request) });
    const tree = await h.flush();
    assert.match(text(tree), vods.length ? /5 VODs for Ahri vs ZedWatch/ : /No VODs for this matchupBrowse all Ahri VODs/);
    nodes(tree).find(node => node.type === 'button').props.onClick();
    assert.deepEqual(opened, [vods.length ? { champion: props.champion, enemy: props.enemy, lane: 'mid' } : { champion: props.champion }]);
  }
});


test("a small matchup keeps banner filters in a large champion library", async () => {
  const list = Array.from({ length: 10 }, (_, i) => ({ ...ahriVsZedVods[0], videoId: `scope-${i}`, enemy: i < 7 ? 238 : 157, lane: 'mid' }));
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [], list);
  h.render(props);
  let tree = await h.flush();
  assert.equal(rows(tree).length, 7);
  assert.equal(nodes(tree).some(node => node.props.className === 'mv-filters'), true);
  nodes(tree).find(node => node.props.className === 'mv-matchup-scope').props.children[1].props.onClick();
  tree = h.render();
  assert.equal(rows(tree).length, 10);
  assert.ok(nodes(tree).some(node => node.props.className === 'mv-filters'));
});


test("all champions is the neutral default with sorted paging and both champion portraits", async () => {
  const all = Array.from({ length: 65 }, (_, i) => ({ ...ahriVsZedVods[0], videoId: `all-${i}`, champion: i % 2 ? 238 : 103, enemy: i % 2 ? 103 : 238, lane: 'mid', patch: i === 64 ? '26.22' : '26.21' }));
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [], all);
  h.render({ ...props, champion: null, enemy: undefined, lane: undefined });
  let tree = await h.flush();
  assert.equal(labelled(tree, 'Champion').props.value, '0');
  assert.equal(labelled(tree, 'Champion').props.options[0].label, 'All champions');
  assert.equal(rows(tree).length, 60);
  assert.equal(rows(tree)[0].props['data-vod-id'], 'all-64@0');
  assert.match(text(rows(tree)[0]), /Ahri vs Zed.*Mid/);
  assert.deepEqual(nodes(rows(tree)[0]).filter(n => n.type === 'champion-icon').map(n => n.props.id), [103, 238]);
  assert.equal(labelled(tree, 'Perspective'), undefined);
  nodes(tree).find(n => n.type === 'near-end').props.onNear();
  tree = h.render();
  assert.equal(rows(tree).length, 65);
});

test("clearing Champion requests all VODs and reverse controls require both filters", async () => {
  const changes = [];
  const list = Array.from({ length: 9 }, (_, i) => ({ ...ahriVsZedVods[0], videoId: `clear-${i}`, enemy: 238, lane: 'mid' }));
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [], list);
  h.render({ ...props, onChampionChange: champion => changes.push(champion) });
  let tree = await h.flush();
  assert.equal(labelled(tree, 'Perspective'), undefined);
  labelled(tree, 'Champion').props.onChange('0');
  assert.deepEqual(changes, [null]);
  h.render({ ...props, champion: null, enemy: undefined, lane: undefined });
  tree = await h.flush();
  assert.equal(labelled(tree, 'Perspective'), undefined);
  labelled(tree, 'Opponent').props.onChange('238');
  tree = h.render();
  assert.equal(labelled(tree, 'Perspective'), undefined, 'opponent alone does not offer a reverse perspective');
  h.render({ ...props, enemy: undefined, lane: undefined });
  tree = await h.flush();
  assert.equal(labelled(tree, 'Perspective'), undefined, 'champion alone does not offer a reverse perspective');
});


test("returning to all champions preserves playback and the Watch guide context", async () => {
  const vod = { ...ahriVsZedVods[0], fixture: undefined, videoId: 'A_b-cD12345', champion: 103, enemy: 238, lane: 'mid' };
  const opened = [];
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [], [vod]);
  h.render({ ...props, onGuideSection: (section, watch) => opened.push({ section, watch }) });
  let tree = await h.flush();
  rows(tree)[0].props.onClick(); h.render();
  h.render({ ...props, champion: null, enemy: undefined, lane: undefined, onGuideSection: (section, watch) => opened.push({ section, watch }) });
  tree = await h.flush();
  assert.equal(nodes(tree).find(n => n.type === 'youtube-player').props.vod.videoId, vod.videoId);
  nodes(tree).find(n => n.props.className === 'mv-section-link').props.onClick();
  assert.deepEqual(opened[0].watch, { champion: props.champion, enemy: props.enemy, lane: 'mid' });
  nodes(tree).find(n => n.props.className === 'mv-back').props.onClick();
  tree = h.render();
  assert.equal(labelled(tree, 'Champion').props.value, '0');
});

test("two segments of one stream are two rows, streamer badge and filter work, and vs-any rows show vs any", async () => {
  const segA = { ...realVod, format: "stream", cam: true, startSec: 100, endSec: 900, durationSec: 3600, moments: [{ atSec: 200, label: "Seg A moment" }] };
  const segB = { ...realVod, format: "stream", startSec: 1000, endSec: 1700, durationSec: 3600, moments: [{ atSec: 1100, label: "Seg B moment" }] };
  const anyVod = { ...realVod, videoId: "B_c-dE23456", enemy: undefined, format: "stream", moments: [] };
  const fillers = Array.from({ length: 6 }, (_, i) => ({ ...realVod, videoId: `fillerSeg${i}1`, format: "stream", moments: [] }));
  const pool = [segA, segB, anyVod, ...fillers];
  const h = harness("./MatchupVods.tsx", "MatchupVods", pool, pool.map(v => ({ ...v, champion: 103 })));
  h.render({ ...props, enemy: undefined, lane: undefined });
  let tree = await h.flush();
  // The matchup-scoped request still sets an enemy filter via props? No: enemy undefined, so all three show.
  assert.deepEqual(rows(tree).map(row => row.props["data-vod-id"]).slice(0, 3), [logic.vodKey(segA), logic.vodKey(segB), logic.vodKey(anyVod)]);
  assert.match(text(tree), /Streamer/);
  assert.match(text(tree), /vs any/);
  const streamer = nodes(tree).find(node => node.props["aria-label"] === "Streamers");
  assert.ok(streamer, "streamer filter renders when the pool has a stream VOD");
  streamer.props.onClick();
  tree = h.render();
  assert.equal(rows(tree).length, 9, "every pooled VOD is a stream");
  // Opening the second segment keys the player by its segment, not the bare video.
  rows(tree).find(row => row.props["data-vod-id"] === logic.vodKey(segB)).props.onClick();
  tree = h.render();
  const player = nodes(tree).find(node => node.type === "youtube-player");
  assert.equal(player.props.vod.startSec, 1000);
  const identity = harness("./VodPlayer.tsx", "VodPlayer").render({ vod: segB });
  assert.match(text(identity), /Streamer/);
  assert.equal(nodes(identity).some(node => node.props.className === "mv-cam-dot"), false, "no cam indicator without cam");
  const camIdentity = harness("./VodPlayer.tsx", "VodPlayer").render({ vod: segA });
  assert.match(text(camIdentity), /Streamer/);
  assert.ok(nodes(camIdentity).some(node => node.props.className === "mv-cam-dot"), "cam indicator shows in the player header");
});

test("segment playback clamps seeks, snaps back before the start and pauses at the end", () => {
  const vod = { ...realVod, format: "stream", startSec: 100, endSec: 900, durationSec: 3600, moments: [{ atSec: 200, label: "In segment" }, { atSec: 800, label: "Late" }] };
  const h = harness("./YoutubeVodPlayer.tsx", "YoutubeVodPlayer");
  let tree = h.render({ vod, seek: null });
  const iframe = nodes(tree).find(node => node.type === "iframe");
  assert.match(iframe.props.src, /start=100/);
  assert.doesNotMatch(iframe.props.src, /end=/);
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 500, duration: 3600, playerState: 1 } }) });
  tree = h.render();
  assert.deepEqual([timeline(tree).props.duration, timeline(tree).props.start], [800, 100], "the rail windows to the segment");
  timeline(tree).props.onJump(50);
  assert.equal(h.messages.pop().data.func, "playVideo");
  assert.deepEqual(h.messages.pop().data.args, [100, true], "a jump before the segment clamps to its start");
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 10, duration: 3600, playerState: 1 } }) });
  h.render();
  assert.deepEqual(h.messages.pop().data.args, [100, true], "scrubbing before the segment snaps back on the next tick");
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({ event: "infoDelivery", info: { currentTime: 950, duration: 3600, playerState: 1 } }) });
  h.render();
  assert.equal(h.messages.pop().data.func, "pauseVideo", "playing past the end pauses");
  let ended = h.render();
  assert.match(text(ended), /Game over/);
  nodes(ended).find(node => node.type === 'button' && text(node) === 'Keep watching').props.onClick();
  h.render(); h.messages.length = 0;
  h.receive({ source: h.contentWindow, origin: youtube.YOUTUBE_ORIGIN, data: JSON.stringify({event:'infoDelivery',info:{currentTime:10,playerState:1}}) });
  h.render(); assert.equal(h.messages.length, 0, 'Keep watching releases both clamps');
  assert.doesNotMatch(text(h.render()), /Game over/);
});

test('narrow default collapses moments while an explicit open preference wins', () => {
  const storage = globalThis.localStorage;
  try {
    globalThis.localStorage = { getItem: () => null };
    const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
    h.browser.innerWidth = 1280;
    const tree = h.render({vod:ahriVsZedVods[0],seek:null,children:'moments'});
    assert.equal(nodes(tree).some(n => n.props.className === 'mv-side'), false);
    globalThis.localStorage = { getItem: () => '0' };
    const open = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer').render({vod:ahriVsZedVods[0],seek:null,children:'moments'});
    assert.equal(nodes(open).some(n => n.props.className === 'mv-side'), true);
  } finally { globalThis.localStorage = storage; }
});

test('segment actions offer the supplied next game action', () => {
  let next = 0;
  const h = harness('./YoutubeVodPlayer.tsx', 'YoutubeVodPlayer');
  h.render({vod:{...ahriVsZedVods[0],videoId:'A_b-cD12345',fixture:false,startSec:100,endSec:900},seek:null,onNextGame:()=>next++});
  h.receive({source:h.contentWindow,origin:youtube.YOUTUBE_ORIGIN,data:JSON.stringify({event:'infoDelivery',info:{currentTime:901,playerState:1}})});
  h.render();
  nodes(h.render()).find(n=>n.type==='button' && text(n)==='Next game').props.onClick();
  assert.equal(next,1);
});

test("thumbnail URLs exclude fixtures and invalid IDs", () => {
  for (const vod of [{videoId: "fixture-x"}, {videoId: "1234567890"}, {videoId: "A_b-cD12345", fixture: true}]) assert.equal(logic.vodThumbnail(vod), null);
  assert.equal(logic.vodThumbnail({videoId: "A_b-cD12345"}), "https://i.ytimg.com/vi/A_b-cD12345/mqdefault.jpg");
});
test("spoken label includes segment, facecam, estimated patch and singular moment", () => {
 const vod = {...ahriVsZedVods[0], player: "Peng", team: "MKOI", format: "stream", cam: true, patch: "26.21", patchEstimated: true, startSec: 100, endSec: 200, moments: [{atSec: 120, label: "Trade"}]};
 const label = logic.vodLabel(vod, {champion: "Ahri", enemy: null, lane: "Mid"}, new Date());
 for (const part of ["streamer with facecam", "vs any opponent", "patch 26.21 (estimated)", "1 key moment.", "(game segment)"]) assert.ok(label.includes(part));
});
test("thumbnail uses enemy splash for missing, failed and placeholder stills, with moments on every thumbnail", () => {
 const vod = {...ahriVsZedVods[0], champion: 103, enemy: 238, videoId: "A_b-cD12345", fixture: false};
 const assertBadge = tree => {
   assert.equal(tree.props['aria-hidden'], true);
   const badge = nodes(tree).find(n => n.props.className === 'mv-thumb-moments');
   assert.equal(text(badge), String(vod.moments.length));
   assert.ok(nodes(badge).some(n => n.type === 'flag'));
   assert.ok(nodes(tree).some(n => n.props.className === 'mv-thumb-play'));
   assert.ok(nodes(tree).some(n => n.props.className === 'mv-cell-length'));
 };
 for (const failure of ['placeholder', 'error']) {
   const h = harness('./MatchupVods.tsx', 'RowThumb');
   let tree = h.render({vod, row: logic.vodRow(vod)});
   const img = nodes(tree).find(n => n.type === 'img');
   assert.equal(img.props.src, logic.vodThumbnail(vod));
   img.props.onLoad({currentTarget: {naturalWidth: 320}});
   assert.equal(nodes(h.render()).find(n => n.type === 'img').props.src, logic.vodThumbnail(vod));
   assertBadge(tree);
   if (failure === 'placeholder') img.props.onLoad({currentTarget: {naturalWidth: 120}});
   else img.props.onError();
   tree = h.render();
   assert.equal(nodes(tree).find(n => n.type === 'img').props.src, '/art/splash-238.jpg');
   assertBadge(tree);
 }
 for (const enemy of [238, undefined, 0]) {
   const fixture = harness('./MatchupVods.tsx', 'RowThumb').render({vod: {...vod, enemy, fixture: true}, row: logic.vodRow(vod)});
   assert.equal(nodes(fixture).find(n => n.type === 'img').props.src, `/art/splash-${enemy || 103}.jpg`);
   assertBadge(fixture);
 }
});

test("wide rows lead with both matchup portraits, lane and the full spoken label", async () => {
 const vod = {...ahriVsZedVods[0], champion: 103, enemy: 238, lane: "mid"};
 const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod], [vod]);
 h.render({...props, enemy: undefined});
 const tree = await h.flush(), row = rows(tree)[0];
 const matchup = nodes(row).find(n => n.props.className === 'mv-cell-matchup');
 assert.equal(nodes(matchup).filter(n => n.type === 'champion-icon').length, 2);
 assert.match(text(matchup), /Ahri vs ZedMid/);
 assert.match(row.props['aria-label'], /Ahri vs Zed, Mid\./);
});

test("unknown opponents use the helmet in rows and the header, with segment length first", async () => {
  const vod = {...ahriVsZedVods[0], champion: 103, enemy: undefined, lane: "mid", startSec: 100, endSec: 1872};
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [vod], [vod]);
  h.render({...props, enemy: undefined});
  let tree = await h.flush();
  assert.ok(nodes(rows(tree)[0]).some(n => n.type === 'champion-icon' && n.props.id === -1));
  rows(tree)[0].props.onClick();
  tree = h.render();
  const matchup = nodes(tree).find(n => n.props.className === 'mv-header-matchup');
  assert.equal(matchup.props['aria-label'], 'Ahri vs unknown opponent');
  assert.match(text(matchup), /Ahrivs\?/);
  assert.ok(nodes(matchup).some(n => n.type === 'champion-icon' && n.props.id === -1));
  assert.equal(text(nodes(tree).find(n => n.props.className === 'mv-header-length')), '29:32');
});

test("teamName maps VOD team tags to the logo CDN's full names and passes unknown tags through", async () => {
  const { teamName } = await import("./matchupVodModel.ts");
  assert.equal(teamName("HLE"), "Hanwha Life Esports");
  assert.equal(teamName("GEN"), "Gen.G Esports");
  assert.equal(teamName("Gen.G"), "Gen.G Esports");
  assert.equal(teamName("T1"), "T1");
  assert.equal(teamName("NIP"), "NIP");
});


test("champion banner uses splash art and lane buttons toggle their filter", async () => {
  const vods = [
    { ...realVod, champion: 103, enemy: 238, lane: 'mid' },
    { ...realVod, champion: 103, videoId: 'top-replay', enemy: 238, lane: 'top' },
  ];
  const h = harness('./MatchupVods.tsx', 'MatchupVods', vods, vods);
  h.render({ ...props, enemy: undefined, lane: undefined });
  let tree = await h.flush();
  assert.equal(nodes(tree).find(node => node.props.className === 'mv-banner-art').props.src, '/art/splash-103.jpg');
  assert.equal(labelled(tree, 'Champion').props.trigger, 'Ahri');
  assert.deepEqual(labelled(tree, 'Players').props.options.map(option => option[1]), ['All', 'Pros']);
  assert.equal(labelled(tree, 'Players').props.options[1][3], 'Pros and well-known streamers');
  const lane = () => nodes(tree).find(node => node.type === 'button' && node.props['aria-label'] === 'Top');
  assert.ok(nodes(lane()).some(node => node.type === 'role-icon' && node.props.role === 'top'));
  lane().props.onClick(); tree = h.render();
  assert.equal(lane().props['aria-pressed'], true);
  assert.deepEqual(rows(tree).map(row => row.props['data-vod-id']), ['top-replay@0']);
  lane().props.onClick(); tree = h.render();
  assert.equal(lane().props['aria-pressed'], false);
  assert.equal(rows(tree).length, 2);
});

test("all-champion banner stays neutral and keeps filters available for a small library", async () => {
  const h = harness('./MatchupVods.tsx', 'MatchupVods', [realVod]);
  h.render({ ...props, champion: null, enemy: undefined, lane: undefined });
  const tree = await h.flush();
  assert.equal(nodes(tree).some(node => node.props.className === 'mv-banner-art'), false);
  assert.equal(labelled(tree, 'Champion').props.trigger, 'Choose champion');
  for (const label of ['Rank', 'Patch', 'Region', 'Players']) assert.ok(labelled(tree, label));
});


test("player header shows the patch number with a separate estimated tag", () => {
  const tree = harness('./MatchupVods.tsx', 'VodFacts').render({ vod: { ...realVod, patch: '26.21', patchEstimated: true } });
  assert.match(text(tree), /Patch 26\.21est\./);
  assert.doesNotMatch(text(tree), /~/);
  assert.ok(nodes(tree).some(node => node.type === 'tooltip' && node.props.label === 'Estimated from the upload date'));
  const known = harness('./MatchupVods.tsx', 'VodFacts').render({ vod: { ...realVod, patchEstimated: false } });
  assert.equal(nodes(known).some(node => node.props.className === 'mv-patch-estimate'), false);
});
