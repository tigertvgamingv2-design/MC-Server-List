// Shared helpers and page chrome for every page.

const MC_COLORS = {
  black: '#000000', dark_blue: '#0000AA', dark_green: '#00AA00', dark_aqua: '#00AAAA',
  dark_red: '#AA0000', dark_purple: '#AA00AA', gold: '#FFAA00', gray: '#AAAAAA',
  dark_gray: '#555555', blue: '#5555FF', green: '#55FF55', aqua: '#55FFFF',
  red: '#FF5555', light_purple: '#FF55FF', yellow: '#FFFF55', white: '#FFFFFF',
};

const LOGO_SVG = `<svg viewBox="0 0 32 32" shape-rendering="crispEdges" aria-hidden="true">
  <polygon points="16,2 30,9 16,16 2,9" fill="#68b03c"/>
  <polygon points="2,9 16,16 16,30 2,23" fill="#7a5538"/>
  <polygon points="16,16 30,9 30,23 16,30" fill="#5c3f2a"/>
  <polygon points="2,9 16,16 16,20 2,13" fill="#5a9e34"/>
  <polygon points="16,16 30,9 30,13 16,20" fill="#4d8a2c"/>
  <rect x="6" y="18" width="2" height="2" fill="#5c3f2a"/><rect x="10" y="22" width="2" height="2" fill="#8a6343"/>
  <rect x="21" y="20" width="2" height="2" fill="#6b4a32"/><rect x="25" y="17" width="2" height="2" fill="#452c18"/>
  <rect x="12" y="7" width="2" height="2" fill="#86d052"/><rect x="19" y="10" width="2" height="2" fill="#5a9e34"/>
  <path d="M16 2 30 9v14L16 30 2 23V9z M2 9l14 7 14-7 M16 16v14" fill="none" stroke="rgba(0,0,0,.55)" stroke-width="1"/>
</svg>`;

// Random splash text, like the game's title screen
const SPLASHES = [
  'Vote daily!', 'Now with 100% more blocks!', 'Find your forever SMP!', 'Creeper-free zone!',
  'Diamonds not included!', 'Also try Bedrock!', 'Punch a tree!', 'Ranked by players!',
  'Lag-free listings!', 'Mine. Craft. Vote.', 'Touch grass blocks!', 'Built block by block!',
];

// ---------- pixel-art icons (in-game items) ----------
const PIXEL_ART = {
  emerald: [`
....o....
...olo...
..ollmo..
.ollmmdo.
ollmmmddo
olmmmmddo
olmmmmddo
.olmmddo.
..ommdo..
...odo...
....o....`, { o: '#0b4a24', l: '#a6ffc4', m: '#22c460', d: '#0f8a40' }],
  heart: [`
.ooo.ooo.
ohrrorrro
ohrrrrrro
orrrrrrro
.orrrrro.
..orrro..
...oro...
....o....`, { o: '#3a0808', h: '#ffb0b0', r: '#e02a2a' }],
  block: [`
gggggggg
gGgggGgg
ggdgggGg
dgddgdgd
dddddddd
dDddddDd
ddddDddd
dDdddddd`, { g: '#5a9e34', G: '#79c24a', d: '#7a5538', D: '#5c3f2a' }],
};
const PIXEL_ICONS = { vote: 'emerald', gem: 'emerald', emerald: 'emerald', heart: 'heart', box: 'block', 'grass-side': 'block', block: 'block' };
const pixelCache = {};
function pixelSvg(kind, cls) {
  if (!pixelCache[kind]) {
    const [art, colors] = PIXEL_ART[kind];
    const rows = art.trim().split(/\r?\n/).map(r => r.trim());
    let rects = '';
    rows.forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') rects += `<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${colors[ch]}"/>`; }));
    pixelCache[kind] = { w: rows[0].length, h: rows.length, rects };
  }
  const p = pixelCache[kind];
  return `<svg class="ico px px-${kind} ${cls}" viewBox="0 0 ${p.w} ${p.h}" shape-rendering="crispEdges" aria-hidden="true">${p.rects}</svg>`;
}

