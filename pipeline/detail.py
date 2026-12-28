# Détail plus fin que 622 m : relief (Copernicus DEM), milieux et cours d'eau, en tuiles de 256 × 256 mailles
#   tiles/311m/x-y.bin   autonome, avec ses milieux et ses cours d'eau
#   tiles/156m/x-y.bin   complète la tuile de 311 m qui la contient, avec ses milieux
#   tiles/78m/x-y.bin    complète la tuile de 156 m, relief seul
#   tiles/39m/x-y.bin    complète la tuile de 78 m, relief seul
# Chaque tuile a 4 mailles de marge pour le filtrage. pack.py choisit les carrés ; décodeur : addFine dans src/data.js
# Télécharge 23 Go d'altitudes dans pipeline/data. Pour un essai : python detail.py ouest sud est nord
import json
import os
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np
import rasterio
import requests
from codec import halve, nibbles, refine, residual, step_map, two_bytes, up, write, zigzag
from download import get
from grid import CRS_R, DATA, H8, PX, W8, WORK, X0, Y1, to_ll, transform
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import reproject
from rasterio.windows import Window
from scipy.ndimage import binary_dilation, gaussian_filter, gaussian_filter1d

T, G = 256, 4  # côté d'une tuile et marge
S = T + 2 * G
B = 16
# finesse, pas mini, pas maxi (voir codec.step_map), par niveau, puis en mer
LAND = {-1: (9, 1, 24), -2: (12, 0.5, 20), -3: (14, 0.5, 16), -4: (14, 0.5, 12)}
WATER = (4, 4, 80)

# codes LC100 → milieux de la carte ; 14 et 15 : forêt de type inconnu, 16 : bâti
CODES = {111: 1, 113: 1, 112: 2, 114: 2, 115: 3, 121: 4, 123: 4, 122: 5, 124: 5, 125: 6, 30: 7, 100: 7, 20: 8, 40: 9, 90: 10}
CODES |= {60: 11, 70: 12, 80: 13, 116: 14, 126: 15, 50: 16}
LUT = np.zeros(256, np.uint8)
LUT[list(CODES)] = list(CODES.values())


# --- modèle d'altitude : un fichier par degré carré, 1200 lignes à 90 m, 3600 à 30 m
def dem(la, lo, res):
    n = f"Copernicus_DSM_COG_{res // 3}_{'S' if la < 0 else 'N'}{abs(la):02d}_00_{'W' if lo < 0 else 'E'}{abs(lo):03d}_00_DEM"
    return f"https://copernicus-dem-{res}m.s3.amazonaws.com/{n}/{n}.tif", DATA / f"dem{res}" / f"{n}.tif"


def bounds(x, y):
    "latitudes et longitudes extrêmes de la tuile de 311 m (x, y)"
    X, Y = np.meshgrid(x * 128 + np.linspace(-2.5, 130.5, 60), y * 128 + np.linspace(-2.5, 130.5, 60))
    lon, lat = to_ll.transform(X0 + X * PX, Y1 - Y * PX)
    return lat.min() - 0.01, lat.max() + 0.01, lon.min() - 0.01, lon.max() + 0.01


def degrees(x, y):
    a0, a1, b0, b1 = (int(np.floor(v)) for v in bounds(x, y))
    return [(a, b) for a in range(a0, a1 + 1) for b in range(b0, b1 + 1)]


