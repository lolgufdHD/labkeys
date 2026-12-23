import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Auth, base32, totp } from '../auth.js';
import { parseMetrics } from '../monitor.js';
import { normalize } from '../store.js';
import { isActive, isPast, mailText } from '../public/shared.js';
import errorsDe from '../public/errors.de.js';

const root = path.join(import.meta.dirname, '..'), PASSWORD = 'correct-horse-battery', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'labkeys-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, what) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await sleep(100); } assert.fail('Timeout: ' + what); };
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));
let base, child, cookie = '', values = { Plex: 1, 'Mine "craft"': 0 }, kumaUp = true; const mails = [];

const kuma = http.createServer((req, res) => {
  if (!kumaUp) return req.socket.destroy();
  if (req.headers.authorization !== 'Basic ' + Buffer.from(':key').toString('base64')) return res.writeHead(401).end();
  res.end('# HELP monitor_status Monitor Status\n# TYPE monitor_status gauge\n' + Object.entries(values).map(([n, v]) => `monitor_status{monitor_id="1",monitor_name="${n.replace(/"/g, '\\"')}",monitor_type="http",monitor_url="https://a/{x}"} ${v}`).join('\n') + '\n');
});
const smtp = net.createServer(c => {
  let data = false, buf = '', mail; c.on('error', () => {}); c.write('220 test\r\n');
  c.on('data', d => {
    buf += d;
    for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data) { if (l === '.') { data = false; mails.push(mail); c.write('250 ok\r\n'); } else mail.body += l + '\n'; }
      else if (/^MAIL/.test(l)) { mail = { to: [], body: '' }; c.write('250 ok\r\n'); }
      else if (/^RCPT/.test(l)) { if (l.includes('bad@')) c.write('550 no\r\n'); else { mail.to.push(l); c.write('250 ok\r\n'); } }
      else if (l === 'DATA') { data = true; c.write('354 go\r\n'); }
      else if (l === 'QUIT') c.end('221 bye\r\n'); else c.write('250 ok\r\n');
    }
  });
});
async function boot(extra = {}) {
  child = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: '0', DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD, POLL_SECONDS: '0.3', ...extra } });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  const port = await until(() => /port (\d+)/.exec(out)?.[1], 'server start\n' + out);
  base = `http://127.0.0.1:${port}`;
}
const call = async (method, url, body, headers = {}) => { const r = await fetch(base + url, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), cookie, ...headers }, body: body && JSON.stringify(body) }); return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) }; };
let conf, kumaUrl;
// The authenticator app allows each code only once, so tests move on to the next time step.
const step0 = Math.floor(Date.now() / 30000), code = (secret, ahead = 0) => totp(secret, step0 + ahead);
before(async () => {
  kumaUrl = `http://127.0.0.1:${await listen(kuma)}`;
  conf = { SMTP_HOST: '127.0.0.1', SMTP_PORT: String(await listen(smtp)), SMTP_FROM: 'LabKeys <lab@example.org>', SMTP_TLS: 'off' };
  await boot(conf);
});
after(() => { child.kill(); kuma.close(); kuma.closeAllConnections(); smtp.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const future = '2999-01-02';
const sample = () => ({
  s: [{ id: 'plex', name: 'Plex', host: 'SECRET-HOST', monitor: 'Plex' }, { id: 'mc', name: 'Minecraft', host: '', monitor: 'Mine "craft"' }, { id: 'x', name: 'Unwatched', host: '' }],
  p: [{ id: 'a', name: 'Person-A', group: 'friends', mail: 'a@example.org', note: 'n', a: { plex: { use: true, user: 'usera' } } }, { id: 'b', name: 'Person-B', group: 'Freunde', mail: 'bad@example.org', a: { plex: { use: false } } }, { id: 'c', name: 'Person-C', group: 'family', mail: '', a: { mc: { use: true } } }],
  w: [{ id: 'w', title: 'Neustart', date: future, from: '20:00', to: '21:00', s: ['plex', 'gone'], note: '' }],
});

test('starts empty and shuts visitors out', async () => {
  const r = await call('GET', '/api/status');
  assert.equal(r.body.admin, false); assert.deepEqual(r.body.status.services, []); assert.deepEqual(r.body.status.maintenance, []);
  for (const [m, u] of [['GET', '/api/data'], ['PUT', '/api/data'], ['POST', '/api/maintenance/w/notify']]) assert.equal((await call(m, u, m === 'GET' ? undefined : {})).status, 401);
  for (const u of ['/data/data.json', '/../server.js', '/server.js', '/package.json']) assert.equal((await fetch(base + u)).status, 404);
  for (const u of ['/', '/app.js', '/shared.js', '/errors.de.js', '/app.css', '/icon.svg', '/font.woff2']) assert.equal((await fetch(base + u)).status, 200);
});
test('login', async () => {
  assert.equal((await call('POST', '/api/login', { password: 'wrong' })).status, 403);
  assert.equal((await call('POST', '/api/login', { password: PASSWORD }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  const r = await call('POST', '/api/login', { password: PASSWORD }, { 'X-Forwarded-Proto': 'https' });
  assert.equal(r.status, 200); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict.*Secure/);
  cookie = r.headers.get('set-cookie').split(';')[0];
});
test('saves, validates and detects conflicts', async () => {
  let r = await call('GET', '/api/data'); assert.equal(r.status, 200);
  const rev = r.body.rev; r = await call('PUT', '/api/data', { rev, data: sample() });
  assert.equal(r.status, 200); assert.deepEqual(r.body.data.w[0].s, ['plex']); assert.equal(r.body.data.p[1].group, 'friends', 'group from v0.2.0');
  assert.equal((await call('PUT', '/api/data', { rev, data: sample() })).status, 409);
  const bad = sample(); bad.p[0].mail = 'x@y, z@y'; assert.equal((await call('PUT', '/api/data', { rev: rev + 1, data: bad })).status, 400);
  const bad2 = sample(); bad2.p[0].id = '"><script>'; assert.throws(() => normalize(bad2));
});
test('Uptime Kuma is set up in the interface', async () => {
  const set = body => call('POST', '/api/kuma', body);
  for (const [b, re] of [[{ url: 'kuma', key: '' }, /http/], [{ url: kumaUrl, key: 'wrong' }, /rejects/], [{ url: kumaUrl, key: '' }, /requires/], [{ url: base, key: 'key' }, /error \(404\)/], [{ url: 'http://127.0.0.1:1', key: 'key' }, /not reachable/]]) { const r = await set(b); assert.equal(r.status, 400); assert.match(r.body.error, re); }
  assert.equal((await call('GET', '/api/data')).body.kuma.on, false);
  const r = await set({ url: kumaUrl + '/dashboard/3', key: 'key' });
  assert.deepEqual(r.body.kuma, { on: true, url: kumaUrl, key: true, error: '' }); assert.doesNotMatch(JSON.stringify(r.body), /"key":"key"/);
  assert.equal((await set({ url: kumaUrl, key: '' })).status, 200);
  assert.match((await set({ url: 'http://127.0.0.1:2', key: '' })).body.error, /also needs the API key/);
});
test('shows states from Uptime Kuma and leaks nothing private', async () => {
  const st = await until(async () => { const s = (await call('GET', '/api/status')).body.status; return s.services[0].uptime !== null && s; }, 'first measurements');
  assert.deepEqual(st.services.map(s => s.state), ['ok', 'down', 'off']); assert.ok(st.services[1].since);
  assert.deepEqual((await call('GET', '/api/data')).body.monitors, ['Mine "craft"', 'Plex']);
  assert.doesNotMatch(JSON.stringify(st), /Person-|SECRET-HOST|example\.org|usera/);
  values['Mine "craft"'] = 1;
  const o = await until(async () => (await call('GET', '/api/status')).body.status.outages[0], 'recovery'); assert.equal(o.name, 'Minecraft');
});
test('silence becomes unknown, not running', async () => {
  kumaUp = false;
  const s = await until(async () => { const x = (await call('GET', '/api/status')).body.status; return x.lost && x; }, 'lost');
  assert.deepEqual(s.services.map(x => x.state), ['unk', 'unk', 'off']);
  kumaUp = true; await until(async () => !(await call('GET', '/api/status')).body.status.lost, 'back');
});
test('sends one mail per person and reports failures', async () => {
  const r = await call('POST', '/api/maintenance/w/notify', { lang: 'de' });
  assert.deepEqual([r.body.sent, r.body.failed], [['Person-A'], ['Person-B']]);
  assert.equal(mails.length, 1); assert.match(mails[0].body, /Hallo,/); assert.equal(mails[0].to.length, 1); assert.ok(r.body.data.w[0].notified);
});
test('second factor: codes work once, recovery codes too', async () => {
  const old = cookie, login = code => call('POST', '/api/login', { password: PASSWORD, code });
  cookie = (await login()).headers.get('set-cookie').split(';')[0];
  const { secret, svg } = (await call('POST', '/api/totp/start', {})).body; assert.match(svg, /<svg/);
  assert.equal((await call('POST', '/api/totp/enable', { code: '000' })).status, 400);
  let r = await call('POST', '/api/totp/enable', { code: code(secret) }); assert.equal(r.body.codes.length, 10); assert.equal(r.body.security.totp, true);
  assert.equal((await fetch(base + '/api/data', { headers: { cookie: old } })).status, 401);
  assert.doesNotMatch(JSON.stringify((await call('GET', '/api/data')).body), new RegExp(secret));
  const recovery = r.body.codes[0];
  r = await login(); assert.equal(r.status, 403); assert.equal(r.body.totp, true); assert.equal(r.headers.get('set-cookie'), null);
  assert.equal((await login(code(secret))).status, 403, 'a used code is refused');
  assert.equal((await login(code(secret, 1))).status, 200);
  assert.equal((await login(recovery.toLowerCase())).status, 200); assert.equal((await login(recovery)).status, 403);
  r = await call('POST', '/api/totp/disable', {}); assert.equal(r.body.security.totp, false); assert.equal((await login()).status, 200);
});
test('passkeys', async () => {
  const origin = base.replace('127.0.0.1', 'localhost'), H = { Origin: origin }, sha = b => crypto.createHash('sha256').update(b).digest();
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = publicKey.export({ format: 'jwk' }), id = crypto.randomBytes(16);
  const cose = Buffer.concat([Buffer.from('a5010203262001215820', 'hex'), Buffer.from(jwk.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(jwk.y, 'base64url')]);
  const client = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o, crossOrigin: false })), b64 = b => b.toString('base64url');
  assert.equal((await call('POST', '/api/passkeys/options', {}, { Origin: 'http://192.168.1.5:8080' })).status, 400);
  let o = (await call('POST', '/api/passkeys/options', {}, H)).body.options; assert.equal(o.rp.id, 'localhost');
  const authData = Buffer.concat([sha('localhost'), Buffer.from([0x45, 0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 16]), id, cose]);
  const attestationObject = Buffer.concat([Buffer.from('a363666d74646e6f6e656761747453746d74a068617574684461746158', 'hex'), Buffer.from([authData.length]), authData]);
  let r = await call('POST', '/api/passkeys', { name: 'Test', response: { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(client('webauthn.create', o.challenge)), attestationObject: b64(attestationObject), transports: ['internal'] } } }, H);
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.security.passkeys[0].name, 'Test');

  const sign = (challenge, flags = 5, o2) => { const ad = Buffer.concat([sha('localhost'), Buffer.from([flags, 0, 0, 0, 0])]), cd = client('webauthn.get', challenge, o2); return { response: { id: b64(id), rawId: b64(id), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(crypto.sign('sha256', Buffer.concat([ad, sha(cd)]), privateKey)) } } }; };
  const challenge = async () => (await call('POST', '/api/passkey/options', {}, H)).body.challenge, login = b => call('POST', '/api/passkey/login', b, H);
  const good = sign(await challenge()); r = await login(good); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.match(r.headers.get('set-cookie'), /labkeys=/);
  assert.equal((await login(good)).status, 403, 'replay');
  assert.equal((await login(sign(await challenge(), 1))).status, 403, 'no user verification');
  assert.equal((await login(sign(await challenge(), 5, 'https://evil.example'))).status, 403, 'other origin');
  assert.equal((await login(sign(b64(Buffer.from('login.9999999999999.x.y'))))).status, 403, 'forged challenge');
  r = await call('POST', '/api/passkeys/remove', { id: b64(id) }); assert.deepEqual(r.body.security.passkeys, []);
  assert.equal((await login(sign(await challenge()))).status, 403);
});
test('login changes need a recent password; reset and password change', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'labkeys-')), req = { headers: {}, socket: {} };
  try {
    let a = new Auth(d, PASSWORD); req.headers.cookie = a.open(req); a.requireFresh(req);
    a.session(req).fresh -= 11 * 60000; assert.throws(() => a.requireFresh(req), { status: 403 });
    a.confirm(req, { password: PASSWORD }); a.requireFresh(req);
    a.totpEnable(req, { code: code(a.totpStart().secret) });
    a = new Auth(d, 'another-password'); assert.equal(a.session(req), null); assert.equal(a.view().totp, true);
    a = new Auth(d, 'another-password', true); assert.equal(a.view().totp, false);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
  assert.equal(totp(base32(Buffer.from('12345678901234567890')), 1), '287082'); // RFC 6238
});
test('survives a restart, a new password ends sessions', async () => {
  const stop = () => new Promise(r => { child.once('exit', r); child.kill(); });
  await stop(); await boot(conf);
  const r = await call('GET', '/api/data'); assert.equal(r.status, 200); assert.equal(r.body.data.p.length, 3);
  assert.equal(r.body.status.outages.length, 1);
  assert.equal(r.body.kuma.url, kumaUrl);
  await stop(); await boot({ ...conf, ADMIN_PASSWORD: 'another-long-password' });
  assert.equal((await call('GET', '/api/data')).status, 401);
  const codes = []; for (let i = 0; i < 11; i++) codes.push((await call('POST', '/api/login', { password: 'x' })).status);
  assert.equal(codes.at(-1), 429);
});
test('every server message has a German translation', () => {
  const found = new Set();
  for (const f of ['server.js', 'store.js', 'monitor.js', 'auth.js']) for (const l of fs.readFileSync(path.join(root, f), 'utf8').split('\n')) if (/Error\(|InputError|match\(|Internal/.test(l)) for (const m of l.matchAll(/['`]([A-Z][^'`]* [^'`]*)['`]/g)) found.add(m[1].replace(/ \(.*\)$/, ''));
  const missing = [...found].filter(t => !errorsDe[t] && !/^\[|is damaged|^Basic/.test(t));
  assert.ok(found.size > 25); assert.deepEqual(missing, []);
  const w = { title: 'T', date: '2026-12-26', from: '20:00', to: '21:00', s: ['a', 'b'], note: '' }, d = { s: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] };
  assert.match(mailText(w, d, 'en'), /on Saturday,? 26 December from 20:00 to 21:00: T\.\n\nDuring this time A and B will/); assert.match(mailText(w, d, 'de'), /am Samstag, 26\. Dezember von 20:00 bis 21:00 Uhr/);
});
test('maintenance past midnight, metric names', () => {
  const w = { date: '2026-12-23', from: '23:00', to: '01:00' };
  assert.ok(isActive(w, new Date('2026-12-24T00:30'))); assert.ok(!isPast(w, new Date('2026-12-24T00:30'))); assert.ok(isPast(w, new Date('2026-12-24T01:30')));
  assert.equal(parseMetrics('monitor_status{monitor_name="a,b}\\\\c",x="1"} 3').get('a,b}\\c'), 3);
});
