import type { IncomingMessage, ServerResponse } from "node:http";
import type { App } from "./app.ts";
import { sendHtml } from "./http.ts";
import { secretMatches, unsubscribeSignature } from "./links.ts";
import { linkProblemPage, messagePage, notFoundPage, unsubscribePage } from "./pages.ts";

// The unsubscribe link in every survey email. GET shows a confirmation button; POST records the
// unsubscribe. Mail apps with their own Unsubscribe button POST here directly.
export function handleUnsubscribe(app: App, request: IncomingMessage, url: URL, response: ServerResponse) {
  const { config, state, log } = app;
  const threadId = url.searchParams.get("thread") ?? "";
  const signature = url.searchParams.get("signature");

  if (!secretMatches(unsubscribeSignature(config.linkSecret, threadId), signature)) {
    return sendHtml(response, 400, linkProblemPage("invalid"));
  }
  if (request.method === "GET") return sendHtml(response, 200, unsubscribePage(url.search));

  const survey = state.surveys[threadId];
  if (!survey) return sendHtml(response, 404, notFoundPage);
  if (!state.unsubscribed.includes(survey.email)) {
    state.unsubscribed.push(survey.email);
    app.save();
    log("unsubscribed", { chat_id: survey.chatId, thread_id: threadId });
  }
  sendHtml(response, 200, messagePage("Unsubscribed", "You won't receive these surveys anymore."));
}