// ---------- icons (Lucide-style, stroke = currentColor) ----------
const ICON_PATHS = {
  vote: '<path d="M9 18v-6H5l7-7 7 7h-4v6H9z"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  heart: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  alert: '<circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/>',
  check: '<path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><path d="m9 11 3 3L22 4"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-14.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  crown: '<path d="m2 4 3 12h14l3-12-6 7-4-7-4 7-6-7z"/><path d="M5 20h14"/>',
  sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/>',
  wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
  megaphone: '<path d="m3 11 18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  chart: '<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
  chat: '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  bag: '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  plus: '<path d="M5 12h14M12 5v14"/>',
  arrow: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
  grid: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5"/>',
};
// names used by older markup
const ICON_ALIASES = { gem: 'vote', 'grass-side': 'box', player: 'users', 'heart-empty': 'alert' };

function icon(name, cls = '') {
  if (PIXEL_ICONS[name]) return pixelSvg(PIXEL_ICONS[name], cls);
  const d = ICON_PATHS[ICON_ALIASES[name] || name] || ICON_PATHS.box;
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}

// Any <i data-icon="name"> in the page (static or rendered later) becomes an SVG icon
function hydrateIcons(root = document) {
  root.querySelectorAll?.('i[data-icon]').forEach(el => { el.outerHTML = icon(el.dataset.icon, el.className); });
}
new MutationObserver(muts => {
  for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) {
    if (n.matches?.('i[data-icon]')) n.outerHTML = icon(n.dataset.icon, n.className);
    else hydrateIcons(n);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('DOMContentLoaded', () => hydrateIcons());

// ---------- theme ----------
function currentTheme() { return document.documentElement.dataset.theme || 'dark'; }
// persist only when the visitor chooses; otherwise keep following the system setting
function setTheme(t, persist = false) {
  document.documentElement.dataset.theme = t;
  if (persist) try { localStorage.setItem('theme', t); } catch { /* private mode */ }
  document.querySelectorAll('.theme-toggle').forEach(b => { b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); b.title = t === 'dark' ? 'Light mode' : 'Dark mode'; });
}

// ---------- basics ----------
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

let metaPromise, mePromise;
const getMeta = () => (metaPromise ??= api('/api/meta'));
const getMe = () => (mePromise ??= api('/api/auth/me').then(r => r.user).catch(() => null));

const fmt = n => Number(n || 0).toLocaleString();
const compactNum = n => Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0);

// Money is stored in cents; currency comes from /api/meta
let CURRENCY = 'USD';
const money = c => new Intl.NumberFormat(undefined, { style: 'currency', currency: CURRENCY, currencyDisplay: 'narrowSymbol' }).format((c || 0) / 100);
const toCents = v => Math.round(parseFloat(String(v).replace(/[^0-9.-]/g, '')) * 100);
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDateTime = ts => new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function countdown(ts) {
  let s = Math.max(0, Math.floor((ts - Date.now()) / 1000));
  if (!s) return 'ended';
  const d = Math.floor(s / 86400); s %= 86400;
  const h = Math.floor(s / 3600); s %= 3600;
  const m = Math.floor(s / 60);
  return d ? `${d}d ${h}h ${m}m` : h ? `${h}h ${m}m ${s % 60}s` : `${m}m ${s % 60}s`;
}
setInterval(() => document.querySelectorAll('[data-countdown]').forEach(el => { el.textContent = countdown(+el.dataset.countdown); }), 1000);

// Paid ad placement ('top' 728x90 or 'side' 300x250). Empty slots advertise themselves.
async function adSlot(el, placement) {
  if (!el) return;
  const size = placement === 'top' ? '728×90' : '300×250';
  try {
    const { ad } = await api(`/api/ads?placement=${placement}`);
    el.innerHTML = ad
      ? `<a class="ad ad-${placement}" href="${esc(ad.href)}" target="_blank" rel="sponsored noopener" title="${esc(ad.title || 'Advertisement')}"><img src="${esc(ad.image)}" alt="${esc(ad.title || 'Advertisement')}"><span class="ad-label">Ad</span></a>`
      : `<a class="ad ad-${placement} ad-empty" href="/advertise#ads">${icon('megaphone')}<strong>Advertise here</strong><span>${size} banner · reach every visitor</span></a>`;
  } catch { el.innerHTML = ''; }
}

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60); if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60); if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24); if (d < 30) return `${d}d ago`;
  return new Date(ts).toLocaleDateString();
}

