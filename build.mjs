// Assemble index.html : page, code et couches de données dans un seul fichier autonome
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';

const out = process.argv[2] || 'index.html';
const read = (f) => readFileSync(new URL(f, import.meta.url), 'utf8');

const bundle = await build({
  entryPoints: [new URL('src/main.js', import.meta.url).pathname],
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2022',
  write: false,
  legalComments: 'none', // la licence complète de three.js est reprise plus bas
  logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const names = ['hbase', 'hesc', 'hqa', 'hdet', 'hqb', 'cls', 'riv', 'wat', 'clim', 'reg'];
const layers = names.map((n) => [n, readFileSync(new URL(`layers/${n}.bin`, import.meta.url)).toString('base64')]);

const st = JSON.parse(read('src/stats.json'));
const forest = [1, 2, 3, 4, 5, 6].reduce((s, k) => s + st.aires_km2[k], 0);

const html = read('src/page.html')
  .replace('__URB__', new Intl.NumberFormat('fr-FR').format(Math.round(st.urbain_km2 / 1000) * 1000))
  .replace('__UNK__', Math.round((100 * st.foret_type_inconnu_km2) / forest))
  .replace(
    '__SIZE__',
    layers.reduce((s, [, b]) => s + b.length, 0),
  )
  .replace('__THREE_LICENSE__', () => `three.js\n${read('node_modules/three/LICENSE').trim()}`)
  .replace('<!--DATA-->', () => layers.map(([n, b]) => `<script type="application/octet-stream" id="d-${n}">${b}</script>`).join('\n'))
  .replace('/*APP*/', () => js);

writeFileSync(out, html);
console.log(out, `${(html.length / 1e6).toFixed(1)} Mo`);
