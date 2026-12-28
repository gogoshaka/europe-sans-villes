import { TW, TH, SX, SZ, TEX, PATCH0, PATCH_N, RANGE0, LEVELS, TREE_M } from './config.js';

const hex = (h) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    v /= 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
};
const v3 = (h) =>
  `vec3(${hex(h)
    .map((v) => v.toFixed(4))
    .join(',')})`;
const f = (v) => {
  const s = String(v);
  return /[.e]/.test(s) ? s : s + '.0';
};

// couleurs du sol, climat humide puis climat sec
// mer, conifères, feuillus, mixte, les mêmes clairsemés, prairie, lande, culture, humide, roche, glace, lac
const LUSH = [
  '#8fa79a',
  '#2b4731',
  '#4b6b33',
  '#395832',
  '#48613c',
  '#667f41',
  '#567039',
  '#7f9054',
  '#7b7a4d',
  '#a3a671',
  '#668869',
  '#918b82',
  '#eef4f8',
  '#2f6f92',
];
const ARID = [
  '#b7ab88',
  '#485d41',
  '#6d7c44',
  '#5b6d42',
  '#737c55',
  '#8c9056',
  '#7f8652',
  '#aca171',
  '#94885b',
  '#c0b487',
  '#8b9a74',
  '#c8b594',
  '#eef4f8',
  '#2f6f92',
];

export const COMMON = /* glsl */ `
precision highp float; precision highp int; precision highp sampler2D; precision highp usampler2D;
const vec2 TS = vec2(${f(TW)}, ${f(TH)});
const vec2 SIZE = vec2(${f(SX)}, ${f(SZ)});
const float TEX = ${f(TEX)};
uniform sampler2D uH, uW, uClim, uAlb, uLight, uLight2, uNoise;
uniform float uLm;                // fondu éclairage rapide -> fin
uniform usampler2D uC;
uniform float uE;                 // mètres -> unités de scène (relief exagéré)
uniform float uEs;                // idem pour l'ombrage, plafonné
uniform vec3 uSun, uSunC, uSkyC, uGndC, uFog, uCam;
uniform vec2 uAir;                // densité de l'air et de la brume
uniform float uMask, uDim;        // milieux isolés (bits) et force de l'isolement
uniform float uShow;              // fleuves
uniform float uReal;              // 1 : hauteurs réelles, 0 : relief accentué
uniform float uOut;               // estompage hors d'Europe
uniform float uFull;              // texels par maille de donnée (1 = pleine résolution)
uniform highp sampler2DArray uFH, uFN, uFA;      // tuiles fines : relief ; pente et lumière ; couleur et eau
uniform highp usampler2DArray uFC;               // milieux
uniform highp usampler2D uPage;                  // couche et opacité des tuiles, un niveau par taille : 39, 78, 156 et 311 m
uniform float uPeaks;             // emploi des tuiles fines

float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
bool has(float m, int b){ return (int(m + .5) >> b & 1) == 1; }

const vec3 LUSH[14] = vec3[14](${LUSH.map(v3).join(',')});
const vec3 ARID[14] = vec3[14](${ARID.map(v3).join(',')});

// Rang de légende de chaque classe
const int LEG[14] = int[14](15, 0, 1, 2, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9);

float treeline(float latByte){ float lat = 25. + 50.*latByte; return 2280. - (lat - 44.)*80.; }

vec4 fields(vec4 m, vec2 P, float a){   // de près, des parcelles de 200 m plutôt que de 1,6 km
  if (a <= 0.) return m; vec4 t = texture(uNoise, P*9.7); return vec4(m.rg, mix(m.ba, vec2(fract(m.b*.4 + t.b*.6), t.a), a));
}
vec3 classColor(int c, vec3 clim, float h, vec2 g, vec4 n, vec4 m){   // g : pente réelle
  float lush = clamp(clim.r + (n.r - .5)*.28, 0., 1.), s = length(g), up = h - treeline(clim.g);
  vec3 a = mix(ARID[c], LUSH[c], lush);
  float alp = smoothstep(-250., 450., up + (n.g - .5)*300.);
  if (c == 7) a = mix(a, mix(${v3('#86865c')}, ${v3('#6f774b')}, n.r), alp*.9);
  else if (c == 8) a = mix(a, ${v3('#7d7750')}, alp*.6);
  else if (c == 9) { float k = m.b; vec3 t = k < .30 ? vec3(.55,.84,.44) : k < .60 ? vec3(1.24,1.10,.88) : k < .84 ? vec3(.86,1.00,.72) : vec3(1.02,.82,.68); a *= mix(vec3(.90,.98,.78), t, .85*m.a); a *= .92 + .16*fract(k*7.3); }
  // roche nue dans les pentes raides et en altitude, neige au-dessus, plus bas sur les versants nord
  vec3 rock = mix(${v3('#6b6e69')}, ${v3('#96988e')}, n.r)*(.80 + .40*m.g);
  float high = up + (n.g - .5)*420., from = mix(.86, .52, alp);
  float bare = max(smoothstep(from, from + .42, s + (m.g - .5)*.3)*uReal, mix(.82*smoothstep(150., 560., high), .9*smoothstep(100., 700., high), uReal));
  float cold = smoothstep(480. + 420.*uReal, 980. + 520.*uReal, high + 260.*uReal*clamp(g.y/(s + .15), -1., 1.))*(1. - uReal*smoothstep(.75, 1.25, s));
  if (c == 12) a = mix(a, rock, uReal*smoothstep(.8, 1.3, s + (m.g - .5)*.3));
  else a = mix(mix(a, rock, bare), vec3(.84,.89,.94), .95*cold);
  return a*(.88 + .24*n.r)*(.94 + .12*n.g);
}
vec3 isolate(vec3 a, float on){      // le reste passe en gris
  if (uDim < .001) return a;
  vec3 g = vec3(mix(.40, .62, clamp(luma(a)*1.6, 0., 1.)))*vec3(1.02, 1., .95);
  return mix(a, mix(g, a*1.12, on), uDim);
}
vec3 isolate(vec3 a, int c){ return isolate(a, has(uMask, LEG[c]) ? 1. : 0.); }
// --- tuiles fines : les plus précises d'abord, le reste vient de la carte générale
float opa(uvec2 p){ return p.r == 255u ? 0. : float(p.g)/255.; }
vec4 spot(int k, vec2 uv){          // tuile de rang k (0 : 39 m … 3 : 311 m) : position (xy), couche (z), poids (w), nul contre une voisine absente
  vec2 t = uv*TS/float(16 << k), u = fract(t); ivec2 i = ivec2(t), e = textureSize(uPage, k) - 1;
  uvec2 a = texelFetch(uPage, min(i, e), k).rg; if (a.r == 255u) return vec4(0.);
  ivec2 j = clamp(i + ivec2(step(.5, u))*2 - 1, ivec2(0), e); vec2 d = smoothstep(0., .1, min(u, 1. - u));
  float w = opa(a)*mix(opa(texelFetch(uPage, ivec2(j.x, i.y), k).rg), 1., d.x)*mix(opa(texelFetch(uPage, ivec2(i.x, j.y), k).rg), 1., d.y)
    *mix(opa(texelFetch(uPage, j, k).rg), 1., max(d.x, d.y));
  return vec4((u*256. + 4.)/264., float(a.r), w*uPeaks);
}
float ground(vec2 uv, float l){    // altitude lissée au niveau l : 0 = mailles de 622 m, -4 = 39 m
  float h = 0., k = 1.;
  if (l < 1. && uPeaks > 0.) for (int i = clamp(int(floor(l)) + 4, 0, 3); i < 4 && k > 0.; i++) {
    vec4 s = spot(i, uv); if (i == 3) s.w *= min(1. - l, 1.);
    if (s.w > 0.) { h += k*s.w*textureLod(uFH, s.xyz, max(l + 4. - float(i), 0.)).r; k *= 1. - s.w; }
  }
  return k > 0. ? h + k*textureLod(uH, uv, max(l, 0.)).r : h;
}
float morphK(float d, float lev){
  if (lev > ${f(LEVELS - 1.5)}) return 0.;
  float e = ${f(RANGE0)}*exp2(lev);
  return clamp((d - e*.64)/(e*.33), 0., 1.);
}
vec2 slope(vec2 uv, float l){      // pente (exagérée) lue dans le relief
  float s = exp2(l)*uFull; vec2 o = s/TS;
  return vec2(textureLod(uH, uv + vec2(o.x, 0.), l).r - textureLod(uH, uv - vec2(o.x, 0.), l).r,
              textureLod(uH, uv + vec2(0., o.y), l).r - textureLod(uH, uv - vec2(0., o.y), l).r)/(2.*s*TEX)*uEs;
}
vec2 shade(vec4 a){                // soleil visible, ouverture du ciel
  vec2 s = a.rg*a.rg*uEs*1e5; float tn = uSun.y/length(uSun.xz);
  return vec2(1. - smoothstep(-.10, .16, s.r - tn), 1. - s.g/sqrt(1. + s.g*s.g));
}
vec2 light(vec2 uv){ return shade(mix(texture(uLight, uv), texture(uLight2, uv), uLm)); }
float low(){ return smoothstep(9., 3., uCam.y); }        // vue aérienne plutôt que maquette posée sur une table
float far(vec3 p){ return smoothstep(5., 17., distance(p, uCam)/max(uCam.y, .1))*low(); }
vec3 haze(vec3 c, vec3 p){
  float D = distance(p, uCam), b = low()*uReal;
  vec3 a = mix(c, uFog, .34*smoothstep(1.7, 5.5, D/max(uCam.y, .1)));
  if (b > 0.) {                                          // l'air bleuit les lointains, surtout près du sol
    float y = uCam.y, d = y - max(p.y, 0.); vec2 H = vec2(.08, .016);
    vec2 e = exp(-y/H), r = abs(d) < 1e-4 ? e : H*(exp(-(y - d)/H) - e)/d;
    a = mix(a, mix(uFog, c, exp(-D*(uAir.x*vec3(.62, 1.3, 2.7)*r.x + uAir.y*r.y))), b);
  }
  return mix(a, uFog, far(p));
}
`;

