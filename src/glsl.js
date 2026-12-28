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

//            mer       conifères feuillus   mixte      clairs. conif / feuil / mixte        prairie    lande      culture    humide     roche      glace      lac
const LUSH = [
  '#8fa79a',
  '#22503a',
  '#4c7a33',
  '#356333',
  '#3f6b47',
  '#6a9742',
  '#53803f',
  '#84b253',
  '#88904f',
  '#b7bc7b',
  '#5c9c84',
  '#9c958a',
  '#f1f7fb',
  '#2f6f92',
];
const ARID = [
  '#b7ab88',
  '#446849',
  '#728d45',
  '#587a43',
  '#768a55',
  '#96a057',
  '#869454',
  '#b7ab72',
  '#a3965c',
  '#d0c487',
  '#8fa97d',
  '#dbc8a4',
  '#f1f7fb',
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
uniform float uMask, uDim;        // milieux isolés (bits) et force de l'isolement
uniform float uShow;              // fleuves
uniform float uReal;              // 1 : hauteurs réelles, 0 : relief accentué
uniform float uOut;               // estompage hors d'Europe
uniform float uFull;              // texels par maille de donnée (1 = pleine résolution)

float hash(vec2 p){ vec3 q = fract(vec3(p.xyx)*.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y)*q.z); }
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
bool has(float m, int b){ return (int(m + .5) >> b & 1) == 1; }

const vec3 LUSH[14] = vec3[14](${LUSH.map(v3).join(',')});
const vec3 ARID[14] = vec3[14](${ARID.map(v3).join(',')});

// Rang de légende de chaque classe
const int LEG[14] = int[14](15, 0, 1, 2, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9);

float treeline(float latByte){ float lat = 25. + 50.*latByte; return 2280. - (lat - 44.)*80.; }

vec3 classColor(int c, vec3 clim, float h, vec4 n, vec4 m){
  float lush = clamp(clim.r + (n.r - .5)*.28, 0., 1.);
  vec3 a = mix(ARID[c], LUSH[c], lush);
  float alp = smoothstep(-250., 450., h - treeline(clim.g) + (n.g - .5)*300.);
  if (c == 7) a = mix(a, mix(${v3('#a8a468')}, ${v3('#8f9a5c')}, n.r), alp*.85);
  else if (c == 8) a = mix(a, ${v3('#8b8558')}, alp*.6);
  else if (c == 9) { float k = m.b; vec3 t = k < .24 ? vec3(.70,.93,.60) : k < .62 ? vec3(1.12,1.05,.90) : k < .84 ? vec3(.93,.99,.80) : vec3(.98,.86,.74); a *= mix(vec3(.95,.98,.84), t, .8*m.a); a *= .92 + .16*fract(k*7.3); }
  else if (c == 11) a = mix(a, ${v3('#8e8a86')}, alp*.75);
  float top = h - treeline(clim.g) + (n.g - .5)*420.;
  if (c != 12) { a = mix(a, vec3(.40,.375,.345), .82*(1. - .35*uReal)*smoothstep(150., 560. + 250.*uReal, top)); a = mix(a, vec3(.88,.92,.97), .95*smoothstep(480. + 520.*uReal, 980. + 620.*uReal, top)); }
  return a*(.88 + .24*n.r)*(.94 + .12*n.g);
}
vec3 isolate(vec3 a, int c){
  if (uDim < .001) return a;
  float on = has(uMask, LEG[c]) ? 1. : 0.;
  vec3 g = vec3(mix(.40, .62, clamp(luma(a)*1.6, 0., 1.)))*vec3(1.02, 1., .95);
  return mix(a, mix(g, a*1.12, on), uDim);
}
float morphK(float d, float lev){
  if (lev > ${f(LEVELS - 1.5)}) return 0.;
  float e = ${f(RANGE0)}*exp2(lev);
  return clamp((d - e*.66)/(e*.34), 0., 1.);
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
vec3 haze(vec3 c, vec3 p){ return mix(c, uFog, max(.34*smoothstep(1.7, 5.5, distance(p, uCam)/max(uCam.y, .1)), far(p))); }
`;

const TONE = /* glsl */ `
vec3 tone(vec3 c){                 // neutre jusqu'à 0,68 puis épaule douce
  c = max(c, 0.); vec3 s = .68 + .32*(1. - exp(-(c - .68)/.32));
  c = mix(c, s, step(vec3(.68), c));
  c = pow(c, vec3(1./2.2)); c = mix(c, c*c*(3. - 2.*c), .22);
  return c + (hash(gl_FragCoord.xy) - .5)/255.;
}
`;
const FRAG = COMMON + TONE;

// ---------------------------------------------------------------- précalculs
export const QUAD_VS = `out vec2 vUv; void main(){ vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); vUv = p*.5 + .5; gl_Position = vec4(p, 0., 1.); }`;

export const ALBEDO_FS =
  COMMON +
  /* glsl */ `
