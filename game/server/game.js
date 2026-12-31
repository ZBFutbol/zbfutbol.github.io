import crypto from 'node:crypto';
import { badName } from '../lib/badwords.js';
// Motor del fantasy ZB. Cada execució (GitHub Actions, cada 10 minuts) fa, per ordre:
// peticions dels usuaris → tancament d'alineacions → càlcul de punts → mercat diari → demanda diària.
// Totes les operacions són idempotents: si una execució falla, la següent ho reprén.
import { sendAll, ensureKeys } from './push.js';
import { withConfig } from '../lib/config.js';
import { initialPrice, roundPriceUpdate, demandPriceUpdate, clauseOf, clauseOfOwn, shieldCost } from '../lib/pricing.js';

export const CFG = withConfig({});
export const MODES = {
  tercera: { name: 'Tercera FFCV', cats: { tercera: { squad: 13, lineup: 11 } } },
  ps: { name: 'Primera + Segona FFCV', cats: { primera: { squad: 5, lineup: 4 }, segona: { squad: 8, lineup: 7 } } },
};
const r1 = (x) => Math.round(x * 100) / 100;
const MAX_LEAGUES = 10; // lligues on es pot estar per temporada
const MAX_CREATE = 5; // lligues que es poden crear per temporada
const seasonId = (d) => { const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1; const a = m >= 7 ? y : y - 1; return `${a}-${String(a + 1).slice(2)}`; };
// Puntuació v2: els punts poden ser negatius. Per a preus i ingressos se sumen SHIFT punts per equip i partit,
// de manera que un equip mitjà valga uns 17 M i una alineació mitjana cobre uns 6 M per jornada.
export const SHIFT = 2.7; // v3 (31/12/2026): la mitjana per partit va passar de −0,8 a +2,5; amb 2,7 els preus es queden al mateix nivell
export const FORMATION = { por: [1, 1], def: [3, 5], med: [3, 5], del: [1, 3] };
export function validFormation(pos, teams) {
  const n = { por: 0, def: 0, med: 0, del: 0 };
  for (const t of teams) { if (!n.hasOwnProperty(pos?.[t])) return false; n[pos[t]]++; }
  return Object.entries(FORMATION).every(([k, [a, b]]) => n[k] >= a && n[k] <= b);
}
/** Posicions per defecte (1-4-4-2): els més cars davant, el més barat a la porteria. */
export function defaultPositions(teams, price) {
  const s = [...teams].sort((a, b) => (price[b] || 0) - (price[a] || 0)), pos = {};
  s.forEach((t, i) => { pos[t] = i < 2 ? 'del' : i < 6 ? 'med' : i < s.length - 1 ? 'def' : 'por'; });
  return pos;
}

/** Data, hora i dia de la setmana a Madrid. */
export function madrid(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, dow: p.weekday };
}
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nextMarketClose = (now) => { const m = madrid(now); const day = m.hour >= CFG.market.openHour ? addDays(m.date, 1) : m.date; return `${day}T${String(CFG.market.openHour).padStart(2, '0')}:00`; };
// Instant real (UTC) d'una hora local de Madrid 'AAAA-MM-DDTHH:MM'
const madridToDate = (str) => { const g = new Date(str + ':00Z'); const off = new Date(g.toLocaleString('en-US', { timeZone: 'Europe/Madrid' })) - new Date(g.toLocaleString('en-US', { timeZone: 'UTC' })); return new Date(g.getTime() - off); };
const madridIso = (now) => { const m = madrid(now); return `${m.date}T${String(m.hour).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}`; };

/** Usuaris màxims per lliga amb els equips reals de cada categoria. */
export function maxUsers(mode, counts) {
  return Math.min(...Object.entries(MODES[mode].cats).map(([c, q]) => Math.floor((counts[c] || 0) * (1 - CFG.leagues.freeShare) / q.squad)));
}

const RESERVED = /^(zb|zbfutboi|admin|administrador|administracio|administracion|root|soporte|suport|moderador|oficiai|ffcv|sistema|iiiga|iiga)$/;
const cleanAlias = (s) => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N} ._·'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 20);
const normAlias = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/0/g, 'o').replace(/[1l]/g, 'i').replace(/3/g, 'e').replace(/4/g, 'a').replace(/5/g, 's');

function rngFrom(str) { let h = 2166136261; for (const c of str) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }

export class Game {
  note(uid, kind, title, body, url) { (this.notes ||= []).push({ uid, kind, title, body, url }); }
  tname(id) { return this.teams[id]?.name || id; }
  /** Fins quan no es pot clausular un equip: 5 dies després de fitxar-lo (els equips inicials no en tenen) */
  protFrom() { return new Date(this.now.getTime() + CFG.economy.clauseProtectionDays * 864e5).toISOString(); }
  protUntil(own) { return own?.prot || (own?.at && own.via && own.via !== 'inicial' ? new Date(Date.parse(own.at) + CFG.economy.clauseProtectionDays * 864e5).toISOString() : ''); }
  async aliasOf(L, uid) { const m = await this.db.get(`g_leagues/${L}/members/${uid}`); return m?.alias || 'Algú'; }
  async flushNotes() { const n = this.notes || []; this.notes = []; try { await sendAll(this.db, n, this.log); } catch (e) { this.log('push', String(e.message || e)); } }

  constructor(db, data, now = new Date(), log = () => {}) {
    this.db = db; this.data = data; this.now = now; this.log = log;
    this.teams = data.teams; // id → {name, cat, group, zone, crest, hist:[[data, punts]]}
    this.counts = {}; for (const t of Object.values(this.teams)) this.counts[t.cat] = (this.counts[t.cat] || 0) + 1;
  }

  async state() { return (await this.db.get('g_state/main')) || { market: '', demand: '', locked: null, scored: '' }; }
  currentWeek() { const d = madrid(this.now).date; return (this.data.weeks || []).find((w) => w.from <= d && d <= w.to) || null; }
  async marketOpen() {
    const s = await this.state(); return !s.locked;
  }

  // ---------- preus ----------
  async ensureTeams() {
    const P = await this.prices();
    const today = madrid(this.now).date;
    {
      for (const [id, t] of Object.entries(this.teams)) {
        if (P[id]) continue;
        // Comencem a mitja temporada: preu = 3 M × (meitat mitjana de la temporada + meitat dels últims 3 partits)
        const pts = (t.hist || []).map((x) => x[1]);
        const avg = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
        const exp = pts.length ? 0.5 * avg(pts) + 0.5 * avg(pts.slice(-3)) : 0;
        const price = initialPrice(exp + SHIFT, CFG.pricing);
        P[id] = { price, hist: [[today, price]], net: 0, cat: t.cat }; this.pricesDirty = true;
      }
      // Valor històric: el joc va començar a mitja temporada, així que reconstruïm l'evolució del preu
      // amb les mateixes regles (preu inicial després de 3 partits i canvi de jornada després de cada partit),
      // ajustada perquè acabe en el preu actual.
      for (const [id, t] of Object.entries(this.teams)) {
        const cur = P[id]; if (!cur || cur.bf) continue;
        const H = (t.hist || []).filter((x) => x[0] < (cur.hist?.[0]?.[0] || today)), pts = [], ser = [];
        let p = null;
        for (const [d, v] of H) {
          pts.push(v);
          if (pts.length === 3) { const avg = (a) => a.reduce((s, x) => s + x, 0) / a.length; p = initialPrice(0.5 * avg(pts) + 0.5 * avg(pts.slice(-3)) + SHIFT, CFG.pricing); }
          else if (pts.length > 3) p = roundPriceUpdate(p, pts.map((x) => x + SHIFT), CFG.pricing).price;
          if (p !== null) ser.push([d, p]);
        }
        if (ser.length) { const f = cur.price / ser[ser.length - 1][1] || 1; cur.hist = [...ser.map(([d, v]) => [d, Math.round(v * f * 10) / 10]), ...(cur.hist || [])]; }
        cur.bf = 1; this.pricesDirty = true;
      }
    }
  }
  // Tots els preus en un sol document (g_state/prices): una lectura per execució.
  async prices() {
    if (!this._P) { const d = await this.db.get('g_state/prices'); this._P = d?.v === 2 ? d.teams || {} : {}; } // v2: preus refets amb la puntuació nova
    return this._P;
  }
  setPrice(id, patch) { Object.assign(this._P[id], patch); this.pricesDirty = true; }
  async savePrices() {
    if (!this.pricesDirty) return;
    for (const t of Object.values(this._P)) t.hist = (t.hist || []).slice(-400);
    await this.db.set('g_state/prices', { v: 2, teams: this._P, at: this.now.toISOString() });
    this.pricesDirty = false;
  }

