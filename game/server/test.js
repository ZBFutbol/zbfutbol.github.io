// Prova completa del motor amb una base de dades en memòria i els 48 equips actuals.
import fs from 'node:fs';
import { loadGameData } from './data.js';
import assert from 'node:assert/strict';
import { memoryDb } from './db.js';
import { Game, MODES } from './game.js';
import { scoreTeamMatchV3 } from '../lib/scoring.js';
const data = process.env.ZBGAME ? JSON.parse(fs.readFileSync(process.env.ZBGAME)) : loadGameData();
MODES.tercera.cats.tercera = { squad: 3, lineup: 2 }; // amb 16 equips, plantilles xicotetes per a provar
const db = memoryDb();
const at = (iso) => new Date(iso);
const run = (iso) => new Game(db, data, at(iso)).run();
let seq = 0;
const req = (id, r) => db.set(`g_requests/${id}`, { status: 'pending', at: String(++seq).padStart(6, '0'), ...r });
const last = (id) => db.get(`g_requests/${id}`);

await run('2026-12-07T07:00:00Z');
assert.equal(Object.keys((await db.get('g_state/prices')).teams).length, Object.keys(data.teams).length);
await req('r1', { uid: 'u1', type: 'profile', alias: 'Pepet', zone: 'castello', fav: 'albocasser' });
await req('r2', { uid: 'u2', type: 'profile', alias: 'pépet_', zone: 'valencia' });
await req('r3', { uid: 'u2', type: 'profile', alias: 'Clara', zone: 'valencia' });
await req('r4', { uid: 'u3', type: 'profile', alias: 'Toni', zone: 'alacant' });
await req('r5', { uid: 'u1', type: 'create', mode: 'tercera', name: 'Penya ZB' });
await run('2026-12-07T07:05:00Z');
assert.equal((await last('r2')).status, 'error');
assert.equal((await last('r5')).status, 'done');
const [L] = await db.list('g_leagues');
L.code = (await db.get(`g_leagues/${L.id}/priv/code`)).code;
assert.ok(!('code' in (await db.get(`g_leagues/${L.id}`))), 'el codi no ha d’estar al document públic');
console.log('lliga', L.name, L.code, 'màxim', L.max);
await req('r6', { uid: 'u2', type: 'join', code: L.code });
await req('r7', { uid: 'u3', type: 'join', code: L.code });
await run('2026-12-07T07:10:00Z');
// seguretat: codi equivocat, noms amb codi, ofertes falses
await req('sx1', { uid: 'u3', type: 'join', code: 'ZZZZZZZZ' });
await req('sx2', { uid: 'u4', type: 'profile', alias: '<script>x</script>', zone: 'valencia' });
await req('sx3', { uid: 'u5', type: 'profile', alias: 'Admin', zone: 'valencia' });
await run('2026-12-07T07:11:00Z');
assert.equal((await last('sx1')).status, 'error');
assert.ok(!/[<>]/.test((await db.get('g_profiles/u4'))?.alias || ''), 'nom sense < >');
assert.equal((await last('sx3')).status, 'error');
console.log('seguretat', (await last('sx1')).msg, '|', (await db.get('g_profiles/u4'))?.alias, '|', (await last('sx3')).msg);
const r1x = (x) => Math.round(x * 10) / 10;
const mem = async (u) => db.get(`g_leagues/${L.id}/members/${u}`);
const m1 = await mem('u1'), m2 = await mem('u2');
console.log('plantilla u1', Object.keys(m1.squad), 'efectiu', m1.cash);
// mercat a les 9:00 de Madrid (8:00 UTC a l'hivern)
await run('2026-12-07T08:05:00Z');
let lis = await db.list(`g_leagues/${L.id}/listings`, (x) => x.status === 'open');
console.log('mercat', lis.length, 'equips; tanca', lis[0]?.closes);
assert.ok(lis.length >= 1);
const t = lis[0];
await db.set(`g_leagues/${L.id}/bids/u1_${t.id}`, { uid: 'u1', listing: t.id, amount: t.min + 1, at: '1' });
await db.set(`g_leagues/${L.id}/bids/u2_${t.id}`, { uid: 'u2', listing: t.id, amount: t.min + 3, at: '2' });
await run('2026-12-07T12:00:00Z');
assert.equal((await db.get(`g_leagues/${L.id}/listings/${t.id}`)).status, 'open');
// u2 té la plantilla plena (3): la seua puja no val; guanya u1? també plena → desert. Fem que u1 vena primer.
await req('r8a', { uid: 'u1', type: 'sell', to: 'on', league: L.id, team: Object.keys(m1.squad)[0] });
await req('r8', { uid: 'u1', type: 'sell', to: 'accept', league: L.id, team: Object.keys(m1.squad)[0] });
await run('2026-12-07T13:00:00Z');
assert.equal((await last('r8')).status, 'done');
await run('2026-12-08T08:05:00Z'); // tanca la subhasta d'ahir i obri la d'avui
const res = await db.get(`g_leagues/${L.id}/listings/${t.id}`);
console.log('subhasta', res.status, res.winner, res.price);
assert.equal(res.winner, 'u1');
// clàusula: u3 clausula un equip de u2
const prices = Object.fromEntries(Object.entries((await db.get('g_state/prices')).teams).map(([k, x]) => [k, x.price]));
const target = Object.keys((await mem('u2')).squad).sort((a, b) => prices[a] - prices[b])[0];
console.log('clàusula objectiu', target, prices[target] * 2.5);
await db.set(`g_leagues/${L.id}/members/u3`, { cash: 100 }, true); await db.add(`g_leagues/${L.id}/ledger`, { uid: 'u3', type: 'prova', amount: 50 }); // en la prova, la plantilla és de 3 equips i tots cars
await req('r9a', { uid: 'u3', type: 'sell', to: 'on', league: L.id, team: Object.keys((await mem('u3')).squad)[0] });
await req('r9', { uid: 'u3', type: 'sell', to: 'accept', league: L.id, team: Object.keys((await mem('u3')).squad)[0] });
await req('r10', { uid: 'u3', type: 'clause', league: L.id, team: target });
await req('r11', { uid: 'u2', type: 'clause', league: L.id, team: target });
await run('2026-12-08T09:00:00Z');
console.log('r10', (await last('r10')).msg, '| r11', (await last('r11')).msg);
assert.ok((await mem('u3')).squad[target]);
// blindatge i oferta
const mine = Object.keys((await mem('u1')).squad)[0];
await req('r12', { uid: 'u1', type: 'shield', league: L.id, team: mine, to: 9999 });
await req('r13', { uid: 'u1', type: 'shield', league: L.id, team: mine, pay: 2 });
await db.set(`g_leagues/${L.id}/offers/o1`, { team: mine, from: 'u2', to: 'u1', amount: 5, status: 'open' });
await req('r14a', { uid: 'u2', type: 'sell', to: 'on', league: L.id, team: Object.keys((await mem('u2')).squad)[0] });
await req('r14', { uid: 'u2', type: 'sell', to: 'accept', league: L.id, team: Object.keys((await mem('u2')).squad)[0] });
await req('r15', { uid: 'u1', type: 'offerAccept', league: L.id, offer: 'o1' });
await run('2026-12-08T09:10:00Z');
console.log('r12', (await last('r12')).msg, '| r13', (await last('r13')).msg, '| r15', (await last('r15')).msg);
// venda d'un usuari al mercat: u3 posa un equip en venda, u1 hi puja i se l'endú l'endemà
{ const sq3 = Object.keys((await mem('u3')).squad).filter((x) => x !== target)[0] || Object.keys((await mem('u3')).squad)[0];
  const free1 = 3 - Object.keys((await mem('u1')).squad).length; console.log('u1 lloc lliure', free1);
  await req('rs1', { uid: 'u3', type: 'sell', to: 'on', league: L.id, team: sq3, pay: 7 });
  await run('2026-12-08T10:00:00Z'); console.log('rs1', (await last('rs1')).msg);
  const sl = (await db.list(`g_leagues/${L.id}/listings`, (x) => x.seller === 'u3' && x.status === 'open'))[0];
  assert.ok(sl && sl.min === 7, 'anunci de venda');
  { const c1 = (await mem('u1')).cash; await db.set(`g_leagues/${L.id}/members/u1`, { cash: 200 }, true); await db.add(`g_leagues/${L.id}/ledger`, { uid: 'u1', type: 'prova', amount: 200 - c1 }); }
  if (free1 <= 0) { const m = await mem('u1'); const k = Object.keys(m.squad)[0]; delete m.squad[k]; await db.set(`g_leagues/${L.id}/members/u1`, m); }
  await db.set(`g_leagues/${L.id}/bids/u1_${sl.id}`, { uid: 'u1', listing: sl.id, amount: 8, at: '1' });
  const c3 = (await mem('u3')).cash;
  await run('2026-12-09T08:05:00Z');
  const after = await db.get(`g_leagues/${L.id}/listings/${sl.id}`);
  console.log('venda mercat', after.status, after.winner, 'u3 cobra', r1x((await mem('u3')).cash - c3));
  assert.equal(after.status, 'venut'); assert.ok((await mem('u1')).squad[sq3]); assert.ok(!(await mem('u3')).squad[sq3]); }
