import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

// shortcut: one JSON file, single process; use a database and a queue in production.
export type State = {
  // Keyed by thread ID: a Text chat continues across conversations, and each conversation is a thread.
  // Closed conversations waiting for SURVEY_DELAY to pass, by thread ID.
  pending: Record<string, { chatId: string; dueAt: number }>;
  // Conversations that got a survey email, by thread ID. The rating and unsubscribe pages read these.
  surveys: Record<string, { chatId: string; customerId: string; email: string; sentAt: number; dueAt: number }>;
  // When each customer last got a survey, by customer ID, for SURVEY_FREQUENCY_DAYS.
  customers: Record<string, { lastSurveyedAt: number }>;
  // Lowercased emails of customers who unsubscribed.
  unsubscribed: string[];
};

export function emptyState(): State {
  return { pending: {}, surveys: {}, customers: {}, unsubscribed: [] };
}

export async function loadState(path: string): Promise<State> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return emptyState();
    throw new Error(`cannot read STATE_FILE ${path} (${code})`);
  }
  try {
    return { ...emptyState(), ...JSON.parse(raw) };
  } catch {
    throw new Error(`STATE_FILE ${path} is not valid JSON; fix or delete it`);
  }
}

// Write to a temp file and rename it, so a crash mid-write never leaves a half-written state file.
export async function saveState(path: string, state: State): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(`${path}.tmp`, JSON.stringify(state, null, 2));
  await rename(`${path}.tmp`, path);
}
