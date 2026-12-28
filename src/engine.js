import * as T from 'three';
import { TW, TH, SX, SZ, TEX, PATCH_N, PATCH0, LEVELS, RANGE0, TREE_M } from './config.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as G from './glsl.js';
import { noiseTexture } from './data.js';

const MAXI = 330000,
  TOP = LEVELS - 1;
const hash = (a, b, c) => {
  let h = (a * 374761393 + b * 668265263 + c * 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

export class Engine {
  constructor(canvas, data, opt = {}) {
    const r = (this.r = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }));
    r.outputColorSpace = T.LinearSRGBColorSpace;
    r.autoClear = false;
    r.info.autoReset = false;
    this.maxTex = r.capabilities.maxTextureSize;
    this.data = data;
    this.base = data.base;
    this.cls = data.cls;
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(30, 1, 0.05, 600);
    this.dirty = true;
    this.light = 0;
    this.albDirty = true;
    this.E = 0;
    this.trees = true;
    this.cache = new Map();
    this.selKey = '';
    this.pyramid();
    this.textures(opt.half || this.maxTex < TW);
    this.uniforms();
    this.passes();
    this.meshes();
  }

  // min / max d'altitude par tuile, pour l'élagage
  pyramid() {
    const W = TW / 2,
      H = TH / 2,
      S = PATCH_N / 2;
    this.mm = [];
    let w = Math.ceil(TW / PATCH_N),
      h = Math.ceil(TH / PATCH_N),
      mn = new Float32Array(w * h).fill(1e9),
      mx = new Float32Array(w * h).fill(-1e9);
    for (let y = 0; y < H; y++)
      for (let x = 0, k = ((y / S) | 0) * w; x < W; x++) {
        const v = this.base[y * W + x] / 4,
          i = k + ((x / S) | 0);
        if (v < mn[i]) mn[i] = v;
        if (v > mx[i]) mx[i] = v;
      }
    this.mm.push({ w, h, mn, mx });
    for (let l = 1; l < LEVELS; l++) {
      const p = this.mm[l - 1],
        W2 = Math.ceil(p.w / 2),
        H2 = Math.ceil(p.h / 2),
        a = new Float32Array(W2 * H2).fill(1e9),
        b = new Float32Array(W2 * H2).fill(-1e9);
      for (let y = 0; y < p.h; y++)
        for (let x = 0; x < p.w; x++) {
          const i = (y >> 1) * W2 + (x >> 1),
            j = y * p.w + x;
          a[i] = Math.min(a[i], p.mn[j]);
          b[i] = Math.max(b[i], p.mx[j]);
        }
      this.mm.push({ w: W2, h: H2, mn: a, mx: b });
    }
  }

  textures(half) {
    const { h16, cls, wat, clim } = this.data,
      aniso = Math.min(8, this.r.capabilities.getMaxAnisotropy());
    let w = TW,
      h = TH,
      H = h16,
      C = cls,
      W = wat;
    if (half) {
      w /= 2;
      h /= 2;
      C = new Uint8Array(w * h);
      W = new Uint8Array(w * h);
      H = new Uint16Array(w * h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x,
            j = 2 * y * TW + 2 * x;
          C[i] = cls[j];
          W[i] = (wat[j] + wat[j + 1] + wat[j + TW] + wat[j + TW + 1]) >> 2;
          H[i] = T.DataUtils.toHalfFloat(this.base[i] / 4);
        }
    }
    this.uFull = half ? 2 : 1;
    const tex = (d, fmt, type, o = {}) => {
      const t = new T.DataTexture(d, o.w || w, o.h || h, fmt, type);
      Object.assign(
        t,
        {
          magFilter: T.LinearFilter,
          minFilter: T.LinearMipmapLinearFilter,
          generateMipmaps: true,
          unpackAlignment: 1,
          wrapS: T.ClampToEdgeWrapping,
          wrapT: T.ClampToEdgeWrapping,
        },
        o.p,
      );
      t.needsUpdate = true;
      return t;
    };
    const drop = (t) => {
      t.onUpdate = () => {
        t.image.data = null;
        t.onUpdate = null;
      };
      return t;
    };
    this.tH = drop(tex(H, T.RedFormat, T.HalfFloatType));
    this.data = null;
    this.tW = drop(tex(W, T.RedFormat, T.UnsignedByteType, { p: { anisotropy: aniso } }));
    this.tC = tex(C, T.RedIntegerFormat, T.UnsignedByteType, {
      p: { magFilter: T.NearestFilter, minFilter: T.NearestFilter, generateMipmaps: false, internalFormat: 'R8UI' },
    });
    this.tL = tex(clim, T.RGBAFormat, T.UnsignedByteType, { w: 256, h: 215, p: { generateMipmaps: false, minFilter: T.LinearFilter } });
    this.tN = tex(noiseTexture(1024), T.RGBAFormat, T.UnsignedByteType, {
      w: 1024,
      h: 1024,
      p: { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 4 },
    });
    const rt = (W, H, fmt, p) =>
      new T.WebGLRenderTarget(W, H, {
        format: fmt,
        type: T.UnsignedByteType,
        depthBuffer: false,
        generateMipmaps: true,
        minFilter: T.LinearMipmapLinearFilter,
        magFilter: T.LinearFilter,
        ...p,
      });
    this.rtA = rt(TW / 2, TH / 2, T.RGBAFormat, { anisotropy: aniso });
    const hf = this.r.extensions.has('EXT_color_buffer_float') || this.r.extensions.has('EXT_color_buffer_half_float');
    this.rtL = [8, 2].map((k) => rt(TW / k, TH / k, hf ? T.RGFormat : T.RGBAFormat, { type: hf ? T.HalfFloatType : T.UnsignedByteType }));
  }

  uniforms() {
    const v = (x) => ({ value: x }),
      V = (x, y, z) => v(new T.Vector3(x, y, z));
    this.u = {
      uH: v(this.tH),
      uW: v(this.tW),
      uC: v(this.tC),
      uClim: v(this.tL),
      uNoise: v(this.tN),
      uAlb: v(this.rtA.texture),
      uLight: v(this.rtL[0].texture),
      uLight2: v(this.rtL[1].texture),
      uLm: v(0),
      uE: v(0),
      uEs: v(0),
      uSun: V(0, 1, 0),
      uSunC: V(1.42, 1.25, 1.02),
      uSkyC: V(0.27, 0.35, 0.47),
      uGndC: V(0.17, 0.15, 0.11),
      uFog: V(0.62, 0.69, 0.72),
      uCam: V(0, 0, 0),
      uMask: v(0xffff),
      uDim: v(0),
      uShow: v(1),
      uFull: v(this.uFull),
      uOut: v(0),
      uBase: v(1),
      uBg0: V(0.905, 0.885, 0.845),
      uBg1: V(0.7, 0.675, 0.625),
      uGrow: v(1),
    };
  }

  mat(vs, fs, extra = {}, o = {}) {
    return new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: vs, fragmentShader: fs, uniforms: { ...this.u, ...extra }, ...o });
  }

  passes() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(9), 3));
    const mk = (fs) => {
      const s = new T.Scene(),
        m = new T.Mesh(g, this.mat(G.QUAD_VS, fs, { uFine: { value: 0 } }, { depthTest: false, depthWrite: false }));
      m.frustumCulled = false;
      s.add(m);
      return { s, m };
    };
    this.pA = mk(G.ALBEDO_FS);
    this.pL = mk(G.LIGHT_FS);
    this.dummy = new T.Camera();
  }

  meshes() {
    const add = (g, m, o) => {
      const x = new T.Mesh(g, m);
      x.frustumCulled = false;
      x.renderOrder = o;
      this.scene.add(x);
      return x;
    };
    // terrain : tuile entière et quart de tuile
    this.ter = [PATCH_N, PATCH_N / 2].map((N) => {
      const g = new T.InstancedBufferGeometry(),
        p = new Float32Array((N + 1) ** 2 * 2),
        ix = new Uint16Array(N * N * 6);
      for (let j = 0, k = 0; j <= N; j++)
        for (let i = 0; i <= N; i++) {
          p[k++] = i;
          p[k++] = j;
        }
      for (let j = 0, k = 0; j < N; j++)
        for (let i = 0; i < N; i++) {
          const a = j * (N + 1) + i,
            b = a + N + 1;
          ix.set([a, b, a + 1, a + 1, b, b + 1], k);
          k += 6;
        }
      g.setAttribute('position', new T.BufferAttribute(p, 2));
      g.setIndex(new T.BufferAttribute(ix, 1));
      const n = new T.InstancedBufferAttribute(new Float32Array(4 * 6000), 4).setUsage(T.DynamicDrawUsage);
      g.setAttribute('aNode', n);
      g.boundingSphere = new T.Sphere(new T.Vector3(), 1e4);
      this.terMat ??= this.mat(G.TERRAIN_VS, G.TERRAIN_FS);
      return { g, n, mesh: add(g, this.terMat, 1), c: 0 };
    });
    // arbres
    const conif = this.conifer(),
      broad = this.blob();
    this.tr = [conif, broad].map((b, k) => {
      const g = new T.InstancedBufferGeometry();
      g.setAttribute('position', b.getAttribute('position'));
      g.setAttribute('normal', b.getAttribute('normal'));
      if (b.index) g.setIndex(b.index);
      const n = new T.InstancedBufferAttribute(new Float32Array(4 * MAXI), 4).setUsage(T.DynamicDrawUsage);
      g.setAttribute('aT', n);
      g.instanceCount = 0;
      return { g, n, mesh: add(g, this.mat(G.TREE_VS, G.TREE_FS, { uKind: { value: k } }), 2), c: 0 };
    });
    // sol, socle, mer
    const plane = (seg = 1) => {
      const g = new T.PlaneGeometry(1, 1, seg, seg);
      g.rotateX(-Math.PI / 2);
      return g;
    };
    this.ground = add(plane(), this.mat(G.GROUND_VS, G.GROUND_FS), 0);
    const N = 1500,
      sp = [],
      si = [];
    [
      [-0.5, 0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5, -0.5],
      [0.5, -0.5, -0.5, -0.5],
      [-0.5, -0.5, -0.5, 0.5],
    ].forEach(([x0, z0, x1, z1]) => {
      for (let i = 0; i <= N; i++) {
        const t = i / N,
          x = x0 + (x1 - x0) * t,
          z = z0 + (z1 - z0) * t,
          b = sp.length / 3;
        sp.push(x, 1, z, x, 0, z);
        if (i < N) si.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
      }
    });
    const sg = new T.BufferGeometry();
    sg.setAttribute('position', new T.Float32BufferAttribute(sp, 3));
    sg.setIndex(si);
    add(sg, this.mat(G.SIDE_VS, G.SIDE_FS, { uWater: { value: 0 } }), 1);
    const tp = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 };
    add(sg, this.mat(G.SIDE_VS, G.SIDE_FS, { uWater: { value: 1 } }, tp), 4);
    this.sea = add(plane(), this.mat(G.SEA_VS, G.SEA_FS, {}, tp), 3);
  }

  // conifère : deux cônes emboîtés, 5 pans (15 triangles) ; feuillu : dôme (15 triangles)
  conifer(n = 5) {
    const p = [],
      q = [],
      ix = [],
      ring = (r, y, s, up) => {
        const b = p.length / 3;
        for (let i = 0; i < n; i++) {
          const a = ((i + s) / n) * Math.PI * 2,
            c = Math.cos(a),
            d = Math.sin(a),
            l = Math.hypot(1, up);
          p.push(c * r, y, d * r);
          q.push(c / l, up / l, d / l);
        }
        return b;
      };
    const a = ring(0.012, 1.75, 0, 0.5),
      b = ring(0.31, 0.86, 0, 0.35),
      c = ring(0.17, 0.98, 0.5, 0.4),
      d = ring(0.45, 0.1, 0.5, 0.3);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      ix.push(a + i, b + j, b + i, c + i, c + j, d + i, c + j, d + j, d + i);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(q, 3));
    g.setIndex(ix);
    return g;
  }
  blob() {
    let g = new T.IcosahedronGeometry(0.56, 0);
    g.deleteAttribute('uv');
    g.deleteAttribute('normal');
    g = mergeVertices(g, 1e-3);
    const p = g.getAttribute('position'),
      n = new Float32Array(p.count * 3),
      m = new T.Matrix4().makeRotationFromEuler(new T.Euler(0.0, 0, -Math.atan(0.618)));
    g.applyMatrix4(m);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i),
        l = Math.hypot(x, y, z);
      n.set([x / l, y / l, z / l], i * 3);
      p.setY(i, y * 0.96 + 0.42);
    }
    g.setAttribute('normal', new T.BufferAttribute(n, 3));
    const ix = g.index.array,
      keep = [];
    for (let i = 0; i < ix.length; i += 3)
      if (Math.max(p.getY(ix[i]), p.getY(ix[i + 1]), p.getY(ix[i + 2])) > 0.3) keep.push(ix[i], ix[i + 1], ix[i + 2]);
    g.setIndex(keep);
    return g;
  }

  height(x, z) {
    // altitude réelle (m)
    const W = TW / 2,
      H = TH / 2,
      u = Math.min(W - 1.001, Math.max(0, (x / SX + 0.5) * W - 0.5)),
      v = Math.min(H - 1.001, Math.max(0, (z / SZ + 0.5) * H - 0.5));
    const i = u | 0,
      j = v | 0,
      a = u - i,
      b = v - j,
      o = j * W + i,
      d = this.base;
    return ((d[o] * (1 - a) + d[o + 1] * a) * (1 - b) + (d[o + W] * (1 - a) + d[o + W + 1] * a) * b) / 4;
  }
  classAt(x, z) {
    const i = Math.floor((x / SX + 0.5) * TW),
      j = Math.floor((z / SZ + 0.5) * TH);
    return i < 0 || j < 0 || i >= TW || j >= TH ? -1 : this.cls[j * TW + i];
  }

  // --- sélection des tuiles (niveau de détail continu)
  select() {
    const c = this.cam.position,
      E = this.u.uE.value,
      full = [],
      quart = [],
      fr = (this.fr ??= new T.Frustum()),
      m = (this.m4 ??= new T.Matrix4()),
      box = (this.box ??= new T.Box3());
    fr.setFromProjectionMatrix(m.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    const visit = (l, ix, iz) => {
      const P = this.mm[l];
      if (ix >= P.w || iz >= P.h) return true;
      const s = PATCH0 * (1 << l),
        x = -SX / 2 + ix * s,
        z = -SZ / 2 + iz * s,
        i = iz * P.w + ix;
      box.min.set(x, P.mn[i] * E - 0.02, z);
      box.max.set(Math.min(x + s, SX / 2), P.mx[i] * E + 0.03 * (1 << l), Math.min(z + s, SZ / 2));
      const d = box.distanceToPoint(c);
      if (l < TOP && d > RANGE0 * (1 << l)) return false;
      if (!fr.intersectsBox(box)) return true;
      if (l === 0 || d > RANGE0 * (1 << (l - 1))) {
        full.push(l, ix, iz);
        return true;
      }
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) if (!visit(l - 1, 2 * ix + a, 2 * iz + b)) quart.push(l, ix, iz, a, b);
      return true;
    };
    const P = this.mm[TOP];
    for (let j = 0; j < P.h; j++) for (let i = 0; i < P.w; i++) visit(TOP, i, j);
    const key = full.join() + '|' + quart.join();
    if (key === this.selKey) return;
    this.selKey = key;
    const [A, B] = this.ter;
    let n = 0;
    for (let i = 0; i < full.length; i += 3) {
      const l = full[i],
        s = PATCH0 * (1 << l);
      A.n.array.set([-SX / 2 + full[i + 1] * s, -SZ / 2 + full[i + 2] * s, s / PATCH_N, l], n);
      n += 4;
    }
    A.g.instanceCount = n / 4;
    A.n.needsUpdate = true;
    n = 0;
    for (let i = 0; i < quart.length; i += 5) {
      const l = quart[i],
        s = PATCH0 * (1 << l);
      B.n.array.set([-SX / 2 + (quart[i + 1] + quart[i + 3] / 2) * s, -SZ / 2 + (quart[i + 2] + quart[i + 4] / 2) * s, s / PATCH_N, l], n);
      n += 4;
    }
    B.g.instanceCount = n / 4;
    B.n.needsUpdate = true;
    this.full = full;
    this.quart = quart;
    this.plant();
  }

  // --- arbres : semis déterministe, emboîté d'un niveau à l'autre
  nodeTrees(l, ix, iz) {
    const k = l * 4194304 + iz * 2048 + ix;
    let q = this.cache.get(k);
    if (q) return q;
    const M = TREE_M,
      h = M / 2;
    q = [0, 1, 2, 3].map(() => [[], []]);
    for (let j = 0; j < M; j++)
      for (let i = 0; i < M; i++) {
        let a = ix * M + i,
          b = iz * M + j,
          v = l;
        while (v < TOP && !(a & 1) && !(b & 1)) {
          a >>= 1;
          b >>= 1;
          v++;
        }
        const s = (PATCH0 * (1 << v)) / M,
          x = -SX / 2 + (a + 0.5 + (hash(a, b, v) - 0.5) * 0.95) * s,
          z = -SZ / 2 + (b + 0.5 + (hash(b, a, v + 7) - 0.5) * 0.95) * s;
        const t = this.classAt(x, z);
        if (t < 0) continue;
        const c = t & 15;
        if (c < 1 || c > 6 || t >> 4 > 5) continue;
        const e = s * 0.42;
        if (Math.abs(x) > SX / 2 - s * 0.7 || Math.abs(z) > SZ / 2 - s * 0.7) continue;
        const w = this.classAt(x - e, z) & 15,
          o = this.classAt(x + e, z) & 15,
          u = this.classAt(x, z - e) & 15,
          d = this.classAt(x, z + e) & 15;
        if ((w ? 1 : 0) + (o ? 1 : 0) + (u ? 1 : 0) + (d ? 1 : 0) < 3) continue; // pas d'arbre dans la mer
        if (w < 7 && o < 7 && u < 7 && d < 7 && hash(a + 3, b + 29, v) < 0.3) continue; // futaie dense : éclaircie invisible
        const r = hash(a + 91, b + 17, v),
          r2 = hash(a + 5, b + 53, v);
        if (c > 3 && r2 < 0.42) continue;
        const kind = c === 1 || c === 4 ? 0 : c === 2 || c === 5 ? 1 : r < 0.5 ? 0 : 1;
        q[(j >= h ? 2 : 0) + (i >= h ? 1 : 0)][kind].push(x, z, c + Math.min(0.998, hash(a, b, v + 31)), l + (v > l ? 0.5 : 0));
      }
    q = q.map((e) => e.map((f) => new Float32Array(f)));
    if (this.cache.size > 2200)
      for (const o of this.cache.keys()) {
        this.cache.delete(o);
        if (this.cache.size < 1800) break;
      }
    this.cache.set(k, q);
    return q;
  }
  plant() {
    const n = [0, 0],
      put = (q) => {
        for (let k = 0; k < 2; k++) {
          const f = q[k];
          if (n[k] + f.length <= MAXI * 4) {
            this.tr[k].n.array.set(f, n[k]);
            n[k] += f.length;
          }
        }
      };
    if (this.trees) {
      const { full, quart } = this,
        c = this.cam.position,
        near = [];
      for (let i = 0; i < full.length; i += 3) {
        const s = PATCH0 * (1 << full[i]);
        near.push([Math.hypot(-SX / 2 + (full[i + 1] + 0.5) * s - c.x, -SZ / 2 + (full[i + 2] + 0.5) * s - c.z), i]);
      }
      for (const [, i] of near.sort((a, b) => a[0] - b[0])) this.nodeTrees(full[i], full[i + 1], full[i + 2]).forEach(put);
      for (let i = 0; i < quart.length; i += 5) put(this.nodeTrees(quart[i], quart[i + 1], quart[i + 2])[quart[i + 4] * 2 + quart[i + 3]]);
    }
    this.tr.forEach((t, k) => {
      t.g.instanceCount = n[k] / 4;
      t.mesh.visible = n[k] > 0;
      t.n.clearUpdateRanges();
      t.n.addUpdateRange(0, n[k]);
      t.n.needsUpdate = true;
    });
    this.count = (n[0] + n[1]) / 4;
  }
  setTrees(v) {
    this.trees = v;
    this.plant();
    this.dirty = true;
  }

  // --- réglages
  setRelief(x) {
    this.E = x;
    this.u.uE.value = x / 1e5;
    this.u.uEs.value = (x < 11 ? x : 11 + (x - 11) * 0.1) / 1e5;
    this.u.uBase.value = (5450 * x) / 1e5 + 0.42;
    this.selKey = '';
    this.dirty = true;
  }
  setSun(az, el) {
    const a = (az * Math.PI) / 180,
      e = (el * Math.PI) / 180,
      k = T.MathUtils.smoothstep(el, 6, 40),
      m = T.MathUtils.lerp;
    this.u.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    this.u.uSunC.value.set(m(1.75, 1.42, k), m(1.18, 1.25, k), m(0.7, 1.02, k));
    if (az !== this.az) {
      this.az = az;
      this.light = 0;
      this.tSun = performance.now();
    }
    this.dirty = true;
  }
  setIsolation(mask, dim) {
    this.u.uMask.value = mask;
    this.u.uDim.value = dim;
    this.albDirty = true;
    this.dirty = true;
  }

  pass(p, rt) {
    const r = this.r;
    r.setRenderTarget(rt);
    r.render(p.s, this.dummy);
    r.setRenderTarget(null);
  }

  // éclairage : version rapide immédiate, puis version fine calculée par bandes et fondue
  bake(now) {
    const u = this.u,
      f = this.pL.m.material.uniforms.uFine,
      B = 12;
    if (this.light === 0) {
      f.value = 0;
      this.pass(this.pL, this.rtL[0]);
      u.uLm.value = 0;
      this.light = 1;
      return;
    }
    if (this.light <= B) {
      if (now - this.tSun < 140) return;
      const rt = this.rtL[1],
        h = rt.height / B;
      f.value = 1;
      rt.scissorTest = true;
      rt.scissor.set(0, Math.floor((this.light - 1) * h), rt.width, Math.ceil(h) + 1);
      rt.texture.generateMipmaps = this.light === B;
      this.pass(this.pL, rt);
      if (this.light++ === B) this.tFade = now;
      return;
    }
    if (u.uLm.value < 1) u.uLm.value = Math.min(1, (now - this.tFade) / 260);
  }

  resize(w, h, dpr) {
    this.r.setPixelRatio(dpr);
    this.r.setSize(w, h, false);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
    this.dirty = true;
  }

  render() {
    const now = performance.now(),
      c = this.cam;
    if (this.albDirty) {
      this.pass(this.pA, this.rtA);
      this.albDirty = false;
    }
    if (this.u.uLm.value < 1) this.bake(now);
    c.near = Math.max(0.02, (c.position.y - 5600 * this.u.uE.value) * 0.45);
    c.far = c.position.length() + 420;
    c.updateProjectionMatrix();
    this.u.uCam.value.copy(c.position);
    c.updateMatrixWorld();
    this.select();
    this.r.info.reset();
    this.r.setRenderTarget(null);
    this.r.clear();
    this.r.render(this.scene, c);
    this.dirty = this.u.uLm.value < 1;
  }
}
