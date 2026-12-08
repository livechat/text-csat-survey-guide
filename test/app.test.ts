import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { createHandler, type AppDeps } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { linkExpiry, rateSig, rateUrl, unsubscribeUrl } from "../src/links.ts";
import { emptyState } from "../src/state.ts";
import { testConfig } from "./mock.ts";

type Saved = { customerId: string; v: { score: number; comment: string | null; chatId: string } };

async function app(
  t: { after: (fn: () => unknown) => void },
  cfgOverrides: Partial<Config> = {},
  saveCsat?: AppDeps["saveCsat"],
) {
  const cfg = testConfig(cfgOverrides);
  const state = emptyState();
  const dueAt = Date.now();
  state.surveys.T1 = { chatId: "C1", customerId: "u1", email: "a@b.com", sentAt: dueAt, dueAt };
  const saved: Saved[] = [];
  const logs: { msg: string; [k: string]: unknown }[] = [];
  let saves = 0;
  const deps: AppDeps = {
    cfg,
    state,
    save: async () => {
      saves++;
    },
    log: (msg, fields) => logs.push({ msg, ...fields }),
    saveCsat:
      saveCsat ??
      (async (customerId, v) => {
        saved.push({ customerId, v });
      }),
  };
  const server = createServer(createHandler(deps));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const exp = linkExpiry(dueAt, cfg.linkTtlDays);
  // Links point at the test server instead of PUBLIC_URL.
  const link = (thread: string, score: number, e = exp) => rateUrl(base, cfg.linkSecret, thread, score, e);
  const form = (thread: string, score: number, comment = "", e = exp) => {
    const body = new URLSearchParams({ thread, exp: String(e), score: String(score), comment });
    for (let s = 1; s <= 5; s++) body.set(`sig${s}`, rateSig(cfg.linkSecret, thread, s, e));
    return body;
  };
  const post = (path: string, body: BodyInit, type = "application/x-www-form-urlencoded") =>
    fetch(`${base}${path}`, { method: "POST", body, headers: { "content-type": type } });
  return { cfg, state, base, exp, saved, logs, saves: () => saves, link, form, post };
}

function webhook(overrides: object = {}) {
  return JSON.stringify({
    webhook_id: "w1",
    secret_key: "webhook-secret",
    action: "chat_deactivated",
    organization_id: "o1",
    payload: { chat_id: "C9", thread_id: "T9" },
    ...overrides,
  });
}

test("duplicate webhook queues the thread once", async (t) => {
  const a = await app(t, { surveyDelayMs: 60_000 });
  const before = Date.now();

  assert.equal((await a.post("/webhooks/text", webhook(), "application/json")).status, 202);
  assert.equal((await a.post("/webhooks/text", webhook(), "application/json")).status, 202);

  assert.deepEqual(a.state.pending.T9.chatId, "C9");
  assert.deepEqual(Object.keys(a.state.pending), ["T9"]);
  assert.ok(a.state.pending.T9.dueAt >= before + 60_000);
  assert.equal(a.saves(), 1);
});

test("webhook for an already surveyed thread is a no-op", async (t) => {
  const a = await app(t);
  const res = await a.post("/webhooks/text", webhook({ payload: { chat_id: "C1", thread_id: "T1" } }), "application/json");
  assert.equal(res.status, 202);
  assert.deepEqual(a.state.pending, {});
});

test("webhook rejects a wrong secret and malformed bodies, ignores other actions", async (t) => {
  const a = await app(t);
  const cases: [BodyInit, number][] = [
    [webhook({ secret_key: "wrong" }), 401],
    [webhook({ action: "incoming_chat" }), 204],
    ["not json", 400],
    ["null", 400],
    ["5", 400],
    [webhook({ payload: {} }), 400],
    [webhook({ payload: { chat_id: "C9" } }), 400],
    ["x".repeat(70 * 1024), 413],
  ];
  for (const [body, status] of cases) {
    assert.equal((await a.post("/webhooks/text", body, "application/json")).status, status, String(body).slice(0, 40));
  }
  assert.deepEqual(a.state.pending, {});
  assert.equal(a.saves(), 0);
});

test("GET /rate shows the page with the score selected and writes nothing", async (t) => {
  const a = await app(t);
  const res = await fetch(a.link("T1", 4));
  const html = await res.text();

  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(html, /value="4" checked/);
  assert.doesNotMatch(html, /value="3" checked/);
  assert.equal(a.saved.length, 0);
  assert.equal(a.saves(), 0);
});

test("rejects tampered links on GET and POST", async (t) => {
  const a = await app(t);
  const good = new URL(a.link("T1", 5));
  const swappedThread = new URL(good);
  swappedThread.searchParams.set("thread", "T2");
  const swappedScore = new URL(good);
  swappedScore.searchParams.set("score", "1");

  assert.equal((await fetch(swappedThread)).status, 400);
  assert.equal((await fetch(swappedScore)).status, 400);

  const forged = a.form("T1", 1);
  forged.set("sig1", forged.get("sig5")!);
  assert.equal((await a.post("/rate", forged)).status, 400);
  assert.equal(a.saved.length, 0);
});