  // ---------- peticions ----------
  /** Una sola petició, nada més arribar (Cloud Function). */
  async processOne(id) {
    await this.resetLeagues('v3');
    const r = await this.db.claim(`g_requests/${id}`); if (!r) return;
    // Límit de peticions per usuari (evita inundar el servidor): 20 per minut
    { const lim = await this.rateHit(r.uid, 'min', 20);
      if (!lim) { await this.db.set(`g_requests/${id}`, { status: 'error', msg: 'Massa peticions seguides. Espera un minut i torna-ho a provar.', doneAt: this.now.toISOString() }, true); return; } }
    // Qualsevol petició fa també la feina pendent de l'hora: tancar subhastes vençudes i alineacions
    try { await this.lockRound(); await this.runMarket(); } catch (e) { this.log('motor', String(e.message || e)); }
    if (r.type === 'tick') { await this.db.set(`g_requests/${id}`, { status: 'done', msg: '', doneAt: this.now.toISOString() }, true); if (this.pricesDirty) await this.savePrices(); await this.summaries(); await this.flushNotes(); return; }
    if (r.type === 'join') { try { await this.migrateCodes(); } catch (e) { this.log('motor', String(e.message || e)); } }
    let res;
    try { res = await this.handle(r); } catch (e) { res = { ok: false, msg: String(e.message || e) }; }
    try { if (r.league) await this.ensureSaleListings(r.league); } catch (e) { this.log('motor', String(e.message || e)); }
    await this.db.set(`g_requests/${id}`, { status: res.ok ? 'done' : 'error', msg: res.msg || '', doneAt: this.now.toISOString() }, true);
    this.log('petició', r.type, r.uid, res.ok ? 'ok' : res.msg);
    if (res.ok) { if (this.pricesDirty) await this.savePrices(); await this.summaries(); }
    await this.flushNotes();
  }

  // Comptador per usuari i finestra de temps (minut o dia). Torna false si ja ha passat el límit.
  async rateHit(uid, kind, max) {
    const key = kind === 'min' ? this.now.toISOString().slice(0, 16) : this.now.toISOString().slice(0, 10);
    const path = `g_rate/${String(uid || 'x').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'x'}`;
    const d = (await this.db.get(path)) || {};
    const n = d[kind] === key ? (d[kind + 'N'] || 0) + 1 : 1;
    await this.db.set(path, { [kind]: key, [kind + 'N']: n }, true);
    return n <= max;
  }
  async rateSeen(uid, kind) { const d = (await this.db.get(`g_rate/${String(uid || 'x').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'x'}`)) || {}; const key = kind === 'min' ? this.now.toISOString().slice(0, 16) : this.now.toISOString().slice(0, 10); return d[kind] === key ? d[kind + 'N'] || 0 : 0; }

  async processRequests() {
    const stuck = (await this.db.list('g_requests', (r) => (r.at || '') < new Date(this.now - 5 * 60e3).toISOString(), ['status', '==', 'working']));
    const reqs = [...(await this.db.list('g_requests', () => true, ['status', '==', 'pending'])), ...stuck].sort((a, b) => (a.at || '').localeCompare(b.at || ''));
    for (const r of reqs) {
      let res;
      try { res = await this.handle(r); } catch (e) { res = { ok: false, msg: String(e.message || e) }; }
      await this.db.set(`g_requests/${r.id}`, { status: res.ok ? 'done' : 'error', msg: res.msg || '', doneAt: this.now.toISOString() }, true);
      this.log('petició', r.type, r.uid, res.ok ? 'ok' : res.msg);
      if (res.ok) this.dirty = true;
    }
  }

