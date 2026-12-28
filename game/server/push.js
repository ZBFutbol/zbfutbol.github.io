// Avisos al mòbil (Web Push estàndard). Les claus VAPID es creen la primera vegada i es guarden a Firestore:
// la pública a g_state/push (la llig la web) i la privada a g_secret/vapid (ningú de fora la pot llegir).
// Cada usuari guarda les seues subscripcions i preferències a g_push/{uid}: { subs: [..], prefs: { ofertes, clausules, subhastes, alineacio, punts } }.
let wp = null, ready = null;
async function setup(db) {
  if (ready) return ready;
  ready = (async () => {
    try { wp = (await import('web-push')).default; } catch (e) { return false; }
    let k = await db.get('g_secret/vapid');
    if (!k || !k.pub) { const v = wp.generateVAPIDKeys(); k = { pub: v.publicKey, priv: v.privateKey }; await db.set('g_secret/vapid', k); }
    const st = await db.get('g_state/push'); if (!st || st.pub !== k.pub) await db.set('g_state/push', { pub: k.pub }, true);
    wp.setVapidDetails('https://zbfutbol.github.io', k.pub, k.priv);
    return true;
  })();
  return ready;
}
export async function ensureKeys(db) { return setup(db); }
/** notes: [{ uid, kind, title, body, url, tag }] */
export async function sendAll(db, notes, log = () => {}) {
  if (!notes.length || !(await setup(db))) return;
  const byUid = {};
  for (const n of notes) (byUid[n.uid] ||= []).push(n);
  for (const [uid, list] of Object.entries(byUid)) {
    const doc = await db.get(`g_push/${uid}`); if (!doc || !doc.subs?.length) continue;
    const prefs = doc.prefs || {}, dead = new Set();
    for (const n of list) {
      if (prefs[n.kind] === false) continue;
      const payload = JSON.stringify({ title: n.title, body: n.body, url: n.url || '/joc', tag: n.tag || n.kind });
      for (const s of doc.subs) {
        try { await wp.sendNotification(s, payload, { TTL: 86400 }); }
        catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.add(s.endpoint); else log('push', e.statusCode || e.message); }
      }
    }
    if (dead.size) await db.set(`g_push/${uid}`, { subs: doc.subs.filter((s) => !dead.has(s.endpoint)) }, true);
  }
}
