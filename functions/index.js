// Peticions del joc al moment: cada document nou de g_requests es processa en arribar.
// Cada petició fa també la feina pendent de l'hora (tancar subhastes, alineacions); la resta continua a GitHub Actions.
// Abans de desplegar, el workflow copia ací game/server, game/lib i d/g.bin.
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { loadGameData } from './game/server/data.js';
import { firestoreDb } from './game/server/db.js';
import { Game } from './game/server/game.js';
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
