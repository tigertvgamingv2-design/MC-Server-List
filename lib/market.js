// Paid promotion: wallet credits, Stripe top-ups, gold slot auctions (1-3),
// fixed-price sponsor slots (1-5) and ad placements.
// All amounts are integer cents in the site currency.
const crypto = require('crypto');
const events = require('./events');

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
const ANTI_SNIPE = 10 * 60 * 1000;      // bids in the last 10 min extend the auction
const MAX_ADVANCE = 120 * DAY;          // how far ahead a booking may start
const GOLD_SLOTS = 3, SPONSOR_SLOTS = 5;

const PLACEMENTS = {
  top: { name: 'Top banner', size: '728×90', where: 'Above the server list on the home page' },
  side: { name: 'Sidebar ad', size: '300×250', where: 'Sidebar of the home page and every server page' },
};

const DEFAULTS = {
  currency: 'USD',
  goldPeriod: 'month',        // 'month' | 'week'
  goldCloseHours: 48,         // auction closes this long before the period starts
  goldMinBid: 5000,
  goldIncrement: 500,
  sponsorPrices: [3000, 2500, 2000, 1500, 1000], // per week, positions 1-5
  adPrices: { top: 4000, side: 2500 },          // per week
  maxWeeks: 8,
  adsNeedApproval: true,
  // New-member gold highlight: accounts younger than highlightWindowDays can buy it once, for one server
  highlightEnabled: true,
  highlightPrice: 500,
  highlightWindowDays: 30,
  highlightDays: 30,
  bundleDiscount: 15,          // % off when buying a sponsored slot + banner ad together
};

