# Découpe la carte en fichiers chargés selon la zone regardée (décodeur : src/data.js)
#   tiles/overview.bin   toute la carte en mailles de 2,5 km, et les tables communes
#   tiles/1/x-y.bin      256 × 256 mailles de 1,2 km
#   tiles/0/x-y.bin      256 × 256 mailles de 622 m, complétant la tuile de niveau 1 qui la contient
import shutil

import numpy as np
from codec import halve, nibbles, refine, residual, step_map, two_bytes, up, write, zigzag
from grid import H8, PX, TILES, W8, WORK, X0, Y1, to_ll
from scipy.ndimage import distance_transform_edt, gaussian_filter

T = 256
# niveau : côté des blocs, puis (finesse, pas mini, pas maxi) sur terre et en mer
QUALITY = {
    4: (16, (24, 0.5, 16), (8, 2, 48)),
    3: (16, (20, 0.5, 16), (6, 3, 64)),
    2: (16, (16, 0.5, 16), (4, 4, 80)),
    1: (16, (16, 0.5, 16), (4, 5, 80)),
    0: (32, (12, 0.5, 24), (2.5, 6, 96)),
}
SLOPE_156M, SLOPE_78M, SLOPE_39M = 3, 5, 10  # pente moyenne, en degrés, à partir de laquelle ce détail est fourni (detail.py)


def blocks(a, n=128):
    "ordre par blocs : les mailles voisines restent proches dans le fichier"
    return [a[y : y + n, x : x + n] for y in range(0, a.shape[0], n) for x in range(0, a.shape[1], n)]


# --- sources
h = np.load(WORK / "dem_raw.npy")
cls = np.load(WORK / "cls.npy")
hole = np.isnan(h)
if hole.any():
    h = h[tuple(distance_transform_edt(hole, return_distances=False, return_indices=True))]
