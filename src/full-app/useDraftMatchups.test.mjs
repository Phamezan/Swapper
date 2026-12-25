import { equal } from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";

function harness(invokeImpl) {
  const states = [], effects = [];
  const calls = [];
  let retries = 0, tick = 0, cursor = 0, pending = [], result;
  const changed = (a, b) => !a || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]));
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = typeof initial === "function" ? initial() : initial;
      return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }];
    },
    useRef(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = { current: initial };
      return states[i];
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (changed(effects[i]?.deps, deps)) pending.push(() => {
        effects[i]?.cleanup?.();
        effects[i] = { deps, cleanup: fn() };
      });
    },
    useMemo(fn, deps) {
      const i = cursor++;
      if (changed(effects[`m${i}`]?.deps, deps)) effects[`m${i}`] = { deps, value: fn() };
      return effects[`m${i}`].value;
    },
  };
  const modules = {
    react: hooks,
    "@tauri-apps/api/core": { invoke: async (...args) => { calls.push(args); return invokeImpl(...args); } },
    "../lib/retryReact": { useRetry: () => ({ tick, retry: () => { retries += 1; }, settled() {} }) },
  };
  const code = ts.transpileModule(readFileSync(new URL("./useDraftMatchups.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(key => modules[key] ?? {}, exports);
  const render = props => {
    cursor = 0;
    result = exports.useDraftMatchups(props.tier, props.requests);
    pending.splice(0).forEach(fn => fn());
    return result;
  };
  return {
    render,
    calls,
    retries: () => retries,
    advanceRetry: () => { tick += 1; },
    async flush() {
      for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve));
      return render({ tier: "emerald_plus", requests });
    },
  };
}

const requests = [{ key: "mid|top", championId: 103, role: "mid", vsRole: "top" }];

test("missing provider data is cached as no-data and never retried", async () => {
  const h = harness(async () => null);
  h.render({ tier: "emerald_plus", requests });
  await h.flush();
  equal(h.calls.length, 1);
  equal(h.retries(), 0);
  h.render({ tier: "emerald_plus", requests });
  await new Promise(resolve => setImmediate(resolve));
  equal(h.calls.length, 1, "no-data remains cached");
  equal(h.retries(), 0, "no-data does not schedule a retry");
});

test("a rejected fetch schedules a retry", async () => {
  const h = harness(async () => { throw new Error("offline"); });
  h.render({ tier: "emerald_plus", requests });
  await h.flush();
  equal(h.calls.length, 1);
  equal(h.retries(), 1);
});

test("stale rows stay visible until the scheduled retry returns fresh data", async () => {
  let fetches = 0;
  const h = harness(async () => ({
    championId: 103, role: "mid", vsRole: "top", avgWinPct: 51,
    stale: ++fetches === 1,
    rows: [{ championId: 54, winPct: 51, games: fetches * 100, delta: 1 }],
  }));
  h.render({ tier: "emerald_plus", requests });
  const stale = await h.flush();
  equal(stale.get("mid|top").stale, true);
  equal(h.retries(), 1);
  equal(h.calls.length, 1);
  h.advanceRetry();
  h.render({ tier: "emerald_plus", requests });
  const fresh = await h.flush();
  equal(fresh.get("mid|top").stale, false);
  equal(fresh.get("mid|top").rows[0].games, 200);
  equal(h.calls.length, 2);
});
