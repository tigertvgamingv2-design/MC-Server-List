const view = document.getElementById('view');
const nav = document.getElementById('dash-nav');
let meta, me, overview = null;

// ---------- navigation ----------
function route() {
  const [name, arg] = (location.hash.slice(1) || 'servers').split('/');
  return { name, arg };
}

function renderNav() {
  const { name } = route();
  const item = (hash, label, count) =>
    `<a class="btn ${name === hash ? 'current' : ''}" href="#${hash}">${label}${count ? `<span class="count">${count}</span>` : ''}</a>`;
  nav.innerHTML = `
    ${item('servers', 'My servers')}
    ${item('add', '+ Add server')}
    ${item('promote', '★ Promote')}
    ${item('wallet', 'Wallet')}
    ${item('account', 'Account')}
    ${me.role === 'admin' ? '<div class="sep">ADMIN</div><a class="btn btn-gold" href="/admin">⚙ Admin panel</a>' : ''}`;
}

const ADMIN_ROUTES = ['all', 'users', 'reports', 'reviews', 'settings', 'sales'];

async function show() {
  const { name, arg } = route();
  if (ADMIN_ROUTES.includes(name)) { location.href = '/admin#' + (name === 'all' ? 'servers' : name); return; }
  renderNav();
  window.scrollTo(0, 0);
  try {
    if (name === 'add') return await editor(null);
    if (name === 'edit') return await editor(arg);
    if (name === 'account') return await account();
    if (name === 'promote') return await promote();
    if (name === 'wallet') return await wallet();
    return await serverTable(false);
  } catch (err) {
    handleError(err);
  }
}

function handleError(err) {
  if (err.status === 401) { location.href = `/login?next=${encodeURIComponent('/dashboard' + location.hash)}`; return; }
  toast('Something went wrong', err.message, '/img/heart-empty.png');
}

const statusCell = s => `<span style="white-space:nowrap">${statusCellInner(s)}</span>`;
const statusCellInner = s => !s.status ? '<span class="muted">…</span>'
  : s.status.online ? `<span style="color:var(--green-hi)">● ${fmt(s.status.players.online)}/${fmt(s.status.players.max)}</span>`
  : '<span style="color:var(--red)">● Offline</span>';

