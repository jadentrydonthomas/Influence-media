// Builds .build/map-data.json: county geometry tagged with Nucor territory codes,
// plus per-territory facts (states, county count, area, label anchor, neighbors, color slot).
//
// Inputs
//   data/source/nucor-counties.json  county -> territory, taken from nucorbuildingsystems.com/find-a-rep/usa/
//   data/reps.json                   rep roster
//   us-atlas (Census 2017 cartographic boundaries, pre-projected to Albers USA 975x610)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topojson from 'topojson-client';
import { geoArea, geoPath } from 'd3-geo';
import polylabel from 'polylabel';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));

const albers = read('node_modules/us-atlas/counties-albers-10m.json');
const geo = read('node_modules/us-atlas/counties-10m.json');
const nucor = read('data/source/nucor-counties.json').counties;
const reps = read('data/reps.json').reps;

const STATES = {
  '01': ['AL', 'Alabama'], '02': ['AK', 'Alaska'], '04': ['AZ', 'Arizona'], '05': ['AR', 'Arkansas'], '06': ['CA', 'California'],
  '08': ['CO', 'Colorado'], '09': ['CT', 'Connecticut'], '10': ['DE', 'Delaware'], '11': ['DC', 'District of Columbia'],
  '12': ['FL', 'Florida'], '13': ['GA', 'Georgia'], '15': ['HI', 'Hawaii'], '16': ['ID', 'Idaho'], '17': ['IL', 'Illinois'],
  '18': ['IN', 'Indiana'], '19': ['IA', 'Iowa'], '20': ['KS', 'Kansas'], '21': ['KY', 'Kentucky'], '22': ['LA', 'Louisiana'],
  '23': ['ME', 'Maine'], '24': ['MD', 'Maryland'], '25': ['MA', 'Massachusetts'], '26': ['MI', 'Michigan'], '27': ['MN', 'Minnesota'],
  '28': ['MS', 'Mississippi'], '29': ['MO', 'Missouri'], '30': ['MT', 'Montana'], '31': ['NE', 'Nebraska'], '32': ['NV', 'Nevada'],
  '33': ['NH', 'New Hampshire'], '34': ['NJ', 'New Jersey'], '35': ['NM', 'New Mexico'], '36': ['NY', 'New York'],
  '37': ['NC', 'North Carolina'], '38': ['ND', 'North Dakota'], '39': ['OH', 'Ohio'], '40': ['OK', 'Oklahoma'], '41': ['OR', 'Oregon'],
  '42': ['PA', 'Pennsylvania'], '44': ['RI', 'Rhode Island'], '45': ['SC', 'South Carolina'], '46': ['SD', 'South Dakota'],
  '47': ['TN', 'Tennessee'], '48': ['TX', 'Texas'], '49': ['UT', 'Utah'], '50': ['VT', 'Vermont'], '51': ['VA', 'Virginia'],
  '53': ['WA', 'Washington'], '54': ['WV', 'West Virginia'], '55': ['WI', 'Wisconsin'], '56': ['WY', 'Wyoming'],
};
const POSTAL_TO_FIPS = Object.fromEntries(Object.entries(STATES).map(([f, [p]]) => [p, f]));

// Nucor labels that do not match the Census name directly. Plain names that collide with an
// independent city resolve to the city; Nucor marks the county with "Co" / "County".
const ALIAS = {
  'AK|SEFAIRBANKS': '02240', 'GA|AUGUSTARICHMOND': '13245', 'IL|DONOUGH': '17109', 'MD|BALTIMORECOUNTY': '24005',
  'MI|GRANDTREVERSE': '26055', 'MO|STLOUISCOUNTY': '29189', 'MO|STGENEVIEVE': '29186', 'TN|HARTSVILLETROUSDALE': '47169',
  'VA|FRANKLINCO': '51067', 'VA|BEDFORDCO': '51019', 'VA|ROANOKECO': '51161', 'VA|RICHMONDCO': '51159', 'VA|FAIRFAXCO': '51059',
  'DC|WASHINGTON': '11001', 'VA|RICHMOND': '51760', 'VA|FRANKLIN': '51620', 'MO|STLOUIS': '29510', 'MD|BALTIMORE': '24510',
  'VA|ROANOKE': '51770', 'VA|FAIRFAX': '51600',
};
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\bSAINT\b/g, 'ST').replace(/[^A-Z0-9]/g, '');

