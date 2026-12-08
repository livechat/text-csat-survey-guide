import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError } from "../src/http.ts";
import { emptyState } from "../src/state.ts";
import { processDue, type Deps } from "../src/survey.ts";
import type { ChatInfo } from "../src/text.ts";
import { testConfig } from "./mock.ts";

const day = 86_400_000;
const now = Date.UTC(2026, 11, 7, 12);
const unrated: ChatInfo = { rated: false, customerId: "u1", email: "a@b.com" };

function setup(chat: ChatInfo | (() => ChatInfo), opts: { dryRun?: boolean; send?: () => void } = {}) {
  const state = emptyState();
  state.pending.T1 = { chatId: "C1", dueAt: now - 1000 };
  const sent: [string, string, number][] = [];
  const fetched: [string, string][] = [];
  const logs: { msg: string; [k: string]: unknown }[] = [];
  let saves = 0;
  const deps: Deps = {
    cfg: testConfig({ dryRun: opts.dryRun ?? false }),
    state,
    save: async () => {
      saves++;
    },
    log: (msg, fields) => logs.push({ msg, ...fields }),
    getChat: async (chatId, threadId) => {
      fetched.push([chatId, threadId]);
      return typeof chat === "function" ? chat() : chat;
    },
    sendSurvey: async (threadId, email, dueAt) => {
      opts.send?.();
      sent.push([threadId, email, dueAt]);
    },
  };
  return { deps, state, sent, fetched, logs, saves: () => saves };
}

test("checks the closed thread, sends once and records the survey", async () => {
  const { deps, state, sent, fetched, saves } = setup(unrated);

  await processDue(deps, now);
  await processDue(deps, now + 60_000);

  assert.deepEqual(fetched, [["C1", "T1"]]);
  assert.deepEqual(sent, [["T1", "a@b.com", now - 1000]]);
  assert.deepEqual(state.pending, {});
  assert.deepEqual(state.surveys.T1, { chatId: "C1", customerId: "u1", email: "a@b.com", sentAt: now, dueAt: now - 1000 });
  assert.deepEqual(state.customers.u1, { lastSurveyedAt: now });
  assert.equal(saves(), 1);
});

function assertSkipped(s: ReturnType<typeof setup>, reason: string) {
  assert.deepEqual(s.sent, []);
  assert.deepEqual(s.state.pending, {});
  assert.deepEqual(s.state.surveys, {});
  assert.ok(s.logs.some((l) => l.msg === "skipped" && l.chat_id === "C1" && l.thread_id === "T1" && l.reason === reason), JSON.stringify(s.logs));
}

test("skips a rated chat", async () => {
  const s = setup({ ...unrated, rated: true });
  await processDue(s.deps, now);
  assertSkipped(s, "rated");
});

test("skips a chat without an email", async () => {
  const s = setup({ ...unrated, email: undefined });
  await processDue(s.deps, now);
  assertSkipped(s, "no_email");
});

test("skips an unsubscribed email", async () => {
  const s = setup(unrated);
  s.state.unsubscribed.push("a@b.com");
  await processDue(s.deps, now);
  assertSkipped(s, "unsubscribed");
});

test("skips a customer surveyed within the limit and sends after it", async () => {
  const recent = setup(unrated);
  recent.state.customers.u1 = { lastSurveyedAt: now - 29 * day };
  await processDue(recent.deps, now);
  assertSkipped(recent, "recently_surveyed");

  const older = setup(unrated);
  older.state.customers.u1 = { lastSurveyedAt: now - 31 * day };
  await processDue(older.deps, now);
  assert.equal(older.sent.length, 1);
});

test("dry run logs would_survey and records nothing", async () => {
  const s = setup(unrated, { dryRun: true });
  await processDue(s.deps, now);

  assert.deepEqual(s.sent, []);
  assert.deepEqual(s.state.pending, {});
  assert.deepEqual(s.state.surveys, {});
  assert.deepEqual(s.state.customers, {});
  assert.ok(s.logs.some((l) => l.msg === "would_survey" && l.chat_id === "C1" && l.thread_id === "T1" && l.customer_id === "u1"));
});

test("retries a transient send error on the next tick", async () => {
  let fail = true;
  const s = setup(unrated, {
    send: () => {
      if (fail) throw new HttpError("/emails", 503);
    },
  });

  await processDue(s.deps, now);
  assert.deepEqual(Object.keys(s.state.pending), ["T1"]);
  assert.ok(s.logs.some((l) => l.msg === "retrying" && l.thread_id === "T1" && l.status === 503));

  fail = false;
  await processDue(s.deps, now + 15_000);
  assert.equal(s.sent.length, 1);
  assert.deepEqual(s.state.pending, {});
});

test("drops a chat after a permanent error", async () => {
  const fetchFail = setup(() => {
    throw new HttpError("/agent/action/get_chat", 404);
  });
  await processDue(fetchFail.deps, now);
  assertSkipped(fetchFail, "fetch_failed");

  const sendFail = setup(unrated, {
    send: () => {
      throw new HttpError("/emails", 422);
    },
  });
  await processDue(sendFail.deps, now);
  assertSkipped(sendFail, "send_failed");
});

test("leaves a chat alone until it is due", async () => {
  const s = setup(unrated);
  s.state.pending.T1 = { chatId: "C1", dueAt: now + 1000 };
  await processDue(s.deps, now);
  assert.deepEqual(s.sent, []);
  assert.deepEqual(Object.keys(s.state.pending), ["T1"]);
  assert.equal(s.saves(), 0);
});

test("a 409 from Resend counts as already sent", async () => {
  const s = setup(unrated, {
    send: () => {
      throw new HttpError("/emails", 409);
    },
  });
  await processDue(s.deps, now);
  assert.deepEqual(s.state.pending, {});
  assert.equal(s.state.surveys.T1?.customerId, "u1");
  assert.deepEqual(s.state.customers.u1, { lastSurveyedAt: now });
  assert.ok(s.logs.some((l) => l.msg === "surveyed" && l.thread_id === "T1"));
});
