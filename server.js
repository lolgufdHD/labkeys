import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { InputError, Store } from './store.js';
import { Auth, AuthError } from './auth.js';
import { Monitor } from './monitor.js';
import { affected, isPast, mailSubject, mailText } from './public/shared.js';

const env = process.env, root = import.meta.dirname, dir = path.resolve(env.DATA_DIR || 'data');
const fail = m => { console.error(m); process.exit(1); };
if ((env.ADMIN_PASSWORD ?? '').length < 12) fail('ADMIN_PASSWORD is missing or shorter than 12 characters.');
if (env.SMTP_HOST && !env.SMTP_FROM) fail('SMTP_FROM is missing.');
fs.mkdirSync(dir, { recursive: true });

const store = new Store(dir);
const monitor = new Monitor({ dir, store, seconds: Number(env.POLL_SECONDS) || 60 });
const reset = env.RESET_2FA === 'true', auth = new Auth(dir, env.ADMIN_PASSWORD, reset);
if (reset) console.warn('RESET_2FA is set: 2FA and all passkeys were removed. Remove the variable again, otherwise this happens at every start.');
const mailer = env.SMTP_HOST ? nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT) || 587, secure: Number(env.SMTP_PORT) === 465,
  requireTLS: env.SMTP_TLS !== 'off', ignoreTLS: env.SMTP_TLS === 'off',
  auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
  connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
}) : null;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
async function body(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'Invalid data');
  const parts = []; let size = 0;
  for await (const c of req) { if ((size += c.length) > 1e6) throw new HttpError(413, 'Too much data'); parts.push(c); }
  try { return JSON.parse(Buffer.concat(parts)) ?? {}; } catch { throw new HttpError(400, 'Invalid data'); }
}
const full = () => ({ rev: store.rev, data: store.data, status: monitor.publicStatus(), monitors: monitor.monitors, kuma: monitor.view(), security: auth.view(), mail: !!mailer });

let sending = false;
async function notify(id, lang) {
  if (!mailer) throw new HttpError(409, 'Mail is not set up');
  if (sending) throw new HttpError(409, 'Mails are already being sent');
  const w = store.data.w.find(x => x.id === id);
  if (!w) throw new HttpError(404, 'This maintenance no longer exists');
  if (isPast(w)) throw new HttpError(409, 'This maintenance is already over');
  const to = affected(w, store.data).filter(p => p.mail), subject = mailSubject(w, lang), text = mailText(w, store.data, lang), sent = [], failed = [];
  sending = true;
  try {
    // One mail each, so nobody sees the other addresses.
    for (const p of to) {
      try { await mailer.sendMail({ from: env.SMTP_FROM, to: { name: p.name, address: p.mail }, subject, text }); sent.push(p.name); }
      catch (e) { console.error('[mail] sending failed:', e.code ?? e.message); failed.push(p.name); }
    }
    if (sent.length) store.save({ ...store.data, w: store.data.w.map(x => x.id === id ? { ...x, notified: new Date().toISOString() } : x) });
  } finally { sending = false; }
  return { sent, failed, ...full() };
}

