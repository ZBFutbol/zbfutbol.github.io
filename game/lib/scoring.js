// Punts fantasy d'un equip en un partit. Funcions pures: no llegeixen ni escriuen res fora.
import { DEFAULT_CONFIG } from './config.js';

/**
 * @typedef {Object} TeamMatch
 * @property {'played'|'noShow'|'opponentNoShow'|'postponed'} status
 *   noShow: este equip no s'ha presentat; opponentNoShow: no s'ha presentat el rival.
 * @property {boolean} home        juga a casa
 * @property {number} goalsFor
 * @property {number} goalsAgainst
 * @property {number} yellows       grogues (sense comptar les que acaben en doble groga)
 * @property {number} straightReds  roges directes
 * @property {number} secondYellows expulsions per doble groga
 * @property {number} rank          posició d'este equip abans de la jornada (1 = líder)
 * @property {number} oppRank       posició del rival abans de la jornada
 */

const tier = (table, value) => {
  let pts = 0;
  for (const [min, p] of table) if (value >= min) pts = p;
  return pts;
};

export function surprisePoints(m, s) {
  const better = m.rank - m.oppRank;  // > 0: el rival està millor classificat
  const worse = m.oppRank - m.rank;   // > 0: el rival està pitjor classificat
  const margin = m.goalsFor - m.goalsAgainst;
  if (margin > 0 && better > 0) return Math.min(s.winMax, Math.floor(better / s.winStep));
  if (margin === 0 && better > 0) return Math.min(s.drawMax, Math.floor(better / s.drawStep));
  if (margin < 0) {
    if (better >= s.dignifiedLossGap && -margin <= s.dignifiedLossMargin) return s.dignifiedLossPts;
    if (worse >= s.stumbleGap) return s.stumblePts;
  }
  return 0;
}

/** @returns {{total:number, items:Array<{key:string, pts:number}>}} */
export function scoreTeamMatch(m, cfg = DEFAULT_CONFIG.scoring) {
  const items = [];
  const add = (key, pts) => { if (pts) items.push({ key, pts }); };
  const r = cfg.result;

  if (m.status === 'postponed') return { total: 0, items };
  if (m.status === 'noShow') {
    add('noShow', cfg.noShow);
    return { total: cfg.noShow, items };
  }
  if (m.status === 'opponentNoShow') {
    add('win', m.home ? r.winHome : r.winAway);
    return { total: items.reduce((a, x) => a + x.pts, 0), items };
  }

  const margin = m.goalsFor - m.goalsAgainst;
  if (margin > 0) add('win', m.home ? r.winHome : r.winAway);
  else if (margin === 0) add('draw', m.home ? r.drawHome : r.drawAway);
  else add('loss', r.loss);

  add('surprise', surprisePoints(m, cfg.surprise));
  add('goalsFor', Math.min(cfg.goalsFor.max, m.goalsFor * cfg.goalsFor.perGoal));
  add('goalsAgainst', tier(cfg.goalsAgainst, m.goalsAgainst));
  add('yellows', tier(cfg.yellows, m.yellows));
  add('straightReds', m.straightReds * cfg.straightRed);
  add('secondYellows', m.secondYellows * cfg.secondYellowRed);

  return { total: items.reduce((a, x) => a + x.pts, 0), items };
}

/**
 * Rànquing que s'usa per al factor sorpresa.
 * Jornades 1..seedRankUntilRound: rànquing inicial (temporada anterior o el que posa l'administrador).
 * Després: classificació del grup abans de la jornada.
 */
export function rankForRound(round, teamId, { table, seed }, cfg = DEFAULT_CONFIG.scoring) {
  const src = round <= cfg.surprise.seedRankUntilRound ? seed : table;
  const i = src.indexOf(teamId);
  if (i < 0) throw new Error(`Equip sense posició: ${teamId}`);
  return i + 1;
}

/* ---------- Puntuació v2 (ZB): base + extra segons la línia on s'alinea ---------- */
export const V2 = Object.freeze({
  win: [3, 4], draw: [1, 2],                 // [casa, fora]
  lossSmall: -1, lossBig: -3, lossBigFrom: 3, // perdre per 1-2: −1; per 3 o més: −3
  goalFor: 1, goalAgainst: -1,
  goalCap: 7,                                 // a partir de 7 gols (marcats o encaixats) ja no compten més: les golejades no desequilibren grups
  top: 5, topWin: 3, topDraw: 1, topLoss1: 1, // contra els 5 primers
  noCards: 2, perTwoYellows: -1, red: -3,
  gk: { cleanSheet: 4, concede2: -2 },
  df: { cleanSheet: 3, lateHold: 1, lateFrom: 85, concede2: -2 },
  md: { noCards: 5, fewYellows: 2, fewMax: 2, control: 1, bad: -3, badYellows: 3 },
  fw: { winBy2: 3, score3: 4, lowScoring: -2, lowMax: 1 },
});
export const POSITIONS = ['por', 'def', 'med', 'del'];

