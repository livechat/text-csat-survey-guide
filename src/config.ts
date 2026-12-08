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
  schedulerIntervalMs: number;
  textApiUrl: string;
  cdpUrl: string;
  resendApiUrl: string;
};

type Env = Record<string, string | undefined>;

const units: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000 };

export function parseDuration(raw: string): number {
  const match = /^(\d+)([smh])$/.exec(raw);
  if (!match) throw new Error(`invalid duration "${raw}", use for example 15s, 30m or 2h`);
  return Number(match[1]) * units[match[2]];
}

function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function optional(env: Env, name: string, fallback: string): string {
  return env[name]?.trim() || fallback;
}

// Plain http is allowed only on loopback, so tests can point the service at local mock servers.
function baseUrl(name: string, raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be a URL`);
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new Error(`${name} must use https (http is allowed only on localhost)`);
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must not contain credentials, a query or a fragment`);
  }
  return raw.replace(/\/+$/, "");
}

function integer(env: Env, name: string, fallback: string, min: number, max: number): number {
  const raw = optional(env, name, fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) {
    throw new Error(`${name} must be a whole number between ${min} and ${max}`);
  }
  return value;
}

function duration(env: Env, name: string, fallback: string): number {
  try {
    return parseDuration(optional(env, name, fallback));
  } catch {
    throw new Error(`${name} must be a duration such as 15s, 30m or 2h`);
  }
}

// 0 would run the scheduler in a tight loop, and Node turns intervals over ~24 days into 1 ms.
function interval(env: Env, name: string, fallback: string): number {
  const ms = duration(env, name, fallback);
  if (ms < 1_000 || ms > 3_600_000) throw new Error(`${name} must be between 1s and 1h`);
  return ms;
}

export function loadConfig(env: Env): Config {
  const textToken = required(env, "TEXT_TOKEN_BASE64");
  const [accountId, token] = Buffer.from(textToken, "base64").toString("utf8").split(":");
  if (!accountId || !token) {
    throw new Error("TEXT_TOKEN_BASE64 must be the Base64-encoded account_id:personal_access_token value");
  }

  const linkSecret = required(env, "LINK_SECRET");
  if (linkSecret.length < 32) throw new Error("LINK_SECRET must be at least 32 characters");

  const dryRun = optional(env, "DRY_RUN", "false");
  if (dryRun !== "true" && dryRun !== "false") throw new Error("DRY_RUN must be true or false");

  return {
    textToken,
    webhookSecret: required(env, "TEXT_WEBHOOK_SECRET"),
    resendKey: required(env, "RESEND_API_KEY"),
    resendFrom: required(env, "RESEND_FROM"),
    linkSecret,
    publicUrl: baseUrl("PUBLIC_URL", required(env, "PUBLIC_URL")),
    surveyDelayMs: duration(env, "SURVEY_DELAY", "30m"),
    frequencyDays: integer(env, "SURVEY_FREQUENCY_DAYS", "30", 0, 3650),
    linkTtlDays: integer(env, "LINK_TTL_DAYS", "30", 1, 365),
    dryRun: dryRun === "true",
    port: integer(env, "PORT", "8080", 0, 65535),
    stateFile: optional(env, "STATE_FILE", "/data/state.json"),
    schedulerIntervalMs: interval(env, "SCHEDULER_INTERVAL", "15s"),
    textApiUrl: baseUrl("TEXT_API_URL", optional(env, "TEXT_API_URL", "https://api.livechatinc.com/v3.6")),
    cdpUrl: baseUrl("TEXT_CDP_URL", optional(env, "TEXT_CDP_URL", "https://api.text.com/cdp")),
    resendApiUrl: baseUrl("RESEND_API_URL", optional(env, "RESEND_API_URL", "https://api.resend.com")),
  };
}
