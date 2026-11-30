import nodemailer from 'nodemailer';

const disabled = () => process.env.NODE_ENV === 'test';

/** Post a message to Slack through an Incoming Webhook. Skipped if no webhook is configured. */
export async function sendSlack(text) {
  if (disabled()) return;
  const url = process.env.SLACK_WEBHOOK_URL;
  if (!url) {
    console.log(`[slack skipped - no SLACK_WEBHOOK_URL] ${text}`);
    return;
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) console.error(`[slack] failed: ${res.status}`);
  } catch (err) {
    console.error('[slack] error:', err.message);
  }
}

let transporter;

/** Send an email through Gmail SMTP. Skipped if SMTP_USER / SMTP_PASS are not set. */
export async function sendEmail(to, subject, text) {
  if (disabled() || !to) return;
  const { SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_USER || !SMTP_PASS) {
    console.log(`[email skipped - no SMTP settings] to=${to} subject="${subject}"`);
    return;
  }
  try {
    transporter ??= nodemailer.createTransport({
      service: 'gmail',
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
    // Demo users have fake addresses (e.g. agent1@acme.com), so EMAIL_REDIRECT_TO
    // lets you receive every notification in your own inbox during the demo.
    const recipient = process.env.EMAIL_REDIRECT_TO || to;
    await transporter.sendMail({
      from: `"IT Helpdesk" <${SMTP_USER}>`,
      to: recipient,
      subject,
      text: recipient === to ? text : `(originally to ${to})\n\n${text}`,
    });
  } catch (err) {
    console.error('[email] error:', err.message);
  }
}
