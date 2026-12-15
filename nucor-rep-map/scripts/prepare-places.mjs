// Builds .build/places.json: every US ZIP code and city mapped to the county (and so the district)
// that contains it, so the atlas can answer "who covers 29730?" or "who covers Rock Hill, SC?".
//
// ZIP centroids come from the `zipcodes` package. Each centroid is projected with the same Albers USA
// projection us-atlas used for the county shapes, then dropped into the county polygon that contains it.
// Centroids that land in water or just outside a coastline snap to the nearest county in the same state.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as topojson from 'topojson-client';
import { geoAlbersUsa, geoPath } from 'd3-geo';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const zipcodes = require('zipcodes');
const data = JSON.parse(fs.readFileSync(path.join(root, '.build/map-data.json'), 'utf8'));

const obj = data.topo.objects.counties;
const features = topojson.feature(data.topo, obj).features;
const project = geoAlbersUsa().scale(1300).translate([487.5, 305]);
const pathGen = geoPath();
const fipsToPostal = Object.fromEntries(Object.entries(data.states).map(([p, s]) => [s.fips, p]));

// grid index over county bounding boxes
const CELL = 8;
const grid = new Map();
const polys = features.map((f, i) => {
  const rings = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const [[x0, y0], [x1, y1]] = pathGen.bounds(f);
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
    for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
      const k = gx * 1000 + gy;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  }
  return { rings, c: pathGen.centroid(f), postal: fipsToPostal[f.id.slice(0, 2)] };
});
function inside(rings, x, y) {
  let hit = false;
  for (const poly of rings) for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i];
      const [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
    }
  }
  return hit;
}
function countyAt(x, y, postal) {
  for (const i of grid.get(Math.floor(x / CELL) * 1000 + Math.floor(y / CELL)) || []) {
    if (inside(polys[i].rings, x, y)) return { i, snapped: false };
  }
  let best = -1;
  let bd = Infinity;
  polys.forEach((p, i) => {
    if (p.postal !== postal) return;
    const d = (p.c[0] - x) ** 2 + (p.c[1] - y) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best >= 0 && bd < 40 * 40 ? { i: best, snapped: true } : null;
}

// some ZIP codes belong to a single business or agency ("Bank Of America", "Texas Dept Of
// Correction"); their ZIPs stay searchable, but they are not towns, so keep them out of the city list
const notATown = (n) => /\b(inc|corp|dept|brm|bmc|lending|lottery|insurance|ins|ctr|svc|svcs|irs|usps|reply|courtesy)\b/i.test(n)
  || /\sco$/i.test(n)
  || (/\bbank\b/i.test(n) && /\b(national|natl|nat|first|union|amsouth|centerre|merchants|beneficial|of)\b/i.test(n))
  || /^(contest mail|the mail box)$/i.test(n)
  || /\bservice center\b/i.test(n);

const zips = [];
const cityVotes = new Map();
let notTowns = 0;
let snapped = 0;
let skipped = 0;
for (const z of Object.values(zipcodes.codes)) {
  if (z.country !== 'US' || !data.states[z.state]) { skipped++; continue; }
  const p = project([z.longitude, z.latitude]);
  if (!p) { skipped++; continue; }
  const hit = countyAt(p[0], p[1], z.state);
  if (!hit) { skipped++; continue; }
  if (hit.snapped) snapped++;
  zips.push([+z.zip, hit.i]);
  if (notATown(z.city)) { notTowns++; continue; }
  const key = `${z.state}\t${z.city}`;
  if (!cityVotes.has(key)) cityVotes.set(key, new Map());
  const v = cityVotes.get(key);
  v.set(hit.i, (v.get(hit.i) || 0) + 1);
}
zips.sort((a, b) => a[0] - b[0]);

// ZIPs: base-36 delta from the previous ZIP, then ".county" only when the county changes
let prevZip = 0;
let prevCounty = -1;
const zipText = zips.map(([zip, c]) => {
  const s = (zip - prevZip).toString(36) + (c === prevCounty ? '' : `.${c.toString(36)}`);
  prevZip = zip;
  prevCounty = c;
  return s;
}).join(',');

// cities: one line per state, "Name<TAB>counties<TAB>zipCount" entries joined by "|". counties lists up to
// three counties, the one holding most of the city's ZIP codes first; zipCount (base 36) ranks bigger
// cities first when several share a name.
const byState = new Map();
for (const [key, votes] of cityVotes) {
  const [st, name] = key.split('\t');
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const total = ranked.reduce((s, [, n]) => s + n, 0);
  const list = ranked.slice(0, 3).map(([c]) => c.toString(36)).join(',');
  if (!byState.has(st)) byState.set(st, []);
  byState.get(st).push(`${name}\t${list}\t${total.toString(36)}`);
}
const cityText = [...byState].sort(([a], [b]) => a.localeCompare(b))
  .map(([st, list]) => `${st}:${list.sort().join('|')}`).join('\n');

fs.writeFileSync(path.join(root, '.build/places.json'), JSON.stringify({ zips: zipText, cities: cityText }));
console.log(`places.json: ${zips.length} ZIPs (${snapped} snapped to the nearest county, ${skipped} outside the map), ${cityVotes.size} cities (${notTowns} business ZIPs kept out), ${((zipText.length + cityText.length) / 1024).toFixed(0)} KB raw`);
