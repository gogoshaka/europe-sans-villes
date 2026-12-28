# Assemble les couches compressées dans layers/*.bin
import zlib
import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter
from codec import *
from grid import *


def put(n, a):
    z = zlib.compress(a.tobytes(), 9)
    (LAYERS / f"{n}.bin").write_bytes(z)
    print(f"{n:6s} {len(z) / 1e6:6.3f} Mo", flush=True)
    return len(z)


h = np.load(WORK / "dem_raw.npy")
cls = np.load(WORK / "cls.npy")
m = np.isnan(h)
if m.any():
    i = distance_transform_edt(m[:300, -600:], return_distances=False, return_indices=True)
    s = h[:300, -600:]
    h[:300, -600:] = s[tuple(i)]
sea = cls == 0
X = X0 + (np.arange(W8 // 16) + 0.5) * PX * 16
Y = Y1 - (np.arange(H8 // 16) + 0.5) * PX * 16
lo, la = to_ll.transform(*np.meshgrid(X, Y))
up16 = lambda a: np.repeat(np.repeat(a, 16, 0), 16, 1)
keep = up16(((lo > 43) & (la < 52) & (la > 36)) | ((lo > 35) & (lo < 36.3) & (la < 33.6)))
h = np.where(sea, np.minimum(h, -1.5), np.where(keep, h, np.maximum(h, 0.5))).astype(np.float32)


def encode(ka, kas, kb, kbs):
    a = h.reshape(H8 // 2, 2, W8 // 2, 2).mean((1, 3))
    sa = sea.reshape(H8 // 2, 2, W8 // 2, 2).mean((1, 3))
    Ra = relief(a, B)
    sfa = sa.reshape(H8 // 32, 16, W8 // 32, 16).mean((1, 3))
    qa = quant(np.where(sfa > 0.98, np.clip(Ra / kas, 1, 48), np.clip(Ra / ka, 0.25, 12)))
    rec, o, e = enc(np.round(a * U).astype(np.int32), (LEV * U).astype(np.int32)[qa], B, 128)
    ua = upsample(rec.astype(np.float32) / U)
    d = h - ua
    Rb = relief(h, 32)
    sfb = sea.reshape(H8 // 32, 32, W8 // 32, 32).mean((1, 3))
    qb = quant(np.where(sfb > 0.98, np.clip(Rb / kbs, 6, 96), np.clip(Rb / kb, 0.5, 24)))
    sb = LEV[qb].astype(np.float32)
    S = np.repeat(np.repeat(sb, 32, 0), 32, 1)
    q = np.sign(d) * np.floor(np.abs(d) / S + 0.38)
    r = h - (ua + q * S)  # zone morte elargie
    q = q.clip(-127, 127).astype(np.int32)
    z = np.where(q >= 0, 2 * q, -2 * q - 1).astype(np.uint8)
    print(
        f"relief : erreur moyenne {np.sqrt((r[~sea] ** 2).mean()):.1f} m sur terre, {np.sqrt((r[sea] ** 2).mean()):.1f} m en mer",
        flush=True,
    )
    return dict(base=o, esc=e.astype(np.int16), qa=qa, det=tile_order(z, 128), qb=qb)


r = encode(30, 10, 12, 2.5)
tot = put("hbase", r["base"]) + put("hesc", r["esc"]) + put("hqa", r["qa"]) + put("hdet", r["det"]) + put("hqb", r["qb"])
n4 = lambda q: (q[::2] | (q[1::2] << 4)).astype(np.uint8)
tot += put("cls", n4(tile_order(cls, 128)))
riv = np.load(WORK / "rivers.npy")
riv = np.where((cls == 0) | (cls == 13), 0, riv)
tot += put("riv", n4(tile_order(np.round(riv / 17).astype(np.uint8), 128)))
lf = np.load(WORK / "landfrac.npy").astype(np.int32)
lk = np.load(WORK / "lakefrac.npy").astype(np.int32)
sea = 255 - lf
sea = np.where((sea >= 128) | (lk == 0), sea, 0)
lk = np.where(sea > 0, 0, lk)
w = 16 + np.round(sea * 15 / 255).astype(np.int32) - np.round(lk * 15 / 255).astype(np.int32)
tot += put("wat", tile_order(w.astype(np.uint8), 128))
cl = np.load(WORK / "climate.npy")
ho = gaussian_filter(np.load(WORK / "hors.npy").reshape(215, 32, 256, 32).mean((1, 3)), 2.2)
tot += put("clim", np.concatenate([cl, (ho * 255).round().astype(np.uint8)[..., None]], -1))
print("total %.2f Mo" % (tot / 1e6))
