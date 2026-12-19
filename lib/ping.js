// Minecraft server status pings, no dependencies.
//  - Java Edition: Server List Ping over TCP (1.7+), with SRV record lookup
//  - Bedrock Edition: RakNet unconnected ping over UDP
const net = require('net');
const dgram = require('dgram');
const dns = require('dns').promises;

// ---------- MOTD parsing ----------
const LEGACY = {
  0: 'black', 1: 'dark_blue', 2: 'dark_green', 3: 'dark_aqua', 4: 'dark_red', 5: 'dark_purple',
  6: 'gold', 7: 'gray', 8: 'dark_gray', 9: 'blue', a: 'green', b: 'aqua', c: 'red',
  d: 'light_purple', e: 'yellow', f: 'white',
};
const FORMAT = { l: 'bold', o: 'italic', n: 'underlined', m: 'strikethrough', k: 'obfuscated' };

// Split text containing § codes into styled segments.
function parseLegacy(text, base, out) {
  let style = { ...base };
  let buf = '';
  const flush = () => { if (buf) out.push({ text: buf, ...style }); buf = ''; };
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '§' && i + 1 < text.length) {
      const code = text[++i].toLowerCase();
      flush();
      if (LEGACY[code]) style = { ...base, color: LEGACY[code], bold: false, italic: false, underlined: false, strikethrough: false, obfuscated: false };
      else if (FORMAT[code]) style[FORMAT[code]] = true;
      else if (code === 'r') style = { ...base };
    } else buf += text[i];
  }
  flush();
}

// Turn a chat component (string / object / array) into flat styled segments.
function toSegments(desc, base = {}, out = []) {
  if (desc == null) return out;
  if (typeof desc === 'string') { parseLegacy(desc, base, out); return out; }
  if (Array.isArray(desc)) { desc.forEach(d => toSegments(d, base, out)); return out; }
  const style = { ...base };
  if (typeof desc.color === 'string') style.color = desc.color;
  for (const k of ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated']) {
    if (typeof desc[k] === 'boolean') style[k] = desc[k];
  }
  if (typeof desc.text === 'string') parseLegacy(desc.text, style, out);
  else if (typeof desc.translate === 'string') parseLegacy(desc.translate, style, out);
  if (Array.isArray(desc.extra)) desc.extra.forEach(e => toSegments(e, style, out));
  return out;
}

