// Log in, register, two-step login, forgot password, reset password.
const mode = { '/register': 'register', '/forgot': 'forgot', '/reset': 'reset' }[location.pathname] || 'login';
const isRegister = mode === 'register';
const next = new URLSearchParams(location.search).get('next');
const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
const $ = id => document.getElementById(id);
let captcha = null, ticket = null;

const show = id => ['auth-form', 'code-form', 'forgot-form', 'reset-form'].forEach(f => $(f).classList.toggle('hidden', f !== id));
const err = (id, text) => { $(id).textContent = text; $(id).className = 'msg err show'; };

document.title = `${{ register: 'Register', forgot: 'Forgot password', reset: 'Reset password' }[mode] || 'Log in'} — BlockRank`;
if (mode === 'login' || mode === 'register') {
  $(isRegister ? 'tab-register' : 'tab-login').classList.add('active');
  $('submit-btn').textContent = isRegister ? 'Create account' : 'Log in';
  $('password').autocomplete = isRegister ? 'new-password' : 'current-password';
  document.querySelectorAll('.register-only').forEach(el => el.classList.toggle('hidden', !isRegister));
  document.querySelectorAll('.login-only').forEach(el => el.classList.toggle('hidden', isRegister));
  if (next) document.querySelectorAll('.tab').forEach(t => { t.href += `?next=${encodeURIComponent(safeNext)}`; });
} else {
  $('tabs').classList.add('hidden');
  show(mode === 'forgot' ? 'forgot-form' : 'reset-form');
}

(async () => {
  const { me } = await renderChrome();
  if (me && mode !== 'reset') { location.href = safeNext; return; }
  $('auth-intro').textContent = isRegister
    ? 'Create an account to list your server, save favourites, write reviews and get vote reminders.'
    : 'Welcome back! Log in to manage your servers.';
  if (isRegister) captcha = await captchaWidget($('captcha'));
})();

$('auth-form').addEventListener('submit', async e => {
  e.preventDefault();
  $('auth-msg').classList.remove('show');
  const body = { username: $('username').value.trim(), password: $('password').value };
  if (isRegister) {
    if (body.password !== $('password2').value) return err('auth-msg', 'Passwords do not match');
    body.email = $('email').value.trim();
    Object.assign(body, captcha?.fields());
  }
  $('submit-btn').disabled = true;
  try {
    const r = await api(isRegister ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
    if (r.twoFactor) { ticket = r.ticket; show('code-form'); $('code').focus(); $('submit-btn').disabled = false; return; }
    location.href = safeNext;
  } catch (e2) {
    err('auth-msg', e2.message);
    if (isRegister) captcha?.reset();
    $('submit-btn').disabled = false;
  }
});

$('code-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const r = await api('/api/auth/2fa/verify', { method: 'POST', body: { ticket, code: $('code').value.trim() } });
    if (r.usedBackup) alert(`You used a backup code. ${r.backupLeft} left — set up new ones in Account if you're running low.`);
    location.href = safeNext;
  } catch (e2) {
    if (e2.status === 401 && /expired/.test(e2.message)) { show('auth-form'); err('auth-msg', e2.message); return; }
    err('code-msg', e2.message);
  }
});

$('forgot-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const r = await api('/api/auth/forgot', { method: 'POST', body: { login: $('login').value.trim() } });
    $('forgot-msg').className = 'msg ok show';
    $('forgot-msg').textContent = r.emailEnabled
      ? "If that account has an email address, a reset link is on its way. Check your inbox (and spam folder)."
      : "Email isn't set up on this site yet, so we can't send reset links. Ask an admin to reset your password.";
  } catch (e2) { err('forgot-msg', e2.message); }
});

$('reset-form').addEventListener('submit', async e => {
  e.preventDefault();
  if ($('newpw').value !== $('newpw2').value) return err('reset-msg', 'Passwords do not match');
  try {
    await api('/api/auth/reset', { method: 'POST', body: { token: new URLSearchParams(location.search).get('token'), password: $('newpw').value } });
    toast('Password changed', 'Log in with your new password');
    setTimeout(() => { location.href = '/login'; }, 900);
  } catch (e2) { err('reset-msg', e2.message); }
});