/**
 * @param {Object} m  {status, home, goalsFor, goalsAgainst, yellows, reds, oppRank, concededFrom85}
 *   reds = roges directes + dobles grogues; concededFrom85 = true/false o null si no hi ha acta
 * @returns {{base:number, por:number, def:number, med:number, del:number}} punts totals per a cada línia
 */
export function scoreTeamMatchV2(m, c = V2) {
  if (m.status === 'postponed') return { base: 0, por: 0, def: 0, med: 0, del: 0 };
  const gf = m.goalsFor, ga = m.goalsAgainst, diff = gf - ga, y = m.yellows || 0, r = m.reds || 0, hi = m.home ? 0 : 1;
  let base = 0;
  if (diff > 0) base += c.win[hi]; else if (diff === 0) base += c.draw[hi]; else base += -diff >= c.lossBigFrom ? c.lossBig : c.lossSmall;
  base += Math.min(gf, c.goalCap ?? Infinity) * c.goalFor + Math.min(ga, c.goalCap ?? Infinity) * c.goalAgainst;
  if (m.oppRank && m.oppRank <= c.top) base += diff > 0 ? c.topWin : diff === 0 ? c.topDraw : diff === -1 ? c.topLoss1 : 0;
  base += (y === 0 && r === 0 ? c.noCards : 0) + Math.floor(y / 2) * c.perTwoYellows + r * c.red;
  const por = (ga === 0 ? c.gk.cleanSheet : 0) + (ga >= 2 ? c.gk.concede2 : 0);
  const def = (ga === 0 ? c.df.cleanSheet : 0) + (m.concededFrom85 === false ? c.df.lateHold : 0) + (ga >= 2 ? c.df.concede2 : 0);
  const med = (y === 0 && r === 0 ? c.md.noCards : r === 0 && y <= c.md.fewMax ? c.md.fewYellows : 0)
    + (diff >= 0 && ga <= 1 ? c.md.control : 0) + (y >= c.md.badYellows || r > 0 ? c.md.bad : 0);
  const del = (diff >= 2 ? c.fw.winBy2 : 0) + (gf >= 3 ? c.fw.score3 : 0) + (gf <= c.fw.lowMax ? c.fw.lowScoring : 0);
  return { base, por: base + por, def: base + def, med: base + med, del: base + del };
}

/* ---------- Puntuació v3 (ZB, 31/12/2026): base (resultat i posició del rival) + línia; màxim 20 per partit ----------
 * Tot surt de dades que es veuen a la web: resultat, classificació abans de la jornada, gols per trams de 15',
 * cronologia, golejadors, suplents, targetes i onzes (rotacions). Cap valor «esperat» ni subjectiu. */
export const V3 = Object.freeze({
  max: 20, min: -20,
  win: [4, 5], draw: [1, 2], lossSmall: -1, lossBig: -3, lossBigFrom: 3,
  above: { win: 5, draw: 3, loss1: 2 },       // rival per damunt en la classificació
  below: { draw: -2, loss: -3 },              // rival per davall
  top: 5, bottom: 5,                          // 5 primers / 5 últims
  cards: { none: 3, few: 0, fewMax: 2, mid: -2, midMax: 4, many: -4, red: -4, noRed: 2 },
  gk: { clean: 3, topHold: 5, bottomLeak: -4, early: -2, lateHold: 2, lateLeak: -2, pen: -3 },
  df: { half1: 2, lateHold: 2, lateLeak: -2, stable: 2, stableMax: 2, rotBad: -2, rotBadFrom: 6, loss1: 3, topHold: 3, bottomLeak: -3, revenge: 2 },
  md: { y1: 1, midFor: 1, midAgainst: -1, half2: 1, first: 1, comeback: 5, blown: -5, scorers: 2, revenge: 2 },
  fw: { none: -4, one: -2, top: 4, bottomLow: -3, early: 2, late: 2, sub: 2 },
});

