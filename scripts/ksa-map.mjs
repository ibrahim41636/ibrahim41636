// Builds the Saudi Arabia map used in the home page coverage section (public/images/ksa-map.svg) from
// Natural Earth 1:10m data (public domain, https://www.naturalearthdata.com). The data is not kept in
// the repository; download the GeoJSON files into one folder, then run:
//
//   node scripts/ksa-map.mjs <folder>
//
// Files used (github.com/nvkelso/natural-earth-vector, folder geojson/): ne_10m_admin_0_countries,
// ne_10m_admin_1_states_provinces_lines, ne_10m_roads, ne_10m_railroads, ne_10m_urban_areas.
// The projection (Web Mercator over the box below) lives in src/data/ksa-map.ts, which the page also
// uses to place the city pins, so the two always line up.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BOX, WIDTH, HEIGHT, project } from "../src/data/ksa-map.ts";

const dir = process.argv[2];
if (!dir) { console.error("usage: node scripts/ksa-map.mjs <folder with Natural Earth GeoJSON>"); process.exit(1); }
const load = (name) => JSON.parse(readFileSync(join(dir, `${name}.geojson`), "utf8")).features;

// ---------------------------------------------------------------- geometry helpers (in SVG units)
const PAD = 6; // clip a little outside the view so strokes do not stop at the edge
const R = { x0: -PAD, y0: -PAD, x1: WIDTH + PAD, y1: HEIGHT + PAD };
const inBoxLL = ([lon, lat]) => lon > BOX.west - 2 && lon < BOX.east + 2 && lat > BOX.south - 2 && lat < BOX.north + 2;

/** Sutherland–Hodgman: a ring clipped to the view rectangle. */
function clipRing(pts) {
  const edges = [
    (p) => p[0] >= R.x0, (p) => p[0] <= R.x1, (p) => p[1] >= R.y0, (p) => p[1] <= R.y1,
  ];
  const cut = [
    (a, b) => [R.x0, a[1] + ((b[1] - a[1]) * (R.x0 - a[0])) / (b[0] - a[0])],
    (a, b) => [R.x1, a[1] + ((b[1] - a[1]) * (R.x1 - a[0])) / (b[0] - a[0])],
    (a, b) => [a[0] + ((b[0] - a[0]) * (R.y0 - a[1])) / (b[1] - a[1]), R.y0],
    (a, b) => [a[0] + ((b[0] - a[0]) * (R.y1 - a[1])) / (b[1] - a[1]), R.y1],
  ];
  let out = pts;
  for (let e = 0; e < 4 && out.length; e++) {
    const inside = edges[e], input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[(i + input.length - 1) % input.length], b = input[i];
      if (inside(b)) { if (!inside(a)) out.push(cut[e](a, b)); out.push(b); }
      else if (inside(a)) out.push(cut[e](a, b));
    }
  }
  return out;
}

/** A polyline split into the pieces that fall inside the view rectangle. */
function clipLine(pts) {
  const inside = (p) => p[0] >= R.x0 && p[0] <= R.x1 && p[1] >= R.y0 && p[1] <= R.y1;
  const parts = [];
  let cur = [];
  for (const p of pts) {
    if (inside(p)) cur.push(p);
    else { if (cur.length) cur.push(p); if (cur.length > 1) parts.push(cur); cur = []; }
  }
  if (cur.length > 1) parts.push(cur);
  return parts;
}

