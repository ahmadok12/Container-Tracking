// Animated map at the top of the home screen: every active shipment's ship sails
// from the origin port to its latest known position and stops there. The rest of
// the route stays dotted. Booked shipments wait at their origin port. Each ship carries its ETA as a label.

const NS = 'http://www.w3.org/2000/svg';
const HEIGHT = 236;
const PAD = { top: 50, right: 46, bottom: 34, left: 46 };
const DRAW_MS = 700;
const SAIL_MS = 5500; // for a whole route; shorter trips take less
const MIN_SAIL_MS = 2000;
const FADE_MS = 350;
const SETTLE_MS = 600; // lets labels glide into place after the last ship stops
const STAGGER_MS = 1200; // gap between departures, so ships on one route don't overlap
const MAX_STAGGER_MS = 4800;
const MAX_POINTS = 240;

// Shown when there is no active shipment to draw.
const SAMPLE_SCENE = {
  id: null, title: '', from: '', to: '', etd: null, eta: null, now: null,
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
  // A booked shipment waits at its origin port, wherever its ship is today.
  const now = s.status === 'IN_TRANSIT' ? vessel?.geometry.coordinates || sailedTo : null;
  const step = Math.max(1, (pts.length - 1) / MAX_POINTS);
  const thin = [];
  for (let i = 0; i < pts.length - 1; i += step) thin.push(pts[Math.floor(i)]);
  thin.push(pts[pts.length - 1]);
  return {
    id: s.id, title: (s.name || '').trim() || s.number || '', from: from?.name || '', to: to?.name || '', etd: s.etd || null, eta: s.eta || null,
    waiting: s.status !== 'IN_TRANSIT', now: now ? round(now) : null, pts: unwrap(thin).map(round),
  };
}

// Puts all routes on the same side of the date line, so they share one map.
function align(scenes) {
  const mid = (pts) => (Math.min(...pts.map((p) => p[0])) + Math.max(...pts.map((p) => p[0]))) / 2;
  const base = mid(scenes[0].pts);
  return scenes.map((s) => {
    const dx = Math.round((base - mid(s.pts)) / 360) * 360;
    return dx ? { ...s, pts: s.pts.map(([lon, lat]) => [lon + dx, lat]) } : s;
  });
}

