// Animated map at the top of the home screen: a ship sails each active
// shipment's route from the origin port to the destination port, then settles
// at the ship's latest known position.

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 236;
const PAD = { top: 78, right: 46, bottom: 34, left: 46 };
const DRAW_MS = 700;
const SAIL_MS = 5500;
const ARRIVED_MS = 1100;
const FADE_MS = 350;
const HOLD_MS = 3200;
const MAX_POINTS = 240;

// Shown when there is no active shipment to draw.
const SAMPLE_SCENE = {
  id: null, number: '', from: '', to: '', eta: null, now: null,
  pts: [[121.5, 31.2], [122.8, 29.5], [120.2, 24.5], [116, 20], [111, 12], [105.8, 4.5], [104, 1.2], [100.5, 3.5], [96.5, 6], [88, 6], [80.5, 5.6], [76, 8], [70, 18], [67, 24.8]],
};

/* ---------- Turning a shipment into a scene ---------- */

const round = ([lon, lat]) => [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100];
const lines = (g) => (g?.type === 'LineString' ? [g.coordinates] : g?.type === 'MultiLineString' ? g.coordinates : []);

// Each point continues from the previous one, so a Pacific crossing stays in one piece.
function unwrap(pts) {
  let prev = null;
  return pts.map(([lon, lat]) => {
    let x = lon;
    if (prev != null) { while (x - prev > 180) x -= 360; while (x - prev < -180) x += 360; }
    prev = x;
    return [x, lat];
  });
}

// Gentle curve between two ports, used until the real sea route is available.
function arc(a, b) {
  const [p, q] = unwrap([a, b]);
  const bend = Math.min(12, Math.hypot(q[0] - p[0], q[1] - p[1]) * 0.18);
  return Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t - bend * 4 * t * (1 - t)];
  });
}

export function sceneFrom(s, detail) {
  const features = detail?.route?.features || [];
  const part = { ACTUAL: 0, ESTIMATED: 1 };
  const legs = features
    .filter((f) => f.properties?.feature_type === 'LEG' && f.geometry)
    .sort((a, b) => (a.properties.sequence ?? 0) - (b.properties.sequence ?? 0)
      || (part[a.properties.part] ?? 0) - (part[b.properties.part] ?? 0));
  let pts = [];
  let sailedTo = null;
  for (const f of legs) {
    for (const seg of lines(f.geometry)) pts.push(...seg);
    if (f.properties.part === 'ACTUAL' || f.properties.status === 'COMPLETED') sailedTo = pts[pts.length - 1];
  }
  const from = s.pol || s.origin;
  const to = s.pod || s.destination;
  if (pts.length < 2) {
    if (from?.latitude == null || to?.latitude == null) return null;
    pts = arc([from.longitude, from.latitude], [to.longitude, to.latitude]);
  }
  const vessel = features.find((f) => f.properties?.feature_type === 'VESSEL' && f.geometry);
  const now = vessel?.geometry.coordinates || sailedTo;
  const step = Math.max(1, (pts.length - 1) / MAX_POINTS);
  const thin = [];
  for (let i = 0; i < pts.length - 1; i += step) thin.push(pts[Math.floor(i)]);
  thin.push(pts[pts.length - 1]);
  return {
    id: s.id, number: s.number || '', from: from?.name || '', to: to?.name || '', eta: s.eta || null,
    now: now ? round(now) : null, pts: unwrap(thin).map(round),
  };
}

/* ---------- Drawing ---------- */

const mercator = (lat) => {
  const r = (Math.max(-80, Math.min(80, lat)) * Math.PI) / 180;
  return (Math.log(Math.tan(Math.PI / 4 + r / 2)) * 180) / Math.PI;
};

function projection(pts, width) {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => mercator(p[1]));
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = width - PAD.left - PAD.right;
  const h = HEIGHT - PAD.top - PAD.bottom;
  const k = Math.min(w / Math.max(maxX - minX, 6), h / Math.max(maxY - minY, 6));
  const cx = PAD.left + w / 2, cy = PAD.top + h / 2;
  const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  return ([lon, lat]) => [cx + (lon - mx) * k, cy - (mercator(lat) - my) * k];
}

