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
    // A redirect becomes an error instead of sending the request body, with customer data, to another address.
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new HttpError(url, response.status);
  const text = await response.text();
  return JSON.parse(text || "{}");
}

// Webhooks and the rating form are small. Anyone can send a request, so stop reading at 64 KiB
// (and return null) rather than fill the memory with a huge one.
const maxBodySize = 64 * 1024;

export async function readBody(request: IncomingMessage): Promise<string | null> {
  request.setEncoding("utf8");
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > maxBodySize) return null;
  }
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
