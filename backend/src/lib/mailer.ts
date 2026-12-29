/**
 * Sends email through the web service of Brevo or Resend. A mail server would not work everywhere:
 * hosts such as Render block its ports on their free plans.
 */

export interface Mail {
  to: string;
  subject: string;
  before: string;
  button: { label: string; url: string };
  after: string;
}

const SENDER = /^(?:"?([^"<>]*?)"?\s*<)?([^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)>?$/;

/** The address that mails come from: "BuildX <hello@example.com>", or only the address. */
function sender(): { name: string; email: string } | null {
  const [, name, email] = SENDER.exec(process.env.MAIL_FROM?.trim() ?? '') ?? [];
  return email ? { name: name || 'BuildX', email } : null;
}

const service = () => (process.env.BREVO_API_KEY ? 'Brevo' : process.env.RESEND_API_KEY ? 'Resend' : null);

/** Which service sends the mails. None, if it was not set up completely. */
export const mailService = (): 'Brevo' | 'Resend' | null => (sender() ? service() : null);

const escaped = (text: string) => text.replace(/[&<>"]/g, (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!);

function asHtml({ subject, before, button, after }: Mail): string {
  const url = escaped(button.url);
  const text = 'margin:0 0 20px;font-size:16px;line-height:1.5;color:#27272a';
  return `<!doctype html><html lang="en"><body style="margin:0;padding:32px 20px;background:#ffffff;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<div style="max-width:480px;margin:0 auto">
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:#18181b">${escaped(subject)}</h1>
<p style="${text}">${escaped(before)}</p>
<p style="margin:0 0 20px"><a href="${url}" style="display:inline-block;padding:12px 20px;border-radius:8px;background:#5b5bd6;color:#ffffff;font-size:16px;font-weight:600;text-decoration:none">${escaped(button.label)}</a></p>
<p style="${text}">${escaped(after)}</p>
<p style="margin:0;font-size:13px;line-height:1.5;color:#71717a">If the button does not work, open this address: <a href="${url}" style="color:#5b5bd6;word-break:break-all">${url}</a></p>
</div></body></html>`;
}

/** Hands a mail to the service. It fails if the service does not take it. */
export async function sendMail(mail: Mail): Promise<void> {
  const from = sender();
  const name = mailService();
  if (!from || !name) throw new Error('No mail service is set up');
  const [url, headers, body] = name === 'Brevo'
    ? ['https://api.brevo.com/v3/smtp/email', { 'api-key': process.env.BREVO_API_KEY! },
      { sender: from, to: [{ email: mail.to }], subject: mail.subject, htmlContent: asHtml(mail) }] as const
    : ['https://api.resend.com/emails', { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
      { from: `${from.name} <${from.email}>`, to: [mail.to], subject: mail.subject, html: asHtml(mail),
        text: [mail.before, `${mail.button.label}: ${mail.button.url}`, mail.after].join('\n\n') }] as const;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (response.ok) return;
  const { message } = await response.json().catch(() => ({})) as { message?: string };
  throw new Error(`${name} answered ${response.status}${message ? `: ${message}` : ''}`);
}