// Without a reported position, place the ship by its dates.
function byDates({ etd, eta }) {
  const a = Date.parse(etd), b = Date.parse(eta);
  return b > a ? Math.max(0.03, Math.min(0.97, (Date.now() - a) / (b - a))) : 0.5;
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

// Small ship icon, about 24px wide, with a white outline so it reads on land and sea.
const SHIP = `<circle class="rh-hit" r="20"/><g class="rh-flip"><g class="rh-bob">
  <path d="M-12 0H-10V-9H-5V-5H9V0H12.5L9 6H-9Z" fill="#fff" stroke="#fff" stroke-width="3.4" stroke-linejoin="round"/>
  <rect x="-10" y="-9" width="4.4" height="9" rx=".8" fill="#2E86AB"/>
  <rect x="-4.6" y="-5" width="4.2" height="5" rx=".6" fill="#FF6B35"/><rect x=".2" y="-5" width="4.2" height="5" rx=".6" fill="#F4B942"/><rect x="5" y="-5" width="4.2" height="5" rx=".6" fill="#E8553E"/>
  <path d="M-12 0H12.5L9 6H-9Z" fill="#1C1C1E"/>
</g></g>`;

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

const LABEL_H = 20;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

// label(scene) returns the text above a ship; href(scene) returns its link or null.
export function createRouteHero(root, { loadWorld, label, href }) {
  const svg = root.querySelector('svg');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let scenes = [];
  let run = 0; // increases on every play, so an older run stops itself
  const alive = (id) => id === run && root.isConnected;

  function paint(list, id) {
    const width = Math.max(280, root.clientWidth);
    const project = projection(list.flatMap((s) => s.pts), width);
    svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
    svg.replaceChildren();
    const land = el('path', { class: 'rh-land' });
    const routes = el('g'), trails = el('g'), ports = el('g'), names = el('g'), ships = el('g'), tags = el('g');
    svg.append(land, routes, trails, ports, names, ships, tags);

    loadWorld().then((w) => {
      if (!w || !alive(id)) return;
      land.setAttribute('d', landPath(w, project, width));
      land.classList.add('on');
    });

    // Shipments that share a port share one pin and one name.
    const seen = [];
    const addPort = (name, at, other, dest) => {
      const same = seen.find((p) => Math.hypot(p.at[0] - at[0], p.at[1] - at[1]) < 8);
      if (same && (same.dest || !dest)) return;
      ports.append(el('circle', { class: dest ? 'rh-to' : 'rh-from', cx: at[0], cy: at[1], r: dest ? 6 : 5 }));
      if (name && !same) names.append(portLabel(name, at, other, width));
      if (same) same.dest = true; else seen.push({ at, dest });
    };

    const boats = list.map((scene) => {
      const px = scene.pts.map(project);
      const d = `M${px.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}`;
      const start = px[0], end = px[px.length - 1];
      routes.append(el('path', { class: 'rh-route', d }));
      const trail = el('path', { class: 'rh-trail', d });
      trails.append(trail);
      addPort(scene.from, start, end, false);
      addPort(scene.to, end, start[1] === end[1] ? [0, end[1] - 1] : start, true);

      const text = label(scene);
      const link = href(scene);
      const wrap = () => el(link ? 'a' : 'g', link ? { href: link, 'aria-label': `${scene.title}, ${text}` } : {});
      const ship = wrap();
      ship.innerHTML = SHIP;
      ships.append(ship);
      const tag = wrap();
      tag.setAttribute('class', 'rh-tag');
      if (link) { tag.setAttribute('aria-hidden', 'true'); tag.setAttribute('tabindex', '-1'); }
      let w = 0;
      if (text) {
        const t = el('text', { y: 14, 'text-anchor': 'middle' });
        t.textContent = text;
        tag.append(t);
        tags.append(tag);
        w = t.getComputedTextLength() + 14;
        tag.prepend(el('rect', { x: -w / 2, width: w, height: LABEL_H, rx: 10 }));
      }

      const total = trail.getTotalLength();
      trail.style.strokeDasharray = `${total} ${total}`;
      const flip = ship.querySelector('.rh-flip');
      const boat = { x: 0, y: 0, w, tag };
      // Ship at a fraction of the route (0 = origin port, 1 = destination port).
      boat.place = (f) => {
        const at = f * total;
        const p = trail.getPointAtLength(at);
        const a = trail.getPointAtLength(Math.max(0, at - 9));
        const b = trail.getPointAtLength(Math.min(total, at + 9));
        if (Math.abs(b.x - a.x) > 4) flip.style.transform = `scaleX(${b.x < a.x ? -1 : 1})`;
        ship.setAttribute('transform', `translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`);
        trail.style.strokeDashoffset = total - at;
        boat.x = p.x; boat.y = p.y;
      };
      boat.show = (k) => {
        boat.shown = k > 0;
        ship.style.opacity = k; tag.style.opacity = k;
        ship.style.pointerEvents = tag.style.pointerEvents = k > 0 ? '' : 'none';
      };

      boat.now = scene.waiting ? 0 : null;
      if (scene.now) {
        let best = Infinity;
        const spots = [-720, -360, 0, 360, 720].map((dx) => project([scene.now[0] + dx, scene.now[1]]));
        for (let i = 0; i <= 300; i++) {
          const p = trail.getPointAtLength((i / 300) * total);
          for (const [x, y] of spots) {
            const dist = Math.hypot(p.x - x, p.y - y);
            if (dist < best) { best = dist; boat.now = i / 300; }
          }
        }
      }
      boat.now ??= scene.id ? byDates(scene) : 1;
      boat.place(0);
      boat.show(0);
      return boat;
    });

    const nameBoxes = [...names.children].map((n) => { const b = n.getBBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
    // Labels sit above their ships. When that would cover a port name, a label or
    // another ship, they move beside or below the ship, and stack upwards as a last resort.
    const layout = (snap) => {
      const shown = boats.filter((b) => b.shown);
      const taken = [...nameBoxes, ...shown.map((b) => ({ x: b.x - 12, y: b.y - 9, w: 24, h: 15 }))];
      const free = (box) => box.x >= 3 && box.x + box.w <= width - 3 && box.y >= 3 && box.y + box.h <= HEIGHT - 3
        && !taken.some((t) => overlaps(box, t));
      for (const b of shown) {
        if (!b.w) continue;
        const at = (x, y) => ({ x, y, w: b.w, h: LABEL_H });
        const aboveX = Math.max(4, Math.min(width - b.w - 4, b.x - b.w / 2));
        const above = at(aboveX, b.y - 14 - LABEL_H);
        const spots = [above, at(b.x + 16, b.y - 12), at(b.x - 16 - b.w, b.y - 12), at(aboveX, b.y + 10),
          at(b.x + 16, b.y - 4), at(b.x - 16 - b.w, b.y - 4)];
        let box = spots.find(free);
        if (!box) {
          box = { ...above };
          for (let hit, n = 0; n < 12 && (hit = taken.find((t) => overlaps(box, t))); n++) box.y = hit.y - LABEL_H - 2;
          box.y = Math.max(3, box.y);
        }
        taken.push(box);
        const dx = box.x + b.w / 2 - b.x, dy = box.y - b.y;
        const ease = snap || b.dx == null ? 1 : 0.18;
        b.dx = (b.dx ?? 0) + (dx - (b.dx ?? 0)) * ease;
        b.dy = (b.dy ?? 0) + (dy - (b.dy ?? 0)) * ease;
        b.tag.setAttribute('transform', `translate(${(b.x + b.dx).toFixed(2)} ${(b.y + b.dy).toFixed(2)})`);
      }
    };
    return { boats, layout, fade: (k) => { for (const g of [routes, ports, names]) g.style.opacity = k; } };
  }

  // Runs fn(0..1, elapsed ms) on each frame. Resolves false if this run was replaced.
  const tween = (id, ms, fn) => new Promise((resolve) => {
    let t0 = null;
    const frame = (t) => {
      if (!alive(id)) { resolve(false); return; }
      t0 ??= t;
      const k = clamp01((t - t0) / ms);
      fn(k, k * ms);
      if (k < 1) requestAnimationFrame(frame); else resolve(true);
    };
    requestAnimationFrame(frame);
  });

  async function play(next = scenes) {
    scenes = next;
    const id = ++run;
    const { boats, layout, fade } = paint(align(scenes.length ? scenes : [SAMPLE_SCENE]), id);
    if (still.matches) {
      boats.forEach((b) => { b.place(b.now); b.show(1); });
      layout(true);
      return;
    }

    if (!await tween(id, DRAW_MS, fade)) return;
    const gap = Math.min(STAGGER_MS, MAX_STAGGER_MS / Math.max(1, boats.length - 1));
    const trips = boats.map((b, i) => ({ b, start: gap * i, ms: Math.max(MIN_SAIL_MS, SAIL_MS * b.now) }));
    const total = Math.max(...trips.map((t) => t.start + t.ms)) + SETTLE_MS;
    await tween(id, total, (k, ms) => {
      for (const { b, start, ms: length } of trips) {
        b.place(easeInOut(clamp01((ms - start) / length)) * b.now);
        b.show(clamp01((ms - start) / FADE_MS));
      }
      layout(k === 1);
    });
  }

  return {
    play,
    // New data only restarts the animation when a route or date changed.
    update(next) { if (!run || JSON.stringify(next) !== JSON.stringify(scenes)) play(next); },
    get started() { return run > 0; },
    get connected() { return root.isConnected; },
  };
}
