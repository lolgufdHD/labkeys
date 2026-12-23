import * as shared from './shared.js';
import errorsDe from './errors.de.js';

const { GROUPS: G, affected, isoDay, isPast } = shared;
// ---------- Language: the visitor's choice, otherwise the browser's. Switching reloads the page. ----------
let saved; try { saved = localStorage.getItem('lang'); } catch { }
const lang = saved === 'de' || saved === 'en' ? saved : /^de/i.test(navigator.language) ? 'de' : 'en', LOC = shared.locale(lang);
const _ = (de, en) => lang === 'de' ? de : en;
document.documentElement.lang = lang;
const join = l => shared.join(l, lang), longDate = s => shared.longDate(s, lang), mailText = (w, d) => shared.mailText(w, d, lang);
/** Server messages are English and may end in a detail in brackets, which stays as it is. */
const tr = s => { const [, text, more = ''] = /^(.*?)( \([^()]*\))?$/s.exec(s); return lang === 'de' && errorsDe[text] ? errorsDe[text] + more : s; };

const $ = i => document.getElementById(i), e = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt()};`), NOH = _('Ohne Server', 'No server');
const I = d => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const IC = { status: 'M3 12h4l3 8 4-16 3 8h4', people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2M16 3.500a4 4 0 0 1 0 7.500M22 21v-2a4 4 0 0 0-3-3.800', services: 'M3 4h18v7H3zM3 13h18v7H3zM7 7.500h.01M7 16.500h.01', maintenance: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 2v5M16 2v5', settings: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM8 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', plus: 'M12 5v14M5 12h14', x: 'M6 6l12 12M18 6L6 18' };
const TAB = { status: 'Status', people: _('Personen', 'People'), services: _('Dienste', 'Services'), maintenance: _('Wartungen', 'Maintenance'), settings: _('Einstellungen', 'Settings') };
const GN = { family: _('Familie', 'Family'), friends: _('Freunde', 'Friends'), colleagues: _('Kollegen', 'Colleagues') };

// S: data (only when logged in), T: public status, X: rest of the server's answer
let S = { s: [], p: [], w: [] }, T = null, X = {}, rev = 0;
let tab = 'status', logged = false, hasPasskey = false, guest = false, q = '', grp = '', view = null, prev = null, timer;
const adm = () => logged && !guest;

// ---------- Server ----------
async function api(method, url, body) {
  let r;
  try { r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Error(_('LabKeys ist nicht erreichbar', 'LabKeys is not reachable')); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && logged) { logged = false; closeD(); await load().catch(() => {}); draw(); }
  if (!r.ok) throw Object.assign(new Error(j.error ? tr(j.error) : `${_('Fehler', 'Error')} ${r.status}`), j);
  return j;
}
const take = r => { X = r; rev = r.rev; T = r.status; };
async function load() {
  const r = await api('GET', '/api/status');
  logged = r.admin; hasPasskey = r.passkey; T = r.status;
  if (logged) { const d = await api('GET', '/api/data'); take(d); S = d.data; }
}
// Saves run one after the other. After a failure the queued ones are dropped, since they build on the failed one.
let queue = Promise.resolve(), epoch = 0;
function commit(msg, before) {
  const snap = structuredClone(S), mine = epoch;
  queue = queue.then(async () => {
    if (mine !== epoch) return;
    try {
      take(await api('PUT', '/api/data', { rev, data: snap }));
      prev = before; if (tab === 'status') draw(); toast(msg, !!before);
    } catch (err) {
      epoch++; prev = null;
      try { await load(); } catch { }
      draw(); if (view && !view.form) panel(view);
      toast(`${_('Nicht gespeichert.', 'Not saved.')} ${err.message}`);
    }
  });
  return queue;
}
function change(msg, fn) { const before = JSON.stringify(S); fn(); draw(); return commit(msg, before); }
function toast(msg, u) { $('t').firstElementChild.textContent = msg; $('undo').hidden = !u; ($('d').open ? $('d') : document.body).append($('t')); try { $('t').showPopover(); } catch { } clearTimeout(timer); timer = setTimeout(() => { try { $('t').hidePopover(); } catch { } }, 6000); }

// ---------- Helpers ----------
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
const nextSat = () => { let n = 3; while (day(n).getDay() !== 6) n++; return isoDay(day(n)); };
const by = (l, i) => S[l].find(x => x.id === i), h = s => s.host || NOH, de = (n, a, b) => `${n} ${n === 1 ? a : b}`, pers = n => de(n, _('Person', 'person'), _('Personen', 'people'));
const hosts = () => [...new Set(S.s.map(h))].sort((a, b) => (a === NOH) - (b === NOH) || a.localeCompare(b, LOC)), onHost = x => S.s.filter(s => h(s) === x);
const who = s => S.p.filter(p => p.a[s.id]), hit = w => affected(w, S), svcs = w => S.s.filter(s => w.s.includes(s.id));
const LAB = { ok: _('läuft', 'up'), down: _('gestört', 'down'), unk: _('unbekannt', 'unknown'), mnt: _('Wartung', 'maintenance'), off: _('nicht überwacht', 'not monitored') };
const when = t => { const d = new Date(t), c = d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' }); return isoDay(d) === isoDay(new Date()) ? _(`${c} Uhr`, c) : `${d.toLocaleDateString(LOC, { day: 'numeric', month: 'long' })}, ${_(`${c} Uhr`, c)}`; };
const dur = ms => { const m = Math.max(1, Math.round(ms / 6e4)); return m < 60 ? de(m, 'Minute', _('Minuten', 'minutes')).replace('Minute', _('Minute', 'minute')) : `${Math.floor(m / 60)} ${_('Std.', 'h')}${m % 60 ? ` ${m % 60} ${_('Min.', 'min')}` : ''}`; };
const byDate = (a, b) => (a.date + a.from).localeCompare(b.date + b.from);

// ---------- Views ----------
const tile = (p, s, txt) => { const a = p.a[s.id]; return `<button class="${a.use ? '' : 'idle'}" data-cell="${p.id}|${s.id}" title="${a.use ? _('nutzt es', 'uses it') : _('hat Zugriff, nutzt es nicht', 'has access, does not use it')}">${e(txt)}${a.admin ? ' (Admin)' : ''}</button>`; };
function wCard(w) {
  const a = adm(), old = isPast(w), n = a ? svcs(w).map(s => s.name) : w.services, H = a ? hit(w) : [];
  return `<section class="mw ${old ? 'old' : ''}"><h3>${e(w.title)}</h3><p>${longDate(w.date)}, ${_(`${e(w.from)} bis ${e(w.to)} Uhr`, `${e(w.from)} to ${e(w.to)}`)}. ${n.length ? _('Betroffen: ', 'Affected: ') + e(join(n)) + '.' : a ? _('Noch kein Dienst ausgewählt.', 'No service selected yet.') : ''}</p>${w.note ? `<p>${e(w.note)}</p>` : ''}${a ? `<p>${H.length ? `<strong>${_('Betrifft', 'Affects')} ${pers(H.length)}:</strong> ${e(join(H.map(p => p.name)))}` : _('Betrifft niemanden.', 'Affects nobody.')}${w.notified ? ` ${_('Benachrichtigt am', 'Notified on')} ${when(w.notified)}.` : ''}</p><div class="row">${H.length && !old ? `<button class="b" data-mail="${w.id}">${_(H.length === 1 ? 'Person benachrichtigen' : `Diese ${H.length} benachrichtigen`, H.length === 1 ? 'Notify this person' : `Notify these ${H.length}`)}</button>` : ''}<button class="b o" data-w="${w.id}">${_('Bearbeiten', 'Edit')}</button></div>` : ''}</section>`;
}
const bars = s => `<div class="su" role="img" aria-label="${_('Verlauf der letzten 30 Tage', 'History of the last 30 days')}">${s.days.map((d, i) => `<i class="${d.down === null ? 'unk' : (i === 29 && s.state === 'down') || d.down > 120 ? 'bad' : d.down ? 'mid' : ''}" title="${longDate(d.day)}: ${d.down === null ? _('keine Daten', 'no data') : d.down ? _(`${de(d.down, 'Minute', 'Minuten')} Ausfall`, `${de(d.down, 'minute', 'minutes')} of downtime`) : _('kein Ausfall', 'no downtime')}"></i>`).join('')}</div><div class="lg"><span>${_('vor 30 Tagen', '30 days ago')}</span><span>${s.uptime === null ? _('noch keine Daten', 'no data yet') : (Math.floor(s.uptime * 100) / 100).toLocaleString(LOC, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' %'}</span><span>${_('heute', 'today')}</span></div>`;
function hero() {
  const of = st => T.services.filter(s => s.state === st), names = l => join(l.map(s => s.name)), down = of('down'), unk = of('unk'), mnt = of('mnt'), ok = of('ok');
  if (!T.services.length) return ['calm', _('Noch keine Dienste', 'No services yet'), adm() ? _('Lege unter „Dienste“ deinen ersten Dienst an.', 'Add your first one under “Services”.') : _('Hier erscheint bald der Status der Dienste.', 'Their status will appear here soon.')];
  if (T.lost && unk.length) return ['bad', _('Status unbekannt', 'Status unknown'), _(`${T.last ? `Seit ${when(T.last)} kommen` : 'Es kommen'} keine Messwerte an. Vielleicht ist zu Hause Strom oder Internet ausgefallen.`, `No measurements have arrived${T.last ? ` since ${when(T.last)}` : ''}. The power or internet at home may be out.`)];
  if (down.length) { const t = Math.min(...down.map(s => s.since ?? Infinity)); return ['bad', `${names(down)} ${down.length === 1 ? _('ist gestört', 'is down') : _('sind gestört', 'are down')}`, `${isFinite(t) ? _(`Seit ${when(t)} nicht erreichbar. `, `Unreachable since ${when(t)}. `) : ''}${unk.length ? `${_('Unbekannt', 'Unknown')}: ${names(unk)}.` : ok.length ? _('Alle anderen überwachten Dienste laufen.', 'All other monitored services are up.') : ''}`]; }
  if (unk.length) return ['calm', _('Status teilweise unbekannt', 'Status partly unknown'), `${_('Keine Messwerte für', 'No measurements for')} ${names(unk)}.`];
  if (mnt.length) return ['calm', _('Wartung läuft', 'Maintenance in progress'), `${_('Gerade in Wartung', 'Under maintenance')}: ${names(mnt)}.`];
  if (!ok.length) return ['calm', _('Noch keine Messwerte', 'No measurements yet'), adm() ? _('Wähle bei deinen Diensten den passenden Monitor aus Uptime Kuma aus.', 'Pick the matching Uptime Kuma monitor for each service.') : _('Die Dienste werden noch nicht überwacht.', 'The services are not monitored yet.')];
  return ['', _('Alles läuft', 'Everything is up'), _('Keine Störungen bekannt.', 'No known problems.')];
}
const V = {
  status() {
    const a = adm(), H = hero(), up = a ? S.w.filter(w => !isPast(w)).sort(byDate) : [...T.maintenance].sort(byDate);
    return `<section class="hero ${H[0]}"><h2>${e(H[1])}</h2><p>${e(H[2])}</p></section>${a && X.kuma && (!X.kuma.on || X.kuma.error) ? `<div class="mw old"><h3>${X.kuma.on ? _('Uptime Kuma meldet sich nicht', 'Uptime Kuma is not responding') : _('Uptime Kuma ist nicht verbunden', 'Uptime Kuma is not connected')}</h3><p>${X.kuma.on ? e(tr(X.kuma.error)) + '.' : _('Verbinde es, damit hier Messwerte erscheinen.', 'Connect it to see measurements here.')}</p><div class="row"><button class="b" data-form="kuma">${X.kuma.on ? _('Verbindung prüfen', 'Check connection') : _('Verbinden', 'Connect')}</button></div></div>` : ''}${up.length ? `<h2>${_('Geplante Wartungen', 'Planned maintenance')}</h2>${up.map(wCard).join('')}` : ''}${T.services.length ? `<h2>${_('Dienste', 'Services')}</h2><div class="g">${T.services.map(s => { const d = a && by('s', s.id); return `<article class="k"><div class="sv"><div><strong>${e(s.name)}</strong>${d ? `<span>${e(h(d))}, ${pers(who(d).length)}</span>` : ''}</div><span class="sp ${s.state}">${LAB[s.state]}</span></div>${s.state === 'off' ? '' : bars(s)}</article>`; }).join('')}</div>` : ''}${T.outages.length ? `<h2>${_('Vergangene Störungen', 'Past outages')}</h2><div class="log">${T.outages.map(o => `<div class="k"><strong>${_(`${e(o.name)} war ${dur(o.to - o.from)} gestört`, `${e(o.name)} was down for ${dur(o.to - o.from)}`)}</strong><p>${_('Ab', 'From')} ${when(o.from)}. ${_('Behoben.', 'Resolved.')}</p></div>`).join('')}</div>` : ''}`;
  },
  people() {
    const L = S.p.filter(p => (!grp || p.group === grp) && (!q || (p.name + ' ' + S.s.filter(s => p.a[s.id]).map(s => s.name).join(' ')).toLowerCase().includes(q.toLowerCase())));
    return `<div class="fl"><input id="q" type="search" value="${e(q)}" placeholder="${_('Person oder Dienst suchen', 'Search people or services')}" aria-label="${_('Person oder Dienst suchen', 'Search people or services')}" autocomplete="off"><div class="ch">${['', ...G].map(g => `<button data-g="${g}" aria-pressed="${g === grp}">${GN[g] ?? _('Alle', 'All')}</button>`).join('')}</div></div><div class="g">${L.map(p => `<article class="k f${G.indexOf(p.group)}"><button class="kh" data-p="${p.id}"><span class="av" aria-hidden="true">${e([...p.name][0] || '?')}</span><span><strong>${e(p.name)}</strong>${GN[p.group]}</span></button><div class="c">${S.s.filter(s => p.a[s.id]).map(s => tile(p, s, s.name)).join('') || `<button class="plus" data-p="${p.id}">${_('Zugriff vergeben', 'Grant access')}</button>`}</div></article>`).join('') || `<p>${S.p.length ? _('Nichts gefunden. Prüfe Suche und Gruppe.', 'Nothing found. Check the search and group.') : _('Noch keine Personen. Lege die erste an.', 'No people yet. Add the first one.')}</p>`}</div>`;
  },
  services() { return hosts().map(x => `<h2>${e(x)}</h2><div class="g">${onHost(x).map(s => { const W = who(s); return `<article class="k"><button class="kh" data-svc="${s.id}"><span><strong>${e(s.name)}</strong>${W.length ? pers(W.length) : _('niemand hat Zugriff', 'nobody has access')}</span></button>${W.length ? `<div class="c">${W.map(p => tile(p, s, p.name)).join('')}</div>` : ''}</article>`; }).join('')}</div>`).join('') || `<p>${_('Noch keine Dienste. Lege den ersten an.', 'No services yet. Add the first one.')}</p>`; },
  maintenance() { const L = [...S.w].sort(byDate), n = L.filter(w => !isPast(w)), o = L.filter(w => isPast(w)).reverse(); return (n.map(wCard).join('') || `<p>${_('Keine Wartung geplant.', 'No maintenance planned.')}</p>`) + (o.length ? `<h2>${_('Vergangen', 'Past')}</h2>` + o.map(wCard).join('') : ''); },
  settings() {
    const k = X.kuma, c = X.security, card = (t, st, good, text, btn) => `<article class="k"><div class="sv"><strong>${t}</strong><span class="sp ${good ? '' : 'off'}">${st}</span></div><p class="kt">${text}</p>${btn ? `<div class="row">${btn}</div>` : ''}</article>`;
    return `<div class="g">${card('Uptime Kuma', !k.on ? _('nicht verbunden', 'not connected') : k.error ? _('Fehler', 'error') : _('verbunden', 'connected'), k.on && !k.error, k.on ? `${e(k.url)}<br>${k.error ? e(tr(k.error)) + '.' : _(`${de(X.monitors.length, 'Monitor', 'Monitore')} gefunden. Den passenden Monitor wählst du beim jeweiligen Dienst aus.`, `${de(X.monitors.length, 'monitor', 'monitors')} found. Pick the matching one in each service.`)}` : _('Liefert die Messwerte für die Statusseite.', 'Provides the measurements for the status page.'), k.on ? `<button class="b" data-form="kuma">${_('Ändern', 'Change')}</button><button class="b err" data-post="kuma/disconnect" data-msg="${_('Verbindung getrennt', 'Disconnected')}">${_('Trennen', 'Disconnect')}</button>` : `<button class="b go" data-form="kuma">${_('Verbinden', 'Connect')}</button>`)}
    ${card(_('Zwei-Faktor-Anmeldung', 'Two-factor login'), c.totp ? _('aktiv', 'on') : _('aus', 'off'), c.totp, c.totp ? _(`Nach dem Passwort fragt LabKeys nach einem Code. Noch ${de(c.codes, 'Wiederherstellungscode', 'Wiederherstellungscodes')} übrig.`, `LabKeys asks for a code after the password. ${de(c.codes, 'recovery code', 'recovery codes')} left.`) : _('Fragt nach dem Passwort zusätzlich nach einem Code aus einer Authenticator-App.', 'Asks for a code from an authenticator app after the password.'), c.totp ? `<button class="b" data-totp>${_('Neu einrichten', 'Set up again')}</button><button class="b err" data-post="totp/disable" data-msg="${_('Zwei-Faktor-Anmeldung ausgeschaltet', 'Two-factor login turned off')}">${_('Ausschalten', 'Turn off')}</button>` : `<button class="b go" data-totp>${_('Einrichten', 'Set up')}</button>`)}
    ${card(_('Mailversand', 'Mail'), X.mail ? _('eingerichtet', 'set up') : _('aus', 'off'), X.mail, X.mail ? _('Wartungsmails gehen über deinen Mailserver.', 'Maintenance mails go through your mail server.') : _('Trage die SMTP-Zugangsdaten in den Umgebungsvariablen ein.', 'Set the SMTP credentials in the environment variables.'))}</div>
    <h2>Passkeys</h2><p class="kt">${_('Damit meldest du dich per Fingerabdruck, Gesicht oder Geräte-PIN an, ohne Passwort und ohne Code.', 'Log in with your fingerprint, face or device PIN, without password or code.')}</p>
    ${c.passkeys.length ? `<div class="ls">${c.passkeys.map(p => `<div class="li" style="cursor:default"><span><strong>${e(p.name)}</strong><small>${e(p.rpID)}, ${_('seit', 'since')} ${new Date(p.created).toLocaleDateString(LOC)}</small></span><button class="b err" data-post="passkeys/remove" data-id="${e(p.id)}" data-msg="${_('Passkey entfernt', 'Passkey removed')}" aria-label="${_(`Passkey ${e(p.name)} entfernen`, `Remove passkey ${e(p.name)}`)}">${_('Entfernen', 'Remove')}</button></div>`).join('')}</div>` : ''}
    <div class="row" style="margin-top:16px">${canPasskey() ? `<button class="b go" data-form="passkey">${_('Passkey hinzufügen', 'Add passkey')}</button>` : `<p>${_('Passkeys funktionieren nur über HTTPS mit einem Domainnamen.', 'Passkeys only work over HTTPS with a domain name.')}</p>`}</div>`;
  },
};
const canPasskey = () => isSecureContext && !!window.PublicKeyCredential && !/^[\d.]+$|^\[/.test(location.hostname);
const FAB = { people: ['addP', _('Person anlegen', 'Add person')], services: ['addS', _('Dienst anlegen', 'Add service')], maintenance: ['addW', _('Wartung planen', 'Plan maintenance')] };
const SUB = { status: 'HomeLab Management', people: _('Wer nutzt was', 'Who uses what'), services: _('Nach Server sortiert', 'Sorted by server'), maintenance: _('Und wen sie betreffen', 'And who it affects'), settings: _('Verbindungen und Anmeldung', 'Connections and login') };
function draw() {
  const a = adm(), f = a && FAB[tab]; if (!a) tab = 'status';
  $('app').className = a ? '' : 'guest'; $('nav').hidden = !a;
  $('nav').innerHTML = a ? Object.entries(TAB).map(([k, l]) => `<button data-tab="${k}" ${k === tab ? 'aria-current="page"' : ''}><span>${I(IC[k])}</span>${l}</button>`).join('') : '';
  const buttons = a ? `${tab === 'status' ? `<button class="b" id="guest">${_('Als Besucher ansehen', 'View as visitor')}</button>` : ''}<button class="b" id="logout">${_('Abmelden', 'Log out')}</button>` : guest && logged ? `<button class="b go" id="guest">${_('Zurück zur Verwaltung', 'Back to management')}</button>` : `<button class="b" id="login">${_('Anmelden', 'Log in')}</button>`;
  $('m').innerHTML = `<header class="top"><div><h1>${tab === 'status' ? 'LabKeys' : TAB[tab]}</h1><p>${SUB[tab]}</p></div><div class="row"><button class="b lang" id="lang" lang="${_('en', 'de')}" aria-label="${_('Switch to English', 'Auf Deutsch umschalten')}">${_('EN', 'DE')}</button>${buttons}</div></header>${T ? V[tab]() : `<section class="hero bad"><h2>${_('LabKeys ist nicht erreichbar', 'LabKeys is not reachable')}</h2><p>${_('Die Seite versucht es jede Minute erneut.', 'This page tries again every minute.')}</p></section>`}${f ? `<button class="fab" id="${f[0]}">${I(IC.plus)}${f[1]}</button>` : ''}`;
}

// ---------- Side sheet ----------
const f = (id, l, v, x = '') => `<label class="f" for="${id}">${l}<input id="${id}" value="${e(v)}" ${x}></label>`, ta = (id, v, pl = '') => `<label class="f" for="${id}">${_('Notiz', 'Note')}<textarea id="${id}" rows="2" placeholder="${pl}">${e(v)}</textarea></label>`;
const dt = t => `<div class="dt"><h2 id="dh" tabindex="-1">${t}</h2><button class="x" data-close aria-label="${_('Schließen', 'Close')}">${I(IC.x)}</button></div>`, stat = a => a ? (a.use ? _('nutzt es', 'uses it') : _('ungenutzt', 'unused')) : _('kein Zugriff', 'no access');
const monitorField = s => {
  const L = X.monitors ?? [], all = s.monitor && !L.includes(s.monitor) ? [s.monitor, ...L] : L;
  return `<label class="f" for="s-monitor">${_('Monitor in Uptime Kuma', 'Uptime Kuma monitor')}<select id="s-monitor"><option value="">${_('Nicht überwacht', 'Not monitored')}</option>${all.map(m => `<option value="${e(m)}" ${m === s.monitor ? 'selected' : ''}>${e(m)}${L.includes(m) ? '' : _(' (nicht gefunden)', ' (not found)')}</option>`).join('')}</select>${L.length ? '' : `<span>${_('Es sind noch keine Monitore aus Uptime Kuma angekommen.', 'No monitors have arrived from Uptime Kuma yet.')}</span>`}</label>`;
};
// Leaving a field fires its change event, so typed text is saved before the sheet closes.
function closeD() { if (!$('d').open) return; if ($('d').contains(document.activeElement)) document.activeElement.blur(); $('d').close(); }
const err = '<p class="err-text" id="le" role="alert" hidden></p>', pwField = `<input type="text" name="username" value="admin" autocomplete="username" hidden><label class="f" for="pw">${_('Passwort', 'Password')}<input id="pw" type="password" autocomplete="current-password" required autofocus></label>`;
const sheet = (title, html, button) => dt(title) + `<form class="in">${html}${err}<button class="b go" style="justify-self:start">${button}</button></form>`;
const codeField = '<label class="f" for="code">Code<input id="code" inputmode="numeric" autocomplete="one-time-code" required autofocus></label>';
const FORMS = {
  login: () => sheet(_('Anmelden', 'Log in'), pwField + '<div id="cw" hidden></div>', _('Anmelden', 'Log in')) + (hasPasskey && canPasskey() ? `<div class="in"><button class="b" style="justify-self:start" data-passkey>${_('Mit Passkey anmelden', 'Log in with a passkey')}</button></div>` : ''),
  confirm: () => sheet(_('Passwort bestätigen', 'Confirm password'), `<p>${_('Für diese Änderung brauchst du dein Passwort.', 'This change needs your password.')}</p>` + pwField, _('Bestätigen', 'Confirm')),
  kuma: () => sheet('Uptime Kuma', `<label class="f" for="k-url">${_('Adresse', 'Address')}<input id="k-url" type="url" value="${e(X.kuma.url)}" placeholder="http://192.168.1.10:3001" autocomplete="off" required autofocus></label><label class="f" for="k-key">${_('API-Schlüssel', 'API key')}<input id="k-key" type="password" autocomplete="off" placeholder="${X.kuma.key ? _('gespeichert, leer lassen zum Behalten', 'saved, leave empty to keep') : 'uk1_…'}"></label><p>${_('Den Schlüssel erstellst du in Uptime Kuma unter Einstellungen, API-Schlüssel. LabKeys muss die Adresse von seinem Server aus erreichen können.', 'Create the key in Uptime Kuma under Settings, API Keys. LabKeys must be able to reach the address from its server.')}</p>`, _('Testen und speichern', 'Test and save')),
  totp: v => sheet(_('Zwei-Faktor', 'Two-factor'), `<p>${_('Scanne den Code mit deiner Authenticator-App.', 'Scan the code with your authenticator app.')}</p><div class="qr">${v.svg}</div><p>${_('Oder gib diesen Schlüssel ein:', 'Or enter this key:')}<br><strong class="mono">${v.secret.match(/.{1,4}/g).join(' ')}</strong></p>${codeField}`, _('Einschalten', 'Turn on')),
  codes: v => dt(_('Wiederherstellungscodes', 'Recovery codes')) + `<div class="in"><p><strong>${_('Speichere diese Codes jetzt.', 'Save these codes now.')}</strong> ${_('Sie werden nur einmal angezeigt. Mit jedem kannst du dich einmal anmelden, wenn dein Handy fehlt.', 'They are shown only once. Each one logs you in once if you do not have your phone.')}</p><pre class="mono">${v.codes.join('\n')}</pre><div class="row"><button class="b go" data-codes="${v.codes.join('\n')}">${_('Codes kopieren', 'Copy codes')}</button><button class="b" data-close>${_('Ich habe sie gespeichert', 'I have saved them')}</button></div></div>`,
  passkey: () => sheet(_('Passkey hinzufügen', 'Add passkey'), `<label class="f" for="pk-name">Name<input id="pk-name" placeholder="${_('z. B. iPhone oder PC', 'e.g. iPhone or PC')}" maxlength="60" autocomplete="off" required autofocus></label><p>${_('Danach fragt dein Browser, wo der Passkey gespeichert werden soll. Er gilt nur für', 'Your browser then asks where to store the passkey. It only works for')} ${e(location.hostname)}.</p>`, _('Weiter', 'Continue')),
};
const SUBMIT = {
  async login() { await api('POST', '/api/login', { password: $('pw').value, code: $('code')?.value }); await entered(); },
  async confirm(v) { await api('POST', '/api/confirm', { password: $('pw').value }); $('d').close(); await v.then(); },
  async kuma() { take(await api('POST', '/api/kuma', { url: $('k-url').value, key: $('k-key').value })); $('d').close(); draw(); toast(_(`Verbunden. ${de(X.monitors.length, 'Monitor', 'Monitore')} gefunden`, `Connected. ${de(X.monitors.length, 'monitor', 'monitors')} found`)); },
  async totp() { const r = await api('POST', '/api/totp/enable', { code: $('code').value }); take(r); draw(); panel({ form: 'codes', codes: r.codes }); },
  async passkey() {
    const name = $('pk-name').value;
    await secure(async () => {
      const { options } = await api('POST', '/api/passkeys/options', {});
      const response = await SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options }).catch(passkeyError);
      take(await api('POST', '/api/passkeys', { name, response })); closeD(); draw(); toast(_('Passkey hinzugefügt', 'Passkey added'));
    }, true);
  },
};
const passkeyError = x => { throw new Error(x.name === 'InvalidStateError' ? _('Auf diesem Gerät ist schon ein Passkey eingerichtet', 'This device already has a passkey') : _('Abgebrochen oder vom Gerät abgelehnt', 'Cancelled or refused by the device')); };
async function entered() { guest = false; await load(); $('d').close(); go(location.hash.slice(1)); }
/** Run fn. If the server wants the password again, ask for it and then continue. */
async function secure(fn, inForm) {
  try { await fn(); } catch (x) {
    if (x.confirm) panel({ form: 'confirm', then: () => secure(fn) });
    else if (inForm) throw x; else toast(x.message);
  }
}
async function passkeyLogin(b) {
  b.disabled = true;
  try { const optionsJSON = await api('POST', '/api/passkey/options', {}); await api('POST', '/api/passkey/login', { response: await SimpleWebAuthnBrowser.startAuthentication({ optionsJSON }).catch(passkeyError) }); await entered(); }
  catch (x) { b.disabled = false; if ($('le')) { $('le').textContent = x.message; $('le').hidden = false; } }
}
function panel(v) {
  view = v;
  const p = v.p && by('p', v.p), s = v.s && by('s', v.s), w = (v.w || v.mail) && by('w', v.w || v.mail);
  if ((v.p && !p) || (v.s && !s) || ((v.w || v.mail) && !w)) { $('d').close(); return; }
  let o;
  if (v.form) o = FORMS[v.form](v);
  else if (v.mail) {
    const H = hit(w), m = H.filter(x => x.mail), n = H.filter(x => !x.mail);
    o = dt(_('Benachrichtigen', 'Notify')) + `<div class="in"><h3>${_('An', 'To')} ${pers(m.length)}</h3><div class="c" style="margin:0">${m.map(x => `<span>${e(x.name)}</span>`).join('')}</div>${n.length ? `<p>${_('Ohne E-Mail-Adresse', 'No email address')}: ${e(join(n.map(x => x.name)))}. ${_('Trage sie bei der Person nach.', 'Add it to the person.')}</p>` : ''}${w.notified ? `<p><strong>${_('Schon benachrichtigt am', 'Already notified on')} ${when(w.notified)}.</strong></p>` : ''}<h3>${_('Mailtext', 'Mail text')}</h3><pre>${e(mailText(w, S))}</pre><p>${X.mail ? _('Jede Person bekommt eine eigene Mail und sieht die anderen Adressen nicht. Die Mail hat die Sprache, die du gerade nutzt.', 'Everyone gets their own mail and cannot see the other addresses. The mail uses the language you are using now.') : _('Der Mailversand ist nicht eingerichtet. Trage die SMTP-Zugangsdaten in den Umgebungsvariablen ein oder kopiere Text und Adressen.', 'Mail is not set up. Set the SMTP credentials in the environment variables, or copy the text and addresses.')}</p><div class="row">${X.mail && m.length ? `<button class="b go" data-send="${w.id}">${_(`${w.notified ? 'Erneut' : 'Mail'} an ${pers(m.length)} senden`, `${w.notified ? 'Send again' : 'Send mail'} to ${pers(m.length)}`)}</button>` : ''}<button class="b" data-copy="text">${_('Text kopieren', 'Copy text')}</button><button class="b" data-copy="to">${_('Adressen kopieren', 'Copy addresses')}</button></div></div>`;
  }
  else if (w) o = dt(_('Wartung', 'Maintenance')) + `<div class="in">${f('w-title', _('Was wird gemacht?', 'What is being done?'), w.title, 'autocomplete="off"')}${f('w-date', _('Datum', 'Date'), w.date, 'type="date" required')}<div class="two">${f('w-from', _('Von', 'From'), w.from, 'type="time" required')}${f('w-to', _('Bis', 'To'), w.to, 'type="time" required')}</div><h3>${_('Betroffene Dienste', 'Affected services')}</h3>${hosts().map(x => `<fieldset><legend>${e(x)}</legend><div class="ls">${onHost(x).length > 1 && x !== NOH ? `<label class="li">${_('Alles auf', 'Everything on')} ${e(x)}<input type="checkbox" data-host="${e(x)}" ${onHost(x).every(s => w.s.includes(s.id)) ? 'checked' : ''}></label>` : ''}${onHost(x).map(s => `<label class="li">${e(s.name)}<input type="checkbox" data-ws="${s.id}" ${w.s.includes(s.id) ? 'checked' : ''}></label>`).join('')}</div></fieldset>`).join('') || `<p>${_('Lege zuerst Dienste an.', 'Add services first.')}</p>`}${ta('w-note', w.note, _('Öffentlich sichtbar, steht auch in der Mail', 'Public, also included in the mail'))}<p><strong>${pers(hit(w).length)} ${_('betroffen', 'affected')}</strong>${hit(w).length ? ': ' + e(join(hit(w).map(x => x.name))) : ''}</p><div class="row">${hit(w).length && !isPast(w) ? `<button class="b go" data-mail="${w.id}">${_('Benachrichtigen', 'Notify')}</button>` : ''}<button class="b err" data-del="w|${w.id}">${_('Wartung löschen', 'Delete maintenance')}</button></div></div>`;
  else if (p && s) {
    const a = p.a[s.id], c = a ? (a.use ? 'use' : 'idle') : 'no';
    o = dt(`${e(p.name)} ${_('und', 'and')} ${e(s.name)}`) + `<div class="in"><fieldset><legend>${_('Zugriff', 'Access')}</legend><div class="ls">${[['use', _('Nutzt den Dienst', 'Uses the service')], ['idle', _('Hat Zugriff, nutzt ihn nicht', 'Has access, does not use it')], ['no', _('Kein Zugriff', 'No access')]].map(([k, l]) => `<label class="li">${l}<input type="radio" name="st" id="st-${k}" value="${k}" ${c === k ? 'checked' : ''}></label>`).join('')}</div></fieldset>${a ? `<div class="ls"><label class="li" style="border-radius:22px">${_('Ist Admin', 'Is admin')}<input type="checkbox" id="c-admin" ${a.admin ? 'checked' : ''}></label></div>${f('c-user', _('Benutzername dort', 'Username there'), a.user, 'autocomplete="off"')}${ta('c-note', a.note, _('z. B. nur Filme, keine Serien', 'e.g. movies only, no shows'))}` : ''}<div class="row"><button class="b" data-p="${p.id}">${_('Alles zu', 'All about')} ${e(p.name)}</button><button class="b" data-svc="${s.id}">${_('Alles zu', 'All about')} ${e(s.name)}</button></div></div>`;
  }
  else if (p) o = dt(e(p.name)) + `<div class="in">${f('p-name', 'Name', p.name, 'autocomplete="off"')}<label class="f" for="p-group">${_('Gruppe', 'Group')}<select id="p-group">${G.map(g => `<option value="${g}" ${g === p.group ? 'selected' : ''}>${GN[g]}</option>`).join('')}</select></label>${f('p-mail', _('E-Mail', 'Email'), p.mail, 'type="email" autocomplete="off"')}${ta('p-note', p.note)}<h3>${_('Zugriffe', 'Access')}</h3><div class="ls">${S.s.map(s => { const a = p.a[s.id]; return `<button class="li" data-cell="${p.id}|${s.id}"><span><strong>${e(s.name)}</strong>${a ? `<small>${e(a.user || _('kein Benutzername', 'no username'))}${a.admin ? ', Admin' : ''}</small>` : ''}</span><em>${stat(a)}</em></button>`; }).join('') || `<p>${_('Lege zuerst Dienste an.', 'Add services first.')}</p>`}</div><button class="b err" style="justify-self:start" data-del="p|${p.id}">${_('Person löschen', 'Delete person')}</button></div>`;
  else o = dt(e(s.name)) + `<div class="in">${f('s-name', 'Name', s.name, 'autocomplete="off"')}${f('s-host', _('Läuft auf', 'Runs on'), s.host, 'list="hl" autocomplete="off" placeholder="' + _('z. B. NAS', 'e.g. NAS') + '"')}<datalist id="hl">${hosts().filter(x => x !== NOH).map(x => `<option value="${e(x)}">`).join('')}</datalist>${monitorField(s)}${ta('s-note', s.note)}<h3>${_('Wer hat Zugriff?', 'Who has access?')}</h3><div class="ls">${S.p.map(x => `<button class="li" data-cell="${x.id}|${s.id}"><strong>${e(x.name)}</strong><em>${stat(x.a[s.id])}</em></button>`).join('') || `<p>${_('Noch keine Personen angelegt.', 'No people yet.')}</p>`}</div><button class="b err" style="justify-self:start" data-del="s|${s.id}">${_('Dienst löschen', 'Delete service')}</button></div>`;
  $('dc').innerHTML = o; if (v.form) { $('d').showModal && !$('d').open && $('d').showModal(); $('d').scrollTop = 0; $('d').querySelector('[autofocus]')?.focus(); return; } if (!$('d').open) { $('d').showModal(); $('dh').focus(); } $('d').scrollTop = 0;
}
$('d').addEventListener('change', ev => {
  if (!view || view.form || view.mail) return;
  const i = ev.target, v = i.value.trim(), p = view.p && by('p', view.p), s = view.s && by('s', view.s), w = view.w && by('w', view.w), y = $('d').scrollTop, sel = i.id ? '#' + i.id : i.dataset.ws ? `[data-ws="${i.dataset.ws}"]` : `[data-host="${CSS.escape(i.dataset.host || '')}"]`;
  if (!p && !s && !w) return;
  if (i.required && !v) { i.value = w[i.id.slice(2)]; return; }
  if (/-(name|title)$/.test(i.id) && !v) { i.value = (w ? w.title : (p || s).name); return; }
  if (!i.checkValidity()) { toast(_('Nicht gespeichert. Die E-Mail-Adresse ist ungültig', 'Not saved. The email address is invalid')); return; }
  change(_('Gespeichert', 'Saved'), () => {
    if (w) {
      if (i.dataset.ws) w.s = i.checked ? [...w.s, i.dataset.ws] : w.s.filter(x => x !== i.dataset.ws);
      else if (i.dataset.host) { const ids = onHost(i.dataset.host).map(x => x.id); w.s = w.s.filter(x => !ids.includes(x)); if (i.checked) w.s.push(...ids); }
      else w[i.id.slice(2)] = v;
    } else if (p && s) {
      if (i.name === 'st') { if (i.value === 'no') delete p.a[s.id]; else (p.a[s.id] ??= { admin: false, user: '', note: '' }).use = i.value === 'use'; }
      else if (i.id === 'c-admin') p.a[s.id].admin = i.checked; else p.a[s.id][i.id.slice(2)] = v;
    } else (p || s)[i.id.slice(2)] = v;
  });
  if (i.type === 'checkbox' || i.type === 'radio') { panel(view); $('d').scrollTop = y; $('d').querySelector(sel)?.focus({ preventScroll: true }); }
  else if (/-(name|title)$/.test(i.id) && !w) $('dh').textContent = v;
});
$('d').addEventListener('cancel', ev => { ev.preventDefault(); if (view?.form !== 'codes') closeD(); });
$('d').addEventListener('close', () => { view = null; if ($('d').contains($('t'))) { const on = $('t').matches(':popover-open'); document.body.append($('t')); if (on) $('t').showPopover(); } });
$('d').addEventListener('submit', async ev => {
  ev.preventDefault(); const v = view, b = ev.target.querySelector('button'); b.disabled = true;
  try { await SUBMIT[v.form](v); }
  catch (x) {
    if (view !== v) return;
    if (x.totp && !$('code')) { $('cw').innerHTML = codeField.replace('inputmode="numeric" ', '').replace('</label>', `<span>${_('Oder ein Wiederherstellungscode.', 'Or a recovery code.')}</span></label>`); $('cw').hidden = false; $('code').focus(); $('le').hidden = true; }
    else { $('le').textContent = x.message; $('le').hidden = false; $('d').querySelector('input:not([hidden])')?.focus(); }
  } finally { b.disabled = false; }
});

const go = t => { tab = TAB[t] ? t : 'status'; draw(); scrollTo(0, 0); };
function add(l, o, msg, v, focus) { change(msg, () => S[l].push(o)); panel(v); $(focus).select(); }
async function send(b) {
  b.disabled = true; b.textContent = _('Wird gesendet …', 'Sending …');
  try {
    await queue;
    const r = await api('POST', `/api/maintenance/${b.dataset.send}/notify`, { lang });
    take(r); S = r.data; prev = null; draw(); if (view?.mail) panel(view);
    toast(r.failed.length ? `${_('Nicht zugestellt an', 'Not delivered to')} ${join(r.failed)}. ${r.sent.length ? `${_('Gesendet an', 'Sent to')} ${join(r.sent)}.` : _('Prüfe die SMTP-Zugangsdaten.', 'Check the SMTP credentials.')}` : `${_('Gesendet an', 'Sent to')} ${join(r.sent)}`);
  } catch (err) { if (view?.mail) panel(view); toast(err.message); }
}
document.addEventListener('click', async ev => {
  if (ev.target === $('d')) { if (view?.form !== 'codes') closeD(); return; }
  const b = ev.target.closest('button'); if (!b) return;
  const D = b.dataset, id = 'n' + Date.now();
  if (b.id === 'lang') { try { localStorage.setItem('lang', _('en', 'de')); } catch { } location.reload(); }
  else if (D.tab) { location.hash = D.tab; go(D.tab); }
  else if (D.cell) { const [p, s] = D.cell.split('|'); panel({ p, s }); }
  else if (D.p) panel({ p: D.p }); else if (D.svc) panel({ s: D.svc }); else if (D.w) panel({ w: D.w }); else if (D.mail) panel({ mail: D.mail });
  else if ('close' in D) closeD();
  else if ('g' in D) { grp = D.g; draw(); }
  else if (D.send) send(b);
  else if (D.copy) { const w = by('w', view.mail), x = D.copy === 'to' ? hit(w).filter(p => p.mail).map(p => p.mail).join(', ') : mailText(w, S); try { await navigator.clipboard.writeText(x); toast(_('Kopiert', 'Copied')); } catch { toast(_('Kopieren ist hier gesperrt. Markiere den Text von Hand.', 'Copying is blocked here. Select the text by hand.')); } }
  else if (D.del) { const [l, i] = D.del.split('|'), n = by(l, i); $('d').close(); change(`${n.name || n.title} ${_('gelöscht', 'deleted')}`, () => { S[l] = S[l].filter(x => x.id !== i); if (l === 's') { S.p.forEach(p => delete p.a[i]); S.w.forEach(w => w.s = w.s.filter(x => x !== i)); } }); }
  else if (b.id === 'login') panel({ form: 'login' });
  else if (D.form) panel({ form: D.form });
  else if ('totp' in D) secure(async () => { const r = await api('POST', '/api/totp/start', {}); take(r); panel({ form: 'totp', secret: r.secret, svg: r.svg }); });
  else if (D.post) secure(async () => { take(await api('POST', '/api/' + D.post, { id: D.id })); closeD(); draw(); toast(D.msg); });
  else if ('passkey' in D) passkeyLogin(b);
  else if (D.codes) { try { await navigator.clipboard.writeText(D.codes); toast(_('Kopiert', 'Copied')); } catch { toast(_('Kopieren ist hier gesperrt. Markiere die Codes von Hand.', 'Copying is blocked here. Select the codes by hand.')); } }
  else if (b.id === 'logout') { try { await queue; await api('POST', '/api/logout', {}); logged = false; S = { s: [], p: [], w: [] }; X = {}; prev = null; await load(); } catch (err) { toast(err.message); } draw(); scrollTo(0, 0); }
  else if (b.id === 'guest') { guest = !guest; draw(); scrollTo(0, 0); }
  else if (b.id === 'addP') { q = ''; add('p', { id, name: _('Neue Person', 'New person'), group: grp || G[0], mail: '', note: '', a: {} }, _('Person angelegt', 'Person added'), { p: id }, 'p-name'); }
  else if (b.id === 'addS') add('s', { id, name: _('Neuer Dienst', 'New service'), host: '', note: '', monitor: '' }, _('Dienst angelegt', 'Service added'), { s: id }, 's-name');
  else if (b.id === 'addW') add('w', { id, title: _('Neue Wartung', 'New maintenance'), date: nextSat(), from: '20:00', to: '21:00', s: [], note: '', notified: '' }, _('Wartung angelegt', 'Maintenance added'), { w: id }, 'w-title');
  else if (b.id === 'undo' && prev) { S = JSON.parse(prev); prev = null; draw(); if (view) panel(view); commit(_('Rückgängig gemacht', 'Undone'), null); }
});
$('m').addEventListener('input', ev => { if (ev.target.id !== 'q') return; q = ev.target.value; const c = ev.target.selectionStart; draw(); $('q').focus(); $('q').setSelectionRange(c, c); });
addEventListener('hashchange', () => { const t = location.hash.slice(1); if (adm() && t !== tab) go(t); });

// Refresh only what is on screen, never while someone is editing.
async function refresh() {
  if (document.hidden || $('d').open || (T && tab !== 'status')) return;
  try { await queue; if ($('d').open) return; await load(); } catch { T = null; }
  if (!$('d').open) draw();
}
setInterval(refresh, 60000);
$('undo').textContent = _('Rückgängig', 'Undo'); $('nav').ariaLabel = _('Bereiche', 'Sections');
document.addEventListener('visibilitychange', refresh);
load().catch(() => {}).then(() => go(location.hash.slice(1)));
