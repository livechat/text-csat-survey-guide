import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";

const env = {
  TEXT_TOKEN_BASE64: "dGVzdDp0b2tlbg==",
  TEXT_WEBHOOK_SECRET: "webhook-secret",
  RESEND_API_KEY: "re_test",
  RESEND_FROM: "Support <survey@example.com>",
  LINK_SECRET: "s".repeat(32),
  PUBLIC_URL: "https://survey.example.test/",
};

test("loadConfig applies defaults and strips a trailing slash", () => {
  const config = loadConfig(env);
  assert.equal(config.publicUrl, "https://survey.example.test");
  assert.equal(config.surveyDelayMs, 30 * 60_000);
  assert.equal(config.frequencyDays, 30);
  assert.equal(config.linkTtlDays, 30);
  assert.equal(config.dryRun, false);
  assert.equal(config.port, 8080);
  assert.equal(config.stateFile, "/data/state.json");
  assert.equal(config.textApiUrl, "https://api.livechatinc.com/v3.6");
  assert.equal(config.cdpUrl, "https://api.text.com/cdp");
  assert.equal(config.resendApiUrl, "https://api.resend.com");
});

for (const name of Object.keys(env)) {
  test(`loadConfig requires ${name}`, () => {
    assert.throws(() => loadConfig({ ...env, [name]: "" }), new RegExp(name));
  });
}

test("loadConfig rejects a short LINK_SECRET", () => {
  assert.throws(() => loadConfig({ ...env, LINK_SECRET: "short" }), /LINK_SECRET must be at least 32/);
});

test("loadConfig accepts only true or false for DRY_RUN", () => {
  assert.equal(loadConfig({ ...env, DRY_RUN: "true" }).dryRun, true);
  assert.throws(() => loadConfig({ ...env, DRY_RUN: "True" }), /DRY_RUN/);
});

test("loadConfig reads durations and rejects bad values", () => {
  assert.equal(loadConfig({ ...env, SURVEY_DELAY: "90s" }).surveyDelayMs, 90_000);
  assert.equal(loadConfig({ ...env, SURVEY_DELAY: "2h" }).surveyDelayMs, 7_200_000);
  assert.throws(() => loadConfig({ ...env, SURVEY_DELAY: "30" }), /SURVEY_DELAY/);
  assert.throws(() => loadConfig({ ...env, SURVEY_FREQUENCY_DAYS: "two" }), /SURVEY_FREQUENCY_DAYS/);
  assert.throws(() => loadConfig({ ...env, LINK_TTL_DAYS: "-1" }), /LINK_TTL_DAYS/);
  assert.throws(() => loadConfig({ ...env, LINK_TTL_DAYS: "0" }), /LINK_TTL_DAYS must be at least 1/);
});
