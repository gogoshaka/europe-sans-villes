// Données de la carte : un aperçu complet, puis des tuiles chargées selon la zone regardée.
// Le format des fichiers est décrit dans pipeline/pack.py.
import { TW, TH, SX, SZ } from './config.js';

export const TILE = 256; // côté d'une tuile, en mailles de son niveau
export const FINE = TILE + 8; // tuile fine, avec 4 mailles de marge
const STEPS = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384]; // quarts de mètre

export const hash = (a, b, c) => {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// --- lecture : par le réseau sur le site, dans la page elle-même pour la version hors ligne
const pack = globalThis.document?.getElementById('pack');
const files = pack && JSON.parse(document.getElementById('files').textContent);
const text = pack?.textContent;
export const offline = !!files;
pack?.remove();

function fromBase64(s) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const b = atob(s),
    out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

export async function read(name, onBytes) {
  let body;
  if (files) body = new Blob([fromBase64(text.substr(...files[name]))]).stream();
  else {
    // l'aperçu est demandé dès l'en-tête de la page (window.first)
    const r = await (onBytes ? window.first : fetch(`tiles/${name}.bin?v=${VERSION}`, { signal: AbortSignal.timeout(30000) }));
    if (!r.ok) throw new Error(`${name} : ${r.status}`);
    body = r.body;
    if (onBytes)
      body = body.pipeThrough(
        new TransformStream({
          transform(chunk, out) {
            onBytes(chunk.length);
            out.enqueue(chunk);
          },
        }),
      );
  }
  return new Uint8Array(await new Response(body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
}

// --- relief
// Agrandit ×2 la zone (x0, y0, w, h) du niveau enfant. src contient les parents à partir de (sx, sy), sw par ligne ;
// W × H est la taille du niveau parent. Mêmes calculs entiers que up() dans pipeline/codec.py.
export function up2(src, sx, sy, sw, W, H, x0, y0, w, h) {
  const out = new Int16Array(w * h),
    a0 = Math.max(0, (x0 >> 1) - 2),
    n = Math.min(W, ((x0 + w - 1) >> 1) + 3) - a0,
    t = new Int32Array(n),
    c = new Int32Array(4 * w),
    col = (v) => Math.min(W - 1, Math.max(0, v)) - a0,
    row = (v) => (Math.min(H - 1, Math.max(0, v)) - sy) * sw + a0 - sx;
  for (let x = 0; x < w; x++) {
    const i = (x0 + x) >> 1,
      s = (x0 + x) & 1 ? 1 : -1;
    c.set([col(i - s), col(i), col(i + s), col(i + 2 * s)], 4 * x);
  }
  for (let y = 0; y < h; y++) {
    const j = (y0 + y) >> 1,
      s = (y0 + y) & 1 ? 1 : -1,
      r0 = row(j - s),
      r1 = row(j),
      r2 = row(j + s),
      r3 = row(j + 2 * s),
      o = y * w;
    for (let k = 0; k < n; k++) t[k] = 14 * src[r1 + k] + 4 * src[r2 + k] - src[r0 + k] - src[r3 + k];
    for (let x = 0, k = 0; x < w; x++, k += 4) out[o + x] = (14 * t[c[k + 1]] + 4 * t[c[k + 2]] - t[c[k]] - t[c[k + 3]] + 128) >> 8;
  }
  return out;
}

// ajoute l'écart stocké ; un pas par bloc de 2^s mailles, bw blocs par ligne
function addResidual(h, z, x0, y0, w, n, steps, s, bw) {
  for (let y = 0, i = 0; y < n; y++) {
    const b = ((y0 + y) >> s) * bw;
    for (let x = 0; x < w; x++, i++) {
      const v = z[i];
      if (v) h[i] += (v & 1 ? -((v + 1) >> 1) : v >> 1) * STEPS[steps[b + ((x0 + x) >> s)]];
    }
  }
}

// milieux d'une grille de 2M × 2N mailles : une sur quatre vient des parents (p, à partir de at, w par ligne),
// les autres de b : 0 et 1 désignent une voisine, sinon 2 + milieu
function refine(c, b, o, p, at, w, M, N) {
  const plane = (M * N) / 2,
    get = (k, i) => (i & 1 ? b[o + k * plane + (i >> 1)] >> 4 : b[o + k * plane + (i >> 1)] & 15);
  for (let j = 0, i = 0; j < N; j++)
    for (let k = 0; k < M; k++, i++) {
      const q = at + j * w + k,
        a = p[q] & 15,
        e = get(0, i),
        s = get(1, i),
        d = get(2, i),
        east = e > 1 ? e - 2 : e && k < M - 1 ? p[q + 1] & 15 : a,
        south = s > 1 ? s - 2 : s && j < N - 1 ? p[q + w] & 15 : a,
        r = 4 * j * M + 2 * k;
      c[r] = a;
      c[r + 1] = east;
      c[r + 2 * M] = south;
      c[r + 2 * M + 1] = d > 1 ? d - 2 : d ? south : east;
    }
}

// altitude en quarts de mètre → demi-flottant en mètres
const HALF = (() => {
  const t = new Uint16Array(65536),
    f = new Float32Array(1),
    u = new Uint32Array(f.buffer);
  for (let i = 0; i < 65536; i++) {
    f[0] = (i - 32768) / 4;
    const s = (u[0] >>> 16) & 0x8000,
      e = ((u[0] >>> 23) & 255) - 112;
    t[i] = e <= 0 ? s : s | ((e << 10) + (((u[0] & 0x7fffff) + 0x1000) >>> 13));
  }
  return t;
})();
export function toHalf(h) {
  const out = new Uint16Array(h.length);
  for (let i = 0; i < h.length; i++) out[i] = HALF[h[i] + 32768];
  return out;
}

const WATER = Uint8Array.from({ length: 16 }, (_, v) => Math.min(255, Math.round(128 + ((v - 7) * 127) / 7))); // lac 1, terre 128, mer 255
const RIVER = Uint8Array.from({ length: 16 }, (_, v) => Math.min(15, Math.round((v * 15) / 7)) << 4);

function bilinear(d, w, h, u, v) {
  u = Math.min(w - 1.001, Math.max(0, u));
  v = Math.min(h - 1.001, Math.max(0, v));
  const i = u | 0,
    j = v | 0,
    a = u - i,
    b = v - j,
    o = j * w + i;
  return (d[o] * (1 - a) + d[o + 1] * a) * (1 - b) + (d[o + w] * (1 - a) + d[o + w + 1] * a) * b;
}

export class Field {
  constructor(b) {
    let o = 0;
    const take = (n) => b.subarray(o, (o += n)),
      two = (n) => {
        const lo = take(n),
          hi = take(n),
          r = new Uint16Array(n);
        for (let i = 0; i < n; i++) r[i] = lo[i] | (hi[i] << 8);
        return r;
      };
    // relief, de 20 km à 2,5 km par maille
    let W = TW >> 5,
      H = TH >> 5,
      h = new Int16Array(two(W * H).buffer);
    for (let i = 0; i < h.length; i++) if (i % W) h[i] += h[i - 1];
    this.steps = [];
    for (const l of [4, 3, 2, 1, 0]) this.steps[l] = take(((TW >> l) >> (l ? 4 : 5)) * Math.ceil((TH >> l) / (l ? 16 : 32)));
    for (const l of [4, 3, 2]) {
      const w = TW >> l,
        n = TH >> l;
      h = up2(h, 0, 0, W, W, H, 0, 0, w, n);
      if (l > 2) addResidual(h, two(w * n), 0, 0, w, n, this.steps[l], 4, w >> 4);
      else {
        const z = new Uint8Array(w * n);
        for (let y = 0; y < n; y += 128) for (let x = 0; x < w; x += 128) for (let j = y; j < Math.min(y + 128, n); j++) z.set(take(128), j * w + x);
        addResidual(h, z, 0, 0, w, n, this.steps[l], 4, w >> 4);
      }
      W = w;
      H = n;
    }
    this.h2 = h;
    // plans de demi-octets : milieu dominant, second milieu, eau, fleuves
    const plane = (set) => {
      for (let y = 0; y < H; y += 128)
        for (let x = 0; x < W; x += 128)
          for (let j = y; j < Math.min(y + 128, H); j++)
            for (let i = j * W + x, e = i + 128; i < e; i += 2) {
              const v = b[o++];
              set(i, v & 15);
              set(i + 1, v >> 4);
            }
    };
    const mix = (this.mix = new Uint8Array(2 * W * H)),
      water = (this.water = new Uint8Array(W * H));
    plane((i, v) => (mix[2 * i] = v));
    plane((i, v) => (mix[2 * i] |= v << 4));
    plane((i, v) => (water[i] = WATER[v]));
    plane((i, v) => (mix[2 * i + 1] = v));
    // teinte régionale, noms, altitudes extrêmes par carré de 64 mailles
    const c = take(256 * 215 * 3);
    this.clim = new Uint8Array(256 * 215 * 4).fill(255);
    for (let i = 0; i < 256 * 215; i++) this.clim.set(c.subarray(3 * i, 3 * i + 3), 4 * i);
    this.names = take(512 * 430);
    const n = (TW / 64) * Math.ceil(TH / 64);
    this.low = Float32Array.from(new Int16Array(two(n).buffer));
    this.high = Float32Array.from(new Int16Array(two(n).buffer));
    // carrés pourvus de tuiles fines, un bit par quart (voir pipeline/pack.py)
    this.there = take(n);
    this.crags = take(2 * n);
    // tuiles reçues
    this.t1 = new Array(16 * 14).fill(null);
    this.t0 = new Array(32 * 27).fill(null);
    this.fine = new Map();
  }

  // cette tuile a-t-elle un fichier ? Niveaux fins : -1 (311 m), -2 (156 m), -3 (78 m), -4 (39 m)
  exists(l, x, y) {
    if (offline) return false; // le fichier hors ligne s'arrête à 622 m
    const w = TW / 64,
      h = Math.ceil(TH / 64),
      p = (i, j) => (i < w && j < h ? this.there[j * w + i] : 0),
      q = (x & 1) + 2 * (y & 1);
    if (l === -1) return !!(p(2 * x, 2 * y) | p(2 * x + 1, 2 * y) | p(2 * x, 2 * y + 1) | p(2 * x + 1, 2 * y + 1));
    if (l === -2) return !!p(x, y);
    if (l === -3) return !!((p(x >> 1, y >> 1) >> (1 + q)) & 1);
    const i = (y >> 1) * 2 * w + (x >> 1);
    return !!((this.crags[i >> 1] >> (4 * (i & 1) + q)) & 1);
  }

  // Tuile de niveau 1 : relief avec deux mailles de marge (h, à partir de ax, ay), milieux et fleuves (c), eau (w)
  add1(x, y, b) {
    const W = TW >> 1,
      H = TH >> 1,
      n = Math.min(TILE, H - y * TILE),
      ax = Math.max(0, x * TILE - 2),
      ay = Math.max(0, y * TILE - 2),
      aw = Math.min(W, (x + 1) * TILE + 2) - ax,
      ah = Math.min(H, (y + 1) * TILE + 2) - ay,
      h = up2(this.h2, 0, 0, W >> 1, W >> 1, H >> 1, ax, ay, aw, ah),
      c = new Uint8Array(TILE * n),
      w = new Uint8Array(TILE * n),
      half = c.length / 2;
    addResidual(h, b, ax, ay, aw, ah, this.steps[1], 4, W >> 4);
    for (let i = 0, o = aw * ah; i < half; i++, o++) {
      const p = b[o],
        q = b[o + half],
        r = b[o + 2 * half];
      c[2 * i] = (p & 15) | RIVER[r & 15];
      c[2 * i + 1] = (p >> 4) | RIVER[r >> 4];
      w[2 * i] = WATER[q & 15];
      w[2 * i + 1] = WATER[q >> 4];
    }
    return (this.t1[y * 16 + x] = { h, ax, ay, aw, ah, c, w, n });
  }

  // Tuile de niveau 0 : complète la tuile de niveau 1 qui la contient
  add0(x, y, b) {
    const p = this.t1[(y >> 1) * 16 + (x >> 1)],
      n = Math.min(TILE, TH - y * TILE),
      h = up2(p.h, p.ax, p.ay, p.aw, TW >> 1, TH >> 1, x * TILE, y * TILE, TILE, n),
      c = new Uint8Array(TILE * n),
      w = new Uint8Array(TILE * n),
      M = TILE / 2,
      N = n / 2,
      plane = (M * N) / 2,
      o = TILE * n;
    addResidual(h, b, x * TILE, y * TILE, TILE, n, this.steps[0], 5, TW >> 5);
    refine(c, b, o, p.c, (y & 1) * M * TILE + (x & 1) * M, TILE, M, N);
    for (let i = 0, a = o + 3 * plane, z = a + 4 * plane; i < c.length; i += 2, a++, z++) {
      w[i] = WATER[b[a] & 15];
      w[i + 1] = WATER[b[a] >> 4];
      c[i] |= RIVER[b[z] & 15];
      c[i + 1] |= RIVER[b[z] >> 4];
    }
    for (let i = 0; i < c.length; i++) if (!(c[i] & 15) && h[i] > -4) h[i] = -4; // la mer reste sous le niveau zéro
    this.t0[y * 32 + x] = c;
    return { h, c, w, n };
  }

  // Tuile fine : relief (h), milieux (c), marge comprise, et cours d'eau. À 311 m elle est autonome, ensuite elle
  // complète celle qui la contient (voir pipeline/detail.py). Sans fichier (b nul), elle ne fait que l'agrandir.
  addFine(l, x, y, b) {
    const S = FINE,
      c = new Uint8Array(S * S);
    let h,
      rivers,
      o = 0;
    const level = (w) => {
      const n = Math.ceil(w / 16);
      addResidual(h, b.subarray(o + n * n), 0, 0, w, w, b.subarray(o, o + n * n), 4, n);
      o += n * n + w * w;
    };
    if (l === -1) {
      const n = (S / 8) ** 2;
      h = new Int16Array(n);
      for (let i = 0; i < n; i++) h[i] = (b[i] | (b[i + n] << 8)) + (i % (S / 8) ? h[i - 1] : 0);
      o = 2 * n;
      for (let w = S / 4; w <= S; w *= 2) {
        h = up2(h, 0, 0, w / 2, w / 2, w / 2, 0, 0, w, w);
        level(w);
      }
      for (let i = 0; i < c.length; i += 2, o++) {
        c[i] = b[o] & 15;
        c[i + 1] = b[o] >> 4;
      }
      // cours d'eau : segments (x0, y0, x1, y1, largeur), en mailles de 622 m
      const v = new DataView(b.buffer, b.byteOffset + o),
        k = v.getUint16(0, true),
        seg = [];
      for (let i = 0, q = 2; i < k; i++) {
        const m = v.getUint8(q),
          w = v.getUint8(q + 1) / 64,
          at = (j) => (j & 1 ? y : x) * 128 + v.getInt16(q + 2 + 2 * j, true) / 64;
        for (let j = 0; j < 2 * m - 2; j += 2) seg.push(at(j), at(j + 1), at(j + 2), at(j + 3), w);
        q += 2 + 4 * m;
      }
      rivers = new Float32Array(seg);
    } else {
      const p = this.fine.get(`${l + 1}/${x >> 1}-${y >> 1}`),
        X = 4 + (x & 1) * TILE,
        Y = 4 + (y & 1) * TILE;
      rivers = p.rivers;
      h = up2(p.h, 0, 0, S, S, S, X, Y, S, S);
      if (b) level(S);
      if (l === -2) refine(c, b, o, p.c, (Y / 2) * S + X / 2, S, S / 2, S / 2);
      else for (let j = 0, i = 0; j < S; j++) for (let k = 0; k < S; k++, i++) c[i] = p.c[((Y + j) >> 1) * S + ((X + k) >> 1)];
    }
    for (let i = 0; i < c.length; i++) if (!c[i] && h[i] > -4) h[i] = -4;
    const t = { h, c, rivers };
    this.fine.set(`${l}/${x}-${y}`, t);
    return t;
  }

  // altitude moyenne de la maille (m), avec le meilleur détail reçu ; fine : tuiles fines comprises
  height(x, z, fine) {
    if (fine)
      for (let l = -4; l < 0; l++) {
        const n = 256 * 2 ** l, // côté d'une tuile, en mailles de 622 m
          a = ((x / SX + 0.5) * TW) / n,
          b = ((z / SZ + 0.5) * TH) / n,
          t = this.fine.get(`${l}/${Math.floor(a)}-${Math.floor(b)}`);
        if (t) return bilinear(t.h, FINE, FINE, (a % 1) * TILE + 3.5, (b % 1) * TILE + 3.5) / 4;
      }
    const u = Math.min(TW - 1, Math.max(0, (x / SX + 0.5) * TW)),
      v = Math.min(TH - 1, Math.max(0, (z / SZ + 0.5) * TH)),
      t = this.t1[(v >> 9) * 16 + (u >> 9)];
    return (
      (t ? bilinear(t.h, t.aw, t.ah, u / 2 - 0.5 - t.ax, v / 2 - 0.5 - t.ay) : bilinear(this.h2, TW >> 2, TH >> 2, u / 4 - 0.5, v / 4 - 0.5)) / 4
    );
  }

  // milieu | fleuve << 4, ou -1 hors de la carte. Sans détail, le second milieu occupe un tiers des mailles,
  // sauf si main demande le milieu dominant.
  classAt(x, z, main) {
    const i = Math.floor((x / SX + 0.5) * TW),
      j = Math.floor((z / SZ + 0.5) * TH);
    if (i < 0 || j < 0 || i >= TW || j >= TH) return -1;
    const a = this.t0[(j >> 8) * 32 + (i >> 8)];
    if (a) return a[(j & 255) * TILE + (i & 255)];
    const t = this.t1[(j >> 9) * 16 + (i >> 9)];
    if (t) return t.c[((j >> 1) & 255) * TILE + ((i >> 1) & 255)];
    const o = 2 * ((j >> 2) * (TW >> 2) + (i >> 2)),
      c = this.mix[o],
      r = this.mix[o + 1];
    return (c > 15 && !main && hash(i, j, 3) < 0.33 ? c >> 4 : c & 15) | (Math.round((r * r) / 15) << 4);
  }
}

// Texture de bruit répétable : R bruit large, G bruit fin, B parcelle (identifiant), A bord de parcelle
export function noiseTexture(S = 1024) {
  let seed = 1234567;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const lat = [8, 16, 32, 64, 128, 256].map((f) => {
    const g = new Float32Array(f * f);
    for (let i = 0; i < g.length; i++) g[i] = rnd();
    return [f, g];
  });
  const val = (o, x, y) => {
    const [f, g] = lat[o],
      u = (x * f) / S,
      v = (y * f) / S,
      i = u | 0,
      j = v | 0;
    let a = u - i,
      b = v - j;
    a = a * a * (3 - 2 * a);
    b = b * b * (3 - 2 * b);
    const i1 = (i + 1) % f,
      j1 = (j + 1) % f;
    return (g[j * f + i] * (1 - a) + g[j * f + i1] * a) * (1 - b) + (g[j1 * f + i] * (1 - a) + g[j1 * f + i1] * a) * b;
  };
  const C = 48,
    cs = S / C,
    site = [];
  for (let i = 0; i < C * C; i++) site.push([rnd(), rnd(), rnd() * Math.PI, 0.65 + rnd() * 0.9, rnd()]);
  const d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4;
      d[o] = 255 * Math.min(1, Math.max(0, (val(0, x, y) * 0.4 + val(1, x, y) * 0.28 + val(2, x, y) * 0.18 + val(3, x, y) * 0.14 - 0.5) * 1.7 + 0.5));
      d[o + 1] = 255 * Math.min(1, Math.max(0, (val(3, x, y) * 0.3 + val(4, x, y) * 0.35 + val(5, x, y) * 0.35 - 0.5) * 1.5 + 0.5));
      const cx = (x / cs) | 0,
        cy = (y / cs) | 0;
      let b1 = 9,
        b2 = 9,
        id = 0;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const s = site[((cy + j + C) % C) * C + ((cx + i + C) % C)];
          const dx = cx + i + s[0] - x / cs,
            dy = cy + j + s[1] - y / cs,
            c = Math.cos(s[2]),
            n = Math.sin(s[2]);
          const q = Math.max(Math.abs(dx * c + dy * n) * s[3], Math.abs(dy * c - dx * n) / s[3]);
          if (q < b1) {
            b2 = b1;
            b1 = q;
            id = s[4];
          } else if (q < b2) b2 = q;
        }
      d[o + 2] = id * 255;
      d[o + 3] = 255 * Math.min(1, (b2 - b1) * 5);
    }
  return d;
}
