import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import type { Config } from "../src/config.ts";

export type Call = { path: string; body: any; headers: IncomingHttpHeaders };
type Reply = { status?: number; json?: unknown; raw?: string };

// A local HTTP server standing in for Text, the CDP and Resend. It records every request it gets.
export async function mockServer(handler: (path: string, body: any, headers: IncomingHttpHeaders) => Reply) {
  const calls: Call[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : undefined;
    const path = req.url ?? "";
    calls.push({ path, body, headers: req.headers });
    const reply = handler(path, body, req.headers);
    res.writeHead(reply.status ?? 200, { "content-type": "application/json" });
    res.end(reply.raw ?? JSON.stringify(reply.json ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export function testConfig(overrides: Partial<Config> = {}): Config {
  return {
    textToken: Buffer.from("account:token").toString("base64"),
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
    schedulerIntervalMs: 15_000,
    textApiUrl: "http://127.0.0.1:1",
    cdpUrl: "http://127.0.0.1:1",
    resendApiUrl: "http://127.0.0.1:1",
    ...overrides,
  };
}
