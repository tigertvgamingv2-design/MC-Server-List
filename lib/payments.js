// Wallet top-ups: Stripe Checkout, Tebex Checkout, and manual (PayPal / bank) requests.
// Every provider is configured by admins in the admin panel (env vars still work as a fallback for Stripe).
const crypto = require('crypto');
const events = require('./events');

const TEBEX_API = process.env.TEBEX_API_URL || 'https://checkout.tebex.io/api';
const STRIPE_API = process.env.STRIPE_API_URL || 'https://api.stripe.com/v1';
const TEBEX_IPS = ['18.209.80.3', '54.87.231.232']; // documented Tebex webhook sources
const TEBEX_REVERSAL_EVENTS = ['payment.refunded', 'payment.dispute.opened', 'payment.dispute.lost'];

const DEFAULTS = {
  publicUrl: '',
  minTopup: 100,
  maxTopup: 100000,
  presets: [500, 1000, 2500, 5000, 10000],
  stripe: { enabled: false, secretKey: '', webhookSecret: '' },
  tebex: { enabled: false, projectId: '', privateKey: '', webhookSecret: '', restrictIps: true },
  manual: { enabled: false, instructions: '' },
};

module.exports = function payments(x) {
  const { D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, clientIp, market } = x;
  const { ledger, money } = market;
  const userById = id => D.users.find(u => u.id === id);

  // ---------- settings & migration ----------
  D.payments ??= {};
  for (const [key, p] of Object.entries(D.payments)) {
    if (!p.provider) { // first-version Stripe entries were keyed by session id
      const id = newId(8);
      D.payments[id] = { id, provider: 'stripe', ref: key, currency: D.settings.market?.currency || 'USD', ...p };
      delete D.payments[key];
    }
  }
  const saved = D.settings.payments || {};
  D.settings.payments = {
    ...DEFAULTS, ...saved,
    stripe: { ...DEFAULTS.stripe, ...saved.stripe },
    tebex: { ...DEFAULTS.tebex, ...saved.tebex },
    manual: { ...DEFAULTS.manual, ...saved.manual },
  };
  const P = () => D.settings.payments;
  if (process.env.STRIPE_SECRET_KEY && !saved.stripe) P().stripe.enabled = true;

  const stripeKey = () => P().stripe.secretKey || process.env.STRIPE_SECRET_KEY || '';
  const stripeWh = () => P().stripe.webhookSecret || process.env.STRIPE_WEBHOOK_SECRET || '';
  const stripeOn = () => P().stripe.enabled && !!stripeKey();
  const tebexOn = () => P().tebex.enabled && !!P().tebex.projectId && !!P().tebex.privateKey;
  const manualOn = () => P().manual.enabled && !!P().manual.instructions.trim();
  const currency = () => D.settings.market?.currency || 'USD';

  function publicInfo() {
    return {
      methods: [stripeOn() && 'stripe', tebexOn() && 'tebex', manualOn() && 'manual'].filter(Boolean),
      manualInstructions: manualOn() ? P().manual.instructions : '',
      presets: P().presets, min: P().minTopup, max: P().maxTopup,
    };
  }
  market.paymentInfo = publicInfo;

  const siteOrigin = req => (P().publicUrl || process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/+$/, '');

  // ---------- crediting ----------
  function markPaid(p, note) {
    if (p.status === 'paid') return false;
    p.status = 'paid';
    p.paidAt = Date.now();
    const u = userById(p.userId);
    if (u) ledger(u, p.amount, 'topup', note, p.id);
    db.save();
    events.emit('topup', { userId: p.userId, amount: money(p.amount), method: { stripe: 'card', tebex: 'Tebex', manual: 'manual payment' }[p.provider] || p.provider });
    return true;
  }

  // Refund / chargeback: take the credit back (balance may go negative, which blocks purchases)
  function markReversed(p, reason) {
    if (p.status !== 'paid') return false;
    p.status = 'reversed';
    p.reversedAt = Date.now();
    p.reverseReason = reason;
    const u = userById(p.userId);
    if (u) ledger(u, -p.amount, 'reversal', `Top-up reversed (${reason})`, p.id);
    db.save();
    return true;
  }

  // ---------- provider clients ----------
  async function stripe(method, path, params, key = stripeKey()) {
    let res;
    try {
      res = await fetch(STRIPE_API + path, {
        method,
        headers: { Authorization: `Bearer ${key}`, ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
        body: params ? new URLSearchParams(params) : undefined,
      });
    } catch { fail(502, 'Could not reach Stripe'); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) fail(502, `Stripe: ${j.error?.message || 'HTTP ' + res.status}`, { providerStatus: res.status });
    return j;
  }

  async function tebex(method, path, body, creds = P().tebex) {
    let res;
    try {
      res = await fetch(TEBEX_API + path, {
        method,
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${creds.projectId}:${creds.privateKey}`).toString('base64'),
          'Content-Type': 'application/json', Accept: 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { fail(502, 'Could not reach Tebex'); }
    const j = await res.json().catch(() => ({}));
    if (!res.ok) fail(502, `Tebex: ${j.error_message || j.message || j.detail || j.title || 'HTTP ' + res.status}`, { providerStatus: res.status });
    return j.data && j.data.ident ? j.data : j; // tolerate a { data: basket } wrapper
  }

  // Ask the provider whether a pending payment has completed
  async function check(p) {
    if (p.status !== 'pending') return p.status;
    if (p.provider === 'stripe') {
      const s = await stripe('GET', `/checkout/sessions/${encodeURIComponent(p.ref)}`);
      if (s.payment_status === 'paid') markPaid(p, 'Wallet top-up (card)');
    } else if (p.provider === 'tebex') {
      const b = await tebex('GET', `/baskets/${encodeURIComponent(p.ref)}`);
      if (b.complete === true || b.links?.payment) markPaid(p, 'Wallet top-up (Tebex)');
    }
    return p.status;
  }

  function readRaw(req, limit = 1_000_000) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > limit) { req.destroy(); reject(new Error('too large')); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  }

  const safeEqual = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

  // ---------- user routes ----------
  route('POST', '/api/wallet/topup', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req, 10_000);
    const amount = Math.round(Number(body.amount));
    if (!Number.isInteger(amount) || amount < P().minTopup || amount > P().maxTopup) {
      fail(400, `Top-ups must be between ${money(P().minTopup)} and ${money(P().maxTopup)}`);
    }
    const id = newId(8);
    const base = siteOrigin(ctx.req);
    const p = { id, provider: body.provider, userId: user.id, amount, currency: currency(), status: 'pending', at: Date.now() };
    const site = D.settings.siteName;

    if (body.provider === 'stripe') {
      if (!stripeOn()) fail(400, 'Card payments are not enabled');
      const session = await stripe('POST', '/checkout/sessions', {
        mode: 'payment',
        'line_items[0][price_data][currency]': currency().toLowerCase(),
        'line_items[0][price_data][product_data][name]': `${site} wallet credit`,
        'line_items[0][price_data][unit_amount]': amount,
        'line_items[0][quantity]': 1,
        client_reference_id: user.id,
        'metadata[paymentId]': id,
        success_url: `${base}/dashboard?paid=${id}#wallet`,
        cancel_url: `${base}/dashboard#wallet`,
      });
      p.ref = session.id;
      D.payments[id] = p;
      db.save();
      return { url: session.url };
    }

    if (body.provider === 'tebex') {
      if (!tebexOn()) fail(400, 'Tebex payments are not enabled');
      let basket = await tebex('POST', '/baskets', {
        return_url: `${base}/dashboard#wallet`,
        complete_url: `${base}/dashboard?paid=${id}#wallet`,
        complete_auto_redirect: true,
        custom: { paymentId: id, userId: user.id },
        ip: clientIp(ctx.req),
        ...(user.email ? { email: user.email } : {}),
      });
      const ident = basket.ident || fail(502, 'Tebex did not return a basket');
      basket = await tebex('POST', `/baskets/${encodeURIComponent(ident)}/packages`, {
        package: { name: `${site} wallet credit`, price: amount / 100, type: 'single', custom: { paymentId: id } },
        qty: 1,
        type: 'single',
      });
      p.ref = ident;
      D.payments[id] = p;
      db.save();
      return { url: basket.links?.checkout || `https://pay.tebex.io/${ident}` };
    }

    if (body.provider === 'manual') {
      if (!manualOn()) fail(400, 'Manual payments are not enabled');
      if (Object.values(D.payments).filter(x => x.userId === user.id && x.provider === 'manual' && x.status === 'pending').length >= 3) {
        fail(400, 'You already have 3 requests waiting for approval');
      }
      p.note = str(body.note, 200, 'Payment reference');
      if (!p.note) fail(400, 'Tell us how you paid, e.g. your PayPal transaction ID or email');
      D.payments[id] = p;
      db.save();
      return { manual: true };
    }

    fail(400, 'Choose a payment method');
  });

  // After returning from Stripe/Tebex checkout
  route('POST', '/api/wallet/confirm', async ctx => {
    const user = requireUser(ctx);
    const { payment } = await readJson(ctx.req, 10_000);
    const p = D.payments[payment];
    if (!p || p.userId !== user.id) fail(404, 'Payment not found');
    const wasPaid = p.status === 'paid';
    const status = await check(p);
    return { ok: status === 'paid', credited: !wasPaid && status === 'paid', status, balance: user.balance || 0 };
  });

  // ---------- webhooks ----------
  route('POST', '/api/stripe/webhook', async ({ req }) => {
    const secret = stripeWh();
    if (!secret) fail(400, 'Webhook not configured');
    const raw = await readRaw(req);
    const header = String(req.headers['stripe-signature'] || '');
    const t = Number((header.match(/(?:^|,)t=(\d+)/) || [])[1]);
    const sigs = header.split(',').filter(s => s.startsWith('v1=')).map(s => s.slice(3));
    const expected = crypto.createHmac('sha256', secret).update(`${t}.${raw.toString('utf8')}`).digest('hex');
    if (!t || Math.abs(Date.now() / 1000 - t) > 300 || !sigs.some(s => safeEqual(s, expected))) fail(400, 'Bad signature');
    const event = JSON.parse(raw.toString('utf8'));
    const obj = event.data?.object || {};
    if (event.type === 'checkout.session.completed' && obj.payment_status === 'paid') {
      const p = Object.values(D.payments).find(x => x.provider === 'stripe' && x.ref === obj.id);
      if (p) markPaid(p, 'Wallet top-up (card)');
    }
    return { received: true };
  });

  route('POST', '/api/tebex/webhook', async ({ req }) => {
    const cfg = P().tebex;
    if (!cfg.webhookSecret) fail(400, 'Webhook not configured');
    const ip = clientIp(req).replace(/^::ffff:/, '');
    if (cfg.restrictIps && !TEBEX_IPS.includes(ip)) fail(404, 'Not found');
    const raw = await readRaw(req);
    const bodyHash = crypto.createHash('sha256').update(raw).digest('hex');
    const expected = crypto.createHmac('sha256', cfg.webhookSecret).update(bodyHash).digest('hex');
    if (!safeEqual(String(req.headers['x-signature'] || ''), expected)) fail(400, 'Bad signature');
    const event = JSON.parse(raw.toString('utf8'));

    if (event.type === 'validation.webhook') return { id: event.id };

    const subject = event.subject || {};
    const paymentId = subject.custom?.paymentId || (subject.products || []).map(pr => pr.custom?.paymentId).find(Boolean);
    let p = paymentId && D.payments[paymentId]?.provider === 'tebex' ? D.payments[paymentId] : null;
    if (!p && subject.transaction_id) p = Object.values(D.payments).find(x => x.provider === 'tebex' && x.txn === subject.transaction_id);
    if (!p) return { ok: true, ignored: 'unknown payment' };

    if (event.type === 'payment.completed' && (subject.status?.id ?? 1) === 1) {
      p.txn = subject.transaction_id || p.txn;
      const price = subject.price_paid || subject.price || {};
      const paidCents = Math.round(Number(price.amount) * 100);
      if (price.currency && price.currency !== p.currency) {
        p.problem = `Paid in ${price.currency} but the site uses ${p.currency}. Check your Tebex account currency.`;
      } else if (Number.isFinite(paidCents) && paidCents < p.amount) {
        p.problem = `Tebex reports ${price.amount} paid, expected ${(p.amount / 100).toFixed(2)}`;
      } else {
        markPaid(p, 'Wallet top-up (Tebex)');
      }
      db.save();
    } else if (TEBEX_REVERSAL_EVENTS.includes(event.type)) {
      markReversed(p, event.type === 'payment.refunded' ? 'refunded' : 'chargeback');
    }
    return { ok: true };
  });

  // ---------- admin ----------
  const hint = s => (s ? `${s.slice(0, 8)}…${s.slice(-4)}` : '');

  route('GET', '/api/admin/payments/settings', ctx => {
    requireAdmin(ctx);
    const s = P();
    const base = siteOrigin(ctx.req);
    return {
      publicUrl: s.publicUrl, minTopup: s.minTopup, maxTopup: s.maxTopup, presets: s.presets, currency: currency(),
      stripe: { enabled: s.stripe.enabled, active: stripeOn(), keyHint: hint(s.stripe.secretKey), webhookHint: hint(s.stripe.webhookSecret), fromEnv: !s.stripe.secretKey && !!process.env.STRIPE_SECRET_KEY, webhookUrl: `${base}/api/stripe/webhook` },
      tebex: { enabled: s.tebex.enabled, active: tebexOn(), projectId: s.tebex.projectId, keyHint: hint(s.tebex.privateKey), webhookHint: hint(s.tebex.webhookSecret), restrictIps: s.tebex.restrictIps, webhookUrl: `${base}/api/tebex/webhook` },
      manual: { ...s.manual, active: manualOn() },
    };
  });

  route('PUT', '/api/admin/payments/settings', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 50_000);
    const s = P();
    const secret = (v, field, prefixes) => {
      if (typeof v !== 'string' || !v.trim()) return null; // blank = keep the saved value
      const t = v.trim();
      if (prefixes && !prefixes.some(pre => t.startsWith(pre))) fail(400, `${field} should start with ${prefixes.join(' or ')}`);
      if (t.length > 300) fail(400, `${field} is too long`);
      return t;
    };
    const centsField = (v, field, min, max) => {
      const n = Math.round(Number(v));
      if (!Number.isInteger(n) || n < min || n > max) fail(400, `${field} is not valid`);
      return n;
    };

    const publicUrl = str(b.publicUrl, 200, 'Public URL').replace(/\/+$/, '');
    if (publicUrl && !/^https?:\/\/[^\s/]+/.test(publicUrl)) fail(400, 'Public URL must look like https://yoursite.com');
    s.publicUrl = publicUrl;
    s.minTopup = centsField(b.minTopup, 'Minimum top-up', 50, 1_000_000);
    s.maxTopup = centsField(b.maxTopup, 'Maximum top-up', s.minTopup, 10_000_000);
    if (!Array.isArray(b.presets) || b.presets.length > 8) fail(400, 'Give up to 8 preset amounts');
    s.presets = b.presets.map(p => centsField(p, 'Preset amount', s.minTopup, s.maxTopup)).sort((a, c) => a - c);

    s.stripe.enabled = !!b.stripe?.enabled;
    s.stripe.secretKey = secret(b.stripe?.secretKey, 'Stripe secret key', ['sk_', 'rk_']) ?? s.stripe.secretKey;
    s.stripe.webhookSecret = secret(b.stripe?.webhookSecret, 'Stripe webhook secret', ['whsec_']) ?? s.stripe.webhookSecret;
    if (b.stripe?.clear) { s.stripe.secretKey = ''; s.stripe.webhookSecret = ''; s.stripe.enabled = false; }

    s.tebex.enabled = !!b.tebex?.enabled;
    s.tebex.projectId = str(b.tebex?.projectId, 100, 'Tebex project ID');
    s.tebex.privateKey = secret(b.tebex?.privateKey, 'Tebex private key') ?? s.tebex.privateKey;
    s.tebex.webhookSecret = secret(b.tebex?.webhookSecret, 'Tebex webhook secret') ?? s.tebex.webhookSecret;
    s.tebex.restrictIps = b.tebex?.restrictIps !== false;
    if (b.tebex?.clear) { s.tebex.privateKey = ''; s.tebex.webhookSecret = ''; s.tebex.enabled = false; }

    s.manual.enabled = !!b.manual?.enabled;
    s.manual.instructions = str(b.manual?.instructions, 2000, 'Manual payment instructions');

    if (s.stripe.enabled && !stripeKey()) fail(400, 'Add a Stripe secret key before enabling Stripe');
    if (s.tebex.enabled && !tebexOn()) fail(400, 'Add your Tebex project ID and private key before enabling Tebex');
    if (s.manual.enabled && !s.manual.instructions.trim()) fail(400, 'Write payment instructions before enabling manual payments');
    db.save();
    return { ok: true };
  });

  // Check credentials without charging anything
  route('POST', '/api/admin/payments/test', async ctx => {
    requireAdmin(ctx);
    const { provider } = await readJson(ctx.req, 10_000);
    if (provider === 'stripe') {
      if (!stripeKey()) fail(400, 'No Stripe key saved');
      const bal = await stripe('GET', '/balance');
      return { ok: true, message: `Connected to Stripe (${bal.livemode ? 'live' : 'test'} mode)` };
    }
    if (provider === 'tebex') {
      const t = P().tebex;
      if (!t.projectId || !t.privateKey) fail(400, 'Save your Tebex project ID and private key first');
      try {
        await tebex('GET', '/baskets/connection-test');
      } catch (err) {
        const st = err.extra?.providerStatus;
        if (st === 401 || st === 403) fail(400, 'Tebex rejected the project ID / private key');
        if (st && st < 500) return { ok: true, message: 'Connected to Tebex: credentials accepted' };
        throw err;
      }
      return { ok: true, message: 'Connected to Tebex' };
    }
    fail(400, 'Unknown provider');
  });

  route('GET', '/api/admin/payments', ctx => {
    requireAdmin(ctx);
    const list = Object.values(D.payments).sort((a, b) => b.at - a.at);
    const sum = st => list.filter(p => p.status === st).reduce((n, p) => n + p.amount, 0);
    return {
      totals: { paid: sum('paid'), pending: sum('pending'), reversed: sum('reversed') },
      payments: list.slice(0, 500).map(p => ({ ...p, username: userById(p.userId)?.username || '(deleted)' })),
    };
  });

  route('POST', '/api/admin/payments/:id/approve', ctx => {
    requireAdmin(ctx);
    const p = D.payments[ctx.params.id] || fail(404, 'Payment not found');
    if (p.status !== 'pending') fail(400, 'This payment is not pending');
    if (p.provider !== 'manual' && !p.problem) fail(400, 'Card and Tebex payments are confirmed by the provider. Use Re-check.');
    markPaid(p, p.provider === 'manual' ? `Wallet top-up (manual: ${p.note})` : `Wallet top-up (${p.provider}, approved by admin)`);
    p.approvedBy = ctx.user.username;
    db.save();
    return { ok: true };
  });

  route('POST', '/api/admin/payments/:id/decline', ctx => {
    requireAdmin(ctx);
    const p = D.payments[ctx.params.id] || fail(404, 'Payment not found');
    if (p.status !== 'pending') fail(400, 'This payment is not pending');
    p.status = 'declined';
    p.declinedBy = ctx.user.username;
    db.save();
    return { ok: true };
  });

  route('POST', '/api/admin/payments/:id/recheck', async ctx => {
    requireAdmin(ctx);
    const p = D.payments[ctx.params.id] || fail(404, 'Payment not found');
    if (p.provider === 'manual') fail(400, 'Manual payments are approved by hand');
    return { status: await check(p) };
  });

  route('GET', '/api/admin/transactions', ctx => {
    requireAdmin(ctx);
    const q = (ctx.query.get('q') || '').toLowerCase();
    const type = ctx.query.get('type') || '';
    let list = [...D.transactions].reverse().map(t => ({ ...t, username: userById(t.userId)?.username || '(deleted)' }));
    if (q) list = list.filter(t => t.username.toLowerCase().includes(q) || (t.note || '').toLowerCase().includes(q));
    if (type) list = list.filter(t => t.type === type);
    return { transactions: list.slice(0, 500), types: [...new Set(D.transactions.map(t => t.type))].sort() };
  });

  return { publicInfo };
};