function timeUntil(ts) {
  const m = Math.max(1, Math.ceil((ts - Date.now()) / 60000));
  const h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}

// ---------- server bits ----------
function javaAddress(s) { return s.port && s.port !== 25565 ? `${s.ip}:${s.port}` : s.ip; }
function bedrockAddress(s) { return `${s.ip}:${s.bedrockPort || 19132}`; }
function address(s) { return s.edition === 'bedrock' ? bedrockAddress(s) : javaAddress(s); }

function ipButtons(s) {
  let html = '';
  if (s.edition !== 'bedrock') html += `<button class="ip" data-server="${esc(s.id)}" data-copy="${esc(javaAddress(s))}" title="Click to copy the Java address">${icon('copy')}<span>${esc(javaAddress(s))}</span>${s.edition === 'both' ? '<span class="copy-hint">Java</span>' : ''}</button>`;
  if (s.edition !== 'java') html += `<button class="ip bedrock" data-server="${esc(s.id)}" data-copy="${esc(bedrockAddress(s))}" title="Click to copy the Bedrock address">${icon('copy')}<span>${esc(bedrockAddress(s))}</span><span class="copy-hint">Bedrock</span></button>`;
  return html;
}

function bannerHtml(s) {
  return s.banner
    ? `<img src="${esc(s.banner)}" alt="${esc(s.name)} banner" loading="lazy">`
    : `<div class="banner-placeholder"><span>${esc(s.name)}</span></div>`;
}

// "Verified owner" badge: the owner proved control by putting a code in the server's MOTD
function verifiedBadge(s) {
  return s.verified ? `<span class="verified-badge" title="Verified: the owner proved they run this server">${icon('check')}Verified</span>` : '';
}

// ---------- compare tray (up to 4 servers, kept while browsing) ----------
const compareList = () => { try { return JSON.parse(localStorage.getItem('compare') || '[]'); } catch { return []; } };
function compareSet(list) {
  try { localStorage.setItem('compare', JSON.stringify(list)); } catch { /* private mode */ }
  renderCompareTray();
  document.querySelectorAll('[data-compare]').forEach(b => b.classList.toggle('on', list.some(x => x.id === b.dataset.compare)));
}
function compareToggle(id, name) {
  let list = compareList();
  if (list.some(x => x.id === id)) list = list.filter(x => x.id !== id);
  else if (list.length >= 4) { toast('Compare up to 4 servers', 'Remove one first', 'error'); return; }
  else list.push({ id, name });
  compareSet(list);
}
function compareButton(s) {
  const on = compareList().some(x => x.id === s.id);
  return `<button class="chip compare-chip ${on ? 'on' : ''}" type="button" data-compare="${esc(s.id)}" data-name="${esc(s.name)}" title="Add to compare">${icon('grid')}Compare</button>`;
}
function renderCompareTray() {
  const list = compareList();
  let el = document.getElementById('compare-tray');
  if (!list.length || location.pathname === '/compare') { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'compare-tray'; document.body.appendChild(el); }
  el.innerHTML = `<span class="tray-title">${icon('grid')}Compare</span>
    ${list.map(x => `<span class="chip chip-static">${esc(x.name)}<button type="button" class="tray-x" data-uncompare="${esc(x.id)}" aria-label="Remove">×</button></span>`).join('')}
    <a class="btn btn-sm btn-primary" href="/compare?ids=${list.map(x => x.id).join(',')}">Compare ${list.length}</a>
    <button class="btn btn-sm btn-ghost" type="button" data-uncompare="*">Clear</button>`;
}
document.addEventListener('click', e => {
  const add = e.target.closest('[data-compare]');
  if (add) { e.preventDefault(); compareToggle(add.dataset.compare, add.dataset.name); return; }
  const rm = e.target.closest('[data-uncompare]');
  if (rm) { compareSet(rm.dataset.uncompare === '*' ? [] : compareList().filter(x => x.id !== rm.dataset.uncompare)); }
});
document.addEventListener('DOMContentLoaded', renderCompareTray);

function flagHtml(code, countries) {
  if (!code) return '';
  const name = countries?.[code] || code;
  return `<img class="flag" src="https://flagcdn.com/20x15/${esc(code.toLowerCase())}.png" alt="${esc(code)}" title="${esc(name)}" loading="lazy">`;
}

