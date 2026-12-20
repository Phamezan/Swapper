import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TOASTS, pushToast, toastAutoDismisses } from "./toastQueue.ts";

test("toasts stack newest first and cap at three visible", () => {
  let queue = [];
  for (const id of [1, 2, 3, 4]) {
    queue = pushToast(queue, { id, tone: "info", title: `Toast ${id}` });
  }
  assert.equal(MAX_TOASTS, 3);
  assert.deepEqual(queue.map((toast) => toast.id), [4, 3, 2]);
});

test("only errors that carry an action stay until dismissed", () => {
  assert.equal(toastAutoDismisses("error", false), true);
  assert.equal(toastAutoDismisses("error", true), false);
  assert.equal(toastAutoDismisses("success", true), true);
  assert.equal(toastAutoDismisses("info", false), true);
  assert.equal(toastAutoDismisses("warn", false), true);
});
