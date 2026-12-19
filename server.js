require('dotenv').config();

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./lib/db');
const { pingServer } = require('./lib/ping');
const votifier = require('./lib/votifier');
const captcha = require('./lib/captcha');
const { CATEGORIES, VERSIONS, COUNTRIES, REPORT_REASONS } = require('./lib/constants');
const createMarket = require('./lib/market');
const createPayments = require('./lib/payments');
const createMailer = require('./lib/mailer');
const createSecurity = require('./lib/security');
const createCommunity = require('./lib/community');
const events = require('./lib/events');
let mail, security, community; // set up in start()
let market; // paid promotions, set up after the routes below

const PORT = Number(process.env.PORT) || 3000;
const TRUST_PROXY = process.env.TRUST_PROXY === '1'; // set when behind nginx/Cloudflare
const PUBLIC = path.join(__dirname, 'public');
const UPLOADS = process.env.DATA_DIR ? path.join(path.resolve(process.env.DATA_DIR), 'uploads') : path.join(__dirname, 'uploads');
const DAY = 24 * 60 * 60 * 1000;
const VOTE_COOLDOWN = DAY;
const STATUS_INTERVAL = 3 * 60 * 1000;
const MAX_BANNER_BYTES = 2 * 1024 * 1024;
const MAX_SERVERS_PER_USER = 10;
const PAGE_SIZE = 20;

fs.mkdirSync(UPLOADS, { recursive: true });
const D = db.data; // filled by db.load() in start() below

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

const CSP = [
  "default-src 'self'",
  "img-src 'self' data: https: http:",
  "script-src 'self' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "frame-src https://www.youtube-nocookie.com https://challenges.cloudflare.com",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join('; ');

// ---------- helpers ----------
class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new HttpError(status, message, extra); };

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function readJson(req, limit = 4_000_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); }
      else chunks.push(c);
    });
    req.on('end', () => {
      try {
        const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
        req._body = body; // for the audit log
        resolve(body && typeof body === 'object' ? body : {});
      } catch { reject(new HttpError(400, 'Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function clientIp(req) {
  if (TRUST_PROXY) {
    const fwd = req.headers['cf-connecting-ip'] || (req.headers['x-forwarded-for'] || '').split(',')[0];
    if (fwd && fwd.trim()) return fwd.trim();
  }
  return req.socket.remoteAddress || '';
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > 0) try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch { /* bad cookie */ }
  });
  return out;
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const hashIp = ip => sha256(D.secret + ip);
const newId = (n = 5) => crypto.randomBytes(n).toString('hex');

// Simple fixed-window rate limiter
const buckets = new Map();
function rateLimit(key, max, windowMs, message = 'Too many requests — slow down') {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset < now) { buckets.set(key, { count: 1, reset: now + windowMs }); return; }
  if (++b.count > max) fail(429, message);
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();

// ---------- accounts & sessions ----------
const SESSION_TTL = 30 * DAY;

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(password, salt, 64).toString('hex') };
}

function checkPassword(user, password) {
  const { hash } = hashPassword(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(user.hash, 'hex'));
}

function currentUser(req) {
  const token = parseCookies(req).sid;
  if (!token) return null;
  const s = D.sessions[sha256(token)];
  if (!s || s.exp < Date.now()) return null;
  const user = D.users.find(u => u.id === s.userId);
  return user && !user.banned ? user : null;
}

function sessionCookie(user) {
  const token = crypto.randomBytes(32).toString('hex');
  D.sessions[sha256(token)] = { userId: user.id, exp: Date.now() + SESSION_TTL };
  db.save();
  return `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL / 1000}`;
}

function endSessions(userId) {
  for (const [k, s] of Object.entries(D.sessions)) if (s.userId === userId) delete D.sessions[k];
}

const userView = u => u && { id: u.id, username: u.username, role: u.role };
const isAdmin = u => u?.role === 'admin';

// ---------- status & stats ----------
const statusCache = new Map(); // serverId -> status

function recordStats(server, st) {
  const s = (D.stats[server.id] ??= { h: [], u: {} });
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const players = st.online ? st.players.online : 0;
  const last = s.h[s.h.length - 1];
  if (last && last[0] === hour) last[1] = Math.max(last[1], players);
  else s.h.push([hour, players]);
  if (s.h.length > 168) s.h.splice(0, s.h.length - 168);

  const day = new Date().toISOString().slice(0, 10);
  const u = (s.u[day] ??= [0, 0]);
  u[1]++;
  if (st.online) u[0]++;
  const days = Object.keys(s.u).sort();
  while (days.length > 30) delete s.u[days.shift()];

  if (players > (server.peakPlayers || 0)) server.peakPlayers = players;
}

async function refreshStatus(server) {
  let st;
  try { st = await pingServer(server); } catch { st = { online: false, checkedAt: Date.now() }; }
  if (!D.servers.includes(server)) return; // deleted while pinging
  statusCache.set(server.id, st);
  recordStats(server, st);
}

let refreshing = null;
function refreshAll() {
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const list = [...D.servers];
    for (let i = 0; i < list.length; i += 10) await Promise.all(list.slice(i, i + 10).map(refreshStatus));
    db.save();
  })().finally(() => { refreshing = null; });
  return refreshing;
}

function uptimePercent(serverId) {
  const u = D.stats[serverId]?.u;
  if (!u) return null;
  let up = 0, total = 0;
  for (const [a, b] of Object.values(u)) { up += a; total += b; }
  return total ? Math.round((up / total) * 1000) / 10 : null;
}

// ---------- banners ----------
const SIGNATURES = [
  { ext: 'png', test: b => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: 'jpg', test: b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', test: b => b.subarray(0, 4).toString('ascii') === 'GIF8' },
  { ext: 'webp', test: b => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP' },
];

function saveBanner(dataUrl, serverId) {
  const m = /^data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) fail(400, 'Image must be a PNG, JPG, GIF or WEBP file');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_BANNER_BYTES) fail(400, 'Image must be 2 MB or smaller');
  const sig = SIGNATURES.find(s => s.test(buf));
  if (!sig) fail(400, 'Image must be a PNG, JPG, GIF or WEBP file');
  const name = `${serverId}-${newId(4)}.${sig.ext}`;
  fs.writeFileSync(path.join(UPLOADS, name), buf);
  return '/uploads/' + name;
}

function deleteBanner(banner) {
  if (banner && banner.startsWith('/uploads/')) {
    fs.rm(path.join(UPLOADS, path.basename(banner)), { force: true }, () => {});
  }
}

// ---------- validation ----------
const HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i;
const MC_NAME_RE = /^[A-Za-z0-9_]{3,16}$/;

function str(v, max, field, required = false) {
  const s = typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
  if (required && !s) fail(400, `${field} is required`);
  if (s.length > max) fail(400, `${field} must be ${max} characters or fewer`);
  return s;
}

function link(v, field) {
  const s = str(v, 300, field);
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw 0;
    return u.toString();
  } catch { return fail(400, `${field} must be a valid http(s) link`); }
}

function port(v, fallback, field) {
  if (v === '' || v == null) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) fail(400, `${field} must be between 1 and 65535`);
  return n;
}

function youtubeId(v) {
  const s = str(v, 300, 'YouTube video');
  if (!s) return '';
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : fail(400, 'YouTube video must be a youtube.com or youtu.be link');
}