// Heart rating, like the health bar
function heartsHtml(avg, cls = '') {
  const n = Math.round(avg || 0);
  let h = `<span class="stars ${cls}" title="${avg ? avg + ' out of 5' : 'No reviews yet'}">`;
  for (let i = 1; i <= 5; i++) h += icon('heart', i <= n ? 'on' : 'off');
  return h + '</span>';
}

function xpHtml(status) {
  if (!status) return `<div class="xp"><div class="xp-label pending"><span><i class="dot"></i>Checking…</span></div><div class="xp-bar"></div></div>`;
  if (!status.online) return `<div class="xp"><div class="xp-label offline"><span><i class="dot"></i>Offline</span></div><div class="xp-bar"></div></div>`;
  const { online, max } = status.players;
  const pct = max ? Math.min(100, (online / max) * 100) : 0;
  return `<div class="xp" title="${fmt(online)} of ${fmt(max)} players online">
    <div class="xp-label"><span><i class="dot"></i><strong>${fmt(online)}</strong> online</span><span class="muted">/ ${compactNum(max)}</span></div>
    <div class="xp-bar"><div class="xp-fill" style="width:${Math.max(pct, online ? 3 : 0).toFixed(1)}%"></div></div></div>`;
}

function avatarUrl(name, size = 32) {
  return `https://mc-heads.net/avatar/${encodeURIComponent(name)}/${size}`;
}