const TONE = /* glsl */ `
vec3 tone(vec3 c){                 // neutre jusqu'à 0,68 puis épaule douce
  c = max(c, 0.); vec3 s = .68 + .32*(1. - exp(-(c - .68)/.32));
  c = mix(c, s, step(vec3(.68), c));
  c = pow(c, vec3(1./2.2)); c = mix(c, c*c*(3. - 2.*c), .22);
  return c + (hash(gl_FragCoord.xy) - .5)/255.;
}
`;
const PEAKS = /* glsl */ `
// pente, lumière, couleur et eau des tuiles fines ; k : part qui reste à la carte générale, lev : finesse des mailles affichées
float chosen(vec3 s){                 // part du milieu isolé dans une tuile
  vec2 p = s.xy*264. - .5, i = floor(p); p -= i; float r = 0.;
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
    int c = int(texelFetch(uFC, ivec3(clamp(ivec2(i) + ivec2(x, y), ivec2(0), ivec2(263)), int(s.z)), 0).r);
    r += (x == 1 ? p.x : 1. - p.x)*(y == 1 ? p.y : 1. - p.y)*(has(uMask, LEG[c]) ? 1. : 0.);
  }
  return r;
}
void peaks(vec2 uv, float L, out vec4 a, out vec4 b, out float k, out float lev, out float on){
  vec2 gx = dFdx(uv)*TS, gy = dFdy(uv)*TS; a = b = vec4(0.); k = 1.; lev = on = 0.;
  float f = smoothstep(1., -.2, L);                            // vues de loin, la carte générale suffit
  if (uPeaks > 0. && f > 0.) for (int i = 0; i < 4 && k > .004; i++) {
    vec4 s = spot(i, uv); if (s.w <= 0.) continue;
    float w = k*s.w, n = 1./(float(16 << i)*1.03125);
    a += w*textureGrad(uFN, s.xyz, gx*n, gy*n); b += w*textureGrad(uFA, s.xyz, gx*n, gy*n); lev += w*float(i - 4); k -= w;
    if (uDim > .001) on += w*chosen(s.xyz);
  }
  on /= max(1. - k, 1e-3); a *= f; b *= f; lev *= f; k = 1. - (1. - k)*f;
}
`;
const FRAG = COMMON + PEAKS + TONE;

