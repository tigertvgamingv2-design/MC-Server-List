// Outgoing email over SMTP (any provider: Gmail, Mailgun, SendGrid, Postmark, your host…).
// Configured by admins in Admin → Email. Every attempt is logged (email_log table).
// Testing hook: MAIL_CAPTURE_FILE=path makes emails "send" into that file instead of SMTP.
const fs = require('fs');
const nodemailer = require('nodemailer');

const DEFAULTS = { enabled: false, host: '', port: 587, secure: false, user: '', pass: '', from: '' };

module.exports = function mailer({ D, db, newId, route, fail, str, readJson, requireAdmin, siteOrigin }) {
  D.settings.email = { ...DEFAULTS, ...D.settings.email };
  const E = () => D.settings.email;
  const CAPTURE = process.env.MAIL_CAPTURE_FILE || '';

  let transport = null, transportKey = '';
  function getTransport() {
    if (CAPTURE) return (transport ??= nodemailer.createTransport({ jsonTransport: true }));
    const e = E();
    const key = JSON.stringify([e.host, e.port, e.secure, e.user, e.pass]);
    if (!transport || key !== transportKey) {
      transport = nodemailer.createTransport({
        host: e.host, port: Number(e.port) || 587, secure: !!e.secure,
        auth: e.user ? { user: e.user, pass: e.pass } : undefined,
        connectionTimeout: 10_000, greetingTimeout: 10_000,
      });
      transportKey = key;
    }
    return transport;
  }
  const configured = () => !!CAPTURE || (E().enabled && !!E().host && !!E().from);

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function layout(title, lines, action) {
    const site = esc(D.settings.siteName);
    return `<!doctype html><html><body style="margin:0;background:#f2eee4;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#2a241b">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffdf7;border:1px solid #e1d8c4;border-radius:10px">
<tr><td style="background:#3f8f2a;padding:14px 22px;border-radius:10px 10px 0 0;color:#fff;font-weight:700;font-size:18px">${site}</td></tr>
<tr><td style="padding:22px">
<h1 style="margin:0 0 14px;font-size:20px">${esc(title)}</h1>
${lines.map(l => `<p style="margin:0 0 12px;line-height:1.55">${esc(l)}</p>`).join('')}
${action ? `<p style="margin:20px 0 6px"><a href="${esc(action.url)}" style="background:#3f8f2a;color:#fff;text-decoration:none;padding:11px 18px;border-radius:6px;font-weight:700;display:inline-block">${esc(action.label)}</a></p>` : ''}
</td></tr>
<tr><td style="padding:14px 22px;color:#8a7d66;font-size:12px;border-top:1px solid #e9e1cf">You received this because you have an account on ${site}. Manage emails in your account settings.</td></tr>
</table></td></tr></table></body></html>`;
  }

  // send({ to, subject, lines: [...], action: {label, url}, kind, userId })
  async function send({ to, subject, lines = [], action = null, kind = 'other', userId = null }) {
    const entry = { id: newId(8), to: to || '', subject, kind, userId, at: Date.now(), status: 'skipped' };
    if (!to) entry.error = 'no email address';
    else if (!configured()) entry.error = 'email not configured';
    else {
      try {
        const text = [...lines, action ? `${action.label}: ${action.url}` : ''].filter(Boolean).join('\n\n');
        const info = await getTransport().sendMail({ from: E().from || `"${D.settings.siteName}" <no-reply@localhost>`, to, subject, text, html: layout(subject, lines, action) });
        entry.status = 'sent';
        if (CAPTURE) fs.appendFileSync(CAPTURE, JSON.stringify({ to, subject, text, kind }) + '\n');
        void info;
      } catch (err) {
        entry.status = 'failed';
        entry.error = String(err.message || err).slice(0, 200);
      }
    }
    D.emails.push(entry);
    if (D.emails.length > 5000) D.emails.splice(0, D.emails.length - 5000);
    db.save();
    return entry;
  }

  // ----- admin: email settings -----
  route('GET', '/api/admin/email', ctx => {
    requireAdmin(ctx);
    const e = E();
    return {
      settings: { ...e, pass: '', passSet: !!e.pass }, configured: configured(), capture: !!CAPTURE,
      recent: [...D.emails].reverse().slice(0, 60),
      stats: ['sent', 'failed', 'skipped'].reduce((o, s) => ({ ...o, [s]: D.emails.filter(x => x.status === s && x.at > Date.now() - 30 * 86400_000).length }), {}),
    };
  });

  route('PUT', '/api/admin/email', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 20_000);
    const e = E();
    e.enabled = !!b.enabled;
    e.host = str(b.host, 200, 'SMTP host');
    const port = Number(b.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail(400, 'SMTP port must be 1–65535');
    e.port = port;
    e.secure = !!b.secure;
    e.user = str(b.user, 200, 'SMTP username');
    if (typeof b.pass === 'string' && b.pass) e.pass = b.pass.slice(0, 300);
    if (b.clearPass) e.pass = '';
    e.from = str(b.from, 200, 'From address');
    if (e.enabled && (!e.host || !e.from)) fail(400, 'Fill in the SMTP host and From address before enabling email');
    transport = null;
    db.save();
    return { ok: true };
  });

  route('POST', '/api/admin/email/test', async ctx => {
    requireAdmin(ctx);
    const { to } = await readJson(ctx.req, 10_000);
    const addr = str(to, 200, 'Email') || ctx.user.email;
    if (!addr) fail(400, 'Enter an address to send the test to');
    const r = await send({ to: addr, subject: `Test email from ${D.settings.siteName}`, lines: ['If you can read this, email is working.'], kind: 'test', userId: ctx.user.id });
    if (r.status !== 'sent') fail(400, `Not sent: ${r.error || r.status}`);
    return { ok: true };
  });

  return { send, configured, siteOrigin };
};