module.exports = function market(x) {
  const { D, db, route, fail, str, link, saveImage, deleteImage, requireUser, requireAdmin, isAdmin, isVisible, newId, readJson } = x;

  D.auctions ??= [];
  D.slots ??= [];
  D.ads ??= [];
  D.transactions ??= [];
  D.goldGrants ??= []; // admin-granted (free) gold slots
  D.highlights ??= []; // new-member gold highlights (one per account)
  const saved = D.settings.market || {};
  D.settings.market = { ...DEFAULTS, ...saved, adPrices: { ...DEFAULTS.adPrices, ...saved.adPrices } };
  const M = () => D.settings.market;

  const money = c => new Intl.NumberFormat('en-US', { style: 'currency', currency: M().currency }).format(c / 100);
  const userById = id => D.users.find(u => u.id === id);
  const serverById = id => D.servers.find(s => s.id === id);
  const serverName = id => serverById(id)?.name || '(deleted server)';

  // ---------- wallet ----------
  function ledger(user, amount, type, note, ref = null) {
    user.balance = (user.balance || 0) + amount;
    D.transactions.push({ id: newId(), userId: user.id, amount, balance: user.balance, type, note, ref, at: Date.now() });
    db.save();
  }

  function charge(user, amount, type, note, ref) {
    if ((user.balance || 0) < amount) {
      fail(402, `Not enough credit: this costs ${money(amount)} and your wallet has ${money(user.balance || 0)}. Top up in your Wallet.`, { needTopup: true });
    }
    ledger(user, -amount, type, note, ref);
  }

  function refund(item, amount, note) {
    const user = userById(item.userId);
    if (!user || amount <= 0) return 0;
    item.refunded = (item.refunded || 0) + amount;
    ledger(user, amount, 'refund', note, item.id);
    return amount;
  }

  // unused share of a time-based purchase
  function unused(price, start, end, now = Date.now()) {
    if (now <= start) return price;
    if (now >= end) return 0;
    return Math.floor(price * (end - now) / (end - start));
  }

  // ---------- gold auctions ----------
  function periodAfter(t) {
    const d = new Date(t);
    if (M().goldPeriod === 'week') {
      const diff = (8 - d.getUTCDay()) % 7 || 7; // next Monday 00:00 UTC
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + diff);
    }
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  }

  // Close an auction: top 3 eligible bids win, EVERY other bid is refunded in full.
  function settle(a, closedBy = null) {
    if (a.status !== 'open') return { winners: [], refunded: 0, refunds: 0 };
    a.status = 'settled';
    a.settledAt = Date.now();
    if (closedBy) a.closedBy = closedBy;
    let refunded = 0, refunds = 0;
    // positions already given away free by an admin for this period are not auctioned
    const free = Array.from({ length: GOLD_SLOTS }, (_, i) => i + 1)
      .filter(p => !D.goldGrants.some(g => !g.revoked && g.position === p && g.start < a.periodEnd && g.end > a.periodStart));
    const sorted = [...a.bids].sort((p, q) => q.amount - p.amount || p.at - q.at);
    for (const b of sorted) {
      const server = serverById(b.serverId), user = userById(b.userId);
      const eligible = server && user && !user.banned && isVisible(server);
      if (eligible && a.winners.length < free.length) {
        const w = { id: newId(), position: free[a.winners.length], serverId: b.serverId, userId: b.userId, amount: b.amount, at: Date.now() };
        a.winners.push(w);
        events.emit('auctionResult', { userId: b.userId, serverName: serverName(b.serverId), won: true, position: w.position, amount: money(b.amount) });
      } else {
        const why = eligible ? 'outbid in gold auction' : 'gold auction bid could not win (server not listed)';
        const r = refund(b, b.amount - (b.refunded || 0), `Refund: ${why} (${serverName(b.serverId)})`);
        if (r) { refunded += r; refunds++; events.emit('auctionResult', { userId: b.userId, serverName: serverName(b.serverId), won: false, amount: money(r) }); }
      }
    }
    db.save();
    return { winners: a.winners, refunded, refunds };
  }

  function ensureRounds() {
    const now = Date.now();
    for (const a of D.auctions) if (a.status === 'open' && a.endsAt <= now) settle(a);
    if (!D.auctions.some(a => a.status === 'open')) {
      const close = M().goldCloseHours * HOUR;
      let p = periodAfter(now);
      while (p - close <= now + HOUR) p = periodAfter(p);
      D.auctions.push({ id: newId(), periodStart: p, periodEnd: periodAfter(p), endsAt: p - close, status: 'open', bids: [], winners: [] });
      db.save();
    }
  }

  const openRound = () => { ensureRounds(); return D.auctions.find(a => a.status === 'open'); };
  const goldRound = (now = Date.now()) => D.auctions.find(a => a.status === 'settled' && a.periodStart <= now && now < a.periodEnd);

  function activeGold(now = Date.now()) {
    const a = goldRound(now);
    const won = a ? a.winners.filter(w => !w.revoked).map(w => ({ ...w, until: a.periodEnd })) : [];
    const granted = D.goldGrants.filter(g => !g.revoked && g.start <= now && now < g.end).map(g => ({ ...g, until: g.end, manual: true }));
    return [...won, ...granted]
      .filter(w => serverById(w.serverId) && isVisible(serverById(w.serverId)))
      .sort((p, q) => p.position - q.position);
  }

  // Is gold position p taken by anyone between start and end?
  function goldTaken(position, start, end) {
    for (const r of D.auctions.filter(r => r.status === 'settled' && r.periodStart < end && r.periodEnd > start)) {
      const w = r.winners.find(x => !x.revoked && x.position === position);
      if (w) return { name: serverName(w.serverId), until: r.periodEnd };
    }
    const g = D.goldGrants.find(x => !x.revoked && x.position === position && x.start < end && x.end > start);
    return g ? { name: serverName(g.serverId), until: g.end } : null;
  }

  function rankedBids(a) {
    return [...a.bids].sort((p, q) => q.amount - p.amount || p.at - q.at);
  }

  function minToWin(a) {
    const bids = rankedBids(a);
    return bids.length < GOLD_SLOTS ? M().goldMinBid : Math.max(M().goldMinBid, bids[GOLD_SLOTS - 1].amount + M().goldIncrement);
  }

  // ---------- sponsor slots ----------
  const liveSlots = () => D.slots.filter(b => !b.cancelled);
  const lastEnd = list => list.reduce((m, b) => Math.max(m, b.end), 0);

  function activeSponsors(now = Date.now()) {
    const out = [];
    for (let p = 1; p <= SPONSOR_SLOTS; p++) {
      const b = liveSlots().find(x => x.position === p && x.start <= now && now < x.end);
      if (b && serverById(b.serverId) && isVisible(serverById(b.serverId))) out.push({ ...b, until: b.end });
    }
    return out;
  }

  // ---------- ads ----------
  const liveAds = placement => D.ads.filter(a => a.placement === placement && !a.cancelled && a.status !== 'rejected');
  const activeAd = (placement, now = Date.now()) => D.ads.find(a => a.placement === placement && a.status === 'approved' && !a.cancelled && a.start <= now && now < a.end);

  // ---------- new-member gold highlight ----------
  const activeHighlight = (serverId, now = Date.now()) =>
    D.highlights.find(h => h.serverId === serverId && !h.cancelled && h.start <= now && now < h.end);

  // Can this account buy its highlight? One per account, only while the account is new.
  function highlightStatus(user) {
    const m = M();
    const windowEndsAt = (user.createdAt || 0) + m.highlightWindowDays * DAY;
    const used = D.highlights.find(h => h.userId === user.id && !h.cancelled);
    const base = { enabled: m.highlightEnabled, price: m.highlightPrice, days: m.highlightDays, windowDays: m.highlightWindowDays, windowEndsAt };
    if (used) return { ...base, eligible: false, reason: 'used', current: { serverId: used.serverId, serverName: serverName(used.serverId), start: used.start, end: used.end, active: used.end > Date.now() } };
    if (!m.highlightEnabled) return { ...base, eligible: false, reason: 'disabled' };
    if (Date.now() > windowEndsAt) return { ...base, eligible: false, reason: 'expired' };
    return { ...base, eligible: true };
  }

  // ---------- public helpers for the server list ----------
  function promoFor(serverId) {
    const g = activeGold().find(w => w.serverId === serverId);
    const s = activeSponsors().find(b => b.serverId === serverId);
    const h = activeHighlight(serverId);
    return { gold: g?.position || null, sponsor: s?.position || null, highlight: h ? h.end : null };
  }

  // Remove a server from all promotions (server deleted), refunding unused time
  function releaseServer(serverId) {
    const a = D.auctions.find(r => r.status === 'open');
    if (a) {
      for (const b of a.bids.filter(b => b.serverId === serverId)) refund(b, b.amount, `Refund: gold bid withdrawn (${serverName(serverId)} deleted)`);
      (a.removedBids ??= []).push(...a.bids.filter(b => b.serverId === serverId));
      a.bids = a.bids.filter(b => b.serverId !== serverId);
    }
    for (const r of D.auctions.filter(r => r.status === 'settled' && r.periodEnd > Date.now())) {
      for (const w of r.winners.filter(w => w.serverId === serverId && !w.revoked)) {
        w.revoked = true;
        refund(w, unused(w.amount, r.periodStart, r.periodEnd), `Refund: unused gold slot (${serverName(serverId)} deleted)`);
      }
    }
    for (const g of D.goldGrants.filter(g => g.serverId === serverId && !g.revoked)) g.revoked = true;
    for (const h of D.highlights.filter(h => h.serverId === serverId && !h.cancelled && h.end > Date.now())) {
      h.cancelled = true;
      refund(h, unused(h.price - (h.refunded || 0), h.start, h.end), `Refund: unused gold highlight (${serverName(serverId)} deleted)`);
    }
    for (const b of liveSlots().filter(b => b.serverId === serverId && b.end > Date.now())) {
      b.cancelled = true;
      refund(b, unused(b.price, b.start, b.end), `Refund: unused sponsor slot (${serverName(serverId)} deleted)`);
    }
    db.save();
  }

  function releaseUser(userId) {
    for (const a of D.ads.filter(a => a.userId === userId)) deleteImage(a.image);
    D.ads = D.ads.filter(a => a.userId !== userId);
  }

  function revenue(since = 0) {
    let total = 0;
    for (const b of D.slots) if (b.at >= since) total += b.price - (b.refunded || 0);
    for (const a of D.ads) if (a.at >= since) total += a.price - (a.refunded || 0);
    for (const h of D.highlights) if (h.at >= since) total += h.price - (h.refunded || 0);
    for (const r of D.auctions) for (const w of r.winners) if (w.at >= since) total += w.amount - (w.refunded || 0);
    return total;
  }

  // ---------- validation ----------
  function intIn(v, min, max, field) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) fail(400, `${field} must be between ${min} and ${max}`);
    return n;
  }
  function cents(v, field, min = 0, max = 10_000_000) {
    const n = Math.round(Number(v));
    if (!Number.isFinite(n) || n < min || n > max) fail(400, `${field} is not a valid amount`);
    return n;
  }
  function ownedServer(user, serverId) {
    const s = serverById(serverId) || fail(404, 'Server not found');
    if (s.ownerId !== user.id && !(s.staff || []).some(m => m.userId === user.id)) fail(403, 'You can only promote servers you own or manage');
    if (!isVisible(s)) fail(400, 'This server must be approved and listed before it can be promoted');
    return s;
  }

  // ---------- views ----------
  function publicMarket() {
    const a = openRound();
    const now = Date.now();
    const bids = rankedBids(a);
    const gold = goldRound();
    return {
      currency: M().currency,
      payments: self.paymentInfo ? self.paymentInfo() : { methods: [] },
      maxWeeks: M().maxWeeks,
      highlight: { enabled: M().highlightEnabled, price: M().highlightPrice, days: M().highlightDays, windowDays: M().highlightWindowDays },
      bundleDiscount: M().bundleDiscount,
      gold: {
        period: M().goldPeriod,
        minBid: M().goldMinBid,
        increment: M().goldIncrement,
        current: activeGold().map(w => ({ position: w.position, serverId: w.serverId, serverName: serverName(w.serverId), until: w.until })),
        auction: {
          id: a.id, periodStart: a.periodStart, periodEnd: a.periodEnd, endsAt: a.endsAt,
          minToWin: minToWin(a),
          bids: bids.map((b, i) => ({ rank: i + 1, serverId: b.serverId, serverName: serverName(b.serverId), amount: b.amount, at: b.at, winning: i < GOLD_SLOTS })),
        },
        currentPeriodEnd: gold?.periodEnd || null,
      },
      sponsor: Array.from({ length: SPONSOR_SLOTS }, (_, i) => {
        const p = i + 1;
        const list = liveSlots().filter(b => b.position === p);
        const cur = list.find(b => b.start <= now && now < b.end);
        return {
          position: p, price: M().sponsorPrices[i],
          current: cur ? { serverId: cur.serverId, serverName: serverName(cur.serverId), until: cur.end } : null,
          nextFree: Math.max(now, lastEnd(list)),
        };
      }),
      ads: Object.entries(PLACEMENTS).map(([key, pl]) => {
        const list = liveAds(key);
        const cur = activeAd(key);
        return { key, ...pl, price: M().adPrices[key], taken: !!cur, takenUntil: cur?.end || null, nextFree: Math.max(now, lastEnd(list)) };
      }),
    };
  }

  // ---------- routes ----------
  route('GET', '/api/market', () => publicMarket());

  route('GET', '/api/ads', ({ query }) => {
    const ad = activeAd(query.get('placement'));
    if (!ad) return { ad: null };
    ad.impressions = (ad.impressions || 0) + 1;
    db.save();
    return { ad: { id: ad.id, image: ad.image, title: ad.title, href: `/go/ad/${ad.id}` } };
  });

  route('GET', '/api/market/mine', ctx => {
    const user = requireUser(ctx);
    const a = openRound();
    const ranked = rankedBids(a);
    return {
      balance: user.balance || 0,
      held: a.bids.filter(b => b.userId === user.id).reduce((n, b) => n + b.amount, 0),
      transactions: D.transactions.filter(t => t.userId === user.id).slice(-100).reverse(),
      payments: Object.values(D.payments || {}).filter(p => p.userId === user.id).sort((p, q) => q.at - p.at).slice(0, 20)
        .map(p => ({ id: p.id, provider: p.provider, amount: p.amount, status: p.status, at: p.at, note: p.note || '' })),
      highlight: highlightStatus(user),
      bids: a.bids.filter(b => b.userId === user.id).map(b => ({ serverId: b.serverId, serverName: serverName(b.serverId), amount: b.amount, rank: ranked.indexOf(b) + 1 })),
      gold: D.auctions.filter(r => r.status === 'settled' && r.periodEnd > Date.now())
        .flatMap(r => r.winners.filter(w => w.userId === user.id && !w.revoked).map(w => ({ position: w.position, serverName: serverName(w.serverId), amount: w.amount, start: r.periodStart, end: r.periodEnd }))),
      slots: D.slots.filter(b => b.userId === user.id && b.end > Date.now() - 30 * DAY).sort((p, q) => q.start - p.start)
        .map(b => ({ ...b, serverName: serverName(b.serverId) })),
      ads: D.ads.filter(ad => ad.userId === user.id).sort((p, q) => q.at - p.at),
    };
  });

  // ---------- discount codes ----------
  const PRODUCTS = ['sponsor', 'ad', 'highlight', 'bundle'];
  function couponFor(user, code, product, amount) {
    if (!code || !String(code).trim()) return { discount: 0, coupon: null };
    const cp = D.coupons.find(x => x.code.toLowerCase() === String(code).trim().toLowerCase());
    if (!cp || !cp.active) fail(400, 'That discount code is not valid');
    if (cp.expiresAt && cp.expiresAt < Date.now()) fail(400, 'That discount code has expired');
    if (cp.maxUses && (cp.uses || 0) >= cp.maxUses) fail(400, 'That discount code has been used up');
    if (cp.products?.length && !cp.products.includes(product)) fail(400, "That discount code can't be used for this");
    if ((cp.usedBy || []).includes(user.id)) fail(400, 'You have already used this discount code');
    if (cp.minSpend && amount < cp.minSpend) fail(400, `This code needs a purchase of at least ${money(cp.minSpend)}`);
    const discount = cp.kind === 'percent' ? Math.floor(amount * cp.value / 100) : Math.min(amount, cp.value);
    return { discount, coupon: cp };
  }
  function useCoupon(cp, user) { if (!cp) return; cp.uses = (cp.uses || 0) + 1; (cp.usedBy ??= []).push(user.id); }

  route('GET', '/api/market/quote', ctx => {
    const user = requireUser(ctx);
    const product = PRODUCTS.includes(ctx.query.get('product')) ? ctx.query.get('product') : fail(400, 'Unknown product');
    const amount = cents(ctx.query.get('amount'), 'Amount', 0);
    const { discount, coupon } = couponFor(user, ctx.query.get('code'), product, amount);
    return { discount, final: amount - discount, code: coupon?.code || null, label: coupon ? (coupon.kind === 'percent' ? `${coupon.value}% off` : `${money(coupon.value)} off`) : null };
  });

  // ---------- gold auction bids ----------
  route('POST', '/api/market/gold/bid', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req, 10_000);
    const s = ownedServer(user, body.serverId);
    const a = openRound();
    const amount = cents(body.amount, 'Bid', 1);
    const existing = a.bids.find(b => b.serverId === s.id);
    // refunds go to whoever paid, so only the person who placed a bid can raise it
    if (existing && existing.userId !== user.id) fail(400, `${userById(existing.userId)?.username || 'Another team member'} placed this server's bid, so only they can raise it.`);
    if (amount < M().goldMinBid) fail(400, `The minimum bid is ${money(M().goldMinBid)}`);
    if (existing && amount < existing.amount + M().goldIncrement) {
      fail(400, `Raise your bid by at least ${money(M().goldIncrement)} (to ${money(existing.amount + M().goldIncrement)} or more)`);
    }
    const topBefore = rankedBids(a).slice(0, GOLD_SLOTS);
    charge(user, amount - (existing?.amount || 0), 'bid', `Gold auction bid for ${s.name}`, a.id);
    const now = Date.now();
    if (existing) Object.assign(existing, { amount, at: now });
    else a.bids.push({ id: newId(), serverId: s.id, userId: user.id, amount, at: now });
    if (a.endsAt - now < ANTI_SNIPE) a.endsAt = now + ANTI_SNIPE;
    db.save();
    // tell anyone who just dropped out of the top 3
    const topAfter = new Set(rankedBids(a).slice(0, GOLD_SLOTS));
    for (const b of topBefore) if (!topAfter.has(b) && b.userId !== user.id) events.emit('outbid', { userId: b.userId, serverName: serverName(b.serverId), amount: money(b.amount) });
    const rank = rankedBids(a).findIndex(b => b.serverId === s.id) + 1;
    return { ok: true, rank, endsAt: a.endsAt };
  });

  // ---------- new-member gold highlight ----------
  route('POST', '/api/market/highlight', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req, 10_000);
    const s = ownedServer(user, body.serverId);
    const st = highlightStatus(user);
    if (!st.eligible) {
      fail(400, st.reason === 'used' ? 'Each account can highlight only one server, and yours is already used.'
        : st.reason === 'expired' ? `The gold highlight is only for accounts in their first ${st.windowDays} days.`
        : 'The gold highlight is not available right now.');
    }
    const { discount, coupon } = couponFor(user, body.coupon, 'highlight', st.price);
    const price = st.price - discount;
    const now = Date.now();
    const id = newId();
    const desc = `Gold highlight for ${s.name} (${st.days} days)`;
    charge(user, price, 'highlight', desc + (coupon ? ` · code ${coupon.code}` : ''), id);
    useCoupon(coupon, user);
    const h = { id, serverId: s.id, userId: user.id, start: now, end: now + st.days * DAY, price, listPrice: st.price, coupon: coupon?.code || null, at: now };
    D.highlights.push(h);
    db.save();
    events.emit('purchase', { userId: user.id, description: desc, amount: money(price) });
    return { ok: true, highlight: h };
  });

  // ---------- sponsored slots ----------
  function planSponsor(s, position, weeks) {
    const now = Date.now();
    const start = Math.max(now, lastEnd(liveSlots().filter(b => b.position === position)));
    if (start - now > MAX_ADVANCE) fail(400, 'That slot is booked too far ahead. Try another slot.');
    const end = start + weeks * WEEK;
    if (liveSlots().some(b => b.serverId === s.id && b.start < end && b.end > start)) fail(400, 'This server already has a sponsor slot during that time');
    return { start, end, price: M().sponsorPrices[position - 1] * weeks };
  }
  function planAd(placement, weeks) {
    const now = Date.now();
    const start = Math.max(now, lastEnd(liveAds(placement)));
    if (start - now > MAX_ADVANCE) fail(400, 'This placement is booked too far ahead');
    return { start, end: start + weeks * WEEK, price: M().adPrices[placement] * weeks };
  }
  const wk = n => `${n} week${n > 1 ? 's' : ''}`;

  route('POST', '/api/market/sponsor', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req, 10_000);
    const s = ownedServer(user, body.serverId);
    const position = intIn(body.position, 1, SPONSOR_SLOTS, 'Slot');
    const weeks = intIn(body.weeks, 1, M().maxWeeks, 'Weeks');
    const plan = planSponsor(s, position, weeks);
    const { discount, coupon } = couponFor(user, body.coupon, 'sponsor', plan.price);
    const price = plan.price - discount;
    const id = newId();
    const desc = `Sponsor slot #${position} for ${s.name} (${wk(weeks)})`;
    charge(user, price, 'sponsor', desc + (coupon ? ` · code ${coupon.code}` : ''), id);
    useCoupon(coupon, user);
    const booking = { id, position, serverId: s.id, userId: user.id, start: plan.start, end: plan.end, price, listPrice: plan.price, weeks, coupon: coupon?.code || null, autoRenew: !!body.autoRenew, at: Date.now() };
    D.slots.push(booking);
    db.save();
    events.emit('purchase', { userId: user.id, description: desc, amount: money(price) });
    return { ok: true, booking };
  });

  // ---------- banner ads ----------
  route('POST', '/api/market/ads', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req);
    const placement = PLACEMENTS[body.placement] ? body.placement : fail(400, 'Choose an ad placement');
    const weeks = intIn(body.weeks, 1, M().maxWeeks, 'Weeks');
    const url = link(body.url, 'Ad link') || fail(400, 'Ad link is required');
    const title = str(body.title, 80, 'Ad title');
    const plan = planAd(placement, weeks);
    const { discount, coupon } = couponFor(user, body.coupon, 'ad', plan.price);
    const price = plan.price - discount;
    if ((user.balance || 0) < price) charge(user, price); // throws the friendly "not enough credit" error
    const id = newId();
    const image = saveImage(body.imageData, 'ad-' + id);
    const desc = `Ad: ${PLACEMENTS[placement].name} (${wk(weeks)})`;
    try { charge(user, price, 'ad', desc + (coupon ? ` · code ${coupon.code}` : ''), id); } catch (err) { deleteImage(image); throw err; }
    useCoupon(coupon, user);
    const ad = {
      id, placement, userId: user.id, image, url, title, start: plan.start, end: plan.end, price, listPrice: plan.price, weeks,
      coupon: coupon?.code || null, autoRenew: !!body.autoRenew,
      status: isAdmin(user) || !M().adsNeedApproval ? 'approved' : 'pending', impressions: 0, clicks: 0, at: Date.now(),
    };
    D.ads.push(ad);
    db.save();
    events.emit('purchase', { userId: user.id, description: desc, amount: money(price) });
    return { ok: true, ad };
  });

  // ---------- bundle: sponsored slot + banner ad, at a discount ----------
  route('POST', '/api/market/bundle', async ctx => {
    const user = requireUser(ctx);
    const body = await readJson(ctx.req);
    const s = ownedServer(user, body.serverId);
    const position = intIn(body.position, 1, SPONSOR_SLOTS, 'Slot');
    const weeks = intIn(body.weeks, 1, M().maxWeeks, 'Weeks');
    const placement = body.placement === 'side' ? 'side' : 'top';
    const url = link(body.url, 'Ad link') || fail(400, 'Ad link is required');
    const title = str(body.title, 80, 'Ad title');
    const sp = planSponsor(s, position, weeks);
    const ap = planAd(placement, weeks);
    const full = sp.price + ap.price;
    const bundleOff = Math.floor(full * M().bundleDiscount / 100);
    const { discount, coupon } = couponFor(user, body.coupon, 'bundle', full - bundleOff);
    const price = full - bundleOff - discount;
    if ((user.balance || 0) < price) charge(user, price);
    const bundleId = newId();
    const adId = newId();
    const image = saveImage(body.imageData, 'ad-' + adId);
    const desc = `Bundle: sponsored slot #${position} for ${s.name} + ${PLACEMENTS[placement].name} (${wk(weeks)}, ${M().bundleDiscount}% off)`;
    try { charge(user, price, 'bundle', desc + (coupon ? ` · code ${coupon.code}` : ''), bundleId); } catch (err) { deleteImage(image); throw err; }
    useCoupon(coupon, user);
    const slotPrice = Math.round(price * sp.price / full);
    const now = Date.now();
    const booking = { id: newId(), position, serverId: s.id, userId: user.id, start: sp.start, end: sp.end, price: slotPrice, weeks, bundleId, autoRenew: !!body.autoRenew, at: now };
    const ad = { id: adId, placement, userId: user.id, image, url, title, start: ap.start, end: ap.end, price: price - slotPrice, weeks, bundleId, autoRenew: !!body.autoRenew,
      status: isAdmin(user) || !M().adsNeedApproval ? 'approved' : 'pending', impressions: 0, clicks: 0, at: now };
    D.slots.push(booking);
    D.ads.push(ad);
    db.save();
    events.emit('purchase', { userId: user.id, description: desc, amount: money(price) });
    return { ok: true, booking, ad, saved: full - price };
  });

  // ---------- auto-renew ----------
  route('PATCH', '/api/market/autorenew', async ctx => {
    const user = requireUser(ctx);
    const { kind, id, on } = await readJson(ctx.req, 2_000);
    const list = kind === 'ad' ? D.ads : kind === 'slot' ? D.slots : fail(400, 'Unknown kind');
    const item = list.find(x => x.id === id && x.userId === user.id && !x.cancelled) || fail(404, 'Not found');
    item.autoRenew = !!on;
    delete item.renewFailed;
    db.save();
    return { ok: true };
  });

  function renewDue() {
    const now = Date.now();
    const due = x => x.autoRenew && !x.renewedTo && !x.cancelled && x.end > now && x.end - now <= 2 * HOUR;
    for (const b of liveSlots().filter(due)) {
      const user = userById(b.userId), s = serverById(b.serverId);
      const weeks = b.weeks || Math.max(1, Math.round((b.end - b.start) / WEEK));
      const desc = `Sponsor slot #${b.position} for ${s?.name || 'server'} (${wk(weeks)})`;
      const stop = reason => { b.autoRenew = false; b.renewFailed = reason; events.emit('renewal', { userId: b.userId, ok: false, description: desc, reason }); };
      if (!user || !s || !isVisible(s)) { stop('the server is not listed'); continue; }
      if (lastEnd(liveSlots().filter(x => x.position === b.position)) !== b.end) { stop('the slot is already booked after yours'); continue; }
      const price = M().sponsorPrices[b.position - 1] * weeks;
      if ((user.balance || 0) < price) { stop(`not enough wallet credit (needs ${money(price)})`); continue; }
      const id = newId();
      ledger(user, -price, 'sponsor', `Auto-renewed: ${desc}`, id);
      D.slots.push({ id, position: b.position, serverId: b.serverId, userId: b.userId, start: b.end, end: b.end + weeks * WEEK, price, weeks, autoRenew: true, renewedFrom: b.id, at: now });
      b.renewedTo = id;
      events.emit('renewal', { userId: b.userId, ok: true, description: desc });
    }
    for (const ad of D.ads.filter(x => x.status === 'approved' && due(x))) {
      const user = userById(ad.userId);
      const weeks = ad.weeks || Math.max(1, Math.round((ad.end - ad.start) / WEEK));
      const desc = `${PLACEMENTS[ad.placement].name} ad (${wk(weeks)})`;
      const stop = reason => { ad.autoRenew = false; ad.renewFailed = reason; events.emit('renewal', { userId: ad.userId, ok: false, description: desc, reason }); };
      if (!user) { stop('account not found'); continue; }
      if (lastEnd(liveAds(ad.placement)) !== ad.end) { stop('the placement is already booked after yours'); continue; }
      const price = M().adPrices[ad.placement] * weeks;
      if ((user.balance || 0) < price) { stop(`not enough wallet credit (needs ${money(price)})`); continue; }
      const id = newId();
      ledger(user, -price, 'ad', `Auto-renewed: ${desc}`, id);
      D.ads.push({ ...ad, id, start: ad.end, end: ad.end + weeks * WEEK, price, weeks, renewedFrom: ad.id, renewedTo: undefined, impressions: 0, clicks: 0, refunded: 0, at: now, bundleId: undefined, coupon: null });
      ad.renewedTo = id;
      events.emit('renewal', { userId: ad.userId, ok: true, description: desc });
    }
    db.save();
  }
  setInterval(renewDue, 10 * 60 * 1000).unref();
  setTimeout(renewDue, 5_000).unref();

  // ---------- admin: discount codes ----------
  route('GET', '/api/admin/coupons', ctx => {
    requireAdmin(ctx);
    return { coupons: [...D.coupons].sort((p, q) => q.at - p.at), products: PRODUCTS };
  });
  route('POST', '/api/admin/coupons', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 10_000);
    const code = String(b.code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) fail(400, 'Code must be 3–30 letters, numbers, - or _');
    if (D.coupons.some(x => x.code === code)) fail(400, 'That code already exists');
    const kind = b.kind === 'fixed' ? 'fixed' : 'percent';
    const value = kind === 'percent' ? intIn(b.value, 1, 100, 'Percent') : cents(b.value, 'Amount off', 1);
    const products = Array.isArray(b.products) ? b.products.filter(p => PRODUCTS.includes(p)) : [];
    const maxUses = b.maxUses ? intIn(b.maxUses, 1, 1_000_000, 'Max uses') : null;
    const expiresAt = b.expiresAt ? Number(b.expiresAt) : null;
    if (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt < Date.now())) fail(400, 'Expiry must be in the future');
    const minSpend = b.minSpend ? cents(b.minSpend, 'Minimum spend', 0) : 0;
    const cp = { id: newId(), code, kind, value, products, maxUses, expiresAt, minSpend, uses: 0, usedBy: [], active: true, by: ctx.user.username, at: Date.now() };
    D.coupons.push(cp);
    db.save();
    return { coupon: cp };
  });
  route('PATCH', '/api/admin/coupons/:id', async ctx => {
    requireAdmin(ctx);
    const cp = D.coupons.find(x => x.id === ctx.params.id) || fail(404, 'Code not found');
    const b = await readJson(ctx.req, 2_000);
    if (typeof b.active === 'boolean') cp.active = b.active;
    db.save();
    return { coupon: cp };
  });
  route('DELETE', '/api/admin/coupons/:id', ctx => {
    requireAdmin(ctx);
    D.coupons = D.coupons.filter(x => x.id !== ctx.params.id);
    db.save();
    return { ok: true };
  });

  // Ad click tracking (handled as a page route in server.js)
  function adClick(id) {
    const ad = D.ads.find(a => a.id === id && a.status === 'approved');
    if (!ad) return null;
    ad.clicks = (ad.clicks || 0) + 1;
    db.save();
    return ad.url;
  }

  // ----- admin -----
  route('GET', '/api/admin/market', ctx => {
    requireAdmin(ctx);
    const now = Date.now();
    const monthStart = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1);
    const nameOf = id => userById(id)?.username || '(deleted)';
    return {
      settings: M(),
      payments: self.paymentInfo ? self.paymentInfo() : { methods: [] },
      revenue: { month: revenue(monthStart), total: revenue(0) },
      credits: D.users.reduce((n, u) => n + (u.balance || 0), 0),
      ads: D.ads.filter(a => !a.cancelled && a.end > now - 7 * DAY).sort((p, q) => (p.status === 'pending' ? -1 : 0) - (q.status === 'pending' ? -1 : 0) || p.start - q.start)
        .map(a => ({ ...a, username: nameOf(a.userId) })),
      slots: liveSlots().filter(b => b.end > now).sort((p, q) => p.position - q.position || p.start - q.start)
        .map(b => ({ ...b, serverName: serverName(b.serverId), username: nameOf(b.userId) })),
      gold: [
        ...D.auctions.filter(r => r.status === 'settled' && r.periodEnd > now)
          .flatMap(r => r.winners.filter(w => !w.revoked).map(w => ({ ...w, kind: 'gold', serverName: serverName(w.serverId), username: nameOf(w.userId), start: r.periodStart, end: r.periodEnd }))),
        ...D.goldGrants.filter(g => !g.revoked && g.end > now)
          .map(g => ({ ...g, kind: 'grant', amount: 0, serverName: serverName(g.serverId), username: nameOf(serverById(g.serverId)?.ownerId) })),
      ].sort((p, q) => p.start - q.start || p.position - q.position),
      auction: (() => {
        const a = openRound();
        return {
          id: a.id, periodStart: a.periodStart, periodEnd: a.periodEnd, endsAt: a.endsAt, minToWin: minToWin(a),
          held: a.bids.reduce((n, b) => n + b.amount, 0),
          bids: rankedBids(a).map((b, i) => ({ id: b.id, rank: i + 1, serverName: serverName(b.serverId), username: nameOf(b.userId), amount: b.amount, at: b.at, winning: i < GOLD_SLOTS })),
        };
      })(),
      pastAuctions: D.auctions.filter(r => r.status !== 'open').sort((p, q) => (q.settledAt || 0) - (p.settledAt || 0)).slice(0, 6).map(r => ({
        id: r.id, status: r.status, periodStart: r.periodStart, periodEnd: r.periodEnd, settledAt: r.settledAt, closedBy: r.closedBy || null, bids: r.bids.length + (r.removedBids || []).length,
        winners: r.winners.map(w => ({ position: w.position, serverName: serverName(w.serverId), amount: w.amount, revoked: !!w.revoked })),
        refunded: [...r.bids, ...(r.removedBids || [])].reduce((n, b) => n + (b.refunded || 0), 0),
      })),
      servers: D.servers.filter(isVisible).map(s => ({ id: s.id, name: s.name, owner: nameOf(s.ownerId) })).sort((p, q) => p.name.localeCompare(q.name)),
      highlights: D.highlights.filter(h => !h.cancelled && h.end > now).sort((p, q) => p.end - q.end).map(h => ({ ...h, serverName: serverName(h.serverId), username: nameOf(h.userId) })),
    };
  });

  route('PUT', '/api/admin/market/settings', async ctx => {
    requireAdmin(ctx);
    const b = await readJson(ctx.req, 20_000);
    const m = M();
    if (/^[A-Z]{3}$/.test(b.currency || '')) m.currency = b.currency;
    if (b.goldPeriod === 'week' || b.goldPeriod === 'month') m.goldPeriod = b.goldPeriod;
    m.goldCloseHours = intIn(b.goldCloseHours, 1, 24 * 14, 'Auction close hours');
    m.goldMinBid = cents(b.goldMinBid, 'Minimum bid', 1);
    m.goldIncrement = cents(b.goldIncrement, 'Bid increment', 1);
    if (!Array.isArray(b.sponsorPrices) || b.sponsorPrices.length !== SPONSOR_SLOTS) fail(400, 'Give a price for each sponsor slot');
    m.sponsorPrices = b.sponsorPrices.map((p, i) => cents(p, `Sponsor slot #${i + 1} price`, 1));
    m.adPrices = { top: cents(b.adPrices?.top, 'Top banner price', 1), side: cents(b.adPrices?.side, 'Sidebar ad price', 1) };
    m.maxWeeks = intIn(b.maxWeeks, 1, 52, 'Max weeks');
    m.adsNeedApproval = !!b.adsNeedApproval;
    if (b.bundleDiscount !== undefined) m.bundleDiscount = intIn(b.bundleDiscount, 0, 90, 'Bundle discount %');
    if (b.highlightPrice !== undefined) {
      m.highlightEnabled = !!b.highlightEnabled;
      m.highlightPrice = cents(b.highlightPrice, 'Gold highlight price', 0);
      m.highlightWindowDays = intIn(b.highlightWindowDays, 1, 3650, 'New-account window (days)');
      m.highlightDays = intIn(b.highlightDays, 1, 365, 'Highlight length (days)');
    }
    db.save();
    return { settings: m };
  });

  route('PATCH', '/api/admin/ads/:id', async ctx => {
    requireAdmin(ctx);
    const ad = D.ads.find(a => a.id === ctx.params.id) || fail(404, 'Ad not found');
    const { status } = await readJson(ctx.req, 10_000);
    if (status === 'approved') ad.status = 'approved';
    else if (status === 'rejected' && ad.status !== 'rejected') {
      ad.status = 'rejected';
      refund(ad, ad.price - (ad.refunded || 0), 'Refund: ad was not approved');
    } else fail(400, 'Unknown status');
    db.save();
    return { ok: true };
  });

  // Cancel a purchase and refund the unused part
  route('POST', '/api/admin/market/cancel', async ctx => {
    requireAdmin(ctx);
    const { kind, id } = await readJson(ctx.req, 10_000);
    let refunded = 0;
    if (kind === 'slot') {
      const b = D.slots.find(s => s.id === id && !s.cancelled) || fail(404, 'Booking not found');
      b.cancelled = true;
      refunded = refund(b, unused(b.price, b.start, b.end), 'Refund: sponsor slot cancelled by admin');
    } else if (kind === 'ad') {
      const a = D.ads.find(s => s.id === id && !s.cancelled) || fail(404, 'Ad not found');
      a.cancelled = true;
      if (a.status !== 'rejected') refunded = refund(a, unused(a.price - (a.refunded || 0), a.start, a.end), 'Refund: ad cancelled by admin');
    } else if (kind === 'highlight') {
      const h = D.highlights.find(x => x.id === id && !x.cancelled) || fail(404, 'Highlight not found');
      h.cancelled = true; // also frees the account to buy again if still eligible
      refunded = refund(h, unused(h.price - (h.refunded || 0), h.start, h.end), 'Refund: gold highlight cancelled by admin');
    } else if (kind === 'grant') {
      const g = D.goldGrants.find(x => x.id === id && !x.revoked) || fail(404, 'Grant not found');
      g.revoked = true;
    } else if (kind === 'gold') {
      for (const r of D.auctions) {
        const w = r.winners.find(x => x.id === id && !x.revoked);
        if (w) { w.revoked = true; refunded = refund(w, unused(w.amount, r.periodStart, r.periodEnd), 'Refund: gold slot revoked by admin'); }
      }
    } else fail(400, 'Unknown kind');
    db.save();
    return { ok: true, refunded };
  });

  // ----- admin: auction controls -----
  route('POST', '/api/admin/market/auction/close', ctx => {
    requireAdmin(ctx);
    const a = openRound();
    const result = settle(a, ctx.user.username);
    ensureRounds(); // opens the next auction
    return { ok: true, winners: result.winners.length, refunded: result.refunded, refunds: result.refunds };
  });

  route('POST', '/api/admin/market/auction/cancel', ctx => {
    requireAdmin(ctx);
    const a = openRound();
    let refunded = 0;
    for (const b of a.bids) refunded += refund(b, b.amount - (b.refunded || 0), 'Refund: gold auction cancelled by admin');
    a.status = 'cancelled';
    a.settledAt = Date.now();
    a.closedBy = ctx.user.username;
    db.save();
    ensureRounds(); // starts a fresh auction
    return { ok: true, refunded, refunds: a.bids.length };
  });

  route('PATCH', '/api/admin/market/auction', async ctx => {
    requireAdmin(ctx);
    const a = openRound();
    const { endsAt } = await readJson(ctx.req, 10_000);
    const t = Number(endsAt);
    if (!Number.isFinite(t) || t < Date.now() + 60_000) fail(400, 'Pick a closing time at least a minute from now');
    if (t > a.periodStart) fail(400, `The auction must close before its slots start (${new Date(a.periodStart).toUTCString()})`);
    a.endsAt = t;
    db.save();
    return { ok: true, endsAt: a.endsAt };
  });

  route('POST', '/api/admin/market/auction/bids/:id/remove', ctx => {
    requireAdmin(ctx);
    const a = openRound();
    const b = a.bids.find(x => x.id === ctx.params.id) || fail(404, 'Bid not found');
    const refunded = refund(b, b.amount - (b.refunded || 0), `Refund: gold auction bid removed by admin (${serverName(b.serverId)})`);
    a.bids = a.bids.filter(x => x !== b);
    (a.removedBids ??= []).push({ ...b, removedBy: ctx.user.username });
    db.save();
    return { ok: true, refunded };
  });

  // ----- admin: free/manual promotions -----
  function grantTimes(body, defaultStart) {
    const days = intIn(body.days, 1, 365, 'Days');
    const start = body.start === 'next' ? defaultStart : Date.now();
    return { start, end: start + days * DAY, days };
  }

  route('POST', '/api/admin/market/grant-gold', async ctx => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req, 10_000);
    const s = serverById(body.serverId) || fail(404, 'Server not found');
    if (!isVisible(s)) fail(400, 'That server is not approved/listed, so it would not be shown');
    const position = intIn(body.position, 1, GOLD_SLOTS, 'Gold slot');
    const { start, end, days } = grantTimes(body, Date.now());
    const taken = goldTaken(position, start, end);
    if (taken) fail(400, `Gold slot #${position} is held by ${taken.name} until ${new Date(taken.until).toUTCString()}. Pick another slot or a shorter time.`);
    if (activeGold(start).some(g => g.serverId === s.id)) fail(400, 'This server already has a gold slot right now');
    const g = { id: newId(), position, serverId: s.id, start, end, days, by: ctx.user.username, at: Date.now() };
    D.goldGrants.push(g);
    db.save();
    return { ok: true, grant: g };
  });

  route('POST', '/api/admin/market/grant-sponsor', async ctx => {
    requireAdmin(ctx);
    const body = await readJson(ctx.req, 10_000);
    const s = serverById(body.serverId) || fail(404, 'Server not found');
    if (!isVisible(s)) fail(400, 'That server is not approved/listed, so it would not be shown');
    const position = intIn(body.position, 1, SPONSOR_SLOTS, 'Sponsor slot');
    const { start, end, days } = grantTimes(body, Math.max(Date.now(), lastEnd(liveSlots().filter(b => b.position === position))));
    const clash = liveSlots().find(b => b.position === position && b.start < end && b.end > start);
    if (clash) fail(400, `Sponsored slot #${position} is booked by ${serverName(clash.serverId)} until ${new Date(clash.end).toUTCString()}. Choose "after current booking" or another slot.`);
    if (liveSlots().some(b => b.serverId === s.id && b.start < end && b.end > start)) fail(400, 'This server already has a sponsored slot during that time');
    const booking = { id: newId(), position, serverId: s.id, userId: s.ownerId, start, end, price: 0, manual: true, by: ctx.user.username, at: Date.now() };
    D.slots.push(booking);
    db.save();
    return { ok: true, booking };
  });

  route('POST', '/api/admin/users/:id/credit', async ctx => {
    requireAdmin(ctx);
    const u = userById(ctx.params.id) || fail(404, 'User not found');
    const body = await readJson(ctx.req, 10_000);
    // either { amount: +/-cents } to adjust, or { set: cents } to set the balance exactly
    const amount = body.set !== undefined && body.set !== null && body.set !== ''
      ? cents(body.set, 'New balance', 0) - (u.balance || 0)
      : cents(body.amount, 'Amount', -10_000_000);
    if (!amount) fail(400, body.set !== undefined ? 'The balance is already that amount' : 'Amount cannot be zero');
    if ((u.balance || 0) + amount < 0) fail(400, `That would make the balance negative (current: ${money(u.balance || 0)})`);
    const note = str(body.note, 120, 'Note') || (body.set !== undefined ? `Balance set to ${money((u.balance || 0) + amount)}` : amount > 0 ? 'Credit added' : 'Credit removed');
    ledger(u, amount, 'admin', `${note} (by ${ctx.user.username})`);
    return { balance: u.balance };
  });

  // Net sale amounts with timestamps, for admin charts
  function salesItems() {
    const out = [];
    for (const b of D.slots) out.push({ at: b.at, amount: b.price - (b.refunded || 0) });
    for (const a of D.ads) out.push({ at: a.at, amount: a.price - (a.refunded || 0) });
    for (const h of D.highlights) out.push({ at: h.at, amount: h.price - (h.refunded || 0) });
    for (const r of D.auctions) for (const w of r.winners) out.push({ at: w.at, amount: w.amount - (w.refunded || 0) });
    return out;
  }

  // Settle auctions on time even with no traffic
  setInterval(ensureRounds, 60_000).unref();
  ensureRounds();

  const self = { promoFor, activeGold, activeSponsors, releaseServer, releaseUser, adClick, ensureRounds, PLACEMENTS, ledger, money, revenue, salesItems, paymentInfo: null };
  return self;
};