// ---------------------------------------------------------------- précalculs
export const QUAD_VS = `out vec2 vUv; void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vUv = p*.5 + .5; gl_Position = vec4(p, 0., 1.); }`;

export const ALBEDO_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; out vec4 o;
uniform usampler2D uMix, uHas;       // aperçu : deux milieux et fleuves par maille de 2,5 km ; zones détaillées
vec3 c = vec3(0.); float w = 0.;
vec2 g = vec2(0.);
void add(int q, float p, vec3 clim, float h, vec4 n, vec4 m){
  bool wet = q == 0 || q == 13; if (wet) p *= .002;
  c += p*isolate(classColor(wet ? 7 : q, clim, h, g, n, m), q); w += p;
}
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy); int k = max(1, textureSize(uC, 0).x/4096);
  vec3 clim = texture(uClim, vUv).rgb; float h = textureLod(uH, vUv, 1.).r, r = 0.;
  vec2 P = (vUv - .5)*SIZE; vec4 n = texture(uNoise, P*.35), m = texture(uNoise, P*1.3); g = slope(vUv, 1. - log2(uFull))/max(uEs*1e5, 1e-6);
  if (texelFetch(uHas, px >> 8, 0).r > 0u) {
    for (int y = 0; y < k; y++) for (int x = 0; x < k; x++) {
      uint t = texelFetch(uC, px*k + ivec2(x, y), 0).r;
      add(int(t & 15u), 1., clim, h, n, m); r += float(t >> 4)/15./float(k*k);
    }
  } else {
    uvec2 t = texelFetch(uMix, px >> 1, 0).rg; int b = int(t.r >> 4);
    add(int(t.r & 15u), b > 0 ? .67 : 1., clim, h, n, m); if (b > 0) add(b, .33, clim, h, n, m);
    r = float(t.g*t.g)/225.;
  }
  o = vec4(sqrt(c/w), r);
}`;

// Agrandissement de l'aperçu à la taille de la carte. uS : aperçu, uK : texels par maille d'aperçu
export const FILL_H_FS =
  COMMON +
  /* glsl */ `
uniform sampler2D uS, uS2; uniform float uK; in vec2 vUv; out vec4 o;
vec4 cubic(float t){ float a = t*t, b = a*t; return vec4(a - .5*(b + t), 1.5*b - 2.5*a + 1., 2.*a - 1.5*b + .5*t, .5*(b - a)); }
void main(){
  vec2 p = gl_FragCoord.xy/uK - .5; ivec2 i = ivec2(floor(p)), e = textureSize(uS, 0) - 1; p -= floor(p);
  vec4 X = cubic(p.x), Y = cubic(p.y); float h = 0.;
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) h += X[x]*Y[y]*texelFetch(uS, clamp(i + ivec2(x, y) - 1, ivec2(0), e), 0).r;
  if (texture(uS2, vUv).r > .75) h = min(h, -1.);      // la mer reste sous le niveau zéro
  o = vec4(h, 0., 0., 1.);
}`;
export const FILL_W_FS =
  COMMON +
  /* glsl */ `
uniform sampler2D uS; in vec2 vUv; out vec4 o; void main(){ o = vec4(texture(uS, vUv).r, 0., 0., 1.); }`;
export const FILL_C_FS =
  COMMON +
  /* glsl */ `
uniform usampler2D uS; uniform float uK; out uvec4 o;
uvec2 at(vec2 p){ return texelFetch(uS, clamp(ivec2(floor(p)), ivec2(0), textureSize(uS, 0) - 1), 0).rg; }
void main(){                         // contours irréguliers plutôt que des carrés de 2,5 km
  vec2 p = gl_FragCoord.xy/uK, n = p/128.;
  uvec2 t = at(p + (vec2(texture(uNoise, n).g, texture(uNoise, n.yx + .37).g) - .5)*1.4);
  if ((t.r & 15u) == 0u || (t.r & 15u) == 13u) t = at(p);
  uint a = t.r & 15u, b = t.r >> 4; bool wet = a == 0u || a == 13u;
  if (b > 0u && (wet || texture(uNoise, p/64. + .13).g < .43)) a = b;
  float r = float(t.g)/15.; o = uvec4(a | uint(r*r*15. + .5) << 4, 0u, 0u, 1u);
}`;

export const LIGHT_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; out vec4 o;
uniform float uFine;
float Hh(vec2 p, float t){ return textureLod(uH, p, clamp(log2(t*.11/TEX), 0., 7.) ).r*1e-5; }
void main(){                         // pentes d'horizon pour un relief ×1
  float h0 = textureLod(uH, vUv, uFine > .5 ? 0. : 1.).r*1e-5 + 6e-5;
  vec2 d = normalize(uSun.xz);
  float ex = 0., t = .012, g = uFine > .5 ? 1.10 : 1.19;
  for (int i = 0; i < 60; i++) {
    if (t > 2.6) break;
    vec2 p = vUv + d*t/SIZE; if (any(greaterThan(abs(p - .5), vec2(.5)))) break;
    ex = max(ex, (Hh(p, t) - h0)/t); t *= g;
  }
  float ao = 0.; int N = uFine > .5 ? 16 : 8; float gg = uFine > .5 ? 1.42 : 1.8;
  for (int k = 0; k < N; k++) {
    float a = (float(k) + .5)*6.2831853/float(N); vec2 e = vec2(cos(a), sin(a)); float s = 0.;
    for (float r = .014; r < .95; r *= gg) s = max(s, (Hh(clamp(vUv + e*r/SIZE, 0., 1.), r) - h0)/r*(1. - r*.75));
    s *= 14.; ao += s/sqrt(1. + s*s);
  }
  ao = min(ao/float(N), .97);
  o = vec4(sqrt(ex), sqrt(ao/sqrt(1. - ao*ao)/14.), 0., 1.);
}`;

