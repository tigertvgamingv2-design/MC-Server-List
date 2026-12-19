// Accounts & safety: audit log, two-step login (TOTP), password reset by email,
// account settings, and automatic backups.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const events = require('./events');

let QR = null;
try { QR = require('qrcode'); } catch { /* optional: setup still works with the text key */ }

// ---------- TOTP (RFC 6238, the standard used by Google Authenticator, Authy, 1Password…) ----------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function b32decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) continue;
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000)).padStart(6, '0');
}
function verifyTotp(secret, code) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const now = Math.floor(Date.now() / 30000);
  return [-1, 0, 1].some(d => crypto.timingSafeEqual(Buffer.from(totp(secret, now + d)), Buffer.from(c)));
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const REDACT = /pass|secret|token|key|code|private|imageData|bannerData/i;

module.exports = function security(x) {
  const { D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, isAdmin, clientIp, rateLimit,
    hashPassword, checkPassword, sessionCookie, endSessions, mail, siteOrigin, DATA_DIR, UPLOADS } = x;

  D.settings.security = { require2faAdmins: false, ...D.settings.security };
  D.settings.backups = { enabled: true, keep: 14, ...D.settings.backups };
  const BACKUP_DIR = path.join(DATA_DIR, 'backups');
  const userById = id => D.users.find(u => u.id === id);

  // =====================================================================
  // Audit log: every change an admin makes is recorded automatically
  // =====================================================================
  const LABELS = {
    'PATCH /api/admin/users/:id': 'user.update', 'DELETE /api/admin/users/:id': 'user.delete',
    'POST /api/admin/users/:id/credit': 'user.balance', 'POST /api/admin/users/:id/2fa/reset': 'user.2fa_reset',
    'PATCH /api/admin/servers/:id': 'server.admin_update', 'POST /api/admin/servers/:id/reset-votes': 'server.reset_votes',
    'PUT /api/my/servers/:id': 'server.edit', 'DELETE /api/my/servers/:id': 'server.delete',
    'PUT /api/admin/settings': 'settings.site', 'PUT /api/admin/market/settings': 'settings.market',
    'PUT /api/admin/payments/settings': 'settings.payments', 'PUT /api/admin/email': 'settings.email',
    'PUT /api/admin/security': 'settings.security', 'PUT /api/admin/vote-protection': 'settings.vote_protection',
    'PUT /api/admin/backups/settings': 'settings.backups', 'POST /api/admin/backups': 'backup.create',
    'POST /api/admin/payments/:id/approve': 'payment.approve', 'POST /api/admin/payments/:id/decline': 'payment.decline',
    'PATCH /api/admin/ads/:id': 'ad.review', 'POST /api/admin/market/cancel': 'promotion.cancel',
    'POST /api/admin/market/auction/close': 'auction.close', 'POST /api/admin/market/auction/cancel': 'auction.cancel',
    'PATCH /api/admin/market/auction': 'auction.change_end', 'POST /api/admin/market/auction/bids/:id/remove': 'auction.remove_bid',
    'POST /api/admin/market/grant-gold': 'promotion.grant_gold', 'POST /api/admin/market/grant-sponsor': 'promotion.grant_sponsor',
    'PUT /api/admin/sotw': 'promotion.server_of_week', 'DELETE /api/reviews/:id': 'review.delete',
    'PATCH /api/admin/reports/:id': 'report.update', 'DELETE /api/admin/votes/:id': 'vote.remove',
    'POST /api/admin/coupons': 'coupon.create', 'PATCH /api/admin/coupons/:id': 'coupon.update', 'DELETE /api/admin/coupons/:id': 'coupon.delete',
  };

  function redact(body) {
    if (!body || typeof body !== 'object') return undefined;
    const out = {};
    for (const [k, v] of Object.entries(body)) {
      if (REDACT.test(k)) { if (v) out[k] = '•••'; continue; }
      out[k] = v && typeof v === 'object' ? redact(v) : (typeof v === 'string' && v.length > 120 ? v.slice(0, 120) + '…' : v);
    }
    return out;
  }

  // called by the router after every successful non-GET request
  function audit(ctx, method, pattern) {
    const u = ctx.user;
    if (!u || !isAdmin(u)) return;
    if (!pattern.startsWith('/api/admin/') && !LABELS[`${method} ${pattern}`]) return;
    D.audit.push({
      id: newId(8), actorId: u.id, actor: u.username, action: LABELS[`${method} ${pattern}`] || `${method} ${pattern}`,
      target: ctx.params?.id || null, details: redact(ctx.req._body), ip: clientIp(ctx.req), at: Date.now(),
    });
    db.save();
  }

  route('GET', '/api/admin/audit', ctx => {
    requireAdmin(ctx);
    const q = (ctx.query.get('q') || '').toLowerCase();
    const action = ctx.query.get('action') || '';
    let list = [...D.audit].reverse();
    if (action) list = list.filter(a => a.action === action);
    if (q) list = list.filter(a => [a.actor, a.action, a.target, JSON.stringify(a.details || '')].join(' ').toLowerCase().includes(q));
    const targetName = id => D.users.find(u => u.id === id)?.username || D.servers.find(s => s.id === id)?.name || null;
    return {
      entries: list.slice(0, 400).map(a => ({ ...a, targetName: a.target ? targetName(a.target) : null })),
      actions: [...new Set(D.audit.map(a => a.action))].sort(),
    };
  });

  // =====================================================================
  // Two-step login (TOTP)
  // =====================================================================
  const TICKET_TTL = 5 * 60 * 1000;
  const sign = s => crypto.createHmac('sha256', D.secret).update(s).digest('hex');
  const makeTicket = user => { const exp = Date.now() + TICKET_TTL; const base = `${user.id}.${exp}`; return `${base}.${sign('2fa:' + base)}`; };
  function readTicket(t) {
    const [id, exp, mac] = String(t || '').split('.');
    if (!id || !exp || !mac || Number(exp) < Date.now()) return null;
    const expect = sign(`2fa:${id}.${exp}`);
    if (expect.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(mac))) return null;
    return userById(id) || null;
  }
  function checkSecondFactor(user, code) {
    if (verifyTotp(user.totp, code)) return true;
    const h = sha256(String(code || '').trim().toUpperCase());
    const i = (user.totpBackup || []).indexOf(h);
    if (i >= 0) { user.totpBackup.splice(i, 1); db.save(); return 'backup'; }
    return false;
  }

  // used by /api/auth/login: accounts with 2FA get a ticket instead of a session
  function loginStep(user) {
    if (!user.totp) return null;
    return { body: { twoFactor: true, ticket: makeTicket(user) } };
  }

  // used by requireAdmin
  function adminGuard(user) {
    if (D.settings.security.require2faAdmins && !user.totp) {
      fail(403, 'Turn on two-step login (Dashboard → Account) before using the admin panel.', { need2fa: true });
    }
  }

  route('POST', '/api/auth/2fa/verify', async ctx => {
    const ip = clientIp(ctx.req);
    rateLimit('2fa:' + ip, 10, 15 * 60 * 1000, 'Too many attempts — try again in 15 minutes');
    const { ticket, code } = await readJson(ctx.req, 5_000);
    const user = readTicket(ticket) || fail(401, 'Your login expired. Enter your password again.');
    if (user.banned) fail(403, 'This account has been banned');
    const ok = checkSecondFactor(user, code);
    if (!ok) fail(401, 'That code is not right. Check your authenticator app and try again.');
    return { body: { user: { id: user.id, username: user.username, role: user.role }, usedBackup: ok === 'backup', backupLeft: (user.totpBackup || []).length }, headers: { 'Set-Cookie': sessionCookie(user) } };
  });

  route('POST', '/api/auth/2fa/setup', async ctx => {
    const user = requireUser(ctx);
    if (user.totp) fail(400, 'Two-step login is already on');
    user.totpPending = b32encode(crypto.randomBytes(20));
    db.save();
    const label = encodeURIComponent(`${D.settings.siteName}:${user.username}`);
    const otpauth = `otpauth://totp/${label}?secret=${user.totpPending}&issuer=${encodeURIComponent(D.settings.siteName)}&digits=6&period=30`;
    const qr = QR ? await QR.toDataURL(otpauth, { margin: 1, width: 220 }) : null;
    return { secret: user.totpPending, otpauth, qr };
  });

  route('POST', '/api/auth/2fa/enable', async ctx => {
    const user = requireUser(ctx);
    const { code } = await readJson(ctx.req, 5_000);
    if (!user.totpPending) fail(400, 'Start the setup first');
    if (!verifyTotp(user.totpPending, code)) fail(400, 'That code is not right. Make sure your phone clock is correct and try again.');
    user.totp = user.totpPending;
    delete user.totpPending;
    const codes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex').toUpperCase());
    user.totpBackup = codes.map(c => sha256(c));
    db.save();
    return { ok: true, backupCodes: codes };
  });

  route('POST', '/api/auth/2fa/disable', async ctx => {
    const user = requireUser(ctx);
    const { password, code } = await readJson(ctx.req, 5_000);
    if (!user.totp) fail(400, 'Two-step login is not on');
    if (typeof password !== 'string' || !checkPassword(user, password)) fail(400, 'Password is wrong');
    if (!checkSecondFactor(user, code)) fail(400, 'Code is wrong');
    delete user.totp; delete user.totpBackup;
    db.save();
    return { ok: true };
  });

  route('POST', '/api/admin/users/:id/2fa/reset', ctx => {
    requireAdmin(ctx);
    const u = userById(ctx.params.id) || fail(404, 'User not found');
    delete u.totp; delete u.totpBackup; delete u.totpPending;
    endSessions(u.id);
    db.save();
    return { ok: true };
  });

  route('GET', '/api/admin/security', ctx => { requireAdmin(ctx); return { settings: D.settings.security, adminsWithout2fa: D.users.filter(u => u.role === 'admin' && !u.totp).map(u => u.username) }; });
  route('PUT', '/api/admin/security', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 5_000);
    if (b.require2faAdmins && !ctx.user.totp) fail(400, 'Turn on two-step login for your own account first, or you would lock yourself out');
    D.settings.security.require2faAdmins = !!b.require2faAdmins;
    db.save();
    return { settings: D.settings.security };
  });

  // =====================================================================
  // Account settings + password reset by email
  // =====================================================================
  const MC_NAME_RE = /^[A-Za-z0-9_]{3,16}$/;
  const accountView = u => ({ id: u.id, username: u.username, email: u.email || '', mcName: u.mcName || '', voteReminders: !!u.voteReminders, emailPrefs: { receipts: u.emailPrefs?.receipts !== false, alerts: u.emailPrefs?.alerts !== false }, twoFactor: !!u.totp, backupCodesLeft: (u.totpBackup || []).length, createdAt: u.createdAt, role: u.role });

  route('GET', '/api/account', ctx => ({ account: accountView(requireUser(ctx)), emailEnabled: mail.configured() }));

  route('PUT', '/api/account', async ctx => {
    const user = requireUser(ctx);
    const b = await readJson(ctx.req, 10_000);
    if (b.email !== undefined && b.email !== (user.email || '')) {
      if (typeof b.password !== 'string' || !checkPassword(user, b.password)) fail(400, 'Enter your current password to change your email');
      const email = str(b.email, 200, 'Email');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Email address looks wrong');
      if (email && D.users.some(u => u !== user && (u.email || '').toLowerCase() === email.toLowerCase())) fail(400, 'That email is used by another account');
      user.email = email;
    }
    if (b.mcName !== undefined) {
      const n = str(b.mcName, 16, 'Minecraft username');
      if (n && !MC_NAME_RE.test(n)) fail(400, 'Minecraft username must be 3–16 letters, numbers or _');
      user.mcName = n;
    }
    if (b.voteReminders !== undefined) user.voteReminders = !!b.voteReminders;
    if (b.emailPrefs) user.emailPrefs = { receipts: b.emailPrefs.receipts !== false, alerts: b.emailPrefs.alerts !== false };
    db.save();
    return { account: accountView(user) };
  });

  route('POST', '/api/auth/forgot', async ctx => {
    const ip = clientIp(ctx.req);
    rateLimit('forgot:' + ip, 5, 60 * 60 * 1000, 'Too many requests — try again later');
    const { login } = await readJson(ctx.req, 5_000);
    const key = String(login || '').trim().toLowerCase();
    const user = key && D.users.find(u => u.username.toLowerCase() === key || (u.email || '').toLowerCase() === key);
    if (user && user.email && !user.banned) {
      const token = crypto.randomBytes(24).toString('hex');
      D.resets[sha256(token)] = { userId: user.id, exp: Date.now() + 60 * 60 * 1000 };
      db.save();
      await mail.send({
        to: user.email, userId: user.id, kind: 'password_reset', subject: `Reset your ${D.settings.siteName} password`,
        lines: [`Hi ${user.username},`, 'Someone (hopefully you) asked to reset your password. The link works for one hour.', "If it wasn't you, ignore this email — your password stays the same."],
        action: { label: 'Choose a new password', url: `${siteOrigin(ctx.req)}/reset?token=${token}` },
      });
    }
    // same answer either way, so nobody can find out which accounts exist
    return { ok: true, emailEnabled: mail.configured() };
  });

  route('POST', '/api/auth/reset', async ctx => {
    const { token, password } = await readJson(ctx.req, 5_000);
    const key = sha256(String(token || ''));
    const r = D.resets[key];
    if (!r || r.exp < Date.now()) fail(400, 'This reset link has expired. Ask for a new one.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) fail(400, 'Password must be at least 8 characters');
    const user = userById(r.userId) || fail(400, 'Account not found');
    Object.assign(user, hashPassword(password));
    delete D.resets[key];
    endSessions(user.id);
    db.save();
    return { ok: true };
  });

  // =====================================================================
  // Backups: compressed snapshot of the whole database + uploads mirror
  // =====================================================================
  const NAME_RE = /^backup-\d{8}-\d{6}\.json\.gz$/;
  function listBackups() {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR).filter(n => NAME_RE.test(n)).sort().reverse()
      .map(name => { const st = fs.statSync(path.join(BACKUP_DIR, name)); return { name, size: st.size, at: st.mtimeMs }; });
  }
  function mirrorUploads() {
    if (!fs.existsSync(UPLOADS)) return 0;
    const dest = path.join(BACKUP_DIR, 'uploads');
    fs.mkdirSync(dest, { recursive: true });
    let copied = 0;
    for (const f of fs.readdirSync(UPLOADS)) {
      const to = path.join(dest, f);
      if (!fs.existsSync(to)) { fs.copyFileSync(path.join(UPLOADS, f), to); copied++; }
    }
    return copied;
  }
  async function backupNow(reason = 'scheduled') {
    await db.flush();
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const d = new Date();
    const stamp = d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const name = `backup-${stamp.slice(0, 8)}-${stamp.slice(8, 14)}.json.gz`;
    fs.writeFileSync(path.join(BACKUP_DIR, name), zlib.gzipSync(db.snapshot()));
    const uploads = mirrorUploads();
    const keep = Math.max(1, D.settings.backups.keep);
    for (const old of listBackups().slice(keep)) fs.rmSync(path.join(BACKUP_DIR, old.name), { force: true });
    D.settings.backups.lastAt = Date.now();
    D.settings.backups.lastReason = reason;
    db.save();
    return { name, uploads };
  }
  async function backupIfDue() {
    if (!D.settings.backups.enabled) return;
    if (Date.now() - (D.settings.backups.lastAt || 0) < 24 * 3600_000) return;
    try { await backupNow('scheduled'); } catch (err) { console.error('[backup] failed:', err.message); }
  }

  route('GET', '/api/admin/backups', ctx => { requireAdmin(ctx); return { settings: D.settings.backups, backups: listBackups(), folder: BACKUP_DIR }; });
  route('POST', '/api/admin/backups', async ctx => { requireAdmin(ctx); return { ok: true, ...(await backupNow(`manual by ${ctx.user.username}`)) }; });
  route('PUT', '/api/admin/backups/settings', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 5_000);
    const keep = Number(b.keep);
    if (!Number.isInteger(keep) || keep < 1 || keep > 365) fail(400, 'Keep must be between 1 and 365 backups');
    Object.assign(D.settings.backups, { enabled: !!b.enabled, keep });
    db.save();
    return { settings: D.settings.backups };
  });
  route('GET', '/api/admin/backups/download', ctx => {
    requireAdmin(ctx);
    const name = ctx.query.get('name') || '';
    if (!NAME_RE.test(name)) fail(400, 'Bad backup name');
    const file = path.join(BACKUP_DIR, name);
    if (!fs.existsSync(file)) fail(404, 'Backup not found');
    return { body: fs.readFileSync(file), headers: { 'Content-Type': 'application/gzip', 'Content-Disposition': `attachment; filename="${name}"` } };
  });

  setTimeout(backupIfDue, 10_000).unref();
  setInterval(backupIfDue, 3600_000).unref();

  return { audit, loginStep, adminGuard, backupNow, _totp: totp };
};
