import assert from "node:assert/strict";
import { test } from "node:test";
import type { Config } from "../src/config.ts";
import { scoreLink, scoreSignature, unsubscribeLink } from "../src/links.ts";
import { route } from "../src/main.ts";
import { mockApi, serve, testApp, testConfig } from "./helpers.ts";

type Test = { after: (fn: () => unknown) => void };
const expires = Math.floor(Date.now() / 1000) + 3600;

// A service with one surveyed conversation, T1, and a mock CDP.
async function setup(t: Test, overrides: Partial<Config> = {}, cdpStatus = 200) {
  const cdp = await mockApi(t, () => ({ status: cdpStatus }));
  const { app, logs } = testApp(testConfig({ cdpUrl: cdp.url, ...overrides }));
  app.state.surveys.T1 = { chatId: "C1", customerId: "u1", email: "a@b.com", sentAt: Date.now() };
  const base = await serve(t, (request, response) => route(app, request, response));
  // Links as in the email, but pointing at the test server instead of PUBLIC_URL.
  const local = { ...app.config, publicUrl: base };

  // Submits the rating form the way the page does: with a signature for every score.
  const submit = (fields: { thread?: string; score: number; comment?: string; expires?: number }, override: Record<string, string> = {}) => {
    const thread = fields.thread ?? "T1";
    const exp = fields.expires ?? expires;
    const form = new URLSearchParams({ thread, score: String(fields.score), expires: String(exp), comment: fields.comment ?? "" });
    for (let s = 1; s <= 5; s++) form.set(`signature${s}`, scoreSignature(app.config.linkSecret, thread, s, exp));
    for (const [name, value] of Object.entries(override)) form.set(name, value);
    return fetch(`${base}/rate`, { method: "POST", body: form });
  };

  return {
    app,
    cdp,
    logs,
    base,
    submit,
    link: (thread: string, score: number, exp = expires) => scoreLink(local, thread, score, exp),
    unsubscribe: (thread: string) => unsubscribeLink(local, thread),
  };
}

test("opening a score link shows the form with that score selected and saves nothing", async (t) => {
  const { cdp, link } = await setup(t);

  const page = await fetch(link("T1", 4));
  const html = await page.text();

  assert.equal(page.status, 200);
  assert.match(html, /value="4" checked/);
  assert.equal(cdp.calls.length, 0);
});

test("submitting the form saves the score, the comment and the chat ID to the customer", async (t) => {
  const { cdp, logs, submit } = await setup(t);

  const res = await submit({ score: 4, comment: "  Quick and helpful " });

  assert.equal(res.status, 200);
  assert.deepEqual(cdp.calls[0].body, {
    customer_id: "u1",
    properties: { "p-score": 4, "p-comment": "Quick and helpful", "p-chat": "C1" },
  });
  assert.deepEqual(logs, [{ msg: "saved", chat_id: "C1", thread_id: "T1", score: 4 }]);
});

test("an empty comment is saved as null, and a too long one is refused", async (t) => {
  const { cdp, submit } = await setup(t);

  await submit({ score: 3 });
  assert.equal(cdp.calls[0].body.properties["p-comment"], null);

  assert.equal((await submit({ score: 3, comment: "x".repeat(2001) })).status, 400);
  assert.equal(cdp.calls.length, 1);
});

test("a changed link or form is refused and saves nothing", async (t) => {
  const { cdp, link, submit } = await setup(t);

  const changed = new URL(link("T1", 4));
  changed.searchParams.set("score", "5");
  const page = await fetch(changed);
  assert.equal(page.status, 400);
  assert.match(await page.text(), /Link not valid/);

  const otherSignature = scoreSignature(testConfig().linkSecret, "T1", 4, expires);
  assert.equal((await submit({ score: 5 }, { signature5: otherSignature })).status, 400);
  assert.equal((await submit({ score: 4, expires: expires + 60 }, { signature4: otherSignature })).status, 400);
  assert.equal(cdp.calls.length, 0);
});

test("an expired link is refused and saves nothing", async (t) => {
  const { cdp, link, submit } = await setup(t);
  const expired = Math.floor(Date.now() / 1000) - 60;

  const page = await fetch(link("T1", 4, expired));
  assert.equal(page.status, 400);
  assert.match(await page.text(), /Link expired/);
  assert.equal((await submit({ score: 4, expires: expired })).status, 400);
  assert.equal(cdp.calls.length, 0);
});

test("a valid link for a conversation that was never surveyed is not found", async (t) => {
  const { link, submit } = await setup(t);
  assert.equal((await fetch(link("T2", 4))).status, 404);
  assert.equal((await submit({ thread: "T2", score: 4 })).status, 404);
});

test("dry run never saves the score", async (t) => {
  const { cdp, submit } = await setup(t, { dryRun: true });
  const res = await submit({ score: 4 });
  assert.match(await res.text(), /Dry run: nothing was saved/);
  assert.equal(cdp.calls.length, 0);
});

test("a failed save asks the customer to try again", async (t) => {
  const { logs, submit } = await setup(t, {}, 500);
  const res = await submit({ score: 4 });
  assert.equal(res.status, 502);
  assert.deepEqual(logs, [
    { msg: "save_failed", chat_id: "C1", thread_id: "T1", error: "Error: /v1/set_customer_properties_values: HTTP 500" },
  ]);
});

test("a thread ID with HTML in it is escaped on the rating page", async (t) => {
  const { app, link } = await setup(t);
  const thread = `<b>"x"</b>`;
  app.state.surveys[thread] = app.state.surveys.T1;

  const html = await (await fetch(link(thread, 4))).text();

  assert.ok(html.includes(`value="&lt;b&gt;&quot;x&quot;&lt;/b&gt;"`));
  assert.ok(!html.includes(thread));
});

test("the unsubscribe link shows a button, and submitting it unsubscribes the email once", async (t) => {
  const { app, logs, unsubscribe } = await setup(t);

  const page = await fetch(unsubscribe("T1"));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /action="\/unsubscribe\?thread=T1&amp;signature=/);
  assert.deepEqual(app.state.unsubscribed, []);

  assert.equal((await fetch(unsubscribe("T1"), { method: "POST", body: "List-Unsubscribe=One-Click" })).status, 200);
  assert.equal((await fetch(unsubscribe("T1"), { method: "POST" })).status, 200);
  assert.deepEqual(app.state.unsubscribed, ["a@b.com"]);
  assert.deepEqual(logs, [{ msg: "unsubscribed", chat_id: "C1", thread_id: "T1" }]);
});

test("an unsubscribe link with a wrong signature is refused", async (t) => {
  const { app, base } = await setup(t);
  assert.equal((await fetch(`${base}/unsubscribe?thread=T1&signature=abc`, { method: "POST" })).status, 400);
  assert.deepEqual(app.state.unsubscribed, []);
});

test("healthz answers 204 and unknown paths 404", async (t) => {
  const { base } = await setup(t);
  assert.equal((await fetch(`${base}/healthz`)).status, 204);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test("a rating form over 64 KiB is refused and saves nothing", async (t) => {
  const { cdp, submit } = await setup(t);
  assert.equal((await submit({ score: 4, comment: "x".repeat(70_000) })).status, 413);
  assert.equal(cdp.calls.length, 0);
});
