# Carte des classes 8192x6880 : villes effacees, types de foret inconnus resolus par le voisinage
import numpy as np, time, json
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.special import ndtr
import shapefile
from rasterio.features import rasterize
from grid import *

t0 = time.time()


def log(*a):
    print(f"[{time.time() - t0:5.1f}s]", *a, flush=True)


C = np.load(WORK / "counts.npy", mmap_mode="r")
g = lambda *i: np.sum([C[k].astype(np.uint8) for k in i], 0).astype(np.uint8)
sea = g(0, 22, 23)
unkC = g(6)
unkO = g(12)
urb = g(21)
wat = g(20)
F = {1: g(1, 2), 2: g(3, 4), 3: g(5), 4: g(7, 8), 5: g(9, 10), 6: g(11), 7: g(13, 17), 8: g(14), 9: g(15), 10: g(16), 11: g(18), 12: g(19)}
log("groupes")
# --- Caspienne -> mer interieure
s = shapefile.Reader(DATA / "ne" / "ne_10m_geography_marine_polys.shp")
shp = []
for sr in s.iterShapeRecords():
    if "Caspian" in (sr.record.as_dict().get("name") or ""):
        parts = list(sr.shape.parts) + [len(sr.shape.points)]
        for a, b in zip(parts[:-1], parts[1:]):
            P = np.array(sr.shape.points[a:b])
            x, y = to_xy.transform(P[:, 0], P[:, 1])
            shp.append({"type": "Polygon", "coordinates": [list(zip(x, y))]})
            break
casp = rasterize(shp, out_shape=(H8 // 4, W8 // 4), transform=transform(4), all_touched=True).astype(np.float32)
casp = gaussian_filter(casp, 4) > 0.12
casp = np.repeat(np.repeat(casp, 4, 0), 4, 1)
sea = np.where(casp, sea + wat, sea).astype(np.uint8)
wat = np.where(casp, 0, wat).astype(np.uint8)
log("caspienne", int(casp.sum()))
rng = np.random.default_rng(7)


def noise(sig):
    n = gaussian_filter(rng.standard_normal((H8, W8), dtype=np.float32), sig, mode="wrap")
    return n / n.std()


def gumbel():
    z = 0.75 * noise(3.0) + 0.55 * noise(1.1)
    z /= z.std()
    u = np.clip(ndtr(z), 1e-6, 1 - 1e-6)
    return (-np.log(-np.log(u))).astype(np.float32)


def down(a, k=4):
    return a.reshape(H8 // k, k, W8 // k, k).mean((1, 3), dtype=np.float32)


def up(a, k=4):
    return np.asarray(Image.fromarray(a.astype(np.float32)).resize((W8, H8), Image.BILINEAR))


def local(a, s1=3, s2=12, w2=0.12):
    d = down(a)
    return gaussian_filter(d, s1) + w2 * gaussian_filter(d, s2) + 1e-5 * gaussian_filter(d, 60)


# --- types de foret inconnus
known = {0: F[1] + F[4], 1: F[2] + F[5], 2: F[3] + F[6]}
best = None
for k in range(3):
    sc = np.log(up(local(known[k])) + 1e-9) + 0.8 * gumbel()
    if best is None:
        best, typ = sc, np.zeros((H8, W8), np.uint8)
    else:
        m = sc > best
        best = np.where(m, sc, best)
        typ[m] = k
log("types foret")
for k in range(3):
    F[1 + k] = F[1 + k] + np.where(typ == k, unkC, 0).astype(np.uint8)
    F[4 + k] = F[4 + k] + np.where(typ == k, unkO, 0).astype(np.uint8)
# --- remplissage des villes par la couverture alentour (hors urbain, eau et glace : une ville de vallee ne devient pas un glacier)
best = None
for c in range(1, 12):
    sc = np.log(up(local(F[c])) + 1e-9) + gumbel()
    if best is None:
        best, fill = sc, np.full((H8, W8), c, np.uint8)
    else:
        m = sc > best
        best = np.where(m, sc, best)
        fill[m] = c
log("remplissage urbain")
for n, a in (("typ", typ), ("fill", fill), ("casp", casp)):  # repris par detail.py
    np.save(WORK / f"{n}.npy", a)
# --- surfaces en Europe geographique, a partir des fractions a 100 m
eu = ~np.load(WORK / "hors.npy")
km = PX * PX / 16 / 1e6
area = {}
for c in range(1, 13):
    area[c] = float((F[c][eu].sum(dtype=np.int64) + urb[eu & (fill == c)].sum(dtype=np.int64)) * km)
area[13] = float(wat[eu].sum(dtype=np.int64) * km)
st = {
    "aires_km2": area,
    "terres_km2": sum(area.values()),
    "urbain_km2": float(urb[eu].sum(dtype=np.int64) * km),
    "foret_type_inconnu_km2": float((unkC[eu].sum(dtype=np.int64) + unkO[eu].sum(dtype=np.int64)) * km),
}
json.dump(st, open(SRC / "stats.json", "w"), indent=1)
# --- classe dominante (lissage leger pour eviter le mouchetis)
best = np.zeros((H8, W8), np.float32)
cls = np.zeros((H8, W8), np.uint8)
for c in range(1, 13):
    sc = gaussian_filter((F[c] + np.where(fill == c, urb, 0)).astype(np.float32), 0.62)
    m = sc > best
    best = np.where(m, sc, best)
    cls[m] = c
lake = gaussian_filter(wat.astype(np.float32), 0.45)
cls[(lake >= 7.2) & (lake > best)] = 13
cls[sea >= 8] = 0
rest = (cls == 0) & (sea < 8)
cls[rest] = fill[rest]
log("dominante, restes", int(rest.sum()))
np.save(WORK / "cls.npy", cls)
# fraction de terre (cote lisse) et de lac
np.save(WORK / "landfrac.npy", ((16 - sea) * (255 / 16)).round().astype(np.uint8))
np.save(WORK / "lakefrac.npy", (wat * (255 / 16)).round().astype(np.uint8))
names = ["mer", "conif", "feuil", "mixte", "conifO", "feuilO", "mixteO", "prairie", "lande", "culture", "humide", "roche", "glace", "lac"]
n = np.bincount(cls.ravel(), minlength=14)
land = n[1:].sum()
for i, k in enumerate(names):
    print(f"{i:2d} {k:8s} {n[i] * PX * PX / 1e12:7.3f} Mkm2  {100 * n[i] / land:5.1f}% des terres")
print("urbain efface: %.0f km2" % (urb.sum(dtype=np.int64) / 16 * PX * PX / 1e6), "mailles a majorite urbaine", int((urb > 8).sum()))
log("fin")
