# L'Europe sans les villes

A 3D relief map of Europe with the cities removed. The mountains, forests, grassland, farmland, rivers and seabed come from real data, and each built-up area is replaced by the kind of land around it.

**[Open the map](https://gogoshaka.github.io/europe-sans-villes/)** (needs WebGL 2, interface in French)

[![3D map of Europe showing relief, forests, farmland and seabed, with no cities](apercu.jpg)](https://gogoshaka.github.io/europe-sans-villes/)

Drag to move, scroll to zoom, Shift + drag to rotate. Click a land type in the legend to isolate it.

The page starts with a light version of the whole map (about 3 MB), then loads the detail of the area you look at as you zoom in. If the connection drops, the map stays usable with the detail it already has.

To use the map offline, download [`offline.html`](offline.html) (28 MB) and open it. It is a single file with all the detail inside.

## Good to know

- Heights are true to scale by default, so mountains look almost flat when all of Europe is in view: the map is 5,100 km wide and Mont Blanc is under 5 km high. Shadows are strengthened, mostly from afar, to keep the relief visible.
- The "Accentué" option makes mountains taller, up to 32 times when all of Europe is in view, and adds 3D trees.
- One cell is 2.5 km wide in the light version, and 622 m at full detail. The 3D trees are symbols, placed only where the data shows forest.
- Land cover dates from 2019. About 254,000 km² of built-up land was removed in Europe. Each of those cells takes a land type drawn at random from the ones nearby, weighted by how common they are. The result is plausible, not a record of what was there before the cities.
- The source gives no type (conifer, broadleaf or mixed) for 25% of the forest. It is inferred from nearby forest.
- The percentages in the legend cover geographic Europe, from the Atlantic to the Urals and the Caucasus.

## Change the map

The page lives in `src/` and the prepared data in `tiles/`. This rebuilds `index.html` and `offline.html`:

```sh
npm ci
npm run build
```

`index.html` loads its data over HTTP, so open it through a local server, for example `python3 -m http.server`.

## Rebuild the data

You only need this to change the data itself. The scripts in `pipeline/` recreate `tiles/` from the original sources. They download 3.2 GB and need about 9 GB of disk space. After the downloads, processing takes about 2 minutes on an Apple M5 Pro.

```sh
cd pipeline
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python run.py
node check.mjs
```

`classes.py` is the step that removes the cities. `pack.py` cuts the map into tiles, and `check.mjs` verifies that the page decodes them exactly.

## Data and licences

| What | Source | Terms |
| --- | --- | --- |
| Relief and seabed | [ETOPO 2022](https://doi.org/10.25921/fd45-gt74), NOAA National Centers for Environmental Information | CC0 1.0 |
| Land cover | [Copernicus Global Land Service: Land Cover 100m, collection 3, epoch 2019](https://doi.org/10.5281/zenodo.3939050), Buchhorn et al. 2020 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Rivers | [RiverATLAS v1.0](https://www.hydrosheds.org/hydroatlas), [Linke et al. 2019](https://doi.org/10.1038/s41597-019-0300-6), based on HydroRIVERS, [Lehner and Grill 2013](https://doi.org/10.1002/hyp.9740) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Regional greenness | NASA Blue Marble: Next Generation | Credit below |
| Region names and outlines | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| 3D rendering | [three.js](https://threejs.org/) | MIT |

The land cover and river data were modified: reprojected, resampled to 622 m, and in the case of land cover, stripped of built-up areas.

We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS).
