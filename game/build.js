// Prepara les dades del joc a partir dels partits: punts de cada equip per partit, setmanes de joc i tancaments.
// Entrada: data/game/matches.json  {teams:{id:{name,cat,group,crest,zone}}, matches:[{g,d,t,h,a,hs,as,st,ch,ca}]}
//   st: played | pending | postponed | noShowH | noShowA ;  ch/ca: {y, y2, r} grogues, dobles grogues i roges directes
// Eixida: data/game/game.json {teams:{id:{...,hist:[[data,punts]]}}, weeks:[{id,from,to,lock,done,pts:{id:punts}}]}
import fs from 'node:fs';
import { scoreTeamMatch } from './lib/scoring.js';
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
    let ph, pa;
    if (m.st === 'noShowH') { ph = scoreTeamMatch({ status: 'noShow' }, S).total; pa = scoreTeamMatch({ status: 'opponentNoShow', home: false }, S).total; }
    else if (m.st === 'noShowA') { pa = scoreTeamMatch({ status: 'noShow' }, S).total; ph = scoreTeamMatch({ status: 'opponentNoShow', home: true }, S).total; }
    else {
      const side = (home) => scoreTeamMatch({ status: 'played', home, goalsFor: home ? m.hs : m.as, goalsAgainst: home ? m.as : m.hs,
        yellows: (home ? m.ch : m.ca)?.y || 0, secondYellows: (home ? m.ch : m.ca)?.y2 || 0, straightReds: (home ? m.ch : m.ca)?.r || 0,
        rank: rank(home ? m.h : m.a), oppRank: rank(home ? m.a : m.h) }, S).total;
      ph = side(true); pa = side(false);
    }
    teams[m.h].hist.push([m.d, ph]); teams[m.a].hist.push([m.d, pa]);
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
for (const x of ptsByMatch) { const w = weeks[monday(x.d)]; w.pts[x.h] = (w.pts[x.h] || 0) + x.ph; w.pts[x.a] = (w.pts[x.a] || 0) + x.pa; }
const out = Object.values(weeks).sort((a, b) => a.id.localeCompare(b.id)).map((w) => ({
  id: w.id, from: w.from, to: w.to, lock: w.lock || madridToUtc(plus(w.id, 5), '15:00'),
  // Es dona per tancada quan no queda cap partit pendent o ja és dimarts de la setmana següent
  done: w.to < today && (w.pending === 0 || plus(w.to, 2) <= today), pts: w.pts,
}));
fs.writeFileSync(new URL('game.json', root), JSON.stringify({ built: new Date().toISOString(), teams, weeks: out }));
console.log('equips', Object.keys(teams).length, 'partits puntuats', ptsByMatch.length, 'setmanes', out.length, 'tancades', out.filter((w) => w.done).length);