function validateServer(body, existing) {
  const ip = str(body.ip, 253, 'Server address', true).toLowerCase();
  if (!HOST_RE.test(ip)) fail(400, 'Server address must be a hostname or IP (no port, no http://)');
  const edition = ['java', 'bedrock', 'both'].includes(body.edition) ? body.edition : 'java';
  const categories = (Array.isArray(body.categories) ? body.categories : [])
    .filter(c => CATEGORIES.includes(c)).filter((c, i, a) => a.indexOf(c) === i).slice(0, 5);
  const country = COUNTRIES[body.country] ? body.country : '';

  const v = body.votifier || {};
  const vot = {
    enabled: !!v.enabled,
    host: str(v.host, 253, 'Votifier host').toLowerCase(),
    port: port(v.port, 8192, 'Votifier port'),
    publicKey: str(v.publicKey, 2000, 'Votifier public key'),
    token: str(v.token, 200, 'Votifier token'),
  };
  if (vot.enabled) {
    if (!vot.host) vot.host = ip;
    if (!HOST_RE.test(vot.host)) fail(400, 'Votifier host must be a hostname or IP');
    if (!vot.publicKey && !vot.token) fail(400, 'Add a Votifier token (NuVotifier) or public key to enable vote rewards');
    if (vot.publicKey && !votifier.isValidPublicKey(vot.publicKey)) fail(400, 'Votifier public key is not valid — paste the contents of plugins/Votifier/rsa/public.key');
  }

  return {
    name: str(body.name, 50, 'Name', true),
    ip, edition,
    port: port(body.port, 25565, 'Java port'),
    bedrockPort: port(body.bedrockPort, 19132, 'Bedrock port'),
    version: str(body.version, 40, 'Version'),
    country, categories,
    description: str(body.description, 8000, 'Description'),
    website: link(body.website, 'Website'),
    discord: link(body.discord, 'Discord'),
    store: link(body.store, 'Store'),
    youtube: youtubeId(body.youtube),
    votifier: vot,
  };
}

function applyBanner(server, body) {
  if (body.bannerData) {
    const saved = saveBanner(body.bannerData, server.id);
    deleteBanner(server.banner);
    server.banner = saved;
  } else if (body.bannerUrl) {
    const u = link(body.bannerUrl, 'Banner URL');
    if (u !== server.banner) deleteBanner(server.banner);
    server.banner = u;
  } else if (body.removeBanner) {
    deleteBanner(server.banner);
    server.banner = '';
  }
}

// ---------- views ----------
function monthStart() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

function isVisible(s) {
  if (!s.approved) return false;
  const owner = D.users.find(u => u.id === s.ownerId);
  return !owner?.banned;
}

function ratings() {
  const map = new Map();
  for (const r of D.reviews) {
    const m = map.get(r.serverId) || { sum: 0, count: 0 };
    m.sum += r.rating; m.count++;
    map.set(r.serverId, m);
  }
  return map;
}

// All visible servers with computed fields, ranked by votes this month.
function ranked() {
  const start = monthStart();
  const monthly = new Map();
  for (const v of D.votes) if (v.at >= start) monthly.set(v.serverId, (monthly.get(v.serverId) || 0) + 1);
  const rate = ratings();
  return D.servers.filter(isVisible)
    .map(s => decorate(s, monthly, rate))
    .sort((a, b) => b.votesMonth - a.votesMonth || b.votesTotal - a.votesTotal || a.createdAt - b.createdAt)
    .map((s, i) => ({ ...s, rank: i + 1 }));
}

