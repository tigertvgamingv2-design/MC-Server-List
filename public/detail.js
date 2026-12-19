const id = location.pathname.split('/').filter(Boolean)[1];
const detailEl = document.getElementById('detail');
let meta, me, data, captcha, pickedRating = 0;

function section(title, icon, body, extra = '') {
  return `<section class="panel" ${extra}><h2 class="panel-title">${icon ? `<i data-icon="${icon.replace(/^.*\//, '').replace(/\.png$/, '')}"></i>` : ''}${title}</h2>${body}</section>`;
}

function render() {
  const { server: s, recentVotes, topVoters, reviews, nextVoteAt, canEdit, pending } = data;
  const st = s.status;
  document.title = `${s.name} — ${meta.siteName}`;
  const canVote = !pending && (!nextVoteAt || nextVoteAt <= Date.now());
  const myReview = reviews.find(r => r.mine);
  const origin = location.origin;

  const hero = `
    <section class="panel detail-hero ${s.promo?.gold ? 'gold' : s.promo?.sponsor ? 'sponsor' : s.promo?.highlight ? 'highlight' : ''}">
      <div class="banner ${s.promo?.gold || s.promo?.sponsor ? 'glint' : ''}">${bannerHtml(s)}</div>
      <div class="detail-top">
        ${st?.favicon ? `<img class="favicon" src="${st.favicon}" alt="">` : ''}
        <div class="titles">
          <h1>${esc(s.name)}${verifiedBadge(s)}</h1>
          <div class="meta-row">
            ${s.rank ? `<span class="chip chip-static chip-gold">Rank #${s.rank}</span>` : ''}
            ${s.promo?.gold ? `<span class="chip chip-static chip-gold">★ Gold #${s.promo.gold}</span>` : ''}
            ${s.promo?.sponsor ? `<span class="chip chip-static chip-ench">Sponsored #${s.promo.sponsor}</span>` : ''}
            ${s.promo?.highlight ? '<span class="chip chip-static chip-gold highlight-chip">★ Highlighted</span>' : ''}
            ${pending ? '<span class="chip chip-static chip-red">Pending approval</span>' : ''}
            ${flagHtml(s.country, meta.countries)}
            ${s.categories.map(c => `<a class="chip" href="/?category=${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}
          </div>
        </div>
        <div class="hero-actions">
          <button class="btn fav-btn ${data.favorite ? 'on' : ''}" id="fav-btn" type="button" title="${data.favorite ? 'Remove from favourites' : 'Save to favourites'}">${icon('heart')}<span>${data.favorites || ''}</span></button>
          ${compareButton(s)}
          <a class="btn btn-primary btn-lg" href="#vote">Vote</a>
        </div>
      </div>
      <div class="meta-row">${ipButtons(s)}</div>
      ${st?.online && (st.motdSegments?.length || st.motd) ? `<div class="motd">${motdHtml(st.motdSegments, st.motd)}</div>` : ''}
    </section>`;

  const about = section('About', '/img/grass-side.png',
    `<div class="description">${s.description ? esc(s.description) : '<span class="muted">The owner has not written a description yet.</span>'}</div>`);

  const video = s.youtube ? section('Trailer', '', `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${esc(s.youtube)}" title="${esc(s.name)} video" allow="accelerometer; encrypted-media; gyroscope; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`) : '';

  const chart = section('Players · last 7 days', '/img/player.png', `<div id="chart"></div>`);

  const news = data.posts?.length ? section('News &amp; events', 'megaphone', data.posts.map(p => `
    <article class="post">
      <div class="post-head"><strong>${esc(p.title)}</strong>${p.eventAt ? `<span class="chip chip-static chip-gold">${icon('clock')}${fmtDateTime(p.eventAt)}</span>` : ''}<time>${timeAgo(p.at)}</time></div>
      <p>${esc(p.body)}</p>
    </article>`).join('')) : '';

  const reviewForm = !me
    ? `<p class="muted"><a href="/login?next=${encodeURIComponent(location.pathname)}">Log in</a> to write a review.</p>`
    : s.owner === me.username
      ? ''
      : `<form class="stack" id="review-form" style="margin-bottom:10px">
          <div class="label">${myReview ? 'Update your review' : 'Write a review'}</div>
          <div class="heart-picker" id="heart-picker" role="radiogroup" aria-label="Rating">
            ${[1, 2, 3, 4, 5].map(n => `<button type="button" data-rate="${n}" aria-label="${n} heart${n > 1 ? 's' : ''}">${icon('heart')}</button>`).join('')}
          </div>
          <textarea id="review-text" maxlength="1000" style="min-height:90px" placeholder="What do you like about this server?">${esc(myReview?.text || '')}</textarea>
          <div class="msg err" id="review-msg"></div>
          <div><button class="btn btn-primary" type="submit">${myReview ? 'Update review' : 'Post review'}</button></div>
        </form>`;

  const reviewsHtml = section(`Reviews ${s.rating.count ? `<span style="margin-left:auto;display:flex;gap:8px;align-items:center">${heartsHtml(s.rating.avg)} <span class="muted" style="font-size:14px">${s.rating.avg} · ${s.rating.count}</span></span>` : ''}`, '/img/heart.png',
    reviewForm + (reviews.length ? reviews.map(r => `
      <div class="review">
        <div class="review-head">
          <img class="avatar" src="${avatarUrl(r.username, 28)}" data-fallback alt="">
          <strong>${esc(r.username)}</strong>${heartsHtml(r.rating)}
          <time>${timeAgo(r.at)}</time>
          ${r.canDelete ? `<button class="btn btn-sm btn-danger" data-del-review="${r.id}">Delete</button>` : ''}
        </div>
        <p>${esc(r.text)}</p>
        ${r.reply ? `<div class="review-reply"><div class="review-head"><strong>${icon('chat')}Reply from ${esc(r.reply.by)}</strong><time>${timeAgo(r.reply.at)}</time>${canEdit ? `<button class="btn btn-sm btn-ghost" data-del-reply="${r.id}">Remove</button>` : ''}</div><p>${esc(r.reply.text)}</p></div>`
          : canEdit ? `<form class="reply-form" data-reply="${r.id}"><input maxlength="1000" placeholder="Reply as the server team…" required><button class="btn btn-sm" type="submit">Reply</button></form>` : ''}
      </div>`).join('') : '<p class="muted" style="margin:0">No reviews yet.</p>'));

  const vote = `
    <section class="panel vote-panel" id="vote">
      <h2 class="panel-title">Vote for ${esc(s.name)}</h2>
      <div class="vote-count"><i data-icon="gem"></i><strong>${fmt(s.votesMonth)}</strong></div>
      <div class="muted" style="font-size:14px">votes this month${s.rank ? ` · rank #${s.rank}` : ''}</div>
      ${s.rewards ? '<div class="msg info show" style="margin-top:12px">This server gives in-game rewards for voting. Use your exact Minecraft username!</div>' : ''}
      <form class="vote-form" id="vote-form">
        <input id="username" placeholder="Minecraft username" maxlength="16" autocomplete="username" value="${esc(localStorage.getItem('mc-username') || '')}" required ${canVote ? '' : 'disabled'}>
        <div id="captcha" ${canVote ? '' : 'class="hidden"'}></div>
        <button class="btn btn-primary btn-lg" type="submit" ${canVote ? '' : 'disabled'}>
          ${pending ? 'Voting opens after approval' : canVote ? 'Vote now' : `Vote again in ${timeUntil(nextVoteAt)}`}
        </button>
        <div class="msg" id="vote-msg"></div>
      </form>
    </section>`;

  const info = section('Server info', '', `
    <dl class="facts">
      <dt>Status</dt><dd>${st ? (st.online ? '<span style="color:var(--green-hi)">● Online</span>' : '<span style="color:var(--red)">● Offline</span>') : 'Checking…'}</dd>
      ${st?.online ? `<dt>Players</dt><dd>${fmt(st.players.online)} / ${fmt(st.players.max)}</dd>` : ''}
      <dt>Edition</dt><dd>${{ java: 'Java', bedrock: 'Bedrock', both: 'Java + Bedrock' }[s.edition]}</dd>
      ${s.version || st?.version ? `<dt>Version</dt><dd>${esc(s.version || st.version)}</dd>` : ''}
      ${s.country ? `<dt>Location</dt><dd>${flagHtml(s.country, meta.countries)} ${esc(meta.countries[s.country] || s.country)}</dd>` : ''}
      <dt>Uptime (30d)</dt><dd>${s.uptime != null ? s.uptime + '%' : '—'}</dd>
      <dt>Peak players</dt><dd>${fmt(s.peakPlayers)}</dd>
      <dt>Total votes</dt><dd>${fmt(s.votesTotal)}</dd>
      ${s.owner ? `<dt>Owner</dt><dd>${esc(s.owner)}</dd>` : ''}
      <dt>Listed</dt><dd>${new Date(s.createdAt).toLocaleDateString()}</dd>
      ${st ? `<dt>Last checked</dt><dd>${timeAgo(st.checkedAt)}</dd>` : ''}
    </dl>`);

  const links = s.website || s.discord || s.store ? section('Links', '', `<div class="links">
      ${s.website ? `<a class="btn btn-block" href="${esc(s.website)}" target="_blank" rel="noopener nofollow ugc">Website ↗</a>` : ''}
      ${s.discord ? `<a class="btn btn-block" href="${esc(s.discord)}" target="_blank" rel="noopener nofollow ugc">Discord ↗</a>` : ''}
      ${s.store ? `<a class="btn btn-block btn-gold" href="${esc(s.store)}" target="_blank" rel="noopener nofollow ugc">Store ↗</a>` : ''}
    </div>`) : '';

  const players = (list, right) => list.length
    ? `<ul class="player-list">${list.map((v, i) => `<li>${right === 'count' ? `<span class="pos">${i + 1}</span>` : ''}<img src="${avatarUrl(v.username, 24)}" data-fallback alt="" loading="lazy">${esc(v.username)}<span class="right">${right === 'count' ? `${v.count} vote${v.count > 1 ? 's' : ''}` : timeAgo(v.at)}</span></li>`).join('')}</ul>`
    : '<p class="muted" style="margin:0">Be the first to vote!</p>';

  const owner = canEdit ? section('Owner tools', '/img/star.png', `
    <div class="stack">
      <a class="btn btn-gold btn-block" href="/dashboard#edit/${s.id}">Edit server</a>
      <a class="btn btn-block" href="/dashboard#promote">★ Promote this server</a>
      <div class="label">Status banner for your website</div>
      <img src="/widget/${s.id}.svg" alt="Status banner" style="width:100%;image-rendering:auto">
      <textarea class="embed-code" readonly>&lt;a href="${origin}/server/${s.id}"&gt;&lt;img src="${origin}/widget/${s.id}.svg" alt="${esc(s.name)}"&gt;&lt;/a&gt;</textarea>
      <div class="label">Vote link</div>
      <textarea class="embed-code" readonly style="min-height:40px">${origin}/server/${s.id}#vote</textarea>
    </div>`) : '';

  detailEl.innerHTML = `
    ${hero}
    <div class="detail-grid">
      <div class="col">${news}${about}${video}${chart}${reviewsHtml}</div>
      <aside class="col">
        ${vote}${info}${links}
        ${section('Top voters this month', '/img/gem.png', players(topVoters, 'count'))}
        ${section('Recent votes', '', players(recentVotes, 'time'))}
        ${owner}
        <div id="ad-side"></div>
        ${pending ? '' : `<button class="btn btn-sm btn-block" id="report-btn">⚑ Report this server</button>`}
      </aside>
    </div>`;

  drawChart(data.history);
  adSlot(document.getElementById('ad-side'), 'side');
  bindEvents(myReview);
  if (canVote) captchaWidget(document.getElementById('captcha')).then(c => { captcha = c; });
}

// ---------- player chart (single series: line + soft area, crosshair tooltip) ----------
function drawChart(history) {
  const el = document.getElementById('chart');
  if (!history || history.length < 2) {
    el.innerHTML = '<p class="muted" style="margin:0">Collecting data — the chart appears after a couple of hours of tracking.</p>';
    return;
  }
  const W = Math.max(300, el.clientWidth), H = 200;
  const pad = { l: 40, r: 10, t: 12, b: 26 };
  const xs = history.map(p => p[0]), ys = history.map(p => p[1]);
  const x0 = xs[0], x1 = xs[xs.length - 1];
  const maxY = Math.max(4, ...ys);
  const step = niceStep(maxY / 4);
  const top = Math.ceil(maxY / step) * step;
  const X = t => pad.l + ((t - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const Y = v => pad.t + (1 - v / top) * (H - pad.t - pad.b);

  let grid = '';
  for (let v = 0; v <= top; v += step) {
    grid += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#3a3a3a" stroke-width="1" ${v ? 'stroke-dasharray="2 4"' : ''}/>
      <text x="${pad.l - 8}" y="${Y(v) + 4}" text-anchor="end" fill="#9a9a9a" font-size="11">${compact(v)}</text>`;
  }
  // day labels at local midnights
  const d = new Date(x0); d.setHours(24, 0, 0, 0);
  for (let t = d.getTime(); t < x1; t += 86_400_000) {
    grid += `<text x="${X(t)}" y="${H - 6}" text-anchor="middle" fill="#9a9a9a" font-size="11">${new Date(t).toLocaleDateString(undefined, { weekday: 'short' })}</text>`;
  }
  const line = history.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('');
  const area = `${line}L${X(x1)},${Y(0)}L${X(x0)},${Y(0)}Z`;

  el.innerHTML = `<div class="chart-wrap">
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Players online over the last 7 days, peak ${fmt(Math.max(...ys))}" font-family="inherit">
      ${grid}
      <path d="${area}" fill="#10b981" fill-opacity=".14"/>
      <path d="${line}" fill="none" stroke="#10b981" stroke-width="2" stroke-linejoin="round"/>
      <line id="cx" y1="${pad.t}" y2="${H - pad.b}" stroke="#ddd" stroke-width="1" visibility="hidden"/>
      <circle id="cd" r="5" fill="#10b981" stroke="var(--surface)" style="stroke:var(--surface)" stroke-width="2" visibility="hidden"/>
      <rect x="${pad.l}" y="0" width="${W - pad.l - pad.r}" height="${H}" fill="transparent" id="hit"/>
    </svg>
    <div class="chart-tip" id="tip"></div>
  </div>
  <details class="data-table"><summary>Show daily peaks as a table</summary>${dailyTable(history)}</details>`;

  const svg = el.querySelector('svg'), tip = el.querySelector('#tip');
  const cx = el.querySelector('#cx'), cd = el.querySelector('#cd');
  const move = e => {
    const rect = svg.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    for (let i = 1; i < history.length; i++) if (Math.abs(X(history[i][0]) - mx) < Math.abs(X(history[best][0]) - mx)) best = i;
    const [t, v] = history[best];
    cx.setAttribute('x1', X(t)); cx.setAttribute('x2', X(t)); cx.setAttribute('visibility', 'visible');
    cd.setAttribute('cx', X(t)); cd.setAttribute('cy', Y(v)); cd.setAttribute('visibility', 'visible');
    tip.innerHTML = `${fmt(v)} players<small>${new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</small>`;
    tip.style.display = 'block';
    tip.style.left = `${(X(t) / W) * rect.width}px`;
    tip.style.top = `${(Y(v) / H) * rect.height}px`;
  };
  const leave = () => { cx.setAttribute('visibility', 'hidden'); cd.setAttribute('visibility', 'hidden'); tip.style.display = 'none'; };
  const hit = el.querySelector('#hit');
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerleave', leave);
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return Math.max(1, m * p);
  return 10 * p;
}
const compact = n => n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n % 1e3 ? 1 : 0) + 'k' : String(n);

