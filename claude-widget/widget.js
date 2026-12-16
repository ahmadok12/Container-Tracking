// Container Tracker widget: the next container to arrive, its voyage, and the other shipments.
// Reads the app's own read-only proxy, which keeps the Tracktainer key on the server.
const APP = "https://container-tracking-seven.vercel.app";
const LIST = APP + "/api/tracktainer?action=list";
const trackUrl = s => APP + "/#/track/" + encodeURIComponent(s.id);

const FULL = { maxWidth: "infinity", maxHeight: "infinity" };
const system = ({ ground = { light: "#FFFFFF", dark: "#1F1F1F" }, well = { light: "#F4F4F4", dark: "#2C2C2C" }, ink = { light: "#1A1A1A", dark: "#EFEFEF" }, gray = { light: "#1A1A1AB3", dark: "#EFEFEFB3" }, accent = ink, muted = { light: "#1A1A1A9E", dark: "#EFEFEF8C" } } = {}) => {
  const t = (s, font, weight, o = {}) => Text(String(s), { font, weight, color: ink, lineLimit: 1, ...o }), pill = (label, color, { icon, font = 15, ...o }) => HStack({ spacing: 6, clip: "capsule", ...o }, icon ? Icon(icon, { font: 17, weight: "semibold", color }) : null, t(label, font, "semibold", { color, padding: { trailing: icon ? 4 : 0 } }));
  return { ground, well, ink, gray, accent, muted, t, second: (s, font = 15, o = {}) => t(s, font, "regular", { color: gray, ...o }),
    round: (icon, label, action, args, o = {}) => Button({ action, args }, Icon(icon, { label, font: 17, color: gray, width: 32, height: 32, ...o })),
    hero: (label, value, font = 34, o = {}) => VStack({ align: "leading", spacing: 2 }, t(label, 15, "regular", { color: gray }), t(value, font, "bold", { contentTransition: "numericText", accentable: true, ...o })),
    pair: (title, line, font = 15, o = {}) => VStack({ align: "leading", spacing: font > 13 ? 6 : 4, maxWidth: "infinity", frameAlign: "leading" }, t(title, font, "semibold", o), line ? t(line, font, "regular", { color: gray, ...o }) : null),
    root: { containerBackground: { linear: [ground, ground] }, tint: accent, color: ink, lineGap: 3, padding: 4, ...FULL } }; };
const DAY = 86400000;
const dayAt = (year, month, day) => Date.UTC(year, month - 1, day) / DAY;
const FORMATS = new Map(), formatOf = (locale, options) => { const key = locale + JSON.stringify(options); if (!FORMATS.has(key)) FORMATS.set(key, new Intl.DateTimeFormat(locale, options)); return FORMATS.get(key); };
const dayOf = (when, zone) => {
  if (typeof when === "string" && /^\d{4}-\d{2}-\d{2}([T ][\d:.]+)?$/.test(when)) return dayAt(+when.slice(0, 4), +when.slice(5, 7), +when.slice(8, 10));
  if (typeof when === "number" && Math.abs(when) < 1e7) return when;
  const date = new Date(typeof when === "number" && when >= 1e9 && when < 4e9 ? when * 1000 : when ?? NaN), p = {};
  if (isNaN(date)) return NaN;
  for (const { type, value } of formatOf("en-US", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date)) p[type] = +value;
  return dayAt(p.year, p.month, p.day);
};
const sayDay = (day, locale, options = { weekday: "short", month: "short", day: "numeric" }) => formatOf(locale, { ...options, timeZone: "UTC" }).format(new Date(day * DAY));
const daysUntil = (when, now, zone) => dayOf(when, zone) - dayOf(now, zone);
const count = (n, one, many = one + "s") => n + " " + (+n === 1 ? one : many);
const midnights = (now, n = 3) => Array.from({ length: n }, (_, i) => { const d = new Date(now); return { at: new Date(d.getFullYear(), d.getMonth(), d.getDate() + i + 1).getTime() + 1000, state: {} }; });

const P = (light, dark) => ({ light, dark });
const ORANGE = P("#FF6B35", "#FF8F5E"), DEEP = P("#B8430F", "#FF9A6B"), LATE = P("#B42D22", "#FF7A6E"), TRACK = P("#17171A26", "#F2F2F230");
const S = system({ ground: P("#F6F3F1", "#1C1C1E"), well: P("#FFFFFF", "#2A2A2D"), ink: P("#17171A", "#F2F2F2"), gray: P("#17171AB3", "#F2F2F2B3"), muted: P("#17171A9E", "#F2F2F28C"), accent: ORANGE });
const { t, second, hero, pair, round, gray, muted } = S, root = { ...S.root, align: "leading", spacing: 0 };
const WIDE = { maxWidth: "infinity" }, LEFT = { ...WIDE, frameAlign: "leading" }, FIX = { fixedSize: true };

