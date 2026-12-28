// Tuiles plus fines que la carte générale. Chaque tuile reçue occupe une couche de textures en tableau : relief (H),
// pente et lumière (N), couleur et eau (A), milieux (C). La table P donne, par niveau, la couche
// et l'opacité de la tuile qui couvre chaque emplacement de la carte.
import * as T from 'three';
import * as G from './glsl.js';
import { SX, SZ, TEX } from './config.js';
import { FINE, toHalf } from './data.js';

const NONE = 255,
  FADE = 400, // apparition d'une tuile, en ms
  MAXSEG = 4096,
  SIDE = 256 * TEX; // côté d'une tuile de niveau 0

// moyenne par groupe de 2 × 2 mailles
function halve(a, n) {
  const m = n / 2,
    out = new Int16Array(m * m);
  for (let j = 0, i = 0; j < m; j++)
    for (let k = 0; k < m; k++, i++) {
      const q = 2 * (j * n + k);
      out[i] = (a[q] + a[q + 1] + a[q + n] + a[q + n + 1] + 2) >> 2;
    }
  return out;
}

export class Fine {
  constructor(engine, count) {
    const r = engine.r,
      anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy()),
      nearest = { magFilter: T.NearestFilter, minFilter: T.NearestFilter },
      rt = (format, o) => {
        const t = new T.WebGLArrayRenderTarget(FINE, FINE, count, {
          format,
          type: T.UnsignedByteType,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: T.LinearMipmapLinearFilter,
          magFilter: T.LinearFilter,
          ...o,
        });
        r.initRenderTarget(t);
        t.texture.generateMipmaps = false; // refaits à la demande, une seule fois pour toutes les tuiles arrivées ensemble
        return t;
      };
    this.e = engine;
    this.H = rt(T.RedFormat, { type: T.HalfFloatType });
    this.N = rt(T.RGBAFormat, { anisotropy });
    this.A = rt(T.RGBAFormat, { anisotropy });
    this.C = rt(T.RedIntegerFormat, { ...nearest, internalFormat: 'R8UI', generateMipmaps: false });
    // une table par niveau : 39 m, puis de deux en deux jusqu'à 311 m
    const tables = [0, 1, 2, 3].map((k) => {
      const width = 512 >> k,
        height = 432 >> k;
      return { width, height, data: new Uint8Array(2 * width * height).fill(NONE) };
    });
    this.P = Object.assign(new T.DataTexture(tables[0].data, 512, 432, T.RGIntegerFormat, T.UnsignedByteType), {
      minFilter: T.NearestMipmapNearestFilter,
      internalFormat: 'RG8UI',
      mipmaps: tables,
      needsUpdate: true,
    });
    r.initTexture(this.P);
    // altitudes exactes de la tuile en cours de calcul : les demi-flottants de H n'ont qu'une précision de 2 m en altitude
    this.tile = Object.assign(new T.DataTexture(new Int16Array(FINE * FINE), FINE, FINE, T.RedIntegerFormat, T.ShortType), {
      ...nearest,
      internalFormat: 'R16I',
    });
    this.slots = new Array(count).fill(null);
    this.map = new Map();
    this.turn = 0;
    this.mipAt = this.last = 0;
    this.stale = []; // tuiles dont la lumière est à refaire
  }

  uniforms() {
    const v = (value) => ({ value });
    return {
      uFH: v(this.H.texture),
      uFN: v(this.N.texture),
      uFA: v(this.A.texture),
      uFC: v(this.C.texture),
      uPage: v(this.P),
      uPeaks: v(1),
    };
  }

  passes() {
    const own = { uTile: { value: this.tile }, uLayer: { value: 0 }, uCell: { value: 1 }, uBox: { value: new T.Vector4() } };
    this.own = own;
    this.pN = this.e.quad(G.FINE_N_FS, own);
    this.pA = this.e.quad(G.FINE_A_FS, own);
    // cours d'eau, tracés dans la couche « eau » (alpha) de la couleur
    const g = new T.InstancedBufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(18), 3));
    this.seg = new T.InstancedInterleavedBuffer(new Float32Array(5 * MAXSEG), 5).setUsage(T.DynamicDrawUsage);
    g.setAttribute('aSeg', new T.InterleavedBufferAttribute(this.seg, 4, 0));
    g.setAttribute('aWide', new T.InterleavedBufferAttribute(this.seg, 1, 4));
    const m = this.e.mat(G.RIVER_VS, G.RIVER_FS, own, {
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: T.CustomBlending,
        blendSrc: T.ZeroFactor,
        blendDst: T.OneFactor,
        blendEquationAlpha: T.MinEquation,
        blendSrcAlpha: T.OneFactor,
        blendDstAlpha: T.OneFactor,
      }),
      x = new T.Mesh(g, m),
      s = new T.Scene();
    x.frustumCulled = false;
    s.add(x);
    this.pR = { s, g };
  }

  put(rt, level, layer, n, format, type, data) {
    const g = this.e.gl,
      s = this.e.r.state;
    s.bindTexture(g.TEXTURE_2D_ARRAY, this.e.raw(rt));
    s.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    s.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    s.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.texSubImage3D(g.TEXTURE_2D_ARRAY, level, 0, 0, layer, n, n, 1, format, type, data);
  }

  page({ l, x, y }, layer, alpha) {
    const g = this.e.gl;
    this.e.r.state.bindTexture(g.TEXTURE_2D, this.e.r.properties.get(this.P).__webglTexture);
    g.texSubImage2D(g.TEXTURE_2D, l + 4, x, y, 1, 1, g.RG_INTEGER, g.UNSIGNED_BYTE, new Uint8Array([layer, alpha]));
  }

  // les tuiles utiles à la vue ne seront pas remplacées
  keep(names) {
    this.turn++;
    for (const n of names) {
      const s = this.map.get(n);
      if (s) s.used = this.turn;
    }
  }

  // une couche libre, sinon celle qui sert le moins
  layer() {
    let k = this.slots.indexOf(null);
    if (k >= 0) return k;
    for (let i = 0; i < this.slots.length; i++) if (k < 0 || this.slots[i].used < this.slots[k].used) k = i;
    const s = this.slots[k];
    this.page(s, NONE, 0);
    this.map.delete(s.name);
    this.e.field.fine.delete(s.name);
    this.onDrop?.(s.file);
    this.slots[k] = null;
    return k;
  }

  add({ name: file, l, x, y }, bytes) {
    const g = this.e.gl,
      layer = this.layer(),
      { h, c, rivers } = this.e.field.addFine(l, x, y, bytes),
      name = `${l}/${x}-${y}`,
      s = { name, file, l, x, y, layer, h, rivers, used: this.turn, t0: 0 };
    for (let k = 0, a = h, n = FINE; k < 3; k++, a = halve(a, n), n /= 2) this.put(this.H, k, layer, n, g.RED, g.HALF_FLOAT, toHalf(a));
    this.put(this.C, 0, layer, FINE, g.RED_INTEGER, g.UNSIGNED_BYTE, c);
    this.slots[layer] = s;
    this.map.set(name, s);
    this.page(s, layer, 0);
    this.load(s);
    this.paint(s);
    this.render(this.pN, this.N, layer);
    this.mipAt ||= performance.now() + 120;
  }
  // couleurs, puis cours d'eau
  paint(s) {
    this.render(this.pA, this.A, s.layer);
    const n = 256 * 2 ** s.l, // côté de la tuile et position de son coin, en mailles de 622 m
      x = s.x * n,
      y = s.y * n,
      e = 4 * 2 ** s.l + 1,
      { rivers: r, l } = s,
      a = this.seg.array;
    let k = 0;
    if (this.e.u.uShow.value)
      for (let i = 0; i < r.length && k < MAXSEG; i += 5)
        if (
          Math.max(r[i], r[i + 2]) > x - e &&
          Math.min(r[i], r[i + 2]) < x + n + e &&
          Math.max(r[i + 1], r[i + 3]) > y - e &&
          Math.min(r[i + 1], r[i + 3]) < y + n + e
        ) {
          for (let j = 0; j < 4; j++) a[5 * k + j] = (r[i + j] - (j & 1 ? y : x)) / 2 ** l + 4;
          a[5 * k++ + 4] = Math.max(1.1, r[i + 4] / 2 ** l) / 2;
        }
    if (!k) return;
    this.pR.g.instanceCount = k;
    this.seg.clearUpdateRanges();
    this.seg.addUpdateRange(0, 5 * k);
    this.seg.needsUpdate = true;
    this.render(this.pR, this.A, s.layer);
  }

  load(s) {
    const n = SIDE * 2 ** s.l;
    this.tile.image.data = s.h;
    this.tile.needsUpdate = true;
    this.own.uLayer.value = s.layer;
    this.own.uCell.value = 2 ** Math.max(0, -2 - s.l);
    this.own.uBox.value.set((s.x * n) / SX, (s.y * n) / SZ, n / SX, n / SZ);
  }
  render(p, rt, layer) {
    const { r, dummy } = this.e;
    r.setRenderTarget(rt, layer);
    r.render(p.s, dummy);
    r.setRenderTarget(null);
  }

  // les cours d'eau, ou la direction du soleil, ont changé
  repaint() {
    for (const s of this.map.values()) {
      this.load(s);
      this.paint(s);
    }
    this.mipAt ||= performance.now();
  }
  relight() {
    this.stale = [...this.map.values()].sort((a, b) => b.used - a.used);
  }

  // à chaque image : lumières à refaire, réductions, apparition des nouvelles tuiles ; vrai tant qu'il reste à faire
  tick(now) {
    const g = this.e.gl,
      pace = now - this.last > 30 ? 2 : 8; // moins de calculs par image si l'affichage peine
    this.last = now;
    for (const s of this.stale.splice(0, pace)) {
      if (this.map.get(s.name) !== s) continue;
      this.load(s);
      this.render(this.pN, this.N, s.layer);
      this.mipAt ||= now + 60;
    }
    if (this.mipAt && now >= this.mipAt) {
      this.mipAt = 0;
      for (const t of [this.N, this.A]) {
        this.e.r.state.bindTexture(g.TEXTURE_2D_ARRAY, this.e.raw(t));
        g.generateMipmap(g.TEXTURE_2D_ARRAY);
      }
      for (const s of this.map.values()) s.t0 ||= now;
    }
    let more = this.stale.length || this.mipAt;
    for (const s of this.map.values()) {
      if (!s.t0 || s.shown) continue;
      const a = Math.min(255, (255 * (now - s.t0)) / FADE);
      this.page(s, s.layer, a);
      if (a < 255) more = true;
      else s.shown = true;
    }
    return !!more;
  }
}
