# Raster 512x430 des régions naturelles (massifs, plaines, îles, mers) -> noms français
import shapefile, numpy as np, json, zlib
from shapely.geometry import shape
from rasterio.features import rasterize
from scipy.ndimage import distance_transform_edt
from grid import *

FIX = {
    "Apennin ligure": "Apennins",
    "Böhmerwald": "Forêt de Bohême",
    "Montagnes des Tatras": "Tatras",
    "Alföld": "Grande Plaine hongroise",
    "Plaine d'Europe du Nord": "Grande plaine européenne",
    "Fasta Åland": "Îles Åland",
    "Frisian": "Îles de la Frise",
    "Prydniprovs'ka Vysochyna": "Plateau du Dniepr",
    "Bol'shezemel'skaya Tundra": "Toundra de Bolchezemelskaïa",
    "chaîne pontique": "Chaîne pontique",
    "monts Taurus": "Monts Taurus",
    "plateau de la Volga": "Plateau de la Volga",
    "delta de la Volga": "Delta de la Volga",
    "delta du Danube": "Delta du Danube",
    "péninsule Ibérique": "Péninsule Ibérique",
    "îles Britanniques": "Îles Britanniques",
    "îles Féroé": "Îles Féroé",
    "désert de Syrie": "Désert de Syrie",
    "Monts Cambriens": "Monts Cambriens",
    "Atlas tellien": "Atlas tellien",
    "Sudètes": "Sudètes",
    "Plateau central de Russie": "Plateau central de Russie",
    "Kolgouïev": "Île Kolgouïev",
    "Île Jan Mayen": "Île Jan Mayen",
    "océan Atlantique": "Océan Atlantique",
}
SKIP = {
    "Azov height",
    "Alaska",
    "Laponie",
    "Bretagne",
    "Normandie",
    "Carélie",
    "Crimée",
    "île Wrangel",
    "îles Aléoutiennes",
    "Côte du Levant",
    "Dalmatie",
    "Hébrides extérieures",
}


def polys(g):
    for p in getattr(g, "geoms", [g]):
        b = p.bounds
        if b[2] < -45 or b[0] > 85 or b[3] < 25 or b[1] > 80:
            continue
        q = p.segmentize(0.3)
        X = np.array(q.exterior.coords)
        X[:, 0] = X[:, 0].clip(-60, 100)
        X[:, 1] = X[:, 1].clip(10, 84)
        x, y = to_xy.transform(X[:, 0], X[:, 1])
        yield {"type": "Polygon", "coordinates": [list(zip(x, y))]}


W, H = 512, 430


def layer(f, ok):
    out = []
    for sr in shapefile.Reader(f).iterShapeRecords():
        d = {k.lower(): v for k, v in sr.record.as_dict().items()}
        if not ok(d):
            continue
        n = (d.get("name_fr") or d["name"]).strip()
        if n in SKIP:
            continue
        n = FIX.get(n, n)
        n = n[0].upper() + n[1:]
        P = list(polys(shape(sr.shape.__geo_interface__)))
        if not P:
            continue
        m = rasterize(
            P, out_shape=(H, W), transform=transform(16), all_touched=(d.get("featurecla") or "").lower() in ("island", "island group")
        ).astype(bool)
        if m.sum() > 3:
            out.append((int(m.sum()), n, m))
    return sorted(out, key=lambda t: -t[0])


land = layer(
    DATA / "ne" / "ne_10m_geography_regions_polys.shp",
    lambda d: (
        d["featurecla"] in ("Range/mtn", "Island", "Island group", "Plain", "Lowland", "Plateau", "Desert", "Delta", "Tundra", "Pen/cape")
        and d["scalerank"] <= 6
    ),
)
sea = layer(DATA / "ne" / "ne_10m_geography_marine_polys.shp", lambda d: d["scalerank"] <= 6)
cl = np.load(WORK / "cls.npy").reshape(H, 16, W, 16)
isl = (cl == 0).mean((1, 3)) > 0.5
R = np.zeros((H, W), np.uint8)
names = [""]
for L, mask in ((land, ~isl), (sea, isl)):
    T = np.zeros((H, W), np.uint8)
    for _, n, m in L:
        if n not in names:
            names.append(n)
        T[m] = names.index(n)
    if mask is isl:
        i = distance_transform_edt(T == 0, return_distances=False, return_indices=True)
        T = T[tuple(i)]
    R[mask] = T[mask]
print(len(names) - 1, "noms")
open(LAYERS / "reg.bin", "wb").write(zlib.compress(R.tobytes(), 9))
json.dump(names, open(SRC / "names.json", "w", encoding="utf8"), ensure_ascii=False)
