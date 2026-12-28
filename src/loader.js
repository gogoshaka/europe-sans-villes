// Choisit les tuiles utiles à la vue et les charge, les plus centrales d'abord
import { Box3, Frustum, Matrix4 } from 'three';
import { SX, SZ, TEX, TILE_M } from './config.js';
import { read } from './data.js';

const PARALLEL = 16;
// niveau → dossier, et taille maximale du pixel (en mailles de 622 m) pour que ce niveau soit utile
const DIR = { 1: '1', 0: '0', '-1': '311m', '-2': '156m', '-3': '78m', '-4': '39m' };
const LIMIT = { 1: 2.5, 0: 1.2, '-1': 0.45, '-2': 0.22, '-3': 0.1, '-4': 0.05 };

export class Loader {
  constructor(engine, half) {
    this.e = engine;
    this.fine = !half; // les petits appareils s'arrêtent au niveau 1
    this.state = new Map(); // nom → 1 en cours, 2 installée
    this.queue = [];
    this.ready = [];
    this.busy = this.fails = this.retry = 0;
    engine.fine.onDrop = (name) => this.state.delete(name);
  }

  // Tuiles à avoir pour cette caméra. px : hauteur de l'image en pixels. Un niveau devient utile
  // quand une maille du niveau au-dessus couvre nettement plus d'un pixel.
  wanted(cam, px, focus, E) {
    const list = [],
      box = new Box3(),
      eye = cam.position,
      per = (2 * Math.tan((cam.fov * Math.PI) / 360)) / px / TEX, // mailles par pixel à une unité de distance
      view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)),
      test = (l, x, y) => {
        const P = this.e.mm[Math.max(l + 2, 0)],
          s = TILE_M * 2 ** l,
          k = Math.max(0, -2 - l), // sous 40 km, pas d'altitudes extrêmes propres au carré
          i = (y >> k) * P.w + (x >> k);
        if (x >> k >= P.w || y >> k >= P.h) return;
        const own = l >= 0 || this.e.field.exists(l, x, y);
        if (!own && l > -3) return; // les plus fines se déduisent au besoin de celle qui les contient
        box.min.set(x * s - SX / 2, P.mn[i] * E, y * s - SZ / 2);
        box.max.set(Math.min(box.min.x + s, SX / 2), P.mx[i] * E, Math.min(box.min.z + s, SZ / 2));
        const d = box.distanceToPoint(eye);
        if (d * per > LIMIT[l] || d > mist || !view.intersectsBox(box)) return;
        const far = Math.hypot(Math.max(box.min.x - focus.x, 0, focus.x - box.max.x), Math.max(box.min.z - focus.z, 0, focus.z - box.max.z));
        if (l || this.fine)
          list.push({ name: `${DIR[l]}/${x}-${y}`, l, x, y, own, need: (d * per) / LIMIT[l], rank: far / eye.distanceTo(focus) + 0.3 * (1 - l) });
        if (l > last) for (let k = 0; k < 4; k++) test(l - 1, 2 * x + (k & 1), 2 * y + (k >> 1));
      };
    const last = this.e.u.uPeaks.value ? this.e.finest : 0,
      mist = eye.y < 3 ? 15 * Math.max(eye.y, 0.1) : 1e9; // au-delà, tout est dans la brume
    view.planes[5].copy(view.planes[0]); // le plan proche dépend de la dernière image dessinée : ignoré
    for (let y = 0; y < 14; y++) for (let x = 0; x < 16; x++) test(1, x, y);
    // les tuiles fines ont un nombre de places limité : on garde celles qui changent le plus l'image
    const extra = list
      .filter((t) => t.l < 0)
      .sort((a, b) => a.need - b.need)
      .slice(this.e.fine.slots.length);
    return list.filter((t) => !extra.includes(t)).sort((a, b) => a.rank - b.rank);
  }

  missing(list) {
    return list.filter((t) => this.state.get(t.name) !== 2).length;
  }

  // rien en cours, et prêt à réessayer après un échec
  get idle() {
    return !this.busy && !this.queue.length && performance.now() >= this.retry;
  }

  // remplace la file d'attente ; les chargements déjà lancés se terminent
  request(list) {
    this.e.fine.keep(list.filter((t) => t.l < 0).map((t) => `${t.l}/${t.x}-${t.y}`));
    this.queue = list.filter((t) => !this.state.has(t.name));
    this.pump();
  }

  pump() {
    while (this.busy < PARALLEL && this.queue.length && performance.now() >= this.retry) {
      const t = this.queue.shift();
      if (this.state.has(t.name)) continue;
      this.state.set(t.name, 1);
      if (!t.own) {
        this.ready.push([t]);
        continue;
      }
      this.busy++;
      read(t.name)
        .then(
          (b) => {
            this.ready.push([t, b]);
            this.fails = 0;
          },
          () => {
            this.state.delete(t.name);
            const now = performance.now();
            if (now >= this.retry) this.retry = now + Math.min(30000, 1000 * 2 ** this.fails++);
          },
        )
        .finally(() => {
          this.busy--;
          this.pump();
        });
    }
  }

  // installe les tuiles reçues, sans dépasser quelques millisecondes par image
  install(budget = 5) {
    const end = performance.now() + budget;
    let n = 0;
    while (this.ready.length && (!n || performance.now() < end)) {
      const f = this.e.field,
        k = this.ready.findIndex(([{ l, x, y }]) => (l ? l > -2 || f.fine.has(`${l + 1}/${x >> 1}-${y >> 1}`) : f.t1[(y >> 1) * 16 + (x >> 1)]));
      if (k < 0) break; // la tuile parente n'est pas encore là
      const [[t, b]] = this.ready.splice(k, 1);
      this.e.apply(t, b);
      this.state.set(t.name, 2);
      n++;
    }
    return n;
  }
}
