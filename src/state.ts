import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

// Everything the service remembers. A Text chat continues across conversations, and each
// conversation is a thread, so conversations are keyed by thread ID.
// shortcut: one JSON file, rewritten on every change; a production service needs a database.
export type State = {
  // Conversations that ended and wait for SURVEY_DELAY to pass.
  pending: Record<string, { chatId: string; dueAt: number }>;
  // Conversations that got a survey email. The rating and unsubscribe pages look them up.
  surveys: Record<string, { chatId: string; customerId: string; email: string; sentAt: number }>;
  // When each customer last got a survey, by customer ID.
  customers: Record<string, { lastSurveyedAt: number }>;
  // Emails of customers who unsubscribed.
  unsubscribed: string[];
};

export function loadState(path: string): State {
  const empty: State = { pending: {}, surveys: {}, customers: {}, unsubscribed: [] };
  if (!existsSync(path)) return empty;
  try {
    return { ...empty, ...JSON.parse(readFileSync(path, "utf8")) };
  } catch {
    throw new Error(`STATE_FILE ${path} can't be read; fix or delete it`);
  }
}

// Writes a temp file and renames it, so a crash never leaves half a file behind. The writes are
// synchronous: the file is small, and two writes can never overlap.
export function saveState(path: string, state: State): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, JSON.stringify(state, null, 2));
  renameSync(`${path}.tmp`, path);
}