const WORD = { IN_TRANSIT: "On the way", PLANNED: "Booked", PENDING: "Waiting for data", ARRIVED: "Arrived", COMPLETED: "Delivered", CANCELLED: "Cancelled" };
const ACTIVE = s => !s.failure && ["IN_TRANSIT", "PLANNED", "PENDING"].includes(s.status);
const DONE = s => s.status === "ARRIVED" || s.status === "COMPLETED";
const code = p => (p && p.code ? String(p.code).slice(-3) : "");
const port = (s, end) => (s[end] && s[end].name) || "";

function ordered(items, now, zone) {
  const rank = s => { const n = s.eta ? daysUntil(s.eta, now, zone) : NaN;
    if (ACTIVE(s) && n >= -14) return 0; if (ACTIVE(s) && !s.eta) return 1; if (s.status === "ARRIVED") return 2; if (ACTIVE(s)) return 3; return 4; };
  return items.slice().sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? (a.eta < b.eta ? -1 : a.eta > b.eta ? 1 : 0) : (a.eta || "") < (b.eta || "") ? 1 : -1));
}
// Where the container is between departure and arrival, 0 to 1, by calendar days.
function progress(s, now, zone) {
  if (DONE(s)) return 1;
  if (s.status !== "IN_TRANSIT" || !s.etd || !s.eta) return 0;
  const a = dayOf(s.etd, zone), b = dayOf(s.eta, zone), d = dayOf(now, zone);
  return b > a ? Math.min(Math.max((d - a) / (b - a), 0), 1) : 0.5;
}
// The hero: how long until it arrives, and the verdict.
function when(s, now, zone) {
  if (s.failure) return { big: "Not found", late: "" };
  if (s.status === "CANCELLED") return { big: "Cancelled", late: "" };
  if (s.status === "COMPLETED") return { big: "Delivered", late: "" };
  if (s.status === "ARRIVED") return { big: "Arrived", late: "" };
  if (!s.eta) return { big: "No date yet", late: "" };
  const n = daysUntil(s.eta, now, zone), late = s.delayDays > 0 ? count(s.delayDays, "day") + " late" : "";
  if (n < 0) return { big: "Overdue", late: count(-n, "day") + " past ETA" };
  return { big: n === 0 ? "Today" : n === 1 ? "Tomorrow" : count(n, "day"), late };
}
const toWords = s => (port(s, "destination") ? "To " + port(s, "destination") : s.number || "Shipment");
const etaWords = (s, ctx) => (s.eta ? (DONE(s) ? "Arrived " : "ETA ") + sayDay(dayOf(s.eta, ctx.timeZone), ctx.locale) : WORD[s.status] || "No date yet");

// The motif: the voyage line, from port to port, with the ship where it is now.
function voyage(s, ctx, w, codes) {
  const p = progress(s, ctx.now, ctx.timeZone), C = 36, W = codes ? w - 2 * (C + 8) : w, I = 32;
  const line = ZStack({ align: "leading", width: W, height: I },
    Capsule({ fill: TRACK, width: W, height: 10 }),
    Capsule({ fill: ORANGE, width: Math.max(10, p * W), height: 10 }),
    ZStack({ width: I, height: I, offset: { x: p * (W - I), y: 0 } }, Circle({ fill: ORANGE, width: I, height: I }), Icon("boat", { font: 17, style: "fill", color: "#17171A", label: WORD[s.status] || "Ship" })));
  if (!codes) return line;
  return HStack({ spacing: 8, ...LEFT }, t(code(s.origin) || "—", 13, "semibold", { width: C, color: gray }), line, t(code(s.destination) || "—", 13, "semibold", { width: C, textAlign: "trailing", frameAlign: "trailing", color: gray }));
}
function top(s, ctx, small) {
  const h = when(s, ctx.now, ctx.timeZone), font = small ? (h.big.length <= 8 ? 28 : 20) : h.big.length <= 9 ? 34 : 28;
  return VStack({ align: "leading", spacing: 2, ...LEFT },
    t(toWords(s), 15, "regular", { color: gray, ...LEFT, minScale: 0.8 }),
    HStack({ align: "firstTextBaseline", spacing: 8, ...LEFT },
      t(h.big, font, "bold", { contentTransition: "numericText", accentable: true, minScale: 0.8, layoutPriority: 1 }),
      h.late && !small ? t(h.late, 15, "semibold", { color: LATE, ...FIX }) : null, Spacer({ minLength: 0 })));
}
const meta = (s, ctx, small) => second(small ? s.number || "" : [s.number, etaWords(s, ctx)].filter(Boolean).join(" · "), small ? 13 : 15, { color: muted, ...LEFT, padding: { top: 6 } });