// ---------------------------------------------------------------- tuiles fines
const FINE_FS =
  COMMON +
  /* glsl */ `
uniform highp isampler2D uTile;                  // altitudes exactes de la tuile, en quarts de mètre
uniform float uLayer; uniform vec4 uBox;         // couche ; coin et côté de la tuile (uv)
out vec4 o;
float z(ivec2 p){ return float(texelFetch(uTile, clamp(p, ivec2(0), ivec2(263)), 0).r)*.25; }
vec2 steep(ivec2 p){ return vec2(z(p + ivec2(1, 0)) - z(p - ivec2(1, 0)), z(p + ivec2(0, 1)) - z(p - ivec2(0, 1)))*128./(uBox.z*SIZE.x*1e5); }
vec2 where(vec2 px){ return uBox.xy + (px - 4.)/256.*uBox.zw; }
`;
export const FINE_N_FS =
  FINE_FS +
  /* glsl */ `
float Hh(vec2 p, float t){            // tuile reçue la plus fine, même encore transparente
  float l = clamp(log2(t*.12/TEX), -4., 7.);
  if (l < 1.) for (int i = clamp(int(floor(l)) + 4, 0, 3); i < 4; i++) {
    vec2 u = p*TS/float(16 << i); uint a = texelFetch(uPage, min(ivec2(u), textureSize(uPage, i) - 1), i).r;
    if (a != 255u) return textureLod(uFH, vec3((fract(u)*256. + 4.)/264., float(a)), max(l + 4. - float(i), 0.)).r*1e-5;
  }
  return textureLod(uH, p, max(l, 0.)).r*1e-5;
}
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy); vec2 uv = where(gl_FragCoord.xy), g = steep(p), d = normalize(uSun.xz);
  vec3 n = normalize(vec3(-g.x, 1., -g.y));
  float cell = uBox.z*SIZE.x/256., h0 = z(p)*1e-5 + 1.5e-5, ex = 0., t = cell*1.4, ao = 0.;
  for (int i = 0; i < 80; i++) {
    vec2 q = uv + d*t/SIZE; if (t > 1. || any(greaterThan(abs(q - .5), vec2(.5)))) break;
    ex = max(ex, (Hh(q, t) - h0)/t); t *= 1.09;
  }
  for (int k = 0; k < 14; k++) {
    float a = (float(k) + hash(gl_FragCoord.xy))*.4487990, s = 0.; vec2 e = vec2(cos(a), sin(a));
    for (float r = cell*1.6; r < .4; r *= 1.55) s = max(s, (Hh(clamp(uv + e*r/SIZE, 0., 1.), r) - h0)/r);
    s *= 1.5; ao += s/sqrt(1. + s*s);
  }
  ao = min(ao/14., .97);
  o = vec4(n.xz*.5 + .5, sqrt(ex)*.5, sqrt(ao/sqrt(1. - ao*ao)/1.5)*.5) + (hash(gl_FragCoord.xy + 7.) - .5)/255.;
}`;
export const FINE_A_FS =
  FINE_FS +
  /* glsl */ `
uniform float uCell;                             // texels par maille des milieux, connus à 156 m au mieux
int cl(vec2 p){ return int(texelFetch(uFC, ivec3(clamp(ivec2((p + .5)*uCell), ivec2(0), ivec2(263)), int(uLayer)), 0).r); }
vec4 spline(float t){ float a = 1. - t; return vec4(a*a*a, 4. - 6.*t*t + 3.*t*t*t, 4. - 6.*a*a + 3.*a*a*a, t*t*t)/6.; }
void main(){
  vec2 px = gl_FragCoord.xy, uv = where(px), P = (uv - .5)*SIZE, g = steep(ivec2(px)); float h = z(ivec2(px));
  vec4 n = texture(uNoise, P*.35), m = fields(texture(uNoise, P*1.3), P, smoothstep(.005, .003, uBox.z*SIZE.x/256.)), q = texture(uNoise, P*7.3), r = texture(uNoise, P.yx*7.3 + .37);
  vec3 clim = texture(uClim, uv).rgb, c = vec3(0.); float w = 0., wet = 0.;
  // terres : chaque milieu selon sa présence alentour, avec des contours irréguliers
  vec2 edge = (vec2(q.g, r.g) - .5)*2.4/max(uCell*.7, 1.) + (vec2(texture(uNoise, P*33.).g, texture(uNoise, P.yx*33. + .21).g) - .5)*1.1*smoothstep(1., 2., uCell);
  vec2 at = px/uCell + edge - .5, i0 = floor(at); at -= i0;
  float v[14]; for (int k = 0; k < 14; k++) v[k] = 0.;
  for (int j = -1; j < 3; j++) for (int i = -1; i < 3; i++) {
    vec2 e = vec2(i, j) - at, f = max(1. - e*e/3.4, 0.); v[cl(i0 + vec2(i, j))] += f.x*f.x*f.y*f.y;
  }
  for (int k = 1; k < 13; k++) if (v[k] > 0.) { float a = pow(v[k], 6.); c += a*classColor(k, clim, h, g, n, m); w += a; }
  if (w < 1e-4) { c = classColor(7, clim, h, g, n, m); w = 1.; }
  // eau : rivages arrondis
  at = px/uCell - .5; i0 = floor(at); at -= i0; vec4 X = spline(at.x), Y = spline(at.y);
  for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) { int k = cl(i0 + vec2(i, j) - 1.); wet += (k == 0 ? 1. : k == 13 ? -1. : 0.)*X[i]*Y[j]; }
  o = vec4(sqrt(c/w), (128. + 127.*wet)/255.);
}`;

