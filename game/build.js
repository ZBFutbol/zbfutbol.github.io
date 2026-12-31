// Prepara les dades del joc a partir dels partits: punts de cada equip per partit, setmanes de joc i tancaments.
// Entrada: data/game/matches.json  {teams:{id:{name,cat,group,crest,zone}}, matches:[{g,d,t,h,a,hs,as,st,ch,ca}]}
//   st: played | pending | postponed | noShowH | noShowA ;  ch/ca: {y, y2, r} grogues, dobles grogues i roges directes
// Eixida: data/game/game.json {teams:{id:{...,hist:[[data,punts]]}}, weeks:[{id,from,to,lock,done,pts:{id:punts}}]}
import fs from 'node:fs';
import { scoreTeamMatchV3 } from './lib/scoring.js';
import { DEFAULT_CONFIG } from './lib/config.js';

const S = DEFAULT_CONFIG.scoring;
const root = process.env.ZBGAME_DIR ? new URL('file://' + process.env.ZBGAME_DIR.replace(/\/?$/, '/')) : new URL('../data/game/', import.meta.url);
const input = JSON.parse(fs.readFileSync(new URL('matches.json', root)));
const today = process.argv[2] || new Date().toISOString().slice(0, 10);

const monday = (iso) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };
const plus = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// Hora de Madrid → UTC (hivern +1, estiu +2: de l'últim diumenge de març a l'últim d'octubre)
function madridToUtc(d, t = '12:00') {
  const lastSun = (y, m) => { const x = new Date(Date.UTC(y, m + 1, 0)); x.setUTCDate(x.getUTCDate() - x.getUTCDay()); return x.toISOString().slice(0, 10); };
  const y = +d.slice(0, 4), off = d >= lastSun(y, 2) && d < lastSun(y, 9) ? 2 : 1;
  return new Date(Date.parse(`${d}T${t}:00Z`) - off * 36e5).toISOString();
}

const teams = Object.fromEntries(Object.entries(input.teams).map(([id, t]) => [id, { ...t, hist: [] }]));
const byGroup = {};
for (const m of input.matches) (byGroup[m.g] = byGroup[m.g] || []).push(m);
const ptsByMatch = [];
for (const [g, ms] of Object.entries(byGroup)) {
  ms.sort((a, b) => (a.d + (a.t || '')).localeCompare(b.d + (b.t || '')));
  const tab = {};
  const ids = [...new Set(ms.flatMap((m) => [m.h, m.a]))];
  ids.forEach((id) => { tab[id] = { id, p: 0, gd: 0, gf: 0, pj: 0 }; });
  let curDate = null, snapshot = null;
  const order = () => Object.values(tab).sort((x, y) => y.p - x.p || y.gd - x.gd || y.gf - x.gf || x.id.localeCompare(y.id)).map((x) => x.id);
  for (const m of ms) {
    if (!['played', 'noShowH', 'noShowA'].includes(m.st)) continue;
    const wk = monday(m.d);
    if (wk !== curDate) { curDate = wk; snapshot = order(); } // classificació abans de la jornada (setmana)
    const early = Math.min(tab[m.h].pj, tab[m.a].pj) < S.surprise.seedRankUntilRound; // sense rànquing inicial: posició neutra
    const rank = (id) => (early ? 1 : snapshot.indexOf(id) + 1);
    // Puntuació v2: punts per línia; el top 5 es mira quan els dos equips ja han jugat almenys 3 partits
    const top = (id) => (Math.min(tab[m.h].pj, tab[m.a].pj) >= 3 ? snapshot.indexOf(id) + 1 : 99);
    let ph, pa;
    if (m.st === 'noShowH' || m.st === 'noShowA') {
      const bad = { base: -10, por: -10, def: -10, med: -10, del: -10 }, good = { base: 3, por: 3, def: 3, med: 3, del: 3 };
      [ph, pa] = m.st === 'noShowH' ? [bad, good] : [good, bad];
    } else {
      const rk = (id) => (Math.min(tab[m.h].pj, tab[m.a].pj) >= 3 ? snapshot.indexOf(id) + 1 : null);
      const side = (home) => { const c = (home ? m.ch : m.ca) || {}; return scoreTeamMatchV3({ home, gf: home ? m.hs : m.as, ga: home ? m.as : m.hs,
        y: c.y || 0, r: (c.r || 0) + (c.y2 || 0), rank: rk(home ? m.h : m.a), oppRank: rk(home ? m.a : m.h), n: ids.length,
        x: home ? m.xh : m.xa, rev: home ? m.rvh : m.rva }); };
      ph = side(true); pa = side(false);
    }
    // Detall per a la fitxa de l'equip i objectius de línia (bonus de bloc)
    const det = (home) => { const c = (home ? m.ch : m.ca) || {}, gf = home ? m.hs : m.as, ga = home ? m.as : m.hs;
      return { o: home ? m.a : m.h, h: home ? 1 : 0, gf, ga, t5: top(home ? m.a : m.h) <= 5 ? 1 : 0, y: c.y || 0, r: (c.r || 0) + (c.y2 || 0), l: (home ? m.lh : m.la) === false ? 1 : 0, ns: m.st === 'noShowH' ? (home ? 1 : 0) : m.st === 'noShowA' ? (home ? 0 : 1) : 0, pa: m.pa ? 1 : 0, it: (home ? ph : pa).it || null, x: (home ? m.xh : m.xa) || null, rv: (home ? m.rvh : m.rva) ? 1 : 0,
        or: m.st === 'played' ? (Math.min(tab[m.h].pj, tab[m.a].pj) >= 3 ? snapshot.indexOf(home ? m.a : m.h) + 1 : 0) : 0, mr: m.st === 'played' ? (Math.min(tab[m.h].pj, tab[m.a].pj) >= 3 ? snapshot.indexOf(home ? m.h : m.a) + 1 : 0) : 0, n: ids.length }; };
    const obj = (d) => ({ p: d.ga === 0 ? 1 : 0, d: d.ga === 0 ? 1 : 0, m: d.y === 0 && d.r === 0 ? 1 : 0, f: d.gf - d.ga >= 2 || d.gf >= 3 ? 1 : 0, s: d.gf > 0 ? 1 : 0 });
    ph.det = det(true); pa.det = det(false); delete ph.it; delete pa.it; ph.ob = obj(ph.det); pa.ob = obj(pa.det);
    const avg = (x) => Math.round(((x.por + x.def + x.med + x.del) / 4) * 10) / 10; // per a preus i forma
    teams[m.h].hist.push([m.d, avg(ph)]); teams[m.a].hist.push([m.d, avg(pa)]);
    ptsByMatch.push({ d: m.d, h: m.h, a: m.a, ph, pa });
    const hs = m.st === 'noShowA' ? 3 : m.st === 'noShowH' ? 0 : m.hs, as = m.st === 'noShowH' ? 3 : m.st === 'noShowA' ? 0 : m.as;
    for (const [id, f, c] of [[m.h, hs, as], [m.a, as, hs]]) { tab[id].gf += f; tab[id].gd += f - c; tab[id].pj++; tab[id].p += f > c ? 3 : f === c ? 1 : 0; }
  }
}