/**
 * @param {Object} m {home, gf, ga, y, r, rank, oppRank, n, x, rev}
 *   rank/oppRank: posició abans de la jornada (null a les primeres jornades: neutral); n: equips del grup
 *   x: dades de l'acta (trams, cronologia…; null si no n'hi ha); rev: va perdre el partit d'anada contra este rival
 * @returns {{base,por,def,med,del, it:{base,por,def,med,del}}}  it: [clau, punts] per a explicar-ho a la fitxa
 */
export function scoreTeamMatchV3(m, c = V3) {
  const it = { base: [], por: [], def: [], med: [], del: [] };
  const add = (k, key, pts) => { if (pts) it[k].push([key, pts]); };
  const gf = m.gf, ga = m.ga, diff = gf - ga, hi = m.home ? 0 : 1, x = m.x || null;
  const known = m.rank && m.oppRank;
  const above = known && m.oppRank < m.rank, below = known && m.oppRank > m.rank;
  const T = known && m.oppRank <= c.top, B = known && m.n && m.oppRank > m.n - c.bottom;
  // Base
  add('base', diff > 0 ? 'win' : diff === 0 ? 'draw' : 'loss', diff > 0 ? c.win[hi] : diff === 0 ? c.draw[hi] : (-diff >= c.lossBigFrom ? c.lossBig : c.lossSmall));
  if (above) add('base', 'above', diff > 0 ? c.above.win : diff === 0 ? c.above.draw : diff === -1 ? c.above.loss1 : 0);
  if (below) add('base', 'below', diff === 0 ? c.below.draw : diff < 0 ? c.below.loss : 0);
  // Targetes (defensa i mig)
  const y = m.y || 0, r = m.r || 0, k = c.cards;
  const cardPts = (y === 0 && r === 0 ? k.none : y <= k.fewMax ? k.few : y <= k.midMax ? k.mid : k.many) + r * k.red + (r === 0 ? k.noRed : 0);
  // Porter
  const g = c.gk;
  add('por', 'clean', ga === 0 ? g.clean : 0);
  add('por', 'topHold', T && ga <= 1 ? g.topHold : 0);
  add('por', 'bottomLeak', B && ga >= 2 ? g.bottomLeak : 0);
  if (x) { add('por', 'early', x.c1 ? g.early : 0); add('por', 'late', x.c2 ? g.lateLeak : g.lateHold); add('por', 'pen', x.pc * g.pen); }
  // Defensa
  const d = c.df;
  add('def', 'cards', cardPts);
  if (x) {
    add('def', 'half1', x.ch1 ? 0 : d.half1); add('def', 'late', x.c2 ? d.lateLeak : d.lateHold);
    if (x.rot != null) add('def', 'rot', x.rot <= d.stableMax ? d.stable : x.rot >= d.rotBadFrom ? d.rotBad : 0);
  }
  add('def', 'loss1', diff === -1 ? d.loss1 : 0);
  add('def', 'topHold', T && ga <= 1 ? d.topHold : 0);
  add('def', 'bottomLeak', B && ga >= 2 ? d.bottomLeak : 0);
  add('def', 'revenge', m.rev && diff >= 0 ? d.revenge : 0);
  // Mig del camp
  const q = c.md;
  add('med', 'cards', cardPts);
  if (x) {
    add('med', 'y1', x.y1 ? 0 : q.y1);
    add('med', 'mid', (x.mf ? q.midFor : 0) + (x.mc ? q.midAgainst : 0));
    add('med', 'half2', x.h2f > x.h2c ? q.half2 : x.h2f < x.h2c ? -q.half2 : 0);
    add('med', 'first', x.fg > 0 ? q.first : 0);
    add('med', 'comeback', x.cb ? q.comeback : 0); add('med', 'blown', x.bl ? q.blown : 0);
    add('med', 'scorers', x.ns >= 2 ? q.scorers : 0);
  }
  add('med', 'revenge', m.rev && diff >= 0 ? q.revenge : 0);
  // Davanter
  const f = c.fw;
  add('del', 'goals', gf === 0 ? f.none : gf === 1 ? f.one : 0);
  add('del', 'top', T && gf >= 1 ? f.top : 0);
  add('del', 'bottomLow', B && gf <= 1 ? f.bottomLow : 0);
  if (x) { add('del', 'early', x.f1 ? f.early : 0); add('del', 'late', x.f2 ? f.late : 0); add('del', 'sub', x.sg ? f.sub : 0); }
  const sum = (a) => a.reduce((s, e) => s + e[1], 0), base = sum(it.base), line = (l) => Math.max(c.min, Math.min(c.max, base + sum(it[l])));
  return { base, por: line('por'), def: line('def'), med: line('med'), del: line('del'), it };
}
