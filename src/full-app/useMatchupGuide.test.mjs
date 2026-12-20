import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";

function harness() {
  const states = [], effects = [], listeners = new Map(), requests = [];
  let cursor = 0, pending = [], args = [103, 238, "mid"];
  const hooks = {
    useState(initial) {
      const i = cursor++;
      if (!(i in states)) states[i] = initial;
      return [states[i], value => { states[i] = typeof value === "function" ? value(states[i]) : value; }];
    },
    useRef(initial) { return hooks.useState({ current: initial })[0]; },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!effects[i] || deps.some((value, j) => !Object.is(value, effects[i].deps[j]))) pending.push(() => {
        effects[i]?.cleanup?.(); effects[i] = { deps, cleanup: fn() };
      });
    },
  };
  const cache = new Map(), gens = new Map(), latest = new Map();
  let fetchCounter = 0;
  const hash = key => JSON.stringify(key);
  const useQuery = options => {
    const key = hash(options.queryKey);
    const enabled = options.enabled !== false;
    const generation = gens.get(key) ?? 0;
    hooks.useEffect(() => {
      if (!enabled) return;
      const id = ++fetchCounter;
      latest.set(key, id);
      // Query starts the request as soon as the observer mounts.
      let request;
      try { request = Promise.resolve(options.queryFn()); } catch (error) { request = Promise.reject(error); }
      request.then(data => {
        if (latest.get(key) === id) cache.set(key, data);
      }).catch(() => {});
    }, [key, enabled, generation]);
    return { data: enabled ? cache.get(key) : undefined, isPending: enabled && !cache.has(key) };
  };
  const client = {
    invalidateQueries: async ({ queryKey } = {}) => {
      const key = hash(queryKey);
      gens.set(key, (gens.get(key) ?? 0) + 1);
      cache.delete(key);
    },
  };
  const modules = {
    react: hooks,
    "@tanstack/react-query": { useQuery, useQueryClient: () => client },
    "@tauri-apps/api/core": { invoke: async () => [] },
    "@tauri-apps/api/event": { listen: async (name, callback) => {
      listeners.set(name, callback);
      return () => { if (listeners.get(name) === callback) listeners.delete(name); };
    } },
    "./loadMatchupGuide": { loadMatchupGuide: (...args) => new Promise(resolve => requests.push({ args, resolve })) },
    "../lib/queryClient": { DATA_STALE_MS: 1500000, isDegradedQuery: () => false },
  };
  const code = ts.transpileModule(readFileSync(new URL("./useMatchupGuide.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", code)(key => modules[key] ?? {}, exports);
  const render = next => { args = next ?? args; cursor = 0; const result = exports.useMatchupGuide(...args); pending.splice(0).forEach(fn => fn()); return result; };
  return { render, requests, listeners, async flush() { for (let i = 0; i < 8; i++) await new Promise(setImmediate); return render(); } };
}

test("record pushes refresh an open guide and older reads cannot replace the new record", async () => {
  const h = harness();
  h.render();
  await h.flush();
  assert.equal(typeof h.listeners.get("matchup_records_changed"), "function");
  h.listeners.get("matchup_records_changed")({ payload: null });
  await h.flush();
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve({ guide: null, record: { wins: 5, losses: 20 } });
  assert.deepEqual((await h.flush()).record, { wins: 5, losses: 20 });
  h.requests[0].resolve({ guide: null, record: null });
  assert.deepEqual((await h.flush()).record, { wins: 5, losses: 20 });
  h.render([0, 0, "mid"]);
  await h.flush();
  assert.equal(h.listeners.size, 0);
});

test("a record push during the first guide read restarts it and ignores the older result", async () => {
  const h = harness();
  h.render();
  assert.equal(h.requests.length, 1, "listener is registered before the first read");
  h.listeners.get("matchup_records_changed")({ payload: null });
  await h.flush();
  assert.equal(h.requests.length, 2);
  h.requests[1].resolve({ guide: null, record: { wins: 2, losses: 1 } });
  assert.deepEqual((await h.flush()).record, { wins: 2, losses: 1 });
  h.requests[0].resolve({ guide: null, record: { wins: 0, losses: 9 } });
  assert.deepEqual((await h.flush()).record, { wins: 2, losses: 1 });
});

test("general guides are accepted only for the requested champion and lane", async () => {
  for (const guide of [{ champion: 103, lane: "mid" }, { champion: 238, lane: "mid" }, { champion: 103, lane: "top" }]) {
    const h = harness(); h.render();
    h.requests[0].resolve({ guide, record: null });
    assert.equal((await h.flush()).guide, guide.champion === 103 && guide.lane === "mid" ? guide : null);
  }
});
