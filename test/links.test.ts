import assert from "node:assert/strict";
import { test } from "node:test";
import { checkScoreLink, scoreLink, scoreSignature, secretMatches, unsubscribeLink, unsubscribeSignature } from "../src/links.ts";
import { testConfig } from "./helpers.ts";

const config = testConfig();
const secret = config.linkSecret;
const inAnHour = Math.floor(Date.now() / 1000) + 3600;

function check(url: string) {
  const q = new URL(url).searchParams;
  return checkScoreLink(secret, q.get("thread")!, Number(q.get("score")), Number(q.get("expires")), q.get("signature"));
}

test("a score link checks out", () => {
  assert.equal(check(scoreLink(config, "T1", 4, inAnHour)), "ok");
});

test("a score link with a changed thread, score or expiry is invalid", () => {
  const signature = scoreSignature(secret, "T1", 4, inAnHour);
  assert.equal(checkScoreLink(secret, "T2", 4, inAnHour, signature), "invalid");
  assert.equal(checkScoreLink(secret, "T1", 5, inAnHour, signature), "invalid");
  assert.equal(checkScoreLink(secret, "T1", 4, inAnHour + 1, signature), "invalid");
});

test("a score outside 1 to 5, or a missing signature, is invalid", () => {
  for (const score of [0, 6, Number.NaN]) {
    assert.equal(checkScoreLink(secret, "T1", score, inAnHour, scoreSignature(secret, "T1", score, inAnHour)), "invalid");
  }
  assert.equal(checkScoreLink(secret, "T1", 4, inAnHour, null), "invalid");
});

test("a correctly signed score link past its expiry is expired", () => {
  const anHourAgo = inAnHour - 7200;
  assert.equal(checkScoreLink(secret, "T1", 4, anHourAgo, scoreSignature(secret, "T1", 4, anHourAgo)), "expired");
});

test("the unsubscribe link carries the thread's unsubscribe signature, which no score link has", () => {
  const q = new URL(unsubscribeLink(config, "T1")).searchParams;
  assert.equal(q.get("signature"), unsubscribeSignature(secret, "T1"));
  for (let score = 1; score <= 5; score++) {
    assert.notEqual(unsubscribeSignature(secret, "T1"), scoreSignature(secret, "T1", score, inAnHour));
  }
});

test("secretMatches rejects anything but the exact string, without throwing", () => {
  assert.equal(secretMatches("abc", "abc"), true);
  assert.equal(secretMatches("abc", "abd"), false);
  assert.equal(secretMatches("abc", "ab"), false);
  assert.equal(secretMatches("abc", "äb"), false); // same length in characters, not in bytes
  assert.equal(secretMatches("abc", undefined), false);
  assert.equal(secretMatches("abc", 123), false);
});