in vec2 vUv; out vec4 o;
uniform usampler2D uMix, uHas;       // aperçu : deux milieux et fleuves par maille de 2,5 km ; zones détaillées
vec3 c = vec3(0.); float w = 0.;
void add(int q, float p, vec3 clim, float h, vec4 n, vec4 m){
  bool wet = q == 0 || q == 13; if (wet) p *= .002;
  c += p*isolate(classColor(wet ? 7 : q, clim, h, n, m), q); w += p;
}
void main(){
  ivec2 px = ivec2(gl_FragCoord.xy); int k = max(1, textureSize(uC, 0).x/4096);
  vec3 clim = texture(uClim, vUv).rgb; float h = textureLod(uH, vUv, 1.).r, r = 0.;
  vec4 n = texture(uNoise, vUv*SIZE*.35), m = texture(uNoise, vUv*SIZE*1.3);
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
  float h0 = textureLod(uH, c/SIZE + .5, aNode.w).r*uE;
  float K = morphK(distance(vec3(c.x, h0, c.y), uCam), aNode.w);
  p -= fract(position*.5)*2.*aNode.z*K;
  p = clamp(p, -.5*SIZE, .5*SIZE);
  vUv = p/SIZE + .5;
  vP = vec3(p.x, textureLod(uH, vUv, aNode.w + K).r*uE, p.y);
  gl_Position = projectionMatrix*viewMatrix*vec4(vP, 1.);
}`;

export const TERRAIN_FS =
  FRAG +
  /* glsl */ `