def heights(x, y, k):
    "altitudes de la tuile et de sa marge, à k mailles par maille de 622 m"
    a0, a1, b0, b1 = bounds(x, y)
    res = 30 if k > 8 else 90
    R = 108000 // res
    rows = []
    for a in range(int(np.floor(a1)), int(np.floor(a0)) - 1, -1):
        r0, r1 = max(0, int((a + 1 - a1) * R)), min(R, int(np.ceil((a + 1 - a0) * R)) + 1)
        row, C = [], None
        for b in range(int(np.floor(b0)), int(np.floor(b1)) + 1):
            path = dem(a, b, res)[1]
            d = rasterio.open(path) if path.exists() else None  # rien en pleine mer
            C = C or (d and d.width)
            row.append((b, d))
        C = C or R
        out = []
        for b, d in row:
            c0, c1 = max(0, int((b0 - b) * C)), min(C, int(np.ceil((b1 - b) * C)) + 1)
            out.append(d.read(1, window=Window(c0, r0, c1 - c0, r1 - r0)) if d else np.zeros((r1 - r0, c1 - c0), np.float32))
        rows.append((C, np.concatenate(out, 1)))
    W = max(C for C, _ in rows)
    n = max(a.shape[1] * W // C for C, a in rows)
    left, top = int(b0 // 1) + int((b0 % 1) * W) / W, int(a1 // 1) + 1 - int((1 - a1 % 1) * R) / R
    grid = []
    for C, a in rows:  # la source a moins de colonnes vers le nord
        if C < W:
            u = np.clip((left - int(b0 // 1) + np.arange(n) / W) * C - int((b0 % 1) * C), 0, a.shape[1] - 1.001)
            i, f = u.astype(int), (u % 1).astype(np.float32)
            a = a[:, i] * (1 - f) + a[:, i + 1] * f
        grid.append(a[:, :n])
    m = min(a.shape[1] for a in grid)
    out = np.zeros((k * 132, k * 132), np.float32)
    reproject(
        np.concatenate([a[:, :m] for a in grid]),
        out,
        src_transform=from_origin(left - 0.5 / W, top + 0.5 / R, 1 / W, 1 / R),
        src_crs="EPSG:4326",
        dst_transform=transform(1 / k, (x * 128 - 2) * k, (y * 128 - 2) * k),
        dst_crs=CRS_R,
        resampling=Resampling.cubic,
    )
    return out


# --- milieux
def at(name, X, Y):
    "valeurs d'une couche de la carte (mailles de 622 m) à des positions données en mailles"
    a = np.load(WORK / f"{name}.npy", mmap_mode="r")
    X, Y = np.clip(X, 0, W8 - 1).astype(int), np.clip(Y, 0, H8 - 1).astype(int)
    return a[Y.min() : Y.max() + 1, X.min() : X.max() + 1][Y - Y.min(), X - X.min()]


def cover(x, y):
    "milieux en mailles de 78 m, villes remplacées comme dans classes.py ; bâti"
    n = 4 * S
    place = dict(crs=CRS_R, transform=transform(1 / 8, (x * 128 - 2) * 8, (y * 128 - 2) * 8), width=n, height=n)
    with rasterio.open(DATA / "lc100_2019.tif") as d, WarpedVRT(d, resampling=Resampling.nearest, **place) as v:
        a = LUT[v.read(1)]
    e = (np.arange(n) + 0.5) / 8 - 2
    X, Y = np.meshgrid(x * 128 + e, y * 128 + e)
    dx, dy = np.random.default_rng([x, y]).uniform(-0.6, 0.6, (2, n, n))  # contours irréguliers entre mailles de 622 m
    c = np.where(a == 16, at("fill", X + dx, Y + dy), a)
    c = np.where((a == 14) | (a == 15), np.where(a == 14, 1, 4) + at("typ", X + dx, Y + dy), c)
    c = np.where((c == 13) & at("casp", X, Y), 0, c)
    return c.astype(np.uint8), a == 16


def dominant(c):
    "milieu dominant par groupe de 2 × 2 mailles"
    best, out = 0, np.zeros((c.shape[0] // 2,) * 2, np.uint8)
    for k in np.unique(c):
        p = halve(gaussian_filter((c == k).astype(np.float32), 1.1))
        out[p > best] = k
        best = np.maximum(best, p)
    return out


def seabed(x, y):
    "altitude de la carte générale en mailles de 78 m, pour les fonds marins"
    e = (np.arange(4 * S) + 0.5) / 8 - 2.5
    X, Y = np.meshgrid(np.clip(x * 128 + e, 0, W8 - 1.001), np.clip(y * 128 + e, 0, H8 - 1.001))
    u, v, z = X % 1, Y % 1, lambda i, j: at("dem_raw", X + i, Y + j)
    return (z(0, 0) * (1 - u) + z(1, 0) * u) * (1 - v) + (z(0, 1) * (1 - u) + z(1, 1) * u) * v


# --- cours d'eau : les tracés de rivers.py, ramenés au fond des vallées
def simplify(p, tol=0.06):
    "points à garder pour ne pas s'écarter de plus de tol (Douglas-Peucker)"
    keep, todo = np.zeros(len(p), bool), [(0, len(p) - 1)]
    keep[[0, -1]] = True
    while todo:
        a, b = todo.pop()
        if b - a < 2:
            continue
        (dx, dy), v = p[b] - p[a], p[a + 1 : b] - p[a]
        n = np.hypot(dx, dy)
        e = np.abs(v[:, 0] * dy - v[:, 1] * dx) / n if n > 1e-9 else np.hypot(*v.T)
        k = a + 1 + int(e.argmax())
        if e[k - a - 1] > tol:
            keep[k] = True
            todo += [(a, k), (k, b)]
    return keep


def runs(ok):
    "suites d'indices consécutifs où ok est vrai"
    i = np.nonzero(ok)[0]
    return [r for r in np.split(i, np.nonzero(np.diff(i) > 1)[0] + 1) if len(r) > 1]


def smooth(p, s):
    return np.stack([gaussian_filter1d(p[:, k], s, mode="nearest") for k in (0, 1)], 1)


def streams(x, y, h):
    "octets : nombre de lignes, puis pour chacune nombre de points, largeur et points, en 1/64 de maille de 622 m ; h : mailles de 78 m"
    f = np.load(WORK / "streams.npz")
    P, Q, end = f["p"] - np.array([x * 128, y * 128]), f["q"], np.cumsum(f["n"])
    near = ((P > -4) & (P < 132)).all(1)
    R = 9
    dy, dx = np.mgrid[-R : R + 1, -R : R + 1]
    away = np.hypot(dx, dy) * PX / 8 * 0.035  # en plaine, on reste près du tracé d'origine
    lines = []
    for a, b in zip(end - f["n"], end):
        if b - a < 12:  # moins de 5 km : un simple tronçon isolé
            continue
        for run in runs(near[a:b]):
            p, q = P[a + run], Q[a + run]
            s = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]
            t = np.arange(0, max(s[-1], 0.41), 0.4)
            p, q = smooth(np.stack([np.interp(t, s, p[:, k]) for k in (0, 1)], 1), 1.5), np.interp(t, s, q)
            for _ in range(2):  # le point le plus bas à moins de 700 m
                c = np.clip(((p + 2) * 8).astype(int), R, len(h) - 1 - R)
                k = (h[c[:, 1, None, None] + dy, c[:, 0, None, None] + dx] + away).reshape(len(c), -1).argmin(1)
                low = (c + np.stack([dx.ravel()[k], dy.ravel()[k]], 1) + 0.5) / 8 - 2
                p = smooth(np.where(((p > -1) & (p < 129)).all(1)[:, None], low, p), 1.1)
            for r in runs(((p > -1.5) & (p < 129.5)).all(1)):
                z = p[r][simplify(p[r])]
                w = np.clip(8 * np.exp(q[r].mean() / 2), 60, 2400) / PX  # largeur probable, d'après le débit
                lines += [(w, z[i : i + 200]) for i in range(0, len(z) - 1, 199)]
    out = [np.array([len(lines)], "<u2").tobytes()]
    for w, z in lines:
        out += [bytes([len(z), min(255, round(w * 64))]), np.round(z * 64).astype("<i2").tobytes()]
    return b"".join(out)


# --- tuiles
def drown(h, c):
    "comme la page : la mer reste sous le niveau zéro"
    return np.where(c == 0, np.minimum(h, -4), h)


def coded(l, h, sea, pred, flat=False):
    "un niveau du relief : octets à écrire et altitude reconstruite ; en plaine, celle du niveau précédent suffit"
    steps = step_map(h, sea, B, LAND[l], WATER)
    q, rec = residual(h, pred, steps, B)
    if flat:
        steps, q, rec = 0 * steps, 0 * q, pred
    z = zigzag(q)
    assert z.max() < 256
    return steps.tobytes() + z.astype(np.uint8).tobytes(), rec


def job(x, y, there, crags):
    k = 16 if crags[4 * y : 4 * y + 4, 4 * x : 4 * x + 4].any() else 8
    h, (c, urban) = heights(x, y, k), cover(x, y)
    fine = lambda a: a if k == 8 else a.repeat(2, 0).repeat(2, 1)
    w = np.minimum(1, 2 * gaussian_filter(urban.astype(np.float32), 1.5))
    h += fine(w) * (gaussian_filter(h, k // 2) - h)  # le modèle mesure les toits : ils ne doivent pas se voir
    lon, lat = to_ll.transform(X0 + (x + 0.5) * 128 * PX, Y1 - (y + 0.5) * 128 * PX)
    if not (lon > 43 and 36 < lat < 52):  # près de la Caspienne, des terres sont sous le niveau de la mer
        h = np.maximum(h, 0.5)
    sea = c == 0
    if sea.any():
        sea = binary_dilation(sea, iterations=10, mask=sea | (c == 13))  # la source classe parfois le bord de mer en lac
        c[sea] = 0
        h = np.where(fine(sea), np.minimum(fine(seabed(x, y)), -1.5), h)
    # relief et part de mer par niveau, de -4 (39 m) à 2 (2,5 km)
    l0 = -4 if k == 16 else -3
    H, M = {l0: h.astype(np.float32)}, {l0: fine(sea).astype(np.float32)}
    for l in range(l0, 2):
        H[l + 1], M[l + 1] = halve(H[l]), halve(M[l])
    c = dominant(c)
    size, sums = [0, 0, 0, 0], {}

    def save(l, x, y, parts, rec, c):
        name = f"{NAME[l]}/{x}-{y}"
        size[-l - 1] += write(name, *parts)
        sums[name] = zlib.crc32(c.astype(np.uint8).tobytes(), zlib.crc32(rec.astype("<i2").tobytes()))  # pour check.mjs

    rec = np.round(4 * H[2]).astype(np.int32)
    parts = [two_bytes(np.diff(rec, axis=1, prepend=0))]
    for l in (1, 0, -1):
        p, rec = coded(-1, H[l], M[l], up(rec))
        parts.append(p)
    rec = drown(rec, c[::2, ::2])
    save(-1, x, y, (*parts, nibbles(c[::2, ::2]), streams(x, y, H[-3])), rec, c[::2, ::2])

    def children(l, x, y, rec, land, row, col):
        "les quatre tuiles du niveau l contenues dans (x, y), dont la marge commence en (row, col) ; rec, land : son relief, ses milieux"
        pred = up(rec)
        for q in range(4):
            i, j, a, b = 2 * x + q % 2, 2 * y + q // 2, G + T * (q // 2), G + T * (q % 2)
            if l == -2:
                here = j < there.shape[0] and there[j, i]
            elif l == -3:
                here = there[y, x] >> (1 + q) & 1
            else:
                here = crags[y, x] >> q & 1
            if not here:
                continue
            r, s = 2 * row + a, 2 * col + b
            z = np.s_[r : r + S, s : s + S]
            gy, gx = np.gradient(halve(halve(H[l][z])), PX * 2 ** (l + 2))
            flat = l == -2 and np.hypot(gx, gy).mean() < 0.03
            p, own = coded(l, H[l][z], M[l][z], pred[a : a + S, b : b + S], flat)
            k = c[z] if l == -2 else land.repeat(2, 0).repeat(2, 1)[a : a + S, b : b + S]
            own = drown(own, k)
            save(l, i, j, (p, *(refine(k) if l == -2 else ())), own, k)
            if l > -4:
                children(l - 1, i, j, own, k, r, s)

    children(-2, x, y, rec, c[::2, ::2], 0, 0)
    return size, sums


NAME = {-1: "311m", -2: "156m", -3: "78m", -4: "39m"}


def fetch(la, lo, res):
    url, path = dem(la, lo, res)
    if not path.exists() and requests.head(url, timeout=30).status_code != 404:
        get(url, path)


if __name__ == "__main__":
    there, crags = np.load(WORK / "there.npy"), np.load(WORK / "crags.npy")
    tiles = [(x, y) for y in range((there.shape[0] + 1) // 2) for x in range(64) if there[2 * y : 2 * y + 2, 2 * x : 2 * x + 2].any()]
    if zone := [float(v) for v in sys.argv[1:5]]:
        ll = [to_ll.transform(X0 + (x + 0.5) * 128 * PX, Y1 - (y + 0.5) * 128 * PX) for x, y in tiles]
        tiles = [t for t, (lo, la) in zip(tiles, ll) if zone[0] < lo < zone[2] and zone[1] < la < zone[3]]
    need = {(*d, 30 if crags[4 * y : 4 * y + 4, 4 * x : 4 * x + 4].any() else 90) for x, y in tiles for d in degrees(x, y)}
    print(f"{len(tiles)} tuiles de 80 km ; altitudes : {len(need)} fichiers d'un degré", flush=True)
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(lambda t: fetch(*t), sorted(need)))
    with ProcessPoolExecutor(min(12, os.cpu_count())) as ex:
        sizes, sums = zip(*ex.map(job, *zip(*tiles), [there] * len(tiles), [crags] * len(tiles)))
    for n, s in zip(NAME.values(), np.array(sizes).T):
        print(f"{n} : {s.sum() / 1e6:.1f} Mo")
    json.dump({k: v for s in sums for k, v in s.items()}, open(WORK / "check_detail.json", "w"))