function cleanSegments(segs) {
  return segs.slice(0, 200).map(s => {
    const o = { text: String(s.text).slice(0, 300) };
    if (typeof s.color === 'string' && /^(#[0-9a-f]{6}|[a-z_]+)$/i.test(s.color)) o.color = s.color;
    for (const k of ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated']) if (s[k]) o[k] = true;
    return o;
  });
}

// ---------- Java ----------
function writeVarInt(value) {
  const out = [];
  value >>>= 0;
  do {
    let byte = value & 0x7f;
    value >>>= 7;
    if (value !== 0) byte |= 0x80;
    out.push(byte);
  } while (value !== 0);
  return Buffer.from(out);
}

function readVarInt(buf, offset) {
  let num = 0, shift = 0, byte;
  do {
    if (offset >= buf.length) return null;
    byte = buf[offset++];
    num |= (byte & 0x7f) << shift;
    shift += 7;
    if (shift > 35) throw new Error('VarInt too big');
  } while (byte & 0x80);
  return { value: num, offset };
}

function packet(id, ...parts) {
  const body = Buffer.concat([writeVarInt(id), ...parts]);
  return Buffer.concat([writeVarInt(body.length), body]);
}

async function resolveSrv(host, port) {
  if (port === 25565 && !net.isIP(host)) {
    try {
      const records = await dns.resolveSrv('_minecraft._tcp.' + host);
      if (records.length) return { host: records[0].name, port: records[0].port };
    } catch { /* no SRV record */ }
  }
  return { host, port };
}

async function pingJava(host, port = 25565, timeout = 4000) {
  const target = await resolveSrv(host, port);
  return new Promise(resolve => {
    const started = Date.now();
    const sock = net.createConnection({ host: target.host, port: target.port });
    let buf = Buffer.alloc(0);
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve({ edition: 'java', ...result, checkedAt: Date.now() });
    };
    sock.setTimeout(timeout, () => finish({ online: false }));
    sock.on('error', () => finish({ online: false }));
    sock.on('connect', () => {
      const hostBuf = Buffer.from(host, 'utf8');
      const portBuf = Buffer.alloc(2);
      portBuf.writeUInt16BE(target.port);
      sock.write(packet(0x00, writeVarInt(767), writeVarInt(hostBuf.length), hostBuf, portBuf, writeVarInt(1)));
      sock.write(packet(0x00));
    });
    sock.on('data', chunk => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > 1_000_000) return finish({ online: false });
      try {
        const len = readVarInt(buf, 0);
        if (!len || buf.length < len.offset + len.value) return;
        const id = readVarInt(buf, len.offset);
        const strLen = readVarInt(buf, id.offset);
        const json = JSON.parse(buf.subarray(strLen.offset, strLen.offset + strLen.value).toString('utf8'));
        const segments = cleanSegments(toSegments(json.description));
        finish({
          online: true,
          latency: Date.now() - started,
          players: { online: Number(json.players?.online) || 0, max: Number(json.players?.max) || 0 },
          version: String(json.version?.name || '').replace(/§./g, '').slice(0, 80),
          motd: segments.map(s => s.text).join('').trim(),
          motdSegments: segments,
          favicon: typeof json.favicon === 'string' && json.favicon.startsWith('data:image/png;base64,') && json.favicon.length < 100_000
            ? json.favicon : null,
        });
      } catch {
        finish({ online: false });
      }
    });
  });
}

// ---------- Bedrock ----------
const RAKNET_MAGIC = Buffer.from('00ffff00fefefefefdfdfdfd12345678', 'hex');

function pingBedrock(host, port = 19132, timeout = 4000) {
  return new Promise(resolve => {
    const started = Date.now();
    const sock = dgram.createSocket(net.isIPv6(host) ? 'udp6' : 'udp4');
    let done = false;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.close(); } catch { /* already closed */ }
      resolve({ edition: 'bedrock', ...result, checkedAt: Date.now() });
    };
    const timer = setTimeout(() => finish({ online: false }), timeout);
    sock.on('error', () => finish({ online: false }));
    sock.on('message', msg => {
      if (msg[0] !== 0x1c || msg.length < 35) return;
      const len = msg.readUInt16BE(33);
      const p = msg.subarray(35, 35 + len).toString('utf8').split(';');
      const text = [p[1], p[7]].filter(Boolean).join('\n');
      const segments = cleanSegments(toSegments(text));
      finish({
        online: true,
        latency: Date.now() - started,
        players: { online: Number(p[4]) || 0, max: Number(p[5]) || 0 },
        version: p[3] ? `Bedrock ${p[3]}` : 'Bedrock',
        motd: segments.map(s => s.text).join('').trim(),
        motdSegments: segments,
        favicon: null,
      });
    });
    const req = Buffer.alloc(33);
    req[0] = 0x01;
    req.writeBigInt64BE(BigInt(Date.now()), 1);
    RAKNET_MAGIC.copy(req, 9);
    req.writeBigInt64BE(2n, 25);
    sock.send(req, port, host, err => { if (err) finish({ online: false }); });
  });
}

// Ping a listed server according to its edition.
async function pingServer(server) {
  if (server.edition === 'bedrock') return pingBedrock(server.ip, server.bedrockPort);
  const java = await pingJava(server.ip, server.port);
  if (!java.online && server.edition === 'both') {
    const bedrock = await pingBedrock(server.ip, server.bedrockPort);
    if (bedrock.online) return bedrock;
  }
  return java;
}

module.exports = { pingServer, pingJava, pingBedrock };
