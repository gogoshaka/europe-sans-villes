// Décode toutes les tuiles avec le code de la page et compare aux données de départ (à lancer après pack.py)
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { TH, TW } from '../src/config.js';
import { Field, TILE } from '../src/data.js';

const at = (f) => new URL(f, import.meta.url);
const tile = (n) => new Uint8Array(inflateSync(readFileSync(at(`../tiles/${n}.bin`))));
const npy = (n, Type) => {
  const b = readFileSync(at(`work/${n}.npy`)),
    o = 10 + b.readUInt16LE(8);
  return new Type(b.buffer.slice(b.byteOffset + o, b.byteOffset + b.length));
};
const H = npy('check_h', Int16Array),
  C = npy('check_c', Uint8Array),
  W = npy('check_w', Uint8Array);

const t0 = performance.now(),
  field = new Field(tile('overview'));
console.log(`aperçu décodé en ${Math.round(performance.now() - t0)} ms`);
let cells = 0,
  bad = 0,
  ms = 0;
for (let y = 0; y < Math.ceil(TH / 512); y++) for (let x = 0; x < TW / 512; x++) field.add1(x, y, tile(`1/${x}-${y}`));
for (let y = 0; y < Math.ceil(TH / 256); y++)
  for (let x = 0; x < TW / 256; x++) {
    const b = tile(`0/${x}-${y}`),
      t = performance.now(),
      r = field.add0(x, y, b);
    ms += performance.now() - t;
    for (let j = 0, i = 0; j < r.n; j++)
      for (let k = 0; k < TILE; k++, i++, cells++) {
        const o = (y * TILE + j) * TW + x * TILE + k,
          h = (C[o] & 15) === 0 ? Math.min(H[o], -4) : H[o];
        if (r.h[i] !== h || r.c[i] !== C[o] || Math.round(((r.w[i] - 128) * 7) / 127) + 7 !== W[o]) bad++;
      }
  }
console.log(`${cells} mailles comparées, ${bad} différentes, ${(ms / 864).toFixed(1)} ms par tuile`);
process.exitCode = bad || cells !== TW * TH ? 1 : 0;