// ---------- server table ----------
async function serverTable(all) {
  const { servers } = await api(`/api/my/servers${all ? '?all=1' : ''}`);
  const offer = all ? null : (await api('/api/market/mine').catch(() => null))?.highlight;
  servers.sort((a, b) => (a.approved - b.approved) || (a.rank || 1e9) - (b.rank || 1e9));
  const votes = servers.reduce((n, s) => n + s.votesMonth, 0);
  const online = servers.filter(s => s.status?.online).length;
  const players = servers.reduce((n, s) => n + (s.status?.online ? s.status.players.online : 0), 0);

  view.innerHTML = `
    <div class="dash-head">
      <h1>${all ? 'All servers' : 'My servers'}</h1>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${all ? '<button class="btn" id="refresh-btn">Ping all now</button>' : ''}
        <a class="btn btn-primary" href="#add">+ Add server</a>
      </div>
    </div>
    ${offer?.eligible && servers.some(s => s.approved) ? `<a class="msg info show offer-nudge" href="#promote">★ <strong>New member offer:</strong> highlight one of your servers in gold for ${offer.days} days for ${money(offer.price)}. Only for your first ${offer.windowDays} days. Get it →</a>` : ''}
    ${all && overview ? `<div class="stats">
      <div class="stat"><span>Users</span><strong>${fmt(overview.counts.users)}</strong></div>
      <div class="stat"><span>Servers</span><strong>${fmt(overview.counts.servers)}</strong></div>
      <div class="stat"><span>Pending</span><strong>${fmt(overview.counts.pending)}</strong></div>
      <div class="stat"><span>Votes this month</span><strong>${fmt(overview.counts.votesMonth)}</strong></div>
    </div>` : `<div class="stats">
      <div class="stat"><span>Servers</span><strong>${servers.length}</strong></div>
      <div class="stat"><span>Online now</span><strong>${online}</strong></div>
      <div class="stat"><span>Players now</span><strong>${fmt(players)}</strong></div>
      <div class="stat"><span>Votes this month</span><strong>${fmt(votes)}</strong></div>
    </div>`}
    ${servers.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Rank</th><th>Banner</th><th>Server</th><th>Status</th><th>Votes</th>${all ? '<th>Owner</th>' : ''}<th></th></tr></thead>
      <tbody>${servers.map(s => `
        <tr>
          <td class="mono">${s.rank ? '#' + s.rank : '—'}</td>
          <td><div class="thumb">${bannerHtml(s)}</div></td>
          <td>
            <a href="/server/${s.id}" target="_blank" style="font-weight:600">${esc(s.name)}</a>
            <div class="mono muted">${esc(address(s))}</div>
            <div class="meta-row" style="margin-top:4px">
              ${!s.approved ? '<span class="chip chip-static chip-red">Pending</span>' : ''}
              ${s.promo?.gold ? `<span class="chip chip-static chip-gold">★ Gold #${s.promo.gold}</span>` : ''}
              ${s.promo?.sponsor ? `<span class="chip chip-static chip-ench">Sponsored #${s.promo.sponsor}</span>` : ''}
              ${s.votifier?.enabled ? `<span class="chip chip-static ${s.votifierLast && !s.votifierLast.ok ? 'chip-red' : 'chip-gold'}" title="${esc(s.votifierLast?.error || 'Votifier enabled')}">Votifier${s.votifierLast && !s.votifierLast.ok ? ' error' : ''}</span>` : ''}
            </div>
          </td>
          <td>${statusCell(s)}</td>
          <td>${fmt(s.votesMonth)} <span class="muted">/ ${fmt(s.votesTotal)}</span></td>
          ${all ? `<td>${esc(s.owner || '—')}</td>` : ''}
          <td class="actions">
            ${all && !s.approved ? `<button class="btn btn-sm btn-primary" data-approve="${s.id}">Approve</button>` : ''}
            ${!all && s.approved ? `<a class="btn btn-sm btn-gold" href="#promote" title="Promote">★</a>` : ''}
            <a class="btn btn-sm" href="#edit/${s.id}">Edit</a>
            ${all ? `<button class="btn btn-sm" data-reset="${s.id}" data-name="${esc(s.name)}" title="Reset votes">Reset</button>` : ''}
            <button class="btn btn-sm btn-danger" data-delete="${s.id}" data-name="${esc(s.name)}">Delete</button>
          </td>
        </tr>`).join('')}
      </tbody></table></div>`
    : `<div class="empty">${all ? 'No servers yet.' : "You haven't listed a server yet."}<br><br><a class="btn btn-primary" href="#add">+ Add your server</a></div>`}`;

  document.getElementById('refresh-btn')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Pinging…';
    await api('/api/admin/refresh-status', { method: 'POST' }).catch(handleError);
    show();
  });
}

view.addEventListener('click', async e => {
  const t = e.target.closest('button');
  if (!t) return;
  const d = t.dataset;
  try {
    if (d.delete) {
      if (!confirm(`Delete "${d.name}"? Its votes, reviews and stats are removed too. This can't be undone.`)) return;
      await api(`/api/my/servers/${d.delete}`, { method: 'DELETE' });
      toast('Server deleted', d.name, '/img/heart-empty.png');
      show();
    } else if (d.approve) {
      await api(`/api/admin/servers/${d.approve}`, { method: 'PATCH', body: { approved: true } });
      toast('Server approved'); show();
    } else if (d.reset) {
      if (!confirm(`Reset all votes for "${d.name}" to 0?`)) return;
      await api(`/api/admin/servers/${d.reset}/reset-votes`, { method: 'POST' });
      toast('Votes reset'); show();
    }
  } catch (err) { handleError(err); }
});

