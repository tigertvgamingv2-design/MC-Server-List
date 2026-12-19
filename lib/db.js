// Storage for the whole site.
//
//  - MySQL / MariaDB when configured (MYSQL_URL, or DB_HOST + DB_USER + DB_PASSWORD + DB_NAME).
//    Every collection is its own table: `id` + a few indexed columns you can query
//    (username, server_id, status…) + `data` holding the full record as JSON.
//  - Otherwise a JSON file (data/db.json): zero setup, good for development.
//
// The app works on an in-memory copy (fast, synchronous reads) and db.save() writes
// changes back. With MySQL only rows that actually changed are written, inside one
// transaction, so the database always holds a consistent snapshot.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');
const FILE = path.join(DIR, 'db.json');

// name -> { kind: list|map, table, cols: { column: [sqlType, value(record)] } }
const COLLECTIONS = {
  users: { kind: 'list', cols: { username: ['VARCHAR(32)', r => r.username], email: ['VARCHAR(200)', r => r.email || null], role: ['VARCHAR(16)', r => r.role], banned: ['TINYINT', r => (r.banned ? 1 : 0)], created_at: ['BIGINT', r => r.createdAt || null] } },
  servers: { kind: 'list', cols: { name: ['VARCHAR(80)', r => r.name], owner_id: ['VARCHAR(32)', r => r.ownerId || null], ip: ['VARCHAR(255)', r => r.ip], approved: ['TINYINT', r => (r.approved ? 1 : 0)], verified: ['TINYINT', r => (r.verified ? 1 : 0)], created_at: ['BIGINT', r => r.createdAt || null] } },
  votes: { kind: 'list', cols: { server_id: ['VARCHAR(32)', r => r.serverId], username: ['VARCHAR(32)', r => r.username], at: ['BIGINT', r => r.at] } },
  reviews: { kind: 'list', cols: { server_id: ['VARCHAR(32)', r => r.serverId], user_id: ['VARCHAR(32)', r => r.userId], rating: ['TINYINT', r => r.rating], at: ['BIGINT', r => r.at] } },
  reports: { kind: 'list', cols: { server_id: ['VARCHAR(32)', r => r.serverId], user_id: ['VARCHAR(32)', r => r.userId], resolved: ['TINYINT', r => (r.resolved ? 1 : 0)], at: ['BIGINT', r => r.at] } },
  transactions: { kind: 'list', cols: { user_id: ['VARCHAR(32)', r => r.userId], type: ['VARCHAR(24)', r => r.type], amount: ['BIGINT', r => r.amount], at: ['BIGINT', r => r.at] } },
  payments: { kind: 'map', cols: { user_id: ['VARCHAR(32)', r => r.userId], provider: ['VARCHAR(16)', r => r.provider || null], status: ['VARCHAR(16)', r => r.status], amount: ['BIGINT', r => r.amount], at: ['BIGINT', r => r.at || null] } },
  auctions: { kind: 'list', cols: { status: ['VARCHAR(16)', r => r.status], period_start: ['BIGINT', r => r.periodStart], ends_at: ['BIGINT', r => r.endsAt] } },
  slots: { kind: 'list', cols: { server_id: ['VARCHAR(32)', r => r.serverId], user_id: ['VARCHAR(32)', r => r.userId || null], position: ['TINYINT', r => r.position], start_at: ['BIGINT', r => r.start], end_at: ['BIGINT', r => r.end] } },
  ads: { kind: 'list', cols: { user_id: ['VARCHAR(32)', r => r.userId], placement: ['VARCHAR(16)', r => r.placement], status: ['VARCHAR(16)', r => r.status], start_at: ['BIGINT', r => r.start], end_at: ['BIGINT', r => r.end] } },
  goldGrants: { kind: 'list', table: 'gold_grants', cols: { server_id: ['VARCHAR(32)', r => r.serverId], position: ['TINYINT', r => r.position], start_at: ['BIGINT', r => r.start], end_at: ['BIGINT', r => r.end] } },
  highlights: { kind: 'list', cols: { server_id: ['VARCHAR(32)', r => r.serverId], user_id: ['VARCHAR(32)', r => r.userId], start_at: ['BIGINT', r => r.start], end_at: ['BIGINT', r => r.end] } },
  sessions: { kind: 'map', cols: { user_id: ['VARCHAR(32)', r => r.userId], exp: ['BIGINT', r => r.exp] } },
  stats: { kind: 'map', table: 'server_stats', cols: {} },
  audit: { kind: 'list', table: 'audit_log', cols: { actor_id: ['VARCHAR(32)', r => r.actorId || null], action: ['VARCHAR(48)', r => r.action], at: ['BIGINT', r => r.at] } },
  favorites: { kind: 'list', cols: { user_id: ['VARCHAR(32)', r => r.userId], server_id: ['VARCHAR(32)', r => r.serverId] } },
  posts: { kind: 'list', table: 'server_posts', cols: { server_id: ['VARCHAR(32)', r => r.serverId], at: ['BIGINT', r => r.at] } },
  coupons: { kind: 'list', cols: { code: ['VARCHAR(40)', r => r.code] } },
  analytics: { kind: 'map', table: 'server_analytics', cols: { server_id: ['VARCHAR(32)', r => r.serverId], day: ['VARCHAR(10)', r => r.day] } },
  resets: { kind: 'map', table: 'password_resets', cols: { user_id: ['VARCHAR(32)', r => r.userId], exp: ['BIGINT', r => r.exp] } },
  emails: { kind: 'list', table: 'email_log', cols: { user_id: ['VARCHAR(32)', r => r.userId || null], kind: ['VARCHAR(32)', r => r.kind], at: ['BIGINT', r => r.at] } },
};
const META_KEYS = ['settings', 'secret'];
const tableOf = name => COLLECTIONS[name].table || name.replace(/[A-Z]/g, c => '_' + c.toLowerCase());

