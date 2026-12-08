import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { start } from "../src/main.ts";
import { mockServer, testConfig } from "./mock.ts";

// One mock answers for Text, the CDP and Resend, so the whole flow runs through the real wiring.
async function world(t: { after: (fn: () => unknown) => void }, dryRun: boolean) {
  const mock = await mockServer((path) => {
    if (path === "/agent/action/get_chat") {
      return { json: { id: "C1", thread: { id: "T1", properties: {} }, users: [{ id: "u1", type: "customer", email: "a@b.com" }] } };
    }
    if (path === "/v1/get_customer_properties_definitions") {
      return {
        json: {
          properties: [
            { id: "p-score", name: "CSAT score", type: "number" },
            { id: "p-comment", name: "CSAT comment", type: "text" },
            { id: "p-chat", name: "CSAT chat ID", type: "string" },
          ],
        },
      };
    }
    if (path === "/emails") return { json: { id: "email-1" } };
    return { json: {} };
  });
  t.after(mock.close);
  const logs: { msg: string; [k: string]: unknown }[] = [];
  const cfg = testConfig({
    dryRun,
    textApiUrl: mock.url,
    cdpUrl: mock.url,
    resendApiUrl: mock.url,
    stateFile: join(await mkdtemp(join(tmpdir(), "csat-e2e-")), "state.json"),
  });
  const log = (msg: string, fields?: object) => logs.push({ msg, ...fields });
  let app = await start(cfg, log);
  t.after(() => app.close());
  // Stops the service and starts it again on the same state file, like a container restart.
  const restart = async () => {
    await app.close();
    app = await start(cfg, log);
  };
  const hook = () =>
    fetch(`${app.url}/webhooks/text`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret_key: cfg.webhookSecret, action: "chat_deactivated", payload: { chat_id: "C1", thread_id: "T1" } }),
    });
  const calls = (path: string) => mock.calls.filter((c) => c.path === path);
  return {
    get app() {
      return app;
    },
    cfg,
    restart,
    hook,
    calls,
    logs,
  };
}

test("a closed unrated chat gets one email and a submitted score reaches the CDP", async (t) => {
  const w = await world(t, false);

  await w.hook();
  await w.hook();
  await w.app.tick();
  await w.app.tick();

  assert.deepEqual(w.calls("/agent/action/get_chat")[0].body, { chat_id: "C1", thread_id: "T1" });
  const emails = w.calls("/emails");
  assert.equal(emails.length, 1);
  assert.equal(emails[0].headers["idempotency-key"], "csat-T1");

  // Follow the score-4 link from the email, against the test server instead of PUBLIC_URL.
  const href = /href="([^"]*score=4[^"]*)"/.exec(emails[0].body.html)![1].replaceAll("&amp;", "&");
  const link = new URL(href);
  const page = await fetch(`${w.app.url}${link.pathname}${link.search}`);
  assert.equal(page.status, 200);
  assert.equal(w.calls("/v1/set_customer_properties_values").length, 0);

  const html = await page.text();
  const form = new URLSearchParams({ score: "4", comment: "Quick and helpful" });
  for (const [, name, value] of html.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)) form.set(name, value);
  const res = await fetch(`${w.app.url}/rate`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form,
  });
  assert.equal(res.status, 200);

  const writes = w.calls("/v1/set_customer_properties_values");
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].body, {
    customer_id: "u1",
    properties: { "p-score": 4, "p-comment": "Quick and helpful", "p-chat": "C1" },
  });
});

test("dry run sends no email and writes nothing to the CDP", async (t) => {
  const w = await world(t, true);

  await w.hook();
  await w.app.tick();

  assert.equal(w.calls("/emails").length, 0);
  assert.equal(w.calls("/v1/set_customer_properties_values").length, 0);
  assert.ok(w.logs.some((l) => l.msg === "would_survey" && l.chat_id === "C1"));
});

test("a restart keeps queued and surveyed threads, so no email is sent twice", async (t) => {
  const w = await world(t, false);

  await w.hook();
  await w.restart(); // the queued thread survives the restart
  await w.app.tick();
  assert.equal(w.calls("/emails").length, 1);

  await w.restart();
  await w.hook(); // a late duplicate webhook after the restart
  await w.app.tick();
  assert.equal(w.calls("/emails").length, 1);
  assert.equal(w.calls("/agent/action/get_chat").length, 1);
});

test("stopping the service while a failing check runs doesn't throw", async (t) => {
  const w = await world(t, false);
  await w.hook();
  await mkdir(`${w.cfg.stateFile}.tmp`); // the next save fails: its temp file path is a directory
  const tick = w.app.tick();
  tick.catch(() => {});
  await assert.doesNotReject(w.app.close());
});
