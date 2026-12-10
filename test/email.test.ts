import assert from "node:assert/strict";
import { test } from "node:test";
import { sendSurveyEmail, surveyEmail } from "../src/email.ts";
import { checkScoreLink } from "../src/links.ts";
import { mockApi, testConfig } from "./helpers.ts";

const dueAt = Date.now();

test("sendSurveyEmail posts one email with the thread as the idempotency key", async (t) => {
  const api = await mockApi(t, () => ({ json: { id: "email-1" } }));
  await sendSurveyEmail(testConfig({ resendApiUrl: api.url }), "T1", "a@b.com", dueAt);

  const [call] = api.calls;
  assert.equal(call.path, "/emails");
  assert.equal(call.headers.authorization, "Bearer re_test");
  assert.equal(call.headers["idempotency-key"], "csat-T1");
  assert.equal(call.body.from, "Support <survey@example.com>");
  assert.deepEqual(call.body.to, ["a@b.com"]);
  assert.match(call.body.headers["List-Unsubscribe"], /^<https:\/\/survey\.example\.test\/unsubscribe\?thread=T1&signature=[0-9a-f]+>$/);
  assert.equal(call.body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("the email has a valid link for each score, expiring LINK_TTL_DAYS after the due time", () => {
  const config = testConfig();
  const { text } = surveyEmail(config, "T1", dueAt);
  const links = [...text.matchAll(/https:\/\/survey\.example\.test\/rate\?\S+/g)].map((m) => new URL(m[0]).searchParams);

  assert.deepEqual(links.map((q) => q.get("score")), ["1", "2", "3", "4", "5"]);
  for (const q of links) {
    assert.equal(Number(q.get("expires")), Math.floor(dueAt / 1000) + 30 * 86_400);
    assert.equal(checkScoreLink(config.linkSecret, "T1", Number(q.get("score")), Number(q.get("expires")), q.get("signature")), "ok");
  }
});

test("the email is the same on every retry", () => {
  const config = testConfig();
  assert.deepEqual(surveyEmail(config, "T1", dueAt), surveyEmail(config, "T1", dueAt));
});

test("the HTML email escapes the ampersands in its links", () => {
  const { html } = surveyEmail(testConfig(), "T1", dueAt);
  assert.match(html, /href="https:\/\/survey\.example\.test\/rate\?thread=T1&amp;score=1&amp;/);
});
