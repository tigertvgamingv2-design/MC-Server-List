// Sends votes to a Minecraft server running Votifier / NuVotifier so players get rewards.
//  - v1: RSA public key (classic Votifier, also accepted by NuVotifier)
//  - v2: token + HMAC (NuVotifier)
const net = require('net');
const crypto = require('crypto');

function toPem(key) {
  const k = String(key || '').trim();
  if (k.startsWith('-----BEGIN')) return k;
  const body = k.replace(/\s+/g, '').match(/.{1,64}/g)?.join('\n') || '';
  return `-----BEGIN PUBLIC KEY-----\n${body}\n-----END PUBLIC KEY-----`;
}

function isValidPublicKey(key) {
  try { crypto.createPublicKey(toPem(key)); return true; } catch { return false; }
}

function sendVote(config, vote, timeout = 5000) {
  const { host, port, publicKey, token } = config;
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port: Number(port) || 8192 });
    let buf = '';
    let stage = 'greeting';
    let settled = false;
    const done = (err, value) => {
      if (settled) return;
      settled = true;
      sock.destroy();
      err ? reject(err) : resolve(value);
    };

    sock.setTimeout(timeout, () => done(new Error('Votifier did not respond (timeout)')));
    sock.on('error', e => done(new Error(`Could not connect to Votifier (${e.code || e.message})`)));
    sock.on('close', () => { if (stage === 'v1-sent') done(null, { protocol: 1 }); });

    sock.on('data', chunk => {
      buf += chunk.toString('utf8');

      if (stage === 'greeting') {
        const nl = buf.indexOf('\n');
        if (nl < 0) return;
        const [magic, version, challenge] = buf.slice(0, nl).trim().split(' ');
        buf = buf.slice(nl + 1);
        if (magic !== 'VOTIFIER') return done(new Error('That port is not a Votifier server'));

        if (token && version === '2' && challenge) {
          const payload = JSON.stringify({
            serviceName: vote.serviceName, username: vote.username, address: vote.address,
            timestamp: vote.timestamp, challenge,
          });
          const signature = crypto.createHmac('sha256', token).update(payload).digest('base64');
          const msg = Buffer.from(JSON.stringify({ payload, signature }), 'utf8');
          const head = Buffer.alloc(4);
          head.writeUInt16BE(0x733a, 0);
          head.writeUInt16BE(msg.length, 2);
          stage = 'v2-sent';
          sock.write(Buffer.concat([head, msg]));
        } else if (publicKey) {
          const msg = `VOTE\n${vote.serviceName}\n${vote.username}\n${vote.address}\n${vote.timestamp}\n`;
          let encrypted;
          try {
            encrypted = crypto.publicEncrypt({ key: toPem(publicKey), padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from(msg));
          } catch {
            return done(new Error('Votifier public key is invalid'));
          }
          stage = 'v1-sent';
          sock.end(encrypted);
          setTimeout(() => done(null, { protocol: 1 }), 300);
        } else if (token) {
          done(new Error('This server uses Votifier v1 — add its public key instead of a token'));
        } else {
          done(new Error('No Votifier token or public key configured'));
        }
        return;
      }

      if (stage === 'v2-sent') {
        let res;
        try { res = JSON.parse(buf); } catch { return; } // wait for full JSON
        if (res.status === 'ok') done(null, { protocol: 2 });
        else done(new Error(`Votifier rejected the vote: ${res.cause || res.error || 'unknown error'}`));
      }
    });
  });
}

module.exports = { sendVote, isValidPublicKey };
