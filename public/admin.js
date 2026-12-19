// Admin panel (/admin). Reuses the server/user/report/review/sales views from
// dashboard.js + dashboard-market.js and adds overview, payments, transactions
// and payment settings. Overrides show(), renderNav() and handleError().

const ADMIN_SECTIONS = [
  ['', [['overview', 'Overview']]],
  ['MANAGE', [['servers', 'Servers', c => c.pending], ['users', 'Users'], ['reports', 'Reports', c => c.reports], ['reviews', 'Reviews']]],
  ['MONEY', [['payments', 'Payments', c => c.pendingPayments], ['ledger', 'Transactions'], ['sales', 'Sales & ads', c => c.pendingAds]]],
  ['SETTINGS', [['payment-settings', 'Payment settings'], ['settings', 'Site settings']]],
];

function route() {
  const [name, arg] = (location.hash.slice(1) || 'overview').split('/');
  return { name, arg };
}

function renderNav() {
  const { name } = route();
  const current = name || 'overview';
  const counts = overview?.counts || {};
  nav.innerHTML = ADMIN_SECTIONS.map(([title, items]) => `
    ${title ? `<div class="sep">${title}</div>` : ''}
    ${items.map(([hash, label, count]) => {
      const n = count ? count(counts) : 0;
      return `<a class="btn ${current === hash || (current === 'edit' && hash === 'servers') || (current === 'user' && hash === 'users') ? 'current' : ''}" href="#${hash}">${label}${n ? `<span class="count">${n}</span>` : ''}</a>`;
    }).join('')}`).join('') + `<div class="sep">&nbsp;</div><a class="btn" href="/dashboard">‹ My dashboard</a>`;
}

async function show() {
  const { name, arg } = route();
  overview = await api('/api/admin/stats').catch(err => { if (err.status === 401 || err.status === 403) throw err; return null; });
  renderNav();
  window.scrollTo(0, 0);
  try {
    switch (name || 'overview') {
      case 'overview': return await adminOverview();
      case 'servers': return await serverTable(true);
      case 'add': return await editor(null);
      case 'edit': return await editor(arg);
      case 'users': return await users();
      case 'user': return await adminUser(arg);
      case 'reports': return await reports();
      case 'reviews': return await reviews();
      case 'payments': return await adminPayments();
      case 'ledger': return await adminLedger();
      case 'sales': return await sales();
      case 'payment-settings': return await paymentSettings();
      case 'settings': return settings();
      default: return await adminOverview();
    }
  } catch (err) { handleError(err); }
}

function handleError(err) {
  if (err.status === 401) { location.href = `/login?next=${encodeURIComponent('/admin' + location.hash)}`; return; }
  toast('Something went wrong', err.message, '/img/heart-empty.png');
}

const PROVIDER = { stripe: 'Stripe', tebex: 'Tebex', manual: 'Manual' };
const PSTATUS = {
  pending: '<span class="chip chip-static">Pending</span>', paid: '<span class="chip chip-static chip-gold">Paid</span>',
  declined: '<span class="chip chip-static chip-red">Declined</span>', reversed: '<span class="chip chip-static chip-red">Reversed</span>',
};

