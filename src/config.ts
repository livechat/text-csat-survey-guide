export type Config = {
  textToken: string;
  webhookSecret: string;
  resendKey: string;
  resendFrom: string;
  linkSecret: string;
  publicUrl: string;
  surveyDelayMs: number;
  frequencyDays: number;
  linkTtlDays: number;
  dryRun: boolean;
  port: number;
  stateFile: string;
  textApiUrl: string;
  cdpUrl: string;
  resendApiUrl: string;
};

type Env = Record<string, string | undefined>;

// Reads the settings from environment variables (.env). See .env.example for what each one does.
export function loadConfig(env: Env): Config {
  const linkSecret = required(env, "LINK_SECRET");
  if (linkSecret.length < 32) throw new Error("LINK_SECRET must be at least 32 characters");

  // Strict, so a typo like DRY_RUN=True can't send real emails.
  const dryRun = env.DRY_RUN || "false";
  if (dryRun !== "true" && dryRun !== "false") throw new Error("DRY_RUN must be true or false");

  return {
    textToken: required(env, "TEXT_TOKEN_BASE64"),
    webhookSecret: required(env, "TEXT_WEBHOOK_SECRET"),
    resendKey: required(env, "RESEND_API_KEY"),
    resendFrom: required(env, "RESEND_FROM"),
    linkSecret,
    publicUrl: withoutTrailingSlash(required(env, "PUBLIC_URL")),
    surveyDelayMs: duration(env, "SURVEY_DELAY", "30m"),
    frequencyDays: wholeNumber(env, "SURVEY_FREQUENCY_DAYS", 30),
    linkTtlDays: wholeNumber(env, "LINK_TTL_DAYS", 30, 1),
    dryRun: dryRun === "true",
    port: wholeNumber(env, "PORT", 8080),
    stateFile: env.STATE_FILE || "/data/state.json",
    textApiUrl: withoutTrailingSlash(env.TEXT_API_URL || "https://api.livechatinc.com/v3.6"),
    cdpUrl: withoutTrailingSlash(env.TEXT_CDP_URL || "https://api.text.com/cdp"),
    resendApiUrl: withoutTrailingSlash(env.RESEND_API_URL || "https://api.resend.com"),
  };
}

function required(env: Env, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function wholeNumber(env: Env, name: string, fallback: number, min = 0): number {
  const value = Number(env[name] || fallback);
  if (!Number.isInteger(value)) throw new Error(`${name} must be a whole number`);
  if (value < min) throw new Error(`${name} must be at least ${min}`);
  return value;
}

// A duration such as 90s, 30m or 2h, in milliseconds.
function duration(env: Env, name: string, fallback: string): number {
  const match = /^(\d+)([smh])$/.exec(env[name] || fallback);
  if (!match) throw new Error(`${name} must be a duration such as 90s, 30m or 2h`);
  const unit = { s: 1000, m: 60_000, h: 3_600_000 }[match[2] as "s" | "m" | "h"];
  return Number(match[1]) * unit;
}

function withoutTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
