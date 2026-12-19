// Peticions del joc al moment: cada document nou de g_requests es processa en arribar.
// La resta (mercat diari, tancament i puntuació de jornada) continua a GitHub Actions cada 15 min.
// Abans de desplegar, el workflow copia ací game/server, game/lib i d/g.bin.
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { loadGameData } from './game/server/data.js';
import { firestoreDb } from './game/server/db.js';
import { Game } from './game/server/game.js';
let data = null, db = null;
export const peticio = onDocumentCreated({ document: 'g_requests/{id}', region: 'europe-west1', memory: '512MiB', timeoutSeconds: 60, maxInstances: 3 }, async (ev) => {
  data ||= loadGameData(); db ||= await firestoreDb();
  await new Game(db, data, new Date(), (...a) => console.log(...a)).processOne(ev.params.id);
});
