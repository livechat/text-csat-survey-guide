import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Config } from "./config.ts";
import { checkRate, checkUnsubscribe, rateSig, type LinkCheck } from "./links.ts";
import type { Log } from "./log.ts";
import { messagePage, ratePage, unsubscribePage } from "./pages.ts";
import type { State } from "./state.ts";

export type AppDeps = {
  cfg: Config;
  state: State;
  save: () => Promise<void>;
  log: Log;
  saveCsat: (customerId: string, v: { score: number; comment: string | null; chatId: string }) => Promise<void>;
};

const maxBody = 64 * 1024;
const maxComment = 2000;

// Returns null as soon as the body grows past maxBody, without reading the rest.
async function readBody(req: IncomingMessage): Promise<string | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > maxBody) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// Hashing first gives equal-length inputs, so the comparison time doesn't depend on the secret.
function sameSecret(a: string, b: string): boolean {
  const hash = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

function html(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  });
  res.end(body);
}

function status(res: ServerResponse, code: number) {
  res.writeHead(code);
  res.end();
}

function linkProblem(res: ServerResponse, check: Exclude<LinkCheck, "ok">) {
  if (check === "expired") html(res, 400, messagePage("Link expired", "This link has expired."));
  else html(res, 400, messagePage("Link not valid", "This link is not valid. Please use the link from your email."));
}

export function createHandler(deps: AppDeps) {
  const { cfg, state, log } = deps;

  // Logged with the status only, so a wrong TEXT_WEBHOOK_SECRET shows up in the logs without the body.
  function reject(res: ServerResponse, code: number) {
    log("webhook_rejected", { status: code });
    status(res, code);
  }

  async function webhook(req: IncomingMessage, res: ServerResponse) {
    const body = await readBody(req);
    if (body === null) return reject(res, 413);
    let hook: { secret_key?: unknown; action?: unknown; payload?: { chat_id?: unknown; thread_id?: unknown } };
    try {
      hook = JSON.parse(body);
    } catch {
      return reject(res, 400);
    }
    if (typeof hook !== "object" || hook === null) return reject(res, 400);
    if (typeof hook.secret_key !== "string" || !sameSecret(hook.secret_key, cfg.webhookSecret)) return reject(res, 401);
    if (hook.action !== "chat_deactivated") return status(res, 204);
    const chatId = hook.payload?.chat_id;
    const threadId = hook.payload?.thread_id;
    if (typeof chatId !== "string" || !chatId || typeof threadId !== "string" || !threadId) return reject(res, 400);

    // A chat continues across conversations, so each closed thread is a survey candidate.
    // Text can deliver the same webhook more than once: a thread is queued at most once.
    if (!state.pending[threadId] && !state.surveys[threadId]) {
      state.pending[threadId] = { chatId, dueAt: Date.now() + cfg.surveyDelayMs };
      await deps.save();
      log("queued", { chat_id: chatId, thread_id: threadId });
    }
    status(res, 202);
  }

  function showRate(url: URL, res: ServerResponse) {
    const q = Object.fromEntries(url.searchParams);
    const check = checkRate(cfg.linkSecret, q, Date.now());
    if (check !== "ok") return linkProblem(res, check);
    if (!state.surveys[q.thread]) return html(res, 404, messagePage("Survey not found", "We couldn't find this survey."));
    const exp = Number(q.exp);
    const sigs = [1, 2, 3, 4, 5].map((s) => rateSig(cfg.linkSecret, q.thread, s, exp));
    html(res, 200, ratePage({ thread: q.thread, exp: q.exp, score: Number(q.score), sigs }));
  }

  async function submitRate(req: IncomingMessage, res: ServerResponse) {
    const body = await readBody(req);
    if (body === null) return status(res, 413);
    const form = new URLSearchParams(body);
    const q = {
      thread: form.get("thread") ?? undefined,
      exp: form.get("exp") ?? undefined,
      score: form.get("score") ?? undefined,
      // The page carries one signature per score, so the customer can change their mind: check the chosen one.
      sig: form.get(`sig${form.get("score")}`) ?? undefined,
    };
    const check = checkRate(cfg.linkSecret, q, Date.now());
    if (check !== "ok") return linkProblem(res, check);
    const survey = state.surveys[q.thread!];
    if (!survey) return html(res, 404, messagePage("Survey not found", "We couldn't find this survey."));

    const comment = (form.get("comment") ?? "").trim();
    if (comment.length > maxComment) {
      return html(res, 400, messagePage("Comment too long", `Please keep your comment under ${maxComment} characters.`));
    }
    if (cfg.dryRun) return html(res, 200, messagePage("Thank you", "Dry run: nothing was saved."));

    const score = Number(q.score);
    try {
      await deps.saveCsat(survey.customerId, { score, comment: comment || null, chatId: survey.chatId });
    } catch (err) {
      log("save_failed", { chat_id: survey.chatId, thread_id: q.thread, error: err instanceof Error ? err.message : String(err) });
      return html(res, 502, messagePage("Something went wrong", "We couldn't save your answer. Please try again later."));
    }
    log("saved", { chat_id: survey.chatId, thread_id: q.thread, score });
    html(res, 200, messagePage("Thank you", "Thanks for your feedback."));
  }

  async function unsubscribe(req: IncomingMessage, url: URL, res: ServerResponse) {
    const q = Object.fromEntries(url.searchParams);
    // Unsubscribing must keep working after the survey links expire, so only the signature counts.
    if (checkUnsubscribe(cfg.linkSecret, q, Date.now()) === "invalid") return linkProblem(res, "invalid");
    if (req.method === "GET") return html(res, 200, unsubscribePage({ thread: q.thread, exp: q.exp, sig: q.sig }));

    await readBody(req); // One-click clients send "List-Unsubscribe=One-Click"; the signed URL carries everything.
    const survey = state.surveys[q.thread];
    if (!survey) return html(res, 404, messagePage("Survey not found", "We couldn't find this survey."));
    if (!state.unsubscribed.includes(survey.email)) {
      state.unsubscribed.push(survey.email);
      await deps.save();
      log("unsubscribed", { chat_id: survey.chatId, thread_id: q.thread });
    }
    html(res, 200, messagePage("Unsubscribed", "You won't receive these surveys anymore."));
  }

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://localhost");
    const key = `${req.method} ${url.pathname}`;
    if (key === "POST /webhooks/text") return webhook(req, res);
    if (key === "GET /rate") return showRate(url, res);
    if (key === "POST /rate") return submitRate(req, res);
    if (key === "GET /unsubscribe" || key === "POST /unsubscribe") return unsubscribe(req, url, res);
    if (key === "GET /healthz") return status(res, 204);
    status(res, 404);
  }

  return (req: IncomingMessage, res: ServerResponse) => {
    route(req, res).catch((err) => {
      log("request_failed", { path: req.url?.split("?")[0], error: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) status(res, 500);
      else res.end();
    });
  };
}
