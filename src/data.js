import { TW, TH } from './config.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

async function bytes(name) {
  const el = document.getElementById('d-' + name);
  const s = el.textContent;
  el.remove();
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(s);
  const out = new Uint8Array((s.length / 4) * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0));
  for (let i = 0, o = 0; i < s.length; i += 1 << 20) {
    const b = atob(s.slice(i, i + (1 << 20)));
    for (let j = 0; j < b.length; j++) out[o++] = b.charCodeAt(j);
    if (!(i & 0x3ffffff)) await tick();
  }
  return out;
}
export async function layer(name) {
  const st = new Blob([await bytes(name)]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(st).arrayBuffer());
}

const LEVU = [1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384]; // pas en quarts de mètre

function halfTable() {
  // entier signé (1/4 m) → demi-flottant en mètres
  const t = new Uint16Array(65536),
    f = new Float32Array(1),
    u = new Uint32Array(f.buffer);
  for (let i = 0; i < 65536; i++) {
    f[0] = (i - 32768) / 4;
    const b = u[0],
      s = (b >>> 16) & 0x8000,
      e = ((b >>> 23) & 255) - 112,
      m = b & 0x7fffff;
    t[i] = f[0] === 0 ? 0 : e <= 0 ? s : s | ((e << 10) + ((m + 0x1000) >>> 13));
  }
  return t;
}

// Décodage du relief : base 4096 (prédiction MED) puis détail 8192.
function decodeBase(sym, esc, qa) {
  const W = TW / 2,
    H = TH / 2,
    rec = new Int16Array(W * H),
    T = 128,
    bw = W >> 4;
  let n = 0,
    e = 0;
  for (let ty = 0; ty < H; ty += T)
    for (let tx = 0; tx < W; tx += T) {
      const ye = Math.min(ty + T, H),
        xe = Math.min(tx + T, W);
      for (let y = ty; y < ye; y++)
        for (let x = tx; x < xe; x++) {
          const i = y * W + x;
          const a = x > 0 ? rec[i - 1] : y > 0 ? rec[i - W] : 0;
          const b = y > 0 ? rec[i - W] : a;
          const c = x > 0 && y > 0 ? rec[i - W - 1] : b;
          const mx = a > b ? a : b,
            mn = a > b ? b : a;
          const p = c >= mx ? mn : c <= mn ? mx : a + b - c;
          const z = sym[n++],
            r = z === 255 ? esc[e++] : z & 1 ? -((z + 1) >> 1) : z >> 1;
          rec[i] = p + r * LEVU[qa[(y >> 4) * bw + (x >> 4)]];
        }
    }
  return rec;
}

export async function loadAll(progress) {
  const step = async (p, t) => {
    progress(p, t);
    await tick();
  };
  await step(0.02, 'Relief et fonds marins');
  const [hb, he, qa] = await Promise.all(['hbase', 'hesc', 'hqa'].map(layer));
  await step(0.15);
  const base = decodeBase(hb, new Int16Array(he.buffer), qa);
  await step(0.28);
  const [det, qb] = await Promise.all(['hdet', 'hqb'].map(layer));
  await step(0.36);
  const HT = halfTable(),
    h16 = new Uint16Array(TW * TH),
    W = TW / 2,
    H = TH / 2,
    T = 128;
  let n = 0;
  for (let ty = 0; ty < TH; ty += T) {
    const ye = Math.min(ty + T, TH);
    for (let tx = 0; tx < TW; tx += T)
      for (let y = ty; y < ye; y++) {
        const i0 = (y >> 1) * W,
          k = (y >> 1) + (y & 1 ? 1 : -1),
          k0 = (k < 0 ? 0 : k >= H ? H - 1 : k) * W;
        const qr = (y >> 5) * 256,
          o = y * TW;
        for (let x = tx; x < tx + T; x++) {
          const j = x >> 1;
          let l = j + (x & 1 ? 1 : -1);
          if (l < 0) l = 0;
          else if (l >= W) l = W - 1;
          const u = (9 * base[i0 + j] + 3 * base[i0 + l] + 3 * base[k0 + j] + base[k0 + l] + 8) >> 4;
          const z = det[n++],
            q = z & 1 ? -((z + 1) >> 1) : z >> 1;
          h16[o + x] = HT[u + q * LEVU[qb[qr + (x >> 5)]] + 32768];
        }
      }
    if (!(ty & 1023)) await step(0.36 + (0.24 * ty) / TH);
  }
  await step(0.62, 'Forêts, prairies, cultures');
  const [cp, rp] = await Promise.all(['cls', 'riv'].map(layer));
  const cls = new Uint8Array(TW * TH);
  n = 0;
  for (let ty = 0; ty < TH; ty += T)
    for (let tx = 0; tx < TW; tx += T) {
      const ye = Math.min(ty + T, TH);
      for (let y = ty; y < ye; y++)
        for (let x = tx, o = y * TW; x < tx + T; x += 2, n++) {
          const c = cp[n],
            r = rp[n];
          cls[o + x] = (c & 15) | ((r & 15) << 4);
          cls[o + x + 1] = (c >> 4) | (r & 240);
        }
    }
  await step(0.78, 'Côtes, lacs et fleuves');
  const wp = await layer('wat'),
    wat = new Uint8Array(TW * TH),
    WT = new Uint8Array(32);
  for (let i = 0; i < 32; i++) WT[i] = Math.max(0, Math.min(255, Math.round(128 + ((i - 16) * 127) / 15)));
  n = 0;
  for (let ty = 0; ty < TH; ty += T)
    for (let tx = 0; tx < TW; tx += T) {
      const ye = Math.min(ty + T, TH);
      for (let y = ty; y < ye; y++) for (let x = tx, o = y * TW; x < tx + T; x++) wat[o + x] = WT[wp[n++]];
    }
  await step(0.9, 'Mise en lumière');
  const c3 = await layer('clim'),
    clim = new Uint8Array(256 * 215 * 4);
  for (let i = 0; i < 256 * 215; i++) {
    clim[4 * i] = c3[3 * i];
    clim[4 * i + 1] = c3[3 * i + 1];
    clim[4 * i + 2] = c3[3 * i + 2];
    clim[4 * i + 3] = 255;
  }
  return { h16, base, cls, wat, clim };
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
