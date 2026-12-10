import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadState, saveState } from "../src/state.ts";

const dir = () => mkdtempSync(join(tmpdir(), "csat-state-"));

test("a missing state file loads as empty state", () => {
  assert.deepEqual(loadState(join(dir(), "state.json")), { pending: {}, surveys: {}, customers: {}, unsubscribed: [] });
});

test("saved state loads back unchanged and leaves no temp file", () => {
  const path = join(dir(), "nested", "state.json");
  const state = loadState(path);
  state.pending.T1 = { chatId: "C1", dueAt: 1 };
  state.unsubscribed.push("a@b.com");
  saveState(path, state);
  assert.deepEqual(loadState(path), state);
  assert.equal(existsSync(`${path}.tmp`), false);
});

test("a state file that can't be read fails with a message naming STATE_FILE", () => {
  const broken = join(dir(), "state.json");
  writeFileSync(broken, "{not json");
  assert.throws(() => loadState(broken), /STATE_FILE .* fix or delete it/);
  assert.throws(() => loadState(dir()), /STATE_FILE/); // a directory
});