// Fetch banners from multiple Minecraft server list sites and APIs
// Tries: minecraftservers.gg API, AnyServer API, HTML scraping from multiple sites
async function fetchBannerFromExternalSites(serverIp) {
  const candidates = [];
  const errors = [];
  console.log(`[Banner] Fetching for IP: ${serverIp}`);

  // Try minecraftservers.gg API first (most reliable)
  try {
    const response = await fetch(`https://minecraftservers.gg/api/v1/servers?edition=java&limit=100`, {
      timeout: 5000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (response.ok) {
      const data = await response.json();
      if (data.servers && Array.isArray(data.servers)) {
        for (const server of data.servers) {
          const addr = (server.address || '').toLowerCase().split(':')[0];
          const ip = serverIp.toLowerCase().split(':')[0];
          if (addr === ip && server.image) {
            candidates.push({ url: server.image, source: 'minecraftservers.gg' });
            console.log(`[Banner] Found on minecraftservers.gg: ${server.image}`);
          }
        }
      }
    }
  } catch (e) { 
    errors.push('minecraftservers.gg: ' + e.message);
    console.log(`[Banner] minecraftservers.gg error: ${e.message}`);
  }

  // Try AnyServer API
  try {
    const response = await fetch(`https://anyserver.pro/api/servers?edition=java&limit=100`, {
      timeout: 5000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
    });
    if (response.ok) {
      const data = await response.json();
      if (data.servers && Array.isArray(data.servers)) {
        for (const server of data.servers) {
          const addr = (server.address || '').toLowerCase().split(':')[0];
          const ip = serverIp.toLowerCase().split(':')[0];
          if (addr === ip && server.thumbnail) {
            const thumbUrl = `https://anyserver.pro/images/server/${server.thumbnail}`;
            candidates.push({ url: thumbUrl, source: 'anyserver.pro' });
            console.log(`[Banner] Found on anyserver.pro: ${thumbUrl}`);
          }
        }
      }
    }
  } catch (e) { 
    errors.push('anyserver.pro: ' + e.message);
    console.log(`[Banner] anyserver.pro error: ${e.message}`);
  }

  // Also try searching by name on APIs if IP search failed
  if (candidates.length === 0) {
    try {
      const response = await fetch(`https://minecraftservers.gg/api/v1/servers?edition=java&limit=500`, {
        timeout: 5000,
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
      });
      if (response.ok) {
        const data = await response.json();
        if (data.servers && Array.isArray(data.servers)) {
          // Return first 5 servers with banners as fallback
          for (const server of data.servers.slice(0, 20)) {
            if (server.image) {
              candidates.push({ url: server.image, source: 'minecraftservers.gg (popular)' });
              if (candidates.length >= 5) break;
            }
          }
          console.log(`[Banner] Found ${candidates.length} popular servers as fallback`);
        }
      }
    } catch (e) { 
      errors.push('minecraftservers.gg fallback: ' + e.message);
      console.log(`[Banner] minecraftservers.gg fallback error: ${e.message}`);
    }
  }

  console.log(`[Banner] Collected ${candidates.length} candidates before HTML scraping`);

  // HTML scraping fallback with multiple regex patterns
  const bannerRegexes = [
    // Banner class patterns (most specific first)
    /<img[^>]*(?:alt=["\']?(?:server\s*)?banner|class=["\'][^"\']*(?:server-)?banner)[^>]*src=["\']([^"\']+)["\'][^>]*>/gi,
    // Server image patterns in data attributes
    /<(?:div|a)[^>]*data-server-image[^>]*(?:src|style)[^>]*=["\']*url\(([^)\'\"]+)/gi,
    // Server listing images
    /<img[^>]*(?:alt=["\']?server|title=["\']?server)[^>]*src=["\']([^"\']+)["\'][^>]*>/gi,
    // Specific server-related image filenames
    /<img[^>]*src=["\']([^"\']+(?:banner|server-banner|icon|server-icon)[^"\']*\.(?:png|jpg|gif|webp))["\'][^>]*>/gi,
    // OpenGraph images (but not site logo)
    /<meta[^>]*property=["\']og:image["\'][^>]*content=["\']([^"\']+(?:server|banner)[^"\']*\.(?:png|jpg|gif|webp))["\'][^>]*>/gi,
    // Twitter cards for server images
    /<meta[^>]*name=["\']twitter:image["\'][^>]*content=["\']([^"\']+(?:server|banner)[^"\']*\.(?:png|jpg|gif|webp))["\'][^>]*>/gi,
  ];

  const sites = [
    { name: 'minecraftservers.org', urls: [
      `https://minecraftservers.org/servers/ip/${encodeURIComponent(serverIp)}`,
      `https://minecraftservers.org/search?ip=${encodeURIComponent(serverIp)}`,
    ]},
    { name: 'minecraftserverlist.com', urls: [
      `https://www.minecraftserverlist.com/servers/?q=${encodeURIComponent(serverIp)}`,
    ]},
    { name: 'minecraft-server-list.com', urls: [
      `https://minecraft-server-list.com/servers/?q=${encodeURIComponent(serverIp)}`,
    ]},
  ];

  // Scrape HTML from various sites
  for (const site of sites) {
    for (const url of site.urls) {
      try {
        const response = await fetch(url, {
          timeout: 5000,
          headers: { 
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': 'https://www.google.com/',
          }
        });
        if (!response.ok) {
          console.log(`[Banner] ${site.name} HTTP ${response.status}: ${url}`);
          continue;
        }
        
        const html = await response.text();
        console.log(`[Banner] Got HTML from ${site.name} (${html.length} bytes)`);
        
        // Try each regex pattern
        for (const regex of bannerRegexes) {
          const matches = html.matchAll(regex);
          for (const match of matches) {
            let imageUrl = match[1];
            if (!imageUrl) continue;
            
            // Skip tracking and analytics
            if (imageUrl.includes('pixel') || imageUrl.includes('tracking') || 
                imageUrl.includes('analytics') || imageUrl.includes('ads') ||
                imageUrl.includes('favicon') || imageUrl.includes('gravatar') ||
                imageUrl.includes('logo') || imageUrl.includes('template') ||
                imageUrl.includes('social') || imageUrl.includes('/icon/') ||
                imageUrl.includes('status.minecraftservers.org') ||
                imageUrl.endsWith('.svg') || imageUrl.length < 10) {
              console.log(`[Banner] Skipping non-banner: ${imageUrl.substring(0, 60)}`);
              continue;
            }
            
            // Skip minecraftserverlist banners - they redirect to homepage
            if (imageUrl.includes('minecraftserverlist.com/banners/')) {
              console.log(`[Banner] Skipping minecraftserverlist redirect: ${imageUrl.substring(0, 60)}`);
              continue;
            }
            
            try {
              const urlObj = new URL(imageUrl);
              candidates.push({ url: imageUrl, source: site.name });
              console.log(`[Banner] Found: ${imageUrl.substring(0, 80)}`);
            } catch {
              if (imageUrl.startsWith('/')) {
                const baseUrl = new URL(url);
                candidates.push({ url: baseUrl.origin + imageUrl, source: site.name });
                console.log(`[Banner] Found relative: ${baseUrl.origin}${imageUrl.substring(0, 60)}`);
              } else if (imageUrl.startsWith('http')) {
                candidates.push({ url: imageUrl, source: site.name });
                console.log(`[Banner] Found: ${imageUrl.substring(0, 80)}`);
              }
            }
          }
        }
      } catch (err) {
        errors.push(`${site.name}: ${err.message}`);
        console.log(`[Banner] ${site.name} error: ${err.message}`);
      }
    }
  }

  console.log(`[Banner] Total candidates: ${candidates.length}`);

  // Helper to validate a URL actually serves an image
  async function validateImageUrl(url) {
    try {
      if (url.length > 500 || url.includes('data:')) return false;
      
      let response;
      try {
        response = await fetch(url, {
          method: 'HEAD',
          timeout: 3000,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
        });
      } catch {
        // If HEAD fails, try GET with range to avoid downloading whole file
        response = await fetch(url, {
          method: 'GET',
          timeout: 3000,
          headers: { 
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
            'Range': 'bytes=0-999'
          }
        });
      }
      
      if (!response.ok && response.status !== 206) {
        console.log(`[Banner] Validation failed (HTTP ${response.status}): ${url.substring(0, 80)}`);
        return false;
      }
      
      const contentType = response.headers.get('content-type') || '';
      const contentLength = response.headers.get('content-length');
      
      // More lenient: accept if it looks like an image URL even without proper headers
      if (contentType && !contentType.includes('image') && !contentType.includes('octet-stream')) {
        console.log(`[Banner] Invalid content-type: ${contentType} - ${url.substring(0, 60)}`);
        return false;
      }
      
      // Check file extension as fallback
      const urlPath = url.toLowerCase();
      if (!urlPath.match(/\.(png|jpg|jpeg|gif|webp|bmp)(\?|$)/i)) {
        console.log(`[Banner] Invalid extension: ${url.substring(0, 80)}`);
        return false;
      }
      
      // Size check is optional - many servers don't send Content-Length in HEAD
      if (contentLength) {
        const size = parseInt(contentLength);
        if (size < 100 || size > 20_000_000) {
          console.log(`[Banner] Invalid size: ${size} bytes - ${url.substring(0, 60)}`);
          return false;
        }
      }
      
      console.log(`[Banner] Valid: ${url.substring(0, 80)}`);
      return true;
    } catch (e) {
      console.log(`[Banner] Validation error: ${e.message} - ${url.substring(0, 60)}`);
      return false;
    }
  }

  // Validate candidates in parallel, return first valid one
  if (candidates.length > 0) {
    const toTest = candidates.slice(0, 15).map(c => c.url);
    console.log(`[Banner] Testing ${toTest.length} candidates`);
    const validated = await Promise.all(toTest.map(async url => ({
      url,
      valid: await validateImageUrl(url)
    })));
    
    const validUrl = validated.find(item => item.valid);
    if (validUrl) {
      console.log(`[Banner] SUCCESS: ${validUrl.url}`);
      return validUrl.url;
    }
  }

  console.log(`[Banner] FAILED: No valid banner found`);
  return null;
}

function findBannerFromDuplicates(server) {
  if (server.banner) return server.banner;
  // Try to find banner from other servers on our site with same IP
  const duplicates = D.servers.filter(s => 
    s.id !== server.id && 
    s.ip === server.ip && 
    s.banner && 
    isVisible(s)
  );
  return duplicates.length > 0 ? duplicates[0].banner : '';
}

function decorate(s, monthly, rate) {
  const r = rate.get(s.id);
  const { votifier: vot, apiKey, ownerId, discord_hook, verifyCode, staff, ...pub } = s;
  return {
    ...pub,
    banner: findBannerFromDuplicates(s),
    votesMonth: monthly.get(s.id) || 0,
    votesTotal: s.votesTotal || 0,
    rating: r ? { avg: Math.round((r.sum / r.count) * 10) / 10, count: r.count } : { avg: 0, count: 0 },
    uptime: uptimePercent(s.id),
    rewards: !!vot?.enabled,
    promo: market ? market.promoFor(s.id) : { gold: null, sponsor: null },
    owner: D.users.find(u => u.id === ownerId)?.username || null,
    status: statusCache.get(s.id) || null,
    verified: !!s.verified,
    favorites: community ? community.favCount(s.id) : 0,
  };
}

function decorateOne(s) {
  const start = monthStart();
  const monthly = new Map([[s.id, D.votes.filter(v => v.serverId === s.id && v.at >= start).length]]);
  const rank = isVisible(s) ? ranked().find(x => x.id === s.id)?.rank : null;
  return { ...decorate(s, monthly, ratings()), rank };
}

function ownerView(s, user = null) {
  return { ...decorateOne(s), votifier: s.votifier, apiKey: s.apiKey, approved: s.approved, votifierLast: s.votifierLast || null, ...(community ? community.ownerExtras(s, user) : {}) };
}

function canManage(user, server) {
  return !!user && (isAdmin(user) || server.ownerId === user.id || (server.staff || []).some(m => m.userId === user.id));
}
function isOwner(user, server) {
  return !!user && (isAdmin(user) || server.ownerId === user.id);
}
const siteOrigin = req => (D.settings.payments?.publicUrl || process.env.PUBLIC_URL || `http://${req.headers.host}`).replace(/\/+$/, '');

// ---------- votes ----------
async function deliverVotifier(server, username, ip) {
  const vot = server.votifier;
  if (!vot?.enabled) return null;
  try {
    await votifier.sendVote(vot, {
      serviceName: D.settings.siteName, username, address: ip, timestamp: Date.now(),
    });
    server.votifierLast = { ok: true, at: Date.now() };
    return 'sent';
  } catch (err) {
    server.votifierLast = { ok: false, at: Date.now(), error: err.message };
    return 'failed';
  } finally {
    db.save();
  }
}

// ---------- widget ----------
const xml = s => String(s ?? '').replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

function widgetSvg(s) {
  const st = s.status;
  const addr = s.edition === 'bedrock' ? `${s.ip}:${s.bedrockPort}` : s.port !== 25565 ? `${s.ip}:${s.port}` : s.ip;
  const online = !!st?.online;
  const players = online ? `${st.players.online.toLocaleString('en-US')} / ${st.players.max.toLocaleString('en-US')}` : 'Offline';
  const icon = st?.favicon
    ? `<clipPath id="c"><rect x="10" y="10" width="40" height="40" rx="9"/></clipPath><image href="${st.favicon}" x="10" y="10" width="40" height="40" clip-path="url(#c)" style="image-rendering:pixelated"/>`
    : `<g transform="translate(12 10) scale(1.25)" shape-rendering="crispEdges"><polygon points="16,2 30,9 16,16 2,9" fill="#68b03c"/><polygon points="2,9 16,16 16,30 2,23" fill="#7a5538"/><polygon points="16,16 30,9 30,23 16,30" fill="#5c3f2a"/><polygon points="2,9 16,16 16,20 2,13" fill="#5a9e34"/><polygon points="16,16 30,9 30,13 16,20" fill="#4d8a2c"/></g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="468" height="60" viewBox="0 0 468 60" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#34d399"/><stop offset="1" stop-color="#0ea5e9"/></linearGradient></defs>
<rect x=".5" y=".5" width="467" height="59" rx="6" fill="#1b1c21" stroke="#000"/><rect x="2" y="2" width="464" height="2" fill="#3a3d45"/><rect x="2" y="55" width="464" height="3" fill="#0d0d10"/>
${icon}
<text x="62" y="27" font-size="15" font-weight="700" fill="#e8edf5">${xml(s.name.slice(0, 28))}</text>
<text x="62" y="45" font-size="12" fill="#8d9ab0" font-family="Consolas,Menlo,monospace">${xml(addr.slice(0, 40))}</text>
<circle cx="${Math.round(456 - players.length * 7.6 - 10)}" cy="22" r="4" fill="${online ? '#80ff20' : '#ff5555'}"/>
<text x="456" y="26" font-size="13" font-weight="700" fill="${online ? '#e8edf5' : '#f87171'}" text-anchor="end">${xml(players)}</text>
<text x="456" y="45" font-size="12" fill="#ffff55" text-anchor="end">${s.rank ? '#' + s.rank + ' · ' : ''}${s.votesMonth} votes</text>
</svg>`;
}

// ---------- router ----------
const routes = [];
function route(method, pattern, handler) {
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[a-f0-9]+)') + '$');
  routes.push({ method, re, handler, pattern });
}

function requireUser(ctx) {
  if (!ctx.user) fail(401, 'Please log in first');
  return ctx.user;
}
function requireAdmin(ctx) {
  if (!isAdmin(requireUser(ctx))) fail(403, 'Admins only');
  security?.adminGuard(ctx.user);
}
function findServer(id) {
  return D.servers.find(s => s.id === id) || fail(404, 'Server not found');
}
function managedServer(ctx) {
  const s = findServer(ctx.params.id);
  if (!canManage(requireUser(ctx), s)) fail(403, 'You do not own this server');
  return s;
}

// ----- public -----
route('GET', '/api/meta', () => {
  const list = ranked();
  return {
    siteName: D.settings.siteName,
    currency: D.settings.market?.currency || 'USD',
    requireApproval: D.settings.requireApproval,
    categories: CATEGORIES, versions: VERSIONS, countries: COUNTRIES, reportReasons: REPORT_REASONS,
    captcha: captcha.info(),
    totals: {
      servers: list.length,
      online: list.filter(s => s.status?.online).length,
      players: list.reduce((n, s) => n + (s.status?.online ? s.status.players.online : 0), 0),
      votesMonth: list.reduce((n, s) => n + s.votesMonth, 0),
    },
  };
});

route('GET', '/api/captcha', () => captcha.create(D.secret));

route('GET', '/api/servers', ({ query }) => {
  let list = ranked();
  const byId = new Map(list.map(s => [s.id, s]));
  const gold = market.activeGold().map(w => byId.get(w.serverId) && { ...byId.get(w.serverId), slot: w.position, until: w.until }).filter(Boolean);
  const goldIds = new Set(gold.map(s => s.id));
  const sponsored = market.activeSponsors().filter(b => !goldIds.has(b.serverId))
    .map(b => byId.get(b.serverId) && { ...byId.get(b.serverId), slot: b.position, until: b.until }).filter(Boolean);
  const q = (query.get('q') || '').trim().toLowerCase();
  const category = query.get('category') || '';
  const version = query.get('version') || '';
  const country = query.get('country') || '';
  const edition = query.get('edition') || '';
  const sort = query.get('sort') || 'votes';

  if (q) list = list.filter(s => [s.name, s.ip, s.version, s.description, ...s.categories].join(' ').toLowerCase().includes(q));
  if (category) list = list.filter(s => s.categories.includes(category));
  if (version) {
    const key = version.replace('.x', '');
    list = list.filter(s => (s.version + ' ' + (s.status?.version || '')).includes(key));
  }
  if (country) list = list.filter(s => s.country === country);
  if (edition === 'java') list = list.filter(s => s.edition !== 'bedrock');
  if (edition === 'bedrock') list = list.filter(s => s.edition !== 'java');
  if (query.get('online') === '1') list = list.filter(s => s.status?.online);
  if (query.get('ids')) { const want = query.get('ids').split(',').slice(0, 6); list = want.map(id => list.find(s => s.id === id)).filter(Boolean); }

  const players = s => (s.status?.online ? s.status.players.online : -1);
  if (sort === 'players') list.sort((a, b) => players(b) - players(a));
  else if (sort === 'newest') list.sort((a, b) => b.createdAt - a.createdAt);
  else if (sort === 'rating') list.sort((a, b) => b.rating.avg - a.rating.avg || b.rating.count - a.rating.count);
  else if (sort === 'uptime') list.sort((a, b) => (b.uptime ?? -1) - (a.uptime ?? -1));
  else if (sort === 'random') {
    for (let i = list.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [list[i], list[j]] = [list[j], list[i]]; }
  }

  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, parseInt(query.get('page'), 10) || 1));
  const trim = s => ({ ...s, description: s.description.slice(0, 200), status: s.status && { ...s.status, motdSegments: undefined } });
  return {
    servers: list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map(trim),
    gold: gold.map(trim), sponsored: sponsored.map(trim), total, page, pages,
    sotw: page === 1 ? community.sotw() : null,
  };
});

route('GET', '/api/servers/:id', ({ params, req, user }) => {
  const s = findServer(params.id);
  if (!isVisible(s) && !canManage(user, s)) fail(404, 'Server not found');
  const server = decorateOne(s);
  const start = monthStart();
  const votes = D.votes.filter(v => v.serverId === s.id);
  const top = new Map();
  for (const v of votes) if (v.at >= start) top.set(v.username, (top.get(v.username) || 0) + 1);
  const ipHash = hashIp(clientIp(req));
  const last = votes.findLast(v => v.ip === ipHash);
  const stats = D.stats[s.id] || { h: [], u: {} };
  return {
    server,
    pending: !s.approved,
    canEdit: canManage(user, s),
    recentVotes: votes.slice(-10).reverse().map(v => ({ username: v.username, at: v.at })),
    topVoters: [...top].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([username, count]) => ({ username, count })),
    reviews: D.reviews.filter(r => r.serverId === s.id).sort((a, b) => b.at - a.at).slice(0, 50)
      .map(r => ({ id: r.id, username: r.username, rating: r.rating, text: r.text, at: r.at, reply: r.reply || null, mine: r.userId === user?.id, canDelete: r.userId === user?.id || isAdmin(user) })),
    ...community.detailExtras(s, user),
    history: stats.h,
    nextVoteAt: last && last.at + VOTE_COOLDOWN > Date.now() ? last.at + VOTE_COOLDOWN : null,
  };
});

route('POST', '/api/servers/:id/vote', async ({ params, req }) => {
  const s = findServer(params.id);
  if (!isVisible(s)) fail(404, 'Server not found');
  const ip = clientIp(req);
  rateLimit('vote:' + ip, 30, 60 * 60 * 1000);
  const body = await readJson(req, 20_000);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  if (!MC_NAME_RE.test(username)) fail(400, 'Enter a valid Minecraft username (3–16 letters, numbers or _)');
  if (!(await captcha.verify(D.secret, body, ip))) fail(400, 'Captcha failed — please try again', { captcha: true });

  const ipHash = hashIp(ip);
  const since = Date.now() - VOTE_COOLDOWN;
  const prior = D.votes.findLast(v => v.serverId === s.id && v.at > since &&
    (v.ip === ipHash || v.username.toLowerCase() === username.toLowerCase()));
  if (prior) fail(429, 'You have already voted for this server today', { nextVoteAt: prior.at + VOTE_COOLDOWN });

  const extra = await community.beforeVote({ server: s, username, ip }); // network limit, VPN check, streak
  const now = Date.now();
  const vote = { id: newId(8), serverId: s.id, ip: ipHash, username, at: now, ...extra };
  if (!vote.flags?.length) delete vote.flags;
  D.votes.push(vote);
  s.votesTotal = (s.votesTotal || 0) + 1;
  db.save();
  community.afterVote({ server: s, vote });
  const reward = await deliverVotifier(s, username, ip);
  return { ok: true, nextVoteAt: now + VOTE_COOLDOWN, reward, streak: vote.streak };
});

route('POST', '/api/servers/:id/reviews', async ctx => {
  const user = requireUser(ctx);
  const s = findServer(ctx.params.id);
  if (!isVisible(s)) fail(404, 'Server not found');
  if (s.ownerId === user.id) fail(400, "You can't review your own server");
  rateLimit('review:' + user.id, 10, 60 * 60 * 1000);
  const body = await readJson(ctx.req, 20_000);
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'Pick a rating from 1 to 5 stars');
  const text = str(body.text, 1000, 'Review');
  if (text.length < 10) fail(400, 'Write at least a sentence (10+ characters)');
  let r = D.reviews.find(x => x.serverId === s.id && x.userId === user.id);
  if (r) Object.assign(r, { rating, text, at: Date.now() });
  else D.reviews.push(r = { id: newId(), serverId: s.id, userId: user.id, username: user.username, rating, text, at: Date.now() });
  db.save();
  events.emit('review', { server: s, review: r });
  return { ok: true };
});

route('DELETE', '/api/reviews/:id', ctx => {
  const user = requireUser(ctx);
  const r = D.reviews.find(x => x.id === ctx.params.id) || fail(404, 'Review not found');
  if (r.userId !== user.id && !isAdmin(user)) fail(403, 'Not allowed');
  D.reviews = D.reviews.filter(x => x !== r);
  db.save();
  return { ok: true };
});

route('POST', '/api/servers/:id/reports', async ctx => {
  const user = requireUser(ctx);
  const s = findServer(ctx.params.id);
  rateLimit('report:' + user.id, 10, DAY);
  const body = await readJson(ctx.req, 20_000);
  if (!REPORT_REASONS.includes(body.reason)) fail(400, 'Choose a reason');
  if (D.reports.some(r => r.serverId === s.id && r.userId === user.id && !r.resolved)) fail(400, 'You already reported this server — an admin will review it');
  D.reports.push({ id: newId(), serverId: s.id, userId: user.id, username: user.username, reason: body.reason, details: str(body.details, 1000, 'Details'), at: Date.now(), resolved: false });
  db.save();
  return { ok: true };
});

// Plugin API: has this player voted in the last 24h?  /api/v1/vote?key=SERVER_API_KEY&username=Steve
route('GET', '/api/v1/vote', ({ query }) => {
  const key = query.get('key') || '';
  const s = (key && D.servers.find(x => x.apiKey === key)) || fail(401, 'Invalid API key');
  const username = (query.get('username') || '').toLowerCase();
  const v = D.votes.findLast(x => x.serverId === s.id && x.username.toLowerCase() === username && x.at > Date.now() - VOTE_COOLDOWN);
  return { voted: !!v, votedAt: v?.at || null, nextVoteAt: v ? v.at + VOTE_COOLDOWN : null };
});

// Plugin API: server stats  /api/v1/server?key=SERVER_API_KEY
route('GET', '/api/v1/server', ({ query }) => {
  const key = query.get('key') || '';
  const s = (key && D.servers.find(x => x.apiKey === key)) || fail(401, 'Invalid API key');
  const d = decorateOne(s);
  return { id: d.id, name: d.name, rank: d.rank, votesMonth: d.votesMonth, votesTotal: d.votesTotal, rating: d.rating, uptime: d.uptime, online: !!d.status?.online, players: d.status?.players || null };
});

// ----- auth -----
route('GET', '/api/auth/me', ({ user }) => ({ user: userView(user) }));

route('POST', '/api/auth/register', async ({ req }) => {
  const ip = clientIp(req);
  const body = await readJson(req, 20_000);
  const username = str(body.username, 20, 'Username', true);
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) fail(400, 'Username must be 3–20 letters, numbers or _');
  if (typeof body.password !== 'string' || body.password.length < 8) fail(400, 'Password must be at least 8 characters');
  if (body.password.length > 200) fail(400, 'Password is too long');
  const email = str(body.email, 200, 'Email');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Email address looks wrong');
  if (D.users.some(u => u.username.toLowerCase() === username.toLowerCase())) fail(400, 'That username is taken');
  if (!(await captcha.verify(D.secret, body, ip))) fail(400, 'Captcha failed — please try again', { captcha: true });
  rateLimit('register:' + ip, 5, 60 * 60 * 1000, 'Too many accounts created — try again later');
  const user = {
    id: newId(6), username, email, ...hashPassword(body.password),
    role: D.users.length === 0 ? 'admin' : 'user', // first account runs the site
    banned: false, createdAt: Date.now(),
  };
  D.users.push(user);
  return { body: { user: userView(user) }, headers: { 'Set-Cookie': sessionCookie(user) } };
});

route('POST', '/api/auth/login', async ({ req }) => {
  const ip = clientIp(req);
  const body = await readJson(req, 20_000);
  const user = D.users.find(u => u.username.toLowerCase() === String(body.username || '').trim().toLowerCase());
  rateLimit('login:' + ip, 10, 15 * 60 * 1000, 'Too many login attempts — try again in 15 minutes');
  if (!user || typeof body.password !== 'string' || !checkPassword(user, body.password)) fail(401, 'Wrong username or password');
  if (user.banned) fail(403, 'This account has been banned');
  const step = security.loginStep(user); // two-step login: ask for the code first
  if (step) return step.body;
  return { body: { user: userView(user) }, headers: { 'Set-Cookie': sessionCookie(user) } };
});

route('POST', '/api/auth/logout', ({ req }) => {
  const token = parseCookies(req).sid;
  if (token) { delete D.sessions[sha256(token)]; db.save(); }
  return { body: { ok: true }, headers: { 'Set-Cookie': 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0' } };
});

route('POST', '/api/auth/password', async ctx => {
  const user = requireUser(ctx);
  const { current, password } = await readJson(ctx.req, 20_000);
  if (typeof current !== 'string' || !checkPassword(user, current)) fail(400, 'Current password is wrong');
  if (typeof password !== 'string' || password.length < 8) fail(400, 'New password must be at least 8 characters');
  Object.assign(user, hashPassword(password));
  endSessions(user.id);
  return { body: { ok: true }, headers: { 'Set-Cookie': sessionCookie(user) } };
});

// ----- my servers (owners) -----
route('GET', '/api/my/servers', ctx => {
  const user = requireUser(ctx);
  const all = isAdmin(user) && ctx.query.get('all') === '1';
  return { servers: D.servers.filter(s => all || s.ownerId === user.id || (s.staff || []).some(m => m.userId === user.id)).map(s => ownerView(s, user)) };
});

route('POST', '/api/my/servers', async ctx => {
  const user = requireUser(ctx);
  if (!isAdmin(user) && D.servers.filter(s => s.ownerId === user.id).length >= MAX_SERVERS_PER_USER) {
    fail(400, `You can list up to ${MAX_SERVERS_PER_USER} servers`);
  }
  const body = await readJson(ctx.req);
  const server = {
    id: newId(), ownerId: user.id, ...validateServer(body),
    banner: '', votesTotal: 0, peakPlayers: 0,
    approved: isAdmin(user) || !D.settings.requireApproval,
    apiKey: newId(16), createdAt: Date.now(),
  };
  applyBanner(server, body);
  D.servers.push(server);
  db.save();
  refreshStatus(server);
  return { server: ownerView(server, user) };
});

route('GET', '/api/my/servers/:id', ctx => ({ server: ownerView(managedServer(ctx), ctx.user) }));

route('PUT', '/api/my/servers/:id', async ctx => {
  const s = managedServer(ctx);
  const body = await readJson(ctx.req);
  const fields = validateServer(body, s);
  const addressChanged = ['ip', 'port', 'edition', 'bedrockPort'].some(k => fields[k] !== s[k]);
  Object.assign(s, fields);
  applyBanner(s, body);
  if (addressChanged) s.verified = false; // new address must be verified again
  s.updatedAt = Date.now();
  db.save();
  if (addressChanged) refreshStatus(s);
  return { server: ownerView(s, ctx.user) };
});

route('DELETE', '/api/my/servers/:id', ctx => {
  const s = managedServer(ctx);
  if (!isOwner(ctx.user, s)) fail(403, 'Only the owner can delete this server');
  market.releaseServer(s.id);
  community.releaseServer(s.id);
  deleteBanner(s.banner);
  D.servers = D.servers.filter(x => x !== s);
  D.votes = D.votes.filter(v => v.serverId !== s.id);
  D.reviews = D.reviews.filter(r => r.serverId !== s.id);
  D.reports = D.reports.filter(r => r.serverId !== s.id);
  delete D.stats[s.id];
  statusCache.delete(s.id);
  db.save();
  return { ok: true };
});

route('POST', '/api/my/servers/:id/test-vote', async ctx => {
  const s = managedServer(ctx);
  rateLimit('testvote:' + s.id, 10, 60 * 1000);
  const { username } = await readJson(ctx.req, 10_000);
  if (!MC_NAME_RE.test(username || '')) fail(400, 'Enter a valid Minecraft username');
  if (!s.votifier?.enabled) fail(400, 'Enable Votifier and save first');
  const result = await deliverVotifier(s, username, clientIp(ctx.req));
  if (result !== 'sent') fail(400, s.votifierLast.error);
  return { ok: true };
});

route('POST', '/api/my/servers/:id/api-key', ctx => {
  const s = managedServer(ctx);
  s.apiKey = newId(16);
  db.save();
  return { apiKey: s.apiKey };
});

route('POST', '/api/my/servers/:id/fetch-banner', async ctx => {
  const s = managedServer(ctx);
  rateLimit('fetch-banner:' + s.id, 3, 60 * 60 * 1000);
  try {
    const bannerUrl = await fetchBannerFromExternalSites(s.ip);
    if (!bannerUrl) fail(400, 'No banner found on other server lists for this IP');
    return { ok: true, banner: bannerUrl };
  } catch (err) {
    fail(500, 'Failed to fetch banner from external sites: ' + err.message);
  }
});

// ----- admin -----
route('GET', '/api/admin/overview', ctx => {
  requireAdmin(ctx);
  const start = monthStart();
  return {
    settings: { siteName: D.settings.siteName, requireApproval: D.settings.requireApproval },
    counts: {
      users: D.users.length,
      servers: D.servers.length,
      pending: D.servers.filter(s => !s.approved).length,
      reports: D.reports.filter(r => !r.resolved).length,
      reviews: D.reviews.length,
      votesMonth: D.votes.filter(v => v.at >= start).length,
    },
  };
});

route('PUT', '/api/admin/settings', async ctx => {
  requireAdmin(ctx);
  const body = await readJson(ctx.req, 10_000);
  D.settings.siteName = str(body.siteName, 40, 'Site name', true);
  D.settings.requireApproval = !!body.requireApproval;
  db.save();
  return { settings: D.settings };
});

route('PATCH', '/api/admin/servers/:id', async ctx => {
  requireAdmin(ctx);
  const s = findServer(ctx.params.id);
  const body = await readJson(ctx.req, 10_000);
  if (typeof body.approved === 'boolean') s.approved = body.approved;
  if (typeof body.owner === 'string' && body.owner.trim()) {
    const owner = D.users.find(u => u.username.toLowerCase() === body.owner.trim().toLowerCase()) || fail(400, `No user called "${body.owner.trim()}"`);
    s.ownerId = owner.id;
  }
  if (body.votesTotal !== undefined && body.votesTotal !== '') {
    const n = Number(body.votesTotal);
    if (!Number.isInteger(n) || n < 0 || n > 100_000_000) fail(400, 'Total votes must be a whole number of 0 or more');
    s.votesTotal = n;
  }
  if (body.resetPeak) s.peakPlayers = 0;
  if (typeof body.verified === 'boolean') { s.verified = body.verified; s.verifiedAt = body.verified ? Date.now() : null; }
  db.save();
  return { server: ownerView(s) };
});

route('POST', '/api/admin/servers/:id/reset-votes', ctx => {
  requireAdmin(ctx);
  const s = findServer(ctx.params.id);
  D.votes = D.votes.filter(v => v.serverId !== s.id);
  s.votesTotal = 0;
  db.save();
  return { ok: true };
});

route('GET', '/api/admin/users', ctx => {
  requireAdmin(ctx);
  return {
    users: D.users.map(u => ({
      id: u.id, username: u.username, email: u.email, role: u.role, banned: !!u.banned, createdAt: u.createdAt,
      servers: D.servers.filter(s => s.ownerId === u.id).length,
      balance: u.balance || 0,
    })),
  };
});

route('PATCH', '/api/admin/users/:id', async ctx => {
  requireAdmin(ctx);
  const u = D.users.find(x => x.id === ctx.params.id) || fail(404, 'User not found');
  const self = u.id === ctx.user.id;
  const body = await readJson(ctx.req, 10_000);

  if (body.username !== undefined) {
    const name = str(body.username, 20, 'Username', true);
    if (!/^[A-Za-z0-9_]{3,20}$/.test(name)) fail(400, 'Username must be 3–20 letters, numbers or _');
    if (D.users.some(x => x !== u && x.username.toLowerCase() === name.toLowerCase())) fail(400, 'That username is taken');
    if (name !== u.username) {
      u.username = name;
      for (const r of D.reviews) if (r.userId === u.id) r.username = name; // stored copies
      for (const r of D.reports) if (r.userId === u.id) r.username = name;
    }
  }
  if (body.email !== undefined) {
    const email = str(body.email, 200, 'Email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Email address looks wrong');
    u.email = email;
  }
  if (body.role !== undefined && body.role !== u.role) {
    if (self) fail(400, "You can't change your own role");
    if (body.role !== 'admin' && body.role !== 'user') fail(400, 'Unknown role');
    u.role = body.role;
  }
  if (typeof body.banned === 'boolean' && body.banned !== !!u.banned) {
    if (self) fail(400, "You can't ban yourself");
    u.banned = body.banned;
    if (u.banned) endSessions(u.id);
  }
  if (body.password) {
    if (self) fail(400, 'Change your own password from your Account page');
    if (typeof body.password !== 'string' || body.password.length < 8 || body.password.length > 200) fail(400, 'New password must be at least 8 characters');
    Object.assign(u, hashPassword(body.password));
    endSessions(u.id);
  }
  if (body.logoutAll) {
    if (self) fail(400, "Use Log out to end your own session");
    endSessions(u.id);
  }
  db.save();
  return { ok: true };
});

route('GET', '/api/admin/users/:id', ctx => {
  requireAdmin(ctx);
  const u = D.users.find(x => x.id === ctx.params.id) || fail(404, 'User not found');
  const serverName = id => D.servers.find(s => s.id === id)?.name || '(deleted server)';
  const payments = Object.values(D.payments || {}).filter(p => p.userId === u.id).sort((a, b) => b.at - a.at);
  const tx = D.transactions.filter(t => t.userId === u.id);
  const spentTypes = ['sponsor', 'ad', 'bid'];
  const now = Date.now();
  return {
    user: {
      id: u.id, username: u.username, email: u.email || '', role: u.role, banned: !!u.banned, createdAt: u.createdAt,
      balance: u.balance || 0, self: u.id === ctx.user.id,
      sessions: Object.values(D.sessions).filter(s => s.userId === u.id && s.exp > now).length,
    },
    totals: {
      toppedUp: payments.filter(p => p.status === 'paid').reduce((n, p) => n + p.amount, 0),
      spent: -tx.filter(t => spentTypes.includes(t.type)).reduce((n, t) => n + t.amount, 0),
      refunded: tx.filter(t => t.type === 'refund').reduce((n, t) => n + t.amount, 0),
    },
    servers: D.servers.filter(s => s.ownerId === u.id).map(s => {
      const d = decorateOne(s);
      return { id: s.id, name: s.name, address: d.edition === 'bedrock' ? `${s.ip}:${s.bedrockPort}` : s.port !== 25565 ? `${s.ip}:${s.port}` : s.ip, approved: s.approved, rank: d.rank, votesMonth: d.votesMonth, votesTotal: d.votesTotal, status: d.status, banner: s.banner, promo: d.promo };
    }),
    transactions: [...tx].reverse().slice(0, 60),
    payments: payments.slice(0, 40),
    reviews: D.reviews.filter(r => r.userId === u.id).sort((a, b) => b.at - a.at).map(r => ({ ...r, serverName: serverName(r.serverId) })),
    reports: D.reports.filter(r => r.userId === u.id).sort((a, b) => b.at - a.at).map(r => ({ ...r, serverName: serverName(r.serverId) })),
    promotions: [
      ...(D.slots || []).filter(b => b.userId === u.id).map(b => ({ kind: `Sponsored #${b.position}`, serverName: serverName(b.serverId), start: b.start, end: b.end, price: b.price, cancelled: !!b.cancelled })),
      ...(D.ads || []).filter(a => a.userId === u.id).map(a => ({ kind: a.placement === 'top' ? 'Top banner ad' : 'Sidebar ad', serverName: a.url, start: a.start, end: a.end, price: a.price, cancelled: !!a.cancelled || a.status === 'rejected', status: a.status })),
      ...(D.auctions || []).flatMap(r => r.winners.filter(w => w.userId === u.id).map(w => ({ kind: `Gold #${w.position}`, serverName: serverName(w.serverId), start: r.periodStart, end: r.periodEnd, price: w.amount, cancelled: !!w.revoked }))),
    ].sort((a, b) => b.start - a.start),
  };
});

route('DELETE', '/api/admin/users/:id', ctx => {
  requireAdmin(ctx);
  const u = D.users.find(x => x.id === ctx.params.id) || fail(404, 'User not found');
  if (u.id === ctx.user.id) fail(400, "You can't delete yourself");
  market.releaseUser(u.id);
  community.releaseUser(u.id);
  for (const s of D.servers.filter(x => x.ownerId === u.id)) {
    market.releaseServer(s.id);
    deleteBanner(s.banner);
    delete D.stats[s.id];
    statusCache.delete(s.id);
  }
  const removed = new Set(D.servers.filter(x => x.ownerId === u.id).map(s => s.id));
  D.servers = D.servers.filter(s => !removed.has(s.id));
  D.votes = D.votes.filter(v => !removed.has(v.serverId));
  D.reviews = D.reviews.filter(r => r.userId !== u.id && !removed.has(r.serverId));
  D.reports = D.reports.filter(r => !removed.has(r.serverId));
  D.users = D.users.filter(x => x !== u);
  endSessions(u.id);
  db.save();
  return { ok: true };
});

route('GET', '/api/admin/reports', ctx => {
  requireAdmin(ctx);
  return {
    reports: [...D.reports].sort((a, b) => a.resolved - b.resolved || b.at - a.at)
      .map(r => ({ ...r, serverName: D.servers.find(s => s.id === r.serverId)?.name || '(deleted)' })),
  };
});

route('PATCH', '/api/admin/reports/:id', async ctx => {
  requireAdmin(ctx);
  const r = D.reports.find(x => x.id === ctx.params.id) || fail(404, 'Report not found');
  const body = await readJson(ctx.req, 10_000);
  r.resolved = !!body.resolved;
  db.save();
  return { ok: true };
});

route('GET', '/api/admin/reviews', ctx => {
  requireAdmin(ctx);
  return {
    reviews: [...D.reviews].sort((a, b) => b.at - a.at).slice(0, 200)
      .map(r => ({ ...r, serverName: D.servers.find(s => s.id === r.serverId)?.name || '(deleted)' })),
  };
});

route('POST', '/api/admin/refresh-status', async ctx => {
  requireAdmin(ctx);
  await refreshAll();
  return { ok: true };
});

// ----- paid promotions (wallet, gold auctions, sponsor slots, ads) -----
// (set up in start(), after the database has loaded)
function initModules() {
  market = createMarket({
    D, db, route, fail, str, link, newId, readJson, isAdmin, isVisible, requireUser, requireAdmin,
    saveImage: saveBanner, deleteImage: deleteBanner,
  });
  createPayments({ D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, clientIp, market });
  mail = createMailer({ D, db, newId, route, fail, str, readJson, requireAdmin, siteOrigin });
  security = createSecurity({
    D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, isAdmin, clientIp, rateLimit,
    hashPassword, checkPassword, sessionCookie, endSessions, mail, siteOrigin, DATA_DIR: db.DIR, UPLOADS,
  });
  community = createCommunity({
    D, db, route, fail, str, newId, readJson, requireUser, requireAdmin, isAdmin, isVisible, findServer, canManage, isOwner,
    decorateOne, ranked, clientIp, hashIp, pingServer, rateLimit, monthStart, siteOrigin, PUBLIC, CSP, send, mail,
  });
}

// ----- admin panel overview: KPIs, 30-day series, highlights -----
route('GET', '/api/admin/stats', ctx => {
  requireAdmin(ctx);
  const DAYS = 30, DAY_MS = 86_400_000;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const from = today.getTime() - (DAYS - 1) * DAY_MS;
  const series = (items, at, val = () => 1) => {
    const out = Array(DAYS).fill(0);
    for (const it of items) {
      const t = at(it);
      if (t >= from) { const i = Math.floor((t - from) / DAY_MS); if (i < DAYS) out[i] += val(it); }
    }
    return out;
  };
  const list = ranked();
  const payments = Object.values(D.payments || {});
  const paid = payments.filter(p => p.status === 'paid');
  const mStart = monthStart();
  const pendingAds = D.ads.filter(a => a.status === 'pending' && !a.cancelled).length;
  const pendingPayments = payments.filter(p => p.status === 'pending' && (p.provider === 'manual' || p.problem)).length;
  const userName = id => D.users.find(u => u.id === id)?.username || '(deleted)';
  return {
    settings: { siteName: D.settings.siteName, requireApproval: D.settings.requireApproval },
    counts: {
      users: D.users.length,
      newUsers30: D.users.filter(u => u.createdAt >= from).length,
      servers: D.servers.length,
      pending: D.servers.filter(s => !s.approved).length,
      online: list.filter(s => s.status?.online).length,
      players: list.reduce((n, s) => n + (s.status?.online ? s.status.players.online : 0), 0),
      reports: D.reports.filter(r => !r.resolved).length,
      reviews: D.reviews.length,
      votesToday: D.votes.filter(v => v.at >= today.getTime()).length,
      votesMonth: D.votes.filter(v => v.at >= mStart).length,
      pendingAds, pendingPayments,
    },
    money: {
      salesMonth: market.revenue(mStart),
      salesTotal: market.revenue(0),
      topupsMonth: paid.filter(p => (p.paidAt || p.at) >= mStart).reduce((n, p) => n + p.amount, 0),
      credit: D.users.reduce((n, u) => n + (u.balance || 0), 0),
    },
    payments: market.paymentInfo().methods,
    series: {
      from, days: DAYS,
      sales: series(market.salesItems(), s => s.at, s => s.amount),
      topups: series(paid, p => p.paidAt || p.at, p => p.amount),
      votes: series(D.votes, v => v.at),
      users: series(D.users, u => u.createdAt),
    },
    topServers: list.slice(0, 5).map(s => ({ id: s.id, name: s.name, votesMonth: s.votesMonth, players: s.status?.online ? s.status.players.online : null, owner: s.owner })),
    recentPayments: payments.sort((a, b) => b.at - a.at).slice(0, 6).map(p => ({ id: p.id, provider: p.provider, amount: p.amount, status: p.status, at: p.at, username: userName(p.userId) })),
    newestUsers: [...D.users].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6).map(u => ({ id: u.id, username: u.username, createdAt: u.createdAt, role: u.role })),
  };
});

// ---------- static ----------
function serveStatic(req, res, baseDir, relPath) {
  let decoded;
  try { decoded = decodeURIComponent(relPath); } catch { return send(res, 400, 'Bad request'); }
  const filePath = path.resolve(baseDir, '.' + path.posix.normalize('/' + decoded));
  if (!filePath.startsWith(baseDir + path.sep)) return send(res, 404, 'Not found');
  fs.readFile(filePath, (err, buf) => {
    if (err) return send(res, 404, 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    const cache = baseDir === UPLOADS || ext === '.woff2' || filePath.includes(path.sep + 'img' + path.sep)
      ? 'public, max-age=604800' : 'no-cache';
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': cache,
      ...(ext === '.html' ? { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'strict-origin-when-cross-origin' } : {}),
    });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

const PAGES = { '/': 'index.html', '/dashboard': 'dashboard.html', '/login': 'login.html', '/register': 'login.html', '/advertise': 'advertise.html', '/admin': 'admin.html', '/forgot': 'login.html', '/reset': 'login.html', '/compare': 'compare.html', '/voters': 'voters.html' };

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, 'Bad request'); }
  const { pathname, searchParams } = url;
  try {
    if (pathname.startsWith('/api/')) {
      // Block cross-site requests that change data
      if (req.method !== 'GET' && req.headers.origin) {
        let host = '';
        try { host = new URL(req.headers.origin).host; } catch { /* invalid origin */ }
        if (host !== req.headers.host) fail(403, 'Cross-site request blocked');
      }
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.re.exec(pathname);
        if (!m) continue;
        const ctx = { req, res, params: m.groups || {}, query: searchParams, user: currentUser(req) };
        const out = await r.handler(ctx);
        if (req.method !== 'GET') security?.audit(ctx, req.method, r.pattern);
        if (out && out.body !== undefined && out.headers) return send(res, 200, out.body, out.headers);
        return send(res, 200, out ?? { ok: true });
      }
      fail(404, 'Not found');
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

    const widget = pathname.match(/^\/widget\/([a-f0-9]+)\.svg$/);
    if (widget) {
      const s = D.servers.find(x => x.id === widget[1] && isVisible(x));
      if (!s) return send(res, 404, 'Not found');
      return send(res, 200, widgetSvg(decorateOne(s)), { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=120' });
    }

    const adClick = pathname.match(/^\/go\/ad\/([a-f0-9]+)$/);
    if (adClick) {
      const target = market.adClick(adClick[1]);
      if (!target) return send(res, 404, 'Not found');
      res.writeHead(302, { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'origin' });
      return res.end();
    }

    if (await community.page(req, res, pathname)) return; // SEO: sitemap, robots, server-rendered pages
    if (PAGES[pathname]) return serveStatic(req, res, PUBLIC, PAGES[pathname]);
    if (/^\/server\/[a-f0-9]+\/?$/.test(pathname)) return serveStatic(req, res, PUBLIC, 'server.html');
    if (pathname.startsWith('/uploads/')) return serveStatic(req, res, UPLOADS, pathname.slice('/uploads/'.length));
    return serveStatic(req, res, PUBLIC, pathname);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message, ...(err.extra || {}) });
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: 'Server error' });
  }
});

async function start() {
  const info = await db.load();
  db.pruneVotes();
  initModules();
  server.listen(PORT, () => {
    console.log(`${D.settings.siteName} running at http://localhost:${PORT} (storage: ${info.backend === 'mysql' ? 'MySQL' : 'JSON file'}${info.imported ? ', imported data/db.json' : ''})`);
    onStarted();
  });
}

function onStarted() {
  if (!D.users.length) console.log(`No accounts yet — register at http://localhost:${PORT}/register (the first account becomes admin)`);
  refreshAll();
  setInterval(refreshAll, STATUS_INTERVAL);
  setInterval(() => db.pruneVotes(), DAY);
}

start().catch(err => {
  console.error('Could not start:', err.message);
  process.exit(1);
});