function dailyTable(history) {
  const days = new Map();
  for (const [t, v] of history) {
    const k = new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
    days.set(k, Math.max(days.get(k) || 0, v));
  }
  return `<table><thead><tr><th>Day</th><th>Peak players</th></tr></thead><tbody>${[...days].map(([k, v]) => `<tr><td>${k}</td><td>${fmt(v)}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- interactions ----------
function bindEvents(myReview) {
  document.getElementById('vote-form').addEventListener('submit', vote);

  const picker = document.getElementById('heart-picker');
  if (picker) {
    const paint = n => picker.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i < n));
    pickedRating = myReview?.rating || 0;
    paint(pickedRating);
    picker.addEventListener('click', e => { const b = e.target.closest('[data-rate]'); if (b) { pickedRating = +b.dataset.rate; paint(pickedRating); } });
    picker.addEventListener('mouseover', e => { const b = e.target.closest('[data-rate]'); if (b) paint(+b.dataset.rate); });
    picker.addEventListener('mouseleave', () => paint(pickedRating));
    document.getElementById('review-form').addEventListener('submit', async e => {
      e.preventDefault();
      const msg = document.getElementById('review-msg');
      try {
        await api(`/api/servers/${id}/reviews`, { method: 'POST', body: { rating: pickedRating, text: document.getElementById('review-text').value } });
        toast('Review posted!', 'Thanks for your feedback', '/img/heart.png');
        load();
      } catch (err) { msg.textContent = err.message; msg.classList.add('show'); }
    });
  }

}

