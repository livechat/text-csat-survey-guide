// Errors carry the path and status only: never the token, the request or the response body,
// which can hold customer data.
export class HttpError extends Error {
  status: number;
  path: string;
  notJson: boolean;

  constructor(path: string, status: number, notJson = false) {
    let message = `${path}: HTTP ${status}`;
    if (status === 0) message = `${path}: request failed`;
    if (notJson) message = `${path}: HTTP ${status} response is not JSON`;
    super(message);
    this.status = status;
    this.path = path;
    this.notJson = notJson;
  }
}

// Errors that retrying won't fix: a redirect or a success response that isn't JSON (usually a wrong
// base URL), and a 4xx such as an unknown chat or a bad address. Not 401: once the API key in .env is
// fixed, the conversation can still get its survey. Not 408 or 429: a timeout or rate limit passes.
export function isPermanent(err: unknown): boolean {
  if (!(err instanceof HttpError)) return false;
  if (err.notJson || (err.status >= 300 && err.status < 400)) return true;
  return err.status >= 400 && err.status < 500 && ![401, 408, 429].includes(err.status);
}

export async function postJson(url: string, auth: string, body: unknown, headers: Record<string, string> = {}): Promise<unknown> {
  const path = new URL(url).pathname;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { authorization: auth, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new HttpError(path, 0);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(path, res.status);
  }
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    // JSON.parse quotes the text it failed on, so its error would put the body in the logs.
    throw new HttpError(path, res.status, true);
  }
}