// One line a shipment: number, where it goes and its state, the date.
// A shipment row: 1 line in large, 2 lines (number over port and state) where there is room.
function row(s, ctx, h, two) {
  const lateNow = ACTIVE(s) && s.delayDays > 0, date = s.eta ? sayDay(dayOf(s.eta, ctx.timeZone), ctx.locale, { month: "short", day: "numeric" }) : "—";
  const line = second([port(s, "destination") || s.name, lateNow ? count(s.delayDays, "day") + " late" : WORD[s.status]].filter(Boolean).join(" · "), 13, { ...LEFT, ...(lateNow ? { color: LATE } : {}) });
  return Link(trackUrl(s), two
    ? HStack({ spacing: 12, height: h, ...LEFT }, VStack({ align: "leading", spacing: 4, ...LEFT }, t(s.number || "Unknown number", 13, "semibold"), line), t(date, 13, "semibold", FIX))
    : HStack({ spacing: 10, height: h, ...LEFT }, t(s.number || "Unknown number", 13, "semibold", FIX), line, t(date, 13, "semibold", FIX)));
}
function list(rows, ctx, rowH, title) {
  return ZStack({ align: "topTrailing", ...FULL },
    List({ id: "shipments", spacing: 0 },
      Header({ height: 32, padding: { trailing: 32 } }, t(title, 17, "semibold", { ...LEFT, minScale: 0.8 })),
      rows.map(s => row(s, ctx, rowH, rowH >= 48))),
    round("arrow-clockwise", "Refresh", "refresh", null, { frameAlign: "trailing" }));
}
function stats(items) {
  const n = f => items.filter(f).length;
  const cell = (label, value) => VStack({ align: "leading", spacing: 2, ...LEFT }, t(String(value), 28, "bold"), second(label, 15));
  return HStack({ spacing: 16, ...LEFT, padding: { vertical: 12 } }, cell("On the way", n(s => s.status === "IN_TRANSIT")), cell("Booked", n(s => s.status === "PLANNED" || s.status === "PENDING")), cell("Arrived", n(DONE)));
}
// Sailed and due dates under the ends of the voyage line.
const dates = (s, ctx) => HStack({ ...LEFT, padding: { top: 4 } },
  second(s.etd ? "Sailed " + sayDay(dayOf(s.etd, ctx.timeZone), ctx.locale, { month: "short", day: "numeric" }) : "Not sailed yet", 13, FIX), Spacer({ minLength: 8 }),
  second(s.eta ? (DONE(s) ? "Arrived " : "Due ") + sayDay(dayOf(s.eta, ctx.timeZone), ctx.locale, { month: "short", day: "numeric" }) : "No date yet", 13, FIX));
function emptyState(ctx) {
  const loading = !ctx.state.items;
  return VStack({ spacing: 8, ...FULL },
    Icon("shipping-container", { font: 34, style: "duotone", color: DEEP, fill: ORANGE }),
    t(loading ? (ctx.family === "small" ? "Loading" : "Loading shipments") : ctx.family === "small" ? "None yet" : "No shipments yet", 17, "semibold"),
    ctx.family === "small" ? null : second(loading ? "Checking Tracktainer" : "Add containers in Tracktainer", 13));
}

