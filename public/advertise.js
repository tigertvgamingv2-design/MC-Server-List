const root = document.getElementById('market');

function render(m, me) {
  const a = m.gold.auction;
  const periodName = m.gold.period === 'week' ? 'week' : 'month';
  const cta = (hash, label, cls = 'btn-primary') => me
    ? `<a class="btn ${cls}" href="/dashboard#promote">${label}</a>`
    : `<a class="btn ${cls}" href="/register?next=${encodeURIComponent('/dashboard#promote')}">Register to ${label.toLowerCase()}</a>`;

  root.innerHTML = `
    <section class="panel product gold-panel" id="gold">
      <div class="product-head">
        <div>
          <h2 class="panel-title"><i data-icon="star"></i>Gold slots #1–3 · Auction</h2>
          <p class="muted" style="margin:0">The top of the list, above everything else, with a gold frame and shimmer. A new auction runs every ${periodName}: the <strong>3 highest bids win</strong>. Losing bids are refunded to your wallet automatically.</p>
        </div>
        ${cta('gold', 'Place a bid', 'btn-gold')}
      </div>

      <div class="auction-meta">
        <div class="stat"><span>Auction for</span><strong class="stat-text">${fmtDate(a.periodStart)} – ${fmtDate(a.periodEnd - 1)}</strong></div>
        <div class="stat"><span>Bidding closes in</span><strong data-countdown="${a.endsAt}">${countdown(a.endsAt)}</strong></div>
        <div class="stat"><span>Bid to win a slot</span><strong>${money(a.minToWin)}</strong></div>
        <div class="stat"><span>Starting bid / step</span><strong class="stat-text">${money(m.gold.minBid)} / +${money(m.gold.increment)}</strong></div>
      </div>

      <div class="table-wrap"><table>
        <thead><tr><th>#</th><th>Server</th><th>Bid</th><th>Status</th></tr></thead>
        <tbody>${a.bids.length ? a.bids.map(b => `<tr class="${b.winning ? 'winning' : ''}">
          <td class="mono">${b.rank}</td>
          <td><a href="/server/${b.serverId}">${esc(b.serverName)}</a></td>
          <td><strong>${money(b.amount)}</strong></td>
          <td>${b.winning ? `<span class="chip chip-static chip-gold">Winning gold #${b.rank}</span>` : '<span class="muted">Outbid</span>'}</td>
        </tr>`).join('') : `<tr><td colspan="4" class="muted" style="text-align:center;padding:22px">No bids yet. Bid ${money(m.gold.minBid)} and the slot is yours.</td></tr>`}
        </tbody></table></div>
      <p class="hint">A bid in the last 10 minutes extends the auction by 10 minutes, so there's no last-second sniping. Ties go to whoever bid first.</p>

      ${m.gold.current.length ? `<div class="label" style="margin-top:14px">Gold right now${m.gold.currentPeriodEnd ? ` (until ${fmtDate(m.gold.currentPeriodEnd)})` : ''}</div>
        <div class="meta-row" style="margin-top:8px">${m.gold.current.map(g => `<a class="chip chip-gold" href="/server/${g.serverId}">#${g.position} ${esc(g.serverName)}</a>`).join('')}</div>` : ''}
    </section>

    <section class="panel product" id="sponsor">
      <div class="product-head">
        <div>
          <h2 class="panel-title"><i data-icon="gem"></i>Sponsored slots #1–5 · Fixed price</h2>
          <p class="muted" style="margin:0">Shown right under the gold servers with a purple enchanted shimmer. Pick a slot and book it by the week. If a slot is taken, your booking starts as soon as it frees up.</p>
        </div>
        ${cta('sponsor', 'Book a slot')}
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Slot</th><th>Price</th><th>Now showing</th><th>Next available</th></tr></thead>
        <tbody>${m.sponsor.map(s => `<tr>
          <td><span class="chip chip-static chip-ench">Sponsored #${s.position}</span></td>
          <td><strong>${money(s.price)}</strong> <span class="muted">/ week</span></td>
          <td>${s.current ? `<a href="/server/${s.current.serverId}">${esc(s.current.serverName)}</a> <span class="muted">until ${fmtDate(s.current.until)}</span>` : '<span style="color:var(--green-hi)">Available</span>'}</td>
          <td>${s.nextFree <= Date.now() + 60_000 ? '<strong style="color:var(--green-hi)">Now</strong>' : fmtDateTime(s.nextFree)}</td>
        </tr>`).join('')}</tbody></table></div>
    </section>

    <section class="panel product" id="ads">
      <div class="product-head">
        <div>
          <h2 class="panel-title"><i data-icon="grass-side"></i>Banner ads</h2>
          <p class="muted" style="margin:0">Advertise anything Minecraft-related: your server, plugin, host or store. One ad per space at a time, booked by the week, with impression and click stats in your dashboard.</p>
        </div>
        ${cta('ads', 'Buy an ad')}
      </div>
      <div class="ad-cards">${m.ads.map(p => `
        <div class="ad-card">
          <div class="ad-mock ad-mock-${p.key}"><span>${p.size}</span></div>
          <h3>${esc(p.name)}</h3>
          <p class="muted">${esc(p.where)}</p>
          <div class="side-stat"><span>Price</span><strong>${money(p.price)}/wk</strong></div>
          <div class="side-stat"><span>Next available</span><span>${p.nextFree <= Date.now() + 60_000 ? '<strong style="color:var(--green-hi)">Now</strong>' : fmtDateTime(p.nextFree)}</span></div>
        </div>`).join('')}
      </div>
    </section>

    ${m.highlight?.enabled ? `<section class="panel product offer-panel" id="highlight">
      <div class="product-head">
        <div>
          <h2 class="panel-title"><i data-icon="star"></i>New member offer: gold highlight</h2>
          <p class="muted" style="margin:0">New here? In your account's first <strong>${m.highlight.windowDays} days</strong> you can make <strong>one</strong> of your servers glow gold in the list for <strong>${m.highlight.days} days</strong>, for just <strong>${money(m.highlight.price)}</strong>. It keeps its rank but stands out with a gold frame and a ★ Highlighted badge.</p>
        </div>
        ${cta('highlight', 'Get highlighted', 'btn-gold')}
      </div>
    </section>` : ''}

    <section class="panel product">
      <h2 class="panel-title">How paying works</h2>
      <ol class="steps">
        <li><strong>Add credit to your wallet</strong> in the dashboard${(() => { const ms = m.payments?.methods || []; const names = { stripe: 'card (Stripe)', tebex: 'Tebex', manual: 'PayPal / bank transfer' }; return ms.length ? ' by ' + ms.map(k => names[k]).join(', ') : '. Online payments are not set up yet, so contact the admin to add credit'; })()}.</li>
        <li><strong>Spend it on promotions.</strong> Sponsored slots and ads are charged when you book. Gold bids are held until the auction closes.</li>
        <li><strong>Automatic refunds.</strong> Outbid gold bids and rejected ads go straight back to your wallet.</li>
      </ol>
      <div style="margin-top:14px">${cta('', 'Open my dashboard')}</div>
    </section>`;
}

(async () => {
  const { me } = await renderChrome('advertise');
  try {
    render(await api('/api/market'), me);
    if (location.hash) document.querySelector(location.hash)?.scrollIntoView({ block: 'start' });
  } catch (err) {
    root.innerHTML = `<div class="empty">Could not load: ${esc(err.message)}</div>`;
  }
})();