// Delegated once for the whole detail area (survives re-renders)
detailEl.addEventListener('submit', async e => {
  const f = e.target.closest('[data-reply]');
  if (!f) return;
  e.preventDefault();
  try { await api(`/api/reviews/${f.dataset.reply}/reply`, { method: 'POST', body: { text: f.querySelector('input').value } }); toast('Reply posted'); load(); }
  catch (err) { toast('Could not reply', err.message, 'error'); }
});

detailEl.addEventListener('click', async e => {
  if (e.target.closest('#fav-btn')) {
    if (!me) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
    try {
      const r = await api(`/api/servers/${id}/favorite`, { method: 'POST', body: { on: !data.favorite } });
      data.favorite = r.favorite; data.favorites = r.count;
      toast(r.favorite ? 'Saved to favourites' : 'Removed from favourites', r.favorite ? 'Find it in your dashboard' : '');
      render();
    } catch (err) { toast('Could not save', err.message, 'error'); }
    return;
  }
  const dr = e.target.closest('[data-del-reply]');
  if (dr) { try { await api(`/api/reviews/${dr.dataset.delReply}/reply`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message, '', 'error'); } return; }
  const del = e.target.closest('[data-del-review]');
  if (del && confirm('Delete this review?')) {
    try { await api(`/api/reviews/${del.dataset.delReview}`, { method: 'DELETE' }); load(); } catch (err) { toast(err.message); }
  }
  if (e.target.id === 'report-btn') {
    if (!me) { location.href = `/login?next=${encodeURIComponent(location.pathname)}`; return; }
    document.getElementById('report-msg').classList.remove('show');
    document.getElementById('report-dialog').showModal();
  }
});

