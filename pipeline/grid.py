# Grille commune : projection équivalente de Lambert centrée sur 15° E, 53° N, mailles de 622 m
from pathlib import Path

from pyproj import CRS as PCRS
from pyproj import Transformer
from rasterio.crs import CRS
from rasterio.transform import from_origin

ROOT = Path(__file__).resolve().parent
DATA, WORK = ROOT / "data", ROOT / "work"
LAYERS, SRC = ROOT.parent / "layers", ROOT.parent / "src"
for d in (DATA, WORK, LAYERS):
    d.mkdir(exist_ok=True)

LON0, LAT0 = 15.0, 53.0
PROJ = f"+proj=laea +lat_0={LAT0} +lon_0={LON0} +datum=WGS84 +units=m +no_defs"
CRS_R = CRS.from_proj4(PROJ)
X0, X1 = -2250e3, 2850e3
W8, H8 = 8192, 6880
PX = (X1 - X0) / W8
Y0 = -2080e3
Y1 = Y0 + H8 * PX


def transform(scale=1.0, xoff=0, yoff=0):
    "scale < 1 : grille plus fine que 8192"
    return from_origin(X0 + xoff * PX * scale, Y1 - yoff * PX * scale, PX * scale, PX * scale)


to_xy = Transformer.from_crs(4326, PCRS.from_proj4(PROJ), always_xy=True)
to_ll = Transformer.from_crs(PCRS.from_proj4(PROJ), 4326, always_xy=True)
