import type { Config } from "./config.ts";
import { postJson } from "./http.ts";
import { linkExpiry, rateUrl, unsubscribeUrl } from "./links.ts";
import { escapeHtml, question, scoreLabels } from "./pages.ts";

// The body depends only on the thread and its due time, so a retried send is byte-identical
// and Resend's idempotency key returns the first result instead of a conflict.
export function surveyEmail(cfg: Config, threadId: string, dueAt: number) {
  const exp = linkExpiry(dueAt, cfg.linkTtlDays);
  const links = scoreLabels.map((label, i) => ({ label: `${i + 1} – ${label}`, url: rateUrl(cfg.publicUrl, cfg.linkSecret, threadId, i + 1, exp) }));
  const unsubscribe = unsubscribeUrl(cfg.publicUrl, cfg.linkSecret, threadId, exp);

  const html = `<!doctype html>
<html lang="en">
<body style="font-family: sans-serif; line-height: 1.5;">
<p>${question}</p>
<p>Choose a score. You can add a comment on the next page.</p>
<ul style="list-style: none; padding: 0;">
${links.map((l) => `<li style="margin: 8px 0;"><a href="${escapeHtml(l.url)}">${escapeHtml(l.label)}</a></li>`).join("\n")}
</ul>
<p style="font-size: 12px; color: #666;">Don't want these surveys? <a href="${escapeHtml(unsubscribe)}">Unsubscribe</a>.</p>
</body>
</html>`;

  const text = [
    question,
    "",
    ...links.map((l) => `${l.label}: ${l.url}`),
    "",
    `Unsubscribe: ${unsubscribe}`,
  ].join("\n");

  return {
    subject: "How was your chat with us?",
    html,
    text,
    headers: {
      "List-Unsubscribe": `<${unsubscribe}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}

export async function sendSurvey(cfg: Config, threadId: string, email: string, dueAt: number): Promise<void> {
  const { subject, html, text, headers } = surveyEmail(cfg, threadId, dueAt);
  await postJson(
    `${cfg.resendApiUrl}/emails`,
    `Bearer ${cfg.resendKey}`,
    { from: cfg.resendFrom, to: [email], subject, html, text, headers },
    // Resend keeps the key for 24 hours: a duplicate send for the same conversation returns the first result.
    { "Idempotency-Key": `csat-${threadId}` },
  );
}
