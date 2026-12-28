import { MOUSE, Vector3 } from 'three';
import { MapControls } from 'three/examples/jsm/controls/MapControls.js';
import { SX, SZ, lonLatToScene, sceneToLonLat } from './config.js';
import { Field, read, offline } from './data.js';
import { Engine } from './engine.js';
import { Loader } from './loader.js';
import { PLACES, LEGEND, CLASS_NAME, VIEWS } from './places.js';
import NAMES from './names.json';
import STATS from './stats.json';

const $ = (s) => document.querySelector(s),
  el = (t, c, x) => {
    const e = document.createElement(t);
    if (c) e.className = c;
    if (x != null) e.textContent = x;
    return e;
  };
const nf = new Intl.NumberFormat('fr-FR'),
  calm = matchMedia('(prefers-reduced-motion: reduce)');
const cv = $('#c'),
  panel = $('#panel'),
  tip = $('#tip'),
  D = Math.PI / 180,
  NEAR = offline ? 1.1 : 0.3; // distance minimale : sans tuiles fines, inutile de s'approcher davantage
const fail = (t, x) => {
  $('#load').hidden = false;
  $('#load').classList.add('err');
  $('#load b').textContent = t;
  $('#load span').textContent = x;
};

async function start() {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl || !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')))
    return fail('Affichage 3D indisponible', 'Cette carte a besoin de WebGL 2. Activez l’accélération graphique ou essayez un autre navigateur.');
  if (!offline && location.protocol === 'file:')
    return fail('Page incomplète', 'Cette page a besoin du site pour charger ses données. Hors ligne, ouvrez plutôt offline.html.');
  const bar = $('#bar').style;
  let got = 0;
  const bytes = await read('overview', (n) => (bar.transform = `scaleX(${(got += n) / OVERVIEW_SIZE})`)).catch(() => null);
  if (!bytes) return fail('La carte n’a pas pu se charger', 'Vérifiez la connexion, puis rechargez la page.');
  bar.transform = 'none';
  await new Promise((r) => setTimeout(r));
  const half = matchMedia('(pointer: coarse)').matches || navigator.deviceMemory < 4 || gl.getParameter(gl.MAX_TEXTURE_SIZE) < 8192,
    field = new Field(bytes),
    e = new Engine(cv, field, half),
    loader = new Loader(e, half);
  const cam = e.cam,
    ctl = new MapControls(cam, cv);
  Object.assign(ctl, {
    enableDamping: true,
    dampingFactor: 0.09,
    zoomToCursor: true,
    minDistance: NEAR,
    maxDistance: 150,
    maxPolarAngle: 85 * D,
    zoomSpeed: 1.1,
    rotateSpeed: 0.7,
  });
  ctl.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  cv.addEventListener('keydown', (k) => {
    const z = { '+': 0.8, '=': 0.8, '-': 1.25 }[k.key];
    if (!z) return;
    cam.position.sub(ctl.target).multiplyScalar(z).add(ctl.target);
    wake();
    k.preventDefault();
  });
  ctl.listenToKeyEvents(cv);

  // --- état
  let W = 1,
    H = 1,
    tall = false, // relief accentué
    lift = 0, // passage de l'un à l'autre
    fly = null,
    last = 0,
    awake = 0,
    q = 1,
    qNow = 1,
    slow = 16,
    txt = '',
    ptr = null,
    drag = false,
    mask = 0,
    dim = 0,
    dimTo = 0,
    labels = false,
    offs = 0,
    wish = [], // tuiles utiles à la vue, ou à l'arrivée d'un vol
    wishAt = 0,
    stirred = true,
    hold = false,
    calmSince = 0,
    said = '',
    az = 0, // direction du soleil
    zoomed = 0; // distance à l'image précédente
  // facteur appliqué aux hauteurs à la distance d : 1 en relief réel (t = 0), davantage de loin en relief accentué (t = 1)
  const height = (d, t) => (30 * Math.pow(Math.min(1.12, d / 76), 0.52)) ** t;
  // les ombres sont renforcées de loin, sinon le relief réel ne se verrait plus
  const shade = (d, E, t) => Math.max(1, 1.3 * d ** 0.41) * (1 - t) + (E < 11 ? E : 11 + (E - 11) * 0.1) * t;
  const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // plus on s'approche, plus la vue s'incline : le relief se voit de côté
  const lean = (d) => 24 * D * (1 - smooth(Math.log(0.7), Math.log(14), Math.log(d)));
  const wake = () => {
    awake = performance.now();
    e.dirty = stirred = true;
  };
  const wide = () => W >= 820 && !panel.classList.contains('shut');

  function resize() {
    W = Math.max(1, innerWidth);
    H = Math.max(1, innerHeight);
    const r = Math.min(2, devicePixelRatio || 1) * qNow;
    offs = wide() ? (panel.offsetWidth + 20) / 2 : 0;
    cam.aspect = W / H;
    cam.setViewOffset(W, H, -offs, W < 820 ? 14 : 18, W, H);
    e.resize(W, H, r);
    ctl.maxDistance = Math.max(150, overview().d * 1.15);
    wake();
  }
  // cadrage de la maquette entière, centrée quelle que soit la fenêtre
  function overview() {
    const pol = (W / H > 1.15 ? 49 : 38) * D,
      az = -8 * D,
      v = new Vector3(),
      dir = new Vector3(Math.sin(pol) * Math.sin(az), Math.cos(pol), Math.sin(pol) * Math.cos(az));
    const p0 = cam.position.clone(),
      q0 = cam.quaternion.clone(),
      t = new Vector3(),
      base = (tall ? 30 : 1) * 0.0545 + 0.42,
      k = Math.tan((cam.fov * D) / 2);
    const ux = 1 - (offs * 2 + 44) / W,
      uy = 1 - (W < 820 ? 150 : 116) / H;
    let d = 90,
      box;
    const fit = (d) => {
      cam.position.copy(dir).multiplyScalar(d).add(t);
      cam.lookAt(t);
      cam.updateMatrixWorld();
      box = [9, -9, 9, -9];
      for (const x of [-0.5, 0.5])
        for (const z of [-0.5, 0.5])
          for (const y of [-base, 0.3]) {
            v.set(x * SX, y, z * SZ).applyMatrix4(cam.matrixWorldInverse);
            const a = -v.x / v.z / ((k * W) / H),
              b = -v.y / v.z / k;
            box = [Math.min(box[0], a), Math.max(box[1], a), Math.min(box[2], b), Math.max(box[3], b)];
          }
      return box[1] - box[0] < 2 * ux && box[3] - box[2] < 2 * uy;
    };
    for (let n = 0; n < 6; n++) {
      let lo = 30,
        hi = 420;
      for (let i = 0; i < 20; i++) {
        d = (lo + hi) / 2;
        if (fit(d)) hi = d;
        else lo = d;
      }
      d = hi;
      fit(d);
      const cx = ((((box[0] + box[1]) / 2) * k * W) / H) * d,
        cy = (((box[2] + box[3]) / 2) * k * d) / Math.cos(pol);
      t.x += cx * Math.cos(az) - cy * Math.sin(az);
      t.z += -cx * Math.sin(az) - cy * Math.cos(az);
    }
    cam.position.copy(p0);
    cam.quaternion.copy(q0);
    cam.updateMatrixWorld();
    return { t, d, pol, az };
  }
  const pose = (n) => {
    const v = VIEWS[n]?.[tall ? 1 : 0];
    if (!v) return overview();
    const [x, z] = lonLatToScene(v[0], v[1]),
      k = Math.max(1, 1.25 / (W / H)); // fenêtre étroite : un peu de recul
    return { t: new Vector3(x, 0, z), d: Math.max(NEAR, v[2] * (v[2] < 2 ? k ** 0.4 : k)), pol: v[3] * D, az: v[4] * D };
  };
  const now = () => {
    const o = cam.position.clone().sub(ctl.target),
      d = o.length();
    return { t: ctl.target.clone(), d, pol: Math.acos(o.y / d), az: Math.atan2(o.x, o.z) };
  };
  const aim = (c, p) => {
    c.position
      .set(Math.sin(p.pol) * Math.sin(p.az), Math.cos(p.pol), Math.sin(p.pol) * Math.cos(p.az))
      .multiplyScalar(p.d)
      .add(p.t);
    c.lookAt(p.t);
    c.updateMatrixWorld();
  };
  const put = (p) => {
    ctl.target.copy(p.t);
    aim(cam, p);
    zoomed = 0; // une vue choisie garde son inclinaison
  };
  // demande le détail utile à une caméra, pour une image de px pixels de haut
  function want(c, focus, px = H * Math.min(2, devicePixelRatio || 1)) {
    wish = loader.wanted(c, px, focus, height(c.position.distanceTo(focus), +tall) / 1e5);
    loader.request(wish);
  }
  function glide(b, ms) {
    hideTip();
    if (calm.matches || !ms) {
      put(b);
      fly = null;
    } else {
      const a = now();
      let da = b.az - a.az;
      da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI;
      b.az = a.az + da;
      fly = { a, b, t0: performance.now(), ms, hop: Math.min(1.1, (a.t.distanceTo(b.t) / Math.max(a.d, b.d)) * 0.55) };
      const c = cam.clone();
      aim(c, b);
      want(c, b.t); // le détail de l'arrivée se charge pendant le vol
    }
    wake();
  }
  const go = (n, ms = 2200) => {
    mark(n);
    glide(pose(n), ms);
  };
  const nudge = (z, r) => {
    const b = fly ? { ...fly.b, t: fly.b.t.clone() } : now(),
      d = b.d;
    b.d = Math.min(ctl.maxDistance, Math.max(ctl.minDistance, d * z));
    b.pol = Math.min(ctl.maxPolarAngle, Math.max(0.02, b.pol + lean(b.d) - lean(d)));
    b.az += r * D;
    mark('');
    glide(b, 520);
  };
  const mark = (n) => document.querySelectorAll('#views button').forEach((b) => b.setAttribute('aria-pressed', b.textContent === n));

  // --- lecture au survol
  const ray = new Vector3();
  function pick(px, py) {
    const o = cam.position;
    ray
      .set((px / W) * 2 - 1, 1 - (py / H) * 2, 0.5)
      .unproject(cam)
      .sub(o)
      .normalize();
    if (ray.y > -0.01) return null;
    const E = e.u.uE.value,
      top = 5600 * E,
      h = (t) => Math.max(0, field.height(o.x + ray.x * t, o.z + ray.z * t, !tall)) * E;
    let t = Math.max(0, (o.y - top) / -ray.y),
      end = o.y / -ray.y,
      n = 90,
      s = (end - t) / n,
      hit = end;
    for (let i = 0; i < n; i++) {
      if (o.y + ray.y * (t + s) < h(t + s)) {
        let a = t,
          b = t + s;
        for (let j = 0; j < 12; j++) {
          const m = (a + b) / 2;
          if (o.y + ray.y * m < h(m)) b = m;
          else a = m;
        }
        hit = b;
        break;
      }
      t += s;
    }
    const x = o.x + ray.x * hit,
      z = o.z + ray.z * hit;
    return Math.abs(x) < SX / 2 && Math.abs(z) < SZ / 2 ? [x, z] : null;
  }
  const grass = (x, z, m) => {
    const [lo, la] = sceneToLonLat(x, z);
    return la > 66 ? 'Toundra ou prairie' : m > 2130 - (la - 44) * 80 ? 'Pelouse d’altitude' : lo > 36 && la < 53 ? 'Steppe ou prairie' : 'Prairie';
  };
  const hideTip = () => {
    tip.hidden = true;
  };
  function showTip() {
    const p = ptr && !drag && !fly && pick(ptr[0], ptr[1]);
    if (!p) return hideTip();
    const c = field.classAt(p[0], p[1], true),
      k = c & 15,
      m = Math.round(field.height(p[0], p[1], !tall) / 5) * 5,
      r = field.names[Math.min(429, ((p[1] / SZ + 0.5) * 430) | 0) * 512 + Math.min(511, ((p[0] / SX + 0.5) * 512) | 0)];
    tip.firstChild.textContent = NAMES[r] || (k ? 'Terre' : 'Mer');
    const fond = -m - (NAMES[r] === 'Mer Caspienne' ? 28 : 0),
      f5 = Math.round(fond / 5) * 5;
    tip.lastChild.textContent =
      k === 0
        ? `Mer, ${f5 > 5 ? nf.format(f5) + ' m de fond' : 'peu profonde'}`
        : `${c >> 4 > 5 && k !== 13 ? 'Cours d’eau' : k === 7 ? grass(p[0], p[1], m) : CLASS_NAME[k]}, ${nf.format(m)} m`;
    tip.hidden = false;
    const w = tip.offsetWidth,
      h = tip.offsetHeight;
    tip.style.transform = `translate(${Math.min(W - w - 10, Math.max(10, ptr[0] + 16))}px,${ptr[1] + h + 26 > H ? ptr[1] - h - 12 : ptr[1] + 18}px)`;
  }
  cv.addEventListener('pointermove', (v) => {
    ptr = [v.clientX, v.clientY];
    if (!drag) requestAnimationFrame(showTip);
  });
  cv.addEventListener('pointerleave', () => {
    ptr = null;
    hideTip();
  });
  const land = () => {
    if (fly) wake();
    fly = null;
  };
  cv.addEventListener('pointerdown', (v) => {
    land();
    drag = true;
    hideTip();
    cv.classList.add('grab');
    ptr = [v.clientX, v.clientY];
  });
  addEventListener('pointerup', () => {
    if (!drag) return;
    drag = false;
    cv.classList.remove('grab');
    showTip();
  });
  cv.addEventListener(
    'wheel',
    () => {
      land();
      hideTip();
      mark('');
    },
    { passive: true },
  );
  ctl.addEventListener('change', () => {
    wake();
    if (drag) mark('');
  });

  // --- légende
  const T = STATS.terres_km2;
  LEGEND.forEach(([n, col, cl], i) => {
    const pc = (100 * cl.reduce((s, c) => s + STATS.aires_km2[c], 0)) / T,
      b = el('button', 'row'),
      s = el('i');
    b.type = 'button';
    b.setAttribute('aria-pressed', 'false');
    s.style.background = col;
    b.append(s, el('span', '', n), el('em', '', pc < 1 ? '< 1 %' : `${Math.round(pc)} %`));
    b.onclick = () => {
      mask ^= 1 << i;
      b.setAttribute('aria-pressed', !!((mask >> i) & 1));
      $('#legend').classList.toggle('some', !!mask);
      $('#all').hidden = !mask;
      if (mask) e.u.uMask.value = mask;
      dimTo = mask ? 1 : 0;
      e.albDirty = true;
      wake();
    };
    $('#legend').append(b);
  });
  $('#all').onclick = () => {
    mask = 0;
    dimTo = 0;
    $('#all').hidden = true;
    $('#legend').classList.remove('some');
    document.querySelectorAll('#legend .row').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    wake();
  };

  // --- réglages
  const sun = $('#sun'),
    dirs = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
  const plantTrees = () => e.setTrees($('#trees').checked && (tall || lift > 0));
  $('#relief').onchange = () => {
    tall = $('#tall').checked;
    $('#trees').parentNode.hidden = !tall;
    wake();
  };
  const setSun = () => {
    const a = +sun.value;
    az = a;
    $('#sunv').textContent = dirs[Math.round(a / 45) % 8];
    sun.setAttribute('aria-valuetext', dirs[Math.round(a / 45) % 8]);
    wake();
  };
  sun.oninput = setSun;
  setSun();
  $('#trees').onchange = () => {
    plantTrees();
    wake();
  };
  $('#rivers').onchange = (v) => {
    e.u.uShow.value = v.target.checked ? 1 : 0;
    e.fine.repaint();
    wake();
  };
  $('#names').onchange = (v) => {
    labels = v.target.checked;
    lab.hidden = !labels;
    wake();
  };
  $('#in').onclick = () => nudge(0.62, 0);
  $('#out').onclick = () => nudge(1.6, 0);
  $('#left').onclick = () => nudge(1, -30);
  $('#right').onclick = () => nudge(1, 30);
  Object.keys(VIEWS).forEach((n) => {
    const b = el('button', '', n);
    b.type = 'button';
    b.onclick = () => go(n);
    $('#views').append(b);
  });
  const fold = (v) => {
    panel.classList.toggle('shut', v);
    $('#fold').setAttribute('aria-expanded', !v);
    $('#fold').textContent = v ? 'Légende' : 'Masquer';
    const a = now();
    resize();
    if ($('#views [aria-pressed=true]')?.textContent === 'Europe') go('Europe', 500);
    else put(a);
  };
  $('#fold').onclick = () => fold(!panel.classList.contains('shut'));
  $('#save').onclick = async () => {
    const b = $('#save'),
      w = Math.min(e.maxTex, Math.max(3840, W * 2)),
      k = w / W,
      c = cam.clone(),
      t0 = performance.now();
    b.disabled = hold = true;
    b.textContent = 'Préparation…';
    c.clearViewOffset();
    c.updateMatrixWorld();
    want(c, ctl.target, H * k); // l'image est plus grande que l'écran : il lui faut parfois plus de détail
    while ((loader.missing(wish) || e.dirty) && !loader.fails && performance.now() - t0 < 20000) await new Promise((r) => setTimeout(r, 50));
    cam.clearViewOffset();
    e.r.setPixelRatio(1);
    e.r.setSize(w, Math.round(H * k), false);
    e.render();
    cv.toBlob((b) => {
      const a = el('a');
      a.href = URL.createObjectURL(b);
      a.download = 'europe-sans-villes.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }, 'image/png');
    resize();
    b.disabled = hold = false;
    b.textContent = 'Enregistrer l’image';
  };

  // --- noms
  const lab = $('#labels'),
    tags = PLACES.map(([n, lo, la, far, k, alt]) => {
      const t = el('div', k, k === 'p' ? null : n);
      if (k === 'p') {
        t.append(el('b', '', '▲'), ` ${n} `);
        if (alt) t.append(el('small', '', `${nf.format(alt)} m`));
      }
      const [x, z] = lonLatToScene(lo, la);
      lab.append(t);
      return { t, x, z, far, k, w: 0, h: 0 };
    });
  const v3 = new Vector3();
  function place() {
    const d = cam.position.distanceTo(ctl.target),
      mist = cam.position.y < 3 ? 9 * Math.max(cam.position.y, 0.1) : 1e9,
      boxes = [];
    for (const g of tags) {
      if (!g.w) {
        g.w = g.t.offsetWidth + 8;
        g.h = g.t.offsetHeight + 4;
      }
      v3.set(g.x, Math.max(0, field.height(g.x, g.z, !tall)) * e.u.uE.value, g.z);
      const clear = v3.distanceTo(cam.position) < mist;
      v3.project(cam);
      const x = (v3.x * 0.5 + 0.5) * W,
        y = (0.5 - v3.y * 0.5) * H - (g.k === 'p' ? 12 : 0);
      const bx = [x - g.w / 2, y - g.h / 2, x + g.w / 2, y + g.h / 2],
        ok =
          clear &&
          d < g.far &&
          v3.z < 1 &&
          bx[0] > (wide() ? offs * 2 : 0) &&
          bx[2] < W &&
          y > 0 &&
          y < H &&
          !boxes.some((b) => b[0] < bx[2] && b[2] > bx[0] && b[1] < bx[3] && b[3] > bx[1]);
      if (ok) {
        boxes.push(bx);
        g.t.style.transform = `translate(-50%,-50%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      }
      g.t.style.opacity = ok ? 1 : 0;
    }
  }

  // --- boucle
  const ease = (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);
  function frame(t) {
    requestAnimationFrame(frame);
    const dt = Math.min(100, t - last);
    last = t;
    if (lift !== +tall) {
      lift = calm.matches ? +tall : Math.min(1, Math.max(0, lift + (tall ? dt : -dt) / 1100));
      if (e.trees !== ($('#trees').checked && (tall || lift > 0))) plantTrees();
      wake();
    }
    if (dim !== dimTo) {
      dim = calm.matches ? dimTo : dim < dimTo ? Math.min(dimTo, dim + dt / 260) : Math.max(dimTo, dim - dt / 260);
      e.u.uDim.value = dim;
      if (!dim) e.u.uMask.value = 0xffff;
      e.albDirty = true;
      wake();
    }
    if (fly) {
      const k = Math.min(1, (performance.now() - fly.t0) / fly.ms),
        u = ease(k),
        { a, b } = fly;
      put({
        t: a.t.clone().lerp(b.t, u),
        d: Math.exp(Math.log(a.d) * (1 - u) + Math.log(b.d) * u) * (1 + fly.hop * Math.sin(Math.PI * u)),
        pol: a.pol + (b.pol - a.pol) * u,
        az: a.az + (b.az - a.az) * u,
      });
      if (k >= 1) fly = null;
      wake();
    } else {
      ctl.update();
      const n = now(),
        tilt = zoomed ? lean(n.d) - lean(zoomed) : 0;
      if (Math.abs(tilt) > 1e-5) {
        n.pol = Math.min(ctl.maxPolarAngle, Math.max(0.02, n.pol + tilt));
        put(n);
      }
      zoomed = n.d;
      const T = ctl.target,
        x = Math.max(-SX / 2, Math.min(SX / 2, T.x)),
        z = Math.max(-SZ / 2, Math.min(SZ / 2, T.z));
      if (x !== T.x || z !== T.z) {
        cam.position.x += x - T.x;
        cam.position.z += z - T.z;
        T.x = x;
        T.z = z;
      }
    }
    const k = lift * lift * (3 - 2 * lift),
      d = cam.position.distanceTo(ctl.target),
      E = height(d, k),
      S = shade(d, E, k);
    if (Math.abs(E - e.E) > 1e-4 * E || Math.abs(S / 1e5 - e.u.uEs.value) > 1e-9) {
      e.setRelief(E, S, k);
      wake();
    }
    ctl.minDistance = NEAR + (1.8 - NEAR) * k;
    // soleil plus bas quand on s'approche : les versants se détachent
    const el = 38 - 11 * (1 - k) * smooth(9, 2, d);
    if (az !== e.az || Math.abs(el - e.el) > 0.05) {
      e.setSun(az, el);
      wake();
    }
    const s = tall
      ? `Montagnes ${Math.round(height(d, 1))} fois plus hautes qu’en vrai dans cette vue.`
      : 'Vraies proportions. Approchez-vous des montagnes pour les voir se dresser.';
    if (s !== txt) txt = $('#relv').textContent = s;
    const soil = Math.max(0, field.height(cam.position.x, cam.position.z, !k)) * e.u.uE.value,
      gap = 0.014 + 0.2 * k;
    if (cam.position.y < soil + gap) {
      cam.position.y = soil + gap;
      wake();
    }
    e.clear = cam.position.y - soil;
    // résolution réduite pendant le mouvement si l'affichage peine, pleine à l'arrêt
    const moving = t - awake < 220;
    if (moving && e.dirty) {
      slow = slow * 0.93 + dt * 0.07;
      if (slow > 30 && q > 0.5) {
        q = Math.max(0.5, q * 0.8);
        slow = 18;
      }
    }
    const scale = moving ? q : 1;
    if (scale !== qNow) {
      qNow = scale;
      const k = awake;
      resize();
      awake = k;
    }
    // détail de la zone regardée
    if (loader.install()) e.dirty = true;
    if (stirred && !fly && !hold && t - wishAt > 120) {
      wishAt = t;
      stirred = false;
      want(cam, ctl.target);
    } else if (loader.idle && loader.missing(wish)) loader.request(wish); // un téléchargement a échoué
    if (!loader.missing(wish)) calmSince = t;
    const word = t - calmSince < 600 ? '' : loader.fails > 1 ? 'Détail indisponible pour le moment' : 'Chargement du détail…';
    if (word !== said) {
      said = $('#net').textContent = word;
      $('#net').hidden = !word;
    }
    if (e.dirty) {
      e.render();
      if (labels) place();
    }
  }
  if (innerWidth < 820) {
    panel.classList.add('shut');
    $('#fold').textContent = 'Légende';
    $('#fold').setAttribute('aria-expanded', 'false');
  }
  addEventListener('online', () => {
    loader.retry = 0;
    stirred = true;
  });
  addEventListener('resize', () => {
    const eu = $('#views [aria-pressed=true]')?.textContent === 'Europe';
    resize();
    if (eu && !fly) put(pose('Europe'));
  });
  cv.addEventListener('webglcontextlost', (v) => {
    v.preventDefault();
    fail('Affichage interrompu', 'La carte graphique a coupé l’affichage. Rechargez la page.');
  });
  document.body.classList.add('on');
  resize();
  put(pose('Europe'));
  mark('Europe');
  requestAnimationFrame((t) => {
    last = t;
    frame(t);
  });
  setTimeout(() => {
    $('#load').hidden = true;
  }, 60);
  const at = (lo, la) => {
    const [x, z] = lonLatToScene(lo, la),
      v = new Vector3(x, Math.max(0, field.height(x, z, !tall)) * e.u.uE.value, z).project(cam);
    return [(v.x * 0.5 + 0.5) * W, (0.5 - v.y * 0.5) * H];
  };
  window.carte = {
    e,
    field,
    loader,
    go,
    put,
    pose,
    now,
    ctl,
    at,
    get ready() {
      return lift === +tall && !fly && !stirred && !loader.missing(wish) && e.u.uLm.value >= 1 && !e.dirty;
    },
  };
}
start().catch((x) => {
  console.error(x);
  fail('La carte n’a pas pu se charger', String(x?.message || x));
});
