# L'Europe sans les villes

A 3D relief map of Europe with the cities removed. The mountains, forests, grassland, farmland, rivers and seabed come from real data, and each built-up area is replaced by the kind of land around it.

**[Open the map](https://gogoshaka.github.io/europe-sans-villes/)** (26 MB, needs WebGL 2, interface in French)

[![3D map of Europe showing relief, forests, farmland and seabed, with no cities](apercu.jpg)](https://gogoshaka.github.io/europe-sans-villes/)

Drag to move, scroll to zoom, Shift + drag to rotate. Click a land type in the legend to isolate it.

To use the map offline, download [`index.html`](index.html) and open it. It is a single file that loads nothing from the network.

## Good to know

- Heights are exaggerated so the relief stays readable: about ×32 when all of Europe is in view, less as you zoom in. The panel shows the current value and has a slider.
- One cell is 622 m wide. Trees are symbols, placed only where the data shows forest.
- Land cover dates from 2019. About 254,000 km² of built-up land was removed in Europe. Each of those cells takes a land type drawn at random from the ones nearby, weighted by how common they are. The result is plausible, not a record of what was there before the cities.
- The source gives no type (conifer, broadleaf or mixed) for 25% of the forest. It is inferred from nearby forest.
- The percentages in the legend cover geographic Europe, from the Atlantic to the Urals and the Caucasus.

## Change the map

The page lives in `src/` and the prepared data in `layers/`. This rebuilds `index.html`:

```sh
npm ci
npm run build
```

## Rebuild the data

The scripts in `pipeline/` recreate `layers/` from the original sources. They download 3.2 GB and need about 9 GB of disk space. After the downloads, processing takes about 2 minutes on an Apple M5 Pro.

```sh
cd pipeline
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python run.py
```

`classes.py` is the step that removes the cities.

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
