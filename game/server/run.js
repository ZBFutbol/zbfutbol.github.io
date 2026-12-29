// Entrada de GitHub Actions: una passada del motor del joc contra Firestore.
import fs from 'node:fs';
import { loadGameData } from './data.js';
import { firestoreDb } from './db.js';
import { Game } from './game.js';
if (!process.env.FIREBASE_SA) { console.log('Falta el secret FIREBASE_SA: no es fa res.'); process.exit(0); }
const data = loadGameData();
const db = await firestoreDb();
await new Game(db, data, new Date(), (...a) => console.log(...a)).run();
console.log('fet', new Date().toISOString());
// 2026-12-18
