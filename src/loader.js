// Choisit les tuiles utiles à la vue et les charge, les plus centrales d'abord
import { Box3, Frustum, Matrix4 } from 'three';
import { SX, SZ, TEX, TILE_M } from './config.js';
import { read } from './data.js';

const PARALLEL = 16;

export class Loader {
  constructor(engine, half) {
    this.e = engine;
    this.fine = !half; // les petits appareils s'arrêtent au niveau 1
    this.state = new Map(); // nom → 1 en cours, 2 installée
    this.queue = [];
    this.ready = [];
    this.busy = this.fails = this.retry = 0;
  }

  // Tuiles à avoir pour cette caméra. px : hauteur de l'image en pixels. Un niveau devient utile
  // quand une maille du niveau au-dessus couvre nettement plus d'un pixel.
  wanted(cam, px, focus, E) {
    const list = [],
      box = new Box3(),
      eye = cam.position,
      per = (2 * Math.tan((cam.fov * Math.PI) / 360)) / px / TEX, // mailles par pixel à une unité de distance
      view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)),
      test = (l, x, y, limit) => {
        const P = this.e.mm[l + 2],
          s = TILE_M * (1 << l),
          i = y * P.w + x;
        if (x >= P.w || y >= P.h) return;
        box.min.set(x * s - SX / 2, P.mn[i] * E, y * s - SZ / 2);
        box.max.set(Math.min(box.min.x + s, SX / 2), P.mx[i] * E, Math.min(box.min.z + s, SZ / 2));
        const d = box.distanceToPoint(eye);
        if (d * per > limit || !view.intersectsBox(box)) return;
        const far = Math.hypot(Math.max(box.min.x - focus.x, 0, focus.x - box.max.x), Math.max(box.min.z - focus.z, 0, focus.z - box.max.z));
        list.push({ name: `${l}/${x}-${y}`, l, x, y, rank: far / eye.distanceTo(focus) + (l ? 0 : 0.3) });
        return true;
      };
    view.planes[5].copy(view.planes[0]); // le plan proche dépend de la dernière image dessinée : ignoré
    for (let y = 0; y < 14; y++)
      for (let x = 0; x < 16; x++) if (test(1, x, y, 2.5) && this.fine) for (let k = 0; k < 4; k++) test(0, 2 * x + (k & 1), 2 * y + (k >> 1), 1.2);
    return list.sort((a, b) => a.rank - b.rank);
  }

  missing(list) {
    return list.filter((t) => this.state.get(t.name) !== 2).length;
  }

  // remplace la file d'attente ; les chargements déjà lancés se terminent
  request(list) {
    this.queue = list.filter((t) => !this.state.has(t.name));
    this.pump();
  }

  pump() {
    while (this.busy < PARALLEL && this.queue.length && performance.now() >= this.retry) {
      const t = this.queue.shift();
      if (this.state.has(t.name)) continue;
      this.state.set(t.name, 1);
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
      const k = this.ready.findIndex(([t]) => t.l || this.e.field.t1[(t.y >> 1) * 16 + (t.x >> 1)]);
      if (k < 0) break; // la tuile parente n'est pas encore là
      const [[t, b]] = this.ready.splice(k, 1);
      this.e.apply(t, b);
      this.state.set(t.name, 2);
      n++;
    }
    return n;
  }
}
