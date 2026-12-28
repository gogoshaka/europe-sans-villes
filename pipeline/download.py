# Télécharge les sources dans pipeline/data (3,2 Go transférés, 7 Go sur disque). Relançable : reprend où il s'est arrêté.
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests
from grid import DATA, X0, X1, Y0, Y1, to_ll
from remotezip import RemoteZip

ZENODO = "https://zenodo.org/records/3939050/files/PROBAV_LC100_global_v3.0.1_2019-nrt_Discrete-Classification-map_EPSG-4326.tif"
ETOPO = "https://www.ngdc.noaa.gov/mgg/global/relief/ETOPO2022/data/15s/15s_surface_elev_gtif"
RIVERATLAS = "https://ndownloader.figshare.com/files/20087486"
NATURAL_EARTH = "https://naciscdn.org/naturalearth/10m/physical"
GIBS = "https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi"


def retry(label, job, tries=12):
    for k in range(tries):
        try:
            return job()
        except Exception as e:
            print(f"  {label} : {type(e).__name__}, nouvel essai", flush=True)
            time.sleep(min(30, 2 * k + 1))
    raise SystemExit(f"échec du téléchargement : {label}")


def get(url, path, params=None):
    if path.exists():
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    part = path.with_name(path.name + ".part")

    def job():
        n = part.stat().st_size if part.exists() else 0
        head = {"Accept-Encoding": "identity", **({"Range": f"bytes={n}-"} if n else {})}
        with requests.get(url, params=params, headers=head, stream=True, timeout=(20, 45)) as r:
            r.raise_for_status()
            if r.status_code != 206:
                n = 0
            size = n + int(r.headers.get("content-length", 0))
            with open(part, "ab" if n else "wb") as f:
                for b in r.iter_content(1 << 20):
                    f.write(b)
        if part.stat().st_size < size:
            raise OSError("fichier incomplet")
        part.rename(path)

    retry(path.name, job)
    print("  ", path.name, f"{path.stat().st_size / 1e6:.0f} Mo", flush=True)


def etopo_tiles():
    x, y = np.meshgrid(np.linspace(X0 - 5e3, X1 + 5e3, 1200), np.linspace(Y0 - 5e3, Y1 + 5e3, 1000))
    lon, lat = to_ll.transform(x, y)
    for la, lo in sorted(set(zip((np.ceil(lat / 15) * 15).astype(int).ravel(), (np.floor(lon / 15) * 15).astype(int).ravel()))):
        yield f"ETOPO_2022_v1_15s_N{la:02d}{'W' if lo < 0 else 'E'}{abs(lo):03d}_surface.tif"


def river_region(r):
    for ext in ("shp", "shx", "dbf"):
        path = DATA / "riveratlas" / f"RiverATLAS_v10_{r}.{ext}"
        if path.exists():
            continue
        path.parent.mkdir(exist_ok=True)

        def job():
            part = path.with_name(path.name + ".part")
            with RemoteZip(RIVERATLAS) as z, z.open(f"RiverATLAS_v10_shp/{path.name}") as src, open(part, "wb") as dst:
                while b := src.read(1 << 22):
                    dst.write(b)
            part.rename(path)

        retry(path.name, job)
        print("  ", path.name, f"{path.stat().st_size / 1e6:.0f} Mo", flush=True)


def natural_earth(name):
    get(f"{NATURAL_EARTH}/{name}.zip", DATA / f"{name}.zip")
    zipfile.ZipFile(DATA / f"{name}.zip").extractall(DATA / "ne")


def blue_marble(side, west, east):
    q = dict(
        SERVICE="WMS", VERSION="1.3.0", REQUEST="GetMap", LAYERS="BlueMarble_NextGeneration", STYLES="", FORMAT="image/png", CRS="EPSG:4326"
    )
    q |= dict(BBOX=f"26,{west},74,{east}", WIDTH=round((east - west) / 0.02), HEIGHT=2400)
    get(GIBS, DATA / f"bmng_{side}.png", q)


if __name__ == "__main__":
    with ThreadPoolExecutor(8) as ex:
        jobs = [ex.submit(get, ZENODO, DATA / "lc100_2019.tif")]
        jobs += [ex.submit(river_region, r) for r in ("eu", "si", "af")]
        jobs += [ex.submit(natural_earth, f"ne_10m_geography_{n}_polys") for n in ("regions", "marine")]
        jobs += [ex.submit(blue_marble, *a) for a in (("W", -50, 0), ("E", 0, 80))]
        jobs += [ex.submit(get, f"{ETOPO}/{t}", DATA / "etopo" / t) for t in etopo_tiles()]
        for j in jobs:
            j.result()
    print("sources complètes")