// ---------- charts (one series each: bars + hover tooltip + table view) ----------
function barChart(el, values, { from, color, format = fmt, label }) {
  const DAY = 86_400_000;
  const W = Math.max(280, el.clientWidth), H = 160;
  const pad = { l: 46, r: 6, t: 10, b: 22 };
  const max = Math.max(...values, 0);
  const step = max <= 4 ? 1 : (() => { const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= raw); })();
  const top = Math.max(step, Math.ceil(max / step) * step);
  const bw = (W - pad.l - pad.r) / values.length;
  const Y = v => pad.t + (1 - v / top) * (H - pad.t - pad.b);
  let g = '';
  for (let v = 0; v <= top; v += step) {
    g += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#3a3a3a" ${v ? 'stroke-dasharray="2 4"' : ''}/>
      <text x="${pad.l - 6}" y="${Y(v) + 4}" text-anchor="end" fill="#9a9a9a" font-size="10">${format(v, true)}</text>`;
  }
  values.forEach((v, i) => {
    if (i % 7 === 0) g += `<text x="${pad.l + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle" fill="#9a9a9a" font-size="10">${new Date(from + i * DAY).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</text>`;
    if (v > 0) g += `<rect x="${(pad.l + i * bw + 1).toFixed(1)}" y="${Y(v).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${(Y(0) - Y(v)).toFixed(1)}" fill="${color}"/>`;
  });
  const days = values.map((v, i) => [new Date(from + i * DAY), v]);
  el.innerHTML = `<div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" style="height:${H}px" role="img" aria-label="${esc(label)}: ${format(values.reduce((a, b) => a + b, 0))} over 30 days" font-family="inherit">
        ${g}<rect class="hl" fill="#fff" fill-opacity=".08" visibility="hidden"/>
        <rect x="${pad.l}" y="0" width="${W - pad.l - pad.r}" height="${H}" fill="transparent" class="hit"/>
      </svg><div class="chart-tip"></div></div>
    <details class="data-table"><summary>Show as table</summary><table><thead><tr><th>Day</th><th>${esc(label)}</th></tr></thead>
      <tbody>${days.filter(([, v]) => v).reverse().map(([d, v]) => `<tr><td>${d.toLocaleDateString()}</td><td>${format(v)}</td></tr>`).join('') || '<tr><td colspan="2" class="muted">No data yet</td></tr>'}</tbody></table></details>`;
  const svg = el.querySelector('svg'), tip = el.querySelector('.chart-tip'), hl = el.querySelector('.hl');
  el.querySelector('.hit').addEventListener('pointermove', e => {
    const r = svg.getBoundingClientRect();
    const i = Math.min(values.length - 1, Math.max(0, Math.floor((((e.clientX - r.left) / r.width) * W - pad.l) / bw)));
    hl.setAttribute('x', pad.l + i * bw); hl.setAttribute('y', pad.t); hl.setAttribute('width', bw); hl.setAttribute('height', H - pad.t - pad.b);
    hl.setAttribute('visibility', 'visible');
    tip.innerHTML = `${format(values[i])}<small>${days[i][0].toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</small>`;
    tip.style.display = 'block';
    tip.style.left = `${((pad.l + i * bw + bw / 2) / W) * r.width}px`;
    tip.style.top = `${(Y(values[i]) / H) * r.height}px`;
  });
  el.querySelector('.hit').addEventListener('pointerleave', () => { tip.style.display = 'none'; hl.setAttribute('visibility', 'hidden'); });
}

const moneyShort = (c, axis) => axis && c >= 100000 ? money(Math.round(c / 100000) * 100000).replace(/[.,]00$/, '').replace(/000$/, 'k') : money(c);

// ---------- overview ----------
async function adminOverview() {
  const s = overview || await api('/api/admin/stats');
  const c = s.counts;
  const todo = [
    [c.pending, 'server(s) waiting for approval', '#servers'],
    [c.pendingPayments, 'payment(s) to review', '#payments'],
    [c.pendingAds, 'ad(s) to review', '#sales'],
    [c.reports, 'open report(s)', '#reports'],
  ].filter(([n]) => n);

  view.innerHTML = `
    <div class="dash-head"><h1>Overview</h1>
      <div class="meta-row">${s.payments.length ? s.payments.map(p => `<span class="chip chip-static chip-gold">${PROVIDER[p]} on</span>`).join('') : '<a class="chip chip-red" href="#payment-settings">No payment methods set up</a>'}</div></div>

    <div class="stats kpis">
      <div class="stat"><span>Sales this month</span><strong>${money(s.money.salesMonth)}</strong><em>${money(s.money.salesTotal)} all time</em></div>
      <div class="stat"><span>Top-ups this month</span><strong>${money(s.money.topupsMonth)}</strong><em>money received</em></div>
      <div class="stat"><span>Unspent credit</span><strong>${money(s.money.credit)}</strong><em>in user wallets</em></div>
      <div class="stat"><span>Votes today</span><strong>${fmt(c.votesToday)}</strong><em>${fmt(c.votesMonth)} this month</em></div>
      <div class="stat"><span>Users</span><strong>${fmt(c.users)}</strong><em>+${fmt(c.newUsers30)} in 30 days</em></div>
      <div class="stat"><span>Servers online</span><strong>${fmt(c.online)} / ${fmt(c.servers)}</strong><em>${fmt(c.players)} players now</em></div>
    </div>

    <section class="panel form-section">
      <h2 class="panel-title"><i data-icon="star"></i>Needs your attention</h2>
      ${todo.length ? `<div class="todo">${todo.map(([n, label, href]) => `<a class="todo-item" href="${href}"><strong>${n}</strong> ${label} →</a>`).join('')}</div>`
        : '<p class="muted" style="margin:0">All clear. Nothing waiting for review.</p>'}
    </section>

    <div class="chart-grid">
      <section class="panel"><h2 class="panel-title">Sales · last 30 days</h2><div id="ch-sales"></div></section>
      <section class="panel"><h2 class="panel-title">Wallet top-ups · last 30 days</h2><div id="ch-topups"></div></section>
      <section class="panel"><h2 class="panel-title">Votes · last 30 days</h2><div id="ch-votes"></div></section>
      <section class="panel"><h2 class="panel-title">New users · last 30 days</h2><div id="ch-users"></div></section>
    </div>

    <div class="chart-grid" style="margin-top:22px">
      <section class="panel">
        <h2 class="panel-title">Top servers this month</h2>
        ${s.topServers.length ? `<ul class="player-list">${s.topServers.map((t, i) => `<li><span class="pos">${i + 1}</span><a href="/server/${t.id}" target="_blank">${esc(t.name)}</a><span class="right">${fmt(t.votesMonth)} votes${t.players != null ? ` · ${fmt(t.players)} online` : ''}</span></li>`).join('')}</ul>` : '<p class="muted" style="margin:0">No servers yet.</p>'}
      </section>
      <section class="panel">
        <h2 class="panel-title">Recent payments</h2>
        ${s.recentPayments.length ? `<ul class="player-list">${s.recentPayments.map(p => `<li>${PSTATUS[p.status] || ''}<span>${esc(p.username)} · ${PROVIDER[p.provider] || esc(p.provider)}</span><span class="right">${money(p.amount)} · ${timeAgo(p.at)}</span></li>`).join('')}</ul>` : '<p class="muted" style="margin:0">No payments yet.</p>'}
      </section>
      <section class="panel">
        <h2 class="panel-title">Newest users</h2>
        <ul class="player-list">${s.newestUsers.map(u => `<li><img src="${avatarUrl(u.username, 24)}" data-fallback alt="">${esc(u.username)}${u.role === 'admin' ? ' <span class="badge-admin">OP</span>' : ''}<span class="right">${timeAgo(u.createdAt)}</span></li>`).join('')}</ul>
      </section>
    </div>`;

  const sr = s.series;
  barChart(document.getElementById('ch-sales'), sr.sales, { from: sr.from, color: '#f59e0b', format: moneyShort, label: 'Sales' });
  barChart(document.getElementById('ch-topups'), sr.topups, { from: sr.from, color: '#0ea5e9', format: moneyShort, label: 'Top-ups' });
  barChart(document.getElementById('ch-votes'), sr.votes, { from: sr.from, color: '#10b981', label: 'Votes' });
  barChart(document.getElementById('ch-users'), sr.users, { from: sr.from, color: '#8b5cf6', label: 'New users' });
}

// ---------- payments ----------
let payFilter = { status: '', provider: '' };
async function adminPayments() {
  const { payments, totals } = await api('/api/admin/payments');
  const list = payments.filter(p => (!payFilter.status || p.status === payFilter.status) && (!payFilter.provider || p.provider === payFilter.provider));
  view.innerHTML = `
    <div class="dash-head"><h1>Payments</h1><a class="btn" href="#payment-settings">Payment settings</a></div>
    <div class="stats">
      <div class="stat"><span>Received</span><strong>${money(totals.paid)}</strong></div>
      <div class="stat"><span>Pending</span><strong>${money(totals.pending)}</strong></div>
      <div class="stat"><span>Refunded / charged back</span><strong>${money(totals.reversed)}</strong></div>
    </div>
    <div class="toolbar">
      <span class="count">${list.length} payment${list.length === 1 ? '' : 's'}</span>
      <div style="display:flex;gap:8px">
        <select id="pf-status" aria-label="Status"><option value="">All statuses</option>${Object.keys(PSTATUS).map(s => `<option value="${s}">${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select>
        <select id="pf-provider" aria-label="Method"><option value="">All methods</option>${Object.entries(PROVIDER).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      </div>
    </div>
    ${list.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>User</th><th>Method</th><th>Amount</th><th>Status</th><th>Details</th><th></th></tr></thead>
      <tbody>${list.map(p => `<tr>
        <td class="muted" style="white-space:nowrap">${fmtDateTime(p.at)}</td>
        <td>${esc(p.username)}</td>
        <td>${PROVIDER[p.provider] || esc(p.provider)}</td>
        <td><strong>${money(p.amount)}</strong></td>
        <td>${PSTATUS[p.status] || esc(p.status)}</td>
        <td style="max-width:260px;font-size:13px">
          ${p.note ? `<div>Ref: ${esc(p.note)}</div>` : ''}
          ${p.txn ? `<div class="mono">${esc(p.txn)}</div>` : p.ref ? `<div class="mono muted" style="overflow:hidden;text-overflow:ellipsis">${esc(p.ref)}</div>` : ''}
          ${p.problem ? `<div style="color:#ffb0a8">⚠ ${esc(p.problem)}</div>` : ''}
          ${p.approvedBy ? `<div class="muted">Approved by ${esc(p.approvedBy)}</div>` : ''}${p.declinedBy ? `<div class="muted">Declined by ${esc(p.declinedBy)}</div>` : ''}
        </td>
        <td class="actions">${p.status === 'pending' ? `
          ${p.provider === 'manual' || p.problem ? `<button class="btn btn-sm btn-primary" data-pay="approve" data-id="${p.id}" data-label="${esc(p.username)} · ${money(p.amount)}">Approve</button>` : ''}
          ${p.provider !== 'manual' ? `<button class="btn btn-sm" data-pay="recheck" data-id="${p.id}">Re-check</button>` : ''}
          <button class="btn btn-sm btn-danger" data-pay="decline" data-id="${p.id}">Decline</button>` : ''}</td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No payments match.</div>'}`;
  const st = document.getElementById('pf-status'), pv = document.getElementById('pf-provider');
  st.value = payFilter.status; pv.value = payFilter.provider;
  st.addEventListener('change', () => { payFilter.status = st.value; adminPayments(); });
  pv.addEventListener('change', () => { payFilter.provider = pv.value; adminPayments(); });
}

view.addEventListener('click', async e => {
  const b = e.target.closest('[data-pay]');
  if (!b) return;
  const { pay, id, label } = b.dataset;
  try {
    if (pay === 'approve' && !confirm(`Approve ${label}? Credit is added to their wallet. Only do this once you've received the money.`)) return;
    if (pay === 'decline' && !confirm('Decline this payment request?')) return;
    b.disabled = true;
    const r = await api(`/api/admin/payments/${id}/${pay}`, { method: 'POST' });
    toast(pay === 'recheck' ? `Status: ${r.status}` : pay === 'approve' ? 'Payment approved' : 'Payment declined', pay === 'approve' ? 'Credit added' : '', '/img/gem.png');
    show();
  } catch (err) { b.disabled = false; handleError(err); }
});

// ---------- transactions ----------
let ledgerFilter = { q: '', type: '' };
const TX_LABEL = { topup: 'Top-up', admin: 'Admin adjustment', bid: 'Gold bid', sponsor: 'Sponsor slot', ad: 'Ad', refund: 'Refund', reversal: 'Reversal' };
async function adminLedger() {
  const p = new URLSearchParams(ledgerFilter);
  const { transactions, types } = await api(`/api/admin/transactions?${p}`);
  view.innerHTML = `
    <div class="dash-head"><h1>Transactions</h1><span class="muted">Every wallet movement, newest first</span></div>
    <form class="toolbar" id="tx-form">
      <input id="tx-q" placeholder="Search user or description" value="${esc(ledgerFilter.q)}" style="max-width:320px">
      <select id="tx-type" aria-label="Type"><option value="">All types</option>${types.map(t => `<option value="${t}">${TX_LABEL[t] || t}</option>`).join('')}</select>
    </form>
    ${transactions.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Date</th><th>User</th><th>Type</th><th>Description</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance after</th></tr></thead>
      <tbody>${transactions.map(t => `<tr>
        <td class="muted" style="white-space:nowrap">${fmtDateTime(t.at)}</td><td>${esc(t.username)}</td>
        <td><span class="chip chip-static">${TX_LABEL[t.type] || esc(t.type)}</span></td><td>${esc(t.note)}</td>
        <td style="text-align:right;color:${t.amount >= 0 ? 'var(--green-hi)' : '#ff8a83'}">${t.amount >= 0 ? '+' : '−'}${money(Math.abs(t.amount))}</td>
        <td style="text-align:right">${money(t.balance)}</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No transactions match.</div>'}`;
  document.getElementById('tx-type').value = ledgerFilter.type;
  let t;
  document.getElementById('tx-q').addEventListener('input', e => { clearTimeout(t); t = setTimeout(() => { ledgerFilter.q = e.target.value; adminLedger().then(() => { const i = document.getElementById('tx-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 300); });
  document.getElementById('tx-type').addEventListener('change', e => { ledgerFilter.type = e.target.value; adminLedger(); });
  document.getElementById('tx-form').addEventListener('submit', e => e.preventDefault());
}

// ---------- payment settings ----------
async function paymentSettings() {
  const s = await api('/api/admin/payments/settings');
  const cur = v => (v / 100).toFixed(2);
  const status = on => on ? '<span class="chip chip-static chip-gold">Active</span>' : '<span class="chip chip-static">Off</span>';
  const secretPh = (h, fallback) => h ? `Saved (${h}). Leave blank to keep it.` : fallback;

  view.innerHTML = `
    <div class="dash-head"><h1>Payment settings</h1><span class="muted">Site currency: <strong>${esc(s.currency)}</strong> (change it in <a href="#sales">Sales &amp; ads</a>)</span></div>
    <form id="pay-form" autocomplete="off">
      <section class="panel form-section">
        <h2 class="panel-title">General</h2>
        <div class="form-grid">
          <div class="field full"><label for="ps-url">Public site URL</label><input id="ps-url" placeholder="https://yoursite.com" value="${esc(s.publicUrl)}"><small>Where Stripe and Tebex send buyers back after paying. Leave blank to use the address the site was opened on.</small></div>
          <div class="field"><label for="ps-min">Minimum top-up (${esc(s.currency)})</label><input id="ps-min" inputmode="decimal" value="${cur(s.minTopup)}"></div>
          <div class="field"><label for="ps-max">Maximum top-up (${esc(s.currency)})</label><input id="ps-max" inputmode="decimal" value="${cur(s.maxTopup)}"></div>
          <div class="field full"><label for="ps-presets">Quick amounts</label><input id="ps-presets" value="${s.presets.map(cur).join(', ')}"><small>Comma separated, up to 8, shown as buttons in the wallet.</small></div>
        </div>
      </section>

      <section class="panel form-section provider">
        <div class="provider-head"><h2 class="panel-title" style="margin:0">Stripe · cards, Apple Pay, Google Pay</h2>${status(s.stripe.active)}</div>
        <label class="check"><input type="checkbox" id="st-on" ${s.stripe.enabled ? 'checked' : ''}> Enable Stripe</label>
        <div class="form-grid">
          <div class="field"><label for="st-key">Secret key</label><input id="st-key" type="password" autocomplete="new-password" placeholder="${esc(secretPh(s.stripe.keyHint, s.stripe.fromEnv ? 'Using STRIPE_SECRET_KEY from the environment' : 'sk_live_… or sk_test_…'))}"></div>
          <div class="field"><label for="st-wh">Webhook signing secret</label><input id="st-wh" type="password" autocomplete="new-password" placeholder="${esc(secretPh(s.stripe.webhookHint, 'whsec_… (recommended)'))}"></div>
          <div class="field full"><label>Webhook URL: add in Stripe → Developers → Webhooks, event <code class="inline">checkout.session.completed</code></label>
            <div class="key-row"><input readonly value="${esc(s.stripe.webhookUrl)}"><button type="button" class="btn" data-copy="${esc(s.stripe.webhookUrl)}">Copy</button></div></div>
        </div>
        <div class="provider-actions"><button type="button" class="btn" data-test="stripe">Test connection</button>${s.stripe.keyHint ? '<button type="button" class="btn btn-danger btn-sm" data-clear="stripe">Remove saved keys</button>' : ''}<span class="hint" data-result="stripe"></span></div>
      </section>

      <section class="panel form-section provider">
        <div class="provider-head"><h2 class="panel-title" style="margin:0">Tebex · PayPal, cards, local methods</h2>${status(s.tebex.active)}</div>
        <div class="msg info show" style="margin-bottom:12px">
          Tebex must approve your account for the <strong>Checkout API</strong> before custom-priced items (wallet credit) work. Request it from Tebex support.
          Payments are made in your <strong>Tebex account currency</strong>, which must be <strong>${esc(s.currency)}</strong>. Payments in any other currency are held here for review instead of being credited.
        </div>
        <label class="check"><input type="checkbox" id="tb-on" ${s.tebex.enabled ? 'checked' : ''}> Enable Tebex</label>
        <div class="form-grid">
          <div class="field"><label for="tb-project">Project ID</label><input id="tb-project" value="${esc(s.tebex.projectId)}" placeholder="From creator.tebex.io → Developers → API keys"></div>
          <div class="field"><label for="tb-key">Private key</label><input id="tb-key" type="password" autocomplete="new-password" placeholder="${esc(secretPh(s.tebex.keyHint, 'Private key (kept on the server)'))}"></div>
          <div class="field"><label for="tb-wh">Webhook secret</label><input id="tb-wh" type="password" autocomplete="new-password" placeholder="${esc(secretPh(s.tebex.webhookHint, 'From Developers → Webhooks → Endpoints'))}"></div>
          <div class="field" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="tb-ips" ${s.tebex.restrictIps ? 'checked' : ''}> Only accept webhooks from Tebex's IP addresses</label></div>
          <div class="field full"><label>Webhook URL: subscribe to <code class="inline">payment.completed</code>, <code class="inline">payment.refunded</code>, <code class="inline">payment.dispute.opened</code>, then click Validate</label>
            <div class="key-row"><input readonly value="${esc(s.tebex.webhookUrl)}"><button type="button" class="btn" data-copy="${esc(s.tebex.webhookUrl)}">Copy</button></div></div>
        </div>
        <div class="provider-actions"><button type="button" class="btn" data-test="tebex">Test connection</button>${s.tebex.keyHint ? '<button type="button" class="btn btn-danger btn-sm" data-clear="tebex">Remove saved keys</button>' : ''}<span class="hint" data-result="tebex"></span></div>
      </section>

      <section class="panel form-section provider">
        <div class="provider-head"><h2 class="panel-title" style="margin:0">Manual · PayPal, bank transfer, crypto…</h2>${status(s.manual.active)}</div>
        <label class="check"><input type="checkbox" id="mn-on" ${s.manual.enabled ? 'checked' : ''}> Enable manual payments</label>
        <div class="field" style="margin-top:12px"><label for="mn-text">Instructions shown to users</label>
          <textarea id="mn-text" maxlength="2000" style="min-height:110px" placeholder="Send the amount via PayPal Friends &amp; Family to payments@example.com and put your username in the note.">${esc(s.manual.instructions)}</textarea>
          <small>Users submit a reference after paying. Requests show up in <a href="#payments">Payments</a> for you to approve or decline.</small></div>
      </section>

      <div class="form-actions"><button class="btn btn-primary btn-lg" type="submit">Save payment settings</button></div>
    </form>`;

  const $ = id => document.getElementById(id);
  const collect = (extra = {}) => ({
    publicUrl: $('ps-url').value, minTopup: toCents($('ps-min').value), maxTopup: toCents($('ps-max').value),
    presets: $('ps-presets').value.split(',').map(v => v.trim()).filter(Boolean).map(toCents),
    stripe: { enabled: $('st-on').checked, secretKey: $('st-key').value, webhookSecret: $('st-wh').value, ...extra.stripe },
    tebex: { enabled: $('tb-on').checked, projectId: $('tb-project').value, privateKey: $('tb-key').value, webhookSecret: $('tb-wh').value, restrictIps: $('tb-ips').checked, ...extra.tebex },
    manual: { enabled: $('mn-on').checked, instructions: $('mn-text').value },
  });
  const save = async (extra, msg = 'Payment settings saved') => {
    await api('/api/admin/payments/settings', { method: 'PUT', body: collect(extra) });
    toast(msg, '', '/img/gem.png');
    show();
  };
  $('pay-form').addEventListener('submit', async e => {
    e.preventDefault();
    try { await save(); } catch (err) { toast('Could not save', err.message, '/img/heart-empty.png'); }
  });
  view.querySelectorAll('[data-clear]').forEach(b => b.addEventListener('click', async () => {
    if (!confirm(`Remove the saved ${PROVIDER[b.dataset.clear]} keys and disable it?`)) return;
    try { await save({ [b.dataset.clear]: { clear: true } }, 'Keys removed'); } catch (err) { toast('Could not remove', err.message, '/img/heart-empty.png'); }
  }));
  view.querySelectorAll('[data-test]').forEach(b => b.addEventListener('click', async () => {
    const out = view.querySelector(`[data-result="${b.dataset.test}"]`);
    out.textContent = 'Testing…'; out.style.color = '';
    try {
      // Save first so the test uses what's on screen (keys left blank stay as they are)
      await api('/api/admin/payments/settings', { method: 'PUT', body: collect() });
      const r = await api('/api/admin/payments/test', { method: 'POST', body: { provider: b.dataset.test } });
      out.textContent = '✔ ' + r.message; out.style.color = 'var(--green-hi)';
    } catch (err) { out.textContent = '✖ ' + err.message; out.style.color = '#ff8a83'; }
  }));
}

// ---------- users list (replaces the simple dashboard version) ----------
let userFilter = '';
async function users() {
  const { users: list } = await api('/api/admin/users');
  const q = userFilter.trim().toLowerCase();
  const rows = list
    .filter(u => !q || u.username.toLowerCase().includes(q) || (u.email || '').toLowerCase().includes(q))
    .sort((a, b) => b.createdAt - a.createdAt);
  view.innerHTML = `
    <div class="dash-head"><h1>Users</h1><span class="muted">${list.length} account${list.length === 1 ? '' : 's'}</span></div>
    <div class="toolbar"><input id="user-q" placeholder="Search by username or email" value="${esc(userFilter)}" style="max-width:340px"></div>
    ${rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th>User</th><th>Email</th><th>Servers</th><th>Wallet</th><th>Joined</th><th></th></tr></thead>
      <tbody>${rows.map(u => `<tr>
        <td><a class="user-cell" href="#user/${u.id}"><img src="${avatarUrl(u.username, 32)}" data-fallback alt=""><span>${esc(u.username)}</span></a>
          ${u.role === 'admin' ? '<span class="chip chip-static chip-gold">Admin</span>' : ''}${u.banned ? ' <span class="chip chip-static chip-red">Banned</span>' : ''}</td>
        <td class="muted">${esc(u.email || '—')}</td>
        <td>${u.servers}</td>
        <td><strong>${money(u.balance)}</strong></td>
        <td class="muted">${fmtDate(u.createdAt)}</td>
        <td class="actions"><a class="btn btn-sm btn-primary" href="#user/${u.id}">Manage</a></td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No users match.</div>'}`;
  let t;
  document.getElementById('user-q').addEventListener('input', e => {
    clearTimeout(t);
    t = setTimeout(() => { userFilter = e.target.value; users().then(() => { const i = document.getElementById('user-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250);
  });
}

// ---------- one user: profile, wallet, servers, history ----------
async function adminUser(id) {
  const d = await api(`/api/admin/users/${id}`);
  const u = d.user;
  const statusOf = s => !s.status ? '<span class="muted">…</span>' : s.status.online ? `<span style="color:var(--green-hi)">● ${fmt(s.status.players.online)}</span>` : '<span style="color:var(--red)">● Offline</span>';
  const live = (start, end, cancelled) => cancelled ? '<span class="chip chip-static chip-red">Cancelled</span>' : Date.now() < start ? '<span class="chip chip-static">Upcoming</span>' : Date.now() < end ? '<span class="chip chip-static chip-gold">Live</span>' : '<span class="chip chip-static">Ended</span>';

  view.innerHTML = `
    <a class="back" href="#users">‹ All users</a>
    <div class="dash-head">
      <div class="user-title">
        <img src="${avatarUrl(u.username, 64)}" data-fallback alt="">
        <div>
          <h1>${esc(u.username)}</h1>
          <div class="meta-row">
            ${u.role === 'admin' ? '<span class="chip chip-static chip-gold">Admin</span>' : '<span class="chip chip-static">Player</span>'}
            ${u.banned ? '<span class="chip chip-static chip-red">Banned</span>' : ''}
            ${u.self ? '<span class="chip chip-static">You</span>' : ''}
            <span class="muted" style="font-size:13px">Joined ${fmtDate(u.createdAt)} · ${u.sessions} active session${u.sessions === 1 ? '' : 's'}</span>
          </div>
        </div>
      </div>
    </div>

    <div class="stats">
      <div class="stat"><span>Wallet balance</span><strong>${money(u.balance)}</strong></div>
      <div class="stat"><span>Servers</span><strong>${d.servers.length}</strong></div>
      <div class="stat"><span>Topped up</span><strong>${money(d.totals.toppedUp)}</strong></div>
      <div class="stat"><span>Spent on promotions</span><strong>${money(d.totals.spent)}</strong><em>${money(d.totals.refunded)} refunded</em></div>
    </div>

    <div class="detail-grid" style="margin-top:0">
      <div class="col">
        <section class="panel">
          <h2 class="panel-title"><i data-icon="users"></i>Profile</h2>
          <form id="u-profile" class="stack">
            <div class="form-grid">
              <div class="field"><label for="u-name">Username</label><input id="u-name" maxlength="20" value="${esc(u.username)}" required></div>
              <div class="field"><label for="u-email">Email</label><input id="u-email" type="email" maxlength="200" value="${esc(u.email)}" placeholder="No email"></div>
              <div class="field"><label for="u-role">Role</label>
                <select id="u-role" ${u.self ? 'disabled title="You can\'t change your own role"' : ''}><option value="user">Player</option><option value="admin">Admin</option></select></div>
              <div class="field" style="justify-content:flex-end"><label class="check"><input type="checkbox" id="u-banned" ${u.banned ? 'checked' : ''} ${u.self ? 'disabled' : ''}> Banned (hides their servers, logs them out)</label></div>
            </div>
            <div><button class="btn btn-primary" type="submit">Save profile</button></div>
          </form>
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="wallet"></i>Wallet</h2>
          <form id="u-wallet" class="buy-row">
            <div class="field" style="max-width:190px"><label for="w-mode">Action</label>
              <select id="w-mode"><option value="add">Add credit</option><option value="remove">Remove credit</option><option value="set">Set balance to</option></select></div>
            <div class="field" style="max-width:160px"><label for="w-amount">Amount (${CURRENCY})</label><input id="w-amount" inputmode="decimal" placeholder="0.00" required></div>
            <div class="field"><label for="w-note">Note (shown in their history)</label><input id="w-note" maxlength="120" placeholder="e.g. PayPal payment, giveaway prize, correction"></div>
            <button class="btn btn-primary" type="submit">Apply</button>
          </form>
          <p class="hint" id="w-preview">Current balance: <strong>${money(u.balance)}</strong></p>
          ${d.transactions.length ? `<div class="table-wrap" style="margin-top:10px"><table>
            <thead><tr><th>Date</th><th>Description</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead>
            <tbody>${d.transactions.map(t => `<tr><td class="muted" style="white-space:nowrap">${fmtDateTime(t.at)}</td><td>${esc(t.note)}</td>
              <td style="text-align:right;color:${t.amount >= 0 ? 'var(--green-hi)' : 'var(--red)'}">${t.amount >= 0 ? '+' : '−'}${money(Math.abs(t.amount))}</td><td style="text-align:right">${money(t.balance)}</td></tr>`).join('')}</tbody></table></div>`
            : '<p class="muted" style="margin:0">No wallet activity yet.</p>'}
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="box"></i>Servers</h2>
          ${d.servers.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Server</th><th>Status</th><th>Votes</th><th></th></tr></thead>
            <tbody>${d.servers.map(s => `<tr>
              <td><a href="/server/${s.id}" target="_blank" style="font-weight:600">${esc(s.name)}</a><div class="mono muted">${esc(s.address)}</div>
                <div class="meta-row" style="margin-top:4px">${s.approved ? '' : '<span class="chip chip-static chip-red">Pending</span>'}${s.promo?.gold ? `<span class="chip chip-static chip-gold">Gold #${s.promo.gold}</span>` : ''}${s.promo?.sponsor ? `<span class="chip chip-static chip-ench">Sponsored #${s.promo.sponsor}</span>` : ''}</div></td>
              <td>${statusOf(s)}</td>
              <td>${fmt(s.votesMonth)} <span class="muted">/ ${fmt(s.votesTotal)}</span>${s.rank ? `<div class="muted" style="font-size:12px">Rank #${s.rank}</div>` : ''}</td>
              <td class="actions">${s.approved ? '' : `<button class="btn btn-sm btn-primary" data-approve-server="${s.id}">Approve</button>`}<a class="btn btn-sm" href="#edit/${s.id}">Edit</a></td>
            </tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">This user has no servers.</p>'}
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="sparkles"></i>Promotions</h2>
          ${d.promotions.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Type</th><th>For</th><th>When</th><th>Paid</th><th>Status</th></tr></thead>
            <tbody>${d.promotions.map(p => `<tr><td>${esc(p.kind)}</td><td style="max-width:200px;overflow:hidden;text-overflow:ellipsis">${esc(p.serverName)}</td>
              <td class="muted" style="font-size:13px">${fmtDate(p.start)} – ${fmtDate(p.end)}</td><td>${money(p.price)}</td>
              <td>${p.status === 'pending' ? '<span class="chip chip-static">In review</span>' : live(p.start, p.end, p.cancelled)}</td></tr>`).join('')}</tbody></table></div>
            <p class="hint">Cancel or refund promotions from <a href="#sales">Sales &amp; ads</a>.</p>`
            : '<p class="muted" style="margin:0">No promotions bought.</p>'}
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="wallet"></i>Payments</h2>
          ${d.payments.length ? `<div class="table-wrap"><table>
            <thead><tr><th>Date</th><th>Method</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>${d.payments.map(p => `<tr><td class="muted">${fmtDateTime(p.at)}</td><td>${PROVIDER[p.provider] || esc(p.provider)}${p.note ? ` <span class="muted">· ${esc(p.note)}</span>` : ''}</td>
              <td>${money(p.amount)}</td><td>${PSTATUS[p.status] || esc(p.status)}</td></tr>`).join('')}</tbody></table></div>
            <p class="hint">Approve or decline pending payments in <a href="#payments">Payments</a>.</p>`
            : '<p class="muted" style="margin:0">No payments yet.</p>'}
        </section>
      </div>

      <aside class="col">
        <section class="panel">
          <h2 class="panel-title"><i data-icon="shield"></i>Security</h2>
          ${u.self ? '<p class="muted" style="margin:0">Change your own password from <a href="/dashboard#account">Account</a>.</p>' : `
          <form id="u-password" class="stack">
            <div class="field"><label for="u-pw">Set a new password</label><input id="u-pw" type="password" minlength="8" autocomplete="new-password" placeholder="At least 8 characters" required></div>
            <button class="btn" type="submit">Reset password</button>
            <small class="hint">They're logged out everywhere and must use the new password.</small>
          </form>
          <div style="margin-top:16px"><button class="btn btn-block" id="u-logout" ${u.sessions ? '' : 'disabled'}>Log out of all devices (${u.sessions})</button></div>`}
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="heart"></i>Reviews (${d.reviews.length})</h2>
          ${d.reviews.length ? d.reviews.map(r => `<div class="review">
              <div class="review-head"><a href="/server/${r.serverId}" target="_blank"><strong>${esc(r.serverName)}</strong></a>${heartsHtml(r.rating)}<time>${timeAgo(r.at)}</time></div>
              <p>${esc(r.text)}</p>
              <button class="btn btn-sm btn-danger" data-del-review="${r.id}" style="margin-top:8px">Delete review</button>
            </div>`).join('') : '<p class="muted" style="margin:0">No reviews written.</p>'}
        </section>

        <section class="panel">
          <h2 class="panel-title"><i data-icon="flag"></i>Reports filed (${d.reports.length})</h2>
          ${d.reports.length ? `<ul class="player-list">${d.reports.map(r => `<li><span>${esc(r.serverName)}: ${esc(r.reason)}</span><span class="right">${r.resolved ? 'resolved' : 'open'}</span></li>`).join('')}</ul>`
            : '<p class="muted" style="margin:0">No reports.</p>'}
        </section>

        ${u.self ? '' : `<section class="panel danger-zone">
          <h2 class="panel-title"><i data-icon="alert"></i>Danger zone</h2>
          <p class="muted" style="margin-top:0;font-size:14px">Deleting removes this account, their servers, votes and reviews. Unused promotion time is refunded first. This can't be undone.</p>
          <button class="btn btn-danger btn-block" id="u-delete">Delete ${esc(u.username)}</button>
        </section>`}
      </aside>
    </div>`;

  const $ = x => document.getElementById(x);
  $('u-role').value = u.role;
  const patch = async (body, msg) => {
    try { await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body }); toast(msg, u.username); show(); }
    catch (err) { toast('Could not save', err.message, 'error'); }
  };

  $('u-profile').addEventListener('submit', e => {
    e.preventDefault();
    const body = { username: $('u-name').value, email: $('u-email').value };
    if (!u.self) { body.role = $('u-role').value; body.banned = $('u-banned').checked; }
    if (body.banned && !u.banned && !confirm(`Ban ${u.username}? They're logged out and their servers are hidden.`)) return;
    patch(body, 'Profile saved');
  });

  // live preview of the new balance
  const preview = () => {
    const v = toCents($('w-amount').value);
    const mode = $('w-mode').value;
    const next = !Number.isFinite(v) ? null : mode === 'set' ? v : u.balance + (mode === 'add' ? v : -v);
    $('w-preview').innerHTML = `Current balance: <strong>${money(u.balance)}</strong>${next !== null ? ` → after: <strong style="color:${next < 0 ? 'var(--red)' : 'var(--green-hi)'}">${money(next)}</strong>` : ''}`;
  };
  $('w-amount').addEventListener('input', preview);
  $('w-mode').addEventListener('change', preview);
  $('u-wallet').addEventListener('submit', async e => {
    e.preventDefault();
    const v = toCents($('w-amount').value);
    if (!Number.isFinite(v) || v < 0) { toast('Enter an amount like 10 or 2.50', '', 'error'); return; }
    const mode = $('w-mode').value;
    const body = mode === 'set' ? { set: v } : { amount: mode === 'add' ? v : -v };
    body.note = $('w-note').value;
    try {
      const r = await api(`/api/admin/users/${u.id}/credit`, { method: 'POST', body });
      toast('Wallet updated', `${u.username}: ${money(r.balance)}`);
      show();
    } catch (err) { toast('Could not update wallet', err.message, 'error'); }
  });

  $('u-password')?.addEventListener('submit', e => {
    e.preventDefault();
    if (!confirm(`Set a new password for ${u.username}? They'll be logged out everywhere.`)) return;
    patch({ password: $('u-pw').value }, 'Password reset');
  });
  $('u-logout')?.addEventListener('click', () => patch({ logoutAll: true }, 'Logged out of all devices'));
  $('u-delete')?.addEventListener('click', async () => {
    if (prompt(`Type ${u.username} to permanently delete this account`) !== u.username) return;
    try { await api(`/api/admin/users/${u.id}`, { method: 'DELETE' }); toast('User deleted', u.username); location.hash = '#users'; }
    catch (err) { toast('Could not delete', err.message, 'error'); }
  });
  view.querySelectorAll('[data-approve-server]').forEach(b => b.addEventListener('click', async () => {
    try { await api(`/api/admin/servers/${b.dataset.approveServer}`, { method: 'PATCH', body: { approved: true } }); toast('Server approved'); show(); }
    catch (err) { toast('Could not approve', err.message, 'error'); }
  }));
}

// ---------- boot ----------
(async () => {
  ({ meta, me } = await renderChrome('admin'));
  if (!me) { location.href = `/login?next=${encodeURIComponent('/admin' + location.hash)}`; return; }
  if (me.role !== 'admin') {
    view.innerHTML = '<div class="empty">Admins only.<br><br><a class="btn" href="/dashboard">Go to your dashboard</a></div>';
    nav.innerHTML = '';
    return;
  }
  document.title = `Admin — ${meta.siteName}`;
  window.addEventListener('hashchange', show);
  show();
})();
