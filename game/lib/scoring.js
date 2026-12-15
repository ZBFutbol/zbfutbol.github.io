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
