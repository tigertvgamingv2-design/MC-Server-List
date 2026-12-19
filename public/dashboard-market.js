// Dashboard views for paid promotions: Promote, Wallet, and admin Sales & ads.
// Shares globals (view, me, api, show, handleError…) with dashboard.js.

const WEEK_MS = 7 * 24 * 3600 * 1000;
const PLACEMENT_RATIO = { top: '728 / 90', side: '300 / 250' };

function statusChip(start, end, cancelled) {
  const now = Date.now();
  if (cancelled) return '<span class="chip chip-static chip-red">Cancelled</span>';
  if (now < start) return '<span class="chip chip-static">Upcoming</span>';
  if (now < end) return '<span class="chip chip-static chip-gold">Live</span>';
  return '<span class="chip chip-static" style="opacity:.6">Ended</span>';
}

function walletPill(mine) {
  return `<div class="wallet-pill"><i data-icon="gem"></i> Wallet <strong>${money(mine.balance)}</strong>
    ${mine.held ? `<span class="muted">+ ${money(mine.held)} in bids</span>` : ''}
    <a class="btn btn-sm btn-primary" href="#wallet">Top up</a></div>`;
}

// ---------- Promote ----------
async function promote() {
  const [m, mine, my] = await Promise.all([api('/api/market'), api('/api/market/mine'), api('/api/my/servers')]);
  const servers = my.servers.filter(s => s.approved);
  const myIds = new Set(my.servers.map(s => s.id));
  const a = m.gold.auction;
  const opts = servers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
  const weekOpts = Array.from({ length: m.maxWeeks }, (_, i) => `<option value="${i + 1}">${i + 1} week${i ? 's' : ''}</option>`).join('');
  const needServer = `<div class="msg info show">You need an approved server listed to buy gold or sponsored slots. <a href="#add">Add a server</a>.</div>`;

  view.innerHTML = `
    <div class="dash-head"><h1>Promote</h1>${walletPill(mine)}</div>
    ${highlightPanel(mine.highlight, servers)}

    <section class="panel form-section gold-panel">
      <h2 class="panel-title"><i data-icon="star"></i>Gold auction · slots #1–3</h2>
      <div class="auction-meta">
        <div class="stat"><span>Slots run</span><strong class="stat-text">${fmtDate(a.periodStart)} – ${fmtDate(a.periodEnd - 1)}</strong></div>
        <div class="stat"><span>Closes in</span><strong data-countdown="${a.endsAt}">${countdown(a.endsAt)}</strong></div>
        <div class="stat"><span>Bid to win a slot</span><strong>${money(a.minToWin)}</strong></div>
      </div>
      <div class="table-wrap" style="margin-bottom:14px"><table>
        <thead><tr><th>#</th><th>Server</th><th>Bid</th><th>Status</th></tr></thead>
        <tbody>${a.bids.length ? a.bids.map(b => `<tr class="${b.winning ? 'winning' : ''}">
          <td class="mono">${b.rank}</td>
          <td>${esc(b.serverName)} ${myIds.has(b.serverId) ? '<span class="chip chip-static">You</span>' : ''}</td>
          <td><strong>${money(b.amount)}</strong></td>
          <td>${b.winning ? `<span class="chip chip-static chip-gold">Winning #${b.rank}</span>` : `<span class="muted">Outbid${myIds.has(b.serverId) ? ': raise your bid' : ''}</span>`}</td>
        </tr>`).join('') : `<tr><td colspan="4" class="muted" style="text-align:center;padding:18px">No bids yet. Be first!</td></tr>`}</tbody>
      </table></div>
      ${servers.length ? `<form class="buy-row" id="bid-form">
        <div class="field"><label for="bid-server">Server</label><select id="bid-server">${opts}</select></div>
        <div class="field"><label for="bid-amount">Your bid (${CURRENCY})</label><input id="bid-amount" inputmode="decimal" required></div>
        <button class="btn btn-gold" type="submit">Place bid</button>
      </form>
      <p class="hint" id="bid-hint"></p>` : needServer}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="gem"></i>Sponsored slots · #1–5</h2>
      <div class="table-wrap" style="margin-bottom:14px"><table>
        <thead><tr><th>Slot</th><th>Price / week</th><th>Now showing</th><th>Next available</th></tr></thead>
        <tbody>${m.sponsor.map(s => `<tr>
          <td><span class="chip chip-static chip-ench">#${s.position}</span></td>
          <td>${money(s.price)}</td>
          <td>${s.current ? `${esc(s.current.serverName)} <span class="muted">until ${fmtDate(s.current.until)}</span>` : '<span style="color:var(--green-hi)">Available</span>'}</td>
          <td>${s.nextFree <= Date.now() + 60_000 ? '<strong style="color:var(--green-hi)">Now</strong>' : fmtDateTime(s.nextFree)}</td>
        </tr>`).join('')}</tbody>
      </table></div>
      ${servers.length ? `<form class="buy-row" id="sponsor-form">
        <div class="field"><label for="sp-server">Server</label><select id="sp-server">${opts}</select></div>
        <div class="field"><label for="sp-slot">Slot</label><select id="sp-slot">${m.sponsor.map(s => `<option value="${s.position}">#${s.position} · ${money(s.price)}/wk</option>`).join('')}</select></div>
        <div class="field"><label for="sp-weeks">Length</label><select id="sp-weeks">${weekOpts}</select></div>
        <button class="btn btn-primary" type="submit">Book slot</button>
      </form>
      <p class="hint" id="sp-summary"></p>` : needServer}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="grass-side"></i>Banner ads</h2>
      <form class="stack" id="ad-form">
        <div class="form-grid">
          <div class="field"><label for="ad-place">Placement</label><select id="ad-place">${m.ads.map(p => `<option value="${p.key}">${esc(p.name)} (${p.size}) · ${money(p.price)}/wk</option>`).join('')}</select></div>
          <div class="field"><label for="ad-weeks">Length</label><select id="ad-weeks">${weekOpts}</select></div>
          <div class="field full">
            <label>Ad image</label>
            <div class="ad-preview" id="ad-preview"><span>Upload your image</span></div>
            <div class="banner-picker"><div class="row">
              <label class="btn btn-sm" for="ad-file">Upload image</label>
              <input id="ad-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp">
              <small class="hint" id="ad-size-hint"></small>
            </div></div>
          </div>
          <div class="field"><label for="ad-url">Link (where clicks go) *</label><input id="ad-url" type="url" placeholder="https://" required></div>
          <div class="field"><label for="ad-title">Title / alt text</label><input id="ad-title" maxlength="80" placeholder="Join Emerald Valley today!"></div>
        </div>
        <p class="hint" id="ad-summary" style="margin:0"></p>
        <div><button class="btn btn-primary" type="submit">Buy ad</button></div>
      </form>
    </section>

    <section class="panel form-section">
      <h2 class="panel-title">My promotions</h2>
      ${myPromotions(mine)}
    </section>`;

  const $ = id => document.getElementById(id);
  const refreshPage = () => show();

  // new-member gold highlight
  $('hl-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('hl-server').selectedOptions[0].text;
    if (!confirm(`Highlight ${name} in gold for ${mine.highlight.days} days for ${money(mine.highlight.price)}?\n\nEach account can only do this once.`)) return;
    try {
      await api('/api/market/highlight', { method: 'POST', body: { serverId: $('hl-server').value } });
      toast('Gold highlight active!', `${name} now stands out in the list`);
      refreshPage();
    } catch (err) { buyError(err); }
  });

  // gold bid
  if ($('bid-form')) {
    const suggest = () => {
      const mineBid = mine.bids.find(b => b.serverId === $('bid-server').value);
      const min = mineBid ? Math.max(mineBid.amount + m.gold.increment, a.minToWin) : a.minToWin;
      $('bid-amount').value = (min / 100).toFixed(2);
      $('bid-hint').innerHTML = mineBid
        ? `Your current bid: <strong>${money(mineBid.amount)}</strong> (rank #${mineBid.rank}). Raising it only charges the difference.`
        : `Your wallet is charged the bid now. If you don't finish in the top 3, it's refunded when the auction closes.`;
    };
    $('bid-server').addEventListener('change', suggest);
    suggest();
    $('bid-form').addEventListener('submit', async e => {
      e.preventDefault();
      const amount = toCents($('bid-amount').value);
      if (!confirm(`Bid ${money(amount)} for ${$('bid-server').selectedOptions[0].text}?`)) return;
      try {
        const r = await api('/api/market/gold/bid', { method: 'POST', body: { serverId: $('bid-server').value, amount } });
        toast('Bid placed!', r.rank <= 3 ? `You're winning gold #${r.rank}` : `You're #${r.rank}, so raise to win a slot`, '/img/star.png');
        refreshPage();
      } catch (err) { buyError(err); }
    });
  }

  // sponsor
  if ($('sponsor-form')) {
    const summary = () => {
      const slot = m.sponsor[$('sp-slot').value - 1];
      const weeks = +$('sp-weeks').value;
      const start = Math.max(Date.now(), slot.nextFree);
      $('sp-summary').innerHTML = `Total <strong>${money(slot.price * weeks)}</strong> · runs ${start <= Date.now() + 60_000 ? 'from now' : 'from ' + fmtDateTime(start)} until ${fmtDateTime(start + weeks * WEEK_MS)}`;
    };
    ['sp-slot', 'sp-weeks'].forEach(id => $(id).addEventListener('change', summary));
    summary();
    $('sponsor-form').addEventListener('submit', async e => {
      e.preventDefault();
      const slot = m.sponsor[$('sp-slot').value - 1];
      const weeks = +$('sp-weeks').value;
      if (!confirm(`Book sponsored slot #${slot.position} for ${weeks} week(s) for ${money(slot.price * weeks)}?`)) return;
      try {
        await api('/api/market/sponsor', { method: 'POST', body: { serverId: $('sp-server').value, position: slot.position, weeks } });
        toast('Slot booked!', `Sponsored slot #${slot.position}`, '/img/gem.png');
        refreshPage();
      } catch (err) { buyError(err); }
    });
  }

  // ads
  let adImage = null;
  const adSummary = () => {
    const p = m.ads.find(x => x.key === $('ad-place').value);
    const weeks = +$('ad-weeks').value;
    const start = Math.max(Date.now(), p.nextFree);
    $('ad-preview').style.aspectRatio = PLACEMENT_RATIO[p.key];
    $('ad-preview').style.maxWidth = p.key === 'top' ? '728px' : '300px';
    $('ad-size-hint').textContent = `Best size: ${p.size} px. PNG, JPG, GIF or WEBP, max 2 MB.`;
    $('ad-summary').innerHTML = `Total <strong>${money(p.price * weeks)}</strong> · runs ${start <= Date.now() + 60_000 ? 'from now' : 'from ' + fmtDateTime(start)} until ${fmtDateTime(start + weeks * WEEK_MS)}${me.role !== 'admin' ? ' · Ads are reviewed before they go live. If rejected, you get a full refund.' : ''}`;
  };
  ['ad-place', 'ad-weeks'].forEach(id => $(id).addEventListener('change', adSummary));
  adSummary();
  $('ad-file').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('Image too big', 'Max 2 MB', '/img/heart-empty.png'); e.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => { adImage = reader.result; $('ad-preview').innerHTML = `<img src="${adImage}" alt="Ad preview">`; };
    reader.readAsDataURL(file);
  });
  $('ad-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (!adImage) { toast('Add an image first', '', '/img/heart-empty.png'); return; }
    const p = m.ads.find(x => x.key === $('ad-place').value);
    const weeks = +$('ad-weeks').value;
    if (!confirm(`Buy the ${p.name} for ${weeks} week(s) for ${money(p.price * weeks)}?`)) return;
    try {
      const r = await api('/api/market/ads', { method: 'POST', body: { placement: p.key, weeks, imageData: adImage, url: $('ad-url').value, title: $('ad-title').value } });
      toast('Ad purchased!', r.ad.status === 'pending' ? 'Waiting for admin review' : 'Your ad is scheduled', '/img/grass-side.png');
      refreshPage();
    } catch (err) { buyError(err); }
  });
}

