import type { Config } from "./config.ts";
import { HttpError, isPermanent } from "./http.ts";
import type { Log } from "./log.ts";
import type { State } from "./state.ts";
import type { ChatInfo } from "./text.ts";

export type SkipReason = "rated" | "no_email" | "unsubscribed" | "recently_surveyed";

export function decide(chat: ChatInfo, state: State, nowMs: number, frequencyDays: number): SkipReason | null {
  if (chat.rated) return "rated";
  if (!chat.customerId || !chat.email) return "no_email";
  if (state.unsubscribed.includes(chat.email)) return "unsubscribed";
  const last = state.customers[chat.customerId]?.lastSurveyedAt;
  if (last !== undefined && nowMs - last < frequencyDays * 86_400_000) return "recently_surveyed";
  return null;
}

export type Deps = {
  cfg: Config;
  state: State;
  save: () => Promise<void>;
  log: Log;
  getChat: (chatId: string, threadId: string) => Promise<ChatInfo>;
  sendSurvey: (threadId: string, email: string, dueAt: number) => Promise<void>;
};

// One scheduler tick: check every closed thread whose delay has passed, then survey it or log why not.
export async function processDue(deps: Deps, nowMs: number): Promise<void> {
  const { cfg, state, log } = deps;
  let changed = false;

  for (const [threadId, { chatId, dueAt }] of Object.entries(state.pending)) {
    if (dueAt > nowMs) continue;

    const done = (msg: string, fields: Record<string, unknown>) => {
      log(msg, { chat_id: chatId, thread_id: threadId, ...fields });
      delete state.pending[threadId];
      changed = true;
    };
    // Transient errors keep the thread pending; the idempotency key makes the retried send safe.
    const failed = (reason: string, err: unknown) => {
      const status = err instanceof HttpError ? err.status : undefined;
      if (isPermanent(err)) done("skipped", { reason, status });
      else log("retrying", { chat_id: chatId, thread_id: threadId, status, error: err instanceof HttpError ? undefined : String(err) });
    };

    let chat: ChatInfo;
    try {
      chat = await deps.getChat(chatId, threadId);
    } catch (err) {
      failed("fetch_failed", err);
      continue;
    }

    const reason = decide(chat, state, nowMs, cfg.frequencyDays);
    if (reason) {
      done("skipped", { reason });
      continue;
    }
    const customerId = chat.customerId!;
    const email = chat.email!;

    if (cfg.dryRun) {
      done("would_survey", { customer_id: customerId });
      continue;
    }

    try {
      await deps.sendSurvey(threadId, email, dueAt);
    } catch (err) {
      // 409: Resend already has a send with this idempotency key (one still in progress, or one sent
      // before a restart). Record the survey so the customer's links work and no second email goes out.
      if (!(err instanceof HttpError && err.status === 409)) {
        failed("send_failed", err);
        continue;
      }
    }
    state.surveys[threadId] = { chatId, customerId, email, sentAt: nowMs, dueAt };
    state.customers[customerId] = { lastSurveyedAt: nowMs };
    done("surveyed", { customer_id: customerId });
  }

  if (changed) await deps.save();
}