/** Douglas–Peucker simplification. */
function simplify(pts, tol) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s], [bx, by] = pts[e];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
    let max = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol && idx > 0) { keep[idx] = 1; stack.push([s, idx], [idx, e]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Closed rings: split at the point farthest from the start, so both halves have distinct ends. */
function simplifyRing(pts, tol) {
  if (pts.length < 4) return pts;
  const [x0, y0] = pts[0];
  let far = 1, max = -1;
  pts.forEach(([x, y], i) => { const d = Math.hypot(x - x0, y - y0); if (d > max) { max = d; far = i; } });
  return [...simplify(pts.slice(0, far + 1), tol).slice(0, -1), ...simplify(pts.slice(far), tol)];
}

/** Ray casting on [lon, lat] rings (outer and holes alike, even-odd rule). */
function insideRings(rings, [x, y]) {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

const n = (v) => Math.round(v * 10) / 10;
const pathOf = (pts, close) => {
  let d = "", px = 0, py = 0;
  pts.forEach(([x, y], i) => {
    const X = n(x), Y = n(y);
    d += i === 0 ? `M${X} ${Y}` : `l${n(X - px)} ${n(Y - py)}`;
    px = X; py = Y;
  });
  return close ? d + "z" : d;
};

function polygons(features, keep, tol) {
  let d = "";
  for (const f of features) {
    if (!keep(f)) continue;
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const poly of polys) for (const ring of poly) {
      if (!ring.some(inBoxLL)) continue;
      const pts = simplifyRing(clipRing(ring.map(project)), tol);
      if (pts.length >= 3) d += pathOf(pts, true);
    }
  }
  return d;
}

function lines(features, keep, tol, minLen = 0) {
  let d = "";
  for (const f of features) {
    if (!keep(f)) continue;
    const g = f.geometry;
    const ls = g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : [];
    for (const l of ls) {
      if (!l.some(inBoxLL)) continue;
      for (const part of clipLine(l.map(project))) {
        const pts = simplify(part, tol);
        let len = 0;
        for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
        if (pts.length > 1 && len >= minLen) d += pathOf(pts, false);
      }
    }
  }
  return d;
}

// ---------------------------------------------------------------- layers
const countries = load("ne_10m_admin_0_countries");
const isKsa = (f) => f.properties.ADM0_A3 === "SAU";
const land = polygons(countries, (f) => !isKsa(f), 0.5);
const ksa = polygons(countries, isKsa, 0.35);

const regionLines = lines(load("ne_10m_admin_1_states_provinces_lines"), (f) => f.properties.ADM0_A3 === "SAU", 0.5);

// Roads carry no reliable country code in this release, so a road is Saudi when its middle point
// falls inside the Saudi border.
const ksaRings = countries.filter(isKsa).flatMap((f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates).flat());
const roads = load("ne_10m_roads").filter((f) => f.properties.type !== "Ferry Route");
const mid = (f) => { const g = f.geometry; const l = g.type === "LineString" ? g.coordinates : g.coordinates[0]; return l[Math.floor(l.length / 2)]; };
for (const f of roads) f.ksa = insideRings(ksaRings, mid(f));
const major = (f) => /Major Highway|Expressway/i.test(f.properties.type) || f.properties.expressway === 1;
const roadsKsaMajor = lines(roads, (f) => f.ksa && major(f), 0.3);
const roadsKsaMinor = lines(roads, (f) => f.ksa && !major(f), 0.35);
const roadsOther = lines(roads, (f) => !f.ksa, 0.5, 2);

const railFeatures = load("ne_10m_railroads");
for (const f of railFeatures) f.ksa = insideRings(ksaRings, mid(f));
const rails = lines(railFeatures, (f) => f.ksa, 0.35);
const urban = polygons(load("ne_10m_urban_areas"), () => true, 0.4);

// ---------------------------------------------------------------- the SVG (colours as classes so the page theme can follow)
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" preserveAspectRatio="xMidYMid slice">
<defs>
<radialGradient id="glow" cx="50%" cy="45%" r="75%"><stop offset="0" stop-color="#06291d"/><stop offset="1" stop-color="#020f0a"/></radialGradient>
<pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#a6e6b0" stroke-opacity=".05" stroke-width=".6"/></pattern>
</defs>
<style>
.sea{fill:url(#glow)}.grid{fill:url(#grid)}
.land{fill:#0b3122;stroke:#2c624d;stroke-width:.6;stroke-linejoin:round}
.ksa{fill:#104631;stroke:#a6e6b0;stroke-width:1.8;stroke-linejoin:round}
.urban{fill:#e6fbe9;fill-opacity:.55}
.reg{fill:none;stroke:#a6e6b0;stroke-opacity:.28;stroke-width:.7;stroke-dasharray:3 3}
.r0{fill:none;stroke:#7fbf9a;stroke-opacity:.18;stroke-width:.5}
.r1{fill:none;stroke:#bfead0;stroke-opacity:.55;stroke-width:.75;stroke-linecap:round}
.r2{fill:none;stroke:#f2fff4;stroke-opacity:.95;stroke-width:1.5;stroke-linecap:round}
.rail{fill:none;stroke:#e8b85c;stroke-opacity:.95;stroke-width:1.3;stroke-dasharray:5 3}
</style>
<rect class="sea" width="${WIDTH}" height="${HEIGHT}"/><rect class="grid" width="${WIDTH}" height="${HEIGHT}"/>
<path class="land" d="${land}"/>
<path class="r0" d="${roadsOther}"/>
<path class="ksa" d="${ksa}"/>
<path class="reg" d="${regionLines}"/>
<path class="urban" d="${urban}"/>
<path class="r1" d="${roadsKsaMinor}"/>
<path class="r2" d="${roadsKsaMajor}"/>
<path class="rail" d="${rails}"/>
</svg>
`;
writeFileSync("public/images/ksa-map.svg", svg);
console.log(`public/images/ksa-map.svg: ${(svg.length / 1024).toFixed(0)} KB`);
