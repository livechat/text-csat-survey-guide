// The HTML pages the customer sees. Every value that comes from a request is escaped.

// Shared with the survey email, so the email and the rating page ask the same thing.
export const question = "How satisfied were you with your recent chat with us?";
export const scoreLabels = ["Very poor", "Poor", "Okay", "Good", "Very good"];
export const maxComment = 2000;

const htmlEntities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => htmlEntities[char]);
}

export function ratingPage(form: { threadId: string; score: number; expires: number; signatures: string[] }): string {
  const options = scoreLabels.map((label, i) => {
    const score = i + 1;
    const checked = score === form.score ? " checked" : "";
    return `<label><input type="radio" name="score" value="${score}"${checked}> ${score} – ${label}</label>`;
  });
  const signatures = form.signatures.map((signature, i) => `<input type="hidden" name="signature${i + 1}" value="${signature}">`);

  return layout(
    "How was your chat?",
    `<form method="post" action="/rate">
<input type="hidden" name="thread" value="${escapeHtml(form.threadId)}">
<input type="hidden" name="expires" value="${form.expires}">
${signatures.join("\n")}
<fieldset>
<legend>${question}</legend>
${options.join("\n")}
</fieldset>
<label for="comment">Anything you'd like to add? (optional)</label>
<textarea id="comment" name="comment" maxlength="${maxComment}"></textarea>
<button type="submit">Send</button>
</form>`,
  );
}

// query is the signed query string of the unsubscribe link, such as "?thread=…&signature=…".
export function unsubscribePage(query: string): string {
  return layout(
    "Unsubscribe",
    `<p>Stop receiving satisfaction surveys after your chats?</p>
<form method="post" action="/unsubscribe${escapeHtml(query)}">
<button type="submit">Unsubscribe</button>
</form>`,
  );
}

export function messagePage(title: string, text: string): string {
  return layout(title, `<p>${escapeHtml(text)}</p>`);
}

export function linkProblemPage(problem: "invalid" | "expired"): string {
  if (problem === "expired") return messagePage("Link expired", "This link has expired.");
  return messagePage("Link not valid", "This link is not valid. Please use the link from your email.");
}

export const notFoundPage = messagePage("Survey not found", "We couldn't find this survey.");

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.5; }
  fieldset { border: 0; padding: 0; }
  label { display: block; margin: .25rem 0; }
  textarea { width: 100%; min-height: 6rem; }
  button { margin-top: 1rem; padding: .5rem 1.25rem; font-size: 1rem; }
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
${body}
</body>
</html>`;
}