// cours d'eau d'une tuile : segments arrondis ; seule la couche « eau » est touchée
export const RIVER_VS =
  COMMON +
  /* glsl */ `
in vec3 position; in vec4 aSeg; in float aWide; flat out vec4 vS; flat out float vW; out vec2 vQ;
void main(){
  int i = gl_VertexID; vec2 d = aSeg.zw - aSeg.xy; d = length(d) > 1e-4 ? normalize(d) : vec2(1., 0.); float r = aWide + 1.;
  vec2 c = vec2(i == 1 || i == 2 || i == 4 ? 1. : 0., i == 2 || i == 4 || i == 5 ? 1. : -1.);
  vQ = mix(aSeg.xy, aSeg.zw, c.x) + d*(c.x*2. - 1.)*r + vec2(-d.y, d.x)*c.y*r; vS = aSeg; vW = aWide;
  gl_Position = vec4(vQ/132. - 1., position.z, 1.);
}`;
export const RIVER_FS =
  COMMON +
  /* glsl */ `
flat in vec4 vS; flat in float vW; in vec2 vQ; uniform float uLayer; out vec4 o;
void main(){
  if (texelFetch(uFC, ivec3(gl_FragCoord.xy, uLayer), 0).r == 12u) discard;        // sous un glacier
  vec2 d = vS.zw - vS.xy, p = vQ - vS.xy; float t = clamp(dot(p, d)/max(dot(d, d), 1e-6), 0., 1.);
  o = vec4(0., 0., 0., (128. - 127.*clamp(vW + .5 - length(p - d*t), 0., 1.))/255.);
}`;

// ---------------------------------------------------------------- terrain
export const TERRAIN_VS =
  COMMON +
  /* glsl */ `
in vec2 position; in vec4 aNode;        // coin x,z / taille de maille / niveau
uniform mat4 viewMatrix, projectionMatrix;
out vec3 vP; out vec2 vUv;
void main(){
  vec2 p = aNode.xy + position*aNode.z;
  vec2 c = clamp(p, -.5*SIZE, .5*SIZE);
  float h0 = textureLod(uH, c/SIZE + .5, max(aNode.w, 0.)).r*uE;
  float K = morphK(distance(vec3(c.x, h0, c.y), uCam), aNode.w);
  p -= fract(position*.5)*2.*aNode.z*K;
  p = clamp(p, -.5*SIZE, .5*SIZE);
  vUv = p/SIZE + .5;
  vP = vec3(p.x, ground(vUv, aNode.w + K)*uE, p.y);
  gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
}`;

