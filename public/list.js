const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const state = {
  q: params.get('q') || '',
  category: params.get('category') || '',
  version: params.get('version') || '',
  country: params.get('country') || '',
  edition: params.get('edition') || '',
  online: params.get('online') === '1',
  sort: params.get('sort') || 'votes',
  page: parseInt(params.get('page'), 10) || 1,
};
let meta = null;


// mode: 'gold' | 'sponsor' | undefined
function row(s, mode) {
  const st = s.status;
  const fav = st?.favicon ? `<img class="favicon" src="${st.favicon}" alt="">` : '';
  const rank = mode === 'gold'
    ? `<div class="rank rank-gold">${s.slot}<small>GOLD</small></div>`
    : mode === 'sponsor'
      ? `<div class="rank rank-sponsor">${s.slot}<small>SPONSOR</small></div>`
      : `<div class="rank rank-${s.rank}">${s.rank}<small>RANK</small></div>`;
  return `
    <article class="server-row ${mode || (s.promo?.highlight ? 'highlight' : '')}">
      ${mode === 'gold' ? `<span class="sponsor-ribbon ribbon-gold">GOLD #${s.slot}</span>` : mode === 'sponsor' ? `<span class="sponsor-ribbon">SPONSORED</span>` : ''}
      ${rank}
      <div class="server-main">
        <a class="banner" href="/server/${s.id}" aria-label="${esc(s.name)}">${bannerHtml(s)}</a>
        <div class="server-title">
          ${fav}<a class="name" href="/server/${s.id}">${esc(s.name)}</a>${verifiedBadge(s)}
          ${flagHtml(s.country, meta?.countries)}
          ${s.version ? `<span class="chip chip-static">${esc(s.version)}</span>` : ''}
          ${s.promo?.highlight && !mode ? '<span class="chip chip-static chip-gold highlight-chip" title="Premium gold highlight">★ Highlighted</span>' : ''}
          ${s.rewards ? '<span class="chip chip-static chip-gold" title="Get in-game rewards for voting">Vote rewards</span>' : ''}
        </div>
        <div class="meta-row">
          ${ipButtons(s)}
          ${compareButton(s)}
          ${s.categories.map(c => `<button class="chip" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
        </div>
      </div>
      <div class="server-side">
        ${xpHtml(st)}
        <div class="side-stat"><span style="display:flex;gap:6px;align-items:center"><i data-icon="gem"></i>Votes</span><strong>${fmt(s.votesMonth)}</strong></div>
        <div class="side-stat">${heartsHtml(s.rating.avg)}<span class="muted">${s.rating.count ? `(${s.rating.count})` : ''}</span></div>
        <a class="btn btn-primary btn-sm" href="/server/${s.id}#vote">Vote</a>
      </div>
    </article>`;
}

function syncUrl() {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) {
    if (k === 'online') { if (v) p.set('online', '1'); }
    else if (k === 'sort') { if (v !== 'votes') p.set(k, v); }
    else if (k === 'page') { if (v > 1) p.set(k, v); }
    else if (v) p.set(k, v);
  }
  history.replaceState(null, '', p.toString() ? `/?${p}` : '/');
  return p;
}

function renderCats() {
  $('f-cats').innerHTML = [`<button class="chip ${state.category ? '' : 'active'}" data-cat="">All</button>`]
    .concat(meta.categories.map(c => `<button class="chip ${c === state.category ? 'active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`))
    .join('');
}

function renderPagination(page, pages) {
  if (pages <= 1) { $('pagination').innerHTML = ''; return; }
  const nums = new Set([1, pages, page - 1, page, page + 1].filter(n => n >= 1 && n <= pages));
  let html = `<button class="btn btn-sm" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''}>‹ Prev</button>`;
  let last = 0;
  for (const n of [...nums].sort((a, b) => a - b)) {
    if (n - last > 1) html += '<span class="btn btn-sm disabled">…</span>';
    html += `<button class="btn btn-sm ${n === page ? 'current' : ''}" data-page="${n}">${n}</button>`;
    last = n;
  }
  html += `<button class="btn btn-sm" data-page="${page + 1}" ${page === pages ? 'disabled' : ''}>Next ›</button>`;
  $('pagination').innerHTML = html;
}

async function load() {
  const p = syncUrl();
  renderCats();
  try {
    const data = await api(`/api/servers?${p}`);
    state.page = data.page;
    const filtered = state.q || state.category || state.version || state.country || state.edition || state.online;
    const showPromo = data.page === 1 && !filtered;
    // Server of the week
    $('sotw-wrap').classList.toggle('hidden', !(showPromo && data.sotw));
    if (showPromo && data.sotw) {
      const w = data.sotw;
      $('sotw').innerHTML = `<a class="sotw-card" href="/server/${w.id}">
        <div class="sotw-badge">${icon('crown')}<span>Server of the week</span></div>
        <div class="banner">${bannerHtml(w)}</div>
        <div class="sotw-info">
          <strong>${esc(w.name)}</strong>${verifiedBadge(w)}
          <p>${esc(w.description || 'One of the most-voted servers on the list last week.')}</p>
          <div class="meta-row">${w.categories.slice(0, 4).map(c => `<span class="chip chip-static">${esc(c)}</span>`).join('')}
            ${w.status?.online ? `<span class="chip chip-static" style="color:var(--green-hi)">● ${fmt(w.status.players.online)} online</span>` : ''}
            ${w.sotw.votes ? `<span class="chip chip-static chip-gold">${fmt(w.sotw.votes)} votes last week</span>` : ''}</div>
        </div>
      </a>`;
    }
    // Gold: always show 3 positions so open slots advertise themselves
    $('gold-wrap').classList.toggle('hidden', !showPromo);
    if (showPromo) {
      const bySlot = new Map(data.gold.map(s => [s.slot, s]));
      $('gold').innerHTML = [1, 2, 3].map(n => bySlot.has(n) ? row(bySlot.get(n), 'gold')
        : `<a class="promo-empty gold" href="/advertise#gold"><span class="rank rank-gold">${n}<small>GOLD</small></span><span><strong>Gold slot #${n} is open</strong><br>Win it in the auction and sit at the very top of the list.</span><span class="btn btn-gold btn-sm">Place a bid</span></a>`).join('');
    }
    $('sponsor-wrap').classList.toggle('hidden', !showPromo);
    if (showPromo) {
      const open = 5 - data.sponsored.length;
      $('sponsored').innerHTML = data.sponsored.map(s => row(s, 'sponsor')).join('') + (open > 0
        ? `<a class="promo-empty" href="/advertise#sponsor"><span class="rank rank-sponsor">+</span><span><strong>${open} sponsored slot${open > 1 ? 's' : ''} available</strong><br>Book a fixed spot for your server, by the week.</span><span class="btn btn-primary btn-sm">Book a slot</span></a>` : '');
    }
    $('count').textContent = `${fmt(data.total)} server${data.total === 1 ? '' : 's'}${filtered ? ' found' : ''}`;
    $('list').innerHTML = data.servers.length
      ? data.servers.map(s => row(s)).join('')
      : `<div class="empty">${filtered ? 'No servers match those filters.<br><br><button class="btn" id="clear-filters">Clear filters</button>' : 'No servers listed yet.<br><br><a class="btn btn-primary" href="/dashboard#add">Add the first one</a>'}</div>`;
    renderPagination(data.page, data.pages);
  } catch (err) {
    $('list').innerHTML = `<div class="empty">Could not load servers: ${esc(err.message)}</div>`;
  }
}

function set(changes) {
  Object.assign(state, { page: 1 }, changes);
  load();
}

async function init() {
  ({ meta } = await renderChrome('home'));
  const t = meta.totals || {};
  $('hero-stats').innerHTML = `
    <span class="hero-stat"><i data-icon="box"></i><strong>${fmt(t.servers)}</strong> servers</span>
    <span class="hero-stat"><i data-icon="users"></i><strong>${fmt(t.players)}</strong> players online</span>
    <span class="hero-stat"><i data-icon="vote"></i><strong>${fmt(t.votesMonth)}</strong> votes this month</span>`;
  $('f-version').innerHTML += meta.versions.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  $('f-country').innerHTML += Object.entries(meta.countries).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([code, name]) => `<option value="${code}">${esc(name)}</option>`).join('');

  $('q').value = state.q;
  $('f-edition').value = state.edition;
  $('f-version').value = state.version;
  $('f-country').value = state.country;
  $('f-online').checked = state.online;
  $('sort').value = state.sort;

  $('filters-toggle').addEventListener('click', () => {
    const open = $('filters').classList.toggle('open');
    $('filters-toggle').setAttribute('aria-expanded', open);
  });
  $('search-form').addEventListener('submit', e => { e.preventDefault(); set({ q: $('q').value.trim() }); });
  let debounce;
  $('q').addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => set({ q: $('q').value.trim() }), 300); });
  $('f-edition').addEventListener('change', e => set({ edition: e.target.value }));
  $('f-version').addEventListener('change', e => set({ version: e.target.value }));
  $('f-country').addEventListener('change', e => set({ country: e.target.value }));
  $('f-online').addEventListener('change', e => set({ online: e.target.checked }));
  $('sort').addEventListener('change', e => set({ sort: e.target.value }));

  document.addEventListener('click', e => {
    const cat = e.target.closest('[data-cat]');
    if (cat) { set({ category: cat.dataset.cat === state.category ? '' : cat.dataset.cat }); return; }
    const pg = e.target.closest('[data-page]');
    if (pg && !pg.disabled) { state.page = +pg.dataset.page; load(); window.scrollTo({ top: $('count').offsetTop - 100, behavior: 'smooth' }); return; }
    if (e.target.id === 'clear-filters') {
      Object.assign(state, { q: '', category: '', version: '', country: '', edition: '', online: false });
      $('q').value = ''; $('f-edition').value = ''; $('f-version').value = ''; $('f-country').value = ''; $('f-online').checked = false;
      load();
    }
  });

  load();
  adSlot($('ad-top'), 'top');
  adSlot($('ad-side'), 'side');
  setInterval(() => { if (state.sort !== 'random') load(); }, 90_000);
}

init();
