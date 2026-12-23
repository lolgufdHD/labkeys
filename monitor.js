import path from 'node:path';
import { InputError, readJson, writeJson } from './store.js';
import { isActive, isoDay, isPast } from './public/shared.js';

const DAYS = 30;

/** Read monitor_status from Uptime Kuma's Prometheus text: Map name -> 0 down, 1 up, 2 pending, 3 maintenance. */
export function parseMetrics(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    const m = /^monitor_status\{(.*)\}\s+(\d+)/.exec(line);
    const name = m && /(?:^|,)monitor_name="((?:[^"\\]|\\.)*)"/.exec(m[1]);
    if (name) out.set(name[1].replace(/\\(.)/g, (_, c) => c === 'n' ? '\n' : c), Number(m[2]));
  }
  return out;
}

export class KumaError extends Error {}
/** Ask Uptime Kuma once. Throws a KumaError with a message for the settings page. */
export async function fetchKuma({ url, key }) {
  let r, body;
  try {
    r = await fetch(url + '/metrics', { headers: key ? { Authorization: 'Basic ' + Buffer.from(':' + key).toString('base64') } : {}, signal: AbortSignal.timeout(15000), redirect: 'manual' });
    body = await r.text();
  } catch (e) { throw new KumaError('Uptime Kuma is not reachable' + (e.name === 'TimeoutError' ? ' (timeout)' : e.cause?.code ? ` (${e.cause.code})` : '')); }
  if (r.status === 401) throw new KumaError(key ? 'Uptime Kuma rejects the API key' : 'Uptime Kuma requires an API key');
  if (r.status >= 300 && r.status < 400) throw new KumaError('The address redirects, for example to a login page. Enter the direct address of Uptime Kuma');
  if (!r.ok) throw new KumaError(`Uptime Kuma answers with an error (${r.status})`);
  if (!/^# (HELP|TYPE) /m.test(body)) throw new KumaError('This address is not Uptime Kuma, or its metrics are switched off');
  return parseMetrics(body);
}

const dayKeys = () => Array.from({ length: DAYS }, (_, i) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - DAYS + 1 + i); return isoDay(d); });

export class Monitor {
  constructor({ dir, store, seconds }) {
    Object.assign(this, { store, seconds });
    this.file = path.join(dir, 'status.json'); this.settings = path.join(dir, 'settings.json');
    // last: last successful poll, cur: current state, days: [up, down, unknown] polls per day, out: outages
    this.h = readJson(this.file, { last: null, cur: {}, days: {}, out: [] });
    this.use(readJson(this.settings, {}).kuma ?? null);
  }
  use(kuma) { this.kuma = kuma; this.monitors = []; this.error = ''; this.fresh = false; this.started = Date.now(); }
  get on() { return !!this.kuma; }
  view() { return { on: this.on, url: this.kuma?.url ?? '', key: !!this.kuma?.key, error: this.error }; }
  /** Only a connection that works is saved. An empty key keeps the old one, but never for another address. */
  async connect(input) {
    let u; try { u = new URL(String(input.url ?? '').trim()); } catch { }
    if (!u || !/^https?:$/.test(u.protocol) || u.username) throw new InputError('The address must start with http:// or https://');
    const url = u.origin, old = this.kuma;
    let key = String(input.key ?? '').trim();
    if (!key && old?.key) { if (old.url !== url) throw new InputError('A new address also needs the API key'); key = old.key; }
    let found; try { found = await fetchKuma({ url, key }); } catch (e) { throw new InputError(e.message); }
    writeJson(this.settings, { kuma: { url, key } }); this.use({ url, key }); this.took(found); this.record(found);
  }
  disconnect() { writeJson(this.settings, {}); this.use(null); }
  took(found) { this.monitors = [...found.keys()].sort((a, b) => a.localeCompare(b)); this.error = ''; this.fresh = true; }
  /** Silence for three polls means we no longer know anything. */
  get lost() { return this.on && Date.now() - Math.max(this.h.last ?? 0, this.fresh ? 0 : this.started) > this.seconds * 3000; }