export const TERRAIN_FS =
  FRAG +
  /* glsl */ `
in vec3 vP; in vec2 vUv; out vec4 o;
void main(){
  vec2 st = vUv*TS, dx = dFdx(st), dy = dFdy(st);
  float L = .5*log2(max(.5*(dot(dx,dx) + dot(dy,dy)), 1e-9));
  vec3 V = normalize(uCam - vP), clim = texture(uClim, vUv).rgb;
  vec4 n = texture(uNoise, vP.xz*.35), m = fields(texture(uNoise, vP.xz*1.3), vP.xz, smoothstep(-.3, -1.6, L)*uReal), q = texture(uNoise, vP.xz*5.1);
  float h = textureLod(uH, vUv, max(L - log2(uFull), 0.)).r;

  vec4 fn, fa; float k, lev, on; peaks(vUv, L, fn, fa, k, lev, on);

  vec2 g = k > .004 ? slope(vUv, max(L - log2(uFull), 0.)) : vec2(0.), gt = g/max(uEs*1e5, 1e-6), li = vec2(0.); vec3 alb = vec3(0.); float wv = 0., riv = 0.;
  if (k > .004) { // carte générale : couleur et cours d'eau
    vec4 al = texture(uAlb, vUv); alb = al.rgb*al.rgb; riv = al.a;
    float near = 1. - smoothstep(.1, 1., L);
    if (near > 0.) {
      vec2 p = st/uFull - .5 + (vec2(q.g, texture(uNoise, vP.zx*5.1 + .37).g) - .5)*1.5*smoothstep(.2, -1.5, L);
      vec2 i = floor(p), w = p - i; float kk = mix(.5, .17, smoothstep(0., -2.5, L));
      w = smoothstep(.5 - kk, .5 + kk, w);
      vec2 p2 = st/uFull - .5, i2 = floor(p2), w2 = p2 - i2;
      ivec2 mx = textureSize(uC, 0) - 1; vec3 c = vec3(0.); float W = 1e-5, r = 0.;
      c += W*mix(ARID[7], LUSH[7], clim.r);
      for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
        ivec2 a = ivec2(x, y);
        uint t = texelFetch(uC, clamp(ivec2(i) + a, ivec2(0), mx), 0).r; int cl = int(t & 15u);
        float ww = (x == 1 ? w.x : 1. - w.x)*(y == 1 ? w.y : 1. - w.y);
        if (cl == 0 || cl == 13) ww *= .0003;
        c += ww*isolate(classColor(cl == 0 || cl == 13 ? 7 : cl, clim, h, gt, n, m), cl); W += ww;
        uint t2 = texelFetch(uC, clamp(ivec2(i2) + a, ivec2(0), mx), 0).r;
        r += float(t2 >> 4)/15.*(x == 1 ? w2.x : 1. - w2.x)*(y == 1 ? w2.y : 1. - w2.y);
      }
      alb = mix(alb, c/W*(.90 + .20*mix(.5, q.g, smoothstep(.4, -1.5, L))), near); riv = mix(riv, r, near);
    }
    li = light(vUv); wv = texture(uW, vUv).r*2.0079 - 1.0079; }
  if (k < 1.) {
    float a = 1./(1. - k); fn *= a; fa *= a; lev *= a;
    vec2 e = fn.rg*2. - 1.; e = -e/sqrt(max(1. - dot(e, e), .01)); gt = mix(e, gt, k); g = mix(e*uEs*1e5, g, k);
    vec2 s = fn.ba*fn.ba*4.*uEs*1e5; float tn = uSun.y/length(uSun.xz);
    li = mix(vec2(1. - smoothstep(-.05, .08, s.r - tn), 1. - s.g/sqrt(1. + s.g*s.g)), li, k);
    alb = mix(isolate(fa.rgb*fa.rgb, on), alb, k); wv = mix(fa.a*2.0079 - 1.0079, wv, k); lev *= 1. - k;
  }

  riv *= k;

  // --- mer et lacs : wv > 0 mer, < 0 lac
  float far = smoothstep(-.6, .9, L - lev), cs = clamp(wv, 0., 1.), cl = clamp(-wv, 0., 1.);
  float aw = clamp(fwidth(wv)*.75, .015, .5);
  float sea = mix(smoothstep(.5 - aw, .5 + aw, cs), cs, far);
  float lake = mix(smoothstep(.5 - aw, .5 + aw, cl), cl, far);
  alb = mix(alb, mix(vec3(luma(alb)), vec3(.46,.44,.39), .55), .40*clim.b*uOut);
  vec3 bed = mix(${v3('#c4d3b8')}, ${v3('#8fb0c0')}, smoothstep(-20., -1200., h))*(.85 + .3*n.r);
  alb = mix(alb, bed, sea);

  // --- lumière
  vec2 gs = g/(1. + .32*clamp(uEs*1e5 - 1., 0., 1.)*length(g));      // pentes exactes de près, adoucies quand les ombres sont renforcées
  float zoom = smoothstep(.4, -1.8, L - lev);                 // de près, un grain plus fin que les mailles
  if (zoom > 0.) {
    float st = length(gt), lu = luma(alb), snow = smoothstep(.35, .6, lu), dark = 1. - smoothstep(.03, .09, lu), ro = smoothstep(.45, .95, st)*(1. - .6*snow);
    vec3 p = vec3(vP.x, vP.y/uE*1e-5, vP.z), w3 = pow(abs(normalize(vec3(gt.x, 1., gt.y))), vec3(5.)); w3 /= w3.x + w3.y + w3.z;
    vec4 t = w3.y*texture(uNoise, p.xz*13.7), t2 = w3.y*texture(uNoise, p.zx*31.1 + .19);      // projeté selon la pente, sinon il s'étire
    if (w3.y < .97) { t += w3.x*texture(uNoise, p.zy*13.7) + w3.z*texture(uNoise, p.xy*13.7); t2 += w3.x*texture(uNoise, p.yz*31.1 + .19) + w3.z*texture(uNoise, p.yx*31.1 + .19); }
    vec2 e = vec2(t.g, t2.g) - .5; float a = (t.g - .5)*.6 + (t2.g - .5)*.5;
    float w = (1. - sea)*zoom*(1. - smoothstep(.02, .3, lake));
    gs += e*mix(mix(.07, .36, dark), .60, ro)*(1. - .7*snow)*w;              // prairie, forêt, roche, neige
    alb *= 1. + a*mix(mix(.30, .80, dark), .55, ro)*(1. - .85*snow)*w;
  }
  vec3 N = normalize(vec3(-gs.x, 1., -gs.y));
  float nl = max(dot(N, uSun), 0.);
  vec3 lit = uSunC*nl*li.r + mix(uGndC, uSkyC, N.y*.5 + .5)*(.18 + .82*li.g*li.g);
  vec3 col = alb*lit;

  // --- eaux douces
  float fr = pow(1. - max(V.y, 0.), 5.);
  vec3 R = normalize(uSun + V); float sp = pow(max(R.y, 0.), 260.)*li.r;
  vec3 fw = mix(${v3('#2c6d90')}, ${v3('#22566f')}, uReal)*(uSunC*uSun.y*(.35 + .65*li.r) + uSkyC*.9)*.92 + uSkyC*(.10*uReal + fr*.9) + uSunC*sp*mix(1.1, .08, uReal);
  float dimw = has(uMask, 9) ? 0. : uDim;
  fw = mix(fw, vec3(luma(fw))*1.25, dimw*.8);
  riv = mix(riv, smoothstep(.16, .52, riv), smoothstep(-.8, -2.2, L));
  float ra = clamp(riv*mix(1.25, 2.0, smoothstep(.0, 2.2, L)), 0., .95)*uShow*(1. - sea);
  col = mix(col, fw, ra*(1. - dimw*.75));
  col = mix(col, fw, lake*(1. - dimw*.6));

  o = vec4(tone(haze(col, vP)), 1.);
}`;

// ---------------------------------------------------------------- mer
export const SEA_VS =
  COMMON +
  /* glsl */ `
in vec3 position; uniform mat4 viewMatrix, projectionMatrix; out vec3 vP; out vec2 vUv;
void main(){ vP = vec3(position.x*SIZE.x, 0., position.z*SIZE.y); vUv = position.xz + .5; gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.); }`;

