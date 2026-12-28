# L'Europe sans les villes

A 3D relief map of Europe with the cities removed. The mountains, forests, grassland, farmland, rivers and seabed come from real data, and each built-up area is replaced by the kind of land around it.

**[Open the map](https://gogoshaka.github.io/europe-sans-villes/)** (needs WebGL 2, interface in French)

[![Bernese Alps above Lake Brienz in the 3D map: snow-covered peaks, glaciers, forests and meadows, with no towns](apercu.jpg)](https://gogoshaka.github.io/europe-sans-villes/)

Drag to move, scroll to zoom, Shift + drag to rotate. The view tilts as you get closer, so mountains rise in front of you. Click a land type in the legend to isolate it.

The page starts with a light version of the whole map (about 3 MB), then loads the detail of the area you look at as you zoom in, usually 1 to 4 MB per view. If the connection drops, the map stays usable with the detail it already has.

To use the map offline, download [`offline.html`](offline.html) (28 MB) and open it. This single file stops at 622 m detail, so mountains look smoother up close.

## Good to know

- Heights are true to scale by default, so mountains look almost flat when all of Europe is in view: the map is 5,100 km wide and Mont Blanc is under 5 km high. Shadows are strengthened from afar to keep the relief visible, and hardly at all up close.
- The "Accentué" option makes mountains taller, up to 32 times when all of Europe is in view, and adds 3D trees. The trees are symbols, placed only where the data shows forest.
- Cells shrink from 2.5 km to 156 m as you zoom in. Heights go further in steep mountains, down to 39 m, and stop at 311 m in flat land. Far from Europe, detail stops at 622 m except in mountains.
- Each height is the average of a cell, so sharp peaks read lower than their official altitude: about 2 m for Mont Blanc, up to 200 m for a needle like the Finsteraarhorn.
- Bare rock and snow on high ground are partly deduced from height and slope. The fine grain you see up close and the shape of the fields are decorative.
- Land cover dates from 2019. About 254,000 km² of built-up land was removed in Europe. Each of those cells takes a land type drawn at random from the ones nearby, weighted by how common they are (never a glacier). The result is plausible, not a record of what was there before the cities.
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

You only need this to change the data itself. The scripts in `pipeline/` recreate `tiles/` from the original sources. They download 26 GB, mostly elevation files, and need about 32 GB of disk space. After the downloads, processing takes about 6 minutes on an Apple M5 Pro.

```sh
cd pipeline
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python run.py
node check.mjs
```

`classes.py` is the step that removes the cities. `pack.py` cuts the map into tiles, `detail.py` adds the ones finer than 622 m, and `check.mjs` verifies that the page decodes them all exactly. To try a change on a small area, run `python detail.py west south east north` with coordinates in degrees.

## Data and licences

| What | Source | Terms |
| --- | --- | --- |
| Relief and seabed, 622 m and coarser | [ETOPO 2022](https://doi.org/10.25921/fd45-gt74), NOAA National Centers for Environmental Information | CC0 1.0 |
| Relief finer than 622 m | [Copernicus DEM](https://doi.org/10.5270/ESA-c5d3d65) GLO-30 and GLO-90 | Free to use with the notices below |
| Land cover | [Copernicus Global Land Service: Land Cover 100m, collection 3, epoch 2019](https://doi.org/10.5281/zenodo.3939050), Buchhorn et al. 2020 | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Rivers | [RiverATLAS v1.0](https://www.hydrosheds.org/hydroatlas), [Linke et al. 2019](https://doi.org/10.1038/s41597-019-0300-6), based on HydroRIVERS, [Lehner and Grill 2013](https://doi.org/10.1002/hyp.9740) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| Regional greenness | NASA Blue Marble: Next Generation | Credit below |
| Region names and outlines | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| 3D rendering | [three.js](https://threejs.org/) | MIT |

The land cover, river and Copernicus elevation data were modified: reprojected and resampled. Built-up areas were removed from the land cover and smoothed in the elevation, and rivers were moved to the bottom of their valleys.

If you reuse the files in `tiles/311m`, `tiles/156m`, `tiles/78m` or `tiles/39m`, keep these notices, which the Copernicus DEM licence requires:

- produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved
- produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved
- The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30
- The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-90

We acknowledge the use of imagery provided by services from NASA's Global Imagery Browse Services (GIBS), part of NASA's Earth Science Data and Information System (ESDIS).
