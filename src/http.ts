import type { IncomingMessage, ServerResponse } from "node:http";

// An API answered with an error status. The message holds the path and the status only, never
// the response body, which can contain customer data.
export class HttpError extends Error {
  status: number;

  constructor(url: string, status: number) {
    super(`${new URL(url).pathname}: HTTP ${status}`);
    this.status = status;
  }
}

// Sends a JSON POST request to an API and returns its JSON answer.
export async function postJson<T>(
  url: string,
  authorization: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new HttpError(url, response.status);
  const text = await response.text();
  return JSON.parse(text || "{}");
}

export async function readBody(request: IncomingMessage): Promise<string> {
  request.setEncoding("utf8");
  let body = "";
  for await (const chunk of request) body += chunk;
  return body;
}

export function sendHtml(response: ServerResponse, status: number, html: string) {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8" });
  response.end(html);
}

export function sendStatus(response: ServerResponse, status: number) {
  response.writeHead(status);
  response.end();
}
