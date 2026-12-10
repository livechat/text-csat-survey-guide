import type { IncomingMessage, ServerResponse } from "node:http";
import type { App } from "./app.ts";
import { readBody, sendStatus } from "./http.ts";
import { secretMatches } from "./links.ts";

// The parts of Text's chat_deactivated webhook that the service uses.
type Webhook = {
  secret_key: string;
  action: string;
  payload: { chat_id: string; thread_id: string };
};

// Text calls this when a conversation ends. The service doesn't send the survey yet: the customer
// can still rate the chat for a while, so the conversation waits in a queue for SURVEY_DELAY
// (see survey.ts).
export async function handleWebhook(app: App, request: IncomingMessage, response: ServerResponse) {
  const { config, state, log } = app;

  // Logs the status only, never the body. A 401 usually means TEXT_WEBHOOK_SECRET is wrong.
  function reject(status: number) {
    log("webhook_rejected", { status });
    sendStatus(response, status);
  }

  const body = await readBody(request);
  if (body === null) return reject(413);
  let webhook: Webhook;
  try {
    webhook = JSON.parse(body);
  } catch {
    return reject(400);
  }

  // Every webhook carries the secret key Text showed when the webhook was created.
  if (!secretMatches(config.webhookSecret, webhook?.secret_key)) return reject(401);
  if (webhook.action !== "chat_deactivated") return sendStatus(response, 204);

  const chatId = webhook.payload?.chat_id;
  const threadId = webhook.payload?.thread_id;
  if (typeof chatId !== "string" || typeof threadId !== "string") return reject(400);

  // Text may deliver the same webhook more than once, so each conversation is queued only once.
  if (!state.pending[threadId] && !state.surveys[threadId]) {
    state.pending[threadId] = { chatId, dueAt: Date.now() + config.surveyDelayMs };
    app.save();
    log("queued", { chat_id: chatId, thread_id: threadId });
  }
  sendStatus(response, 202);
}
