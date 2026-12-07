// Builds the Saudi Arabia map used in the home page coverage section (public/images/ksa-map.svg) from
// Natural Earth 1:10m data (public domain, https://www.naturalearthdata.com). It is a line map in the
// page colours, on a transparent background: terrain contours, coasts, borders, provinces, rivers, lakes,
// roads, railways and urban areas. Saudi Arabia is fully drawn; the neighbouring countries fade out with distance from
// the Saudi border (an SVG mask built from a blurred copy of the border), so the map melts into the page.
//
// Download the GeoJSON files below into one folder (github.com/nvkelso/natural-earth-vector, folder
// geojson/), then run:   node scripts/ksa-map.mjs <folder>
//
//   ne_10m_admin_0_countries, ne_10m_admin_0_boundary_lines_land, ne_10m_coastline,
//   ne_10m_admin_1_states_provinces_lines, ne_10m_roads, ne_10m_railroads, ne_10m_urban_areas,
//   ne_10m_rivers_lake_centerlines, ne_10m_lakes
//
// Terrain contours come from AWS Terrain Tiles (open data; SRTM, GMTED2010, ETOPO1), fetched into
// <folder>/terrarium on first run. The projection (Web Mercator over the box) lives in
// src/data/ksa-map.ts, which the page also uses to place the city pins, so the two always line up.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { join } from "node:path";
import { BOX, WIDTH, HEIGHT, project } from "../src/data/ksa-map.ts";

const dir = process.argv[2];
if (!dir) { console.error("usage: node scripts/ksa-map.mjs <folder with Natural Earth GeoJSON>"); process.exit(1); }
const load = (name) => JSON.parse(readFileSync(join(dir, `${name}.geojson`), "utf8")).features.filter((f) => f.geometry);

// ---------------------------------------------------------------- geometry helpers (in SVG units)
const PAD = 6; // clip a little outside the view so strokes do not stop at the edge
const R = { x0: -PAD, y0: -PAD, x1: WIDTH + PAD, y1: HEIGHT + PAD };
const inBoxLL = ([lon, lat]) => lon > BOX.west - 2 && lon < BOX.east + 2 && lat > BOX.south - 2 && lat < BOX.north + 2;