// "New member offer" panel. Shown while the account can buy it, or while their highlight runs.
function highlightPanel(h, servers) {
  if (!h) return '';
  if (h.reason === 'used' && h.current) {
    return `<section class="panel form-section offer-panel">
      <h2 class="panel-title"><i data-icon="star"></i>Gold highlight ${h.current.active ? '<span class="offer-badge">ACTIVE</span>' : ''}</h2>
      <p style="margin:0">${h.current.active
        ? `<strong>${esc(h.current.serverName)}</strong> is highlighted in gold until <strong>${fmtDate(h.current.end)}</strong> (<span data-countdown="${h.current.end}">${countdown(h.current.end)}</span> left).`
        : `You used your new-member highlight on <strong>${esc(h.current.serverName)}</strong> (ended ${fmtDate(h.current.end)}).`}</p>
    </section>`;
  }
  if (!h.eligible) return '';
  return `<section class="panel form-section offer-panel">
    <h2 class="panel-title"><i data-icon="star"></i>New member offer: gold highlight <span class="offer-badge">${Math.max(1, Math.ceil((h.windowEndsAt - Date.now()) / 86400000))} DAYS LEFT</span></h2>
    <p style="margin-top:0">Make one of your servers glow <strong>gold</strong> in the server list for <strong>${h.days} days</strong>. It keeps its normal rank but stands out with a gold frame and a ★ Highlighted badge.
      Only for accounts in their first ${h.windowDays} days, and <strong>one server per account</strong>.</p>
    ${servers.length ? `<form class="buy-row" id="hl-form">
      <div class="field"><label for="hl-server">Server</label><select id="hl-server">${servers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></div>
      <button class="btn btn-gold btn-lg" type="submit">Highlight for ${money(h.price)}</button>
    </form>
    <p class="hint">Offer ends ${fmtDateTime(h.windowEndsAt)}.</p>`
    : '<div class="msg info show">Add a server and get it approved to use your new-member highlight. <a href="#add">Add a server</a></div>'}
  </section>`;
}

function buyError(err) {
  if (err.status === 401) return handleError(err);
  if (err.data?.needTopup) {
    if (confirm(`${err.message}\n\nGo to your wallet now?`)) location.hash = '#wallet';
    return;
  }
  toast('Purchase failed', err.message, '/img/heart-empty.png');
}

function myPromotions(mine) {
  const rows = [];
  for (const b of mine.bids) rows.push(`<tr><td><span class="chip chip-static chip-gold">Gold bid</span></td><td>${esc(b.serverName)}</td><td>Rank #${b.rank} ${b.rank <= 3 ? '(winning)' : '(outbid)'}</td><td>${money(b.amount)}</td><td>${b.rank <= 3 ? '<span class="chip chip-static chip-gold">Winning</span>' : '<span class="chip chip-static chip-red">Outbid</span>'}</td></tr>`);
  for (const g of mine.gold) rows.push(`<tr><td><span class="chip chip-static chip-gold">★ Gold #${g.position}</span></td><td>${esc(g.serverName)}</td><td>${fmtDate(g.start)} – ${fmtDate(g.end - 1)}</td><td>${money(g.amount)}</td><td>${statusChip(g.start, g.end)}</td></tr>`);
  for (const s of mine.slots) rows.push(`<tr><td><span class="chip chip-static chip-ench">Sponsored #${s.position}</span></td><td>${esc(s.serverName)}</td><td>${fmtDateTime(s.start)} – ${fmtDateTime(s.end)}</td><td>${money(s.price)}</td><td>${statusChip(s.start, s.end, s.cancelled)}</td></tr>`);
  const ads = mine.ads.map(ad => `<tr>
    <td><div class="thumb" style="width:110px;aspect-ratio:${PLACEMENT_RATIO[ad.placement]}"><img src="${esc(ad.image)}" alt=""></div></td>
    <td>${ad.placement === 'top' ? 'Top banner' : 'Sidebar'}<div class="muted" style="font-size:12px;max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(ad.url)}</div></td>
    <td>${fmtDateTime(ad.start)} – ${fmtDateTime(ad.end)}</td>
    <td>${fmt(ad.impressions)} views · ${fmt(ad.clicks)} clicks${ad.impressions ? ` · ${((ad.clicks / ad.impressions) * 100).toFixed(1)}% CTR` : ''}</td>
    <td>${ad.status === 'pending' ? '<span class="chip chip-static">In review</span>' : ad.status === 'rejected' ? '<span class="chip chip-static chip-red">Rejected (refunded)</span>' : statusChip(ad.start, ad.end, ad.cancelled)}</td>
  </tr>`);
  if (!rows.length && !ads.length) return '<p class="muted" style="margin:0">You have no promotions yet.</p>';
  return `${rows.length ? `<div class="table-wrap" style="margin-bottom:14px"><table>
      <thead><tr><th>Type</th><th>Server</th><th>When</th><th>Paid</th><th>Status</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>` : ''}
    ${ads.length ? `<div class="table-wrap"><table><thead><tr><th>Ad</th><th>Placement</th><th>When</th><th>Stats</th><th>Status</th></tr></thead><tbody>${ads.join('')}</tbody></table></div>` : ''}`;
}

// ---------- Wallet ----------
const METHOD_INFO = {
  stripe: { label: 'Pay with card', sub: 'Visa, Mastercard, Apple Pay, Google Pay · via Stripe', cls: 'btn-primary' },
  tebex: { label: 'Pay with Tebex', sub: 'PayPal, cards and local methods · via Tebex', cls: 'btn-gold' },
  manual: { label: 'Manual payment', sub: 'PayPal / bank transfer, approved by an admin', cls: '' },
};
const PAY_STATUS = {
  pending: '<span class="chip chip-static">Pending</span>', paid: '<span class="chip chip-static chip-gold">Paid</span>',
  declined: '<span class="chip chip-static chip-red">Declined</span>', reversed: '<span class="chip chip-static chip-red">Reversed</span>',
};

async function wallet() {
  const [mine, m] = await Promise.all([api('/api/market/mine'), api('/api/market')]);
  const pay = m.payments || { methods: [] };
  let amount = pay.presets?.[1] ?? pay.presets?.[0] ?? 1000;

  view.innerHTML = `
    <div class="dash-head"><h1>Wallet</h1><a class="btn btn-gold" href="#promote">★ Promote a server</a></div>
    <div class="stats">
      <div class="stat"><span>Available credit</span><strong>${money(mine.balance)}</strong></div>
      <div class="stat"><span>Held in gold bids</span><strong>${money(mine.held)}</strong></div>
    </div>
    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="gem"></i>Add credit</h2>
      ${pay.methods.length ? `
        <div class="label" style="margin-bottom:8px">1. Choose an amount</div>
        <div class="preset-row" id="presets">${pay.presets.map(p => `<button type="button" class="btn" data-amount="${p}">${money(p)}</button>`).join('')}
          <input id="custom-amount" inputmode="decimal" placeholder="Other amount" style="width:150px" aria-label="Custom amount"></div>
        <p class="hint">Between ${money(pay.min)} and ${money(pay.max)}.</p>
        <div class="label" style="margin:16px 0 8px">2. Choose how to pay</div>
        <div class="pay-methods">${pay.methods.map(k => `
          <button type="button" class="pay-method" data-method="${k}">
            <span class="btn ${METHOD_INFO[k].cls}">${METHOD_INFO[k].label}</span>
            <small>${METHOD_INFO[k].sub}</small>
          </button>`).join('')}
        </div>
        <div id="manual-box" class="manual-box hidden">
          <div class="label">How to pay</div>
          <div class="manual-instructions">${esc(pay.manualInstructions)}</div>
          <form class="buy-row" id="manual-form">
            <div class="field"><label for="manual-note">Payment reference *</label><input id="manual-note" maxlength="200" placeholder="e.g. PayPal transaction ID or the email you paid from" required></div>
            <button class="btn btn-primary" type="submit">Submit for approval</button>
          </form>
          <p class="hint">An admin checks your payment and adds the credit. You'll see it in your history below.</p>
        </div>`
      : '<div class="msg info show">No payment methods are set up on this site yet. Contact the site admin to add credit to your wallet.</div>'}
    </section>
    ${mine.payments?.length ? `<section class="panel form-section">
      <h2 class="panel-title">Top-up requests</h2>
      <div class="table-wrap"><table><thead><tr><th>Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
      <tbody>${mine.payments.map(p => `<tr><td class="muted">${fmtDateTime(p.at)}</td><td>${METHOD_INFO[p.provider]?.label.replace('Pay with ', '') || esc(p.provider)}${p.note ? ` <span class="muted">· ${esc(p.note)}</span>` : ''}</td><td>${money(p.amount)}</td><td>${PAY_STATUS[p.status] || esc(p.status)}</td></tr>`).join('')}</tbody></table></div>
    </section>` : ''}
    <section class="panel">
      <h2 class="panel-title">History</h2>
      ${mine.transactions.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Date</th><th>Description</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead>
        <tbody>${mine.transactions.map(t => `<tr>
          <td class="muted">${fmtDateTime(t.at)}</td>
          <td>${esc(t.note)}</td>
          <td style="text-align:right;color:${t.amount >= 0 ? 'var(--green-hi)' : '#ff8a83'}">${t.amount >= 0 ? '+' : '−'}${money(Math.abs(t.amount))}</td>
          <td style="text-align:right">${money(t.balance)}</td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No transactions yet.</p>'}
    </section>`;

  if (!pay.methods.length) return;
  const $ = id => document.getElementById(id);
  const paint = () => view.querySelectorAll('[data-amount]').forEach(b => b.classList.toggle('current', +b.dataset.amount === amount && !$('custom-amount').value));
  paint();
  view.querySelectorAll('[data-amount]').forEach(b => b.addEventListener('click', () => { amount = +b.dataset.amount; $('custom-amount').value = ''; paint(); }));
  $('custom-amount').addEventListener('input', e => { const v = toCents(e.target.value); if (v) amount = v; paint(); });

  const valid = () => {
    if (!(amount >= pay.min && amount <= pay.max)) { toast('Pick an amount', `Between ${money(pay.min)} and ${money(pay.max)}`, '/img/heart-empty.png'); return false; }
    return true;
  };
  view.querySelectorAll('[data-method]').forEach(b => b.addEventListener('click', async () => {
    const method = b.dataset.method;
    if (method === 'manual') { $('manual-box').classList.remove('hidden'); $('manual-note').focus(); return; }
    if (!valid()) return;
    b.disabled = true;
    try {
      const { url } = await api('/api/wallet/topup', { method: 'POST', body: { amount, provider: method } });
      location.href = url;
    } catch (err) { toast('Could not start payment', err.message, '/img/heart-empty.png'); b.disabled = false; }
  }));
  $('manual-form')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!valid()) return;
    try {
      await api('/api/wallet/topup', { method: 'POST', body: { amount, provider: 'manual', note: $('manual-note').value } });
      toast('Request sent', `${money(amount)} waiting for admin approval`, '/img/gem.png');
      show();
    } catch (err) { toast('Could not send request', err.message, '/img/heart-empty.png'); }
  });
}

// Returning from Stripe/Tebex checkout: /dashboard?paid=<paymentId>#wallet
(async () => {
  const pid = new URLSearchParams(location.search).get('paid');
  if (!pid) return;
  history.replaceState(null, '', location.pathname + location.hash);
  try {
    CURRENCY = (await getMeta()).currency || CURRENCY;
    const r = await api('/api/wallet/confirm', { method: 'POST', body: { payment: pid } });
    if (r.credited) toast('Payment received!', `New balance: ${money(r.balance)}`, '/img/gem.png');
    else if (r.status === 'pending') toast('Payment processing', 'Your credit appears as soon as the payment is confirmed', '/img/gem.png');
    if (location.hash === '#wallet') show();
  } catch (err) { toast('Could not check payment', err.message, '/img/heart-empty.png'); }
})();

// ---------- Admin: Sales & ads ----------
async function sales() {
  const d = await api('/api/admin/market');
  const s = d.settings;
  const cur = v => (v / 100).toFixed(2);
  view.innerHTML = `
    <div class="dash-head"><h1>Sales &amp; ads</h1><a class="btn" href="/advertise" target="_blank">View advertise page ↗</a></div>
    <div class="stats">
      <div class="stat"><span>Revenue this month</span><strong>${money(d.revenue.month)}</strong></div>
      <div class="stat"><span>Revenue all time</span><strong>${money(d.revenue.total)}</strong></div>
      <div class="stat"><span>Unspent wallet credit</span><strong>${money(d.credits)}</strong></div>
      <div class="stat"><span>Payment methods</span><strong class="stat-text" style="color:${d.payments.methods.length ? 'var(--green-hi)' : 'var(--red)'}">${d.payments.methods.length ? d.payments.methods.map(x => x[0].toUpperCase() + x.slice(1)).join(', ') : 'None set up'}</strong></div>
    </div>

    <section class="panel form-section gold-panel" id="auction-admin">
      <h2 class="panel-title"><i data-icon="crown"></i>Gold auction</h2>
      <div class="auction-meta">
        <div class="stat"><span>Slots run</span><strong class="stat-text">${fmtDate(d.auction.periodStart)} – ${fmtDate(d.auction.periodEnd - 1)}</strong></div>
        <div class="stat"><span>Closes in</span><strong data-countdown="${d.auction.endsAt}">${countdown(d.auction.endsAt)}</strong></div>
        <div class="stat"><span>Bids held</span><strong>${money(d.auction.held)}</strong><em>${d.auction.bids.length} bid${d.auction.bids.length === 1 ? '' : 's'}</em></div>
      </div>
      ${d.auction.bids.length ? `<div class="table-wrap" style="margin-bottom:14px"><table>
        <thead><tr><th>#</th><th>Server</th><th>Bidder</th><th>Bid</th><th>Status</th><th></th></tr></thead>
        <tbody>${d.auction.bids.map(b => `<tr class="${b.winning ? 'winning' : ''}">
          <td class="mono">${b.rank}</td><td>${esc(b.serverName)}</td><td>${esc(b.username)}</td><td><strong>${money(b.amount)}</strong></td>
          <td>${b.winning ? `<span class="chip chip-static chip-gold">Winning #${b.rank}</span>` : '<span class="muted">Will be refunded</span>'}</td>
          <td class="actions"><button class="btn btn-sm btn-danger" data-remove-bid="${b.id}" data-label="${esc(b.serverName)} · ${money(b.amount)}">Remove &amp; refund</button></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted">No bids yet in this auction.</p>'}
      <div class="buy-row">
        <div class="field" style="max-width:260px"><label for="a-ends">Closing time</label><input id="a-ends" type="datetime-local"></div>
        <button class="btn" id="a-save-ends">Change closing time</button>
        <button class="btn btn-gold" id="a-close">Close auction now</button>
        <button class="btn btn-danger" id="a-cancel">Cancel &amp; refund all</button>
      </div>
      <p class="hint">Closing now gives the top 3 their gold slots for the period above and refunds every other bid in full. Cancelling refunds everyone and starts a fresh auction.</p>
      ${d.pastAuctions.length ? `<details class="data-table"><summary>Past auctions</summary><table>
        <thead><tr><th>Period</th><th>Result</th><th>Winners</th><th>Refunded</th></tr></thead>
        <tbody>${d.pastAuctions.map(r => `<tr>
          <td>${fmtDate(r.periodStart)} – ${fmtDate(r.periodEnd - 1)}</td>
          <td>${r.status === 'cancelled' ? '<span class="chip chip-static chip-red">Cancelled</span>' : '<span class="chip chip-static">Closed</span>'} <span class="muted" style="font-size:12px">${r.settledAt ? fmtDateTime(r.settledAt) : ''}${r.closedBy ? ' by ' + esc(r.closedBy) : ''}</span></td>
          <td>${r.winners.length ? r.winners.map(w => `#${w.position} ${esc(w.serverName)} (${money(w.amount)})${w.revoked ? ' <span class="muted">revoked</span>' : ''}`).join('<br>') : '<span class="muted">none</span>'}</td>
          <td>${money(r.refunded)} <span class="muted">· ${r.bids} bid${r.bids === 1 ? '' : 's'}</span></td>
        </tr>`).join('')}</tbody></table></details>` : ''}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="gift"></i>Give a free promotion</h2>
      ${d.servers.length ? `<div class="form-grid">
        <form class="stack grant-box" id="grant-gold">
          <div class="label">★ Gold slot</div>
          <div class="field"><label for="gg-server">Server</label><select id="gg-server">${d.servers.map(s => `<option value="${s.id}">${esc(s.name)} (${esc(s.owner)})</option>`).join('')}</select></div>
          <div class="form-grid">
            <div class="field"><label for="gg-pos">Slot</label><select id="gg-pos"><option value="1">Gold #1</option><option value="2">Gold #2</option><option value="3">Gold #3</option></select></div>
            <div class="field"><label for="gg-days">For (days)</label><input id="gg-days" type="number" min="1" max="365" value="7"></div>
          </div>
          <button class="btn btn-gold" type="submit">Give gold slot</button>
          <small class="hint">Starts now. Positions you give away are skipped by the auction for that period.</small>
        </form>
        <form class="stack grant-box" id="grant-sponsor">
          <div class="label">Sponsored slot</div>
          <div class="field"><label for="gs-server">Server</label><select id="gs-server">${d.servers.map(s => `<option value="${s.id}">${esc(s.name)} (${esc(s.owner)})</option>`).join('')}</select></div>
          <div class="form-grid">
            <div class="field"><label for="gs-pos">Slot</label><select id="gs-pos">${[1, 2, 3, 4, 5].map(n => `<option value="${n}">Sponsored #${n}</option>`).join('')}</select></div>
            <div class="field"><label for="gs-days">For (days)</label><input id="gs-days" type="number" min="1" max="365" value="7"></div>
          </div>
          <div class="field"><label for="gs-start">Starts</label><select id="gs-start"><option value="now">Now (slot must be free)</option><option value="next">After the current booking ends</option></select></div>
          <button class="btn btn-primary" type="submit">Give sponsored slot</button>
        </form>
      </div>` : '<p class="muted" style="margin:0">No approved servers yet.</p>'}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title">Ads</h2>
      ${d.ads.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Ad</th><th>Placement / link</th><th>Buyer</th><th>When</th><th>Stats</th><th>Status</th><th></th></tr></thead>
        <tbody>${d.ads.map(ad => `<tr>
          <td><a href="${esc(ad.image)}" target="_blank"><div class="thumb" style="width:120px;aspect-ratio:${PLACEMENT_RATIO[ad.placement]}"><img src="${esc(ad.image)}" alt=""></div></a></td>
          <td>${ad.placement === 'top' ? 'Top banner' : 'Sidebar'}<div style="font-size:12px;max-width:220px;overflow:hidden;text-overflow:ellipsis"><a href="${esc(ad.url)}" target="_blank" rel="noopener nofollow">${esc(ad.url)}</a></div></td>
          <td>${esc(ad.username)}</td>
          <td class="muted" style="font-size:13px">${fmtDateTime(ad.start)}<br>→ ${fmtDateTime(ad.end)}</td>
          <td style="font-size:13px">${fmt(ad.impressions)} views<br>${fmt(ad.clicks)} clicks</td>
          <td>${ad.status === 'pending' ? '<span class="chip chip-static chip-gold">Needs review</span>' : ad.status === 'rejected' ? '<span class="chip chip-static chip-red">Rejected</span>' : statusChip(ad.start, ad.end)}</td>
          <td class="actions">${ad.status === 'pending'
            ? `<button class="btn btn-sm btn-primary" data-ad="${ad.id}" data-status="approved">Approve</button><button class="btn btn-sm btn-danger" data-ad="${ad.id}" data-status="rejected">Reject</button>`
            : ad.status === 'approved' ? `<button class="btn btn-sm btn-danger" data-cancel="ad" data-id="${ad.id}">Cancel</button>` : ''}</td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No ads booked.</p>'}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="star"></i>Gold slots</h2>
      ${d.gold.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Slot</th><th>Server</th><th>Buyer</th><th>Period</th><th>Paid</th><th></th></tr></thead>
        <tbody>${d.gold.map(g => `<tr>
          <td><span class="chip chip-static chip-gold">Gold #${g.position}</span></td><td>${esc(g.serverName)}</td><td>${esc(g.username)}${g.kind === 'grant' ? ` <span class="chip chip-static">Free · by ${esc(g.by)}</span>` : ''}</td>
          <td>${fmtDate(g.start)} – ${fmtDate(g.end - 1)} ${statusChip(g.start, g.end)}</td><td>${g.kind === 'grant' ? '<span class="muted">Free</span>' : money(g.amount)}</td>
          <td class="actions"><button class="btn btn-sm btn-danger" data-cancel="${g.kind === 'grant' ? 'grant' : 'gold'}" data-id="${g.id}">${g.kind === 'grant' ? 'Remove' : 'Revoke'}</button></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No gold winners for the current or upcoming period yet.</p>'}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="gem"></i>Sponsored bookings</h2>
      ${d.slots.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Slot</th><th>Server</th><th>Buyer</th><th>When</th><th>Paid</th><th></th></tr></thead>
        <tbody>${d.slots.map(b => `<tr>
          <td><span class="chip chip-static chip-ench">#${b.position}</span></td><td>${esc(b.serverName)}</td><td>${esc(b.username)}${b.manual ? ` <span class="chip chip-static">Free · by ${esc(b.by)}</span>` : ''}</td>
          <td>${fmtDateTime(b.start)} – ${fmtDateTime(b.end)} ${statusChip(b.start, b.end)}</td><td>${b.manual ? '<span class="muted">Free</span>' : money(b.price)}</td>
          <td class="actions"><button class="btn btn-sm btn-danger" data-cancel="slot" data-id="${b.id}">${b.manual ? 'Remove' : 'Cancel'}</button></td>
        </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">No active or upcoming bookings.</p>'}
    </section>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="star"></i>Gold highlights (new members)</h2>
      ${d.highlights.length ? `<div class="table-wrap"><table>
        <thead><tr><th>Server</th><th>Account</th><th>Runs</th><th>Paid</th><th></th></tr></thead>
        <tbody>${d.highlights.map(h => `<tr>
          <td>${esc(h.serverName)}</td><td>${esc(h.username)}</td>
          <td>${fmtDate(h.start)} – ${fmtDate(h.end)} ${statusChip(h.start, h.end)}</td><td>${money(h.price)}</td>
          <td class="actions"><button class="btn btn-sm btn-danger" data-cancel="highlight" data-id="${h.id}">Cancel</button></td>
        </tr>`).join('')}</tbody></table></div>
        <p class="hint">Cancelling refunds the unused days and lets that account buy again if it's still within its new-member window.</p>`
        : '<p class="muted" style="margin:0">No active highlights.</p>'}
    </section>

    <section class="panel">
      <h2 class="panel-title">Prices &amp; rules</h2>
      <form id="market-form" class="stack">
        <div class="form-grid">
          <div class="field"><label for="m-currency">Currency</label><input id="m-currency" maxlength="3" value="${esc(s.currency)}"><small>3-letter code, e.g. USD, EUR, GBP</small></div>
          <div class="field"><label for="m-period">Gold slot period</label><select id="m-period"><option value="month">Monthly (1st–end of month)</option><option value="week">Weekly (Monday–Sunday)</option></select></div>
          <div class="field"><label for="m-close">Auction closes (hours before period)</label><input id="m-close" type="number" min="1" value="${s.goldCloseHours}"></div>
          <div class="field"><label for="m-weeks">Max weeks per booking</label><input id="m-weeks" type="number" min="1" max="52" value="${s.maxWeeks}"></div>
          <div class="field"><label for="m-minbid">Gold starting bid</label><input id="m-minbid" inputmode="decimal" value="${cur(s.goldMinBid)}"></div>
          <div class="field"><label for="m-inc">Gold bid increment</label><input id="m-inc" inputmode="decimal" value="${cur(s.goldIncrement)}"></div>
          <div class="field full"><label>Sponsored slot prices (per week)</label>
            <div class="price-row">${s.sponsorPrices.map((p, i) => `<div><small>#${i + 1}</small><input class="m-sp" inputmode="decimal" value="${cur(p)}" aria-label="Slot ${i + 1} price"></div>`).join('')}</div></div>
          <div class="field"><label for="m-top">Top banner ad (per week)</label><input id="m-top" inputmode="decimal" value="${cur(s.adPrices.top)}"></div>
          <div class="field"><label for="m-side">Sidebar ad (per week)</label><input id="m-side" inputmode="decimal" value="${cur(s.adPrices.side)}"></div>
        </div>
        <label class="check"><input type="checkbox" id="m-approve" ${s.adsNeedApproval ? 'checked' : ''}> Ads must be approved by an admin before going live</label>
        <div class="label" style="margin-top:6px">New-member gold highlight</div>
        <div class="form-grid">
          <div class="field"><label for="m-hl-price">Price</label><input id="m-hl-price" inputmode="decimal" value="${cur(s.highlightPrice)}"></div>
          <div class="field"><label for="m-hl-days">Highlight lasts (days)</label><input id="m-hl-days" type="number" min="1" max="365" value="${s.highlightDays}"></div>
          <div class="field"><label for="m-hl-window">Available to accounts younger than (days)</label><input id="m-hl-window" type="number" min="1" value="${s.highlightWindowDays}"></div>
          <div class="field" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="m-hl-on" ${s.highlightEnabled ? 'checked' : ''}> Offer the gold highlight</label></div>
        </div>
        <small class="hint">Each account can buy it once, for one server.</small>
        <p class="hint" style="margin:0">A period change applies from the next auction. The auction that's already open keeps its dates.</p>
        <div><button class="btn btn-primary" type="submit">Save prices</button></div>
      </form>
    </section>`;

  document.getElementById('m-period').value = s.goldPeriod;

  // --- auction controls ---
  const $ = x => document.getElementById(x);
  const localInput = ts => new Date(ts - new Date(ts).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $('a-ends').value = localInput(d.auction.endsAt);
  const act = async (fn, okTitle, okSub) => {
    try { const r = await fn(); toast(okTitle, typeof okSub === 'function' ? okSub(r) : okSub || ''); show(); }
    catch (err) { toast('Could not do that', err.message, 'error'); }
  };
  $('a-save-ends').addEventListener('click', () => act(
    () => api('/api/admin/market/auction', { method: 'PATCH', body: { endsAt: new Date($('a-ends').value).getTime() } }), 'Closing time updated'));
  $('a-close').addEventListener('click', () => {
    if (!confirm('Close the gold auction now? The top 3 win their slots and every other bid is refunded.')) return;
    act(() => api('/api/admin/market/auction/close', { method: 'POST' }), 'Auction closed', r => `${r.winners} winner${r.winners === 1 ? '' : 's'} · ${money(r.refunded)} refunded to ${r.refunds} bidder${r.refunds === 1 ? '' : 's'}`);
  });
  $('a-cancel').addEventListener('click', () => {
    if (!confirm('Cancel this auction and refund EVERY bid? A new auction starts straight away.')) return;
    act(() => api('/api/admin/market/auction/cancel', { method: 'POST' }), 'Auction cancelled', r => `${money(r.refunded)} refunded`);
  });
  view.querySelectorAll('[data-remove-bid]').forEach(b => b.addEventListener('click', () => {
    if (!confirm(`Remove the bid ${b.dataset.label} and refund it?`)) return;
    act(() => api(`/api/admin/market/auction/bids/${b.dataset.removeBid}/remove`, { method: 'POST' }), 'Bid removed', r => `${money(r.refunded)} refunded`);
  }));

  // --- free promotions ---
  $('grant-gold')?.addEventListener('submit', e => {
    e.preventDefault();
    act(() => api('/api/admin/market/grant-gold', { method: 'POST', body: { serverId: $('gg-server').value, position: +$('gg-pos').value, days: +$('gg-days').value } }),
      'Gold slot given', $('gg-server').selectedOptions[0].text);
  });
  $('grant-sponsor')?.addEventListener('submit', e => {
    e.preventDefault();
    act(() => api('/api/admin/market/grant-sponsor', { method: 'POST', body: { serverId: $('gs-server').value, position: +$('gs-pos').value, days: +$('gs-days').value, start: $('gs-start').value } }),
      'Sponsored slot given', $('gs-server').selectedOptions[0].text);
  });
  document.getElementById('market-form').addEventListener('submit', async e => {
    e.preventDefault();
    const v = id => document.getElementById(id).value;
    try {
      await api('/api/admin/market/settings', { method: 'PUT', body: {
        currency: v('m-currency').toUpperCase(), goldPeriod: v('m-period'), goldCloseHours: +v('m-close'),
        goldMinBid: toCents(v('m-minbid')), goldIncrement: toCents(v('m-inc')), maxWeeks: +v('m-weeks'),
        sponsorPrices: [...document.querySelectorAll('.m-sp')].map(i => toCents(i.value)),
        adPrices: { top: toCents(v('m-top')), side: toCents(v('m-side')) },
        adsNeedApproval: document.getElementById('m-approve').checked,
        highlightEnabled: document.getElementById('m-hl-on').checked, highlightPrice: toCents(v('m-hl-price')),
        highlightDays: +v('m-hl-days'), highlightWindowDays: +v('m-hl-window'),
      } });
      toast('Prices saved');
      metaPromise = null;
      CURRENCY = v('m-currency').toUpperCase();
      show();
    } catch (err) { toast('Could not save', err.message, '/img/heart-empty.png'); }
  });
}

view.addEventListener('click', async e => {
  const b = e.target.closest('[data-ad],[data-cancel],[data-credit]');
  if (!b) return;
  const d = b.dataset;
  try {
    if (d.ad) {
      if (d.status === 'rejected' && !confirm('Reject this ad? The buyer gets a full refund.')) return;
      await api(`/api/admin/ads/${d.ad}`, { method: 'PATCH', body: { status: d.status } });
      toast(d.status === 'approved' ? 'Ad approved' : 'Ad rejected and refunded');
      show();
    } else if (d.cancel) {
      if (!confirm('Cancel this and refund the unused time to the buyer?')) return;
      const r = await api('/api/admin/market/cancel', { method: 'POST', body: { kind: d.cancel, id: d.id } });
      toast('Cancelled', `Refunded ${money(r.refunded)}`);
      show();
    } else if (d.credit) {
      const amt = prompt(`Add credit to ${d.name}'s wallet (${CURRENCY}).\nUse a negative number to remove credit, e.g. -5`);
      if (amt == null || amt.trim() === '') return;
      const cents = toCents(amt);
      if (!Number.isFinite(cents) || !cents) { toast('Enter an amount like 10 or -5'); return; }
      const note = prompt('Note shown in their wallet history (optional)', cents > 0 ? 'PayPal payment' : '') ?? '';
      const r = await api(`/api/admin/users/${d.credit}/credit`, { method: 'POST', body: { amount: cents, note } });
      toast('Wallet updated', `${d.name}: ${money(r.balance)}`, '/img/gem.png');
      show();
    }
  } catch (err) { handleError(err); }
});