// ---------- server editor ----------
async function editor(id) {
  const s = id ? (await api(`/api/my/servers/${id}`)).server : null;
  const v = s?.votifier || { enabled: false, host: '', port: 8192, token: '', publicKey: '' };
  let banner = { data: null, url: '', remove: false, current: s?.banner || '' };
  const origin = location.origin;

  view.innerHTML = `
    <div class="dash-head"><h1>${s ? `Edit ${esc(s.name)}` : 'Add your server'}</h1>
      ${s ? `<a class="btn" href="/server/${s.id}" target="_blank">View page ↗</a>` : ''}</div>
    ${!s && meta.requireApproval ? '<div class="msg info show" style="margin-bottom:16px">New servers are reviewed by an admin before they appear in the list.</div>' : ''}
    <form id="server-form" novalidate>
      <section class="panel form-section">
        <h2 class="panel-title">Basics</h2>
        <div class="form-grid">
          <div class="field full"><label for="f-name">Server name *</label><input id="f-name" maxlength="50" required value="${esc(s?.name || '')}"></div>
          <div class="field"><label for="f-edition">Edition</label>
            <select id="f-edition">
              <option value="java">Java Edition</option><option value="bedrock">Bedrock Edition</option><option value="both">Java + Bedrock (Geyser)</option>
            </select></div>
          <div class="field"><label for="f-ip">Server address *</label><input id="f-ip" placeholder="play.example.com" required value="${esc(s?.ip || '')}"><small>No http:// and no port.</small></div>
          <div class="field java-only"><label for="f-port">Java port</label><input id="f-port" type="number" min="1" max="65535" placeholder="25565" value="${s && s.port !== 25565 ? s.port : ''}"></div>
          <div class="field bedrock-only"><label for="f-bport">Bedrock port</label><input id="f-bport" type="number" min="1" max="65535" placeholder="19132" value="${s && s.bedrockPort !== 19132 ? s.bedrockPort : ''}"></div>
          <div class="field"><label for="f-version">Version</label><input id="f-version" maxlength="40" placeholder="1.8 – 26.x" value="${esc(s?.version || '')}"></div>
          <div class="field"><label for="f-country">Server location</label>
            <select id="f-country"><option value="">Not specified</option>${Object.entries(meta.countries).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => `<option value="${c}">${esc(n)}</option>`).join('')}</select></div>
        </div>
      </section>

      <section class="panel form-section">
        <h2 class="panel-title">Game modes <span class="muted" style="font-size:14px;font-weight:400" id="cat-count"></span></h2>
        <div class="cat-picker" id="cat-picker">${meta.categories.map(c => `<button type="button" class="chip ${s?.categories.includes(c) ? 'active' : ''}" data-pick="${esc(c)}">${esc(c)}</button>`).join('')}</div>
      </section>

      <section class="panel form-section banner-picker">
        <h2 class="panel-title">Banner</h2>
        <div class="banner" id="banner-preview"></div>
        <div id="banner-fetch-preview" style="display:none; margin:12px 0; padding:12px; background:#f5f5f5; border-radius:4px;">
          <div class="label" style="margin-bottom:8px; font-weight:600">Found banner from external site:</div>
          <img id="banner-fetch-img" src="" alt="Preview" style="max-width:100%; max-height:120px; margin-bottom:8px; border-radius:3px;">
          <div class="row" style="gap:8px;">
            <button type="button" class="btn btn-sm" id="banner-fetch-accept" style="background:#4CAF50; color:white">✓ Use this banner</button>
            <button type="button" class="btn btn-sm btn-danger" id="banner-fetch-reject">✕ Reject</button>
          </div>
        </div>
        <div id="banner-fetch-loading" style="display:none; padding:8px; text-align:center; color:#666;">Searching minecraftservers.gg, AnyServer, and other lists...</div>
        <div class="row">
          <label class="btn btn-sm" for="f-banner-file">Upload image</label>
          <input id="f-banner-file" type="file" accept="image/png,image/jpeg,image/gif,image/webp">
          <input id="f-banner-url" type="url" placeholder="…or paste an image URL" style="flex:1;min-width:200px" value="${esc(s?.banner && !s.banner.startsWith('/uploads/') ? s.banner : '')}">
          <button type="button" class="btn btn-sm" id="banner-fetch" title="Search minecraftservers.gg, AnyServer, and other server lists">🔍 Fetch</button>
          <button type="button" class="btn btn-sm btn-danger" id="banner-remove">Remove</button>
        </div>
        <p class="hint">468×60 recommended. PNG, JPG, GIF or WEBP, up to 2 MB. 
          <strong>Fetch</strong> searches external server lists (minecraftservers.gg, AnyServer, etc) if your server is listed there.
          Or upload manually / paste a direct image URL.</p>
      </section>

      <section class="panel form-section">
        <h2 class="panel-title">Description</h2>
        <textarea id="f-description" maxlength="8000" style="min-height:220px" placeholder="Tell players what makes your server special: game modes, features, events, staff, rules…">${esc(s?.description || '')}</textarea>
      </section>

      <section class="panel form-section">
        <h2 class="panel-title">Links</h2>
        <div class="form-grid">
          <div class="field"><label for="f-website">Website</label><input id="f-website" type="url" placeholder="https://" value="${esc(s?.website || '')}"></div>
          <div class="field"><label for="f-discord">Discord invite</label><input id="f-discord" type="url" placeholder="https://discord.gg/…" value="${esc(s?.discord || '')}"></div>
          <div class="field"><label for="f-store">Store</label><input id="f-store" type="url" placeholder="https://store.example.com" value="${esc(s?.store || '')}"></div>
          <div class="field"><label for="f-youtube">YouTube trailer</label><input id="f-youtube" placeholder="https://youtube.com/watch?v=…" value="${s?.youtube ? 'https://youtu.be/' + esc(s.youtube) : ''}"></div>
        </div>
      </section>

      <section class="panel form-section">
        <h2 class="panel-title"><i data-icon="gem"></i>Vote rewards (Votifier)</h2>
        <p class="hint" style="margin-top:0">Install <strong>NuVotifier</strong> on your server to give players in-game rewards when they vote. Use a v2 token (recommended) or the v1 public key.</p>
        <label class="check" style="margin-bottom:12px"><input type="checkbox" id="v-enabled" ${v.enabled ? 'checked' : ''}> Send votes to my server</label>
        <div class="form-grid" id="v-fields">
          <div class="field"><label for="v-host">Votifier host</label><input id="v-host" placeholder="Same as server address" value="${esc(v.host)}"></div>
          <div class="field"><label for="v-port">Votifier port</label><input id="v-port" type="number" placeholder="8192" value="${v.port || ''}"></div>
          <div class="field full"><label for="v-token">Token (NuVotifier v2)</label><input id="v-token" class="mono" autocomplete="off" placeholder="From plugins/Votifier/config.yml → tokens.default" value="${esc(v.token)}"></div>
          <div class="field full"><label for="v-key">Public key (v1)</label><textarea id="v-key" class="mono" style="min-height:80px" placeholder="Contents of plugins/Votifier/rsa/public.key">${esc(v.publicKey)}</textarea></div>
          ${s ? `<div class="field full"><label>Send a test vote</label>
            <div class="key-row"><input id="v-test-name" placeholder="Minecraft username" maxlength="16"><button type="button" class="btn" id="v-test">Test vote</button></div>
            <small>Save your changes first. ${s.votifierLast ? (s.votifierLast.ok ? `Last delivery succeeded ${timeAgo(s.votifierLast.at)}.` : `Last delivery failed ${timeAgo(s.votifierLast.at)}: ${esc(s.votifierLast.error)}`) : ''}</small></div>` : ''}
        </div>
      </section>

      ${s ? `<section class="panel form-section">
        <h2 class="panel-title">Widgets &amp; API</h2>
        <div class="stack">
          <div class="label">Status banner — paste on your website or forum</div>
          <img src="/widget/${s.id}.svg?${Date.now()}" alt="" style="max-width:468px;width:100%;image-rendering:auto">
          <textarea class="embed-code" readonly>&lt;a href="${origin}/server/${s.id}"&gt;&lt;img src="${origin}/widget/${s.id}.svg" alt="${esc(s.name)}"&gt;&lt;/a&gt;</textarea>
          <div class="label">Vote link</div>
          <div class="key-row"><input readonly value="${origin}/server/${s.id}#vote"><button type="button" class="btn" data-copy="${origin}/server/${s.id}#vote">Copy</button></div>
          <div class="label">API key <span class="muted">(keep secret)</span></div>
          <div class="key-row"><input readonly id="api-key" value="${esc(s.apiKey)}"><button type="button" class="btn" id="copy-key">Copy</button><button type="button" class="btn btn-danger" id="regen-key">Regenerate</button></div>
          <p class="hint" style="margin:0">Check if a player voted today (for plugins without Votifier):<br>
            <code class="inline">GET ${origin}/api/v1/vote?key=API_KEY&amp;username=Steve</code><br>
            Server stats: <code class="inline">GET ${origin}/api/v1/server?key=API_KEY</code></p>
        </div>
      </section>` : ''}

      <div class="msg err" id="form-msg" style="margin-bottom:10px"></div>
      <div class="form-actions">
        <a class="btn" href="#servers">Cancel</a>
        <button type="submit" class="btn btn-primary btn-lg" id="save-btn">${s ? 'Save changes' : 'Add server'}</button>
      </div>
    </form>`;

  const $ = id => document.getElementById(id);
  $('f-edition').value = s?.edition || 'java';
  $('f-country').value = s?.country || '';

  const syncEdition = () => {
    const ed = $('f-edition').value;
    document.querySelectorAll('.java-only').forEach(el => el.classList.toggle('hidden', ed === 'bedrock'));
    document.querySelectorAll('.bedrock-only').forEach(el => el.classList.toggle('hidden', ed === 'java'));
  };
  $('f-edition').addEventListener('change', syncEdition);
  syncEdition();

  const syncVot = () => $('v-fields').classList.toggle('hidden', !$('v-enabled').checked);
  $('v-enabled').addEventListener('change', syncVot);
  syncVot();

  const picked = () => [...document.querySelectorAll('#cat-picker .chip.active')].map(b => b.dataset.pick);
  const syncCats = () => { $('cat-count').textContent = `(${picked().length}/5)`; };
  $('cat-picker').addEventListener('click', e => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    if (!b.classList.contains('active') && picked().length >= 5) { toast('Up to 5 game modes', 'Unselect one first', '/img/heart-empty.png'); return; }
    b.classList.toggle('active');
    syncCats();
  });
  syncCats();

  const preview = () => {
    const src = banner.data || banner.url || (banner.remove ? '' : banner.current);
    $('banner-preview').innerHTML = src ? `<img src="${esc(src)}" alt="Banner preview">` : `<div class="banner-placeholder">${esc($('f-name').value || 'Your server')}</div>`;
  };
  $('f-name').addEventListener('input', preview);
  $('f-banner-file').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast('Banner too big', 'Max 2 MB', '/img/heart-empty.png'); e.target.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => { banner = { ...banner, data: reader.result, url: '', remove: false }; $('f-banner-url').value = ''; preview(); };
    reader.readAsDataURL(file);
  });
  $('f-banner-url').addEventListener('input', e => { banner = { ...banner, url: e.target.value.trim(), data: null, remove: false }; $('f-banner-file').value = ''; preview(); });
  $('banner-remove').addEventListener('click', () => { banner = { ...banner, data: null, url: '', remove: true }; $('f-banner-url').value = ''; $('f-banner-file').value = ''; preview(); });
  $('banner-fetch').addEventListener('click', async e => {
    e.target.disabled = true;
    $('banner-fetch-loading').style.display = 'block';
    $('banner-fetch-preview').style.display = 'none';
    try {
      const res = await api(`/api/my/servers/${s.id}/fetch-banner`, { method: 'POST' });
      if (res.ok && res.banner) {
        $('banner-fetch-img').src = res.banner;
        $('banner-fetch-loading').style.display = 'none';
        $('banner-fetch-preview').style.display = 'block';
        $('banner-fetch-accept').onclick = () => {
          banner = { ...banner, url: res.banner, data: null, remove: false };
          $('f-banner-url').value = res.banner;
          $('banner-fetch-preview').style.display = 'none';
          preview();
          toast('Banner updated!', 'Don\'t forget to save', '/img/gem.png');
        };
        $('banner-fetch-reject').onclick = () => {
          $('banner-fetch-preview').style.display = 'none';
        };
      }
    } catch (err) { 
      $('banner-fetch-loading').style.display = 'none';
      toast('Banner not found on external lists', 'Try uploading manually or pasting a URL from your server host', '/img/heart-empty.png'); 
    }
    e.target.disabled = false;
  });
  preview();

  $('v-test')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await api(`/api/my/servers/${s.id}/test-vote`, { method: 'POST', body: { username: $('v-test-name').value.trim() } });
      toast('Test vote delivered!', 'Check your server console', '/img/gem.png');
    } catch (err) { toast('Test vote failed', err.message, '/img/heart-empty.png'); }
    e.target.disabled = false;
  });
  $('copy-key')?.addEventListener('click', () => { navigator.clipboard.writeText($('api-key').value); toast('API key copied'); });
  $('regen-key')?.addEventListener('click', async () => {
    if (!confirm('Generate a new API key? The old one stops working immediately.')) return;
    const { apiKey } = await api(`/api/my/servers/${s.id}/api-key`, { method: 'POST' });
    $('api-key').value = apiKey;
    toast('New API key generated');
  });

  $('server-form').addEventListener('submit', async e => {
    e.preventDefault();
    const body = {
      name: $('f-name').value, edition: $('f-edition').value, ip: $('f-ip').value,
      port: $('f-port').value, bedrockPort: $('f-bport').value, version: $('f-version').value,
      country: $('f-country').value, categories: picked(), description: $('f-description').value,
      website: $('f-website').value, discord: $('f-discord').value, store: $('f-store').value, youtube: $('f-youtube').value,
      votifier: { enabled: $('v-enabled').checked, host: $('v-host').value, port: $('v-port').value, token: $('v-token').value, publicKey: $('v-key').value },
    };
    if (banner.data) body.bannerData = banner.data;
    else if (banner.url) body.bannerUrl = banner.url;
    else if (banner.remove) body.removeBanner = true;

    const btn = $('save-btn');
    btn.disabled = true;
    try {
      const res = s
        ? await api(`/api/my/servers/${s.id}`, { method: 'PUT', body })
        : await api('/api/my/servers', { method: 'POST', body });
      toast(s ? 'Server saved!' : 'Server added!', res.server.approved ? res.server.name : 'Waiting for admin approval', '/img/grass-side.png');
      location.hash = s ? `#edit/${s.id}` : '#servers';
      if (s) show();
    } catch (err) {
      if (err.status === 401) return handleError(err);
      $('form-msg').textContent = err.message;
      $('form-msg').classList.add('show');
      $('form-msg').scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally { btn.disabled = false; }
  });

  if (s && me.role === 'admin') adminServerControls(s);
}

