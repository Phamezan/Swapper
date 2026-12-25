import { equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as retry from "./retry.ts";

function harness(keepRetrying) {
  const states = [], effects = [], timers = new Map();
  let cursor = 0, pending = [], nextTimer = 0;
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
  };
  const modules = { react: hooks, "./retry": retry };
  const code = ts.transpileModule(readFileSync(new URL("./retryReact.ts", import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function("require", "exports", "setTimeout", "clearTimeout", code)(
    key => modules[key] ?? {},
    exports,
    (fn, delay) => { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    id => { timers.delete(id); },
  );
  const render = candidates => {
    cursor = 0;
    const result = keepRetrying ? exports.useRetry(true) : exports.useRetryableSource(candidates);
    pending.splice(0).forEach(fn => fn());
    return result;
  };
  const fire = () => {
    const callbacks = [...timers.entries()];
    timers.clear();
    callbacks.forEach(([, { fn }]) => fn());
  };
  return { render, timers, fire };
}

test("an image stops retrying after the cap, resumes on online, and stops after recovery", () => {
  retry.resetRetryForTests();
  const h = harness();
  const url = "https://cdn.test/a.png";
  let img = h.render([url]);
  equal(img.src, url);
  for (let attempt = 0; attempt < retry.MAX_RETRIES; attempt += 1) {
    img.onError();
    img = h.render([url]);
    equal(h.timers.size, 1);
    h.fire();
    img = h.render([url]);
  }
  img.onError();
  img = h.render([url]);
  ok(img.src === null, "fallback while waiting for online");
  equal(h.timers.size, 0, "no timer after the retry cap");
  retry.triggerOnlineRetry();
  img = h.render([url]);
  ok(img.src && img.src.includes("swapper_retry="));
  img.onLoad();
  const recovered = img.key;
  retry.triggerOnlineRetry();
  const after = h.render([url]);
  equal(after.key, recovered, "a recovered image is not reloaded by online");
  equal(h.timers.size, 0);
  retry.resetRetryForTests();
});

test("persistent retries keep the longest delay until data recovers", () => {
  retry.resetRetryForTests();
  const h = harness(true);
  for (const delay of [...retry.RETRY_DELAYS_MS, 10_000, 10_000]) {
    const load = h.render();
    load.retry();
    equal([...h.timers.values()][0].delay, delay);
    h.fire();
  }
  const recovered = h.render();
  recovered.settled();
  retry.triggerOnlineRetry();
  equal(h.render().tick, recovered.tick);
  retry.resetRetryForTests();
});