const DIVISIONS = {
  W: { name: 'Indiana Division', plant: 'Waterloo, Indiana', lonlat: [-85.0197, 41.4317] },
  S: { name: 'South Carolina Division', plant: 'Swansea, South Carolina', lonlat: [-81.099, 33.7382] },
  T: { name: 'Texas Division', plant: 'Terrell, Texas', lonlat: [-96.2753, 32.7357] },
  U: { name: 'Utah Division', plant: 'Brigham City, Utah', lonlat: [-112.0155, 41.5102] },
};

// ---- join Nucor counties to Census FIPS ----------------------------------------------------
const geoms = albers.objects.counties.geometries;
const byKey = new Map();
for (const g of geoms) {
  const st = STATES[g.id.slice(0, 2)];
  if (!st) continue;
  const k = `${st[0]}|${norm(g.properties.name)}`;
  if (!byKey.has(k)) byKey.set(k, []);
  byKey.get(k).push(g);
}
const terrOf = new Map();
for (const c of nucor) {
  const i = c.label.lastIndexOf(',');
  const name = c.label.slice(0, i).trim();
  const st = c.label.slice(i + 1).trim();
  const k = `${st}|${norm(name)}`;
  let id = ALIAS[k];
  if (!id) {
    const hit = byKey.get(k);
    if (!hit || hit.length !== 1) throw new Error(`No unique Census match for "${c.label}"`);
    id = hit[0].id;
  }
  if (terrOf.has(id)) throw new Error(`County ${id} assigned twice`);
  terrOf.set(id, c.territory);
}
const missing = geoms.filter((g) => STATES[g.id.slice(0, 2)] && !terrOf.has(g.id));
if (missing.length) throw new Error(`Counties without a territory: ${missing.map((g) => g.id).join(', ')}`);

// ---- display names ------------------------------------------------------------------------------
const INDEPENDENT_CITY = new Set(['24510', '29510', '32510']);
function displayName(g) {
  const sf = g.id.slice(0, 2);
  const n = g.properties.name;
  if (sf === '11') return 'Washington, D.C.';
  if (sf === '22') return `${n} Parish`;
  if (sf === '02') return n;
  if ((sf === '51' && +g.id.slice(2) >= 500) || INDEPENDENT_CITY.has(g.id)) return `City of ${n}`;
  return `${n} County`;
}

// ---- output topology: counties only, slim properties --------------------------------------
const outTopo = {
  type: 'Topology',
  bbox: albers.bbox,
  transform: albers.transform,
  arcs: albers.arcs,
  objects: {
    counties: {
      type: 'GeometryCollection',
      geometries: geoms
        .filter((g) => STATES[g.id.slice(0, 2)])
        .map((g) => ({ type: g.type, arcs: g.arcs, id: g.id, properties: { t: terrOf.get(g.id), n: displayName(g) } })),
    },
  },
};

