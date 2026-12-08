import type { Config } from "./config.ts";
import { postJson } from "./http.ts";
import { scoreLink, unsubscribeLink } from "./links.ts";
import { escapeHtml, question, scoreLabels } from "./pages.ts";

// The survey email for one conversation: five score links and an unsubscribe link. It's built
// from the thread ID and the time the survey became due, never the current time, so a retried
// send is exactly the same email (see sendSurveyEmail).
export function surveyEmail(config: Config, threadId: string, dueAt: number) {
  const expires = Math.floor(dueAt / 1000) + config.linkTtlDays * 86_400;
  const scores = scoreLabels.map((label, i) => ({
    label: `${i + 1} – ${label}`,
    url: scoreLink(config, threadId, i + 1, expires),
  }));
  const unsubscribe = unsubscribeLink(config, threadId);

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: sans-serif; line-height: 1.5;">
<p>${question}</p>
<p>Choose a score. You can add a comment on the next page.</p>
<ul style="list-style: none; padding: 0;">
${scores.map((s) => `<li style="margin: 8px 0;"><a href="${escapeHtml(s.url)}">${s.label}</a></li>`).join("\n")}
</ul>
<p style="font-size: 12px; color: #666;">Don't want these surveys? <a href="${escapeHtml(unsubscribe)}">Unsubscribe</a>.</p>
</body>
</html>`;

  const text = [question, "", ...scores.map((s) => `${s.label}: ${s.url}`), "", `Unsubscribe: ${unsubscribe}`].join("\n");

  return {
    subject: "How was your chat with us?",
    html,
    text,
    // Lets mail apps show their own Unsubscribe button, which POSTs to the unsubscribe link.
    headers: {
      "List-Unsubscribe": `<${unsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export async function sendSurveyEmail(config: Config, threadId: string, email: string, dueAt: number): Promise<void> {
  const { subject, html, text, headers } = surveyEmail(config, threadId, dueAt);
  await postJson(
    `${config.resendApiUrl}/emails`,
    `Bearer ${config.resendKey}`,
    { from: config.resendFrom, to: [email], subject, html, text, headers },
    // Resend remembers this key for 24 hours. If the send is retried, for example after a
    // restart, Resend returns the first result instead of sending a second email.
    { "Idempotency-Key": `csat-${threadId}` },
  );
}