function landPath(world, project, width) {
  let d = '';
  for (const [outline] of world.land.coordinates) {
    const ring = unwrap(outline); // land that crosses the date line
    for (const dx of [-360, 0, 360]) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let px = null, py = null, path = '';
      for (const [lon, lat] of ring) {
        const [x, y] = project([lon + dx, lat]);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (px == null || Math.abs(x - px) + Math.abs(y - py) > 0.9) {
          path += `${px == null ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`;
          px = x; py = y;
        }
      }
      const visible = maxX > 0 && minX < width && maxY > 0 && minY < HEIGHT;
      if (visible && maxX - minX + maxY - minY > 2) d += `${path}Z`;
    }
  }
  return d;
}

const SHIP = `<g class="rh-flip"><g class="rh-bob">
  <rect x="-20" y="-19" width="8" height="15" rx="1.5" fill="#fff"/><rect x="-18.5" y="-16.5" width="5" height="2.4" rx=".6" fill="#2E86AB"/><rect x="-18.5" y="-22" width="4" height="3.4" fill="#FF6B35"/>
  <rect x="-10.5" y="-10.5" width="8.5" height="6" rx=".9" fill="#FF6B35"/><rect x="-1.2" y="-10.5" width="8.5" height="6" rx=".9" fill="#2E86AB"/><rect x="8.1" y="-10.5" width="8.5" height="6" rx=".9" fill="#F4B942"/>
  <rect x="-6" y="-17.2" width="8.5" height="6" rx=".9" fill="#E8553E"/><rect x="3.3" y="-17.2" width="8.5" height="6" rx=".9" fill="#FF8F5E"/>
  <path d="M-24-4H27L20 6H-20Z" fill="#1C1C1E"/><path d="M-22.2-1H24.6" stroke="#FF6B35" stroke-width="1.6"/>
</g></g>
<path class="rh-wake" d="M-26 7q4.5-3 9 0t9 0 9 0 9 0 9 0 9 0" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>`;

function el(name, attrs = {}, html = '') {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (html) n.innerHTML = html;
  return n;
}

// Port name, kept inside the picture and clear of the route.
function portLabel(name, [x, y], other, width) {
  const anchor = x < 70 ? 'start' : x > width - 70 ? 'end' : 'middle';
  const dx = anchor === 'start' ? -8 : anchor === 'end' ? 8 : 0;
  const t = el('text', { class: 'rh-port', x: x + dx, y: y <= other[1] ? y - 13 : y + 22, 'text-anchor': anchor });
  t.textContent = name;
  return t;
}

const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - ((-2 * t + 2) ** 2) / 2);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

/* ---------- Player ---------- */

