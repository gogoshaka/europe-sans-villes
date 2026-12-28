# Masque "Europe geographique" : terres de la carte hors polygones Asie et Afrique de Natural Earth
import shapefile, numpy as np
from shapely.geometry import shape
from rasterio.features import rasterize
from grid import *

s = shapefile.Reader(DATA / "ne" / "ne_10m_geography_regions_polys.shp")
shp = []
for sr in s.iterShapeRecords():
    d = sr.record.as_dict()
    if d["FEATURECLA"] == "Continent" and d["NAME_EN"] in ("Asia", "Africa"):
        g = shape(sr.shape.__geo_interface__)
        for p in getattr(g, "geoms", [g]):
            b = p.bounds
            if b[2] < -40 or b[0] > 100 or b[3] < 20:
                continue
            q = p.segmentize(0.25)
            X = np.array(q.exterior.coords)
            X = X[(X[:, 1] > 5)]
            X[:, 0] = X[:, 0].clip(-60, 110)
            x, y = to_xy.transform(X[:, 0], X[:, 1])
            if len(x) > 3:
                shp.append({"type": "Polygon", "coordinates": [list(zip(x, y))]})
hors = rasterize(shp, out_shape=(H8 // 2, W8 // 2), transform=transform(2)).astype(bool)
hors = np.repeat(np.repeat(hors, 2, 0), 2, 1)
np.save(WORK / "hors.npy", hors)
print("masque Europe écrit")