// jornada: tancament dissabte i punts quan la setmana està tancada
{ const tm = Object.keys((await mem('u1')).squad); await db.set(`g_leagues/${L.id}/lineups/u1`, { teams: tm, cap: tm[0] }); }
const wk = data.weeks.find((w) => w.id === '2026-12-07');
console.log('setmana', wk.id, 'tancament', wk.lock, 'tancada', wk.done);
wk.done = false;
await run(new Date(Date.parse(wk.lock) + 60000).toISOString());
assert.equal((await db.get('g_state/main')).locked, '2026-12-07');
await req('r16', { uid: 'u1', type: 'sell', league: L.id, team: Object.keys((await mem('u1')).squad)[0] });
await run('2026-12-13T10:00:00Z');
assert.equal((await last('r16')).status, 'error');
wk.done = true;
await run('2026-12-14T10:00:00Z');
const st = await db.get('g_state/main');
console.log('estat', st.locked, st.scored);
for (const u of ['u1', 'u2', 'u3']) { const m = await mem(u); console.log(u, 'punts', m.pts, 'efectiu', m.cash, 'alineació', m.locked['2026-12-07'].teams.length); }
const led = await db.list(`g_leagues/${L.id}/ledger`);
const sum = {}; for (const x of led) sum[x.uid] = Math.round(((sum[x.uid] || 0) + x.amount) * 100) / 100;
for (const u of ['u1', 'u2', 'u3']) assert.equal(sum[u], (await mem(u)).cash, 'el llibre de moviments quadra amb l’efectiu');
console.log('llibre de moviments quadra:', sum);
// acta tardana: canvien els punts d'un equip alineat i es paga la diferència
const lk1 = (await mem('u1')).locked['2026-12-07'], t1 = lk1.teams[0], before = (await mem('u1')).pts;
wk.pts[t1] = { ...wk.pts[t1], base: wk.pts[t1].base + 3, por: wk.pts[t1].por + 3, def: wk.pts[t1].def + 3, med: wk.pts[t1].med + 3, del: wk.pts[t1].del + 3 };
data.built = 'v-test-2';
await run('2026-12-15T10:00:00Z');
const after = (await mem('u1')).pts; console.log('ajust acta: punts', before, '→', after, '(capità:', lk1.cap === t1, ')');
assert.ok(after > before);
const led2 = await db.list(`g_leagues/${L.id}/ledger`); const sum2 = {}; for (const x of led2) sum2[x.uid] = Math.round(((sum2[x.uid] || 0) + x.amount) * 100) / 100;
for (const u of ['u1', 'u2', 'u3']) assert.equal(sum2[u], (await mem(u)).cash, 'quadra després de l’ajust');
await req('pe1', { uid: 'u2', type: 'profileEdit', alias: 'Toni' });
await req('pe2', { uid: 'u1', type: 'profileEdit', alias: 'Pepet Nou', fav: '' });
await run('2027-03-01T07:00:00Z');
assert.equal((await last('pe1')).status, 'error');
assert.equal((await last('pe2')).status, 'done', (await last('pe2')).msg);
assert.equal((await db.get('g_profiles/u1')).alias, 'Pepet Nou');
assert.equal(await db.get('g_aliases/pepet'), null);
assert.equal((await db.get('g_aliases/pepetnou')).uid, 'u1');
assert.equal((await db.get(`g_leagues/${L.id}/members/u1`)).alias, 'Pepet Nou');
await req('pe3', { uid: 'u1', type: 'profileEdit', alias: 'Pepet Tres' });
await req('pe4', { uid: 'u1', type: 'profileEdit', fav: 'albocasser' });
await run('2027-03-10T07:00:00Z');
assert.equal((await last('pe3')).status, 'error');
assert.equal((await last('pe4')).status, 'done');
await req('pe5', { uid: 'u1', type: 'profileEdit', alias: 'Pepet Tres' });
await run('2027-04-02T07:00:00Z');
assert.equal((await last('pe5')).status, 'error');
await req('pe6', { uid: 'u1', type: 'profileEdit', alias: 'Pepet Tres' });
await run('2027-07-02T07:00:00Z');
assert.equal((await last('pe6')).status, 'done', (await last('pe6')).msg);
// la clàusula seguix el mercat quan puja i es queda quan baixa
{
  const g = new Game(db, data, at('2026-12-20T10:00:00Z'));
  const [L0] = await db.list('g_leagues'); const mem = (await db.list(`g_leagues/${L0.id}/members`)).find((m) => Object.keys(m.squad).length);
  const t = Object.keys(mem.squad)[0];
  await db.set(`g_leagues/${L0.id}/members/${mem.id}`, { ...mem, squad: { ...mem.squad, [t]: { ...mem.squad[t], clause: 50, cv: 40 } } });
  await g.clausesFollowMarket({ [t]: 40 }, { [t]: { price: 41 } });
  let c = (await db.get(`g_leagues/${L0.id}/members/${mem.id}`)).squad[t].clause; assert.equal(c, 51, 'puja 1 M');
  await g.clausesFollowMarket({ [t]: 41 }, { [t]: { price: 39 } });
  c = (await db.get(`g_leagues/${L0.id}/members/${mem.id}`)).squad[t].clause; assert.equal(c, 51, 'si baixa es queda');
  await g.clausesFollowMarket({ [t]: 39 }, { [t]: { price: 39.5 } });
  c = (await db.get(`g_leagues/${L0.id}/members/${mem.id}`)).squad[t].clause; assert.equal(c, 51.5, 'torna a pujar des de l’últim valor');
  await g.clausesFollowMarket({ [t]: 39.5 }, { [t]: { price: 60 } });
  c = (await db.get(`g_leagues/${L0.id}/members/${mem.id}`)).squad[t].clause; assert.equal(c, 72, 'puja 20,5');
  console.log('clàusula seguix el mercat', c);
}
// clàusules antigues desproporcionades: es tornen a calcular
{
  const g = new Game(db, data, at('2026-12-20T10:00:00Z'));
  const [L0] = await db.list('g_leagues'); const mem = (await db.list(`g_leagues/${L0.id}/members`)).find((m) => Object.keys(m.squad).length);
  const t = Object.keys(mem.squad)[0]; const P = await g.prices();
  await db.set(`g_leagues/${L0.id}/members/${mem.id}`, { ...mem, squad: { ...mem.squad, [t]: { ...mem.squad[t], paid: 1, clause: 100, shield: 100, at: '2026-12-01' } } });
  await g.fixOldClauses();
  const o = (await db.get(`g_leagues/${L0.id}/members/${mem.id}`)).squad[t];
  assert.ok(o.clause < 100 && o.clause >= P[t].price - 0.01, 'clàusula corregida');
  console.log('clàusula antiga corregida', o.clause);
}
// eixir d'una lliga: la lliga continua amb els altres i s'esborra quan es queda buida
{
  await req('lv0', { uid: 'u9', type: 'profile', alias: 'Provalv', zone: 'valencia' });
  await req('lv1', { uid: 'u9', type: 'create', name: 'Lliga eixida', mode: 'tercera' });
  await run('2026-12-21T10:00:00Z');
  const LL = (await db.list('g_leagues')).find((l) => l.name === 'Lliga eixida');
  const code = (await db.get(`g_leagues/${LL.id}/priv/code`)).code;
  await req('lv2', { uid: 'u8', type: 'profile', alias: 'Provalv2', zone: 'valencia' });
  await req('lv3', { uid: 'u8', type: 'join', code });
  await run('2026-12-21T10:01:00Z');
  await req('lv4', { uid: 'u9', type: 'leave', league: LL.id });
  await run('2026-12-21T10:02:00Z');
  let L2 = await db.get(`g_leagues/${LL.id}`);
  assert.deepEqual(L2.members, ['u8']); assert.equal(L2.owner, 'u8'); assert.ok(!(await db.get(`g_leagues/${LL.id}/members/u9`)));
  await req('lv5', { uid: 'u9', type: 'join', code });
  await run('2026-12-21T10:03:00Z');
  assert.equal((await last('lv5')).status, 'error');
  await req('lv6', { uid: 'u8', type: 'leave', league: LL.id });
  await run('2026-12-21T10:04:00Z');
  assert.ok(!(await db.get(`g_leagues/${LL.id}`)), 'lliga buida esborrada'); assert.ok(!(await db.get(`g_codes/${code}`)));
  console.log('eixir de lliga', (await last('lv4')).msg, '|', (await last('lv6')).msg);
}
// canviar el nom de la lliga: només qui l'ha creada, una vegada, sense insults
{
  const [L0] = await db.list('g_leagues'); const own = L0.owner;
  await req('rn1', { uid: own, type: 'rename', league: L0.id, name: 'Lliga de put4s' });
  await req('rn2', { uid: own, type: 'rename', league: L0.id, name: 'Lliga dels Campions' });
  await req('rn3', { uid: own, type: 'rename', league: L0.id, name: 'Una altra' });
  await run('2026-12-21T11:00:00Z');
  assert.equal((await last('rn1')).status, 'error'); assert.equal((await last('rn2')).status, 'done'); assert.equal((await last('rn3')).status, 'error');
  assert.equal((await db.get(`g_leagues/${L0.id}`)).name, 'Lliga dels Campions');
  console.log('canvi de nom', (await last('rn1')).msg, '|', (await last('rn2')).msg, '|', (await last('rn3')).msg);
}
// esborrar el compte: ix de les lligues i no queda cap dada
{
  await req('da0', { uid: 'u7', type: 'profile', alias: 'Esborrable', zone: 'valencia' });
  await run('2026-12-21T12:00:00Z');
  const [L0] = await db.list('g_leagues'); const code = (await db.get(`g_leagues/${L0.id}/priv/code`)).code;
  await req('da1', { uid: 'u7', type: 'join', code });
  await run('2026-12-21T12:01:00Z');
  assert.ok((await db.get(`g_leagues/${L0.id}`)).members.includes('u7'));
  await req('da2', { uid: 'u7', type: 'deleteAccount' });
  await run('2026-12-21T12:01:30Z');
  assert.equal((await last('da2')).status, 'error');
  await req('da3', { uid: 'u7', type: 'deleteAccount', confirm: 'ESBORRAR' });
  await run('2026-12-21T12:02:00Z');
  assert.ok(!(await db.get('g_profiles/u7')) && !(await db.get('g_aliases/esborrabie')) && !(await db.get(`g_leagues/${L0.id}/members/u7`)));
  assert.ok(!(await db.get(`g_leagues/${L0.id}`)).members.includes('u7')); assert.ok(db.deleted.includes('u7'));
  console.log('compte esborrat', (await last('da3')).msg);
}
{ // Puntuació v3: exemples reals i límit de 20
  const X = (o) => ({ c1: 0, c2: 0, ch1: 0, pc: 0, y1: 0, f1: 0, f2: 0, mf: 0, mc: 0, h2f: 0, h2c: 0, fg: 0, cb: 0, bl: 0, ns: 0, sg: 0, rot: 3, ...o });
  const perfect = scoreTeamMatchV3({ home: false, gf: 3, ga: 0, y: 0, r: 0, rank: 16, oppRank: 1, n: 16, x: X({ f1: 1, f2: 1, sg: 1, ns: 3, fg: 1, mf: 1, h2f: 2, rot: 0 }) });
  for (const k of ['por', 'def', 'med', 'del']) assert.ok(perfect[k] <= 20, k);
  assert.equal(perfect.del, 20); assert.equal(perfect.base, 10);
  const neutral = scoreTeamMatchV3({ home: true, gf: 1, ga: 1, y: 2, r: 0, rank: null, oppRank: 3, n: 16, x: null });
  assert.equal(neutral.base, 1); // primeres jornades: sense comparar posicions
  const leak = scoreTeamMatchV3({ home: true, gf: 0, ga: 3, y: 5, r: 1, rank: 2, oppRank: 15, n: 16, x: X({ c1: 1, c2: 1, ch1: 2, pc: 1 }) });
  assert.equal(leak.base, -6); assert.equal(leak.por, -6 - 4 - 2 - 2 - 3);
  const worst = scoreTeamMatchV3({ home: true, gf: 0, ga: 6, y: 8, r: 3, rank: 1, oppRank: 16, n: 16, x: X({ c1: 1, c2: 1, ch1: 3, pc: 2, rot: 7, bl: 1 }) });
  for (const k of ['por', 'def', 'med', 'del']) assert.ok(worst[k] >= -20, k);
  console.log('puntuació v3', perfect.del, neutral.base, leak.por);
}
console.log('TOT OK');