const DEPTH = /* glsl */ `
vec3 deep(float d){
  vec3 c = mix(${v3('#8bcabf')}, ${v3('#57abb7')}, smoothstep(1., 38., d));
  c = mix(c, ${v3('#388cac')}, smoothstep(30., 150., d));
  c = mix(c, ${v3('#226892')}, smoothstep(130., 1200., d));
  c = mix(c, ${v3('#1a4c7b')}, smoothstep(1000., 2900., d));
  return mix(c, ${v3('#143761')}, smoothstep(2600., 4900., d));
}`;

export const SEA_FS =
  FRAG +
  DEPTH +
  /* glsl */ `
in vec3 vP; in vec2 vUv; out vec4 o;
void main(){
  vec2 st = vUv*TS, dx = dFdx(st), dy = dFdy(st);
  float L = .5*log2(max(.5*(dot(dx,dx) + dot(dy,dy)), 1e-9)), l = max(L - log2(uFull), 0.);
  vec4 fn, fa; float k, lev, on; peaks(vUv, L, fn, fa, k, lev, on);
  float wv = k*(texture(uW, vUv).r*2.0079 - 1.0079) + fa.a*2.0079 - 1.0079*(1. - k), cs = clamp(wv, 0., 1.);
  float aw = clamp(fwidth(wv)*.75, .015, .5), far = smoothstep(-.6, .9, L - lev);
  float sea = mix(smoothstep(.5 - aw, .5 + aw, cs), cs, far);
  if (sea < .004) discard;
  float d = max(-textureLod(uH, vUv, l).r, 0.);
  vec3 V = normalize(uCam - vP);
  float rip = smoothstep(26., 4., distance(vP, uCam));
  vec4 n1 = texture(uNoise, vP.xz*.9), n2 = texture(uNoise, vP.zx*3.3 + .21);
  vec3 N = normalize(vec3((n1.g - .5)*.05 + (n2.g - .5)*.06*rip, 1., (n1.r - .5)*.05 + (n2.r - .5)*.06*rip));
  float fr = .02 + .98*pow(1. - max(dot(N, V), 0.), 5.);
  vec3 Hh = normalize(uSun + V); float sp = pow(max(dot(N, Hh), 0.), 420.);
  vec2 li = light(vUv);
  float shore = exp(-d*.045);
  float calm = (1. - k)*uReal;                          // fjords et côtes escarpées : eau sombre jusqu'au bord
  vec3 c = mix(deep(d), deep(d + 90.)*.8, calm)*(uSunC*uSun.y*.80 + uSkyC*.62)*(.96 + .08*n1.r);
  float dim = has(uMask, 15) ? 0. : uDim;
  c = mix(c, vec3(luma(c))*vec3(.92,1.,1.08)*1.15, dim*.55);
  c += uSunC*sp*.55;
  c = mix(c, uSkyC*1.05, fr*.55);
  c = mix(c, vec3(.80,.93,.90)*1.05, .42*smoothstep(.98, .55, cs)*(1. - far*.75)*(1. - .8*calm));
  float a = mix(.92, .74, smoothstep(0., 60., d)); a = mix(a, .80, smoothstep(100., 3500., d));
  a = clamp(a + fr*.4, 0., 1.);
  o = vec4(tone(haze(c, vP)), a*sea);
}`;

// ---------------------------------------------------------------- socle
export const SIDE_VS =
  COMMON +
  /* glsl */ `
in vec3 position;                        // x,z normalisés, y : 1 haut, 0 bas
uniform mat4 viewMatrix, projectionMatrix; uniform float uBase, uWater;
out vec3 vP; out float vHt, vHs; out vec2 vUv;
void main(){
  vec2 p = position.xz*SIZE; vUv = clamp(position.xz + .5, .5/TS, 1. - .5/TS);
  float h = ground(vUv, -4.)*uE; vHt = h; vHs = textureLod(uH, vUv, 6.).r*uE;
  float top = uWater > .5 ? 0. : h, bot = uWater > .5 ? min(h, 0.) : -uBase;
  vP = vec3(p.x, mix(bot, top, position.y), p.y);
  gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
}`;

export const SIDE_FS =
  FRAG +
  DEPTH +
  /* glsl */ `
in vec3 vP; in float vHt, vHs; in vec2 vUv; out vec4 o; uniform float uBase, uWater;
void main(){
  vec3 Nn = abs(vP.x) > SIZE.x*.4999 ? vec3(sign(vP.x), 0., 0.) : vec3(0., 0., sign(vP.z));
  float al = Nn.x != 0. ? vP.z : vP.x;
  float li = .50 + .62*max(dot(Nn, normalize(uSun*vec3(1., .3, 1.))), 0.);
  vec3 V = normalize(uCam - vP);
  if (uWater > .5) {
    if (vHt > -.00004) discard;
    float y = -vP.y/uE;
    vec3 c = deep(y*.85 + 25.)*(uSkyC*.75 + uSunC*.62*li);
    c = mix(c, vec3(.75,.92,.95), .55*smoothstep(max(.022, fwidth(vP.y)*2.2), .0, -vP.y));
    c = mix(c, vec3(luma(c))*vec3(.92,1.,1.08)*1.1, (has(uMask, 15) ? 0. : uDim)*.55);
    o = vec4(tone(haze(c, vP)), mix(.70, .93, smoothstep(0., 3500., y))); return;
  }
  float dpt = vHt - vP.y;
  vec4 n = texture(uNoise, vec2(al*.035, vP.y*.10)), n2 = texture(uNoise, vec2(al*.45, vP.y*2.6)), n3 = texture(uNoise, vec2(al*.11, .37));
  float s = (vP.y - vHs*.6)*3.4*(1.6/uBase) + (n.r - .5)*1.5 + (n3.r - .5)*1.1;
  float b = floor(s), e = hash(vec2(b, 3.)), fe = fract(s), aa = clamp(fwidth(s)*1.2, .02, .5);
  vec3 c = mix(${v3('#a08a72')}, ${v3('#c8b498')}, e);
  c = mix(c, ${v3('#8b7767')}, step(.68, hash(vec2(b, 9.)))*.8);
  c *= .90 + .20*n2.g; c *= .86 + .14*smoothstep(0., aa*2., fe);
  if (vHt > 0.) c = mix(${v3('#54452f')}, c, smoothstep(.015, .05, dpt));
  c *= mix(1., .62, smoothstep(.25, 1., -vP.y/uBase));
  o = vec4(tone(haze(c*(uSunC*.62*li + uSkyC*.55), vP)), 1.);
}`;

