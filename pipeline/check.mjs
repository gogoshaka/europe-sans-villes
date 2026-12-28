// Décode toutes les tuiles avec le code de la page et compare aux données de départ (à lancer après detail.py)
import { readFileSync } from 'node:fs';
import { crc32, inflateSync } from 'node:zlib';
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

// détail plus fin que 622 m : chaque tuile après celle qui la contient
const sums = JSON.parse(readFileSync(at('work/check_detail.json'))),
  dirs = ['311m', '156m', '78m', '39m'],
  bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
let wrong = 0,
  seen = 0;
const visit = (l, x, y) => {
  const name = `${dirs[-l - 1]}/${x}-${y}`,
    here = name in sums;
  if (here !== field.exists(l, x, y)) wrong++;
  if (!here) return;
  const { h, c } = field.addFine(l, x, y, tile(name));
  if (crc32(c, crc32(bytes(h))) !== sums[name]) wrong++;
  seen++;
  if (l > -4) for (let k = 0; k < 4; k++) visit(l - 1, 2 * x + (k & 1), 2 * y + (k >> 1));
  field.fine.delete(`${l}/${x}-${y}`);
};
for (let y = 0; y < 54; y++) for (let x = 0; x < 64; x++) visit(-1, x, y);
console.log(`${seen} tuiles fines comparées sur ${Object.keys(sums).length}, ${wrong} différentes`);
process.exitCode = bad || cells !== TW * TH || wrong || seen !== Object.keys(sums).length ? 1 : 0;
