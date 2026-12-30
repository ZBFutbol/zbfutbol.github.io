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
