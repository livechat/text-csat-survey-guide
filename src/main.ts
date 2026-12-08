import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { createHandler } from "./app.ts";
import { loadConfig, type Config } from "./config.ts";
import { log as jsonLog, type Log } from "./log.ts";
import { sendSurvey } from "./resend.ts";
import { loadState, saveState } from "./state.ts";
import { processDue } from "./survey.ts";
import { getChat, resolveProperties, saveCsat } from "./text.ts";

export async function start(cfg: Config, log: Log) {
  const state = await loadState(cfg.stateFile);
  // Fails fast when a CSAT property is missing, and also checks the Text token works.
  const props = await resolveProperties(cfg);

  // Saves run one at a time, so two writers never share the temp file.
  let saving: Promise<void> = Promise.resolve();
  const save = () => (saving = saving.catch(() => {}).then(() => saveState(cfg.stateFile, state)));

  const server = createServer(
    createHandler({ cfg, state, save, log, saveCsat: (customerId, v) => saveCsat(cfg, props, customerId, v) }),
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(cfg.port, resolve);
  });

  const deps = {
    cfg,
    state,
    save,
    log,
    getChat: (chatId: string, threadId: string) => getChat(cfg, chatId, threadId),
    sendSurvey: (threadId: string, email: string, dueAt: number) => sendSurvey(cfg, threadId, email, dueAt),
  };
  // A check that is still running is reused, so two checks never overlap.
  let running: Promise<void> | null = null;
  function tick(): Promise<void> {
    if (!running) {
      running = processDue(deps, Date.now()).finally(() => {
        running = null;
      });
    }
    return running;
  }
  const timer = setInterval(() => {
    tick().catch((err) => log("tick_failed", { error: err instanceof Error ? err.message : String(err) }));
  }, cfg.schedulerIntervalMs);

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    tick,
    async close() {
      clearInterval(timer);
      await new Promise((resolve) => server.close(resolve));
      // Wait for work in progress to finish. Its errors were already reported, so don't fail shutdown.
      await running?.catch(() => {});
      await saving.catch(() => {});
    },
  };
}

if (import.meta.main) {
  try {
    const cfg = loadConfig(process.env);
    const app = await start(cfg, jsonLog);
    jsonLog("listening", { port: cfg.port, dry_run: cfg.dryRun });
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, async () => {
        await app.close();
        process.exit(0);
      });
    }
  } catch (err) {
    jsonLog("startup_failed", { error: err instanceof Error ? err.message : String(err) });
    process.exit(1);
  }
}