test("POST /rate saves the score, comment and the thread's chat ID", async (t) => {
  const a = await app(t);
  const res = await a.post("/rate", a.form("T1", 4, "  Great  "));

  assert.equal(res.status, 200);
  assert.deepEqual(a.saved, [{ customerId: "u1", v: { score: 4, comment: "Great", chatId: "C1" } }]);
});

test("POST /rate saves an empty comment as null and rejects a long one", async (t) => {
  const a = await app(t);
  assert.equal((await a.post("/rate", a.form("T1", 2))).status, 200);
  assert.equal(a.saved[0].v.comment, null);
  assert.equal((await a.post("/rate", a.form("T1", 2, "x".repeat(2001)))).status, 400);
  assert.equal(a.saved.length, 1);
});

test("a thread ID with HTML in it is escaped on the rating and unsubscribe pages", async (t) => {
  const a = await app(t);
  const thread = '"><script>alert(1)</script>';
  a.state.surveys[thread] = { ...a.state.surveys.T1 };
  const pages = [
    [a.link(thread, 3), /value="&quot;&gt;&lt;script&gt;/], // in a hidden form field
    [unsubscribeUrl(a.base, a.cfg.linkSecret, thread, a.exp), /thread=%22%3E%3Cscript%3E/], // in the form's URL
  ] as const;
  for (const [url, escaped] of pages) {
    const res = await fetch(url);
    assert.equal(res.status, 200, url);
    const body = await res.text();
    assert.doesNotMatch(body, /<script>/);
    assert.match(body, escaped);
  }
});

test("HTML responses tell the browser not to guess the content type", async (t) => {
  const a = await app(t);
  assert.equal((await fetch(a.link("T1", 3))).headers.get("x-content-type-options"), "nosniff");
});

test("an expired link is rejected and nothing is saved", async (t) => {
  const a = await app(t);
  const past = Math.floor(Date.now() / 1000) - 60;
  const res = await fetch(a.link("T1", 3, past));
  assert.equal(res.status, 400);
  assert.match(await res.text(), /expired/);
  assert.equal((await a.post("/rate", a.form("T1", 3, "", past))).status, 400);
  assert.equal(a.saved.length, 0);
});

test("a valid link for a conversation that was never surveyed is not found", async (t) => {
  const a = await app(t);
  assert.equal((await fetch(a.link("T7", 3))).status, 404);
  assert.equal((await a.post("/rate", a.form("T7", 3))).status, 404);
  assert.equal(a.saved.length, 0);
});

test("dry run never writes the score", async (t) => {
  const a = await app(t, { dryRun: true });
  const res = await a.post("/rate", a.form("T1", 5));
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Dry run/);
  assert.equal(a.saved.length, 0);
});

test("a failed CDP write asks the customer to try again", async (t) => {
  const a = await app(t, {}, async () => {
    throw new Error("cdp down");
  });
  assert.equal((await a.post("/rate", a.form("T1", 3))).status, 502);
});

test("one-click unsubscribe records the email; GET only shows a page", async (t) => {
  const a = await app(t);
  const url = unsubscribeUrl(a.base, a.cfg.linkSecret, "T1", a.exp);

  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form method="post"/);
  assert.deepEqual(a.state.unsubscribed, []);

  const res = await fetch(url, {
    method: "POST",
    body: "List-Unsubscribe=One-Click",
    headers: { "content-type": "application/x-www-form-urlencoded" },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(a.state.unsubscribed, ["a@b.com"]);

  await fetch(url, { method: "POST" });
  assert.deepEqual(a.state.unsubscribed, ["a@b.com"]);

  const bad = new URL(url);
  bad.searchParams.set("thread", "T2");
  assert.equal((await fetch(bad, { method: "POST" })).status, 400);
});

test("healthz and unknown routes", async (t) => {
  const a = await app(t);
  assert.equal((await fetch(`${a.base}/healthz`)).status, 204);
  assert.equal((await fetch(`${a.base}/nope`)).status, 404);
});

test("a rejected webhook is logged with its status, never its body", async (t) => {
  const a = await app(t);
  await a.post("/webhooks/text", webhook({ secret_key: "wrong" }), "application/json");
  await a.post("/webhooks/text", "not json", "application/json");
  assert.deepEqual(
    a.logs.filter((l) => l.msg === "webhook_rejected").map((l) => l.status),
    [401, 400],
  );
  assert.doesNotMatch(JSON.stringify(a.logs), /wrong|not json/);
});

test("an unsubscribe link keeps working after the survey links expire", async (t) => {
  const a = await app(t);
  const past = Math.floor(Date.now() / 1000) - 60;
  const res = await fetch(unsubscribeUrl(a.base, a.cfg.linkSecret, "T1", past), { method: "POST" });
  assert.equal(res.status, 200);
  assert.deepEqual(a.state.unsubscribed, ["a@b.com"]);
});