  async handle(r) {
    const fail = (msg) => ({ ok: false, msg });
    const prof = await this.db.get(`g_profiles/${r.uid}`);
    if (r.type === 'profile') {
      const alias = cleanAlias(r.alias), key = normAlias(alias);
      if (prof) return fail('El nom d’usuari ja està triat i no es pot canviar.');
      if (key.length < 3) return fail('El nom necessita almenys 3 lletres o números.');
      if (RESERVED.test(key)) return fail('Eixe nom està reservat. Tria’n un altre.');
      if (badName(alias)) return fail('Eixe nom no està permés. Tria’n un altre.');
      if (await this.db.get(`g_aliases/${key}`)) return fail('Eixe nom, o un de quasi igual, ja el té una altra persona.');
      if (!['castello', 'valencia', 'alacant'].includes(r.zone)) return fail('Tria una zona.');
      await this.db.batch(async (b) => {
        await b.set(`g_aliases/${key}`, { uid: r.uid });
        await b.set(`g_profiles/${r.uid}`, { alias, key, zone: r.zone, fav: this.teams[r.fav] ? r.fav : '', created: this.now.toISOString() });
      });
      return { ok: true, msg: 'Usuari creat.' };
    }
    if (!prof) return fail('Primer has de crear el teu usuari.');
    if (r.type === 'profileEdit') {
      const upd = {};
      if (r.alias != null && String(r.alias).trim() !== prof.alias) {
        const alias = cleanAlias(r.alias), key = normAlias(alias);
        if (key.length < 3) return fail('El nom necessita almenys 3 lletres o números.');
        if (RESERVED.test(key)) return fail('Eixe nom està reservat. Tria’n un altre.');
        if (badName(alias)) return fail('Eixe nom no està permés. Tria’n un altre.');
        if (prof.aliasAt && seasonId(new Date(prof.aliasAt)) === seasonId(this.now)) return fail('El nom només es pot canviar una vegada per temporada, i ja l’has canviat. Podràs tornar a fer-ho a partir de l’1 de juliol.');
        if (key !== prof.key) { const ex = await this.db.get(`g_aliases/${key}`); if (ex && ex.uid !== r.uid) return fail('Eixe nom, o un de quasi igual, ja el té una altra persona.'); }
        upd.alias = alias; upd.key = key; upd.aliasAt = this.now.toISOString();
      }
      if (r.fav != null && r.fav !== (prof.fav || '')) upd.fav = this.teams[r.fav] ? r.fav : '';
      if (!Object.keys(upd).length) return { ok: true, msg: 'No hi havia res a canviar.' };
      const lgs = await this.db.list('g_leagues', (l) => (l.members || []).includes(r.uid));
      await this.db.batch(async (b) => {
        if (upd.key && upd.key !== prof.key) { await b.set(`g_aliases/${upd.key}`, { uid: r.uid }); if (prof.key) await b.del(`g_aliases/${prof.key}`); }
        await b.set(`g_profiles/${r.uid}`, upd, true);
        const mu = {}; if (upd.alias) mu.alias = upd.alias; if ('fav' in upd) mu.fav = upd.fav;
        for (const L of lgs) await b.set(`g_leagues/${L.id}/members/${r.uid}`, mu, true);
      });
      return { ok: true, msg: 'Perfil guardat.' };
    }
    const SEAS = seasonId(this.now);
    const leagueQuota = async () => Math.max((prof.lg && prof.lg[SEAS]) || 0, (await this.db.list('g_leagues', (l) => (l.members || []).includes(r.uid) && (l.season || SEAS) === SEAS)).length);
    const bumpQuota = async (n) => this.db.set(`g_profiles/${r.uid}`, { lg: { ...(prof.lg || {}), [SEAS]: n + 1 } }, true);
    if (['create', 'join'].includes(r.type) && (await leagueQuota()) >= MAX_LEAGUES) return fail(`Ja has entrat en ${MAX_LEAGUES} lligues esta temporada, que és el màxim per usuari.`);
    const createdQuota = async () => Math.max((prof.cr && prof.cr[SEAS]) || 0, (await this.db.list('g_leagues', (l) => l.owner === r.uid && (l.season || SEAS) === SEAS)).length);
    if (r.type === 'create' && (await createdQuota()) >= MAX_CREATE) return fail(`Ja has creat ${MAX_CREATE} lligues esta temporada, que és el màxim. Encara pots entrar en lligues d’altres.`);

    if (r.type === 'create') {
      if (!MODES[r.mode]) return fail('Mode desconegut.');
      const name = String(r.name || '').normalize('NFC').replace(/[^\p{L}\p{N} ._·'!?&+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30); if (name.length < 3) return fail('Posa un nom a la lliga.');
      if (badName(name)) return fail('Eixe nom de lliga no està permés. Tria’n un altre.');
      let code; do { code = Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); } while (await this.db.get(`g_codes/${code}`));
      const q = await leagueQuota(), cq = await createdQuota();
      const id = await this.db.add('g_leagues', { name, mode: r.mode, owner: r.uid, max: maxUsers(r.mode, this.counts), members: [], season: SEAS, created: this.now.toISOString() });
      await this.setCode(id, code);
      await this.join(id, r.uid, prof); await bumpQuota(q);
      await this.db.set(`g_profiles/${r.uid}`, { cr: { ...(prof.cr || {}), [SEAS]: cq + 1 } }, true);
      return { ok: true, msg: `Lliga creada. Codi: ${code}`, league: id };
    }
    if (r.type === 'join' && String(r.code || '') === '*') {
      // Lliga a l'atzar: una lliga pública de la zona de l'usuari, del mode triat, amb places. Si no n'hi ha, se'n crea una.
      const mode = MODES[r.mode] ? r.mode : 'tercera';
      const pub = await this.db.list('g_leagues', (l) => l.pub === true && l.zone === prof.zone && l.mode === mode);
      if (pub.some((l) => l.members.includes(r.uid))) return fail('Ja estàs en una lliga pública d’este mode a la teua zona.');
      let L = pub.filter((l) => l.members.length < l.max && !(l.left || []).includes(r.uid)).sort((a, b) => b.members.length - a.members.length || a.created.localeCompare(b.created))[0];
      if (!L) {
        const ZN = { castello: 'Castelló', valencia: 'València', alacant: 'Alacant' }, n = pub.length + 1;
        let code; do { code = Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[crypto.randomInt(32)]).join(''); } while (await this.db.get(`g_codes/${code}`));
        const name = `Lliga ${ZN[prof.zone]} ${mode === 'ps' ? 'P+S' : 'Tercera'} ${n}`;
        const id = await this.db.add('g_leagues', { name, mode, owner: 'zb', pub: true, zone: prof.zone, max: Math.min(10, maxUsers(mode, this.counts)), members: [], season: SEAS, created: this.now.toISOString() });
        await this.setCode(id, code);
        L = { id, name, members: [] };
      }
      { const q = await leagueQuota(); await this.join(L.id, r.uid, prof); await bumpQuota(q); }
      return { ok: true, msg: `T’hem posat a ${L.name}.`, league: L.id };
    }
    if (r.type === 'join') {
      const code = String(r.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
      // Màxim 10 codis equivocats al dia per usuari: així no es poden endevinar provant
      if ((await this.rateSeen(r.uid, 'bad')) >= 10) return fail('Has provat massa codis equivocats hui. Demana el codi a qui ha creat la lliga i torna-ho a provar demà.');
      const cd = code.length >= 6 ? await this.db.get(`g_codes/${code}`) : null;
      const L = cd ? await this.db.get(`g_leagues/${cd.league}`).then((x) => x && { id: cd.league, ...x }) : null;
      if (!L) { await this.rateHit(r.uid, 'bad', 10); return fail('No hi ha cap lliga amb eixe codi.'); }
      if (L.members.includes(r.uid)) return fail('Ja estàs en esta lliga.');
      if ((L.left || []).includes(r.uid)) return fail('Ja vas eixir d’esta lliga i no hi pots tornar a entrar esta temporada.');
      if (L.members.length >= L.max) return fail(`La lliga està plena (${L.max} usuaris).`);
      { const q = await leagueQuota(); await this.join(L.id, r.uid, prof); await bumpQuota(q); }
      return { ok: true, msg: `Has entrat a ${L.name}.`, league: L.id };
    }

    if (r.type === 'rename') {
      // Canviar el nom de la lliga: només qui l'ha creada, una vegada per temporada i sense insults
      const L0 = await this.db.get(`g_leagues/${r.league}`);
      if (!L0 || !L0.members.includes(r.uid)) return fail('No estàs en esta lliga.');
      if (L0.owner !== r.uid) return fail('Només qui ha creat la lliga li pot canviar el nom.');
      if ((L0.renamed || {})[SEAS]) return fail('El nom de la lliga només es pot canviar una vegada per temporada i ja s’ha canviat.');
      const name = String(r.name || '').normalize('NFC').replace(/[^\p{L}\p{N} ._·'!?&+-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 30);
      if (name.length < 3) return fail('El nom necessita almenys 3 lletres o números.');
      if (name === L0.name) return fail('Eixe ja és el nom de la lliga.');
      if (badName(name)) return fail('Eixe nom de lliga no està permés. Tria’n un altre.');
      await this.db.set(`g_leagues/${r.league}`, { name, renamed: { ...(L0.renamed || {}), [SEAS]: this.now.toISOString() } }, true);
      return { ok: true, msg: `La lliga ara es diu ${name}.` };
    }
    if (r.type === 'leave') return this.leaveLeague(r.league, r.uid, fail);
    if (r.type === 'deleteAccount') {
      // Esborrar el compte: ix de totes les lligues i s'esborren totes les dades de l'usuari i el compte d'inici de sessió
      if (r.confirm !== 'ESBORRAR') return fail('Falta la confirmació.');
      for (const L of await this.db.list('g_leagues', (l) => (l.members || []).includes(r.uid))) await this.leaveLeague(L.id, r.uid, fail, true);
      const prof = await this.db.get(`g_profiles/${r.uid}`);
      if (prof?.key) { const a = await this.db.get(`g_aliases/${prof.key}`); if (a && a.uid === r.uid) await this.db.del(`g_aliases/${prof.key}`); }
      for (const p of [`g_profiles/${r.uid}`, `g_push/${r.uid}`, `g_rate/${r.uid}`]) await this.db.del(p);
      for (const c of ['g_derby', 'g_mvp']) for (const x of await this.db.list(c, (d) => d.uid === r.uid || String(d.id).endsWith('_' + r.uid))) await this.db.del(`${c}/${x.id}`);
      for (const x of await this.db.list('porra', (d) => d.id === r.uid || d.uid === r.uid)) await this.db.del(`porra/${x.id}`);
      for (const x of await this.db.list('g_requests', (d) => d.uid === r.uid && d.id !== r.id)) await this.db.del(`g_requests/${x.id}`);
      if (this.db.deleteAuthUser) await this.db.deleteAuthUser(r.uid);
      return { ok: true, msg: 'Compte esborrat amb totes les teues dades.' };
    }

    const L = await this.db.get(`g_leagues/${r.league}`);
    if (!L || !L.members.includes(r.uid)) return fail('No estàs en esta lliga.');
    const me = await this.db.get(`g_leagues/${r.league}/members/${r.uid}`);
    const P = await this.prices();
    if (!(await this.marketOpen())) return fail('El mercat està tancat fins que es calculen els punts de la jornada.');

    if (r.type === 'sell') {
      // Venda a la lliga: es posa en venda ('on'), es retira ('off') o s'accepta l'oferta del dia ('accept').
      const own = me.squad[r.team]; if (!own) return fail('Este equip no és teu.');
      if (r.to === 'on' || r.to === 'off') {
        if (r.to === 'on') {
          // preu que demanes als altres usuaris (per defecte, el valor de mercat)
          const ask = r.pay != null && +r.pay > 0 ? r1(+r.pay) : r1(P[r.team].price);
          own.sale = { since: this.now.toISOString(), offer: this.leagueOffer(r.league, r.team, P), day: madrid(this.now).date, ask };
          await this.db.set(`g_leagues/${r.league}/members/${r.uid}`, me);
          await this.closeSaleListing(r.league, r.uid, r.team, 'retirat');
          await this.saleListing(r.league, me, r.team, ask);
          return { ok: true, msg: `En venda al mercat per ${ask} M. A més, la lliga t’ofereix ${own.sale.offer} M.` };
        }
        delete own.sale;
        await this.db.set(`g_leagues/${r.league}/members/${r.uid}`, me);
        await this.closeSaleListing(r.league, r.uid, r.team, 'retirat');
        return { ok: true, msg: 'Ja no està en venda.' };
      }
      if (!own.sale?.offer) return fail('Primer has de posar l’equip en venda.');
      const got = r1(own.sale.offer);
      delete me.squad[r.team];
      me.cash = r1(me.cash + got);
      await this.db.batch(async (b) => {
        await b.set(`g_leagues/${r.league}/members/${r.uid}`, me);
        await b.add(`g_leagues/${r.league}/ledger`, { uid: r.uid, type: 'venda a la lliga', team: r.team, amount: got, at: this.now.toISOString() });
        this.setPrice(r.team, { net: (P[r.team].net || 0) - 1 });
      });
      await this.closeSaleListing(r.league, r.uid, r.team, 'retirat');
      return { ok: true, msg: `Venut a la lliga per ${got} M.` };
    }
    if (r.type === 'clause') {
      const ownerUid = await this.ownerOf(r.league, r.team);
      if (!ownerUid || ownerUid === r.uid) return fail('Este equip no és d’un altre usuari.');
      const other = await this.db.get(`g_leagues/${r.league}/members/${ownerUid}`);
      const own = other.squad[r.team];
      if (this.protUntil(own) > this.now.toISOString()) return fail('Este equip s’acaba de fitxar i està protegit uns dies: encara no es pot clausular.');
      const week = this.currentWeek()?.id || madrid(this.now).date;
      if ((me.clauses?.[week] || 0) >= CFG.economy.clausesPerRound) return fail('Ja has pagat una clàusula esta jornada.');
      const cl = clauseOfOwn(own, P[r.team].price);
      if (me.cash < cl) return fail(`No tens prou diners: la clàusula és de ${cl} M.`);
      if (!this.slotFree(L.mode, me, r.team)) return fail('No tens lloc a la plantilla per a esta categoria. Ven un equip abans.');
      delete other.squad[r.team];
      other.cash = r1(other.cash + cl); me.cash = r1(me.cash - cl);
      me.squad[r.team] = { at: this.now.toISOString(), via: 'clàusula', paid: cl, clause: cl, prot: this.protFrom() };
      me.clauses = { ...(me.clauses || {}), [week]: (me.clauses?.[week] || 0) + 1 };
      await this.db.batch(async (b) => {
        await b.set(`g_leagues/${r.league}/members/${r.uid}`, me);
        await b.set(`g_leagues/${r.league}/members/${ownerUid}`, other);
        await b.add(`g_leagues/${r.league}/ledger`, { uid: r.uid, type: 'clàusula pagada', team: r.team, amount: -cl, other: ownerUid, at: this.now.toISOString() });
        await b.add(`g_leagues/${r.league}/ledger`, { uid: ownerUid, type: 'clàusula cobrada', team: r.team, amount: cl, other: r.uid, at: this.now.toISOString() });
      });
      await this.closeSaleListing(r.league, ownerUid, r.team, 'retirat');
      this.note(ownerUid, 'clausules', 'T’han pagat una clàusula', `${me.alias || 'Algú'} s’ha endut el ${this.tname(r.team)} pagant la clàusula: cobres ${cl} M.`);
      return { ok: true, msg: `Clàusula pagada: ${cl} M.` };
    }
    if (r.type === 'shield') {
      const own = me.squad[r.team]; if (!own) return fail('Este equip no és teu.');
      const cur = clauseOfOwn(own, P[r.team].price);
      // es pot enviar el que vols invertir (pay) o la clàusula nova (to): cada 1 M invertit puja la clàusula 1/shieldCostRate M (2 M)
      const pay = r.pay != null ? r1(+r.pay) : null, to = pay != null ? r1(cur + pay / CFG.economy.shieldCostRate) : r1(+r.to);
      if (!(to > cur)) return fail(`La clàusula només es pot pujar: ha de ser més alta que l’actual (${cur} M).`);
      const cost = pay != null ? pay : shieldCost(cur, to, CFG.economy); if (!(cost > 0)) return fail('Has d’invertir alguna cosa.'); if (me.cash < cost) return fail(`Pujar la clàusula costa ${cost} M i no tens prou diners.`);
      own.clause = to; own.shield = to; me.cash = r1(me.cash - cost);
      await this.db.batch(async (b) => {
        await b.set(`g_leagues/${r.league}/members/${r.uid}`, me);
        await b.add(`g_leagues/${r.league}/ledger`, { uid: r.uid, type: 'blindatge', team: r.team, amount: -cost, at: this.now.toISOString() });
      });
      return { ok: true, msg: `Clàusula pujada de ${cur} M a ${to} M per ${cost} M.` };
    }
    if (r.type === 'offerAccept' || r.type === 'offerReject') {
      const O = await this.db.get(`g_leagues/${r.league}/offers/${r.offer}`);
      if (!O || O.status !== 'open' || O.to !== r.uid) return fail('Esta oferta ja no està oberta.');
      if (r.type === 'offerReject') { await this.db.set(`g_leagues/${r.league}/offers/${r.offer}`, { status: 'rebutjada' }, true); this.note(O.from, 'ofertes', 'Oferta rebutjada', `${me.alias || 'Algú'} no accepta la teua oferta pel ${this.tname(O.team)}.`); return { ok: true, msg: 'Oferta rebutjada.' }; }
      if (!me.squad[O.team]) return fail('Este equip ja no és teu.');
      const buyer = await this.db.get(`g_leagues/${r.league}/members/${O.from}`);
      const amount = r1(+O.amount);
      if (!(amount > 0) || buyer.cash < amount) return fail('Qui fa l’oferta no té prou diners.');
      if (!this.slotFree(L.mode, buyer, O.team)) return fail('Qui fa l’oferta no té lloc a la plantilla.');
      const own = me.squad[O.team]; delete me.squad[O.team]; await this.closeSaleListing(r.league, r.uid, O.team, 'retirat');
      buyer.squad[O.team] = { at: this.now.toISOString(), via: 'oferta', paid: amount, clause: amount, prot: this.protFrom() };
      me.cash = r1(me.cash + amount); buyer.cash = r1(buyer.cash - amount);
      await this.db.batch(async (b) => {
        await b.set(`g_leagues/${r.league}/members/${r.uid}`, me);
        await b.set(`g_leagues/${r.league}/members/${O.from}`, buyer);
        await b.set(`g_leagues/${r.league}/offers/${r.offer}`, { status: 'acceptada' }, true);
        this.note(O.from, 'ofertes', 'Oferta acceptada', `${me.alias || 'Algú'} t’ha venut el ${this.tname(O.team)} per ${amount} M.`);
        await b.add(`g_leagues/${r.league}/ledger`, { uid: O.from, type: 'oferta pagada', team: O.team, amount: -amount, other: r.uid, at: this.now.toISOString() });
        await b.add(`g_leagues/${r.league}/ledger`, { uid: r.uid, type: 'oferta cobrada', team: O.team, amount, other: O.from, at: this.now.toISOString() });
      });
      return { ok: true, msg: `Equip venut per ${amount} M.` };
    }
    return fail('Petició desconeguda.');
  }

  /** Anunci al mercat d'un equip que un usuari ha posat en venda */
  async saleListing(league, mem, team, ask) {
    const m = madrid(this.now), cl = nextMarketClose(this.now);
    await this.db.set(`g_leagues/${league}/listings/sale_${mem.id || mem.uid}_${team}_${m.date}`, { team, min: ask, seller: mem.id || mem.uid, sellerAlias: mem.alias || '', opens: madridIso(this.now), closes: cl, closesAt: madridToDate(cl), status: 'open' });
  }
  /** Equips en venda que encara no tenen anunci al mercat (p. ex. posats en venda abans d'existir esta opció) */
  async ensureSaleListings(league) {
    const st = await this.state(); if (st.locked) return;
    const P = await this.prices();
    const open = await this.db.list(`g_leagues/${league}/listings`, () => true, ['status', '==', 'open']);
    for (const mem of await this.db.list(`g_leagues/${league}/members`)) for (const [t, own] of Object.entries(mem.squad || {}))
      if (own.sale && own.sale.ask != null && P[t] && !open.some((x) => x.seller === mem.id && x.team === t)) await this.saleListing(league, mem, t, own.sale.ask);
    // Només s'anuncien els equips posats en venda amb preu (opció nova); els antics només tenen l'oferta de la lliga
    for (const li of open) if (li.seller) { const m = await this.db.get(`g_leagues/${league}/members/${li.seller}`); const o = m?.squad?.[li.team];
      if (!o || !o.sale || o.sale.ask == null) await this.closeSaleListing(league, li.seller, li.team, 'retirat'); }
  }
  async closeSaleListing(league, uid, team, status) {
    for (const li of await this.db.list(`g_leagues/${league}/listings`, (x) => x.seller === uid && x.team === team, ['status', '==', 'open'])) {
      await this.db.set(`g_leagues/${league}/listings/${li.id}`, { status }, true);
      for (const bd of await this.db.list(`g_leagues/${league}/bids`, () => true, ['listing', '==', li.id])) await this.db.del(`g_leagues/${league}/bids/${bd.id}`);
    }
  }
  async ownerOf(league, team) {
    for (const m of await this.db.list(`g_leagues/${league}/members`)) if (m.squad?.[team]) return m.id;
    return null;
  }
  /** Oferta diària de la lliga per un equip en venda: entre −10 % i +10 % del valor, fixa per a cada dia. */
  leagueOffer(league, team, P) {
    const R = rngFrom(league + team + madrid(this.now).date), q = CFG.economy.leagueOfferRange;
    return r1(P[team].price * (1 - q + 2 * q * R()));
  }
  slotFree(mode, member, team) {
    const cat = this.teams[team]?.cat, q = MODES[mode].cats[cat]; if (!q) return false;
    return Object.keys(member.squad).filter((id) => this.teams[id]?.cat === cat).length < q.squad;
  }

  /** Entrada a una lliga: plantilla aleatòria d'uns 200 M amb la barreja de categories del mode, i 50 M. */
  // El codi d'invitació no va al document públic de la lliga: només el veuen els membres
  async setCode(id, code) {
    await this.db.set(`g_codes/${code}`, { league: id });
    await this.db.set(`g_leagues/${id}/priv/code`, { code });
  }
  async migrateCodes() {
    for (const L of await this.db.list('g_leagues')) if (L.code) {
      const { id, code, ...rest } = L;
      await this.setCode(id, code);
      await this.db.set(`g_leagues/${id}`, rest);
    }
  }

  async leaveLeague(league, uid, fail, silent = false) {
    const r = { league, uid };
    {
      // Eixir d'una lliga: els equips tornen a quedar lliures. Si qui ix l'havia creada, passa a ser de qui porta més temps.
      // La lliga només s'esborra quan es queda sense ningú.
      const L0 = await this.db.get(`g_leagues/${r.league}`);
      if (!L0 || !L0.members.includes(r.uid)) return fail('No estàs en esta lliga.');
      const lid = r.league, rest = L0.members.filter((u) => u !== r.uid);
      for (const sub of ['bids', 'lineups']) for (const x of await this.db.list(`g_leagues/${lid}/${sub}`, (d) => d.uid === r.uid || d.id === r.uid || String(d.id).startsWith(r.uid + '_'))) await this.db.del(`g_leagues/${lid}/${sub}/${x.id}`);
      for (const o of await this.db.list(`g_leagues/${lid}/offers`, (d) => (d.from === r.uid || d.to === r.uid) && d.status === 'open')) await this.db.set(`g_leagues/${lid}/offers/${o.id}`, { status: 'retirada' }, true);
      for (const li of await this.db.list(`g_leagues/${lid}/listings`, (d) => d.seller === r.uid && d.status === 'open')) await this.db.set(`g_leagues/${lid}/listings/${li.id}`, { status: 'retirat' }, true);
      await this.db.del(`g_leagues/${lid}/members/${r.uid}`);
      if (!rest.length) {
        for (const x of await this.db.list('g_codes', (c) => c.league === lid)) await this.db.del(`g_codes/${x.id}`);
        for (const sub of ['members', 'listings', 'bids', 'lineups', 'offers', 'ledger', 'priv']) for (const x of await this.db.list(`g_leagues/${lid}/${sub}`)) await this.db.del(`g_leagues/${lid}/${sub}/${x.id}`);
        await this.db.del(`g_leagues/${lid}`);
        return { ok: true, msg: `Has eixit de ${L0.name}. Com no quedava ningú, la lliga s’ha esborrat.` };
      }
      const left = silent ? (L0.left || []) : [...new Set([...(L0.left || []), r.uid])];
      await this.db.set(`g_leagues/${lid}`, { members: rest, left, ...(L0.owner === r.uid ? { owner: rest[0] } : {}) }, true);
      return { ok: true, msg: `Has eixit de ${L0.name}. Els teus equips tornen a estar lliures.` };
    }
  }

  async join(leagueId, uid, prof) {
    const L = await this.db.get(`g_leagues/${leagueId}`), P = await this.prices();
    const taken = new Set(); for (const m of await this.db.list(`g_leagues/${leagueId}/members`)) Object.keys(m.squad).forEach((t) => taken.add(t));
    const R = rngFrom(leagueId + uid), q = MODES[L.mode].cats, target = CFG.economy.startSquadValue;
    let best = null;
    for (let i = 0; i < 600; i++) {
      const pick = [];
      for (const [cat, c] of Object.entries(q)) {
        const free = Object.keys(this.teams).filter((id) => this.teams[id].cat === cat && !this.teams[id].retired && !taken.has(id));
        const s = new Set(); while (s.size < Math.min(c.squad, free.length)) s.add(free[Math.floor(R() * free.length)]);
        pick.push(...s);
      }
      const v = pick.reduce((a, id) => a + P[id].price, 0);
      if (!best || Math.abs(v - target) < Math.abs(best.v - target)) best = { pick, v };
    }
    const squad = Object.fromEntries(best.pick.map((id) => [id, { at: this.now.toISOString(), via: 'inicial', paid: P[id].price, clause: P[id].price }]));
    await this.db.batch(async (b) => {
      await b.set(`g_leagues/${leagueId}/members/${uid}`, { uid, alias: prof.alias, zone: prof.zone, fav: prof.fav, cash: CFG.economy.startCash, squad, pts: 0, rounds: {}, locked: {}, clauses: {}, joined: this.now.toISOString() });
      await b.set(`g_leagues/${leagueId}`, { members: [...L.members, uid] }, true);
      await b.add(`g_leagues/${leagueId}/ledger`, { uid, type: 'inici', amount: CFG.economy.startCash, at: this.now.toISOString() });
    });
  }

  // ---------- mercat diari ----------
  async runMarket() {
    const s = await this.state(), m = madrid(this.now);
    if (s.locked) return; // mercat bloquejat fins que es calculen els punts
    // Una vegada al dia, a partir de les 9:00: es tanquen les subhastes vençudes i ix el mercat nou.
    if (m.hour < CFG.market.openHour || s.market === m.date) return;
    // Només una execució per dia, encara que arriben alhora la Cloud Function i GitHub Actions
    if (!(await this.db.once('g_state/marketlock', 'date', m.date))) return;
    const nowIso = madridIso(this.now);
    const leagues = await this.db.list('g_leagues');
    const P = await this.prices();
    for (const L of leagues) {
      for (const li of await this.db.list(`g_leagues/${L.id}/listings`, (x) => x.closes <= nowIso, ['status', '==', 'open'])) await this.resolve(L, li, P);
    }
    this.dirty = true;
    for (const L of leagues) {
      const taken = new Set(); for (const mm of await this.db.list(`g_leagues/${L.id}/members`)) Object.keys(mm.squad).forEach((t) => taken.add(t));
      const open = new Set((await this.db.list(`g_leagues/${L.id}/listings`, () => true, ['status', '==', 'open'])).map((x) => x.team));
      const cats = Object.keys(MODES[L.mode].cats);
      const free = Object.keys(this.teams).filter((id) => cats.includes(this.teams[id].cat) && !this.teams[id].retired && !taken.has(id) && !open.has(id));
      const R = rngFrom(L.id + m.date), [lo, hi] = CFG.market.dailyListings, n = lo + Math.floor(R() * (hi - lo + 1));
      const pick = new Set(); while (pick.size < Math.min(n, free.length)) pick.add(free[Math.floor(R() * free.length)]);
      await this.db.batch(async (b) => {
        for (const t of pick) { const cl = nextMarketClose(this.now); await b.set(`g_leagues/${L.id}/listings/${m.date}_${t}`, { team: t, min: P[t].price, opens: nowIso, closes: cl, closesAt: madridToDate(cl), status: 'open' }); }
      });
    }
    // Ofertes noves de la lliga per als equips en venda
    for (const L of leagues) for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
      let ch = false;
      for (const [t, own] of Object.entries(mem.squad)) if (own.sale && own.sale.day !== m.date && P[t]) { own.sale = { ...own.sale, offer: this.leagueOffer(L.id, t, P), day: m.date }; ch = true; }
      for (const [t, own] of Object.entries(mem.squad)) if (own.sale && own.sale.ask != null && P[t]) {
        const has = (await this.db.list(`g_leagues/${L.id}/listings`, (x) => x.seller === mem.id && x.team === t, ['status', '==', 'open'])).length;
        if (!has) await this.saleListing(L.id, mem, t, own.sale.ask);
      }
      if (ch) await this.db.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
    }
    await this.db.set('g_state/main', { market: m.date }, true);
  }

  async resolve(L, li, P) {
    const lim = li.closes ? madridToDate(li.closes).toISOString() : null;
    const bids = (await this.db.list(`g_leagues/${L.id}/bids`, () => true, ['listing', '==', li.id])).filter((x) => !lim || !x.at || x.at <= lim).sort((a, b) => b.amount - a.amount || (a.at || '').localeCompare(b.at || ''));
    let winner = null;
    for (const bd of bids) {
      if (!(bd.amount >= li.min)) continue;
      const mem = await this.db.get(`g_leagues/${L.id}/members/${bd.uid}`);
      // es pot quedar en negatiu com a molt el 20 % del valor de la plantilla (endeutament permés)
      const sqVal = mem ? Object.keys(mem.squad || {}).reduce((a, t) => a + (P[t]?.price || 0), 0) : 0;
      if (li.seller && bd.uid === li.seller) continue;
      const ow = await this.ownerOf(L.id, li.team);
      if (!mem || mem.cash - bd.amount < -0.2 * sqVal - 1e-9 || !this.slotFree(L.mode, mem, li.team) || (li.seller ? ow !== li.seller : ow)) continue;
      winner = { bd, mem }; break;
    }
    await this.db.batch(async (b) => {
      if (winner) {
        const { bd, mem } = winner;
        mem.squad[li.team] = { at: this.now.toISOString(), via: 'mercat', paid: bd.amount, clause: bd.amount, prot: this.protFrom() };
        mem.cash = r1(mem.cash - bd.amount);
        await b.set(`g_leagues/${L.id}/members/${bd.uid}`, mem);
        if (li.seller) { // l'equip era d'un altre usuari: cobra ell
          const sel = await this.db.get(`g_leagues/${L.id}/members/${li.seller}`);
          if (sel) { delete sel.squad[li.team]; sel.cash = r1(sel.cash + bd.amount); await b.set(`g_leagues/${L.id}/members/${li.seller}`, sel);
            await b.add(`g_leagues/${L.id}/ledger`, { uid: li.seller, type: 'venda al mercat', team: li.team, amount: bd.amount, other: bd.uid, at: this.now.toISOString() });
            this.note(li.seller, 'subhastes', 'Equip venut al mercat', `${mem.alias || 'Algú'} ha comprat el teu ${this.tname(li.team)} per ${bd.amount} M (${L.name}).`); }
        }
        await b.add(`g_leagues/${L.id}/ledger`, { uid: bd.uid, type: 'compra al mercat', team: li.team, amount: -bd.amount, at: this.now.toISOString() });
        this.setPrice(li.team, { net: (P[li.team].net || 0) + 1 });
      }
      if (bids.length && P[li.team]) this.setPrice(li.team, { bidsN: (P[li.team].bidsN || 0) + bids.length });
      if (winner) this.note(winner.bd.uid, 'subhastes', 'Subhasta guanyada', `Has fitxat el ${this.tname(li.team)} per ${winner.bd.amount} M (${L.name}).`);
      for (const bd of bids) if (!winner || bd.uid !== winner.bd.uid) this.note(bd.uid, 'subhastes', 'Subhasta perduda', `El ${this.tname(li.team)} ${winner ? `se l’ha endut ${winner.mem.alias || 'un altre'} per ${winner.bd.amount} M` : 'no s’ha venut'} (${L.name}).`);
      await b.set(`g_leagues/${L.id}/listings/${li.id}`, { status: winner ? 'venut' : 'desert', winner: winner?.bd.uid || null, price: winner?.bd.amount || null, bids: bids.length }, true);
      for (const bd of bids) await b.del(`g_leagues/${L.id}/bids/${bd.id}`);
    });
  }

  // ---------- jornada: tancament i punts ----------
  async lockRound() {
    const s = await this.state(), w = this.currentWeek();
    if (!w || s.locked || s.scored >= w.id || this.now.toISOString() < w.lock) return;
    const P = await this.prices();
    for (const L of await this.db.list('g_leagues')) {
      for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
        const lu = await this.db.get(`g_leagues/${L.id}/lineups/${mem.id}`);
        const owned = Object.keys(mem.squad);
        let teams = [];
        for (const [cat, q] of Object.entries(MODES[L.mode].cats)) {
          const mine = owned.filter((t) => this.teams[t]?.cat === cat);
          const chosen = (lu?.teams || []).filter((t) => mine.includes(t)).slice(0, q.lineup);
          const prev = (mem.lastLineup || []).filter((t) => mine.includes(t) && !chosen.includes(t));
          const rest = mine.filter((t) => !chosen.includes(t) && !prev.includes(t)).sort((a, b) => P[b].price - P[a].price);
          teams.push(...[...chosen, ...prev, ...rest].slice(0, q.lineup)); // es completa amb l'última alineació i després pels més cars
        }
        const pr = Object.fromEntries(teams.map((t) => [t, P[t]?.price || 0]));
        let pos = lu?.pos && validFormation(lu.pos, teams) ? Object.fromEntries(teams.map((t) => [t, lu.pos[t]])) : null;
        if (!pos && mem.lastPos && validFormation(mem.lastPos, teams)) pos = Object.fromEntries(teams.map((t) => [t, mem.lastPos[t]]));
        if (!pos) pos = defaultPositions(teams, pr);
        const cap = lu?.cap && teams.includes(lu.cap) ? lu.cap : null;
        // Per a puntuar i cobrar cal tindre saldo 0 o positiu i una alineació guardada al tancament (dv 19:00)
        mem.locked = { ...(mem.locked || {}), [w.id]: { teams, pos, cap, negative: mem.cash < 0, noLineup: !lu } };
        mem.lastLineup = teams; mem.lastPos = pos;
        await this.db.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
      }
    }
    await this.db.set('g_state/main', { locked: w.id }, true);
    this.log('alineacions tancades', w.id);
  }

  async scoreRound() {
    const s = await this.state(); if (!s.locked) return;
    const w = (this.data.weeks || []).find((x) => x.id === s.locked);
    // La setmana tancada ja no és una jornada (p. ex. setmana sense partits de cap de setmana): es torna a obrir el mercat sense puntuar
    if (!w) { await this.db.set('g_state/main', { locked: null }, true); this.log('setmana sense jornada, mercat obert', s.locked); return; }
    // Es pot donar per acabada encara que les dades siguen d'abans: diumenge passat i sense partits pendents, o ja és dimarts
    const td = madrid(this.now).date, plus = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
    const done = w.done || (w.to < td && ((w.pending ?? 1) === 0 || plus(w.to, 2) <= td));
    if (!done) return;
    const P = await this.prices();
    for (const L of await this.db.list('g_leagues')) {
      for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
        const lk = mem.locked?.[w.id]; if (!lk || mem.rounds?.[w.id] !== undefined) continue;
        const pts = this.lineupPoints(w, lk), pay = this.payFor(lk, pts);
        mem.rounds = { ...(mem.rounds || {}), [w.id]: pts };
        mem.paid = { ...(mem.paid || {}), [w.id]: pay };
        mem.pts = (mem.pts || 0) + pts;
        mem.cash = r1(mem.cash + pay);
        await this.db.batch(async (b) => {
          await b.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
          await b.add(`g_leagues/${L.id}/ledger`, { uid: mem.id, type: 'prima', amount: pay, pts, week: w.id, why: lk.negative ? 'saldo negatiu al tancament' : lk.noLineup ? 'sense alineació guardada' : '', at: this.now.toISOString() });
        });
      }
    }
    for (const L of await this.db.list('g_leagues')) {
      const ms = (await this.db.list(`g_leagues/${L.id}/members`)).sort((a, b) => (b.pts || 0) - (a.pts || 0));
      ms.forEach((m, i) => { const p = m.rounds?.[w.id]; if (p === undefined) return; this.note(m.id, 'punts', `Jornada: ${p} punts`, `Vas ${i + 1}r de ${ms.length} a ${L.name} amb ${m.pts || 0} punts.`); });
    }
    // Preus de jornada amb tots els partits jugats fins al final d'esta setmana
    const today = madrid(this.now).date;
    for (const [id, t] of Object.entries(this.teams)) {
      if (!P[id]) continue;
      const played = (t.hist || []).filter((x) => x[0] <= w.to).map((x) => x[1]);
      if (!played.length || w.pts[id] === undefined) continue;
      // el preu ja es mou cada dia (demandDaily) amb la forma i la demanda; ací no el tornem a moure
    }
    this.dirty = true;
    await this.db.set('g_state/main', { locked: null, scored: w.id }, true);
    this.log('punts calculats', w.id);
  }