in vec3 vP; in vec2 vUv; out vec4 o;
void main(){
  vec2 st = vUv*TS, dx = dFdx(st), dy = dFdy(st);
  float L = .5*log2(max(.5*(dot(dx,dx) + dot(dy,dy)), 1e-9));
  float Lt = L - log2(uFull), l = max(Lt, 0.);
  float h = textureLod(uH, vUv, l).r;
  vec2 g = slope(vUv, l);
  vec3 V = normalize(uCam - vP);
  float wv = texture(uW, vUv).r*2.0079 - 1.0079;           // >0 mer, <0 lac
  float far = smoothstep(-.6, .9, L);
  float cs = clamp(wv, 0., 1.), cl = clamp(-wv, 0., 1.);
  float aw = clamp(fwidth(wv)*.75, .015, .5);
  float sea = mix(smoothstep(.5 - aw, .5 + aw, cs), cs, far);
  float lake = mix(smoothstep(.5 - aw, .5 + aw, cl), cl, far);

  vec3 clim = texture(uClim, vUv).rgb;
  vec4 n = texture(uNoise, vP.xz*.35), m = texture(uNoise, vP.xz*1.3), q = texture(uNoise, vP.xz*5.1);

  // --- couleur du sol
  vec4 al = texture(uAlb, vUv); vec3 alb = al.rgb*al.rgb; float riv = al.a;
  float near = 1. - smoothstep(.1, 1., L);
  if (near > 0.) {
    vec2 p = st/uFull - .5 + (vec2(q.g, texture(uNoise, vP.zx*5.1 + .37).g) - .5)*1.5*smoothstep(.2, -1.5, L);
    vec2 i = floor(p), w = p - i; float k = mix(.5, .17, smoothstep(0., -2.5, L));
    w = smoothstep(.5 - k, .5 + k, w);
    vec2 p2 = st/uFull - .5, i2 = floor(p2), w2 = p2 - i2;
    ivec2 mx = textureSize(uC, 0) - 1; vec3 c = vec3(0.); float W = 1e-5, r = 0.;
    c += W*mix(ARID[7], LUSH[7], clim.r);
    for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) {
      ivec2 a = ivec2(x, y);
      uint t = texelFetch(uC, clamp(ivec2(i) + a, ivec2(0), mx), 0).r; int cl = int(t & 15u);
      float ww = (x == 1 ? w.x : 1. - w.x)*(y == 1 ? w.y : 1. - w.y);
      if (cl == 0 || cl == 13) ww *= .0003;
      c += ww*isolate(classColor(cl == 0 || cl == 13 ? 7 : cl, clim, h, n, m), cl); W += ww;
      uint t2 = texelFetch(uC, clamp(ivec2(i2) + a, ivec2(0), mx), 0).r;
      r += float(t2 >> 4)/15.*(x == 1 ? w2.x : 1. - w2.x)*(y == 1 ? w2.y : 1. - w2.y);
    }
    alb = mix(alb, c/W*(.90 + .20*mix(.5, q.g, smoothstep(.4, -1.5, L))), near); riv = mix(riv, r, near);
  }
  alb = mix(alb, mix(vec3(luma(alb)), vec3(.46,.44,.39), .55), .40*clim.b*uOut);
  vec3 bed = mix(${v3('#c4d3b8')}, ${v3('#8fb0c0')}, smoothstep(-20., -1200., h))*(.85 + .3*n.r);
  alb = mix(alb, bed, sea);

  // --- lumière
  vec2 gs = g/(1. + .32*length(g));
  gs += (q.rg - .5)*.12*smoothstep(0., -2., L)*(1. - sea);
  vec3 N = normalize(vec3(-gs.x, 1., -gs.y));
  vec2 li = light(vUv);
  float nl = max(dot(N, uSun), 0.);
  vec3 lit = uSunC*nl*li.r + mix(uGndC, uSkyC, N.y*.5 + .5)*(.30 + .78*li.g*li.g);
  vec3 col = alb*lit;

  // --- eaux douces
  float fr = pow(1. - max(V.y, 0.), 5.);
  vec3 R = normalize(uSun + V); float sp = pow(max(R.y, 0.), 260.)*li.r;
  vec3 fw = ${v3('#2c6d90')}*(uSunC*uSun.y*(.35 + .65*li.r) + uSkyC*.9)*.92 + uSkyC*fr*.5 + uSunC*sp*1.1;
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
  vec3 c = mix(${v3('#86d3c6')}, ${v3('#4bb3bf')}, smoothstep(1., 38., d));
  c = mix(c, ${v3('#2f93b5')}, smoothstep(30., 150., d));
  c = mix(c, ${v3('#1d6c9b')}, smoothstep(130., 1200., d));
  c = mix(c, ${v3('#164e85')}, smoothstep(1000., 2900., d));
  return mix(c, ${v3('#113768')}, smoothstep(2600., 4900., d));
}`;

export const SEA_FS =
  FRAG +
  DEPTH +
  /* glsl */ `
in vec3 vP; in vec2 vUv; out vec4 o;
void main(){
  vec2 st = vUv*TS, dx = dFdx(st), dy = dFdy(st);
  float L = .5*log2(max(.5*(dot(dx,dx) + dot(dy,dy)), 1e-9)), l = max(L - log2(uFull), 0.);
  float wv = texture(uW, vUv).r*2.0079 - 1.0079, cs = clamp(wv, 0., 1.);
  float aw = clamp(fwidth(wv)*.75, .015, .5), far = smoothstep(-.6, .9, L);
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
  vec3 c = deep(d)*(uSunC*uSun.y*.80 + uSkyC*.62)*(.96 + .08*n1.r);
  float dim = has(uMask, 15) ? 0. : uDim;
  c = mix(c, vec3(luma(c))*vec3(.92,1.,1.08)*1.15, dim*.55);
  c += uSunC*sp*.55;
  c = mix(c, uSkyC*1.05, fr*.55);
  c = mix(c, vec3(.80,.93,.90)*1.05, .42*smoothstep(.98, .55, cs)*(1. - far*.75));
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
  float h = textureLod(uH, vUv, 0.).r*uE; vHt = h; vHs = textureLod(uH, vUv, 6.).r*uE;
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
  vec3 b = vec3(aT.x, textureLod(uH, uv, lev).r*uE, aT.y);
  float K = morphK(distance(b, uCam), lev);
  if (K > 0.) b.y = textureLod(uH, uv, lev + K).r*uE;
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
