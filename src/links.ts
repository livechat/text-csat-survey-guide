import { createHmac, timingSafeEqual } from "node:crypto";
import type { Config } from "./config.ts";

// The links in the survey email are signed with LINK_SECRET. A score link signs its thread,
// score and expiry, so changing any of them in the address bar makes the link invalid.

export function scoreSignature(secret: string, threadId: string, score: number, expires: number): string {
  return createHmac("sha256", secret).update(`rate:${threadId}:${score}:${expires}`).digest("hex");
}

// The unsubscribe link signs only the thread, so it keeps working after the score links expire.
export function unsubscribeSignature(secret: string, threadId: string): string {
  return createHmac("sha256", secret).update(`unsubscribe:${threadId}`).digest("hex");
}

export function scoreLink(config: Config, threadId: string, score: number, expires: number): string {
  const signature = scoreSignature(config.linkSecret, threadId, score, expires);
  const query = new URLSearchParams({ thread: threadId, score: String(score), expires: String(expires), signature });
  return `${config.publicUrl}/rate?${query}`;
}

export function unsubscribeLink(config: Config, threadId: string): string {
  const query = new URLSearchParams({ thread: threadId, signature: unsubscribeSignature(config.linkSecret, threadId) });
  return `${config.publicUrl}/unsubscribe?${query}`;
}

// Checks the values from a score link, or from the rating form, which carries the same values.
export function checkScoreLink(
  secret: string,
  threadId: string,
  score: number,
  expires: number,
  signature: string | null,
): "ok" | "invalid" | "expired" {
  if (![1, 2, 3, 4, 5].includes(score)) return "invalid";
  if (!secretMatches(scoreSignature(secret, threadId, score, expires), signature)) return "invalid";
  if (expires * 1000 < Date.now()) return "expired";
  return "ok";
}

// Compares in constant time, so response times don't reveal how much of a guess was right.
export function secretMatches(expected: string, given: unknown): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
