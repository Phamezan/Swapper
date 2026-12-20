import test from "node:test";
import assert from "node:assert/strict";
import { MAX_TOASTS, pushToast, toastAutoDismisses, visibleToasts } from "./toastQueue.ts";

const toast = (id, extra = {}) => ({ id, tone: "info", title: `Toast ${id}`, ...extra });
const action = { label: "Open", onClick: () => {} };

test("toasts queue oldest first and cap at three visible", () => {
  let queue = [];
  for (const id of [1, 2, 3, 4]) queue = pushToast(queue, toast(id));
  assert.equal(MAX_TOASTS, 3);
  assert.deepEqual(visibleToasts(queue).map((entry) => entry.id), [2, 3, 4]);
});

test("a full queue evicts the oldest non-actionable toast", () => {
  let queue = [toast(1, { tone: "error", action }), toast(2), toast(3)];
  queue = pushToast(queue, toast(4));
  assert.deepEqual(queue.map((entry) => entry.id), [1, 3, 4]);
});

test("actionable errors are not evicted and new toasts wait while all slots are actionable", () => {
  const actionable = id => toast(id, { tone: "error", action });
  let queue = [actionable(1), actionable(2), actionable(3)];
  queue = pushToast(queue, toast(4));
  assert.deepEqual(queue.map((entry) => entry.id), [1, 2, 3, 4]);
  assert.deepEqual(visibleToasts(queue).map((entry) => entry.id), [1, 2, 3], "the new toast waits for a slot");
  assert.deepEqual(visibleToasts(queue.slice(1)).map((entry) => entry.id), [2, 3, 4], "the queued toast shows once a slot frees");
});

test("only errors that carry an action stay until dismissed", () => {
  assert.equal(toastAutoDismisses("error", false), true);
  assert.equal(toastAutoDismisses("error", true), false);
  assert.equal(toastAutoDismisses("success", true), true);
  assert.equal(toastAutoDismisses("info", false), true);
  assert.equal(toastAutoDismisses("warn", false), true);
});
