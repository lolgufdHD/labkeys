// Used by both the browser and the server.
export const GROUPS = ['family', 'friends', 'colleagues'];
export const locale = lang => lang === 'de' ? 'de-DE' : 'en-GB';
export const join = (l, lang) => l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + (lang === 'de' ? ' und ' : ' and ') + l.at(-1);
export const longDate = (s, lang) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(locale(lang), { weekday: 'long', day: 'numeric', month: 'long' }); };
export const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const starts = w => new Date(`${w.date}T${w.from}`);
// An end time at or before the start time means the maintenance runs past midnight.
export const ends = w => { const d = new Date(`${w.date}T${w.to}`); if (w.to <= w.from) d.setDate(d.getDate() + 1); return d; };
export const isPast = (w, now = new Date()) => ends(w) < now;
export const isActive = (w, now = new Date()) => starts(w) <= now && now <= ends(w);

export const affected = (w, data) => data.p.filter(p => w.s.some(i => p.a[i]));
export const mailSubject = (w, lang) => `${lang === 'de' ? 'Wartung am' : 'Maintenance on'} ${longDate(w.date, lang)}: ${w.title}`;
export function mailText(w, data, lang) {
  const names = data.s.filter(s => w.s.includes(s.id)).map(s => s.name);
  const list = join(names, lang), note = w.note ? '\n\n' + w.note : '';
  if (lang !== 'de') return `Hello,\n\nthere will be maintenance on ${longDate(w.date, lang)} from ${w.from} to ${w.to}: ${w.title}.\n\nDuring this time ${list} will be unavailable at times.${note}\n\nBest regards`;
  return `Hallo,\n\nam ${longDate(w.date, lang)} von ${w.from} bis ${w.to} Uhr gibt es eine Wartung: ${w.title}.\n\nIn dieser Zeit ${names.length === 1 ? 'ist' : 'sind'} ${list} zeitweise nicht erreichbar.${note}\n\nViele Grüße`;
}
