// Tots els valors numèrics del joc. Es poden sobreescriure amb withConfig({...}).
// Diners en milions (M). 0,1 M = 100.000 €.

export const DEFAULT_CONFIG = Object.freeze({
  scoring: {
    result: { winHome: 6, winAway: 8, drawHome: 2, drawAway: 3, loss: 0 },
    surprise: {
      winStep: 3, winMax: 5,          // +1 per cada 3 posicions, màxim +5
      drawStep: 4, drawMax: 3,        // +1 per cada 4 posicions, màxim +3
      dignifiedLossGap: 5, dignifiedLossMargin: 1, dignifiedLossPts: 2,
      stumbleGap: 5, stumblePts: -2,
      seedRankUntilRound: 4,          // jornades 1-4: rànquing inicial
    },
    goalsFor: { perGoal: 1, max: 4 },
    // [mínim de gols encaixats, punts]; s'aplica el tram més alt que es complisca
    goalsAgainst: [[0, 4], [1, 1], [2, 0], [3, -1], [5, -3]],
    // [mínim de grogues, punts]
    yellows: [[0, 2], [1, 1], [3, 0], [5, -1]],
    straightRed: -3,
    secondYellowRed: -2,
    noShow: -10,                      // equip que no es presenta
  },
  pricing: {
    multiplier: 3,                    // preu (M) ≈ punts esperats per partit × 3
    formWindow: 3,                    // mitjana dels últims 3 partits
    seasonWeight: 0,                  // proposta: pes de la mitjana de tota la temporada (0 = només forma)
    adjustFactor: 0.4,                // M per punt de diferència
    maxRoundChange: 0.08,             // ±8 % per jornada
    demandMaxDaily: 0.02,             // ±2 % diari per demanda
    demandSensitivity: 0.25,          // % de moviment per cada 1 % del parc comprat net
    minPrice: 1,
    maxPrice: 60,
    roundTo: 0.1,
  },
  economy: {
    startSquadValue: 200,
    startCash: 50,
    incomePerPoint: 0.1,              // 100.000 € per punt
    clauseMultiplier: 2,
    clauseProtectionDays: 5,          // després de fitxar un equip, ningú el pot clausular durant 5 dies
    clausesPerRound: 1,               // màxim de clàusules per usuari i jornada
    shieldCostRate: 0.5,              // pagar 0,5 M per cada 1 M que puja la clàusula (inverteixes 2 M → +4 M)
    leagueOfferRange: 0.10,           // venda a la lliga: oferta diària entre −10 % i +10 % del valor
    captainMultiplier: 2,             // el capità puntua el doble
    blockBonus: 5,                    // bonus de bloc
    minHoldDays: 0,                   // proposta: dies mínims abans de vendre a la màquina
    upkeepRate: 0,                    // sense manteniment
  },
  market: {
    dailyListings: [8, 10],
    openHour: 9,
    bidHours: 24,
    minBidRate: 1,                    // puja mínima = valor de mercat
  },
  leagues: {
    freeShare: 0.35,                  // sempre lliure almenys el 35 %
  },
  modes: {
    tercera: {
      name: 'Tercera FFCV',
      categories: { tercera: { teams: 240, squad: 13, lineup: 11 } },
    },
    primeraSegona: {
      name: 'Primera + Segona FFCV',
      categories: {
        primera: { teams: 64, squad: 5, lineup: 4 },
        segona: { teams: 128, squad: 8, lineup: 7 },
      },
    },
    castello: {
      name: 'Territorial Castelló',
      // Pendent: la plaça 7 de la plantilla no té categoria assignada a la proposta.
      categories: {
        primera: { teams: 12, squad: 1, lineup: 1 },
        segona: { teams: 24, squad: 3, lineup: 2 },
        tercera: { teams: 32, squad: 3, lineup: 3 },
      },
    },
  },
});

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);

function deepMerge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = isObj(base?.[k]) ? deepMerge(base[k], over[k]) : over[k];
  return out;
}

export const withConfig = (overrides = {}) => deepMerge(DEFAULT_CONFIG, overrides);