// Setmanes de joc (dilluns-diumenge). Tancament: primer partit de divendres a diumenge.
const weeks = {};
for (const m of input.matches) {
  if (!m.d) continue;
  const id = monday(m.d), w = (weeks[id] = weeks[id] || { id, from: id, to: plus(id, 6), lock: null, pending: 0, pts: {} });
  const dow = new Date(m.d + 'T12:00:00Z').getUTCDay();
  if ([5, 6, 0].includes(dow)) { const u = madridToUtc(m.d, m.t || '12:00'); if (!w.lock || u < w.lock) w.lock = u; }
  if (m.st === 'pending' && m.d <= plus(id, 6)) w.pending++;
}
// Punts per setmana. Partit jugat sense acta: «pendent d'acta», compta 0 fins que arriba (després s'ajusta la diferència).
const addP = (o, x) => { const r = o || { base: 0, por: 0, def: 0, med: 0, del: 0, det: [], ob: { p: 1, d: 1, m: 1, f: 1, s: 1 } };
  if (x.det?.pa) { r.pend = 1; r.det.push(x.det); return r; }
  for (const k of ['base', 'por', 'def', 'med', 'del']) r[k] += x[k];
  if (x.det) r.det.push(x.det); if (x.ob) for (const k of Object.keys(r.ob)) r.ob[k] = r.ob[k] && x.ob[k]; return r; };
// Les setmanes sense partits de divendres a diumenge (vacances, partits ajornats entre setmana) no tanquen el mercat:
// els seus partits compten en la pròxima setmana amb partits de cap de setmana.
const gameW = Object.keys(weeks).filter((id) => weeks[id].lock).sort();
const target = (id) => gameW.find((g) => g >= id) || id;
for (const id of Object.keys(weeks)) { const t = target(id); if (t !== id) { weeks[t].from = id < weeks[t].from ? id : weeks[t].from; weeks[t].pending += weeks[id].pending; delete weeks[id]; } }
for (const x of ptsByMatch) { const w = weeks[target(monday(x.d))]; w.pts[x.h] = addP(w.pts[x.h], x.ph); w.pts[x.a] = addP(w.pts[x.a], x.pa); }
const out = Object.values(weeks).sort((a, b) => a.id.localeCompare(b.id)).map((w) => ({
  id: w.id, from: w.from, to: w.to, lock: madridToUtc(plus(w.id, 4), '19:00'), // tancament: divendres a les 19:00
  // Es dona per tancada quan no queda cap partit pendent o ja és dimarts de la setmana següent
  done: w.to < today && (w.pending === 0 || plus(w.to, 2) <= today), pending: w.pending, pts: w.pts,
}));
fs.writeFileSync(new URL('game.json', root), JSON.stringify({ built: new Date().toISOString(), sv: 3, teams, weeks: out }));
console.log('equips', Object.keys(teams).length, 'partits puntuats', ptsByMatch.length, 'setmanes', out.length, 'tancades', out.filter((w) => w.done).length);