/** Sutherland–Hodgman: a ring clipped to the view rectangle. */
function clipRing(pts) {
  const inside = [(p) => p[0] >= R.x0, (p) => p[0] <= R.x1, (p) => p[1] >= R.y0, (p) => p[1] <= R.y1];
  const cut = [
    (a, b) => [R.x0, a[1] + ((b[1] - a[1]) * (R.x0 - a[0])) / (b[0] - a[0])],
    (a, b) => [R.x1, a[1] + ((b[1] - a[1]) * (R.x1 - a[0])) / (b[0] - a[0])],
    (a, b) => [a[0] + ((b[0] - a[0]) * (R.y0 - a[1])) / (b[1] - a[1]), R.y0],
    (a, b) => [a[0] + ((b[0] - a[0]) * (R.y1 - a[1])) / (b[1] - a[1]), R.y1],
  ];
  let out = pts;
  for (let e = 0; e < 4 && out.length; e++) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const a = input[(i + input.length - 1) % input.length], b = input[i];
      if (inside[e](b)) { if (!inside[e](a)) out.push(cut[e](a, b)); out.push(b); }
      else if (inside[e](a)) out.push(cut[e](a, b));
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

function polygons(features, keep, tol, minArea = 0) {
  let d = "";
  for (const f of features) {
    if (!keep(f)) continue;
    const g = f.geometry;
    const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
    for (const poly of polys) for (const ring of poly) {
      if (!ring.some(inBoxLL)) continue;
      const pts = simplifyRing(clipRing(ring.map(project)), tol);
      if (pts.length < 3) continue;
      let area = 0;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) area += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
      if (Math.abs(area) / 2 >= minArea) d += pathOf(pts, true);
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
const ksa = polygons(countries, (f) => f.properties.ADM0_A3 === "SAU", 0.25);

const coast = lines(load("ne_10m_coastline"), () => true, 0.25, 1);
const borders = lines(load("ne_10m_admin_0_boundary_lines_land"), () => true, 0.3);
const provinces = lines(load("ne_10m_admin_1_states_provinces_lines"), () => true, 0.4);
const rivers = lines(load("ne_10m_rivers_lake_centerlines"), () => true, 0.3, 2);
const lakes = polygons(load("ne_10m_lakes"), () => true, 0.3, 4);
const urban = polygons(load("ne_10m_urban_areas"), () => true, 0.3);
const roads = load("ne_10m_roads").filter((f) => f.properties.type !== "Ferry Route");
const major = (f) => /Major Highway|Expressway/i.test(f.properties.type) || f.properties.expressway === 1;
const roadsMajor = lines(roads, major, 0.25);
const roadsMinor = lines(roads, (f) => !major(f), 0.3, 1.5);
const rails = lines(load("ne_10m_railroads"), () => true, 0.3);

// ---------------------------------------------------------------- terrain contours
// Elevation tiles (Terrarium encoding, zoom 7) use Web Mercator like the map, so they map onto the box
// linearly. The grid is one sample per SVG unit, lightly smoothed, then traced with marching squares.
const Z = 7, TILE = 256, WORLD = TILE * 2 ** Z;
const gx = (lon) => ((lon + 180) / 360) * WORLD;
const gy = (lat) => ((1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2) * WORLD;
const X0 = gx(BOX.west), Y0 = gy(BOX.north), S = WIDTH / (gx(BOX.east) - X0); // SVG units per tile pixel
const tx0 = Math.floor(X0 / TILE), tx1 = Math.floor((gx(BOX.east) - 1) / TILE);
const ty0 = Math.floor(Y0 / TILE), ty1 = Math.floor((Y0 + HEIGHT / S - 1) / TILE);
const tileDir = join(dir, "terrarium");
mkdirSync(tileDir, { recursive: true });
const MW = (tx1 - tx0 + 1) * TILE, MH = (ty1 - ty0 + 1) * TILE;
const dem = new Float32Array(MW * MH);
for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
  const file = join(tileDir, `${Z}-${tx}-${ty}.png`);
  if (!existsSync(file)) {
    const res = await fetch(`https://elevation-tiles-prod.s3.amazonaws.com/terrarium/${Z}/${tx}/${ty}.png`);
    if (!res.ok) throw new Error(`tile ${Z}/${tx}/${ty}: ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) {
    const k = (y * TILE + x) * info.channels;
    dem[((ty - ty0) * TILE + y) * MW + (tx - tx0) * TILE + x] = data[k] * 256 + data[k + 1] + data[k + 2] / 256 - 32768;
  }
}
const GW = WIDTH + 1, GH = HEIGHT + 1;
let grid = new Float32Array(GW * GH);
for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
  const sx = X0 - tx0 * TILE + i / S, sy = Y0 - ty0 * TILE + j / S;
  const x = Math.min(Math.max(Math.floor(sx), 0), MW - 2), y = Math.min(Math.max(Math.floor(sy), 0), MH - 2);
  const fx = sx - x, fy = sy - y;
  const a = dem[y * MW + x], b2 = dem[y * MW + x + 1], c = dem[(y + 1) * MW + x], d = dem[(y + 1) * MW + x + 1];
  grid[j * GW + i] = (a * (1 - fx) + b2 * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
for (let pass = 0; pass < 2; pass++) { // 3x3 box blur, twice: smooth lines instead of pixel noise
  const out = new Float32Array(GW * GH);
  for (let j = 0; j < GH; j++) for (let i = 0; i < GW; i++) {
    let sum = 0, cnt = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const y = j + dj, x = i + di;
      if (x >= 0 && y >= 0 && x < GW && y < GH) { sum += grid[y * GW + x]; cnt++; }
    }
    out[j * GW + i] = sum / cnt;
  }
  grid = out;
}

/** Marching squares: the contour at one level, as chained polylines in SVG units. */
function contour(level) {
  const segs = [];
  const at = (i, j) => grid[j * GW + i];
  const edge = (i, j, side) => { // side 0 top, 1 right, 2 bottom, 3 left
    const [ax, ay, bx, by] = side === 0 ? [i, j, i + 1, j] : side === 1 ? [i + 1, j, i + 1, j + 1] : side === 2 ? [i, j + 1, i + 1, j + 1] : [i, j, i, j + 1];
    const va = at(ax, ay), vb = at(bx, by), t = (level - va) / (vb - va);
    const key = side === 0 ? `h${i},${j}` : side === 2 ? `h${i},${j + 1}` : side === 1 ? `v${i + 1},${j}` : `v${i},${j}`;
    return { key, p: [ax + (bx - ax) * t, ay + (by - ay) * t] };
  };
  const TABLE = { 1: [[3, 2]], 2: [[2, 1]], 3: [[3, 1]], 4: [[0, 1]], 5: [[3, 0], [2, 1]], 6: [[0, 2]], 7: [[3, 0]], 8: [[3, 0]], 9: [[0, 2]], 10: [[3, 2], [0, 1]], 11: [[0, 1]], 12: [[3, 1]], 13: [[2, 1]], 14: [[3, 2]] };
  for (let j = 0; j < GH - 1; j++) for (let i = 0; i < GW - 1; i++) {
    const c = (at(i, j) > level ? 8 : 0) | (at(i + 1, j) > level ? 4 : 0) | (at(i + 1, j + 1) > level ? 2 : 0) | (at(i, j + 1) > level ? 1 : 0);
    for (const [a, b] of TABLE[c] ?? []) segs.push([edge(i, j, a), edge(i, j, b)]);
  }
  // Chain segments that share an edge point.
  const byKey = new Map();
  segs.forEach((s, idx) => { for (const e of s) { const l = byKey.get(e.key); l ? l.push(idx) : byKey.set(e.key, [idx]); } });
  const used = new Uint8Array(segs.length);
  const chains = [];
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0]) continue;
    used[s0] = 1;
    const chain = [segs[s0][0], segs[s0][1]];
    for (const dirn of [1, -1]) {
      for (;;) {
        const end = dirn === 1 ? chain[chain.length - 1] : chain[0];
        const next = (byKey.get(end.key) ?? []).find((k) => !used[k]);
        if (next === undefined) break;
        used[next] = 1;
        const [a, b] = segs[next];
        const add = a.key === end.key ? b : a;
        if (dirn === 1) chain.push(add); else chain.unshift(add);
      }
    }
    chains.push(chain.map((e) => e.p));
  }
  return chains;
}
const LEVELS = [250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000];
let contours = "", contoursIndex = "";
for (const level of LEVELS) {
  for (const chain of contour(level)) {
    const [fx, fy] = chain[0], [lx, ly] = chain[chain.length - 1];
    const closed = Math.hypot(fx - lx, fy - ly) < 1e-6;
    const pts = closed ? simplifyRing(chain.slice(0, -1), 0.35) : simplify(chain, 0.35);
    let len = 0;
    for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (len < 8) continue;
    if (level % 1000 === 0) contoursIndex += pathOf(pts, closed); else contours += pathOf(pts, closed);
  }
}

// ---------------------------------------------------------------- the SVG
// Everything sits under the "focus" mask: white inside Saudi Arabia, fading to black with distance from
// its border (a thick, blurred copy of the border). The Saudi border is drawn on top, unmasked.
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}">
<defs>
<path id="ksa" d="${ksa}"/>
<filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="34"/></filter>
<mask id="focus" maskUnits="userSpaceOnUse" x="0" y="0" width="${WIDTH}" height="${HEIGHT}">
<rect width="${WIDTH}" height="${HEIGHT}" fill="#000"/>
<use href="#ksa" fill="#fff" stroke="#fff" stroke-width="130" stroke-linejoin="round" filter="url(#soft)"/>
<use href="#ksa" fill="#fff"/>
</mask>
</defs>
<style>
.land{fill:#2a302d;fill-opacity:.035}
.topo{fill:none;stroke:#9d9585;stroke-opacity:.8;stroke-width:.4}
.topo-i{fill:none;stroke:#7f7767;stroke-opacity:.9;stroke-width:.6}
.urban{fill:#9d9485;fill-opacity:.55}
.lake{fill:#e4ded3;stroke:#7d776d;stroke-width:.45}
.river{fill:none;stroke:#7d776d;stroke-opacity:.85;stroke-width:.55}
.prov{fill:none;stroke:#7d776d;stroke-opacity:.7;stroke-width:.5;stroke-dasharray:2.5 2}
.minor{fill:none;stroke:#4f4a43;stroke-opacity:.72;stroke-width:.5;stroke-linecap:round}
.major{fill:none;stroke:#222723;stroke-opacity:.9;stroke-width:1.05;stroke-linecap:round}
.rail{fill:none;stroke:#2f3431;stroke-opacity:.8;stroke-width:.6;stroke-dasharray:3 1.6}
.border{fill:none;stroke:#2f3431;stroke-opacity:.8;stroke-width:.8;stroke-dasharray:5 2.5}
.coast{fill:none;stroke:#2f3431;stroke-opacity:.85;stroke-width:.8;stroke-linejoin:round}
.ksa-halo{fill:none;stroke:#f7f6f2;stroke-width:4;stroke-linejoin:round}
.ksa-line{fill:none;stroke:#121614;stroke-width:1.5;stroke-linejoin:round}
</style>
<g mask="url(#focus)">
<use href="#ksa" class="land"/>
<path class="topo" d="${contours}"/>
<path class="topo-i" d="${contoursIndex}"/>
<path class="urban" d="${urban}"/>
<path class="lake" d="${lakes}"/>
<path class="river" d="${rivers}"/>
<path class="prov" d="${provinces}"/>
<path class="minor" d="${roadsMinor}"/>
<path class="major" d="${roadsMajor}"/>
<path class="rail" d="${rails}"/>
<path class="border" d="${borders}"/>
<path class="coast" d="${coast}"/>
</g>
<use href="#ksa" class="ksa-halo"/>
<use href="#ksa" class="ksa-line"/>
</svg>
`;
writeFileSync("public/images/ksa-map.svg", svg);
console.log(`public/images/ksa-map.svg: ${(svg.length / 1024).toFixed(0)} KB`);
