# LC100 (100 m) -> comptage des classes par maille de 622 m (16 echantillons par maille)
import numpy as np, rasterio, time
from concurrent.futures import ProcessPoolExecutor
from rasterio.vrt import WarpedVRT
from rasterio.enums import Resampling
from grid import *

CODES = [200, 111, 113, 112, 114, 115, 116, 121, 123, 122, 124, 125, 126, 30, 20, 40, 90, 100, 60, 70, 80, 50, 0, 255]
ROWS = 160
OS = 4


def job(r):
    n = min(ROWS, H8 - r)
    with (
        rasterio.open(DATA / "lc100_2019.tif") as d,
        WarpedVRT(
            d,
            crs=CRS_R,
            transform=transform(1 / OS, 0, r * OS),
            width=W8 * OS,
            height=n * OS,
            resampling=Resampling.nearest,
            warp_mem_limit=256,
            tolerance=0.05,
        ) as v,
    ):
        a = v.read(1)
    out = np.zeros((len(CODES), n, W8), np.uint8)
    for i, c in enumerate(CODES):
        m = a == c
        if m.any():
            out[i] = m.reshape(n, OS, W8, OS).sum((1, 3))
    return r, out


if __name__ == "__main__":
    t = time.time()
    mm = np.lib.format.open_memmap(WORK / "counts.npy", "w+", np.uint8, (len(CODES), H8, W8))
    with ProcessPoolExecutor() as ex:
        for r, o in ex.map(job, range(0, H8, ROWS)):
            mm[:, r : r + o.shape[1]] = o
    mm.flush()
    print("comptage des classes", round(time.time() - t), "s")
