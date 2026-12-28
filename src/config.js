// Unité de la scène : 100 km. x = est, z = sud, y = altitude exagérée.
export const TW = 8192,
  TH = 6880;
export const SX = 51.0,
  SZ = (SX * TH) / TW;
export const TEX = SX / TW; // taille d'une maille (622 m)
export const LON0 = 15,
  LAT0 = 53;
export const PATCH_N = 64; // cellules par tuile de terrain
export const LEVELS = 5; // niveaux de détail 0 (fin) … 4
export const PATCH0 = PATCH_N * TEX;
export const TILE_M = 256 * TEX; // côté d'une tuile de niveau 0
export const RANGE0 = 4.5; // portée du niveau le plus fin
export const TREE_M = 72; // arbres potentiels par côté de tuile

const D = Math.PI / 180,
  X0 = -2250e3,
  X1 = 2850e3,
  Y0 = -2080e3;
const Y1 = Y0 + (TH * (X1 - X0)) / TW;

// Projection équivalente de Lambert (ellipsoïde WGS84) ↔ scène
const A = 6378137,
  E2 = 0.00669437999014,
  E = Math.sqrt(E2);
const qf = (s) => (1 - E2) * (s / (1 - E2 * s * s) - Math.log((1 - E * s) / (1 + E * s)) / (2 * E));
const QP = qf(1),
  RQ = A * Math.sqrt(QP / 2),
  S1 = Math.sin(LAT0 * D);
const SB = qf(S1) / QP,
  CB = Math.sqrt(1 - SB * SB);
const DD = (A * Math.cos(LAT0 * D)) / Math.sqrt(1 - E2 * S1 * S1) / (RQ * CB);
export function lonLatToScene(lon, lat) {
  const l = (lon - LON0) * D,
    sb = qf(Math.sin(lat * D)) / QP,
    cb = Math.sqrt(1 - sb * sb);
  const B = RQ * Math.sqrt(2 / (1 + SB * sb + CB * cb * Math.cos(l)));
  const x = B * DD * cb * Math.sin(l),
    y = (B / DD) * (CB * sb - SB * cb * Math.cos(l));
  return [((x - X0) / (X1 - X0) - 0.5) * SX, ((Y1 - y) / (Y1 - Y0) - 0.5) * SZ];
}
export function sceneToLonLat(sx, sz) {
  const x = X0 + (sx / SX + 0.5) * (X1 - X0),
    y = Y1 - (sz / SZ + 0.5) * (Y1 - Y0);
  const r = Math.hypot(x / DD, y * DD) || 1e-9,
    c = 2 * Math.asin(Math.min(1, r / (2 * RQ)));
  const b = Math.asin(Math.cos(c) * SB + (DD * y * Math.sin(c) * CB) / r);
  const lat = b + (E2 / 3 + (31 * E2 * E2) / 180) * Math.sin(2 * b) + ((23 * E2 * E2) / 360) * Math.sin(4 * b);
  const lon = LON0 * D + Math.atan2(x * Math.sin(c), DD * r * CB * Math.cos(c) - DD * DD * y * SB * Math.sin(c));
  return [lon / D, lat / D];
}
