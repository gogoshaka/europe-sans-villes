// Assemble la page. index.html charge ses données dans tiles/ au fil du zoom ; offline.html contient toute
// la carte, sauf le détail plus fin que 622 m, trop lourd pour un seul fichier.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

process.chdir(new URL('.', import.meta.url).pathname);
const read = (f) => readFileSync(f, 'utf8');

const tiles = readdirSync('tiles', { recursive: true })
  .filter((f) => f.endsWith('.bin'))
  .sort()
  .map((f) => [f.replaceAll('\\', '/').slice(0, -4), readFileSync(`tiles/${f}`)]);
const hash = createHash('sha256');
for (const [, b] of tiles) hash.update(b);
const version = hash.digest('hex').slice(0, 8), // évite de mélanger d'anciennes et de nouvelles tuiles
  size = tiles.find(([n]) => n === 'overview')[1].length;

const bundle = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  minify: true,
  target: 'es2022',
  write: false,
  define: { VERSION: JSON.stringify(version), OVERVIEW_SIZE: String(size) },
  legalComments: 'none', // la licence complète de three.js est reprise dans la page
  logLevel: 'warning',
});
const js = bundle.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');

const st = JSON.parse(read('src/stats.json'));
const forest = [1, 2, 3, 4, 5, 6].reduce((s, k) => s + st.aires_km2[k], 0);
const page = read('src/page.html')
  .replace('__URB__', new Intl.NumberFormat('fr-FR').format(Math.round(st.urbain_km2 / 1000) * 1000))
  .replace('__UNK__', Math.round((100 * st.foret_type_inconnu_km2) / forest))
  .replace('__THREE_LICENSE__', () => `three.js\n${read('node_modules/three/LICENSE').trim()}`)
  .replace('/*APP*/', () => js);

// version hors ligne : les fichiers en base64, bout à bout, avec la position de chacun
let at = 0;
const index = {},
  chunks = tiles
    .filter(([n]) => !/^\d+m\//.test(n))
    .map(([n, b]) => {
      const s = b.toString('base64');
      index[n] = [at, s.length];
      at += s.length;
      return s;
    });
const offline = page
  .replace('<!--HEAD-->\n', '')
  .replace(/<!--WEB-->[^]*?<!--\/WEB-->/g, '')
  .replace(/<!--\/?OFF-->/g, '')
  .replace(
    '<!--DATA-->',
    () =>
      `<script type="application/json" id="files">${JSON.stringify(index)}</script>\n<script type="application/octet-stream" id="pack">${chunks.join('')}</script>`,
  );
const online = page
  .replace('<!--HEAD-->', `<script>(window.first = fetch('tiles/overview.bin?v=${version}')).catch(() => {})</script>`)
  .replace(/<!--OFF-->[^]*?<!--\/OFF-->/g, '')
  .replace(/<!--\/?WEB-->/g, '')
  .replace('<!--DATA-->\n', '')
  .replace('__OFFLINE__', Math.round(offline.length / 1e6));

for (const [f, s] of Object.entries({ 'index.html': online, 'offline.html': offline })) {
  writeFileSync(f, s);
  console.log(f, `${(Buffer.byteLength(s) / 1e6).toFixed(1)} Mo`);
}
