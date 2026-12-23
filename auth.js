import crypto from 'node:crypto';
import path from 'node:path';
import qrcode from 'qrcode-generator';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import { readJson, writeJson } from './store.js';

const TTL = 30 * 864e5, FRESH = 6e5, WINDOW = 9e5, STEP = 30;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const base32 = buf => [...buf].map(b => b.toString(2).padStart(8, '0')).join('').match(/.{1,5}/g).map(b => B32[parseInt(b.padEnd(5, '0'), 2)]).join('');
const unbase32 = s => Buffer.from([...s].map(c => B32.indexOf(c).toString(2).padStart(5, '0')).join('').match(/.{8}/g).map(b => parseInt(b, 2)));

/** RFC 6238 with SHA-1, 6 digits and 30 seconds, as every authenticator app expects. */
export function totp(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', unbase32(secret)).update(msg).digest(), o = h.at(-1) & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
const now = () => Math.floor(Date.now() / 1000 / STEP);
/** Returns the matching time step, so the same code cannot be used twice. */
const matchStep = (secret, code, last = 0) => [0, -1, 1].map(d => now() + d).find(s => s > last && totp(secret, s) === code);

export class AuthError extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }

export class Auth {
  constructor(dir, password, reset) {
    this.file = path.join(dir, 'auth.json');
    this.d = { sessions: {}, totp: null, passkeys: [], ...readJson(this.file, {}) };
    if (reset) { this.d.totp = null; this.d.passkeys = []; this.d.sessions = {}; }
    // A new password ends all sessions. 2FA and passkeys stay.
    const [s, h] = (this.d.pw ?? ':').split(':'), old = h && crypto.scryptSync(password, Buffer.from(s, 'hex'), 32);
    if (old && crypto.timingSafeEqual(old, Buffer.from(h, 'hex'))) { this.salt = Buffer.from(s, 'hex'); this.secret = old; }
    else { this.salt = crypto.randomBytes(16); this.secret = crypto.scryptSync(password, this.salt, 32); this.d.pw = `${this.salt.toString('hex')}:${this.secret.toString('hex')}`; this.d.sessions = {}; }
    this.attempts = []; this.key = crypto.randomBytes(32); this.used = new Map();
    this.save();
  }
  save() {
    for (const [k, v] of Object.entries(this.d.sessions)) if (v.exp < Date.now()) delete this.d.sessions[k];
    writeJson(this.file, this.d);
  }

