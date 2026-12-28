# Compression du relief en pyramide : chaque niveau est prédit par le précédent, agrandi ×2,
# et seul l'écart est stocké, arrondi selon le relief local. Le décodeur est dans src/data.js.
import zlib

import numpy as np
from grid import TILES
from numba import njit, prange
from scipy.ndimage import maximum_filter

# pas d'arrondi possibles, en quarts de mètre (unité de toutes les altitudes ci-dessous)
STEPS = np.array([1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384])


def halve(a):
    H, W = a.shape
    return a.reshape(H // 2, 2, W // 2, 2).mean((1, 3))


@njit(parallel=True, cache=True)
def up(a):
    "agrandit ×2 par interpolation cubique (-1, 14, 4, -1)/16, en entiers pour être reproductible en JavaScript"
    H, W = a.shape
    out = np.empty((2 * H, 2 * W), np.int32)
    tmp = np.empty((2 * H, W), np.int64)
    for yy in prange(2 * H):
        y = np.int64(yy)
        i, s = y // 2, np.int64(1 if y % 2 else -1)
        r0, r2, r3 = min(max(i - s, 0), H - 1), min(max(i + s, 0), H - 1), min(max(i + 2 * s, 0), H - 1)
        for x in range(W):
            tmp[y, x] = -a[r0, x] + 14 * a[i, x] + 4 * a[r2, x] - a[r3, x]
        for x in range(2 * W):
            j, s = x // 2, 1 if x % 2 else -1
            c0, c2, c3 = min(max(j - s, 0), W - 1), min(max(j + s, 0), W - 1), min(max(j + 2 * s, 0), W - 1)
            out[y, x] = (-tmp[y, c0] + 14 * tmp[y, j] + 4 * tmp[y, c2] - tmp[y, c3] + 128) >> 8
    return out


def step_map(h, sea, B, land, water):
    "indice du pas par bloc de B mailles ; land, water = (finesse, pas mini, pas maxi) en mètres"
    H, W = h.shape
    pad = ((0, -H % B), (0, -W % B))
    b = np.pad(h, pad, mode="edge").reshape(-1, B, -(-W // B), B)
    R = b.max((1, 3)) - b.min((1, 3))
    R = 0.5 * R + 0.5 * maximum_filter(R, 3)
    open_sea = np.pad(sea, pad, mode="edge").reshape(-1, B, -(-W // B), B).mean((1, 3)) > 0.98
    s = np.where(open_sea, np.clip(R / water[0], *water[1:]), np.clip(R / land[0], *land[1:])) * 4
    return np.abs(np.log(s[..., None]) - np.log(STEPS)).argmin(-1).astype(np.uint8)


def residual(h, pred, steps, B):
    "écart arrondi au pas local (les petits écarts tombent à zéro) et altitude reconstruite"
    S = STEPS[np.repeat(np.repeat(steps, B, 0), B, 1)[: h.shape[0], : h.shape[1]]]
    d = 4 * h - pred
    q = (np.sign(d) * np.floor(np.abs(d) / S + 0.38)).astype(np.int32)
    return q, pred + q * S


def zigzag(q):
    return np.where(q >= 0, 2 * q, -2 * q - 1)


# --- fichiers
def two_bytes(a):
    a = a.astype(np.uint16)
    return (a & 255).astype(np.uint8).tobytes() + (a >> 8).astype(np.uint8).tobytes()


def nibbles(a):
    return (a[:, ::2] | (a[:, 1::2] << 4)).astype(np.uint8).tobytes()


def refine(c):
    "milieux d'une grille dont une maille sur quatre est déjà connue : 0 et 1 désignent une voisine, sinon 2 + milieu"
    p = c[::2, ::2]
    right, down = np.roll(p, -1, 1), np.roll(p, -1, 0)
    right[:, -1], down[-1] = p[:, -1], p[-1]
    e, s, d = c[::2, 1::2], c[1::2, ::2], c[1::2, 1::2]
    return [nibbles(np.where(a == b, 0, np.where(a == b2, 1, a + 2))) for a, b, b2 in ((e, p, right), (s, p, down), (d, e, s))]


def write(name, *parts):
    z = zlib.compress(b"".join(parts), 9)
    path = TILES / f"{name}.bin"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(z)
    return len(z)
