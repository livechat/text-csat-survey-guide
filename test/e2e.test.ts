import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { start } from "../src/main.ts";
import { sendDueSurveys } from "../src/survey.ts";
import { mockApi, testConfig } from "./helpers.ts";

type Test = { after: (fn: () => unknown) => void };

// The whole service, with one mock answering for Text, the CDP and Resend.
async function world(t: Test, dryRun = false) {
  const api = await mockApi(t, (path) => {
    if (path === "/agent/action/get_chat") {
      return { json: { thread: { properties: {} }, users: [{ id: "u1", type: "customer", email: "a@b.com" }] } };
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
    return { json: {} };
  });
  const config = testConfig({
    dryRun,
    textApiUrl: api.url,
    cdpUrl: api.url,
    resendApiUrl: api.url,
    stateFile: join(mkdtempSync(join(tmpdir(), "csat-e2e-")), "state.json"),
  });
  const logs: { msg: string; [field: string]: unknown }[] = [];
  const log = (msg: string, fields?: object) => logs.push({ msg, ...fields });

  let service = await start(config, log);
  t.after(() => service.stop());

  return {
    api,
    logs,
    service: () => service,
    // Stops the service and starts it again on the same state file, like a container restart.
    restart: async () => {
      await service.stop();
      service = await start(config, log);
    },
    conversationEnds: () =>
      fetch(`${service.url}/webhooks/text`, {
        method: "POST",
        body: JSON.stringify({ secret_key: config.webhookSecret, action: "chat_deactivated", payload: { chat_id: "C1", thread_id: "T1" } }),
      }),
    checkQueue: () => sendDueSurveys(service.app),
  };
}

test("an unrated conversation gets one email, and the submitted score reaches the CDP", async (t) => {
  const w = await world(t);

  await w.conversationEnds();
  await w.conversationEnds();
  await w.checkQueue();
  await w.checkQueue();

  const emails = w.api.to("/emails");
  assert.equal(emails.length, 1);

  // Follow the score-4 link from the email, against the test server instead of PUBLIC_URL.
  const link = new URL(/https:\/\/\S+score=4\S+/.exec(emails[0].body.text)![0]);
  const page = await fetch(`${w.service().url}/rate${link.search}`);
  assert.equal(page.status, 200);
  assert.equal(w.api.to("/v1/set_customer_properties_values").length, 0);

  // Submit the form with the hidden fields from the page.
  const form = new URLSearchParams({ score: "4", comment: "Quick and helpful" });
  for (const [, name, value] of (await page.text()).matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)) form.set(name, value);
  assert.equal((await fetch(`${w.service().url}/rate`, { method: "POST", body: form })).status, 200);

  assert.deepEqual(w.api.to("/v1/set_customer_properties_values")[0].body, {
    customer_id: "u1",
    properties: { "p-score": 4, "p-comment": "Quick and helpful", "p-chat": "C1" },
  });
});

test("dry run sends no email", async (t) => {
  const w = await world(t, true);

  await w.conversationEnds();
  await w.checkQueue();

  assert.equal(w.api.to("/emails").length, 0);
  assert.ok(w.logs.some((l) => l.msg === "would_survey" && l.chat_id === "C1"));
});

test("a restart keeps the queue and the sent surveys, so no email is sent twice", async (t) => {
  const w = await world(t);

  await w.conversationEnds();
  await w.restart();
  await w.checkQueue();
  assert.equal(w.api.to("/emails").length, 1);

  await w.restart();
  await w.conversationEnds(); // a late duplicate webhook
  await w.checkQueue();
  assert.equal(w.api.to("/emails").length, 1);
  assert.equal(w.api.to("/agent/action/get_chat").length, 1);
});