  start() { const loop = async () => { if (this.on) await this.poll(); this.timer = setTimeout(loop, this.seconds * 1000); }; loop(); }
  async poll() {
    const kuma = this.kuma; let found = null, error = '';
    try { found = await fetchKuma(kuma); } catch (e) { error = e.message; }
    if (kuma !== this.kuma) return; // changed in the meantime
    if (found) this.took(found);
    else { if (error !== this.error) console.error('[kuma]', error); this.error = error; }
    try { this.record(found); } catch (e) { console.error('[kuma] could not store the measurements:', e.message); }
  }
  record(found, now = Date.now()) {
    const { h } = this, today = isoDay(new Date(now)), keep = new Set(dayKeys());
    if (found) h.last = now;
    const services = this.store.data.s.filter(s => s.monitor), ids = new Set(services.map(s => s.id));
    for (const s of services) {
      const day = (h.days[s.id] ??= {})[today] ??= [0, 0, 0], prev = h.cur[s.id], v = found?.get(s.monitor);
      if (!found || v === undefined) { if (found || this.lost) { day[2]++; if (found) h.cur[s.id] = 'unk'; } continue; }
      let st = v === 2 ? (prev && prev !== 'unk' ? prev : 'ok') : ['down', 'ok', , 'mnt'][v] ?? 'unk';
      if (st === 'down' && this.store.data.w.some(w => w.s.includes(s.id) && isActive(w, new Date(now)))) st = 'mnt';
      h.cur[s.id] = st;
      if (st === 'ok') day[0]++; else if (st === 'down') day[1]++;
      const open = h.out.find(o => o.s === s.id && !o.to);
      if (st === 'down' && !open) h.out.push({ s: s.id, from: now, to: null });
      else if ((st === 'ok' || st === 'mnt') && open) open.to = now;
    }
    for (const id of Object.keys(h.cur)) if (!ids.has(id)) delete h.cur[id];
    for (const [id, days] of Object.entries(h.days)) { if (!ids.has(id)) delete h.days[id]; else for (const d of Object.keys(days)) if (!keep.has(d)) delete days[d]; }
    h.out = h.out.filter(o => ids.has(o.s) && (!o.to || now - o.to < DAYS * 864e5));
    writeJson(this.file, h);
  }
  /** Everything a visitor may see. No people, access, hosts or counts of affected people. */
  publicStatus() {
    const { h, store: { data } } = this, lost = this.lost, keys = dayKeys(), name = id => data.s.find(s => s.id === id)?.name;
    return {
      lost, last: h.last,
      services: data.s.map(s => {
        const days = h.days[s.id] ?? {}, sum = i => keys.reduce((n, k) => n + (days[k]?.[i] ?? 0), 0), up = sum(0), down = sum(1);
        const state = !s.monitor ? 'off' : lost || !this.on ? 'unk' : h.cur[s.id] ?? 'unk';
        return {
          id: s.id, name: s.name, state,
          since: state === 'down' ? h.out.find(o => o.s === s.id && !o.to)?.from ?? null : null,
          uptime: s.monitor && up + down ? 100 * up / (up + down) : null,
          days: s.monitor ? keys.map(k => { const [u, d] = days[k] ?? [0, 0]; return { day: k, down: u + d ? Math.round(d * this.seconds / 60) : null }; }) : [],
        };
      }),
      maintenance: data.w.filter(w => !isPast(w)).map(w => ({ id: w.id, title: w.title, date: w.date, from: w.from, to: w.to, note: w.note, services: w.s.map(name) })),
      outages: h.out.filter(o => o.to).sort((a, b) => b.from - a.from).slice(0, 10).map(o => ({ name: name(o.s), from: o.from, to: o.to })).filter(o => o.name),
    };
  }
}