  /** Punts d'una alineació tancada: punts de línia, capità ×2 (si juga) i bonus de bloc. Sense saldo o sense alineació: 0. */
  lineupPoints(w, lk) {
    if (lk.negative || lk.noLineup) return 0;
    const E = CFG.economy, val = (t) => { const x = w.pts[t]; if (!x || x.pend) return 0; return typeof x === 'number' ? x : x[lk.pos?.[t] || 'med'] ?? x.base; };
    let pts = lk.teams.reduce((a, t) => a + val(t), 0);
    const plays = (t) => !!w.pts[t] && !w.pts[t].pend;
    if (lk.cap && plays(lk.cap)) pts += val(lk.cap) * (E.captainMultiplier - 1);
    // Bonus de bloc: 5 equips en una línia i almenys 4 complixen l'objectiu, o 3 davanters i els 3 marquen
    const line = (k) => lk.teams.filter((t) => lk.pos?.[t] === k), ob = (t, f) => plays(t) && w.pts[t].ob?.[f];
    for (const [k, f] of [['def', 'd'], ['med', 'm'], ['del', 'f']]) { const ts = line(k); if (ts.length === 5 && ts.filter((t) => ob(t, f)).length >= 4) { pts += E.blockBonus; break; } }
    const dl = line('del'); if (dl.length === 3 && dl.every((t) => ob(t, 's'))) pts += E.blockBonus;
    return Math.round(pts * 10) / 10;
  }
  payFor(lk, pts) { return lk.negative || lk.noLineup ? 0 : r1(Math.max(0, pts) * CFG.economy.incomePerPoint); }

