import * as T from 'three';
import { TW, TH, SX, SZ, TEX, PATCH_N, PATCH0, LEVELS, RANGE0, TREE_M } from './config.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as G from './glsl.js';
import { TILE, hash, noiseTexture, offline, toHalf, up2 } from './data.js';
import { Fine } from './fine.js';

const MAXI = 330000,
  TOP = LEVELS - 1;
export class Engine {
  constructor(canvas, field, half) {
    const r = (this.r = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }));
    r.outputColorSpace = T.LinearSRGBColorSpace;
    r.autoClear = false;
    r.info.autoReset = false;
    this.gl = r.getContext();
    this.maxTex = r.capabilities.maxTextureSize;
    this.field = field;
    this.scene = new T.Scene();
    this.cam = new T.PerspectiveCamera(30, 1, 0.05, 600);
    this.dirty = true;
    this.light = 0;
    this.albDirty = true;
    this.E = 0;
    this.clear = 1; // hauteur de la caméra au-dessus du sol
    this.trees = false;
    this.cache = new Map();
    this.stamp = new Uint16Array(32 * 27); // tuiles reçues, par carré de 256 mailles
    this.relight = []; // zones dont l'éclairage fin est à refaire
    this.mipAt = this.plantAt = 0;
    this.selKey = '';
    this.extremes();
    this.textures(half);
    this.fine = new Fine(this, half ? 64 : 160);
    this.finest = offline ? 0 : half ? -3 : -4; // niveau de détail le plus fin
    this.uniforms();
    this.passes();
    this.fill();
    this.meshes();
  }

  // altitudes extrêmes par carré de terrain, à chaque niveau, pour l'élagage
  extremes() {
    this.mm = [{ w: TW / PATCH_N, h: Math.ceil(TH / PATCH_N), mn: this.field.low, mx: this.field.high }];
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
    const f = this.field,
      aniso = Math.min(8, this.r.capabilities.getMaxAnisotropy()),
      k = (this.k = half ? 2 : 1), // mailles par texel
      linear = { magFilter: T.LinearFilter, minFilter: T.LinearFilter },
      nearest = { magFilter: T.NearestFilter, minFilter: T.NearestFilter },
      tex = (d, w, h, fmt, type, o) => {
        const t = new T.DataTexture(d, w, h, fmt, type);
        Object.assign(t, { unpackAlignment: 1, needsUpdate: true }, o);
        return t;
      },
      rt = (w, h, format, o) =>
        new T.WebGLRenderTarget(w, h, {
          format,
          type: T.UnsignedByteType,
          depthBuffer: false,
          generateMipmaps: true,
          minFilter: T.LinearMipmapLinearFilter,
          magFilter: T.LinearFilter,
          ...o,
        });
    const W = TW >> 2,
      H = TH >> 2;
    // aperçu
    this.src = {
      H: tex(toHalf(f.h2), W, H, T.RedFormat, T.HalfFloatType, nearest),
      W: tex(f.water, W, H, T.RedFormat, T.UnsignedByteType, linear),
      C: tex(f.mix, W, H, T.RGIntegerFormat, T.UnsignedByteType, { ...nearest, internalFormat: 'RG8UI' }),
    };
    this.tClim = tex(f.clim, 256, 215, T.RGBAFormat, T.UnsignedByteType, linear);
    this.tNoise = tex(noiseTexture(1024), 1024, 1024, T.RGBAFormat, T.UnsignedByteType, {
      wrapS: T.RepeatWrapping,
      wrapT: T.RepeatWrapping,
      magFilter: T.LinearFilter,
      minFilter: T.LinearMipmapLinearFilter,
      generateMipmaps: true,
      anisotropy: 4,
    });
    this.tHas = tex(new Uint8Array(16 * 14), 16, 14, T.RedIntegerFormat, T.UnsignedByteType, { ...nearest, internalFormat: 'R8UI' });
    // carte complète : remplie depuis l'aperçu, puis précisée tuile par tuile
    this.rtH = rt(TW / k, TH / k, T.RedFormat, { type: T.HalfFloatType });
    this.rtW = rt(TW / k, TH / k, T.RedFormat, { anisotropy: aniso });
    this.rtC = rt(TW / k, TH / k, T.RedIntegerFormat, { ...nearest, internalFormat: 'R8UI', generateMipmaps: false });
    // couleurs et lumière précalculées
    this.rtA = rt(TW / 2, TH / 2, T.RGBAFormat, { anisotropy: aniso });
    this.rtL = [8, 2].map((n) => rt(TW / n, TH / n, T.RGFormat, { type: T.HalfFloatType }));
  }

  uniforms() {
    const v = (x) => ({ value: x }),
      V = (x, y, z) => v(new T.Vector3(x, y, z));
    this.u = {
      uH: v(this.rtH.texture),
      uW: v(this.rtW.texture),
      uC: v(this.rtC.texture),
      uMix: v(this.src.C),
      uHas: v(this.tHas),
      uClim: v(this.tClim),
      uNoise: v(this.tNoise),
      uAlb: v(this.rtA.texture),
      uLight: v(this.rtL[0].texture),
      uLight2: v(this.rtL[1].texture),
      uLm: v(0),
      uE: v(0),
      uEs: v(0),
      uReal: v(1),
      uInv: v(new T.Matrix4()),
      uSun: V(0, 1, 0),
      uSunC: V(1.42, 1.25, 1.02),
      uSkyC: V(0.27, 0.35, 0.47),
      uGndC: V(0.17, 0.15, 0.11),
      uFog: V(0.57, 0.715, 0.79),
      uAir: v(new T.Vector2(0.36, 0.4)),
      uCam: V(0, 0, 0),
      uMask: v(0xffff),
      uDim: v(0),
      uShow: v(1),
      uFull: v(this.k),
      uOut: v(0),
      uBase: v(1),
      uBg0: V(0.905, 0.885, 0.845),
      uBg1: V(0.7, 0.675, 0.625),
      uGrow: v(1),
      ...this.fine.uniforms(),
    };
  }

  mat(vs, fs, extra = {}, o = {}) {
    return new T.RawShaderMaterial({ glslVersion: T.GLSL3, vertexShader: vs, fragmentShader: fs, uniforms: { ...this.u, ...extra }, ...o });
  }

  passes() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(new Float32Array(9), 3));
    const mk = (this.quad = (fs, extra) => {
      const s = new T.Scene(),
        m = new T.Mesh(g, this.mat(G.QUAD_VS, fs, extra, { depthTest: false, depthWrite: false }));
      m.frustumCulled = false;
      s.add(m);
      return { s, m };
    });
    this.pA = mk(G.ALBEDO_FS);
    this.pL = mk(G.LIGHT_FS, { uFine: { value: 0 } });
    this.fine.passes();
    this.dummy = new T.Camera();
  }

  // Remplit la carte complète en agrandissant l'aperçu
  fill() {
    const { H, W, C } = this.src,
      f = this.field,
      up = (rt, fs, src) => {
        const p = this.quad(fs, { uS: { value: src }, uS2: { value: W }, uK: { value: 4 / this.k } });
        this.pass(p, rt);
        rt.texture.generateMipmaps = false;
        p.m.material.dispose();
      };
    up(this.rtH, G.FILL_H_FS, H);
    up(this.rtC, G.FILL_C_FS, C);
    up(this.rtW, G.FILL_W_FS, W);
    // l'aperçu exact remplace le niveau de réduction correspondant
    const l = this.k === 1 ? 2 : 1;
    this.put(this.rtH, l, 0, 0, TW >> 2, TH >> 2, H.image.data);
    this.put(this.rtW, l, 0, 0, TW >> 2, TH >> 2, f.water);
    H.dispose();
    W.dispose();
    this.src = null;
  }

  raw(rt) {
    return this.r.properties.get(rt.texture).__webglTexture;
  }
  put(rt, level, x, y, w, h, data) {
    const g = this.gl,
      s = this.r.state;
    s.bindTexture(g.TEXTURE_2D, this.raw(rt));
    s.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    s.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    s.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    g.texSubImage2D(g.TEXTURE_2D, level, x, y, w, h, rt === this.rtC ? g.RED_INTEGER : g.RED, rt === this.rtH ? g.HALF_FLOAT : g.UNSIGNED_BYTE, data);
  }
  remip(rt) {
    this.r.state.bindTexture(this.gl.TEXTURE_2D, this.raw(rt));
    this.gl.generateMipmap(this.gl.TEXTURE_2D);
  }

  // Installe une tuile reçue : données, textures, puis couleurs et lumière de sa zone
  apply(tile, bytes) {
    const f = this.field,
      now = performance.now(),
      { l, x, y } = tile;
    this.dirty = true;
    if (l < 0) return this.fine.add(tile, bytes);
    if (l) {
      const t = f.add1(x, y, bytes),
        X = x * TILE,
        Y = y * TILE,
        n = t.n,
        h = new Int16Array(TILE * n);
      for (let j = 0; j < n; j++) {
        const o = (Y + j - t.ay) * t.aw + X - t.ax;
        h.set(t.h.subarray(o, o + TILE), j * TILE);
      }
      this.put(this.rtH, 2 - this.k, X, Y, TILE, n, toHalf(h));
      this.put(this.rtW, 2 - this.k, X, Y, TILE, n, t.w);
      if (this.k === 2) this.put(this.rtC, 0, X, Y, TILE, n, t.c);
      else {
        const twice = (a) => {
          const o = new Uint8Array(4 * a.length);
          for (let j = 0, i = 0; j < 2 * n; j++) for (let k = 0; k < 2 * TILE; k++) o[i++] = a[(j >> 1) * TILE + (k >> 1)];
          return o;
        };
        this.put(this.rtH, 0, 2 * X, 2 * Y, 2 * TILE, 2 * n, toHalf(up2(t.h, t.ax, t.ay, t.aw, TW >> 1, TH >> 1, 2 * X, 2 * Y, 2 * TILE, 2 * n)));
        this.put(this.rtW, 0, 2 * X, 2 * Y, 2 * TILE, 2 * n, twice(t.w));
        this.put(this.rtC, 0, 2 * X, 2 * Y, 2 * TILE, 2 * n, twice(t.c));
      }
      this.tHas.image.data[y * 16 + x] = 1;
      this.tHas.needsUpdate = true;
      for (let k = 0; k < 4; k++) this.stamp[(2 * y + (k >> 1)) * 32 + 2 * x + (k & 1)]++;
      this.touch(X, Y, TILE, n);
    } else {
      const t = f.add0(x, y, bytes),
        X = x * TILE,
        Y = y * TILE;
      this.put(this.rtH, 0, X, Y, TILE, t.n, toHalf(t.h));
      this.put(this.rtW, 0, X, Y, TILE, t.n, t.w);
      this.put(this.rtC, 0, X, Y, TILE, t.n, t.c);
      this.stamp[y * 32 + x]++;
      this.touch(X / 2, Y / 2, TILE / 2, t.n / 2);
    }
    this.mipAt ||= now + 200;
    this.plantAt ||= now + 120;
  }
  // zone modifiée, en demi-résolution
  touch(x, y, w, h) {
    this.pass(this.pA, this.rtA, [x, y, w, h]);
    this.relight.push([x - 16, y - 16, w + 32, h + 32]);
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
    const full = new T.BufferGeometry();
    full.setAttribute('position', new T.BufferAttribute(new Float32Array(9), 3));
    this.sky = add(full, this.mat(G.SKY_VS, G.SKY_FS, {}, { depthTest: false, depthWrite: false }), -1);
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

  // --- sélection des carrés de terrain (niveau de détail continu)
  select() {
    const c = this.cam.position,
      E = this.u.uE.value,
      full = [],
      quart = [],
      fr = (this.fr ??= new T.Frustum()),
      m = (this.m4 ??= new T.Matrix4()),
      box = (this.box ??= new T.Box3());
    fr.setFromProjectionMatrix(m.multiplyMatrices(this.cam.projectionMatrix, this.cam.matrixWorldInverse));
    const last = this.u.uPeaks.value ? this.finest : 0;
    const visit = (l, ix, iz) => {
      const k = Math.max(0, -l), // les niveaux fins n'ont pas leurs propres altitudes extrêmes
        P = this.mm[l + k];
      if (ix >> k >= P.w || iz >> k >= P.h) return true;
      const s = PATCH0 * 2 ** l,
        x = -SX / 2 + ix * s,
        z = -SZ / 2 + iz * s,
        i = (iz >> k) * P.w + (ix >> k);
      if (z >= SZ / 2) return true;
      box.min.set(x, P.mn[i] * E - 0.02, z);
      box.max.set(Math.min(x + s, SX / 2), P.mx[i] * E + 0.03 * 2 ** l, Math.min(z + s, SZ / 2));
      const d = box.distanceToPoint(c);
      if (l < TOP && d > RANGE0 * 2 ** l) return false;
      if (!fr.intersectsBox(box)) return true;
      if (l === last || d > RANGE0 * 2 ** (l - 1)) {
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
        s = PATCH0 * 2 ** l;
      A.n.array.set([-SX / 2 + full[i + 1] * s, -SZ / 2 + full[i + 2] * s, s / PATCH_N, l], n);
      n += 4;
    }
    A.g.instanceCount = n / 4;
    A.n.needsUpdate = true;
    n = 0;
    for (let i = 0; i < quart.length; i += 5) {
      const l = quart[i],
        s = PATCH0 * 2 ** l;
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
    const k = l * 4194304 + iz * 2048 + ix,
      ver = this.version(l, ix, iz),
      old = this.cache.get(k);
    if (old?.ver === ver) return old.q;
    if (old && performance.now() > this.plantEnd) {
      this.late = true; // des données plus fines sont arrivées : à refaire à l'image suivante
      return old.q;
    }
    const M = TREE_M,
      h = M / 2,
      f = this.field;
    let q = [0, 1, 2, 3].map(() => [[], []]);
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
        const t = f.classAt(x, z);
        if (t < 0) continue;
        const c = t & 15;
        if (c < 1 || c > 6 || t >> 4 > 5) continue;
        const e = s * 0.42;
        if (Math.abs(x) > SX / 2 - s * 0.7 || Math.abs(z) > SZ / 2 - s * 0.7) continue;
        const w = f.classAt(x - e, z) & 15,
          o = f.classAt(x + e, z) & 15,
          u = f.classAt(x, z - e) & 15,
          d = f.classAt(x, z + e) & 15;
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
    this.cache.set(k, { ver, q });
    return q;
  }
  // nombre de tuiles reçues sur ce carré
  version(l, x, z) {
    if (l < 3) return this.stamp[(z >> (2 - l)) * 32 + (x >> (2 - l))];
    const n = 1 << (l - 2);
    let s = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += this.stamp[(z * n + j) * 32 + x * n + i] | 0;
    return s;
  }
  // carrés de terrain à planter : les niveaux fins sont ramenés au niveau 0
  coarse() {
    const full = [],
      quart = [],
      seen = new Set();
    const zero = (l, x, z) => {
      const k = (z >> -l) * 2048 + (x >> -l);
      if (!seen.has(k)) full.push(0, x >> -l, z >> -l);
      seen.add(k);
    };
    for (let i = 0; i < this.full.length; i += 3)
      if (this.full[i] < 0) zero(...this.full.slice(i, i + 3));
      else full.push(...this.full.slice(i, i + 3));
    for (let i = 0; i < this.quart.length; i += 5)
      if (this.quart[i] < 0) zero(...this.quart.slice(i, i + 3));
      else quart.push(...this.quart.slice(i, i + 5));
    return { full, quart };
  }
  plant() {
    this.late = false;
    this.plantEnd = performance.now() + 5;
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
      const { full, quart } = this.coarse(),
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
    this.plantAt = this.late ? 1 : 0;
  }
  setTrees(v) {
    this.trees = v;
    this.plant();
    this.dirty = true;
  }

  // --- réglages
  // x : facteur appliqué aux hauteurs ; shade : le même pour les ombres ; tall : 0 relief réel, 1 accentué
  setRelief(x, shade, tall) {
    this.E = x;
    this.u.uE.value = x / 1e5;
    this.u.uEs.value = shade / 1e5;
    this.u.uBase.value = (5450 * x) / 1e5 + 0.42;
    this.u.uGrow.value = tall;
    this.u.uPeaks.value = 1 - tall; // relief accentué : la carte générale suffit
    if (this.u.uReal.value !== 1 - tall) {
      this.u.uReal.value = 1 - tall;
      this.albDirty = true;
    }
    this.selKey = '';
    this.dirty = true;
  }
  setSun(az, el) {
    const a = (az * Math.PI) / 180,
      e = (el * Math.PI) / 180,
      k = T.MathUtils.smoothstep(el, 6, 40),
      m = T.MathUtils.lerp;
    this.u.uSun.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    this.u.uSunC.value.set(m(1.82, 1.46, k), m(1.62, 1.31, k), m(1.28, 1.12, k));
    this.el = el;
    if (az !== this.az) {
      this.az = az;
      this.light = 0;
      this.fine.relight();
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

  // calcule une texture, en entier ou seulement dans la zone [x, y, largeur, hauteur]
  pass(p, rt, zone) {
    const r = this.r;
    rt.scissorTest = !!zone;
    if (zone) {
      const x = Math.max(0, zone[0]),
        y = Math.max(0, zone[1]);
      rt.scissor.set(x, y, Math.min(rt.width, zone[0] + zone[2]) - x, Math.min(rt.height, zone[1] + zone[3]) - y);
      rt.texture.generateMipmaps = false;
    }
    r.setRenderTarget(rt);
    r.render(p.s, this.dummy);
    r.setRenderTarget(null);
    if (zone) rt.texture.generateMipmaps = true;
  }

  // éclairage : version rapide immédiate, puis version fine calculée par bandes et fondue
  bake(now) {
    const u = this.u,
      fine = this.pL.m.material.uniforms.uFine,
      rt = this.rtL[1],
      B = 12;
    if (this.light === 0) {
      fine.value = 0;
      this.pass(this.pL, this.rtL[0]);
      u.uLm.value = 0;
      this.light = 1;
      this.relight.length = 0;
      return;
    }
    fine.value = 1;
    if (this.light <= B) {
      if (now - this.tSun < 140) return;
      const h = rt.height / B;
      this.pass(this.pL, rt, [0, Math.floor((this.light - 1) * h), rt.width, Math.ceil(h) + 1]);
      if (this.light++ === B) {
        this.remip(rt);
        this.tFade = now;
      }
      return;
    }
    for (const z of this.relight.splice(0, 6)) this.pass(this.pL, rt, z);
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
    const more = this.fine.tick(now);
    if (this.u.uLm.value < 1 || this.relight.length) this.bake(now);
    if (this.mipAt && now > this.mipAt) {
      this.remip(this.rtA);
      if (this.light > 1) this.remip(this.rtL[1]);
      this.mipAt = 0;
    }
    c.near = Math.max(0.45 * (c.position.y - 5700 * this.u.uE.value), Math.min(0.02, 0.4 * this.clear), 0.003);
    c.far = c.position.length() + 420;
    c.updateProjectionMatrix();
    this.u.uCam.value.copy(c.position);
    c.updateMatrixWorld();
    this.u.uInv.value.multiplyMatrices(c.matrixWorld, c.projectionMatrixInverse);
    this.select();
    if (this.plantAt && now > this.plantAt) this.plant();
    this.r.info.reset();
    this.r.setRenderTarget(null);
    this.r.clear();
    this.r.render(this.scene, c);
    this.dirty = more || this.u.uLm.value < 1 || !!(this.relight.length || this.mipAt || this.plantAt);
  }
}
