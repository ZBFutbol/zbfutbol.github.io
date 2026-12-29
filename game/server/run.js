// Entrada de GitHub Actions: una passada del motor del joc contra Firestore.
import fs from 'node:fs';
import { loadGameData } from './data.js';
import { firestoreDb } from './db.js';
import { Game } from './game.js';
if (!process.env.FIREBASE_SA) { console.log('Falta el secret FIREBASE_SA: no es fa res.'); process.exit(0); }
const data = loadGameData();
const db = await firestoreDb();
await new Game(db, data, new Date(), (...a) => console.log(...a)).run();
// diagnòstic temporal (sense dades personals): equips en venda i anuncis per lliga
for (const L of await db.list('g_leagues')) {
  const mem = await db.list(`g_leagues/${L.id}/members`), lis = await db.list(`g_leagues/${L.id}/listings`, () => true, ['status', '==', 'open']);
  console.log('diag lliga', L.id.slice(0, 3), 'membres', mem.length, 'en venda', mem.map((m) => Object.values(m.squad || {}).filter((o) => o.sale).length).join('/'), 'de', mem.map((m) => Object.keys(m.squad || {}).length).join('/'), '| anuncis oberts', lis.length, 'de venedors', lis.filter((x) => x.seller).length);
}
console.log('fet', new Date().toISOString());
// 2026-12-18
