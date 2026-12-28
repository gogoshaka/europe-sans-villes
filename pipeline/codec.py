# Compression du relief : base 4096 par prédiction MED, puis détail 8192 quantifié selon le relief local.
# Le décodeur correspondant est dans src/data.js.
import numpy as np
from numba import njit, prange
from scipy.ndimage import maximum_filter

U = 4
B = 16


def relief(a, b):
    H, W = a.shape
    bl = a.reshape(H // b, b, W // b, b)
    R = bl.max((1, 3)) - bl.min((1, 3))
    return 0.5 * R + 0.5 * maximum_filter(R, 3)


LEV = np.array([0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96])


def quant(s):
    return np.abs(np.log(s[..., None]) - np.log(LEV)).argmin(-1).astype(np.uint8)


@njit(cache=True)
def enc(hq, st, B, T):
    H, W = hq.shape
    rec = np.zeros((H, W), np.int32)
    out = np.empty(H * W, np.uint8)
    esc = [0]
    n = 0
    for ty in range(0, H, T):
        for tx in range(0, W, T):
            for y in range(ty, min(ty + T, H)):
                for x in range(tx, min(tx + T, W)):
                    a = rec[y, x - 1] if x > 0 else (rec[y - 1, x] if y > 0 else 0)
                    b = rec[y - 1, x] if y > 0 else a
                    c = rec[y - 1, x - 1] if (x > 0 and y > 0) else b
                    p = min(a, b) if c >= max(a, b) else (max(a, b) if c <= min(a, b) else a + b - c)
                    s = st[y // B, x // B]
                    d = hq[y, x] - p
                    r = (d + s // 2) // s if d >= 0 else -((-d + s // 2) // s)
                    rec[y, x] = p + r * s
                    z = 2 * r if r >= 0 else -2 * r - 1
                    if z >= 255:
                        out[n] = 255
                        esc.append(r)
                    else:
                        out[n] = z
                    n += 1
    return rec, out, np.array(esc[1:], np.int32)


@njit(parallel=True, cache=True)
def upsample(a):
    "x2, noyau (3,1)/4 separable"
    H, W = a.shape
    o = np.empty((2 * H, 2 * W), np.float32)
    for y in prange(2 * H):
        i = y >> 1
        k = min(max(i + (1 if y & 1 else -1), 0), H - 1)
        for x in range(2 * W):
            j = x >> 1
            l = min(max(j + (1 if x & 1 else -1), 0), W - 1)
            o[y, x] = (9 * a[i, j] + 3 * a[i, l] + 3 * a[k, j] + a[k, l]) / 16
    return o


@njit(cache=True)
def tile_order(q, T):
    H, W = q.shape
    out = np.empty(H * W, q.dtype)
    n = 0
    for ty in range(0, H, T):
        for tx in range(0, W, T):
            for y in range(ty, min(ty + T, H)):
                for x in range(tx, min(tx + T, W)):
                    out[n] = q[y, x]
                    n += 1
    return out