// caption(scene) returns { title, text }; href(scene) returns a link or null.
export function createRouteHero(root, { loadWorld, caption, href }) {
  const svg = root.querySelector('svg');
  const cap = root.querySelector('.rh-cap');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let scenes = [];
  let run = 0; // increases on every play, so an older run stops itself
  const alive = (id) => id === run && root.isConnected;

  function paint(scene, id) {
    const width = Math.max(280, root.clientWidth);
    const project = projection(scene.pts, width);
    const px = scene.pts.map(project);
    const d = `M${px.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
    svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    svg.replaceChildren();

    const land = el('path', { class: 'rh-land' });
    const route = el('path', { class: 'rh-route', d });
    const trail = el('path', { class: 'rh-trail', d });
    const start = px[0], end = px[px.length - 1];
    const ports = el('g', {}, `<circle class="rh-from" cx="${start[0]}" cy="${start[1]}" r="5"/>
      <circle class="rh-pulse" cx="${end[0]}" cy="${end[1]}" r="8"/><circle class="rh-to" cx="${end[0]}" cy="${end[1]}" r="6"/>`);
    const names = el('g');
    if (scene.from) names.append(portLabel(scene.from, start, end, width));
    if (scene.to) names.append(portLabel(scene.to, end, start[1] === end[1] ? [0, end[1] - 1] : start, width));
    const ship = el('g', { class: 'rh-ship' }, SHIP);
    const here = el('text', { class: 'rh-here', 'text-anchor': 'middle' });
    here.textContent = 'Latest position';
    svg.append(land, route, trail, ports, ship, names, here);

    loadWorld().then((w) => {
      if (!w || !alive(id)) return;
      land.setAttribute('d', landPath(w, project, width));
      land.classList.add('on');
    });

    const { title, text } = caption(scene);
    cap.innerHTML = '<b></b><small></small>';
    cap.querySelector('b').textContent = title;
    cap.querySelector('small').textContent = text;
    cap.hidden = !title;
    const link = href(scene);
    if (link) root.setAttribute('href', link); else root.removeAttribute('href');

    const total = trail.getTotalLength();
    trail.style.strokeDasharray = `${total} ${total}`;
    const flip = ship.querySelector('.rh-flip');

    // Ship at a fraction of the route (0 = origin port, 1 = destination port).
    const place = (f) => {
      const at = f * total;
      const p = trail.getPointAtLength(at);
      const a = trail.getPointAtLength(Math.max(0, at - 9));
      const b = trail.getPointAtLength(Math.min(total, at + 9));
      if (Math.abs(b.x - a.x) > 4) flip.style.transform = `scaleX(${b.x < a.x ? -1 : 1})`;
      ship.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`);
      trail.style.strokeDashoffset = total - at;
      return p;
    };

    let nowAt = null;
    if (scene.now) {
      const near = scene.pts[0][0] + ((((scene.now[0] - scene.pts[0][0]) % 360) + 540) % 360) - 180;
      const candidates = [near - 360, near, near + 360].map((lon) => project([lon, scene.now[1]]));
      let best = Infinity;
      for (let i = 0; i <= 300; i++) {
        const p = trail.getPointAtLength((i / 300) * total);
        for (const [x, y] of candidates) {
          const dist = Math.hypot(p.x - x, p.y - y);
          if (dist < best) { best = dist; nowAt = i / 300; }
        }
      }
    }

    const settle = () => {
      const p = place(nowAt ?? 1);
      if (nowAt == null) return;
      here.setAttribute('x', Math.max(50, Math.min(width - 50, p.x)));
      here.setAttribute('y', p.y - 29);
      here.classList.add('on');
    };
    return { ship, route, ports, place, settle, moves: nowAt != null };
  }

  // Runs fn(0..1) on each frame. Resolves false if this run was replaced.
  const tween = (id, ms, fn) => new Promise((resolve) => {
    let t0 = null;
    const frame = (t) => {
      if (!alive(id)) { resolve(false); return; }
      t0 ??= t;
      const k = clamp01((t - t0) / ms);
      fn(k);
      if (k < 1) requestAnimationFrame(frame); else resolve(true);
    };
    requestAnimationFrame(frame);
  });

  async function play(next = scenes) {
    scenes = next;
    const id = ++run;
    const list = scenes.length ? scenes : [SAMPLE_SCENE];
    if (still.matches) { paint(list[0], id).settle(); return; }
    for (let i = 0; i < list.length; i++) {
      const s = paint(list[i], id);
      s.place(0);
      if (!await tween(id, DRAW_MS, (k) => { s.route.style.opacity = k; s.ports.style.opacity = k; s.ship.style.opacity = k; })) return;
      if (!await tween(id, SAIL_MS, (k) => s.place(easeInOut(k)))) return;
      s.ports.classList.add('reached');
      if (!await tween(id, ARRIVED_MS, () => {})) return;
      if (s.moves) {
        if (!await tween(id, FADE_MS, (k) => { s.ship.style.opacity = 1 - k; })) return;
        s.settle();
        if (!await tween(id, FADE_MS, (k) => { s.ship.style.opacity = k; })) return;
      }
      if (i < list.length - 1 && !await tween(id, HOLD_MS, () => {})) return;
    }
  }

  return {
    play,
    // New data only restarts the animation when the route or dates changed.
    update(next) { if (!run || JSON.stringify(next) !== JSON.stringify(scenes)) play(next); },
    get started() { return run > 0; },
    get connected() { return root.isConnected; },
  };
}
