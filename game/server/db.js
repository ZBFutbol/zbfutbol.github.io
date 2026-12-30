// Accés a dades: Firestore real (firebase-admin) o memòria (per a proves). Mateixa interfície.
// Camins amb barres: 'g_leagues/L1/members/uid'.

export function memoryDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  let auto = 0;
  const parent = (p) => p.split('/').slice(0, -1).join('/');
  return {
    store,
    async get(path) { const v = store.get(path); return v ? structuredClone(v) : null; },
    async set(path, data, merge = false) { store.set(path, merge ? { ...(store.get(path) || {}), ...structuredClone(data) } : structuredClone(data)); },
    async add(col, data) { const id = `a${String(++auto).padStart(6, '0')}`; store.set(`${col}/${id}`, structuredClone(data)); return id; },
    async del(path) { store.delete(path); },
    async list(col, filter = () => true, where = null) {
      const out = [];
      for (const [k, v] of store) if (parent(k) === col && filter(v) && (!where || v[where[0]] === where[2])) out.push({ id: k.split('/').pop(), ...structuredClone(v) });
      return out.sort((a, b) => a.id.localeCompare(b.id));
    },
    async batch(fn) { await fn(this); },
    async once(path, key, val) { const v = store.get(path) || {}; if (v[key] === val) return false; store.set(path, { ...v, [key]: val }); return true; },
    deleted: [], async deleteAuthUser(uid) { this.deleted.push(uid); },
    async claim(path) { const v = store.get(path); if (!v || v.status !== 'pending') return null; v.status = 'working'; return { id: path.split('/').pop(), ...structuredClone(v) }; },
  };
}

export async function firestoreDb() {
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const { getApps } = await import('firebase-admin/app');
  if (!getApps().some((x) => x.name === '[DEFAULT]')) initializeApp(process.env.FIREBASE_SA ? { credential: cert(JSON.parse(process.env.FIREBASE_SA)) } : {});
  const fs = getFirestore();
  const wrap = (w) => ({
    async get(path) { const s = await fs.doc(path).get(); return s.exists ? s.data() : null; },
    async set(path, data, merge = false) { w ? w.set(fs.doc(path), data, { merge }) : await fs.doc(path).set(data, { merge }); },
    async add(col, data) { const ref = fs.collection(col).doc(); w ? w.set(ref, data) : await ref.set(data); return ref.id; },
    async del(path) { w ? w.delete(fs.doc(path)) : await fs.doc(path).delete(); },
    async list(col, filter = () => true, where = null) { const q = where ? fs.collection(col).where(...where) : fs.collection(col); const s = await q.get(); return s.docs.map((d) => ({ id: d.id, ...d.data() })).filter(filter); },
  });
  const base = wrap(null);
  return {
    ...base,
    // Reserva una petició (pending -> working) perquè no la processen dos alhora.
    async once(path, key, val) { return fs.runTransaction(async (t) => { const r = fs.doc(path), s = await t.get(r); if (s.exists && s.data()[key] === val) return false; t.set(r, { [key]: val }, { merge: true }); return true; }); },
    async deleteAuthUser(uid) { const { getAuth } = await import('firebase-admin/auth'); try { await getAuth().deleteUser(uid); } catch (e) { if (e.code !== 'auth/user-not-found') throw e; } },
    async claim(path) { return fs.runTransaction(async (t) => { const r = fs.doc(path), s = await t.get(r); if (!s.exists || s.data().status !== 'pending') return null; t.update(r, { status: 'working' }); return { id: s.id, ...s.data() }; }); },
    // Escriptures agrupades: es fan totes o cap (fins a 500 per lot).
    async batch(fn) { const w = fs.batch(); await fn({ ...wrap(w), get: base.get, list: base.list }); await w.commit(); },
  };
}
