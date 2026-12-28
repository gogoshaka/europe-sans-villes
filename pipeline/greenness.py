# Indice de verdeur regional (Blue Marble NG) + latitude, 256x215
import numpy as np
from PIL import Image
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from scipy.ndimage import gaussian_filter
from grid import *

a = np.array(Image.open(DATA / "bmng_W.png").convert("RGB"))
b = np.array(Image.open(DATA / "bmng_E.png").convert("RGB"))
bm = np.concatenate([a, b], 1).astype(np.float32) / 255
W, H, k = 1024, 860, 8
o = np.zeros((3, H, W), np.float32)
for i in range(3):
    reproject(
        bm[..., i],
        o[i],
        src_transform=from_origin(-50, 74, 0.02, 0.02),
        src_crs="EPSG:4326",
        dst_transform=transform(k),
        dst_crs=CRS_R,
        resampling=Resampling.average,
    )
c = np.load(WORK / "cls.npy").reshape(H, k, W, k)
frac = lambda S: np.isin(c, S).mean((1, 3), dtype=np.float32)
opn = frac([7, 8, 9, 4, 5, 6])
land = 1 - frac([0, 13])
r, g, bl = o
n = (g - r) / (g + r + 0.02)
ok = np.where(bl > 0.42, 0.0, 1.0) * np.where(r + g < 0.16, 0.05, 1.0)


def nconv(w, s):
    return gaussian_filter(n * w, s), gaussian_filter(w, s)


wo = opn**2 * ok
wa = land**3 * ok
num = den = 0
for w, s, q in ((wo, 7, 1.0), (wo, 20, 0.08), (wa, 14, 0.05), (wa, 60, 0.004), (wa, 200, 0.0004)):
    x, y = nconv(w, s)
    num = num + q * x
    den = den + q * y
idx = num / (den + 1e-9)
v = gaussian_filter(np.clip((idx + 0.10) / 0.30, 0, 1), 5)
X, Y = np.meshgrid(X0 + (np.arange(256) + 0.5) * PX * 32, Y1 - (np.arange(215) + 0.5) * PX * 32)
lo, la = to_ll.transform(X, Y)
out = np.stack([(v.reshape(215, 4, 256, 4).mean((1, 3)) * 255).round(), ((la - 25) / 50 * 255).clip(0, 255).round()], -1).astype(np.uint8)
np.save(WORK / "climate.npy", out)
print("verdeur écrite")
