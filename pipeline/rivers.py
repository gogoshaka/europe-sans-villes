# RiverATLAS -> masque de couverture des cours d'eau (largeur selon le debit moyen), et leurs traces pour detail.py
import numpy as np, shapefile, time, skia
from scipy.ndimage import gaussian_filter1d
from grid import *

t0 = time.time()
QMIN, QFINE = 22.0, 6.0  # debit moyen a partir duquel un cours d'eau apparait, en m3/s ; de pres, dans les montagnes
segs = {}
for r in ["eu", "si", "af"]:
    s = shapefile.Reader(DATA / "riveratlas" / f"RiverATLAS_v10_{r}.shp")
    q = np.array([x[0] for x in s.iterRecords(fields=["DIS_AV_CMS"])])
    idx = np.nonzero(q >= QFINE)[0]
    n = 0
    for i in idx:
        rec = s.record(int(i), fields=["HYRIV_ID", "NEXT_DOWN", "DIS_AV_CMS"])
        P = s.shape(int(i)).points
        if not (-40 < P[0][0] < 78 and 26 < P[0][1] < 75):
            continue
        x, y = to_xy.transform([p[0] for p in P], [p[1] for p in P])
        X = (np.array(x) - X0) / PX
        Y = (Y1 - np.array(y)) / PX
        if X.max() < -20 or X.min() > W8 + 20 or Y.max() < -20 or Y.min() > H8 + 20:
            continue
        segs[rec["HYRIV_ID"]] = [rec["NEXT_DOWN"], float(rec["DIS_AV_CMS"]), np.stack([X, Y], 1)]
        n += 1
    print(r, len(q), "retenus", n, round(time.time() - t0, 1), flush=True)


def chain(segs):
    "a chaque confluence, le plus gros affluent amont prolonge le fleuve ; points et log du debit"
    up = {}
    for k, (nd, q, _) in segs.items():
        if nd in segs and (nd not in up or segs[up[nd]][1] < q):
            up[nd] = k
    out = []
    for k in [k for k in segs if k not in up]:
        pts = []
        qs = []
        while True:
            nd, q, P = segs[k]
            pts.append(P if not pts else P[1:])
            qs += [q] * len(pts[-1])
            if nd in segs and up[nd] == k:
                k = nd
            else:
                if nd in segs:
                    pts.append(segs[nd][2][:1])
                    qs.append(q)
                break
        P = np.concatenate(pts)
        if len(P) > 2:
            out.append((P, np.log(qs)))
    return out


chains = []
for P, lq in chain({k: v for k, v in segs.items() if v[1] >= QMIN}):
    A = P.copy()
    for d in (0, 1):
        P[:, d] = gaussian_filter1d(P[:, d], 1.6, mode="nearest")
    P[0] = A[0]
    P[-1] = A[-1]
    chains.append((P, gaussian_filter1d(lq, 6, mode="nearest")))
print("chaines", len(chains), "points", sum(len(c[0]) for c in chains), round(time.time() - t0, 1))
fine = chain(segs)
np.savez(
    WORK / "streams.npz",
    n=[len(c[0]) for c in fine],
    p=np.concatenate([c[0] for c in fine]),
    q=np.concatenate([gaussian_filter1d(c[1], 6, mode="nearest") for c in fine]),
)
print("traces fins", len(fine), "points", sum(len(c[0]) for c in fine))
buf = np.zeros((H8, W8), np.uint8)
surf = skia.Surface.MakeRasterDirect(skia.ImageInfo.Make(W8, H8, skia.kGray_8_ColorType, skia.kOpaque_AlphaType), buf)
cv = surf.getCanvas()
cv.clear(0xFF000000)
pt = skia.Paint(
    AntiAlias=True, Color=0xFFFFFFFF, Style=skia.Paint.kStroke_Style, StrokeCap=skia.Paint.kRound_Cap, StrokeJoin=skia.Paint.kRound_Join
)
for P, lq in sorted(chains, key=lambda c: c[1].max()):
    w = np.clip(0.60 * np.exp((lq - np.log(22)) * 0.30), 0.60, 3.9)
    step = 6
    for a in range(0, len(P) - 1, step):
        S = P[a : a + step + 1]
        path = skia.Path()
        path.moveTo(*map(float, S[0]))
        for p in S[1:]:
            path.lineTo(float(p[0]), float(p[1]))
        pt.setStrokeWidth(float(w[a : a + step + 1].mean()))
        cv.drawPath(path, pt)
np.save(WORK / "rivers.npy", buf)
print("couverture", (buf > 0).mean(), round(time.time() - t0, 1))
