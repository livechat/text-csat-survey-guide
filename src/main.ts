import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { printLog, type App, type Log } from "./app.ts";
import { loadConfig, type Config } from "./config.ts";
import { sendStatus } from "./http.ts";
import { saveRating, showRatingPage } from "./rating.ts";
import { loadState, saveState } from "./state.ts";
import { sendDueSurveys } from "./survey.ts";
import { findCsatProperties } from "./text-api.ts";
import { handleUnsubscribe } from "./unsubscribe.ts";
import { handleWebhook } from "./webhook.ts";

const checkEverySeconds = 15;

export async function route(app: App, request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", "http://localhost");
  switch (`${request.method} ${url.pathname}`) {
    case "POST /webhooks/text":
      return handleWebhook(app, request, response);
    case "GET /rate":
      return showRatingPage(app, url, response);
    case "POST /rate":
      return saveRating(app, request, response);
    case "GET /unsubscribe":
    case "POST /unsubscribe":
      return handleUnsubscribe(app, request, url, response);
    case "GET /healthz":
      return sendStatus(response, 204);
    default:
      return sendStatus(response, 404);
  }
}

export async function start(config: Config, log: Log = printLog) {
  const state = loadState(config.stateFile);
  // Also proves that the Text token works, before the service accepts any webhook.
  const csatProperties = await findCsatProperties(config);
  const app: App = { config, state, csatProperties, log, save: () => saveState(config.stateFile, state) };

  const server = createServer((request, response) => {
    route(app, request, response).catch((err) => {
      log("request_failed", { path: request.url?.split("?")[0], error: String(err) });
      if (response.headersSent) response.end();
      else sendStatus(response, 500);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, resolve);
  });

  // Check the queue every 15 seconds. The next check is scheduled when the previous one ends,
  // so two checks never run at once.
  let stopped = false;
  let timer: NodeJS.Timeout;
  async function checkQueue() {
    try {
      await sendDueSurveys(app);
    } catch (err) {
      log("check_failed", { error: String(err) });
    }
    if (!stopped) timer = setTimeout(checkQueue, checkEverySeconds * 1000);
  }
  timer = setTimeout(checkQueue, checkEverySeconds * 1000);

  return {
    app,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop() {
      stopped = true;
      clearTimeout(timer);
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (import.meta.main) {
  try {
    const config = loadConfig(process.env);
    await start(config);
    printLog("listening", { port: config.port, dry_run: config.dryRun });
  } catch (err) {
    printLog("startup_failed", { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  }
}
