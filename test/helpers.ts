import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { App } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import { loadState } from "../src/state.ts";

type Test = { after: (fn: () => unknown) => void };
export type Call = { path: string; body: any; headers: IncomingHttpHeaders };
type Reply = { status?: number; json?: unknown; headers?: Record<string, string> };

// A local HTTP server standing in for Text, the CDP and Resend. It records every request it gets.
export async function mockApi(t: Test, reply: (path: string, body: any) => Reply = () => ({})) {
  const calls: Call[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const path = request.url ?? "";
    const body = raw ? JSON.parse(raw) : undefined;
    calls.push({ path, body, headers: request.headers });
    const { status = 200, json = {}, headers = {} } = reply(path, body);
    response.writeHead(status, { "content-type": "application/json", ...headers });
    response.end(JSON.stringify(json));
  });
  const url = await listen(t, server);
  return { url, calls, to: (path: string) => calls.filter((c) => c.path === path) };
}

// Serves one request handler on a free local port and returns its address.
export async function serve(t: Test, handler: (request: IncomingMessage, response: ServerResponse) => unknown) {
  return listen(t, createServer(handler));
}

async function listen(t: Test, server: ReturnType<typeof createServer>) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    textToken: "dGVzdDp0b2tlbg==",
    webhookSecret: "webhook-secret",
    resendKey: "re_test",
    resendFrom: "Support <survey@example.com>",
    linkSecret: "s".repeat(32),
    publicUrl: "https://survey.example.test",
    surveyDelayMs: 0,
    frequencyDays: 30,
    linkTtlDays: 30,
    dryRun: false,
    port: 0,
    stateFile: "/nonexistent/state.json",
    textApiUrl: "http://127.0.0.1:1",
    cdpUrl: "http://127.0.0.1:1",
    resendApiUrl: "http://127.0.0.1:1",
    ...overrides,
  };
}

// An App with empty state that records its logs and counts its saves instead of writing a file.
export function testApp(config: Config) {
  const logs: { msg: string; [field: string]: unknown }[] = [];
  let saves = 0;
  const app: App = {
    config,
    state: loadState("/nonexistent/state.json"),
    save: () => {
      saves++;
    },
    csatProperties: { score: "p-score", comment: "p-comment", chatId: "p-chat" },
    log: (msg, fields) => logs.push({ msg, ...fields }),
  };
  return { app, logs, saves: () => saves };
}