// Admin-only panel under the server editor: owner, approval, vote totals
async function adminServerControls(s) {
  const { users } = await api('/api/admin/users').catch(() => ({ users: [] }));
  const owner = users.find(u => u.username === s.owner);
  (view.querySelector('.dash-head') || view).insertAdjacentHTML('afterend', `
    <section class="panel form-section admin-controls" id="admin-controls">
      <h2 class="panel-title"><i data-icon="shield"></i>Admin controls</h2>
      <form id="admin-server-form" class="stack">
        <div class="form-grid">
          <div class="field">
            <label for="ac-owner">Owner</label>
            <input id="ac-owner" list="ac-users" value="${esc(s.owner || '')}" autocomplete="off">
            <datalist id="ac-users">${users.map(u => `<option value="${esc(u.username)}">`).join('')}</datalist>
            <small>Type a username to transfer this server.${owner ? ` <a href="/admin#user/${owner.id}">View ${esc(owner.username)}'s profile</a>` : ''}</small>
          </div>
          <div class="field">
            <label for="ac-votes">Total votes (all time)</label>
            <input id="ac-votes" type="number" min="0" value="${s.votesTotal || 0}">
            <small>This month: ${fmt(s.votesMonth)} · Rank ${s.rank ? '#' + s.rank : '—'} · Peak players ${fmt(s.peakPlayers)}</small>
          </div>
        </div>
        <label class="check"><input type="checkbox" id="ac-approved" ${s.approved ? 'checked' : ''}> Approved and visible in the public list</label>
        <div class="provider-actions" style="margin-top:0">
          <button class="btn btn-primary" type="submit">Save admin changes</button>
          <button class="btn" type="button" id="ac-peak">Reset peak players</button>
          <button class="btn btn-danger" type="button" id="ac-reset">Reset all votes</button>
          <a class="btn btn-gold" href="/admin#sales">★ Give a free gold / sponsored slot</a>
        </div>
      </form>
    </section>`);
  const $ = id => document.getElementById(id);
  const patch = async (body, msg) => {
    try {
      await api(`/api/admin/servers/${s.id}`, { method: 'PATCH', body });
      toast(msg, s.name);
      show();
    } catch (err) { toast('Could not save', err.message, 'error'); }
  };
  $('admin-server-form').addEventListener('submit', e => {
    e.preventDefault();
    patch({ owner: $('ac-owner').value, votesTotal: $('ac-votes').value, approved: $('ac-approved').checked }, 'Admin changes saved');
  });
  $('ac-peak').addEventListener('click', () => patch({ resetPeak: true }, 'Peak players reset'));
  $('ac-reset').addEventListener('click', async () => {
    if (!confirm(`Reset ALL votes for "${s.name}" (this month and all time) to 0?`)) return;
    try { await api(`/api/admin/servers/${s.id}/reset-votes`, { method: 'POST' }); toast('Votes reset', s.name); show(); }
    catch (err) { toast('Could not reset', err.message, 'error'); }
  });
}

// ---------- account ----------
function account() {
  view.innerHTML = `
    <div class="dash-head"><h1>Account</h1></div>
    <section class="panel" style="max-width:480px">
      <h2 class="panel-title">Change password</h2>
      <form class="stack" id="pw-form">
        <div class="field"><label for="pw-cur">Current password</label><input id="pw-cur" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="pw-new">New password</label><input id="pw-new" type="password" minlength="8" autocomplete="new-password" required></div>
        <div class="msg err" id="pw-msg"></div>
        <div><button class="btn btn-primary" type="submit">Update password</button></div>
      </form>
    </section>`;
  document.getElementById('pw-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/auth/password', { method: 'POST', body: { current: document.getElementById('pw-cur').value, password: document.getElementById('pw-new').value } });
      toast('Password updated', 'Other devices were logged out');
      e.target.reset();
    } catch (err) { const m = document.getElementById('pw-msg'); m.textContent = err.message; m.classList.add('show'); }
  });
}

// ---------- admin: users ----------
async function users() {
  const { users } = await api('/api/admin/users');
  view.innerHTML = `
    <div class="dash-head"><h1>Users</h1><span class="muted">${users.length} accounts</span></div>
    <div class="table-wrap"><table>
      <thead><tr><th>User</th><th>Email</th><th>Servers</th><th>Wallet</th><th>Joined</th><th>Role</th><th></th></tr></thead>
      <tbody>${users.map(u => `<tr>
        <td style="display:flex;align-items:center;gap:8px"><img src="${avatarUrl(u.username, 24)}" data-fallback alt="" style="width:24px;height:24px;border:2px solid #000">${esc(u.username)}${u.banned ? ' <span class="chip chip-static chip-red">Banned</span>' : ''}</td>
        <td class="muted">${esc(u.email || '—')}</td>
        <td>${u.servers}</td>
        <td><button class="btn btn-sm" data-credit="${u.id}" data-name="${esc(u.username)}" title="Add or remove credit">${money(u.balance)}</button></td>
        <td class="muted">${new Date(u.createdAt).toLocaleDateString()}</td>
        <td>${u.role === 'admin' ? '<span class="chip chip-static chip-gold">Admin</span>' : 'User'}</td>
        <td class="actions">${u.id === me.id ? '<span class="muted">You</span>' : `
          <button class="btn btn-sm" data-user="${u.id}" data-act="role" data-val="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Remove admin' : 'Make admin'}</button>
          <button class="btn btn-sm" data-user="${u.id}" data-act="ban" data-val="${!u.banned}">${u.banned ? 'Unban' : 'Ban'}</button>
          <button class="btn btn-sm btn-danger" data-user="${u.id}" data-act="delete" data-name="${esc(u.username)}">Delete</button>`}
        </td></tr>`).join('')}
      </tbody></table></div>`;
}

view.addEventListener('click', async e => {
  const b = e.target.closest('[data-user]');
  if (!b) return;
  const { user, act, val, name } = b.dataset;
  try {
    if (act === 'delete') {
      if (!confirm(`Delete ${name}? Their servers, votes and reviews are removed too.`)) return;
      await api(`/api/admin/users/${user}`, { method: 'DELETE' });
    } else if (act === 'role') {
      await api(`/api/admin/users/${user}`, { method: 'PATCH', body: { role: val } });
    } else if (act === 'ban') {
      if (val === 'true' && !confirm('Ban this user? They are logged out and their servers are hidden.')) return;
      await api(`/api/admin/users/${user}`, { method: 'PATCH', body: { banned: val === 'true' } });
    }
    show();
  } catch (err) { handleError(err); }
});

// ---------- admin: reports ----------
async function reports() {
  const { reports } = await api('/api/admin/reports');
  view.innerHTML = `
    <div class="dash-head"><h1>Reports</h1></div>
    ${reports.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Server</th><th>Reason</th><th>Details</th><th>By</th><th>When</th><th></th></tr></thead>
      <tbody>${reports.map(r => `<tr style="${r.resolved ? 'opacity:.5' : ''}">
        <td><a href="/server/${r.serverId}" target="_blank">${esc(r.serverName)}</a></td>
        <td>${esc(r.reason)}</td>
        <td style="max-width:280px;white-space:pre-wrap">${esc(r.details || '—')}</td>
        <td>${esc(r.username)}</td>
        <td class="muted">${timeAgo(r.at)}</td>
        <td class="actions"><button class="btn btn-sm ${r.resolved ? '' : 'btn-primary'}" data-report="${r.id}" data-val="${!r.resolved}">${r.resolved ? 'Reopen' : 'Resolve'}</button>
          <a class="btn btn-sm" href="#edit/${r.serverId}">Edit server</a></td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No reports. All quiet in the Overworld.</div>'}`;
}

view.addEventListener('click', async e => {
  const b = e.target.closest('[data-report]');
  if (!b) return;
  try { await api(`/api/admin/reports/${b.dataset.report}`, { method: 'PATCH', body: { resolved: b.dataset.val === 'true' } }); show(); }
  catch (err) { handleError(err); }
});

// ---------- admin: reviews ----------
async function reviews() {
  const { reviews } = await api('/api/admin/reviews');
  view.innerHTML = `
    <div class="dash-head"><h1>Reviews</h1><span class="muted">Latest ${reviews.length}</span></div>
    ${reviews.length ? `<div class="table-wrap"><table>
      <thead><tr><th>Server</th><th>Rating</th><th>Review</th><th>By</th><th>When</th><th></th></tr></thead>
      <tbody>${reviews.map(r => `<tr>
        <td><a href="/server/${r.serverId}" target="_blank">${esc(r.serverName)}</a></td>
        <td>${heartsHtml(r.rating)}</td>
        <td style="max-width:340px;white-space:pre-wrap">${esc(r.text)}</td>
        <td>${esc(r.username)}</td>
        <td class="muted">${timeAgo(r.at)}</td>
        <td class="actions"><button class="btn btn-sm btn-danger" data-del-review="${r.id}">Delete</button></td>
      </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No reviews yet.</div>'}`;
}

view.addEventListener('click', async e => {
  const b = e.target.closest('[data-del-review]');
  if (!b || !confirm('Delete this review?')) return;
  try { await api(`/api/reviews/${b.dataset.delReview}`, { method: 'DELETE' }); show(); } catch (err) { handleError(err); }
});

// ---------- admin: settings ----------
function settings() {
  const st = overview?.settings || {};
  view.innerHTML = `
    <div class="dash-head"><h1>Site settings</h1></div>
    <section class="panel" style="max-width:560px">
      <form class="stack" id="settings-form">
        <div class="field"><label for="s-name">Site name</label><input id="s-name" maxlength="40" value="${esc(st.siteName || '')}" required><small>Shown in the header, titles, and sent to Votifier as the service name.</small></div>
        <label class="check"><input type="checkbox" id="s-approval" ${st.requireApproval ? 'checked' : ''}> New servers need admin approval before they're listed</label>
        <div class="msg err" id="s-msg"></div>
        <div><button class="btn btn-primary" type="submit">Save settings</button></div>
      </form>
    </section>`;
  document.getElementById('settings-form').addEventListener('submit', async e => {
    e.preventDefault();
    try {
      await api('/api/admin/settings', { method: 'PUT', body: { siteName: document.getElementById('s-name').value, requireApproval: document.getElementById('s-approval').checked } });
      toast('Settings saved');
      setTimeout(() => location.reload(), 600);
    } catch (err) { const m = document.getElementById('s-msg'); m.textContent = err.message; m.classList.add('show'); }
  });
}

// ---------- boot (the admin panel reuses these views and boots itself) ----------
if (!document.body.dataset.admin) (async () => {
  ({ meta, me } = await renderChrome(location.hash === '#add' ? 'add' : 'dashboard'));
  if (!me) { location.href = `/login?next=${encodeURIComponent('/dashboard' + location.hash)}`; return; }
  window.addEventListener('hashchange', show);
  show();
})();
