import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig, parseDuration } from "../src/config.ts";

const valid = {
  TEXT_TOKEN_BASE64: Buffer.from("account:token").toString("base64"),
  TEXT_WEBHOOK_SECRET: "webhook-secret",
  RESEND_API_KEY: "re_test",
  RESEND_FROM: "Support <onboarding@resend.dev>",
  LINK_SECRET: "x".repeat(32),
  PUBLIC_URL: "https://example.trycloudflare.com",
};

test("loadConfig applies defaults", () => {
  const c = loadConfig(valid);
  assert.equal(c.surveyDelayMs, 1_800_000);
  assert.equal(c.frequencyDays, 30);
  assert.equal(c.linkTtlDays, 30);
  assert.equal(c.dryRun, false);
  assert.equal(c.port, 8080);
  assert.equal(c.stateFile, "/data/state.json");
  assert.equal(c.schedulerIntervalMs, 15_000);
  assert.equal(c.textApiUrl, "https://api.livechatinc.com/v3.6");
  assert.equal(c.cdpUrl, "https://api.text.com/cdp");
  assert.equal(c.resendApiUrl, "https://api.resend.com");
});

for (const name of Object.keys(valid)) {
  test(`loadConfig requires ${name}`, () => {
    assert.throws(() => loadConfig({ ...valid, [name]: undefined }), new RegExp(name));
  });
}

test("loadConfig rejects a token that is not base64 account:token", () => {
  assert.throws(
    () => loadConfig({ ...valid, TEXT_TOKEN_BASE64: Buffer.from("nocolon").toString("base64") }),
    /TEXT_TOKEN_BASE64/,
  );
});

test("loadConfig rejects a short LINK_SECRET", () => {
  assert.throws(() => loadConfig({ ...valid, LINK_SECRET: "short" }), /LINK_SECRET/);
});

test("loadConfig allows http only on loopback and strips trailing slash", () => {
  assert.throws(() => loadConfig({ ...valid, PUBLIC_URL: "http://example.com" }), /PUBLIC_URL/);
  assert.equal(loadConfig({ ...valid, PUBLIC_URL: "http://localhost:8080" }).publicUrl, "http://localhost:8080");
  assert.equal(loadConfig({ ...valid, PUBLIC_URL: "https://x.trycloudflare.com/" }).publicUrl, "https://x.trycloudflare.com");
  for (const name of ["TEXT_API_URL", "TEXT_CDP_URL", "RESEND_API_URL"]) {
    assert.throws(() => loadConfig({ ...valid, [name]: "http://example.com" }), new RegExp(name));
  }
  assert.equal(loadConfig({ ...valid, TEXT_CDP_URL: "http://127.0.0.1:9000/" }).cdpUrl, "http://127.0.0.1:9000");
});

test("loadConfig parses DRY_RUN strictly", () => {
  assert.equal(loadConfig({ ...valid, DRY_RUN: "true" }).dryRun, true);
  assert.throws(() => loadConfig({ ...valid, DRY_RUN: "yes" }), /DRY_RUN/);
});

test("loadConfig rejects bad numbers", () => {
  assert.throws(() => loadConfig({ ...valid, PORT: "99999" }), /PORT/);
  assert.throws(() => loadConfig({ ...valid, SURVEY_FREQUENCY_DAYS: "-1" }), /SURVEY_FREQUENCY_DAYS/);
  assert.throws(() => loadConfig({ ...valid, SURVEY_DELAY: "soon" }), /SURVEY_DELAY/);
});

test("loadConfig keeps SCHEDULER_INTERVAL between 1s and 1h", () => {
  assert.equal(loadConfig({ ...valid, SCHEDULER_INTERVAL: "1s" }).schedulerIntervalMs, 1_000);
  assert.equal(loadConfig({ ...valid, SCHEDULER_INTERVAL: "1h" }).schedulerIntervalMs, 3_600_000);
  assert.throws(() => loadConfig({ ...valid, SCHEDULER_INTERVAL: "0s" }), /SCHEDULER_INTERVAL/);
  assert.throws(() => loadConfig({ ...valid, SCHEDULER_INTERVAL: "61m" }), /SCHEDULER_INTERVAL/);
});

test("parseDuration", () => {
  assert.equal(parseDuration("15s"), 15_000);
  assert.equal(parseDuration("30m"), 1_800_000);
  assert.equal(parseDuration("2h"), 7_200_000);
  assert.throws(() => parseDuration("5"));
});