  // ---------- Sessions: only hashes are stored ----------
  sid(req) { const t = /(?:^|;\s*)labkeys=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]; return t && sha(t); }
  session(req) { const s = this.d.sessions[this.sid(req)]; return s?.exp > Date.now() ? s : null; }
  cookie(req, value, age) { return `labkeys=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`; }
  open(req) {
    const t = crypto.randomBytes(32).toString('base64url');
    this.d.sessions[sha(t)] = { exp: Date.now() + TTL, fresh: Date.now() }; this.save();
    return this.cookie(req, t, TTL / 1000);
  }
  close(req) { delete this.d.sessions[this.sid(req)]; this.save(); return this.cookie(req, '', 0); }
  closeOthers(req) { const id = this.sid(req); this.d.sessions = { [id]: this.d.sessions[id] }; }
  /** Changes to the login need a password entered within the last ten minutes, so a stolen session is not enough. */
  requireFresh(req) { if (!(Date.now() - this.session(req).fresh < FRESH)) throw new AuthError(403, 'Please confirm your password', { confirm: true }); }

  // ---------- Password and second factor. 10 attempts per address and 100 in total within 15 minutes ----------
  throttle(req) {
    const ip = req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress;
    this.attempts = this.attempts.filter(a => a.at > Date.now() - WINDOW);
    if (this.attempts.length >= 100 || this.attempts.filter(a => a.ip === ip).length >= 10) throw new AuthError(429, 'Too many attempts. Wait 15 minutes.');
    this.attempts.push({ ip, at: Date.now() });
    return () => { this.attempts = this.attempts.filter(a => a.ip !== ip); };
  }
  checkPassword(p) { if (typeof p !== 'string' || p.length > 1000 || !crypto.timingSafeEqual(crypto.scryptSync(p, this.salt, 32), this.secret)) throw new AuthError(403, 'The password is wrong'); }
  login(req, { password, code }) {
    const ok = this.throttle(req);
    this.checkPassword(password);
    if (this.d.totp) {
      if (!code) throw new AuthError(403, 'Enter the code from your authenticator app', { totp: true });
      this.checkCode(String(code));
    }
    ok(); return this.open(req);
  }
  confirm(req, { password }) { const ok = this.throttle(req); this.checkPassword(password); ok(); this.session(req).fresh = Date.now(); this.save(); }
  checkCode(input) {
    const code = input.replace(/[\s-]/g, '').toUpperCase(), t = this.d.totp, step = matchStep(t.secret, code, t.last);
    if (step) { t.last = step; return this.save(); }
    const i = t.codes.indexOf(sha(code));
    if (i < 0) throw new AuthError(403, 'The code is wrong', { totp: true });
    t.codes.splice(i, 1); this.save();
  }
  totpStart() {
    const secret = this.pending = base32(crypto.randomBytes(20)), qr = qrcode(0, 'M');
    qr.addData(`otpauth://totp/LabKeys:admin?secret=${secret}&issuer=LabKeys`); qr.make();
    return { secret, svg: qr.createSvgTag({ cellSize: 5, margin: 20, scalable: true }) };
  }
  totpEnable(req, { code }) {
    if (!this.pending) throw new AuthError(409, 'Start the setup again');
    const step = matchStep(this.pending, String(code ?? '').replace(/\s/g, ''));
    if (!step) throw new AuthError(400, 'The code is wrong. Also check the time on your phone.');
    const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(10)).slice(0, 12));
    this.d.totp = { secret: this.pending, last: step, codes: codes.map(sha) }; this.pending = null;
    this.closeOthers(req); this.save();
    return { codes: codes.map(c => c.match(/.{4}/g).join('-')) };
  }
  totpDisable() { this.d.totp = null; this.save(); }

  // ---------- Passkeys. Challenges are signed instead of stored, so nobody can flood the memory. ----------
  challenge(kind) {
    const c = `${kind}.${Date.now() + 3e5}.${crypto.randomBytes(16).toString('hex')}`;
    return `${c}.${crypto.createHmac('sha256', this.key).update(c).digest('hex')}`;
  }
  checkChallenge(kind) {
    return b64 => {
      const c = Buffer.from(b64, 'base64url').toString(), i = c.lastIndexOf('.'), [k, exp] = c.split('.');
      const mac = crypto.createHmac('sha256', this.key).update(c.slice(0, i)).digest('hex'), got = c.slice(i + 1);
      if (got.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(mac)) || k !== kind || Number(exp) < Date.now() || this.used.has(c)) return false;
      for (const [u, e] of this.used) if (e < Date.now()) this.used.delete(u);
      this.pendingUse = [c, Number(exp)];
      return true;
    };
  }
  origin(req) {
    let u; try { u = new URL(req.headers.origin); } catch { throw new AuthError(400, 'The browser did not send an address'); }
    const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost');
    if ((u.protocol !== 'https:' && !local) || /^[\d.]+$|^\[/.test(u.hostname)) throw new AuthError(400, 'Passkeys only work over HTTPS with a domain name');
    return { origin: u.origin, rpID: u.hostname };
  }
  passkeyOptions(req) {
    const { rpID } = this.origin(req);
    return generateRegistrationOptions({
      rpName: 'LabKeys', rpID, userName: 'admin', userDisplayName: 'LabKeys Admin', userID: new TextEncoder().encode('labkeys-admin'), challenge: this.challenge('add'),
      excludeCredentials: this.d.passkeys.filter(p => p.rpID === rpID).map(p => ({ id: p.id, transports: p.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
  }
  async passkeyAdd(req, { name, response }) {
    const { origin, rpID } = this.origin(req); let r;
    try { r = await verifyRegistrationResponse({ response, expectedChallenge: this.checkChallenge('add'), expectedOrigin: origin, expectedRPID: rpID, requireUserVerification: true }); } catch (e) { console.error('[passkey]', e.message); }
    if (!r?.verified) throw new AuthError(400, 'The passkey could not be verified');
    const c = r.registrationInfo.credential;
    if (this.d.passkeys.some(p => p.id === c.id)) throw new AuthError(409, 'This passkey is already set up');
    this.d.passkeys.push({ id: c.id, key: Buffer.from(c.publicKey).toString('base64url'), counter: c.counter, transports: c.transports, origin, rpID, name: String(name ?? '').trim().slice(0, 60) || 'Passkey', created: new Date().toISOString() });
    this.save();
  }
  passkeyRemove(id) { this.d.passkeys = this.d.passkeys.filter(p => p.id !== id); this.save(); }
  passkeyLoginOptions(req) { return generateAuthenticationOptions({ rpID: this.origin(req).rpID, userVerification: 'required', challenge: this.challenge('login') }); }
  async passkeyLogin(req, { response }) {
    const p = this.d.passkeys.find(x => x.id === response?.id); let r;
    if (!p) throw new AuthError(403, 'This passkey is not set up here');
    const check = this.checkChallenge('login'); let c;
    try {
      r = await verifyAuthenticationResponse({
        response, expectedChallenge: x => { const ok = check(x); c = this.pendingUse; return ok; }, expectedOrigin: p.origin, expectedRPID: p.rpID, requireUserVerification: true,
        credential: { id: p.id, publicKey: new Uint8Array(Buffer.from(p.key, 'base64url')), counter: p.counter, transports: p.transports },
      });
    } catch (e) { console.error('[passkey]', e.message); }
    if (!r?.verified || this.used.has(c[0])) throw new AuthError(403, 'Logging in with the passkey failed');
    this.used.set(...c); p.counter = r.authenticationInfo.newCounter;
    return this.open(req);
  }
  view() { return { totp: !!this.d.totp, codes: this.d.totp?.codes.length ?? 0, passkeys: this.d.passkeys.map(({ id, name, created, rpID }) => ({ id, name, created, rpID })) }; }
}
