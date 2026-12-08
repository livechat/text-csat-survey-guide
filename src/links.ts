import { createHmac, timingSafeEqual } from "node:crypto";

// Links in the survey email are signed, so the rating page can trust which conversation (thread) and score they carry.
// The signature covers every value in the link: changing the thread, score or expiry breaks it.

export type LinkCheck = "ok" | "invalid" | "expired";

export function linkExpiry(dueAt: number, ttlDays: number): number {
  return Math.floor(dueAt / 1000) + ttlDays * 86_400;
}

function sign(secret: string, message: string): string {
  return createHmac("sha256", secret).update(message).digest("hex");
}

export function rateSig(secret: string, threadId: string, score: number, exp: number): string {
  return sign(secret, `rate:${threadId}:${score}:${exp}`);
}

export function unsubscribeSig(secret: string, threadId: string, exp: number): string {
  return sign(secret, `unsubscribe:${threadId}:${exp}`);
}

export function rateUrl(base: string, secret: string, threadId: string, score: number, exp: number): string {
  const q = new URLSearchParams({ thread: threadId, score: String(score), exp: String(exp), sig: rateSig(secret, threadId, score, exp) });
  return `${base}/rate?${q}`;
}

export function unsubscribeUrl(base: string, secret: string, threadId: string, exp: number): string {
  const q = new URLSearchParams({ thread: threadId, exp: String(exp), sig: unsubscribeSig(secret, threadId, exp) });
  return `${base}/unsubscribe?${q}`;
}

function sameSig(expected: string, given: string | undefined): boolean {
  if (!given || !/^[0-9a-f]+$/.test(given)) return false;
  const a = Buffer.from(expected, "hex");
  const b = Buffer.from(given, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// The signature is checked before the expiry, so an unsigned link never learns whether it expired.
function check(expected: string | undefined, sig: string | undefined, exp: string | undefined, nowMs: number): LinkCheck {
  if (expected === undefined || !sameSig(expected, sig)) return "invalid";
  return Number(exp) * 1000 < nowMs ? "expired" : "ok";
}

function validExp(exp: string | undefined): exp is string {
  return exp !== undefined && /^\d+$/.test(exp);
}

export function checkRate(
  secret: string,
  q: { thread?: string; score?: string; exp?: string; sig?: string },
  nowMs: number,
): LinkCheck {
  const ok = q.thread && q.score && /^[1-5]$/.test(q.score) && validExp(q.exp);
  return check(ok ? rateSig(secret, q.thread!, Number(q.score), Number(q.exp)) : undefined, q.sig, q.exp, nowMs);
}

export function checkUnsubscribe(secret: string, q: { thread?: string; exp?: string; sig?: string }, nowMs: number): LinkCheck {
  const ok = q.thread && validExp(q.exp);
  return check(ok ? unsubscribeSig(secret, q.thread!, Number(q.exp)) : undefined, q.sig, q.exp, nowMs);
}