widget = {
  layout: 2,
  initialState: { items: null, at: 0, pick: {} },
  refreshMinutes: 60,
  async load(ctx) {
    const r = await fetch(LIST);
    if (!r.ok) throw new Error("HTTP " + r.status + " for shipment list: " + (await r.text()).slice(0, 200));
    const body = await r.json();
    if (!body || !Array.isArray(body.items)) throw new Error("Unexpected shipment list");
    ctx.state.items = body.items.slice(0, 25).map(s => ({ id: s.id, number: s.number, name: s.name, status: s.status, failure: s.failure,
      origin: s.origin ? { name: s.origin.name, code: s.origin.code } : null, destination: s.destination ? { name: s.destination.name, code: s.destination.code } : null,
      etd: s.etd, eta: s.eta, delayDays: s.delayDays }));
    ctx.state.at = ctx.now;
  },
  timeline(ctx) { return midnights(ctx.now); },
  relevantNow(ctx) { const s = (ctx.state.items || []).filter(ACTIVE).find(x => x.eta); if (!s) return false; const n = daysUntil(s.eta, ctx.now, ctx.timeZone); return n >= 0 && n <= 1; },
  actions: {
    async refresh(ctx) { await widget.load(ctx); },
    async next(ctx) { const n = (ctx.state.items || []).length, p = { ...(ctx.state.pick || {}) }; if (n < 2) return; p[ctx.family] = ((p[ctx.family] || 0) + 1) % n; ctx.state.pick = p; },
  },
  leftOut: { small: ["refresh"], large: ["next"], extraLarge: ["next"] },
  render(ctx) {
    const f = ctx.family, items = ordered(ctx.state.items || [], ctx.now, ctx.timeZone);
    if (!items.length) return VStack(root, emptyState(ctx));
    const flip = f === "small" || f === "medium", s = items[flip ? ((ctx.state.pick || {})[f] || 0) % items.length : 0], rest = items.slice(1), room = ctx.width - 40;
    const next = Button({ action: "next", hidden: items.length < 2 }, Icon("caret-right", { font: 17, weight: "semibold", label: "Next shipment", width: 36, height: 36, background: S.well, cornerRadius: 18, color: S.ink }));
    if (f === "small") return VStack(root, top(s, ctx, true), meta(s, ctx, true), Spacer({ minLength: 4 }), HStack({ spacing: 8, ...LEFT }, voyage(s, ctx, room - 44, false), next));
    if (f === "medium") return VStack(root,
      HStack({ align: "top", spacing: 8, ...LEFT }, Link(trackUrl(s), VStack({ align: "leading", spacing: 0, ...LEFT }, top(s, ctx), meta(s, ctx))), round("arrow-clockwise", "Refresh", "refresh", null, { frameAlign: "topTrailing" })),
      Spacer({ minLength: 4 }), HStack({ spacing: 8, ...LEFT }, voyage(s, ctx, room - 44, true), next));
    const head = w => Link(trackUrl(s), VStack({ align: "leading", spacing: 0, ...LEFT }, top(s, ctx), meta(s, ctx), VStack({ padding: { top: 8 } }, voyage(s, ctx, w, true))));
    if (f === "extraWide") {
      const colW = (ctx.width - 40 - 32) / 2;
      return HStack({ ...root, align: "top", spacing: 32 },
        VStack({ align: "leading", spacing: 0, width: colW, maxHeight: "infinity" }, head(colW), dates(s, ctx), Spacer({ minLength: 16 }), stats(items)),
        VStack({ width: colW, maxHeight: "infinity" }, list(items, ctx, 56, count(items.length, "shipment"))));
    }
    const big = f === "extraLarge", more = rest.length ? count(rest.length, "more shipment") : "No other shipments";
    return VStack(root, VStack({ padding: { bottom: big ? 0 : 16 }, ...LEFT }, head(room)), big ? dates(s, ctx) : null, big ? stats(items) : null, list(rest, ctx, big ? 56 : 36, more));
  },
  extraWide: ctx => widget.render(ctx),
  lockScreen: {
    circular: ctx => { const s = ordered(ctx.state.items || [], ctx.now, ctx.timeZone)[0];
      if (!s) return VStack({ spacing: 0 }, Icon("boat", { font: 20, label: "Shipments" }), Text("—", { font: 15, weight: "semibold" }));
      const n = s.eta && !DONE(s) ? daysUntil(s.eta, ctx.now, ctx.timeZone) : null;
      return Gauge({ value: progress(s, ctx.now, ctx.timeZone), min: 0, max: 1, label: "ETA", valueLabel: n === null ? (DONE(s) ? "In" : "—") : n < 0 ? "Due" : String(n) + "d", style: "circularCapacity" }); },
    rectangular: ctx => { const s = ordered(ctx.state.items || [], ctx.now, ctx.timeZone)[0];
      return VStack({ align: "leading", spacing: 0, maxWidth: "infinity", frameAlign: "leading" },
        Text(s ? toWords(s) : "Shipments", { font: 15, weight: "semibold", lineLimit: 1, minScale: 0.6 }),
        Text(s ? when(s, ctx.now, ctx.timeZone).big + (s.eta && !DONE(s) ? " · " + sayDay(dayOf(s.eta, ctx.timeZone), ctx.locale, { month: "short", day: "numeric" }) : "") : "No shipments yet", { font: 15, lineLimit: 1, minScale: 0.6 }),
        s ? Progress({ value: progress(s, ctx.now, ctx.timeZone), total: 1 }) : null); },
    inline: ctx => { const s = ordered(ctx.state.items || [], ctx.now, ctx.timeZone)[0];
      return Text(s ? (port(s, "destination") || "Ship") + " " + when(s, ctx.now, ctx.timeZone).big.toLowerCase() : "No shipments", { lineLimit: 1 }); },
  },
};
