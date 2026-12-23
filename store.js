import fs from 'node:fs';
import path from 'node:path';
import { GROUPS, isoDay } from './public/shared.js';

const BACKUPS = 14;
const OLD_GROUPS = { Familie: 'family', Freunde: 'friends', Kollegen: 'colleagues' }; // saved by v0.2.0

export class InputError extends Error {}

/** Write to a temp file first, so a crash never leaves a half-written file. */
export function writeJson(file, value) {
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, JSON.stringify(value)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}

/** Missing file: fallback. Damaged file: throw, so it is never silently replaced. */
export function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
  try { return JSON.parse(text); } catch { throw new Error(`${file} is damaged. Restore it from the backups folder.`); }
}

const list = v => { if (!Array.isArray(v) || v.length > 500) throw new InputError('Invalid data'); return v; };
const text = (v, max = 200) => { if (v != null && typeof v !== 'string') throw new InputError('Invalid data'); return (v ?? '').trim().slice(0, max); };
const need = (v, what) => { const t = text(v); if (!t) throw new InputError(`${what} is missing`); return t; };
const match = (v, re, msg) => { const t = text(v); if (!re.test(t)) throw new InputError(msg); return t; };
const ID = /^[A-Za-z0-9-]{1,64}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const date = v => { const t = match(v, /^\d{4}-\d\d-\d\d$/, 'Invalid date'); if (isNaN(new Date(t)) || new Date(t).toISOString().slice(0, 10) !== t) throw new InputError('Invalid date'); return t; };

/** Keep only known fields and drop references to services that no longer exist. */
export function normalize(d) {
  if (!d || typeof d !== 'object') throw new InputError('Invalid data');
  const seen = new Set(), id = v => { const i = match(v, ID, 'Invalid data'); if (seen.has(i)) throw new InputError('Invalid data'); seen.add(i); return i; };
  const s = list(d.s).map(x => ({ id: id(x?.id), name: need(x.name, 'Name'), host: text(x.host), note: text(x.note, 2000), monitor: text(x.monitor, 300) }));
  const ids = new Set(s.map(x => x.id));
  const p = list(d.p).map(x => ({
    id: id(x?.id), name: need(x.name, 'Name'), group: GROUPS.includes(x.group) ? x.group : OLD_GROUPS[x.group] ?? GROUPS[0],
    mail: x.mail ? match(x.mail, /^[^\s@,;:<>"()]+@[^\s@,;:<>"()]+$/, 'The email address is invalid') : '', note: text(x.note, 2000),
    a: Object.fromEntries(Object.entries(x.a ?? {}).filter(([k, v]) => ids.has(k) && v).map(([k, v]) => [k, { use: !!v.use, admin: !!v.admin, user: text(v.user), note: text(v.note, 2000) }])),
  }));
  const w = list(d.w).map(x => ({
    id: id(x?.id), title: need(x.title, 'Title'), date: date(x.date), from: match(x.from, TIME, 'Invalid time'), to: match(x.to, TIME, 'Invalid time'),
    s: [...new Set(list(x.s))].filter(i => ids.has(i)), note: text(x.note, 2000), notified: text(x.notified, 40),
  }));
  return { s, p, w };
}

export class Store {
  constructor(dir) {
    this.dir = dir; this.file = path.join(dir, 'data.json');
    const saved = readJson(this.file, { rev: 0, data: { s: [], p: [], w: [] } });
    this.rev = saved.rev; this.data = normalize(saved.data);
  }
  save(input) {
    const data = normalize(input);
    this.backup();
    writeJson(this.file, { rev: this.rev + 1, data });
    this.rev++; this.data = data;
  }
  /** Once a day, keep the state from before the day's first change. */
  backup() {
    const dir = path.join(this.dir, 'backups'), file = path.join(dir, `data-${isoDay(new Date())}.json`);
    if (!fs.existsSync(this.file) || fs.existsSync(file)) return;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(this.file, file);
    fs.readdirSync(dir).filter(f => /^data-.*\.json$/.test(f)).sort().slice(0, -BACKUPS).forEach(f => fs.unlinkSync(path.join(dir, f)));
  }
}
