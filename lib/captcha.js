// Anti-bot check for votes and sign-ups.
// Uses Cloudflare Turnstile when TURNSTILE_SITE_KEY + TURNSTILE_SECRET are set,
// otherwise a built-in signed arithmetic challenge (no external service needed).
const crypto = require('crypto');

const SITE_KEY = process.env.TURNSTILE_SITE_KEY || '';
const SECRET = process.env.TURNSTILE_SECRET || '';
const usedNonces = new Map(); // nonce -> expiry

function info() {
  return SITE_KEY && SECRET ? { type: 'turnstile', siteKey: SITE_KEY } : { type: 'math' };
}

function sign(secret, s) {
  return crypto.createHmac('sha256', secret).update(s).digest('hex');
}

function create(secret) {
  const a = 2 + crypto.randomInt(9), b = 1 + crypto.randomInt(9);
  const plus = crypto.randomInt(2) === 0 || a <= b;
  const answer = plus ? a + b : a - b;
  const exp = Date.now() + 10 * 60 * 1000;
  const nonce = crypto.randomBytes(8).toString('hex');
  return { question: `${a} ${plus ? '+' : '−'} ${b}`, token: `${exp}.${nonce}.${sign(secret, `${exp}.${nonce}.${answer}`)}` };
}

async function verify(secret, body, ip) {
  if (SITE_KEY && SECRET) {
    if (!body.turnstileToken) return false;
    try {
      const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ secret: SECRET, response: body.turnstileToken, remoteip: ip }),
      });
      return (await res.json()).success === true;
    } catch {
      return false;
    }
  }

  const [exp, nonce, mac] = String(body.captchaToken || '').split('.');
  const answer = parseInt(body.captchaAnswer, 10);
  if (!exp || !nonce || !mac || Number.isNaN(answer) || Number(exp) < Date.now()) return false;
  if (usedNonces.has(nonce)) return false;
  const expected = sign(secret, `${exp}.${nonce}.${answer}`);
  if (expected.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(mac))) return false;
  usedNonces.set(nonce, Number(exp));
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [n, exp] of usedNonces) if (exp < now) usedNonces.delete(n);
}, 60_000).unref();

module.exports = { info, create, verify };
