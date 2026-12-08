import type { IncomingMessage, ServerResponse } from "node:http";
import type { App } from "./app.ts";
import { readBody, sendHtml, sendStatus } from "./http.ts";
import { checkScoreLink, scoreSignature } from "./links.ts";
import { linkProblemPage, maxComment, messagePage, notFoundPage, ratingPage } from "./pages.ts";
import { saveCsat } from "./text-api.ts";

// GET /rate: the customer clicked a score in the email.
//
// Opening the link only shows a form with that score selected. Mailbox security scanners open
// every link in an email, so saving on open would record scores nobody gave. The score is saved
// when the customer submits the form (saveRating).
export function showRatingPage(app: App, url: URL, response: ServerResponse) {
  const { config, state } = app;
  const threadId = url.searchParams.get("thread") ?? "";
  const score = Number(url.searchParams.get("score"));
  const expires = Number(url.searchParams.get("expires"));

  const link = checkScoreLink(config.linkSecret, threadId, score, expires, url.searchParams.get("signature"));
  if (link !== "ok") return sendHtml(response, 400, linkProblemPage(link));
  if (!state.surveys[threadId]) return sendHtml(response, 404, notFoundPage);

  // The form carries a signature for every score, so the customer can still pick a different one.
  const signatures = [1, 2, 3, 4, 5].map((s) => scoreSignature(config.linkSecret, threadId, s, expires));
  sendHtml(response, 200, ratingPage({ threadId, score, expires, signatures }));
}

// POST /rate: the customer submitted the form. Saves the answer to the customer in Text.
export async function saveRating(app: App, request: IncomingMessage, response: ServerResponse) {
  const { config, state, log } = app;
  const body = await readBody(request);
  if (body === null) return sendStatus(response, 413);
  const form = new URLSearchParams(body);
  const threadId = form.get("thread") ?? "";
  const score = Number(form.get("score"));
  const expires = Number(form.get("expires"));
  const comment = (form.get("comment") ?? "").trim();

  const link = checkScoreLink(config.linkSecret, threadId, score, expires, form.get(`signature${score}`));
  if (link !== "ok") return sendHtml(response, 400, linkProblemPage(link));
  const survey = state.surveys[threadId];
  if (!survey) return sendHtml(response, 404, notFoundPage);
  if (comment.length > maxComment) {
    return sendHtml(response, 400, messagePage("Comment too long", `Please keep your comment under ${maxComment} characters.`));
  }

  if (config.dryRun) return sendHtml(response, 200, messagePage("Thank you", "Dry run: nothing was saved."));

  const answer = { score, comment: comment || null, chatId: survey.chatId };
  try {
    await saveCsat(config, app.csatProperties, survey.customerId, answer);
  } catch (err) {
    log("save_failed", { chat_id: survey.chatId, thread_id: threadId, error: String(err) });
    return sendHtml(response, 502, messagePage("Something went wrong", "We couldn't save your answer. Please try again later."));
  }
  log("saved", { chat_id: survey.chatId, thread_id: threadId, score });
  sendHtml(response, 200, messagePage("Thank you", "Thanks for your feedback."));
}
