# ETOPO 2022 15" -> altitude/bathymetrie sur la grille 8192x6880
import os
import numpy as np, rasterio, time
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from grid import *

t0 = time.time()
L0, L1, B0, B1 = -45, 90, 15, 75
R = 240
M = np.full(((B1 - B0) * R, (L1 - L0) * R), np.nan, np.float32)
for f in sorted((DATA / "etopo").glob("*.tif")):
    with rasterio.open(f) as d:
        a = d.read(1)
        b = d.bounds
    r = round((B1 - b.top) * R)
    c = round((b.left - L0) * R)
    M[r : r + a.shape[0], c : c + a.shape[1]] = a
print("mosaique", M.shape, round(time.time() - t0, 1))
OUT = np.full((H8 * 2, W8 * 2), np.nan, np.float32)
reproject(
    M,
    OUT,
    src_transform=from_origin(L0, B1, 1 / R, 1 / R),
    src_crs="EPSG:4326",
    src_nodata=np.nan,
    dst_transform=transform(0.5),
    dst_crs=CRS_R,
    dst_nodata=np.nan,
    resampling=Resampling.cubic,
    num_threads=os.cpu_count(),
    warp_mem_limit=4096,
)
h = OUT.reshape(H8, 2, W8, 2).mean((1, 3))
print("nan", int(np.isnan(h).sum()), "min/max", np.nanmin(h), np.nanmax(h), round(time.time() - t0, 1))
np.save(WORK / "dem_raw.npy", h.astype(np.float32))
