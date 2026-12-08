import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { emptyState, loadState, saveState } from "../src/state.ts";

async function tempDir() {
  return mkdtemp(join(tmpdir(), "csat-state-"));
}

test("a missing state file loads as empty state", async () => {
  assert.deepEqual(await loadState(join(await tempDir(), "state.json")), emptyState());
});

test("saved state loads back unchanged and leaves no temp file", async () => {
  const dir = await tempDir();
  const path = join(dir, "nested", "state.json");
  const state = emptyState();
  state.pending.T1 = { chatId: "C1", dueAt: 1 };
  state.surveys.T2 = { chatId: "C2", customerId: "u1", email: "a@b.com", sentAt: 2, dueAt: 1 };
  state.customers.u1 = { lastSurveyedAt: 2 };
  state.unsubscribed.push("c@d.com");

  await saveState(path, state);

  assert.deepEqual(await loadState(path), state);
  assert.deepEqual(await readdir(join(dir, "nested")), ["state.json"]);
});

test("a state file that cannot be read fails with the error code", async () => {
  const dir = await tempDir();
  await assert.rejects(loadState(dir), /STATE_FILE.*EISDIR/);
});

test("an unreadable state file fails with a message naming STATE_FILE", async () => {
  const path = join(await tempDir(), "state.json");
  await writeFile(path, "not json");
  await assert.rejects(loadState(path), /STATE_FILE/);
});