export const GROUND_FS =
  FRAG +
  /* glsl */ `
in vec3 vP; out vec4 o; uniform float uBase; uniform vec3 uBg0, uBg1;
float box(vec2 p, vec2 b, float s){ vec2 q = smoothstep(-b - s, -b + s, p)*(1. - smoothstep(b - s, b + s, p)); return q.x*q.y; }
void main(){
  vec2 p = vP.xz; vec2 off = -uSun.xz/uSun.y*uBase*.55;
  float s = .55*box(p - off, SIZE*.5, 2.2) + .35*box(p - off*.3, SIZE*.5 - .1, .55) + .22*box(p, SIZE*.5 + 1., 7.);
  float r = length(p*vec2(.86, 1.))/95.;
  vec3 c = mix(uBg0, uBg1, smoothstep(.12, 1., r));
  o = vec4(mix(c*(1. - clamp(s, 0., .82)*vec3(.80,.84,.90)), tone(uFog), far(vP)) + (hash(gl_FragCoord.xy) - .5)/128., 1.);
}`;
export const GROUND_VS =
  COMMON +
  `in vec3 position; uniform mat4 viewMatrix, projectionMatrix; uniform float uBase; out vec3 vP;
void main(){ vP = vec3(position.x*900., -uBase, position.z*900.); gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.); }`;

// ---------------------------------------------------------------- fond : ciel en vue aérienne, sinon le décor
export const SKY_VS =
  COMMON +
  /* glsl */ `uniform mat4 uInv; out vec3 vD;
void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vec4 a = uInv*vec4(p, 1., 1.); vD = a.xyz/a.w - uCam; gl_Position = vec4(p, 0., 1.); }`;
export const SKY_FS =
  FRAG +
  /* glsl */ `in vec3 vD; out vec4 o; uniform vec3 uBg1;
void main(){
  float up = max(normalize(vD).y, 0.); vec3 c = mix(tone(uFog), vec3(.42, .60, .80), 1. - exp(-up*7.));
  o = vec4(mix(uBg1, c, low()) + (hash(gl_FragCoord.xy) - .5)/128., 1.);
}`;

// ---------------------------------------------------------------- arbres
export const TREE_VS =
  COMMON +
  /* glsl */ `
in vec3 position, normal; in vec4 aT;    // x, z, classe + aléa, niveau + persistance
uniform mat4 viewMatrix, projectionMatrix; uniform float uKind, uGrow;
out vec3 vN, vC, vP; out float vY; out vec2 vL;
void main(){
  float lev = floor(aT.w), keep = step(.25, fract(aT.w)), rnd = fract(aT.z); int cl = int(aT.z);
  vec2 uv = aT.xy/SIZE + .5;
  vec3 b = vec3(aT.x, ground(uv, lev)*uE, aT.y);
  float K = morphK(distance(b, uCam), lev);
  if (K > 0.) b.y = ground(uv, lev + K)*uE;
  float s = ${f(PATCH0 / TREE_M)}*exp2(lev)*mix(1. - K, 1. + K, keep)*(.78 + .5*rnd)*uGrow;
  float hm = b.y/max(uE, 1e-9); s *= 1. - .66*smoothstep(500., 1700., hm);
  float a = rnd*37.; mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec3 p = position; p.xz = R*p.xz; vec3 n = normal; n.xz = R*n.xz;
  vP = b + p*s; vP.y -= .06*s; vN = n; vY = position.y;
  vec3 clim = texture(uClim, uv).rgb; float r2 = fract(rnd*91.7);
  float lush = clamp(clim.r + (texture(uNoise, aT.xy*.35).r - .5)*.3, 0., 1.);
  int q = uKind < .5 ? 1 : 2;
  vec3 c = mix(ARID[q], LUSH[q], lush);
  c = uKind < .5 ? c*mix(vec3(1.35,1.4,1.2), vec3(2.05,1.85,1.5), r2) : c*mix(vec3(1.02,1.08,.95), vec3(1.7,1.48,1.1), r2);
  c = mix(c, mix(vec3(luma(c)), vec3(.30,.30,.26), .5), .36*clim.b*uOut);
  float on = has(uMask, LEG[cl]) ? 1. : 0.;
  c = mix(c, mix(vec3(.42,.42,.40), c*1.1, on), uDim); vC = c;
  vL = shade(mix(textureLod(uLight, uv, 0.), textureLod(uLight2, uv, 0.), uLm));
  if (uDim*(1. - on) > .5) vP = b + (vP - b)*(1. - uDim*.8);
  gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
}`;
export const TREE_FS =
  FRAG +
  /* glsl */ `
in vec3 vN, vC, vP; in float vY; in vec2 vL; out vec4 o;
void main(){
  vec3 N = normalize(vN); float nl = clamp(dot(N, uSun)*.72 + .28, 0., 1.);
  float ao = mix(.5, 1.05, smoothstep(.0, .9, vY))*(.45 + .6*vL.g);
  vec3 c = vC*(uSunC*nl*mix(.12, 1., vL.r) + mix(uGndC, uSkyC, N.y*.5 + .5)*ao);
  o = vec4(tone(haze(c, vP)), 1.);
}`;
