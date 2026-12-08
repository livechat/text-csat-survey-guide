import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkRate,
  checkUnsubscribe,
  linkExpiry,
  rateSig,
  rateUrl,
  unsubscribeSig,
  unsubscribeUrl,
} from "../src/links.ts";

const secret = "s".repeat(32);
const base = "https://example.test";
const now = Date.UTC(2026, 11, 7);
const exp = linkExpiry(now, 30);

function query(url: string) {
  return Object.fromEntries(new URL(url).searchParams);
}

test("linkExpiry is dueAt plus TTL in unix seconds", () => {
  assert.equal(exp, Math.floor(now / 1000) + 30 * 86_400);
});

test("a rate link round-trips", () => {
  const url = rateUrl(base, secret, "T1", 4, exp);
  assert.ok(url.startsWith(`${base}/rate?`));
  assert.deepEqual(query(url), { thread: "T1", score: "4", exp: String(exp), sig: rateSig(secret, "T1", 4, exp) });
  assert.equal(checkRate(secret, query(url), now), "ok");
});

test("a rate link with a changed thread, score or expiry is invalid", () => {
  const q = query(rateUrl(base, secret, "T1", 5, exp));
  assert.equal(checkRate(secret, { ...q, thread: "T2" }, now), "invalid");
  assert.equal(checkRate(secret, { ...q, score: "1" }, now), "invalid");
  assert.equal(checkRate(secret, { ...q, exp: String(exp + 1) }, now), "invalid");
});

test("a malformed rate link is invalid", () => {
  const q = query(rateUrl(base, secret, "T1", 3, exp));
  assert.equal(checkRate(secret, { ...q, sig: "zz" }, now), "invalid");
  assert.equal(checkRate(secret, { ...q, sig: q.sig.slice(2) }, now), "invalid");
  assert.equal(checkRate(secret, { ...q, sig: undefined }, now), "invalid");
  assert.equal(checkRate(secret, { ...q, thread: undefined }, now), "invalid");
  for (const score of ["0", "6", "2.5", "abc"]) {
    assert.equal(checkRate(secret, { ...q, score, sig: rateSig(secret, "T1", Number(score), exp) }, now), "invalid");
  }
});

test("a correctly signed rate link past its expiry is expired", () => {
  const q = query(rateUrl(base, secret, "T1", 3, exp));
  assert.equal(checkRate(secret, q, (exp + 1) * 1000), "expired");
});

test("an unsubscribe link round-trips and rejects tampering and expiry", () => {
  const url = unsubscribeUrl(base, secret, "T1", exp);
  const q = query(url);
  assert.ok(url.startsWith(`${base}/unsubscribe?`));
  assert.equal(q.sig, unsubscribeSig(secret, "T1", exp));
  assert.equal(checkUnsubscribe(secret, q, now), "ok");
  assert.equal(checkUnsubscribe(secret, { ...q, thread: "T2" }, now), "invalid");
  assert.equal(checkUnsubscribe(secret, q, (exp + 1) * 1000), "expired");
});

test("a rate signature never verifies as an unsubscribe signature", () => {
  const q = query(rateUrl(base, secret, "T1", 3, exp));
  assert.equal(checkUnsubscribe(secret, { thread: "T1", exp: q.exp, sig: q.sig }, now), "invalid");
});