const data = { settings: { siteName: 'BlockRank', requireApproval: false }, secret: null };
for (const [name, spec] of Object.entries(COLLECTIONS)) data[name] = spec.kind === 'list' ? [] : {};

const newId = (n = 6) => crypto.randomBytes(n).toString('hex');
let backend = null;

// ---------------------------------------------------------------- JSON file
const jsonBackend = {
  name: 'json',
  async load() {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (err) { if (err.code !== 'ENOENT') throw err; return null; }
  },
  async write() {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  },
  async close() {},
};

// ---------------------------------------------------------------- MySQL / MariaDB
function mysqlConfig() {
  if (process.env.MYSQL_URL) return { uri: process.env.MYSQL_URL };
  if (process.env.DB_HOST) {
    return {
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT) || 3306,
      user: process.env.DB_USER, password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME || 'blockrank',
    };
  }
  return null;
}

function createMysqlBackend(mysql, config) {
  let pool = null;
  const last = {}; // collection -> Map(id -> json) as last written
  const lastMeta = {};

  async function ensureSchema() {
    for (const [name, spec] of Object.entries(COLLECTIONS)) {
      const t = tableOf(name);
      const cols = Object.entries(spec.cols);
      await pool.query(
        `CREATE TABLE IF NOT EXISTS \`${t}\` (` +
        '`id` VARCHAR(64) NOT NULL, ' +
        cols.map(([c, [type]]) => `\`${c}\` ${type} NULL, `).join('') +
        '`data` JSON NOT NULL, ' +
        '`updated_at` BIGINT NOT NULL, ' +
        'PRIMARY KEY (`id`)' +
        cols.map(([c]) => `, KEY \`idx_${c}\` (\`${c}\`)`).join('') +
        ') ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
      // add columns introduced by newer versions of the site
      const [existing] = await pool.query(`SHOW COLUMNS FROM \`${t}\``);
      const have = new Set(existing.map(r => r.Field));
      for (const [c, [type]] of cols) {
        if (!have.has(c)) await pool.query(`ALTER TABLE \`${t}\` ADD COLUMN \`${c}\` ${type} NULL, ADD KEY \`idx_${c}\` (\`${c}\`)`);
      }
    }
    await pool.query('CREATE TABLE IF NOT EXISTS `site_meta` (`k` VARCHAR(32) NOT NULL, `data` JSON NOT NULL, `updated_at` BIGINT NOT NULL, PRIMARY KEY (`k`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
  }

  const parse = v => (typeof v === 'string' ? JSON.parse(v) : Buffer.isBuffer(v) ? JSON.parse(v.toString('utf8')) : v);

  return {
    name: 'mysql',
    async load() {
      const base = config.uri ? { uri: config.uri } : config;
      // create the database if we're allowed to (ignored if the user lacks the permission)
      if (!config.uri && config.database) {
        try {
          const c = await mysql.createConnection({ ...base, database: undefined });
          await c.query(`CREATE DATABASE IF NOT EXISTS \`${config.database.replace(/`/g, '')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
          await c.end();
        } catch { /* no permission or already exists */ }
      }
      pool = mysql.createPool({ ...base, connectionLimit: 5, charset: 'utf8mb4', supportBigNumbers: true, bigNumberStrings: false });
      await ensureSchema();

      const out = {};
      let rows = 0;
      for (const [name, spec] of Object.entries(COLLECTIONS)) {
        const [res] = await pool.query(`SELECT \`id\`, \`data\` FROM \`${tableOf(name)}\``);
        rows += res.length;
        last[name] = new Map(res.map(r => [r.id, JSON.stringify(parse(r.data))]));
        if (spec.kind === 'list') out[name] = res.map(r => parse(r.data));
        else out[name] = Object.fromEntries(res.map(r => [r.id, parse(r.data)]));
      }
      const [meta] = await pool.query('SELECT `k`, `data` FROM `site_meta`');
      // values are stored wrapped as {"v": …} so plain strings stay unambiguous whether the driver returns JSON as text or parsed
      for (const m of meta) { const w = parse(m.data); out[m.k] = w && typeof w === 'object' && 'v' in w ? w.v : w; lastMeta[m.k] = JSON.stringify({ v: out[m.k] }); rows++; }
      return rows ? out : null; // null = empty database
    },

    async write() {
      const now = Date.now();
      const pending = {};
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        for (const [name, spec] of Object.entries(COLLECTIONS)) {
          const t = tableOf(name);
          const snap = new Map();
          const records = spec.kind === 'list' ? data[name].map(r => [r.id, r]) : Object.entries(data[name]);
          for (const [id, r] of records) snap.set(String(id), JSON.stringify(r));
          const prev = last[name] || new Map();
          const changed = [...snap].filter(([id, json]) => prev.get(id) !== json);
          const removed = [...prev.keys()].filter(id => !snap.has(id));
          const cols = Object.entries(spec.cols);
          for (let i = 0; i < changed.length; i += 200) {
            const rows = changed.slice(i, i + 200).map(([id, json]) => {
              const rec = JSON.parse(json);
              return [id, ...cols.map(([, [, fn]]) => { const v = fn(rec); return v === undefined ? null : v; }), json, now];
            });
            const colList = ['id', ...cols.map(([c]) => c), 'data', 'updated_at'].map(c => `\`${c}\``).join(', ');
            const updates = [...cols.map(([c]) => c), 'data', 'updated_at'].map(c => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
            await conn.query(`INSERT INTO \`${t}\` (${colList}) VALUES ? ON DUPLICATE KEY UPDATE ${updates}`, [rows]);
          }
          for (let i = 0; i < removed.length; i += 500) {
            await conn.query(`DELETE FROM \`${t}\` WHERE \`id\` IN (?)`, [removed.slice(i, i + 500)]);
          }
          pending[name] = snap;
        }
        const metaChanges = META_KEYS.map(k => [k, JSON.stringify({ v: data[k] ?? null })]).filter(([k, j]) => lastMeta[k] !== j);
        for (const [k, j] of metaChanges) {
          await conn.query('INSERT INTO `site_meta` (`k`, `data`, `updated_at`) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE `data` = VALUES(`data`), `updated_at` = VALUES(`updated_at`)', [k, j, now]);
        }
        await conn.commit();
        Object.assign(last, pending);
        for (const [k, j] of metaChanges) lastMeta[k] = j;
      } catch (err) {
        try { await conn.rollback(); } catch { /* connection lost */ }
        throw err;
      } finally {
        conn.release();
      }
    },

    async close() { if (pool) await pool.end(); },
  };
}

// ---------------------------------------------------------------- lifecycle
async function load() {
  const cfg = mysqlConfig();
  if (cfg) {
    // MYSQL_DRIVER_MODULE swaps the driver (used by the test suite's in-memory MySQL stand-in)
    const driver = process.env.MYSQL_DRIVER_MODULE ? require(path.resolve(process.env.MYSQL_DRIVER_MODULE)) : require('mysql2/promise');
    backend = createMysqlBackend(driver, cfg);
  } else {
    backend = jsonBackend;
  }
  let loaded = await backend.load();
  let imported = false;
  // First run on MySQL: bring over an existing JSON database automatically
  if (!loaded && backend.name === 'mysql' && fs.existsSync(FILE)) {
    loaded = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    imported = true;
  }
  if (loaded) for (const k of Object.keys(loaded)) if (k in data || k === 'admin') data[k] = loaded[k];
  data.settings = { siteName: 'BlockRank', requireApproval: false, ...data.settings };
  for (const [name, spec] of Object.entries(COLLECTIONS)) data[name] ??= spec.kind === 'list' ? [] : {};
  if (!data.secret) data.secret = crypto.randomBytes(32).toString('hex');
  migrate();
  await flush();
  return { backend: backend.name, imported };
}

// Upgrade older data (first version, then records that predate ids).
function migrate() {
  if (data.admin && !data.users.length) {
    data.users.push({
      id: newId(), username: 'admin', email: '',
      salt: data.admin.salt, hash: data.admin.hash, role: 'admin', banned: false, createdAt: Date.now(),
    });
  }
  delete data.admin;
  const owner = data.users.find(u => u.role === 'admin');
  for (const s of data.servers) {
    s.ownerId ??= owner?.id || null;
    s.approved ??= true;
    delete s.featured;
    s.edition ??= 'java';
    s.bedrockPort ??= 19132;
    s.country ??= '';
    s.categories ??= s.tags || [];
    delete s.tags;
    s.store ??= '';
    s.youtube ??= '';
    s.votifier ??= { enabled: false, host: '', port: 8192, publicKey: '', token: '' };
    s.apiKey ??= crypto.randomBytes(16).toString('hex');
    s.peakPlayers ??= 0;
  }
  // every list record needs an id to become a table row
  for (const [name, spec] of Object.entries(COLLECTIONS)) {
    if (spec.kind === 'list') for (const r of data[name]) if (!r.id) r.id = newId(8);
  }
}

// ---------------------------------------------------------------- saving
let timer = null, writing = null, again = false;

async function flush() {
  clearTimeout(timer);
  timer = null;
  if (writing) { again = true; return writing; }
  writing = (async () => {
    do {
      again = false;
      try { await backend.write(); }
      catch (err) { console.error(`[db] save failed (${backend.name}): ${err.message}`); again = false; timer = setTimeout(flush, 2000); }
    } while (again);
  })();
  try { await writing; } finally { writing = null; }
}

// Batch writes that happen close together.
function save() {
  if (!timer) timer = setTimeout(flush, backend?.name === 'mysql' ? 400 : 250);
}

// Keep the current and previous month of individual votes; totals live on each server.
function pruneVotes() {
  const now = new Date();
  const cutoff = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  data.votes = data.votes.filter(v => v.at >= cutoff);
  for (const [k, s] of Object.entries(data.sessions)) if (s.exp < Date.now()) delete data.sessions[k];
  for (const [k, r] of Object.entries(data.resets)) if (r.exp < Date.now()) delete data.resets[k];
  // keep 400 days of analytics and a year of audit/email logs
  const dayCut = new Date(Date.now() - 400 * 86400_000).toISOString().slice(0, 10);
  for (const [k, a] of Object.entries(data.analytics)) if (a.day < dayCut) delete data.analytics[k];
  const yearAgo = Date.now() - 365 * 86400_000;
  data.audit = data.audit.filter(a => a.at >= yearAgo);
  data.emails = data.emails.filter(e => e.at >= yearAgo);
  save();
}

// Everything, as one JSON document (backups / export)
function snapshot() {
  return JSON.stringify(data);
}

async function shutdown() {
  await flush();
  await backend?.close();
}
let closing = false;
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    if (closing) return;
    closing = true;
    try { await shutdown(); } finally { process.exit(0); }
  });
}

module.exports = {
  data, load, save, flush, saveNow: flush, pruneVotes, snapshot, shutdown, newId,
  backendName: () => backend?.name || 'none', DIR, FILE,
  _test: { COLLECTIONS, tableOf, createMysqlBackend },
};
