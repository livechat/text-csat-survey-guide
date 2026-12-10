import assert from "node:assert/strict";
import { test } from "node:test";
import { sendDueSurveys } from "../src/survey.ts";
import { mockApi, testApp, testConfig } from "./helpers.ts";

type Test = { after: (fn: () => unknown) => void };
const day = 86_400_000;
const now = Date.now();
const customer = { id: "u1", type: "customer", email: "a@b.com" };
const unrated = { thread: { properties: {} }, users: [customer] };

// A conversation that ended and whose delay has passed, with Text and Resend answering from a mock.
async function setup(t: Test, opts: { chat?: object; emailStatuses?: number[]; dryRun?: boolean } = {}) {
  const emailStatuses = [...(opts.emailStatuses ?? [])];
  const api = await mockApi(t, (path) => {
    if (path === "/emails") return { status: emailStatuses.shift() ?? 200, json: { id: "email-1" } };
    return { json: opts.chat ?? unrated };
  });
  const { app, logs } = testApp(testConfig({ textApiUrl: api.url, resendApiUrl: api.url, dryRun: opts.dryRun ?? false }));
  app.state.pending.T1 = { chatId: "C1", dueAt: now - 1000 };
  return { api, app, logs, emails: () => api.to("/emails") };
}

test("an unrated conversation gets one email and is recorded", async (t) => {
  const { api, app, logs, emails } = await setup(t);

  await sendDueSurveys(app, now);
  await sendDueSurveys(app, now);

  assert.deepEqual(api.to("/agent/action/get_chat")[0].body, { chat_id: "C1", thread_id: "T1" });
  assert.equal(emails().length, 1);
  assert.deepEqual(emails()[0].body.to, ["a@b.com"]);
  assert.deepEqual(app.state.pending, {});
  assert.deepEqual(app.state.surveys.T1, { chatId: "C1", customerId: "u1", email: "a@b.com", sentAt: now });
  assert.deepEqual(app.state.customers.u1, { lastSurveyedAt: now });
  assert.deepEqual(logs, [{ msg: "surveyed", chat_id: "C1", thread_id: "T1", customer_id: "u1" }]);
});

for (const [reason, chat, prepare] of [
  ["rated", { thread: { properties: { rating: { score: 1 } } }, users: [customer] }, () => {}],
  ["no_email", { thread: { properties: {} }, users: [{ id: "u1", type: "customer" }] }, () => {}],
  ["unsubscribed", unrated, (app) => app.state.unsubscribed.push("a@b.com")],
  ["recently_surveyed", unrated, (app) => (app.state.customers.u1 = { lastSurveyedAt: now - 29 * day })],
] as const satisfies readonly (readonly [string, object, (app: any) => unknown])[]) {
  test(`a conversation is skipped as ${reason}`, async (t) => {
    const { app, logs, emails } = await setup(t, { chat });
    prepare(app);

    await sendDueSurveys(app, now);

    assert.equal(emails().length, 0);
    assert.deepEqual(app.state.pending, {});
    assert.deepEqual(logs, [{ msg: "skipped", chat_id: "C1", thread_id: "T1", reason }]);
  });
}

test("a customer surveyed longer than SURVEY_FREQUENCY_DAYS ago gets a new survey", async (t) => {
  const { app, emails } = await setup(t);
  app.state.customers.u1 = { lastSurveyedAt: now - 31 * day };
  await sendDueSurveys(app, now);
  assert.equal(emails().length, 1);
});

test("dry run logs who would be surveyed and sends nothing", async (t) => {
  const { app, logs, emails } = await setup(t, { dryRun: true });

  await sendDueSurveys(app, now);

  assert.equal(emails().length, 0);
  assert.deepEqual(app.state.surveys, {});
  assert.deepEqual(logs, [{ msg: "would_survey", chat_id: "C1", thread_id: "T1", customer_id: "u1" }]);
});

test("a conversation isn't checked before its delay has passed", async (t) => {
  const { api, app } = await setup(t);
  app.state.pending.T1.dueAt = now + 1000;

  await sendDueSurveys(app, now);

  assert.equal(api.calls.length, 0);
  assert.ok(app.state.pending.T1);
});

test("a temporary error or a wrong API key is retried on the next run with the same idempotency key", async (t) => {
  const { app, logs, emails } = await setup(t, { emailStatuses: [500, 429, 408, 401] });

  for (let run = 0; run < 5; run++) await sendDueSurveys(app, now);

  assert.deepEqual(logs.map((l) => l.msg), ["retrying", "retrying", "retrying", "retrying", "surveyed"]);
  assert.equal(logs[0].error, "Error: /emails: HTTP 500");
  assert.deepEqual(new Set(emails().map((e) => e.headers["idempotency-key"])), new Set(["csat-T1"]));
});

test("an error retrying won't fix drops the conversation", async (t) => {
  const { app, logs } = await setup(t, { emailStatuses: [422] });

  await sendDueSurveys(app, now);

  assert.deepEqual(app.state.pending, {});
  assert.deepEqual(app.state.surveys, {});
  assert.deepEqual(logs, [{ msg: "failed", chat_id: "C1", thread_id: "T1", error: "Error: /emails: HTTP 422" }]);
});

test("a 409 from Resend means the email already went out, so the survey is recorded", async (t) => {
  const { app, logs } = await setup(t, { emailStatuses: [409] });

  await sendDueSurveys(app, now);

  assert.ok(app.state.surveys.T1);
  assert.equal(logs[0].msg, "surveyed");
});
