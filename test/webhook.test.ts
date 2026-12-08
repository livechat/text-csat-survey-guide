import assert from "node:assert/strict";
import { test } from "node:test";
import { route } from "../src/main.ts";
import { serve, testApp, testConfig } from "./helpers.ts";

const webhook = (overrides: object = {}) => ({
  webhook_id: "w1",
  secret_key: "webhook-secret",
  action: "chat_deactivated",
  organization_id: "o1",
  payload: { chat_id: "C9", thread_id: "T9" },
  ...overrides,
});

async function setup(t: { after: (fn: () => unknown) => void }) {
  const { app, logs, saves } = testApp(testConfig({ surveyDelayMs: 60_000 }));
  const base = await serve(t, (request, response) => route(app, request, response));
  const send = (body: unknown) =>
    fetch(`${base}/webhooks/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  return { app, logs, saves, send };
}

test("a webhook delivered twice queues the conversation once, due after SURVEY_DELAY", async (t) => {
  const { app, logs, saves, send } = await setup(t);
  const before = Date.now();

  assert.equal((await send(webhook())).status, 202);
  assert.equal((await send(webhook())).status, 202);

  assert.equal(app.state.pending.T9.chatId, "C9");
  assert.ok(app.state.pending.T9.dueAt >= before + 60_000);
  assert.equal(logs.filter((l) => l.msg === "queued").length, 1);
  assert.equal(saves(), 1);
});

test("a webhook for a conversation that was already surveyed changes nothing", async (t) => {
  const { app, send } = await setup(t);
  app.state.surveys.T9 = { chatId: "C9", customerId: "u1", email: "a@b.com", sentAt: 1 };

  assert.equal((await send(webhook())).status, 202);
  assert.deepEqual(app.state.pending, {});
});

test("a webhook with a wrong secret or a bad body is rejected and logged with its status only", async (t) => {
  const { app, logs, send } = await setup(t);

  assert.equal((await send(webhook({ secret_key: "wrong" }))).status, 401);
  assert.equal((await send(webhook({ secret_key: undefined }))).status, 401);
  assert.equal((await send("null")).status, 401);
  assert.equal((await send("not json")).status, 400);
  assert.equal((await send(webhook({ payload: { chat_id: "C9" } }))).status, 400);

  assert.deepEqual(app.state.pending, {});
  assert.deepEqual(logs, [401, 401, 401, 400, 400].map((status) => ({ msg: "webhook_rejected", status })));
});

test("other webhook actions are accepted and ignored", async (t) => {
  const { app, send } = await setup(t);
  assert.equal((await send(webhook({ action: "incoming_chat" }))).status, 204);
  assert.deepEqual(app.state.pending, {});
});

test("a webhook body over 64 KiB is refused without being read whole", async (t) => {
  const { app, logs, send } = await setup(t);
  assert.equal((await send(webhook({ padding: "x".repeat(70_000) }))).status, 413);
  assert.deepEqual(app.state.pending, {});
  assert.deepEqual(logs, [{ msg: "webhook_rejected", status: 413 }]);
});
