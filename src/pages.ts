const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => entities[c]);
}

// Shared with the survey email, so the email and the rating page ask the same thing.
export const question = "How satisfied were you with your recent chat with us?";
export const scoreLabels = ["Very poor", "Poor", "Okay", "Good", "Very good"];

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

// Opening the link only shows this page. The score is saved when the customer submits it,
// because mailbox security scanners open every link in an email.
export function ratePage(p: { thread: string; exp: string; score: number; sigs: string[] }): string {
  const options = scoreLabels
    .map((label, i) => {
      const value = i + 1;
      return `<label><input type="radio" name="score" value="${value}"${value === p.score ? " checked" : ""}> ${value} – ${label}</label>`;
    })
    .join("\n");
  const sigs = p.sigs.map((sig, i) => `<input type="hidden" name="sig${i + 1}" value="${escapeHtml(sig)}">`).join("\n");
  return layout(
    "How was your chat?",
    `<form method="post" action="/rate">
<input type="hidden" name="thread" value="${escapeHtml(p.thread)}">
<input type="hidden" name="exp" value="${escapeHtml(p.exp)}">
${sigs}
<fieldset>
<legend>${question}</legend>
${options}
</fieldset>
<label for="comment">Anything you'd like to add? (optional)</label>
<textarea id="comment" name="comment" maxlength="2000"></textarea>
<button type="submit">Send</button>
</form>`,
  );
}

export function messagePage(title: string, body: string): string {
  return layout(title, `<p>${escapeHtml(body)}</p>`);
}

export function unsubscribePage(p: { thread: string; exp: string; sig: string }): string {
  const q = new URLSearchParams({ thread: p.thread, exp: p.exp, sig: p.sig });
  return layout(
    "Unsubscribe",
    `<p>Stop receiving satisfaction surveys after your chats?</p>
<form method="post" action="/unsubscribe?${escapeHtml(q.toString())}">
<button type="submit">Unsubscribe</button>
</form>`,
  );
}
