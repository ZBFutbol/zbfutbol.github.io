// Preus, mida de lliga i clàusules. Funcions pures. Diners en milions (M).
import { DEFAULT_CONFIG } from './config.js';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const roundTo = (x, step) => Math.round(x / step) * step;
const tidy = (x, p) => +roundTo(clamp(x, p.minPrice, p.maxPrice), p.roundTo).toFixed(2);

/** Preu inicial a partir dels punts esperats per partit. */
export function initialPrice(expectedPoints, p = DEFAULT_CONFIG.pricing) {
  return tidy(expectedPoints * p.multiplier, p);
}

/** Punts per partit que "justifica" un preu: preu ÷ 3 M. */
export const impliedPoints = (price, p = DEFAULT_CONFIG.pricing) => price / p.multiplier;

/**
 * Canvi de preu després d'una jornada.
 * canvi = (mitjana dels últims N partits − preu ÷ 3) × 0,4 M, limitat a ±8 % del preu.
 * Proposta opcional: amb seasonWeight > 0, la mitjana barreja la forma amb tota la temporada.
 * Els partits ajornats no entren a la mitjana (no s'han jugat); si no hi ha cap partit, el preu no es mou.
 * @param {number} price
 * @param {number[]} recentPoints punts dels partits jugats, del més antic al més recent
 */
export function roundPriceUpdate(price, recentPoints, p = DEFAULT_CONFIG.pricing) {
  const last = recentPoints.slice(-p.formWindow);
  if (!last.length) return { price, change: 0, capped: false };
  const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
  const w = p.seasonWeight || 0; // recentPoints ha de portar tota la temporada si w > 0
  const avg = (1 - w) * mean(last) + w * mean(recentPoints);
  const raw = (avg - impliedPoints(price, p)) * p.adjustFactor;
  const cap = price * p.maxRoundChange;
  const change = clamp(raw, -cap, cap);
  const next = tidy(price + change, p);
  return { price: next, change: +(next - price).toFixed(2), capped: Math.abs(raw) > cap };
}

/**
 * Ajust diari per demanda.
 * netShare = (compres − vendes de l'equip avui) ÷ nombre de lligues actives del mode.
 * Moviment = netShare × 100 × demandSensitivity %, limitat a ±2 %.
 */
export function demandPriceUpdate(price, netTransfers, activeLeagues, p = DEFAULT_CONFIG.pricing) {
  if (!activeLeagues) return { price, pct: 0 };
  const netShare = netTransfers / activeLeagues;
  const pct = clamp(netShare * 100 * p.demandSensitivity / 100, -p.demandMaxDaily, p.demandMaxDaily);
  return { price: tidy(price * (1 + pct), p), pct };
}

/** Usuaris màxims per lliga: el mínim de floor(equips × 0,65 ÷ plantilla) entre les categories del mode. */
export function maxLeagueUsers(mode, cfg = DEFAULT_CONFIG) {
  const share = 1 - cfg.leagues.freeShare;
  return Math.min(...Object.values(mode.categories).map((c) => Math.floor(c.teams * share / c.squad)));
}

/** Clàusula: la més alta entre valor × 1,5 i la blindada pel propietari. */
export function clauseOf(value, shieldedClause = 0, e = DEFAULT_CONFIG.economy) {
  return +Math.max(value * e.clauseMultiplier, shieldedClause).toFixed(2);
}

/** Clàusula d'un equip fitxat: el que es va pagar per ell (o més, si l'han pujada). No depén del valor de mercat. */
export function clauseOfOwn(own, value) {
  if (own && own.clause != null) return +(+own.clause).toFixed(2);
  return +Math.max(own?.shield || 0, own?.paid ?? value).toFixed(2);
}

/** Cost de pujar la clàusula de `from` a `to` (diners que ixen de l'economia). */
export function shieldCost(from, to, e = DEFAULT_CONFIG.economy) {
  return +(Math.max(0, to - from) * e.shieldCostRate).toFixed(2);
}

/** Diners per jornada: 0,1 M per punt dels equips alineats. Sense ingressos si el saldo és negatiu al tancament. */
export function roundIncome(lineupPoints, cashAtLock, e = DEFAULT_CONFIG.economy) {
  if (cashAtLock < 0) return 0;
  return +(lineupPoints * e.incomePerPoint).toFixed(2);
}

/** Proposta: cost de manteniment per jornada (diners que ixen de l'economia). */
export function upkeep(squadValue, e = DEFAULT_CONFIG.economy) {
  return +(squadValue * (e.upkeepRate || 0)).toFixed(2);
}