sea = cls == 0
lon, lat = to_ll.transform(*np.meshgrid(X0 + (np.arange(W8 // 16) + 0.5) * PX * 16, Y1 - (np.arange(H8 // 16) + 0.5) * PX * 16))
below = ((lon > 43) & (lat < 52) & (lat > 36)) | ((lon > 35) & (lon < 36.3) & (lat < 33.6))  # terres sous le niveau de la mer
below = np.repeat(np.repeat(below, 16, 0), 16, 1)
h = np.where(sea, np.minimum(h, -1.5), np.where(below, h, np.maximum(h, 0.5))).astype(np.float32)

river = np.load(WORK / "rivers.npy").astype(np.float32) / 255
river[sea | (cls == 13)] = 0
s = 255 - np.load(WORK / "landfrac.npy").astype(np.int32)
k = np.load(WORK / "lakefrac.npy").astype(np.int32)
s = np.where((s >= 128) | (k == 0), s, 0)
water = (s - np.where(s > 0, 0, k)).astype(np.float32) / 255  # 1 mer, 0 terre, -1 lac


def water7(a):
    return (np.round(a * 7) + 7).astype(np.uint8)


def river7(a):
    return np.round(a * 7).astype(np.uint8)


# --- relief
H, S = [h], [sea.astype(np.float32)]
for _ in range(5):
    H.append(halve(H[-1]))
    S.append(halve(S[-1]))
rec = np.round(4 * H[5]).astype(np.int32)
first = two_bytes(np.diff(rec, axis=1, prepend=0))
steps, res = {}, {}
for l in (4, 3, 2, 1, 0):
    B, land, wet = QUALITY[l]
    steps[l] = step_map(H[l], S[l], B, land, wet)
    q, rec = residual(H[l], up(rec), steps[l], B)
    res[l] = zigzag(q)
    assert res[l].max() < (256 if l < 3 else 65536)
err = rec / 4 - h
print(f"relief : erreur moyenne {np.sqrt((err[~sea] ** 2).mean()):.1f} m sur terre, {np.sqrt((err[sea] ** 2).mean()):.1f} m en mer")
patch = np.pad(rec, ((0, -H8 % 64), (0, 0)), mode="edge").reshape(-1, 64, W8 // 64, 64)
low, high = patch.min((1, 3)) // 4, -(-patch.max((1, 3)) // 4)


# --- où fournir un détail plus fin que 622 m (detail.py) : 156 m partout en Europe, davantage selon la pente moyenne
def squares(a):
    "moyenne par carré de 10 km"
    return np.pad(a, ((0, -H8 % 64), (0, 0))).reshape(-1, 16, W8 // 16, 16).mean((1, 3), dtype=np.float32)


def quarters(a):
    "un bit par quart de carré"
    a = a.astype(np.uint8)
    return a[::2, ::2] | (a[::2, 1::2] << 1) | (a[1::2, ::2] << 2) | (a[1::2, 1::2] << 3)


gy, gx = np.gradient(np.maximum(rec / 4, 0), PX)
slope = squares(np.where(sea, 0, np.degrees(np.arctan(np.hypot(gx, gy)))))
europe = squares(~sea & ~np.load(WORK / "hors.npy")) > 0
near = distance_transform_edt(~europe) < 10  # l'Europe et 100 km alentour
crags = (slope > SLOPE_39M) & near
steep = (halve(slope) > SLOPE_78M) | (halve(crags.astype(float)) > 0)
there = (
    (halve(halve(slope)) > SLOPE_156M) | (halve(steep.astype(float)) > 0) | (halve(halve((near & (squares(~sea) > 0)).astype(float))) > 0)
)
there, crags = (there | (quarters(steep) << 1)).astype(np.uint8), quarters(crags)
np.save(WORK / "there.npy", there)
np.save(WORK / "crags.npy", crags)
print(f"détail : {(there > 0).sum()} carrés de 40 km, {steep.sum()} de 20 km, {np.bitwise_count(crags).sum()} de 10 km")

# --- aperçu : milieu dominant de chaque maille de 2,5 km, et le second s'il change vraiment la couleur moyenne
part = np.stack([halve(halve((cls == c).astype(np.float32))) for c in range(14)])
order = np.argsort(-part, axis=0, kind="stable")
c1, c2 = order[0].astype(np.uint8), order[1].astype(np.uint8)
p1, p2 = np.take_along_axis(part, order[:1], 0)[0], np.take_along_axis(part, order[1:2], 0)[0]
TONES = "8fa79a 22503a 4c7a33 356333 3f6b47 6a9742 53803f 84b253 88904f b7bc7b 5c9c84 9c958a f1f7fb 2f6f92".split()
tone = np.array([[int(t[i : i + 2], 16) for i in (0, 2, 4)] for t in TONES], np.float32)
gap = np.sqrt(((tone[:, None] - tone[None]) ** 2).mean(-1))
wet1, wet2 = np.isin(c1, (0, 13)), np.isin(c2, (0, 13))
share = p2 / (p1 + p2)
second = ~wet2 & (p2 > 0) & (wet1 | ((share > 0.12) & (share * gap[c1, c2] > 9)))
c2 = np.where(second, c2, 0)

shutil.rmtree(TILES, ignore_errors=True)
clim = np.load(WORK / "climate.npy")
away = gaussian_filter(np.load(WORK / "hors.npy").reshape(215, 32, 256, 32).mean((1, 3)), 2.2)
w2, r2 = water7(halve(halve(water))), np.round(15 * np.sqrt(halve(halve(river)))).astype(np.uint8)
total = write(
    "overview",
    first,
    *(steps[l].tobytes() for l in (4, 3, 2, 1, 0)),
    *(two_bytes(res[l]) for l in (4, 3)),
    *(b.astype(np.uint8).tobytes() for b in blocks(res[2])),
    *(nibbles(b) for a in (c1, c2, w2, r2) for b in blocks(a)),
    np.dstack([clim, (away * 255).round().astype(np.uint8)]).tobytes(),
    np.load(WORK / "reg.npy").tobytes(),
    two_bytes(low),
    two_bytes(high),
    there.tobytes(),
    nibbles(crags),
)
print(f"aperçu : {total / 1e6:.2f} Mo")

# --- tuiles
P, w1, r1 = cls[::2, ::2], water7(halve(water)), river7(halve(river))
sizes = []
for y in range(0, H8 // 2, T):
    for x in range(0, W8 // 2, T):
        z = np.s_[y : y + T, x : x + T]
        edge = np.s_[max(0, y - 2) : y + T + 2, max(0, x - 2) : x + T + 2]  # deux mailles de marge pour prédire le niveau 0
        sizes.append(write(f"1/{x // T}-{y // T}", res[1][edge].astype(np.uint8).tobytes(), nibbles(P[z]), nibbles(w1[z]), nibbles(r1[z])))
print(
    f"niveau 1 : {len(sizes)} tuiles, {sum(sizes) / 1e6:.2f} Mo, {np.mean(sizes) / 1e3:.0f} ko en moyenne, {max(sizes) / 1e3:.0f} au plus"
)

w0, r0 = water7(water), river7(river)
sizes = []
for y in range(0, H8, T):
    for x in range(0, W8, T):
        z = np.s_[y : y + T, x : x + T]
        sizes.append(write(f"0/{x // T}-{y // T}", res[0][z].astype(np.uint8).tobytes(), *refine(cls[z]), nibbles(w0[z]), nibbles(r0[z])))
print(
    f"niveau 0 : {len(sizes)} tuiles, {sum(sizes) / 1e6:.2f} Mo, {np.mean(sizes) / 1e3:.0f} ko en moyenne, {max(sizes) / 1e3:.0f} au plus"
)

# références pour check.mjs, qui vérifie le décodeur
np.save(WORK / "check_h.npy", rec.astype(np.int16))
np.save(WORK / "check_c.npy", (cls | (np.round(r0 * 15 / 7).astype(np.uint8) << 4)).astype(np.uint8))
np.save(WORK / "check_w.npy", w0)