// Formatted MOTD (colours and styles from the server's status ping)
function motdHtml(segments, fallback) {
  if (!segments?.length) return esc(fallback || '');
  return segments.map(s => {
    const cls = [s.bold && 'b', s.italic && 'i', s.underlined && 'u', s.strikethrough && 's', s.obfuscated && 'obf'].filter(Boolean).join(' ');
    const color = MC_COLORS[s.color] || (/^#[0-9a-f]{6}$/i.test(s.color || '') ? s.color : '');
    return `<span${cls ? ` class="${cls}"` : ''}${color ? ` style="color:${color}"` : ''}>${esc(s.text)}</span>`;
  }).join('');
}
setInterval(() => {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&?';
  document.querySelectorAll('.obf').forEach(el => {
    el.dataset.len ??= el.textContent.length;
    el.textContent = Array.from({ length: +el.dataset.len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  });
}, 80);

// ---------- captcha ----------
let turnstileLoading;
async function captchaWidget(container) {
  const meta = await getMeta();
  if (meta.captcha.type === 'turnstile') {
    turnstileLoading ??= new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
    await turnstileLoading;
    let token = '';
    const id = window.turnstile.render(container, { sitekey: meta.captcha.siteKey, theme: currentTheme(), callback: t => { token = t; } });
    return { fields: () => ({ turnstileToken: token }), reset: () => { token = ''; window.turnstile.reset(id); } };
  }
  let current = null;
  const load = async () => {
    current = await api('/api/captcha');
    container.innerHTML = `<div class="captcha-row"><span class="captcha-q">${icon('shield')}${esc(current.question)} =</span>
      <input class="captcha-a" inputmode="numeric" autocomplete="off" placeholder="?" required maxlength="3" aria-label="Quick check: what is ${esc(current.question)}?"></div>`;
  };
  await load();
  return {
    fields: () => ({ captchaToken: current.token, captchaAnswer: container.querySelector('.captcha-a').value }),
    reset: load,
  };
}

// ---------- toast ----------
// The third argument used to be an image path; an "empty heart" meant an error.
function toast(title, subtitle = '', kind = 'success') {
  const error = /heart-empty|error/.test(kind);
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
  el.classList.toggle('error', error);
  el.innerHTML = `${error ? icon('alert') : icon('emerald')}<div><strong>${esc(title)}</strong>${subtitle ? `<small>${esc(subtitle)}</small>` : ''}</div>`;
  requestAnimationFrame(() => el.classList.add('show'));
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('show'), error ? 5000 : 3000);
}

// ---------- chrome ----------
async function renderChrome(active) {
  const header = document.getElementById('topbar');
  const footer = document.getElementById('footer');
  const [meta, me] = await Promise.all([getMeta().catch(() => ({ siteName: 'BlockRank' })), getMe()]);
  const site = meta.siteName || 'BlockRank';
  CURRENCY = meta.currency || 'USD';
  document.querySelectorAll('.splash').forEach(el => { el.textContent = SPLASHES[Math.floor(Math.random() * SPLASHES.length)]; });
  document.querySelectorAll('[data-site]').forEach(el => { el.textContent = site; });
  if (!document.title.includes(site)) document.title = document.title.replace('BlockRank', site);

  if (header) {
    const link = (href, key, label) => `<a href="${href}" class="${active === key ? 'active' : ''}">${label}</a>`;
    header.className = 'topbar';
    header.innerHTML = `<div class="topbar-inner">
      <a class="brand" href="/">${LOGO_SVG}<span class="brand-name">${esc(site)}</span></a>
      <nav class="nav" id="main-nav">
        ${link('/', 'home', 'Servers')}
        ${link('/voters', 'voters', 'Top voters')}
        ${link('/advertise', 'advertise', 'Advertise')}
        ${me ? link('/dashboard', 'dashboard', 'Dashboard') : ''}
        ${me?.role === 'admin' ? link('/admin', 'admin', 'Admin') : ''}
        ${me ? '<a href="#" class="mobile-only" id="logout-link">Log out</a>' : '<a href="/register" class="mobile-only">Create account</a>'}
      </nav>
      <div class="userbox">
        <button class="icon-btn theme-toggle" type="button" aria-label="Toggle dark mode"></button>
        <a class="btn btn-sm btn-primary add-btn" href="/dashboard#add">${icon('plus')}<span>Add server</span></a>
        ${me
          ? `<a class="who" href="/dashboard" title="Your dashboard"><img src="${avatarUrl(me.username, 32)}" data-fallback alt=""><span>${esc(me.username)}</span>${me.role === 'admin' ? '<span class="badge-admin">Admin</span>' : ''}</a>
             <button class="icon-btn" id="logout-btn" type="button" title="Log out" aria-label="Log out">${icon('logout')}</button>`
          : `<a class="btn btn-sm btn-ghost" href="/login">Log in</a>`}
        <button class="icon-btn menu-toggle" type="button" aria-label="Menu" aria-controls="main-nav">${icon('menu')}</button>
      </div></div>`;
    setTheme(currentTheme());
    header.querySelector('.theme-toggle').addEventListener('click', () => setTheme(currentTheme() === 'dark' ? 'light' : 'dark', true));
    header.querySelector('.menu-toggle').addEventListener('click', () => header.classList.toggle('open'));
    const logout = async e => { e.preventDefault(); await api('/api/auth/logout', { method: 'POST' }); location.href = '/'; };
    document.getElementById('logout-btn')?.addEventListener('click', logout);
    document.getElementById('logout-link')?.addEventListener('click', logout);
  }
  if (footer) {
    footer.innerHTML = `<div class="footer-inner">
      <div class="foot-brand">${LOGO_SVG}<div><strong>${esc(site)}</strong><span>The friendliest way to find and grow Minecraft servers.</span></div></div>
      <div class="foot-links">
        <div><h4>Players</h4><a href="/">Browse servers</a><a href="/voters">Top voters</a><a href="/compare">Compare servers</a><a href="/register">Create account</a></div>
        <div><h4>Server owners</h4><a href="/dashboard#add">Add your server</a><a href="/dashboard#promote">Promote</a><a href="/advertise">Advertise</a></div>
      </div></div>
      <div class="foot-legal">© ${new Date().getFullYear()} ${esc(site)}. Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.</div>`;
  }
  return { meta, me };
}

// ---------- global handlers ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-copy]');
  if (!el) return;
  e.preventDefault();
  try {
    await navigator.clipboard.writeText(el.dataset.copy);
    toast('Copied to clipboard', el.dataset.copy);
    if (el.dataset.server) fetch(`/api/servers/${el.dataset.server}/hit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"type":"copy"}' }).catch(() => {});
    el.classList.add('copied');
    setTimeout(() => el.classList.remove('copied'), 1200);
  } catch {
    toast('Could not copy', 'Select the address manually', 'error');
  }
});

// Avatar fallback without inline handlers (CSP-safe)
document.addEventListener('error', e => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.hasAttribute('data-fallback') && !img.src.endsWith('/img/avatar.svg')) {
    img.src = '/img/avatar.svg';
  }
}, true);
