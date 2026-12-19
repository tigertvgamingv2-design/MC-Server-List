// Players & owners: ownership verification, favourites, vote protection + streaks,
// voters leaderboard, analytics, team access, news posts, Discord webhooks,
// review replies, server of the week, and server-rendered SEO pages.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const events = require('./events');

const DAY = 86400_000;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = function community(x) {
  const { D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, isAdmin, isVisible, findServer,
    canManage, isOwner, decorateOne, ranked, clientIp, hashIp, pingServer, rateLimit, monthStart, siteOrigin,
    PUBLIC, CSP, send, mail } = x;

  D.settings.voteProtection = { subnetLimit: 5, proxycheckKey: '', blockProxies: true, ...D.settings.voteProtection };
  D.settings.sotw ??= null;
  const VP = () => D.settings.voteProtection;
  const userById = id => D.users.find(u => u.id === id);
  const today = () => new Date().toISOString().slice(0, 10);

  // =====================================================================
  // Ownership verification: put the code in your MOTD, we ping and check
  // =====================================================================
  function verifyCode(s) {
    s.verifyCode ??= 'BR-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    return s.verifyCode;
  }
  route('POST', '/api/my/servers/:id/verify', async ctx => {
    const s = findServer(ctx.params.id);
    if (!isOwner(ctx.user, s)) fail(403, 'Only the owner can verify this server');
    rateLimit('verify:' + s.id, 6, 10 * 60 * 1000, 'Too many checks — wait a few minutes');
    const code = verifyCode(s);
    const st = await pingServer(s);
    if (!st.online) fail(400, "We couldn't reach your server. Make sure it's online and the address/port are right.");
    if (!String(st.motd || '').toUpperCase().includes(code)) {
      fail(400, `Your server is online but the code ${code} isn't in its MOTD yet. Current MOTD: "${String(st.motd || '').slice(0, 120)}"`);
    }
    s.verified = true;
    s.verifiedAt = Date.now();
    db.save();
    return { ok: true, verified: true };
  });

  // =====================================================================
  // Favourites
  // =====================================================================
  let favCounts = null;
  const favCount = id => { if (!favCounts) { favCounts = new Map(); for (const f of D.favorites) favCounts.set(f.serverId, (favCounts.get(f.serverId) || 0) + 1); } return favCounts.get(id) || 0; };
  const isFavorite = (user, id) => !!user && D.favorites.some(f => f.userId === user.id && f.serverId === id);

  route('POST', '/api/servers/:id/favorite', async ctx => {
    const user = requireUser(ctx);
    const s = findServer(ctx.params.id);
    const { on } = await readJson(ctx.req, 2_000);
    const has = D.favorites.find(f => f.userId === user.id && f.serverId === s.id);
    if (on && !has) {
      if (D.favorites.filter(f => f.userId === user.id).length >= 100) fail(400, 'You can save up to 100 favourites');
      D.favorites.push({ id: newId(8), userId: user.id, serverId: s.id, at: Date.now() });
    }
    if (!on && has) D.favorites = D.favorites.filter(f => f !== has);
    favCounts = null;
    db.save();
    return { ok: true, favorite: !!on, count: favCount(s.id) };
  });

  route('GET', '/api/account/favorites', ctx => {
    const user = requireUser(ctx);
    const mine = D.favorites.filter(f => f.userId === user.id);
    const since = Date.now() - DAY;
    return {
      servers: mine.map(f => D.servers.find(s => s.id === f.serverId)).filter(s => s && isVisible(s)).map(s => {
        const d = decorateOne(s);
        const lastVote = user.mcName ? D.votes.findLast(v => v.serverId === s.id && v.username.toLowerCase() === user.mcName.toLowerCase()) : null;
        return { ...d, description: d.description.slice(0, 160), canVoteAt: lastVote && lastVote.at > since ? lastVote.at + DAY : null };
      }),
    };
  });

  // =====================================================================
  // Vote protection + streaks
  // =====================================================================
  const subnetOf = ip => {
    const clean = ip.replace(/^::ffff:/, '');
    if (net.isIPv4(clean)) return clean.split('.').slice(0, 3).join('.') + '.0/24';
    if (net.isIPv6(clean)) return clean.split(':').slice(0, 3).join(':') + '::/48';
    return clean;
  };
  const isPrivate = ip => /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:(127|10|192\.168)\.|fc|fd|fe80)/i.test(ip);

  async function proxyCheck(ip) {
    const key = VP().proxycheckKey;
    if (!key || isPrivate(ip)) return null;
    const clean = ip.replace(/^::ffff:/, '');
    try {
      const res = await fetch(`https://proxycheck.io/v2/${encodeURIComponent(clean)}?key=${encodeURIComponent(key)}&vpn=1`, { signal: AbortSignal.timeout(2500) });
      const j = await res.json();
      return j?.[clean]?.proxy === 'yes' ? (j[clean].type || 'proxy') : null;
    } catch { return null; } // never block voting because the checker is down
  }

  // runs before a vote is saved: may reject, returns extra fields for the vote record
  async function beforeVote({ server, username, ip }) {
    const netHash = hashIp('net:' + subnetOf(ip));
    const since = Date.now() - DAY;
    const fromNet = D.votes.filter(v => v.serverId === server.id && v.net === netHash && v.at > since).length;
    if (VP().subnetLimit > 0 && fromNet >= VP().subnetLimit) {
      fail(429, 'Too many votes for this server from your network today. Try again tomorrow.');
    }
    const flags = [];
    const proxy = await proxyCheck(ip);
    if (proxy) {
      if (VP().blockProxies) fail(403, 'Votes from VPNs or proxies are not accepted. Turn your VPN off and try again.');
      flags.push('proxy');
    }
    // flag (for admins) once a network reaches half its daily limit
    if (VP().subnetLimit > 0 && fromNet >= Math.max(1, Math.ceil(VP().subnetLimit / 2))) flags.push('busy-network');
    const prev = D.votes.findLast(v => v.serverId === server.id && v.username.toLowerCase() === username.toLowerCase());
    const streak = prev && Date.now() - prev.at <= 2 * DAY ? (prev.streak || 1) + 1 : 1;
    return { net: netHash, flags, streak };
  }

  function afterVote({ server, vote }) {
    bump(server.id, 'votes');
    events.emit('vote', { server, vote });
  }

  route('GET', '/api/admin/votes', ctx => {
    requireAdmin(ctx);
    const name = id => D.servers.find(s => s.id === id)?.name || '(deleted)';
    const flagged = D.votes.filter(v => v.flags?.length).slice(-300).reverse().map(v => ({ id: v.id, server: name(v.serverId), serverId: v.serverId, username: v.username, flags: v.flags, at: v.at }));
    // servers with unusually many votes in the last 24h from the same network
    const since = Date.now() - DAY;
    const clusters = new Map();
    for (const v of D.votes) if (v.at > since && v.net) { const k = v.serverId + '|' + v.net; clusters.set(k, (clusters.get(k) || 0) + 1); }
    const busy = [...clusters].filter(([, n]) => n >= 3).map(([k, n]) => ({ server: name(k.split('|')[0]), votes: n })).sort((a, b) => b.votes - a.votes).slice(0, 20);
    return { settings: { ...VP(), proxycheckKey: '', keySet: !!VP().proxycheckKey }, flagged, busy };
  });
  route('PUT', '/api/admin/vote-protection', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 5_000);
    const n = Number(b.subnetLimit);
    if (!Number.isInteger(n) || n < 0 || n > 1000) fail(400, 'Network limit must be 0 (off) to 1000');
    VP().subnetLimit = n;
    VP().blockProxies = !!b.blockProxies;
    if (typeof b.proxycheckKey === 'string' && b.proxycheckKey) VP().proxycheckKey = b.proxycheckKey.trim().slice(0, 100);
    if (b.clearKey) VP().proxycheckKey = '';
    db.save();
    return { ok: true };
  });
  route('DELETE', '/api/admin/votes/:id', ctx => {
    requireAdmin(ctx);
    const v = D.votes.find(x => x.id === ctx.params.id) || fail(404, 'Vote not found');
    D.votes = D.votes.filter(x => x !== v);
    const s = D.servers.find(x => x.id === v.serverId);
    if (s) s.votesTotal = Math.max(0, (s.votesTotal || 0) - 1);
    const a = D.analytics[`${v.serverId}:${new Date(v.at).toISOString().slice(0, 10)}`];
    if (a && a.votes) a.votes--;
    db.save();
    return { ok: true };
  });

  // =====================================================================
  // Voters leaderboard
  // =====================================================================
  route('GET', '/api/voters', ({ query }) => {
    const period = query.get('period') === 'last' ? 'last' : 'month';
    const start = monthStart();
    const lastStart = new Date(new Date(start).getFullYear(), new Date(start).getMonth() - 1, 1).getTime();
    const [from, to] = period === 'month' ? [start, Infinity] : [lastStart, start];
    const by = new Map();
    for (const v of D.votes) {
      if (v.at < from || v.at >= to) continue;
      const k = v.username.toLowerCase();
      const e = by.get(k) || { username: v.username, votes: 0, servers: new Set(), bestStreak: 0 };
      e.votes++; e.servers.add(v.serverId); e.bestStreak = Math.max(e.bestStreak, v.streak || 1);
      by.set(k, e);
    }
    const voters = [...by.values()].sort((a, b) => b.votes - a.votes || b.bestStreak - a.bestStreak).slice(0, 100)
      .map((e, i) => ({ rank: i + 1, username: e.username, votes: e.votes, servers: e.servers.size, bestStreak: e.bestStreak }));
    return { period, from, to: to === Infinity ? null : to, voters };
  });

  // =====================================================================
  // Analytics: page views, address copies, votes, referrers (per server per day)
  // =====================================================================
  function bump(serverId, field, ref) {
    const day = today();
    const key = `${serverId}:${day}`;
    const a = (D.analytics[key] ??= { serverId, day, views: 0, copies: 0, votes: 0, refs: {} });
    a[field] = (a[field] || 0) + 1;
    if (ref) { a.refs[ref] = (a.refs[ref] || 0) + 1; }
    db.save();
  }
  const seen = new Map(); // dedupe: same visitor counted once per 30 min
  setInterval(() => { const now = Date.now(); for (const [k, t] of seen) if (t < now) seen.delete(k); }, 60_000).unref();

  route('POST', '/api/servers/:id/hit', async ctx => {
    const s = findServer(ctx.params.id);
    const body = await readJson(ctx.req, 2_000);
    const type = body.type === 'copy' ? 'copies' : 'views';
    const k = `${hashIp(clientIp(ctx.req))}|${s.id}|${type}`;
    if (seen.has(k)) return { ok: true, counted: false };
    seen.set(k, Date.now() + 30 * 60 * 1000);
    let ref = null;
    if (type === 'views' && typeof body.ref === 'string' && body.ref) {
      try { const h = new URL(body.ref).hostname.replace(/^www\./, ''); if (h && h !== (ctx.req.headers.host || '').split(':')[0]) ref = h.slice(0, 80); } catch { /* not a URL */ }
    }
    bump(s.id, type, ref);
    return { ok: true, counted: true };
  });

  route('GET', '/api/my/servers/:id/analytics', ctx => {
    const s = findServer(ctx.params.id);
    if (!canManage(ctx.user, s)) fail(403, 'Not your server');
    const days = Math.min(90, Math.max(7, parseInt(ctx.query.get('days'), 10) || 30));
    const out = { days: [], views: [], copies: [], votes: [], refs: {} };
    for (let i = days - 1; i >= 0; i--) {
      const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
      const a = D.analytics[`${s.id}:${day}`] || {};
      out.days.push(day); out.views.push(a.views || 0); out.copies.push(a.copies || 0); out.votes.push(a.votes || 0);
      for (const [r, n] of Object.entries(a.refs || {})) out.refs[r] = (out.refs[r] || 0) + n;
    }
    const sum = arr => arr.reduce((a, b) => a + b, 0);
    return {
      server: { id: s.id, name: s.name }, ...out,
      totals: { views: sum(out.views), copies: sum(out.copies), votes: sum(out.votes), favorites: favCount(s.id) },
      topRefs: Object.entries(out.refs).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([host, n]) => ({ host, n })),
    };
  });

  // =====================================================================
  // Team access: owners add managers who can edit the server
  // =====================================================================
  route('POST', '/api/my/servers/:id/staff', async ctx => {
    const s = findServer(ctx.params.id);
    if (!isOwner(ctx.user, s)) fail(403, 'Only the owner can manage the team');
    const { username } = await readJson(ctx.req, 2_000);
    const u = D.users.find(x => x.username.toLowerCase() === String(username || '').trim().toLowerCase()) || fail(404, 'No user with that username');
    if (u.id === s.ownerId) fail(400, 'That user already owns this server');
    s.staff ??= [];
    if (s.staff.some(m => m.userId === u.id)) fail(400, `${u.username} is already on the team`);
    if (s.staff.length >= 10) fail(400, 'A server can have up to 10 team members');
    s.staff.push({ userId: u.id, role: 'manager', addedAt: Date.now() });
    db.save();
    return { ok: true };
  });
  route('DELETE', '/api/my/servers/:id/staff/:uid', ctx => {
    const s = findServer(ctx.params.id);
    const self = ctx.user && ctx.params.uid === ctx.user.id;
    if (!isOwner(ctx.user, s) && !self) fail(403, 'Only the owner can manage the team');
    s.staff = (s.staff || []).filter(m => m.userId !== ctx.params.uid);
    db.save();
    return { ok: true };
  });
  const teamView = s => (s.staff || []).map(m => ({ userId: m.userId, username: userById(m.userId)?.username || '(deleted)', role: m.role, addedAt: m.addedAt }));

  // =====================================================================
  // News & events posts
  // =====================================================================
  route('POST', '/api/my/servers/:id/posts', async ctx => {
    const s = findServer(ctx.params.id);
    if (!canManage(ctx.user, s)) fail(403, 'Not your server');
    rateLimit('post:' + s.id, 10, DAY, 'Up to 10 posts a day per server');
    const b = await readJson(ctx.req, 20_000);
    const title = str(b.title, 100, 'Title', true);
    const body = str(b.body, 3000, 'Post', true);
    const eventAt = b.eventAt ? Number(b.eventAt) : null;
    if (eventAt !== null && (!Number.isFinite(eventAt) || eventAt < Date.now() - DAY)) fail(400, 'Event date must be in the future');
    const p = { id: newId(8), serverId: s.id, userId: ctx.user.id, author: ctx.user.username, title, body, eventAt, at: Date.now() };
    D.posts.push(p);
    db.save();
    events.emit('post', { server: s, post: p });
    return { ok: true, post: p };
  });
  route('DELETE', '/api/my/servers/:id/posts/:pid', ctx => {
    const s = findServer(ctx.params.id);
    if (!canManage(ctx.user, s)) fail(403, 'Not your server');
    D.posts = D.posts.filter(p => !(p.id === ctx.params.pid && p.serverId === s.id));
    db.save();
    return { ok: true };
  });
  const postsFor = id => D.posts.filter(p => p.serverId === id).sort((a, b) => b.at - a.at).slice(0, 6);

  // =====================================================================
  // Discord webhooks (per server): votes, reviews, posts
  // =====================================================================
  const HOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[\w-]+$/;
  async function postDiscord(url, payload) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: D.settings.siteName, ...payload }), signal: AbortSignal.timeout(5000) });
      return res.ok || res.status === 204;
    } catch { return false; }
  }
  route('PUT', '/api/my/servers/:id/discord', async ctx => {
    const s = findServer(ctx.params.id);
    if (!canManage(ctx.user, s)) fail(403, 'Not your server');
    const b = await readJson(ctx.req, 5_000);
    const url = String(b.url || '').trim();
    if (url && !HOOK_RE.test(url)) fail(400, 'Paste a Discord webhook URL (Server Settings → Integrations → Webhooks → Copy URL)');
    s.discord_hook = url ? { url, votes: b.votes !== false, reviews: b.reviews !== false, posts: b.posts !== false } : null;
    db.save();
    return { ok: true };
  });
  route('POST', '/api/my/servers/:id/discord/test', async ctx => {
    const s = findServer(ctx.params.id);
    if (!canManage(ctx.user, s)) fail(403, 'Not your server');
    if (!s.discord_hook?.url) fail(400, 'Save a webhook URL first');
    const ok = await postDiscord(s.discord_hook.url, { embeds: [{ title: 'Webhook connected ✔', description: `${s.name} will post votes and reviews here.`, color: 0x5fb83a }] });
    if (!ok) fail(400, "Discord didn't accept the message — check the webhook URL");
    return { ok: true };
  });
  events.on('vote', ({ server, vote }) => {
    const h = server.discord_hook;
    if (h?.url && h.votes) postDiscord(h.url, { embeds: [{ description: `**${vote.username}** voted for **${server.name}**${vote.streak > 1 ? ` · 🔥 ${vote.streak}-day streak` : ''}`, color: 0x5fb83a, thumbnail: { url: `https://mc-heads.net/avatar/${encodeURIComponent(vote.username)}/64` } }] });
  });
  events.on('review', ({ server, review }) => {
    const h = server.discord_hook;
    if (h?.url && h.reviews) postDiscord(h.url, { embeds: [{ title: `New review: ${'★'.repeat(review.rating)}${'☆'.repeat(5 - review.rating)}`, description: `${review.text.slice(0, 500)}\n— ${review.username}`, color: 0xf59e0b }] });
  });
  events.on('post', ({ server, post }) => {
    const h = server.discord_hook;
    if (h?.url && h.posts) postDiscord(h.url, { embeds: [{ title: post.title, description: post.body.slice(0, 1500), color: 0x4fd1e8 }] });
  });

  // =====================================================================
  // Review replies (owners/managers)
  // =====================================================================
  route('POST', '/api/reviews/:id/reply', async ctx => {
    const r = D.reviews.find(x => x.id === ctx.params.id) || fail(404, 'Review not found');
    const s = findServer(r.serverId);
    if (!canManage(ctx.user, s)) fail(403, 'Only the server team can reply');
    const { text } = await readJson(ctx.req, 5_000);
    const t = str(text, 1000, 'Reply', true);
    r.reply = { text: t, by: ctx.user.username, at: Date.now() };
    db.save();
    return { ok: true };
  });
  route('DELETE', '/api/reviews/:id/reply', ctx => {
    const r = D.reviews.find(x => x.id === ctx.params.id) || fail(404, 'Review not found');
    const s = findServer(r.serverId);
    if (!canManage(ctx.user, s) && !isAdmin(ctx.user)) fail(403, 'Not allowed');
    delete r.reply;
    db.save();
    return { ok: true };
  });

  // =====================================================================
  // Server of the week: most votes last week, or picked by an admin
  // =====================================================================
  const weekStart = (t = Date.now()) => { const d = new Date(t); const day = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day); };
  function sotwPick() {
    const ws = weekStart();
    const cur = D.settings.sotw;
    if (cur && cur.weekStart === ws) return cur;
    const counts = new Map();
    for (const v of D.votes) if (v.at >= ws - 7 * DAY && v.at < ws) counts.set(v.serverId, (counts.get(v.serverId) || 0) + 1);
    const best = [...counts].filter(([id]) => { const s = D.servers.find(x => x.id === id); return s && isVisible(s); }).sort((a, b) => b[1] - a[1])[0];
    D.settings.sotw = { weekStart: ws, serverId: best ? best[0] : null, votes: best ? best[1] : 0, manual: false };
    db.save();
    return D.settings.sotw;
  }
  function sotw() {
    const p = sotwPick();
    const s = p.serverId && D.servers.find(x => x.id === p.serverId);
    if (!s || !isVisible(s)) return null;
    const d = decorateOne(s);
    return { ...d, description: d.description.slice(0, 220), status: d.status && { ...d.status, motdSegments: undefined }, sotw: { weekStart: p.weekStart, manual: p.manual, votes: p.votes } };
  }
  route('PUT', '/api/admin/sotw', async ctx => {
    requireAdmin(ctx);
    const { serverId } = await readJson(ctx.req, 2_000);
    if (serverId) { const s = findServer(serverId); if (!isVisible(s)) fail(400, 'That server is not listed'); }
    D.settings.sotw = serverId ? { weekStart: weekStart(), serverId, votes: 0, manual: true, by: ctx.user.username } : null;
    if (!serverId) sotwPick(); // back to automatic
    db.save();
    return { ok: true, sotw: D.settings.sotw };
  });

  // =====================================================================
  // Notifications by email (listeners on the event bus)
  // =====================================================================
  const wants = (u, kind) => u?.email && (kind === 'receipts' ? u.emailPrefs?.receipts !== false : u.emailPrefs?.alerts !== false);
  const base = () => (D.settings.payments?.publicUrl || process.env.PUBLIC_URL || '').replace(/\/+$/, '');
  const link = p => (base() ? base() + p : p);

  // vote reminders + highlight-ending notices (hourly)
  async function reminders() {
    const now = Date.now();
    for (const u of D.users) {
      if (!u.voteReminders || !u.email || !u.mcName || u.banned) continue;
      if (now - (u.lastReminderAt || 0) < 20 * 3600_000) continue;
      const ready = D.favorites.filter(f => f.userId === u.id).map(f => D.servers.find(s => s.id === f.serverId)).filter(s => s && isVisible(s))
        .filter(s => { const last = D.votes.findLast(v => v.serverId === s.id && v.username.toLowerCase() === u.mcName.toLowerCase()); return !last || now - last.at >= DAY; });
      if (!ready.length) continue;
      u.lastReminderAt = now;
      await mail.send({ to: u.email, userId: u.id, kind: 'vote_reminder', subject: `You can vote again for ${ready.length === 1 ? ready[0].name : ready.length + ' servers'}`,
        lines: [`Hi ${u.username}, your favourite servers are ready for today's vote:`, ...ready.slice(0, 10).map(s => `• ${s.name}`)],
        action: { label: 'Vote now', url: link(`/server/${ready[0].id}#vote`) } });
    }
    for (const h of D.highlights || []) {
      if (h.cancelled || h.endingNotified || h.end < now || h.end - now > 3 * DAY) continue;
      h.endingNotified = true;
      const u = userById(h.userId);
      const s = D.servers.find(x => x.id === h.serverId);
      if (wants(u, 'alerts') && s) await mail.send({ to: u.email, userId: u.id, kind: 'highlight_ending', subject: `Your gold highlight for ${s.name} ends soon`, lines: [`The gold highlight on ${s.name} ends on ${new Date(h.end).toUTCString()}.`, 'Want to stay visible? Gold auctions and sponsored slots keep your server at the top.'], action: { label: 'See promotion options', url: link('/dashboard#promote') } });
    }
    db.save();
  }
  setInterval(() => reminders().catch(e => console.error('[reminders]', e.message)), 3600_000).unref();
  setTimeout(() => reminders().catch(() => {}), 15_000).unref();

  events.on('purchase', ({ userId, description, amount }) => {
    const u = userById(userId);
    if (wants(u, 'receipts')) return mail.send({ to: u.email, userId, kind: 'receipt', subject: `Receipt: ${description}`, lines: [`Thanks for your purchase on ${D.settings.siteName}.`, `${description}`, `Paid from your wallet: ${amount}`], action: { label: 'View your promotions', url: link('/dashboard#promote') } });
  });
  events.on('topup', ({ userId, amount, method }) => {
    const u = userById(userId);
    if (wants(u, 'receipts')) return mail.send({ to: u.email, userId, kind: 'receipt', subject: `Wallet top-up received: ${amount}`, lines: [`We added ${amount} to your wallet (${method}).`], action: { label: 'Open your wallet', url: link('/dashboard#wallet') } });
  });
  events.on('outbid', ({ userId, serverName, amount }) => {
    const u = userById(userId);
    if (wants(u, 'alerts')) return mail.send({ to: u.email, userId, kind: 'outbid', subject: `You've been outbid for a gold slot`, lines: [`Your bid of ${amount} for ${serverName} is no longer in the top 3.`, "Raise your bid before the auction closes to keep a gold slot. If you don't win, your bid is refunded automatically."], action: { label: 'Raise your bid', url: link('/dashboard#promote') } });
  });
  events.on('auctionResult', ({ userId, serverName, won, position, amount }) => {
    const u = userById(userId);
    if (wants(u, 'alerts')) return mail.send({ to: u.email, userId, kind: won ? 'auction_won' : 'auction_lost', subject: won ? `You won gold slot #${position}!` : 'Gold auction closed — your bid was refunded', lines: won ? [`${serverName} won gold slot #${position} for ${amount}.`] : [`${serverName} didn't finish in the top 3. Your ${amount} is back in your wallet.`], action: { label: 'Open dashboard', url: link('/dashboard#promote') } });
  });
  events.on('renewal', ({ userId, ok, description, reason }) => {
    const u = userById(userId);
    if (wants(u, 'alerts')) return mail.send({ to: u.email, userId, kind: ok ? 'renewed' : 'renew_failed', subject: ok ? `Renewed: ${description}` : `Couldn't renew: ${description}`, lines: ok ? [`We renewed ${description} from your wallet.`] : [`We couldn't renew ${description}: ${reason}.`, 'Auto-renew has been switched off for it.'], action: { label: 'Manage promotions', url: link('/dashboard#promote') } });
  });

  // =====================================================================
  // SEO: server-rendered pages, sitemap.xml, robots.txt
  // =====================================================================
  let tpl = {};
  const template = name => (tpl[name] ??= fs.readFileSync(path.join(PUBLIC, name), 'utf8'));
  if (process.env.NODE_ENV !== 'production') tpl = new Proxy({}, { get: () => undefined, set: () => true }); // re-read in dev

  function htmlPage(res, html) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache', 'Content-Security-Policy': CSP, 'Referrer-Policy': 'strict-origin-when-cross-origin' });
    res.end(html);
  }
  function headTags({ title, description, url, image, jsonld }) {
    return `<title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="website"><meta property="og:site_name" content="${esc(D.settings.siteName)}">
  <meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}">
  ${image ? `<meta property="og:image" content="${esc(image)}">` : ''}<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">
  ${jsonld ? `<script type="application/ld+json">${JSON.stringify(jsonld).replace(/</g, '\\u003c')}</script>` : ''}`;
  }

  async function page(req, res, pathname) {
    const origin = siteOrigin(req);
    if (pathname === '/robots.txt') {
      send(res, 200, `User-agent: *\nDisallow: /api/\nDisallow: /dashboard\nDisallow: /admin\nDisallow: /login\nDisallow: /register\nSitemap: ${origin}/sitemap.xml\n`, { 'Content-Type': 'text/plain; charset=utf-8' });
      return true;
    }
    if (pathname === '/sitemap.xml') {
      const urls = [['/', Date.now()], ['/advertise', null], ['/voters', null], ...D.servers.filter(isVisible).map(s => [`/server/${s.id}`, s.updatedAt || s.createdAt])];
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([u, t]) => `  <url><loc>${esc(origin + u)}</loc>${t ? `<lastmod>${new Date(t).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
      send(res, 200, xml, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      return true;
    }
    const m = pathname.match(/^\/server\/([a-f0-9]+)\/?$/);
    if (m) {
      const s = D.servers.find(x => x.id === m[1]);
      if (!s || !isVisible(s)) return false; // the page shows its own "not found"
      const d = decorateOne(s);
      const addr = d.edition === 'bedrock' ? `${s.ip}:${s.bedrockPort}` : s.port !== 25565 ? `${s.ip}:${s.port}` : s.ip;
      const desc = (s.description || `${s.name} is a Minecraft ${s.categories.join(', ') || 'server'}${s.version ? ` for ${s.version}` : ''}. Join at ${addr}.`).replace(/\s+/g, ' ').slice(0, 155);
      const title = `${s.name} — Minecraft Server${s.categories[0] ? ` (${s.categories.slice(0, 2).join(', ')})` : ''} | ${D.settings.siteName}`;
      const image = s.banner ? (s.banner.startsWith('/') ? origin + s.banner : s.banner) : null;
      const jsonld = {
        '@context': 'https://schema.org', '@type': 'GameServer', name: s.name, url: `${origin}/server/${s.id}`, description: desc,
        game: { '@type': 'VideoGame', name: 'Minecraft' }, serverStatus: d.status?.online ? 'https://schema.org/Online' : 'https://schema.org/OfflineTemporarily',
        ...(d.status?.online ? { playersOnline: d.status.players.online } : {}),
        ...(d.rating.count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: d.rating.avg, reviewCount: d.rating.count, bestRating: 5 } } : {}),
      };
      let html = template('server.html')
        .replace(/<title>[^<]*<\/title>/, headTags({ title, description: desc, url: `${origin}/server/${s.id}`, image, jsonld }))
        .replace('<div id="detail"><div class="skeleton" style="height:360px"></div></div>',
          `<div id="detail"><article class="panel ssr"><h1>${esc(s.name)}</h1><p><strong>Address:</strong> ${esc(addr)}${s.version ? ` · <strong>Version:</strong> ${esc(s.version)}` : ''}</p>${s.categories.length ? `<p>${s.categories.map(esc).join(' · ')}</p>` : ''}<p>${esc((s.description || '').slice(0, 2000)).replace(/\n/g, '<br>')}</p></article></div>`);
      htmlPage(res, html);
      return true;
    }
    if (pathname === '/') {
      const list = ranked().slice(0, 30);
      const html = template('index.html').replace(
        /<div id="list" class="server-list">[\s\S]*?<\/div>\s*<nav class="pagination"/,
        `<div id="list" class="server-list"><ol class="ssr-list">${list.map(s => `<li><a href="/server/${s.id}">${esc(s.name)}</a> — ${esc(s.ip)}${s.categories.length ? ' · ' + s.categories.slice(0, 3).map(esc).join(', ') : ''}</li>`).join('')}</ol></div>\n        <nav class="pagination"`);
      htmlPage(res, html);
      return true;
    }
    return false;
  }

  // ---------- data shown on server pages ----------
  function detailExtras(s, user) {
    return {
      verified: !!s.verified,
      favorite: isFavorite(user, s.id),
      favorites: favCount(s.id),
      posts: postsFor(s.id),
      isTeam: canManage(user, s) && !isOwner(user, s),
    };
  }
  function ownerExtras(s, user) {
    return {
      verified: !!s.verified, verifiedAt: s.verifiedAt || null, verifyCode: verifyCode(s),
      team: teamView(s), myRole: isOwner(user, s) ? (s.ownerId === user?.id ? 'owner' : 'admin') : 'manager',
      discord: s.discord_hook ? { ...s.discord_hook, url: s.discord_hook.url } : null,
      posts: postsFor(s.id), favorites: favCount(s.id),
    };
  }

  function releaseServer(id) {
    D.posts = D.posts.filter(p => p.serverId !== id);
    D.favorites = D.favorites.filter(f => f.serverId !== id);
    for (const k of Object.keys(D.analytics)) if (k.startsWith(id + ':')) delete D.analytics[k];
    favCounts = null;
  }
  function releaseUser(id) {
    D.favorites = D.favorites.filter(f => f.userId !== id);
    for (const s of D.servers) if (s.staff) s.staff = s.staff.filter(m => m.userId !== id);
    favCounts = null;
  }

  return { beforeVote, afterVote, detailExtras, ownerExtras, favCount, sotw, page, releaseServer, releaseUser, bump, verifyCode };
};
