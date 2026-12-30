// Peticions del joc al moment: cada document nou de g_requests es processa en arribar.
// Cada petició fa també la feina pendent de l'hora (tancar subhastes, alineacions); la resta continua a GitHub Actions.
// Abans de desplegar, el workflow copia ací game/server, game/lib i d/g.bin.
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { loadGameData } from './game/server/data.js';
import { firestoreDb } from './game/server/db.js';
import { Game } from './game/server/game.js';
import { sendAll } from './game/server/push.js';
let data = null, db = null;
export const peticio = onDocumentCreated({ document: 'g_requests/{id}', region: 'europe-west1', memory: '512MiB', timeoutSeconds: 120, maxInstances: 3 }, async (ev) => {
  data ||= loadGameData(); db ||= await firestoreDb();
  await new Game(db, data, new Date(), (...a) => console.log(...a)).processOne(ev.params.id);
});

// Motor sencer a l'hora exacta del mercat (9:00) i del tancament d'alineacions (dv 19:00)
const motor = async () => { data ||= loadGameData(); db ||= await firestoreDb(); await new Game(db, data, new Date(), (...a) => console.log(...a)).run(); };
const opt = { timeZone: 'Europe/Madrid', region: 'europe-west1', memory: '1GiB', timeoutSeconds: 540, retryCount: 2 };
export const mercat = onSchedule({ ...opt, schedule: '0 9 * * *' }, motor);
export const valors = onSchedule({ ...opt, schedule: '15 0 * * *' }, motor);
export const tancament = onSchedule({ ...opt, schedule: '0 19 * * 5' }, motor);
// permisos de Scheduler i regles afegits 2026-12-23

// Avís al moment quan algú rep una oferta
export const novaOferta = onDocumentCreated({ document: 'g_leagues/{L}/offers/{id}', region: 'europe-west1', memory: '256MiB' }, async (ev) => {
  const o = ev.data?.data(); if (!o || !o.to || o.to === o.from) return;
  db ||= await firestoreDb(); data ||= loadGameData();
  const [from, L, to] = [await db.get(`g_leagues/${ev.params.L}/members/${o.from}`), await db.get(`g_leagues/${ev.params.L}`), await db.get(`g_leagues/${ev.params.L}/members/${o.to}`)];
  // Només s'avisa d'ofertes reals: equip que existeix, que és de qui rep l'oferta, i import raonable
  if (!from || !to || !data.teams?.[o.team] || !to.squad?.[o.team] || !(o.amount > 0 && o.amount <= 1000)) return;
  { const day = new Date().toISOString().slice(0, 10), rp = `g_rate/${String(o.from).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)}`, d = (await db.get(rp)) || {};
    const n = d.offer === day ? (d.offerN || 0) + 1 : 1; await db.set(rp, { offer: day, offerN: n }, true); if (n > 20) return; }
  const t = data.teams[o.team].name;
  await sendAll(db, [{ uid: o.to, kind: 'ofertes', title: 'Nova oferta', body: `${from?.alias || 'Algú'} t’ofereix ${o.amount} M pel ${t}${L?.name ? ` (${L.name})` : ''}.` }], console.log);
});