async function vote(e) {
  e.preventDefault();
  const msg = document.getElementById('vote-msg');
  const btn = e.target.querySelector('button[type=submit]');
  const username = document.getElementById('username').value.trim();
  if (!captcha) return;
  btn.disabled = true;
  try {
    const res = await api(`/api/servers/${id}/vote`, { method: 'POST', body: { username, ...captcha.fields() } });
    localStorage.setItem('mc-username', username);
    toast(res.streak > 1 ? `🔥 ${res.streak}-day voting streak!` : 'Advancement Made!', `Voted for ${data.server.name}${res.streak > 1 ? ' — keep it going tomorrow' : ''}`);
    await load();
    const m = document.getElementById('vote-msg');
    m.textContent = res.reward === 'sent' ? `Thanks ${username}! Your reward is on its way in-game.`
      : res.reward === 'failed' ? `Thanks ${username}! Your vote counted, but the server could not be reached for rewards.`
      : `Thanks for voting, ${username}! Come back tomorrow.`;
    m.className = 'msg ok show';
  } catch (err) {
    msg.textContent = err.message;
    msg.className = 'msg err show';
    if (err.data?.nextVoteAt) btn.textContent = `Vote again in ${timeUntil(err.data.nextVoteAt)}`;
    else { btn.disabled = false; captcha.reset(); }
  }
}

// report dialog
document.getElementById('report-form').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = document.getElementById('report-msg');
  try {
    await api(`/api/servers/${id}/reports`, { method: 'POST', body: { reason: document.getElementById('r-reason').value, details: document.getElementById('r-details').value } });
    document.getElementById('report-dialog').close();
    toast('Report sent', 'An admin will take a look', '/img/star.png');
  } catch (err) { msg.textContent = err.message; msg.classList.add('show'); }
});
document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));

async function load() {
  try {
    data = await api(`/api/servers/${id}`);
    render();
  } catch (err) {
    detailEl.innerHTML = `<div class="empty">${err.status === 404 ? 'This server does not exist or was removed.' : esc(err.message)}</div>`;
  }
}

(async () => {
  ({ meta, me } = await renderChrome());
  document.getElementById('r-reason').innerHTML = meta.reportReasons.map(r => `<option>${esc(r)}</option>`).join('');
  await load();
  fetch(`/api/servers/${id}/hit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'view', ref: document.referrer }) }).catch(() => {});
  if (location.hash === '#vote') document.getElementById('vote')?.scrollIntoView({ block: 'center' });
  let rt;
  window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => data && drawChart(data.history), 150); });
})();
