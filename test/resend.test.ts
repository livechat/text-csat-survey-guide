import assert from "node:assert/strict";
import { test } from "node:test";
import { HttpError, isPermanent } from "../src/http.ts";
import { linkExpiry, rateUrl, unsubscribeUrl } from "../src/links.ts";
import { sendSurvey, surveyEmail } from "../src/resend.ts";
import { mockServer, testConfig } from "./mock.ts";

const dueAt = Date.UTC(2026, 11, 7, 12);

test("sendSurvey posts one email with the thread ID as idempotency key", async (t) => {
  const mock = await mockServer(() => ({ json: { id: "email-1" } }));
  t.after(mock.close);
  const cfg = testConfig({ resendApiUrl: mock.url });

  await sendSurvey(cfg, "T1", "a@b.com", dueAt);

  const [call] = mock.calls;
  const exp = linkExpiry(dueAt, cfg.linkTtlDays);
  assert.equal(call.path, "/emails");
  assert.equal(call.headers.authorization, "Bearer re_test");
  assert.equal(call.headers["idempotency-key"], "csat-T1");
  assert.equal(call.body.from, cfg.resendFrom);
  assert.deepEqual(call.body.to, ["a@b.com"]);
  assert.equal(typeof call.body.subject, "string");
  assert.equal(typeof call.body.text, "string");
  assert.equal(call.body.headers["List-Unsubscribe"], `<${unsubscribeUrl(cfg.publicUrl, cfg.linkSecret, "T1", exp)}>`);
  assert.equal(call.body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("the email links all five scores with an expiry tied to the due time", () => {
  const cfg = testConfig();
  const exp = linkExpiry(dueAt, cfg.linkTtlDays);
  const { html, text } = surveyEmail(cfg, "T1", dueAt);
  for (const score of [1, 2, 3, 4, 5]) {
    const url = rateUrl(cfg.publicUrl, cfg.linkSecret, "T1", score, exp);
    assert.ok(html.includes(url.replaceAll("&", "&amp;")), `html has score ${score}`);
    assert.ok(text.includes(url), `text has score ${score}`);
  }
});

test("the email body is identical on every retry", async () => {
  const cfg = testConfig();
  const first = surveyEmail(cfg, "T1", dueAt);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.deepEqual(surveyEmail(cfg, "T1", dueAt), first);
});

test("Resend rejecting the address is a permanent error", async (t) => {
  const mock = await mockServer(() => ({ status: 422, json: { name: "validation_error" } }));
  t.after(mock.close);
  const err = await sendSurvey(testConfig({ resendApiUrl: mock.url }), "T1", "bad", dueAt).catch((e) => e);
  assert.ok(err instanceof HttpError);
  assert.equal(err.status, 422);
  assert.equal(isPermanent(err), true);
});