// ---- territory facts ---------------------------------------------------------------------------
const pathGen = geoPath();
const geoById = new Map(geo.objects.counties.geometries.map((g) => [g.id, g]));
const EARTH_R_MI = 3958.8;
const territories = {};
const countyGeomsByTerr = new Map();
for (const g of outTopo.objects.counties.geometries) {
  const t = g.properties.t;
  if (!countyGeomsByTerr.has(t)) countyGeomsByTerr.set(t, []);
  countyGeomsByTerr.get(t).push(g);
}
for (const [code, gs] of countyGeomsByTerr) {
  const merged = topojson.merge(outTopo, gs);
  // label anchor: pole of inaccessibility of the largest polygon (projected px space)
  const polys = merged.coordinates.map((rings) => ({ rings, area: pathGen.area({ type: 'Polygon', coordinates: rings }) }));
  polys.sort((a, b) => b.area - a.area);
  const pole = polylabel(polys[0].rings, 0.5);
  // area from unprojected geometry (steradians -> sq mi)
  let sr = 0;
  for (const g of gs) {
    const gg = geoById.get(g.id);
    if (gg) sr += geoArea(topojson.feature(geo, gg));
  }
  const states = {};
  for (const g of gs) {
    const p = STATES[g.id.slice(0, 2)][0];
    states[p] = (states[p] || 0) + 1;
  }
  const bounds = pathGen.bounds(merged);
  territories[code] = {
    code,
    division: code === 'OPEN' ? null : code[0],
    counties: gs.length,
    states: Object.entries(states).sort((a, b) => b[1] - a[1]),
    areaSqMi: Math.round(sr * EARTH_R_MI * EARTH_R_MI),
    anchor: [+pole[0].toFixed(1), +pole[1].toFixed(1)],
    bounds: bounds.map((p) => p.map((v) => +v.toFixed(1))),
    url: code === 'OPEN'
      ? 'https://www.nucorbuildingsystems.com/reps/open/'
      : `https://www.nucorbuildingsystems.com/reps/your-local-contact-${code.toLowerCase()}/`,
  };
}

// neighbors (shared county borders across territories)
const countyGeoms = outTopo.objects.counties.geometries;
const nb = topojson.neighbors(countyGeoms);
const adj = new Map(Object.keys(territories).map((t) => [t, new Set()]));
countyGeoms.forEach((g, i) => {
  for (const j of nb[i]) {
    const a = g.properties.t, b = countyGeoms[j].properties.t;
    if (a !== b) { adj.get(a).add(b); adj.get(b).add(a); }
  }
});
for (const [t, s] of adj) territories[t].neighbors = [...s].filter((x) => x !== 'OPEN').sort();

// ---- graph coloring (DSatur) into K plate tones, balanced -----------------------------------------
const K = 5;
const codes = Object.keys(territories).filter((t) => t !== 'OPEN');
const slot = {};
const usage = new Array(K).fill(0);
const uncolored = new Set(codes);
while (uncolored.size) {
  let best = null, bestSat = -1, bestDeg = -1;
  for (const t of uncolored) {
    const sat = new Set([...adj.get(t)].filter((n) => n in slot).map((n) => slot[n])).size;
    const deg = [...adj.get(t)].filter((n) => uncolored.has(n)).length;
    if (sat > bestSat || (sat === bestSat && (deg > bestDeg || (deg === bestDeg && t < best)))) { best = t; bestSat = sat; bestDeg = deg; }
  }
  const taken = new Set([...adj.get(best)].filter((n) => n in slot).map((n) => slot[n]));
  const options = [...Array(K).keys()].filter((c) => !taken.has(c));
  if (!options.length) throw new Error(`Cannot ${K}-color around ${best}`);
  options.sort((a, b) => usage[a] - usage[b] || a - b);
  slot[best] = options[0];
  usage[options[0]]++;
  uncolored.delete(best);
}
for (const t of codes) territories[t].slot = slot[t];
territories.OPEN.slot = -1;

// ---- rep index ---------------------------------------------------------------------------------
const repsByTerr = {};
for (const r of reps) for (const t of r.territories) {
  if (!territories[t]) throw new Error(`Rep ${r.id} points at unknown territory ${t}`);
  (repsByTerr[t] ||= []).push(r.id);
}

const out = {
  generated: new Date().toISOString().slice(0, 10),
  topo: outTopo,
  territories,
  divisions: DIVISIONS,
  states: Object.fromEntries(Object.entries(STATES).map(([f, [p, n]]) => [p, { fips: f, name: n }])),
  repsByTerr,
};
fs.mkdirSync(path.join(root, '.build'), { recursive: true });
fs.writeFileSync(path.join(root, '.build/map-data.json'), JSON.stringify(out));
const kb = (fs.statSync(path.join(root, '.build/map-data.json')).size / 1024).toFixed(0);
console.log(`map-data.json: ${countyGeoms.length} counties, ${codes.length} territories (+open), ${K} tones used ${usage.join('/')}, ${kb} KB`);