  /** Quan canvien les dades (actes tardanes o corregides): es tornen a calcular les jornades ja pagades i s'ingressa o descompta la diferència. */
  async adjustRounds() {
    const s = await this.state(); if (!this.data.built || s.adjBuilt === this.data.built) return;
    const why = (this.data.sv || 2) !== (s.sv || 2) ? 'nova puntuació' : 'ajust d’acta';
    const weeks = Object.fromEntries((this.data.weeks || []).map((w) => [w.id, w]));
    for (const L of await this.db.list('g_leagues')) {
      for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
        let ch = false; const notes = [];
        for (const [wid, old] of Object.entries(mem.rounds || {})) {
          const w = weeks[wid], lk = mem.locked?.[wid]; if (!w || !lk) continue;
          const pts = this.lineupPoints(w, lk); if (pts === old) continue;
          const pay = this.payFor(lk, pts), diff = r1(pay - (mem.paid?.[wid] ?? this.payFor(lk, old)));
          mem.rounds[wid] = pts; mem.pts = Math.round(((mem.pts || 0) + pts - old) * 10) / 10;
          mem.paid = { ...(mem.paid || {}), [wid]: pay }; mem.cash = r1(mem.cash + diff); ch = true;
          notes.push({ uid: mem.id, type: why, amount: diff, pts: Math.round((pts - old) * 10) / 10, week: wid, at: this.now.toISOString() });
        }
        if (ch) await this.db.batch(async (b) => { await b.set(`g_leagues/${L.id}/members/${mem.id}`, mem); for (const n of notes) await b.add(`g_leagues/${L.id}/ledger`, n); });
      }
    }
    this.dirty = true;
    await this.db.set('g_state/main', { adjBuilt: this.data.built, sv: this.data.sv || 2 }, true);
  }

  /** Equips retirats de la competició: ixen del joc i es reemborsa el valor a qui el tinga. */
  async retiredTeams() {
    const s = await this.state(); if (!this.data.built || s.retBuilt === this.data.built) return;
    const ret = Object.keys(this.teams).filter((id) => this.teams[id].retired); const P = await this.prices();
    if (ret.length) for (const L of await this.db.list('g_leagues')) {
      for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
        const mine = ret.filter((t) => mem.squad[t]); if (!mine.length) continue;
        let sum = 0; for (const t of mine) { sum += P[t]?.price || 0; delete mem.squad[t]; }
        mem.cash = r1(mem.cash + sum);
        await this.db.batch(async (b) => { await b.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
          for (const t of mine) await b.add(`g_leagues/${L.id}/ledger`, { uid: mem.id, type: 'equip retirat: reemborsament', team: t, amount: r1(P[t]?.price || 0), at: this.now.toISOString() }); });
      }
      for (const li of await this.db.list(`g_leagues/${L.id}/listings`, (x) => ret.includes(x.team), ['status', '==', 'open'])) await this.db.set(`g_leagues/${L.id}/listings/${li.id}`, { status: 'retirat' }, true);
    }
    await this.db.set('g_state/main', { retBuilt: this.data.built }, true);
  }

  /** Reinici de totes les lligues (es mantenen els usuaris). Una sola vegada per versió de normes. */
  async resetLeagues(ver) {
    const s = await this.state(); if (s.reset === ver) return;
    for (const L of await this.db.list('g_leagues')) {
      for (const x of await this.db.list('g_codes', (c) => c.league === L.id)) await this.db.del(`g_codes/${x.id}`);
      for (const sub of ['members', 'listings', 'bids', 'lineups', 'offers', 'ledger', 'priv']) for (const x of await this.db.list(`g_leagues/${L.id}/${sub}`)) await this.db.del(`g_leagues/${L.id}/${sub}/${x.id}`);
      await this.db.del(`g_leagues/${L.id}`);
    }
    this.dirty = true;
    // La jornada en curs ja tancada no compta per a les lligues noves
    const w = this.currentWeek(), skip = w && this.now.toISOString() >= w.lock ? w.id : (s.scored || '');
    await this.db.set('g_state/main', { reset: ver, locked: null, scored: skip }, true);
    this.log('lligues reiniciades', ver);
  }

  // ---------- demanda diària ----------
  async demandDaily() {
    // Cada dia, com als fantasy: el valor de cada equip es mou per la demanda (fitxatges nets i pujes
    // rebudes al mercat) i pels punts dels últims partits comparats amb el que "justifica" el seu preu.
    const s = await this.state(), m = madrid(this.now);
    if (s.demand === m.date || (m.hour === 0 && this.now.getUTCMinutes() < 15)) return; // cada dia a les 00:15, com a LaLiga Fantasy
    const leagues = await this.db.list('g_leagues');
    const active = {}; for (const L of leagues) for (const c of Object.keys(MODES[L.mode].cats)) active[c] = (active[c] || 0) + 1;
    const P = await this.prices(), pc = CFG.pricing;
    const old = Object.fromEntries(Object.entries(P).map(([id, t]) => [id, t.price]));
    for (const [id, t] of Object.entries(P)) {
      const team = this.teams[id];
      // forma: punts dels últims partits jugats (fins avui) contra els punts implícits del preu
      const pts = (team?.hist || []).filter((x) => x[0] <= m.date).map((x) => x[1] + SHIFT).slice(-pc.formWindow);
      const avg = pts.length ? pts.reduce((a, x) => a + x, 0) / pts.length : null;
      const formPct = avg === null ? 0 : Math.max(-0.015, Math.min(0.015, ((avg - t.price / pc.multiplier) * pc.adjustFactor / 7) / t.price));
      // demanda: fitxatges nets + mitja unitat per cada puja rebuda, repartit entre les lligues actives
      const n = active[t.cat] || 0, dem = (t.net || 0) + 0.5 * (t.bidsN || 0);
      const demPct = n ? Math.max(-pc.demandMaxDaily, Math.min(pc.demandMaxDaily, (dem / n) * pc.demandSensitivity)) : 0;
      const pct = Math.max(-0.03, Math.min(0.03, formPct + demPct));
      const price = Math.max(0.5, Math.round(t.price * (1 + pct) * 10) / 10);
      const hist = [...(t.hist || []).filter((x) => x[0] !== m.date), [m.date, price]];
      this.setPrice(id, { price, net: 0, bidsN: 0, hist });
    }
    this.dirty = true;
    await this.clausesFollowMarket(old, P);
    await this.db.set('g_state/main', { demand: m.date }, true);
  }

  // La clàusula seguix el mercat: si el valor de l'equip puja, la clàusula puja el mateix; si baixa, la clàusula es queda on estava.
  // Així pagar la clàusula mai ix més barat que el valor de mercat.
  async fixOldClauses(onlyUid, onlyTeam, onlyIf) {
    const P = await this.prices();
    for (const L of await this.db.list('g_leagues')) {
      const led = await this.db.list(`g_leagues/${L.id}/ledger`, (x) => x.type === 'blindatge');
      for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
        if (onlyUid && mem.id !== onlyUid) continue;
        let ch = false;
        for (const [t, own] of Object.entries(mem.squad || {})) {
          if (own.shield == null || !P[t] || (onlyTeam && t !== onlyTeam) || (onlyIf != null && Math.abs((own.clause ?? own.shield) - onlyIf) > 0.01)) continue;
          const since = own.at || '';
          const inv = led.filter((x) => x.uid === mem.id && x.team === t && (x.at || '') >= since).reduce((a, x) => a + Math.max(0, -(+x.amount || 0)), 0);
          const fair = Math.max(r1((+own.paid || 0) + inv / CFG.economy.shieldCostRate), P[t].price);
          if ((own.clause ?? own.shield) > fair + 0.01) {
            this.log('clàusula corregida', L.id.slice(0, 4), t, own.clause ?? own.shield, '→', fair);
            own.clause = fair; own.shield = fair > (+own.paid || 0) + 0.05 ? fair : null; if (own.shield == null) delete own.shield; ch = true;
          }
        }
        if (ch) await this.db.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
      }
    }
  }

  async clausesFollowMarket(old, P) {
    for (const L of await this.db.list('g_leagues')) for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
      let ch = false;
      for (const [t, own] of Object.entries(mem.squad || {})) {
        if (!P[t]) continue;
        const now = P[t].price, base = own.cv != null ? own.cv : (old[t] ?? now);
        let cl = clauseOfOwn(own, base);
        if (now > base) cl = r1(cl + (now - base));
        if (cl < now) cl = now;
        if (cl !== own.clause || own.cv !== now) { own.clause = cl; own.cv = now; ch = true; }
      }
      if (ch) await this.db.set(`g_leagues/${L.id}/members/${mem.id}`, mem);
    }
  }

  /** Resums en un sol document perquè la web llegisca poc: preus de tots els equips i classificacions generals. */
  async summaries() {
    if (!this.dirty) return;
    const rank = {};
    const owned = {};
    for (const L of await this.db.list('g_leagues')) {
      for (const m of await this.db.list(`g_leagues/${L.id}/members`)) {
        (rank[L.mode] = rank[L.mode] || []).push({ uid: m.id, alias: m.alias, zone: m.zone, fav: m.fav, pts: m.pts || 0, rounds: m.rounds || {}, league: L.name, lid: L.id });
        for (const t of Object.keys(m.squad)) owned[t] = (owned[t] || 0) + 1;
      }
    }
    const leagues = await this.db.list('g_leagues');
    const nL = {}; for (const L of leagues) for (const c of Object.keys(MODES[L.mode].cats)) nL[c] = (nL[c] || 0) + 1;
    const own = Object.fromEntries(Object.entries(owned).map(([t, n]) => [t, Math.round(n / (nL[this.teams[t]?.cat] || 1) * 100)]));
    await this.db.set('g_state/rank', { modes: rank, own, at: this.now.toISOString() });
  }

  async remindLineups() {
    const w = this.currentWeek(); if (!w) return; const s = await this.state();
    const ms = Date.parse(w.lock) - this.now.getTime(); if (ms <= 0 || ms > 2.25 * 3600e3 || s.remind === w.id) return;
    await this.db.set('g_state/main', { remind: w.id }, true);
    for (const L of await this.db.list('g_leagues')) for (const mem of await this.db.list(`g_leagues/${L.id}/members`)) {
      const lu = await this.db.get(`g_leagues/${L.id}/lineups/${mem.id}`);
      if (!lu) this.note(mem.id, 'alineacio', 'Fes l’alineació', `A les 19:00 es tanca l’alineació de ${L.name} i encara no n’has guardat cap.`);
      else if (!lu.at || lu.at.slice(0, 10) < w.from) this.note(mem.id, 'alineacio', 'Revisa l’alineació', `A les 19:00 es tanca l’alineació de ${L.name}. Si no la toques, es repetix la de l’última jornada.`);
    }
  }
  async run() {
    try { await ensureKeys(this.db); } catch (e) {}
    await this.ensureTeams();
    await this.resetLeagues('v3');
    await this.retiredTeams();
    try { await this.migrateCodes(); } catch (e) { this.log('motor', String(e.message || e)); }
    await this.processRequests();
    try { for (const L of await this.db.list('g_leagues')) await this.ensureSaleListings(L.id); } catch (e) { this.log('motor', String(e.message || e)); }
    await this.lockRound();
    await this.scoreRound();
    await this.adjustRounds();
    await this.runMarket();
    await this.demandDaily();
    // Correcció puntual aprovada per l'administradora el 30/12: S.C. Torrevieja 'B' (f297138) d'Angel a la Lliga Nord tenia 100 M de clàusula
    // pel blindatge antic. Es recalcula: pagat + 2 × invertit, mínim el valor de mercat. Només eixe equip i només si encara està a 100 M.
    try { const st = await this.state(); if (st.clFix !== 1) { await this.fixOldClauses('xfFF6Gvfcxcz7GYwSQenHjsGEE62', 'f297138', 100); await this.db.set('g_state/main', { clFix: 1 }, true); } } catch (e) { this.log('motor', String(e.message || e)); }
    // Una sola vegada: cap clàusula per davall del valor de mercat i punt de partida per a seguir el mercat
    try { const st = await this.state(); if (st.cvInit !== 1) { const P = await this.prices(); await this.clausesFollowMarket(Object.fromEntries(Object.entries(P).map(([k, t]) => [k, t.price])), P); await this.db.set('g_state/main', { cvInit: 1 }, true); this.log('clàusules inicialitzades'); } } catch (e) { this.log('motor', String(e.message || e)); }
    await this.remindLineups();
    await this.summaries();
    await this.savePrices();
    await this.flushNotes();
  }
}
