// Dades del joc codificades (d/g.bin): deflate + XOR amb la clau de la web.
import fs from 'node:fs';
import zlib from 'node:zlib';
export function loadGameData() {
  const raw = fs.readFileSync(new URL('../../d/g.bin', import.meta.url));
  const key = Buffer.from('k6uDL3z50IzdxPB9ILt4AoYdAl1Cbfb9auMigO0=', 'base64');
  const b = Buffer.from(raw); for (let i = 0; i < b.length; i++) b[i] ^= key[i % key.length];
  return JSON.parse(zlib.inflateRawSync(b).toString('utf8'));
}
