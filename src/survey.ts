import type { App } from "./app.ts";
import { sendSurveyEmail } from "./email.ts";
import { HttpError } from "./http.ts";
import { getChat } from "./text-api.ts";

const day = 86_400_000;

// Runs every 15 seconds (see main.ts). Each queued conversation whose SURVEY_DELAY has passed is
// checked once: it gets a survey email, or the log says why not. Then it leaves the queue, unless
// a temporary error means it should be tried again on the next run.
export async function sendDueSurveys(app: App, now = Date.now()): Promise<void> {
  for (const [threadId, { chatId, dueAt }] of Object.entries(app.state.pending)) {
    if (dueAt > now) continue;

    try {
      await surveyConversation(app, chatId, threadId, dueAt, now);
    } catch (err) {
      if (canRetry(err)) {
        app.log("retrying", { chat_id: chatId, thread_id: threadId, error: String(err) });
        continue;
      }
      app.log("failed", { chat_id: chatId, thread_id: threadId, error: String(err) });
    }

    delete app.state.pending[threadId];
    app.save();
  }
}

async function surveyConversation(app: App, chatId: string, threadId: string, dueAt: number, now: number) {
  const { config, state, log } = app;
  const ids = { chat_id: chatId, thread_id: threadId };
  const skip = (reason: string) => log("skipped", { ...ids, reason });

  const chat = await getChat(config, chatId, threadId);
  if (chat.rated) return skip("rated");
  if (!chat.customerId || !chat.email) return skip("no_email");
  if (state.unsubscribed.includes(chat.email)) return skip("unsubscribed");
  const lastSurveyed = state.customers[chat.customerId]?.lastSurveyedAt ?? 0;
  if (now - lastSurveyed < config.frequencyDays * day) return skip("recently_surveyed");

  if (config.dryRun) return log("would_survey", { ...ids, customer_id: chat.customerId });

  try {
    await sendSurveyEmail(config, threadId, chat.email, dueAt);
  } catch (err) {
    // 409: Resend already took a send with this conversation's Idempotency-Key, for example one
    // that was in progress when the service restarted. The email went out, so record the survey.
    if (!(err instanceof HttpError && err.status === 409)) throw err;
  }
  state.surveys[threadId] = { chatId, customerId: chat.customerId, email: chat.email, sentAt: now };
  state.customers[chat.customerId] = { lastSurveyedAt: now };
  log("surveyed", { ...ids, customer_id: chat.customerId });
}

// Worth trying again on the next run: network errors, timeouts (408), rate limits (429), server
// errors (5xx), and a wrong API key (401), which can be fixed in .env. Other answers, such as an
// unknown chat or an address Resend refuses, won't change.
function canRetry(err: unknown): boolean {
  if (!(err instanceof HttpError)) return true;
  return [401, 408, 429].includes(err.status) || err.status >= 500;
}