// ---------- Routes ----------
const FONT = 'roboto-flex-latin-standard-normal.woff2';
const files = Object.fromEntries([
  ['/', 'public/index.html', 'text/html; charset=utf-8'], ['/app.js', 'public/app.js', 'text/javascript; charset=utf-8'],
  ['/shared.js', 'public/shared.js', 'text/javascript; charset=utf-8'], ['/app.css', 'public/app.css', 'text/css; charset=utf-8'],
  ['/errors.de.js', 'public/errors.de.js', 'text/javascript; charset=utf-8'],
  ['/webauthn.js', 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js', 'text/javascript; charset=utf-8'],
  ['/icon.svg', 'public/icon.svg', 'image/svg+xml'], ['/font.woff2', `node_modules/@fontsource-variable/roboto-flex/files/${FONT}`, 'font/woff2'],
].map(([url, file, type]) => { const data = fs.readFileSync(path.join(root, file)); return [url, { data, type, etag: `"${crypto.createHash('sha256').update(data).digest('hex').slice(0, 20)}"` }]; }));

// Changes to the login itself
const SECURITY = {
  'POST /api/totp/start': () => auth.totpStart(),
  'POST /api/totp/enable': (req, b) => auth.totpEnable(req, b),
  'POST /api/totp/disable': () => auth.totpDisable(),
  'POST /api/passkeys/options': async req => ({ options: await auth.passkeyOptions(req) }),
  'POST /api/passkeys': (req, b) => auth.passkeyAdd(req, b),
  'POST /api/passkeys/remove': (req, b) => auth.passkeyRemove(b.id),
};

async function route(req, res) {
  const url = req.url.split('?')[0], key = `${req.method} ${url}`;
  const json = (value, status = 200, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(value)); };
  if (req.method === 'GET' || req.method === 'HEAD') {
    const f = files[url];
    if (f) {
      const headers = { 'Content-Type': f.type, ETag: f.etag, 'Cache-Control': url === '/font.woff2' ? 'public, max-age=2592000' : 'no-cache' };
      if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, headers); return res.end(req.method === 'HEAD' ? undefined : f.data);
    }
  } else if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw new HttpError(403, 'Not allowed');

  if (key === 'GET /healthz') return json({ ok: true });
  if (key === 'GET /api/status') return json({ admin: !!auth.session(req), passkey: auth.d.passkeys.length > 0, status: monitor.publicStatus() });
  if (key === 'POST /api/login') return json({ ok: true }, 200, { 'Set-Cookie': auth.login(req, await body(req)) });
  if (key === 'POST /api/passkey/options') return json(await auth.passkeyLoginOptions(req));
  if (key === 'POST /api/passkey/login') return json({ ok: true }, 200, { 'Set-Cookie': await auth.passkeyLogin(req, await body(req)) });
  if (url.startsWith('/api/')) {
    if (!auth.session(req)) throw new HttpError(401, 'Please log in');
    if (key === 'GET /api/data') return json(full());
    if (key === 'PUT /api/data') {
      const { rev, data } = await body(req);
      if (rev !== store.rev) throw new HttpError(409, 'The data was changed elsewhere and has been reloaded');
      store.save(data); return json(full());
    }
    if (key === 'POST /api/logout') return json({ ok: true }, 200, { 'Set-Cookie': auth.close(req) });
    if (key === 'POST /api/confirm') { auth.confirm(req, await body(req)); return json({ ok: true }); }
    if (key === 'POST /api/kuma') { await monitor.connect(await body(req)); return json(full()); }
    if (key === 'POST /api/kuma/disconnect') { monitor.disconnect(); return json(full()); }
    if (SECURITY[key]) { const b = await body(req); auth.requireFresh(req); const extra = await SECURITY[key](req, b); return json({ ...extra, ...full() }); }
    const n = /^POST \/api\/maintenance\/([\w-]+)\/notify$/.exec(key);
    if (n) return json(await notify(n[1], (await body(req)).lang === 'de' ? 'de' : 'en'));
  }
  throw new HttpError(404, 'Not found');
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'no-referrer');
  try { await route(req, res); } catch (e) {
    const status = e instanceof InputError ? 400 : e instanceof HttpError || e instanceof AuthError ? e.status : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) return res.destroy();
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...(req.complete ? {} : { Connection: 'close' }) });
    res.end(JSON.stringify({ error: status === 500 ? 'Internal error. See the log for details.' : e.message, ...e.extra }));
  }
});
server.listen(Number(env.PORT) || 8080, () => {
  console.log(`LabKeys listening on port ${server.address().port}. Uptime Kuma: ${monitor.on ? 'on' : 'not set up'}, mail: ${mailer ? 'on' : 'off'}`);
  monitor.start();
});
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { clearTimeout(monitor.timer); server.close(() => process.exit(0)); server.closeAllConnections(); });
