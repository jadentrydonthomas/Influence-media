import { inflateSync, strFromU8 } from 'fflate';
import { feature } from 'topojson-client';
import { geoPath } from 'd3-geo';
import { createMap } from './map3d.js';
import { createNotebook } from './notebook.js';

// the page exactly as it was opened, before this script changes anything. "Save a copy with your
// notes" writes it back out with the notes filled in.
const PRISTINE = document.documentElement.cloneNode(true);

// ------------------------------------------------------------------------------------------------
// data
// ------------------------------------------------------------------------------------------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
function unpack(sel) {
  const bin = atob($(sel).textContent.trim());
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return JSON.parse(strFromU8(inflateSync(u8)));
}
const DATA = unpack('#map-data');
const ROSTER = JSON.parse($('#rep-data').textContent);
const T = DATA.territories;
const CODES = Object.keys(T);
const REAL = CODES.filter((c) => c !== 'OPEN');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;

const DIV_ORDER = ['U', 'T', 'W', 'S'];
const DIV_SHORT = { W: 'Indiana', S: 'South Carolina', T: 'Texas', U: 'Utah' };
const SLOT_HEX = ['#BB9731', '#AE5510', '#8C4897', '#2D74C9', '#31AAB0'];
const DIV_HEX = { W: '#2D74C9', S: '#BB9731', T: '#AE5510', U: '#8C4897' };
const OPEN_HEX = '#5B667A';

const STATE_BY_FIPS = {};
for (const [postal, s] of Object.entries(DATA.states)) STATE_BY_FIPS[s.fips] = { postal, name: s.name };
const stateName = (p) => (p === 'DC' ? 'D.C.' : DATA.states[p]?.name ?? p);

const repByCode = {};
for (const r of ROSTER.reps) for (const t of r.territories) repByCode[t] = r;
const repOf = (code) => repByCode[code] || null;
const repById = {};
for (const r of ROSTER.reps) repById[r.id] = r;
const titleOf = (r) => r.title || 'Sales Rep';
const lastName = (r) => r.name.split(' ').slice(-1)[0];
const firstName = (r) => r.name.split(' ')[0];

// notebook: the boss's own notes, builders and favorites (see notebook.js) ------------------------
function browserStore() {
  try {
    const s = window.localStorage;
    s.setItem('nbs-atlas:probe', '1');
    s.removeItem('nbs-atlas:probe');
    return s;
  } catch { return null; }
}
function embeddedNotes() {
  try { return JSON.parse($('#notes-data')?.textContent || 'null'); } catch { return null; }
}
const NB_KEY = 'nbs-atlas:notebook:v1';
const NB = createNotebook({ key: NB_KEY, storage: browserStore(), embedded: embeddedNotes() });
const repMeta = (rep) => ({ name: rep.name, code: rep.territories[0] });
const isFav = (rep) => !!rep && NB.rep(rep.id).fav;
const buildersOf = (rep) => NB.buildersIn(rep.territories);
const favReps = () => ROSTER.reps.filter((r) => NB.rep(r.id).fav).sort((a, b) => lastName(a).localeCompare(lastName(b)));
const favBuilders = () => NB.allBuilders().filter((b) => b.fav && repOf(b.code));
const builderName = (b) => b.name.trim() || 'Unnamed builder';

const app = $('#app');
const view = () => app.dataset.view;
const toneOf = (code) => (code === 'OPEN' ? OPEN_HEX : view() === 'divisions' ? DIV_HEX[T[code].division] : SLOT_HEX[T[code].slot]);

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => n.toLocaleString('en-US');
const initials = (name) => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
const telHref = (p) => `tel:+1${p.replace(/\D/g, '').slice(-10)}`;
// a number typed by hand: any format, maybe with an extension ("614-555-0100 x23" dials 23 after a pause)
function telLink(p) {
  const [, main = '', ext = ''] = String(p).match(/^(.*?)(?:\s*(?:x|ext\.?|extension|#)\s*(\d+))?\s*$/i) || [];
  const d = main.replace(/\D/g, '');
  if (d.length < 3) return '';
  const num = d.length === 10 ? `+1${d}` : d.length === 11 && d[0] === '1' ? `+${d}` : d;
  return `tel:${num}${ext ? `,${ext}` : ''}`;
}
function firstLine(s, max = 90) {
  const line = String(s).split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}
function editedText(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return `Edited today, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
  return `Edited ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })}`;
}
function listText(items) {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}
function regionText(code, max = 4) {
  const st = T[code].states.map(([p]) => stateName(p));
  if (st.length > max) return `${st.slice(0, max - 1).join(', ')} and ${st.length - max + 1} more`;
  return listText(st);
}
function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\bsaint\b/g, 'st').replace(/[^a-z0-9]+/g, ' ').trim(); }
function face(rep, code) {
  if (rep?.photo) return `<img src="${rep.photo}" alt="" draggable="false">`;
  if (rep) return `<span class="mono">${initials(rep.name)}</span>`;
  return `<span class="mono">${code === 'OPEN' ? '—' : esc(code)}</span>`;
}
const nameOf = (code) => (code === 'OPEN' ? 'Open territory' : repOf(code).name);
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6l2.29 5.85 6.27.37-4.85 3.99 1.58 6.07L12 16.5l-5.29 3.38 1.58-6.07-4.85-3.99 6.27-.37z"/></svg>';

// counties ---------------------------------------------------------------------------------------
const path = geoPath();
const counties = feature(DATA.topo, DATA.topo.objects.counties).features;
const countyById = new Map();
const countiesOf = {};
counties.forEach((f, i) => {
  f.i = i;
  f.t = f.properties.t;
  f.st = STATE_BY_FIPS[f.id.slice(0, 2)];
  f.c = path.centroid(f);
  f.b = path.bounds(f);
  f.area = path.area(f);
  countyById.set(f.id, f);
  (countiesOf[f.t] ||= []).push(f);
});
const CELL = 8;
const grid = new Map();
const rings = counties.map((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates));
counties.forEach((f, i) => {
  const [[x0, y0], [x1, y1]] = f.b;
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
    for (let gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
      const k = gx * 1000 + gy;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  }
});
function countyAt(x, y) {
  for (const i of grid.get(Math.floor(x / CELL) * 1000 + Math.floor(y / CELL)) || []) {
    let hit = false;
    for (const poly of rings[i]) for (const ring of poly) {
      for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
        const [xi, yi] = ring[a];
        const [xj, yj] = ring[b];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
      }
    }
    if (hit) return counties[i];
  }
  return null;
}
function districtsInState(postal) {
  const out = [];
  for (const c of CODES) {
    const hit = T[c].states.find(([p]) => p === postal);
    if (hit) out.push({ code: c, n: hit[1] });
  }
  return out.sort((a, b) => b.n - a.n);
}
const repsInState = (postal) => districtsInState(postal).filter((d) => d.code !== 'OPEN');
function stateBounds(postal) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const f of counties) {
    if (f.st.postal !== postal) continue;
    x0 = Math.min(x0, f.b[0][0]); y0 = Math.min(y0, f.b[0][1]); x1 = Math.max(x1, f.b[1][0]); y1 = Math.max(y1, f.b[1][1]);
  }
  return [[x0, y0], [x1, y1]];
}
const countyLabel = (f) => `${f.properties.n}, ${f.st.postal}`;

// places: ZIP codes and cities, decoded on first search ----------------------------------------------
let PLACES = null;
function places() {
  if (PLACES) return PLACES;
  const raw = unpack('#place-data');
  const zips = [];
  let zip = 0;
  let county = 0;
  for (const part of raw.zips.split(',')) {
    const [d, c] = part.split('.');
    zip += parseInt(d, 36);
    if (c !== undefined) county = parseInt(c, 36);
    zips.push([zip, county]);
  }
  const cities = [];
  for (const line of raw.cities.split('\n')) {
    const st = line.slice(0, 2);
    for (const e of line.slice(3).split('|')) {
      const [name, list, n] = e.split('\t');
      const cs = list.split(',').map((c) => parseInt(c, 36));
      const key = norm(name);
      cities.push({ name, st, county: cs[0], counties: cs, zips: parseInt(n, 36), key, words: key.split(' ') });
    }
  }
  PLACES = { zips, cities };
  return PLACES;
}

// ------------------------------------------------------------------------------------------------
// state
// ------------------------------------------------------------------------------------------------
const S = {
  hover: null,        // district under the pointer (map, pin, rail or a list row)
  hoverCounty: null,
  sel: null,          // selected district
  selState: null,     // state open in the drawer
  panel: null,        // 'district' | 'state' | 'directory'
  fromDirectory: false,
  preview: null,      // district previewed from the search list
  dirTab: 'all',      // managers panel: 'all' | 'favorites'
};

// ------------------------------------------------------------------------------------------------
// map engine
// ------------------------------------------------------------------------------------------------
const canvas = $('#map');
let map = null;
try {
  map = createMap({
    canvas,
    data: DATA,
    counties,
    countyAt,
    reduceMotion,
    colors: { slots: SLOT_HEX, divisions: DIV_HEX, open: OPEN_HEX },
    onHover: (code, county, e) => onMapHover(code, county, e),
    onSelect: (code, county) => onMapClick(code, county),
    onBackground: () => { if (S.panel) closePanel(); },
    onDragStart: () => { hideCard(); app.classList.add('touched'); },
    onWheel: () => app.classList.add('touched'),
    onSettle: () => renderCountyLabels(),
    onIntroEnd: () => app.classList.remove('intro'),
  });
} catch (err) {
  console.error(err);
  map = null;
}
if (!map) {
  // no 3D: keep search and the managers list, drop everything that belongs to the map
  $('#nogl').hidden = false;
  canvas.style.display = 'none';
  app.classList.add('nomap');
}
const isNarrow = () => window.innerWidth <= 860;
// details open as a bottom sheet on narrow screens, except phones turned sideways (side panel)
const sheetMode = () => isNarrow() && !(window.innerWidth > window.innerHeight && window.innerHeight <= 500);
function applyInsets() {
  if (!map) return;
  const narrow = isNarrow();
  const base = narrow ? { top: 64, right: 12, bottom: 78, left: 12 } : { top: 96, right: 26, bottom: 84, left: 26 };
  // on phones the face strip sits under the map: fit the map above it
  const crewEl = $('#crew');
  if (narrow && crewEl && getComputedStyle(crewEl).display !== 'none') {
    const r = crewEl.getBoundingClientRect();
    if (r.height > 0) base.bottom = Math.max(base.bottom, window.innerHeight - r.top + 6);
  }
  // keep the map clear of the divisions legend while it is showing
  const lg = $('#legend');
  if (lg && !lg.hidden) {
    const r = lg.getBoundingClientRect();
    if (r.height > 0) base.top = Math.max(base.top, r.bottom - $('#stage').getBoundingClientRect().top + 14);
  }
  const extra = {};
  if (S.panel) {
    if (sheetMode()) extra.bottom = Math.min(window.innerHeight * 0.62, 560) - base.bottom + 10;
    else if (narrow) extra.right = drawer.getBoundingClientRect().width + 20 - base.right;
    else extra.right = 420 + 24;
  }
  map.setInsets(base, extra);
}

// ------------------------------------------------------------------------------------------------
// pins: every manager floats above their district; crowded faces push apart and keep a leader line
// back to the district
// ------------------------------------------------------------------------------------------------
const pinsEl = $('#pins');
const pins = {};
for (const code of REAL) {
  const rep = repOf(code);
  const el = document.createElement('div');
  el.className = 'pin';
  el.innerHTML = `<span class="pin-line"></span><span class="pin-dot"></span>
    <button class="pin-in" type="button" aria-label="${esc(`${rep.name}, district ${code}`)}">
      <span class="pin-pop"><span class="pin-face">${face(rep, code)}</span><span class="pin-star" aria-hidden="true">${STAR_SVG}</span></span>
      <span class="pin-name">${esc(rep.name)}</span>
    </button>`;
  pinsEl.appendChild(el);
  const btn = el.querySelector('.pin-in');
  pins[code] = { el, btn, pop: el.querySelector('.pin-pop'), line: el.querySelector('.pin-line'), ox: 0, oy: -28, x: 0, y: 0, r: 16, vis: true, weight: Math.sqrt(T[code].areaSqMi) };
  btn.addEventListener('pointerenter', () => { setHover(code); showCardFor(code, null, btn); });
  btn.addEventListener('pointerleave', () => { setHover(null); hideCard(); });
  btn.addEventListener('focus', () => setHover(code));
  btn.addEventListener('blur', () => setHover(null));
  btn.addEventListener('click', () => selectDistrict(code, { zoom: true }));
}
function paintTones() {
  for (const code of REAL) pins[code].el.style.setProperty('--c', toneOf(code));
  for (const b of $$('.crew-face')) b.style.setProperty('--c', toneOf(b.dataset.t));
}
// favorites show on the map pins, the face rail and the toolbar count
let favKey = '';
function paintFavs() {
  for (const code of REAL) {
    const rep = repOf(code);
    const fav = isFav(rep);
    pins[code].el.classList.toggle('fav', fav);
    pins[code].btn.setAttribute('aria-label', `${rep.name}, district ${code}${fav ? ', favorite' : ''}`);
  }
  const reps = favReps();
  const key = reps.map((r) => r.id).join(',');
  if (key !== favKey) { favKey = key; buildCrew(); paintTones(); }
  const n = reps.length + favBuilders().length;
  const countEl = $('#favCount');
  countEl.hidden = n === 0;
  countEl.textContent = String(n);
  $('#favBtn').setAttribute('aria-label', n ? `Favorites, ${n}` : 'Favorites');
  cardKey = '';
}

let pinSize = 32;
function layoutPins() {
  if (!map) return;
  const rel = map.relZoom;
  const centerScale = map.scaleAt(487, 305) || 1;
  // centerScale: screen pixels per map unit (about 1.15 when a desktop window shows the whole country)
  const dots = centerScale < 0.8;
  app.classList.toggle('dots', dots);
  pinSize = Math.round(Math.max(26, Math.min(50, 30 + (centerScale - 1.15) * 6.5)));
  app.classList.toggle('zoomed', rel > 2.4 && !dots);
  const W = map.W;
  const Hh = map.H;
  const list = [];
  for (const code of REAL) {
    const p = pins[code];
    const [ax, ay] = T[code].anchor;
    const [x, y, z] = map.project(ax, ay, code);
    p.x = x;
    p.y = y;
    p.depth = Math.max(0.84, Math.min(1.18, (map.scaleAt(ax, ay) / centerScale) ** 0.5));
    p.hot = code === S.hover || code === S.sel || code === S.preview;
    p.r = dots ? 0 : (pinSize * p.depth * (p.hot ? 1.3 : 1)) / 2;
    p.vis = z < 1 && x > -60 && y > -60 && x < W + 60 && y < Hh + 60;
    if (p.vis && !dots) list.push(p);
    if (dots) { p.ox = 0; p.oy = -(pinSize * 0.5 + 11); }
  }
  // relax: faces repel each other while springs pull each face back to just above its anchor
  const gap = 4;
  for (let it = 0; it < 8; it++) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        let dx = a.x + a.ox - (b.x + b.ox);
        let dy = a.y + a.oy - (b.y + b.oy);
        const min = a.r + b.r + gap;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let d = Math.sqrt(d2);
        if (d < 0.01) { dx = a.x < b.x ? -1 : 1; dy = 0; d = 1; }
        const push = min - d;
        const ux = dx / d;
        const uy = dy / d;
        // the hot face and the bigger district hold their ground
        let wa = b.weight / (a.weight + b.weight);
        if (a.hot && !b.hot) wa = 0.08;
        if (b.hot && !a.hot) wa = 0.92;
        const wb = 1 - wa;
        a.ox += ux * push * wa; a.oy += uy * push * wa;
        b.ox -= ux * push * wb; b.oy -= uy * push * wb;
      }
    }
    for (const p of list) {
      const pref = -(p.r + 11);
      p.ox += (0 - p.ox) * 0.16;
      p.oy += (pref - p.oy) * 0.16;
    }
  }
  for (const code of REAL) {
    const p = pins[code];
    p.el.style.visibility = p.vis ? '' : 'hidden';
    if (!p.vis) continue;
    p.el.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
    p.el.style.zIndex = p.hot ? 2000 : Math.round(p.y + p.oy + 1000);
    p.btn.style.transform = `translate3d(${p.ox.toFixed(1)}px, ${p.oy.toFixed(1)}px, 0)`;
    p.btn.style.setProperty('--size', `${Math.round(pinSize * p.depth)}px`);
    const len = Math.max(0, Math.hypot(p.ox, p.oy) - p.r + 1);
    p.line.style.width = `${len.toFixed(1)}px`;
    p.line.style.transform = `rotate(${Math.atan2(p.oy, p.ox).toFixed(3)}rad)`;
  }
}

// county names on the selected district once you are close enough to read them
const labelsEl = $('#labels');
let labelItems = [];
function clearLabels() { labelsEl.innerHTML = ''; labelItems = []; }
function renderCountyLabels() {
  clearLabels();
  const code = S.sel;
  if (!code || !map || map.relZoom < 2.2) return;
  const W = map.W;
  const Hh = map.H;
  const placed = [];
  // keep labels off the pins
  for (const c of REAL) {
    const p = pins[c];
    if (!p.vis) continue;
    const cx = p.x + p.ox;
    const cy = p.y + p.oy;
    placed.push([cx - p.r, cy - p.r, cx + p.r, cy + p.r + (app.classList.contains('zoomed') || p.hot ? 26 : 0)]);
  }
  const list = countiesOf[code].slice().sort((a, b) => b.area - a.area);
  const frag = document.createDocumentFragment();
  for (const f of list) {
    const [sx, sy, z] = map.project(f.c[0], f.c[1], code);
    if (z > 1 || sx < 0 || sy < 70 || sx > W || sy > Hh - 70) continue;
    const label = f.properties.n.replace(/ (County|Parish|Borough|Census Area|City and Borough|Municipality)$/, '').replace(/^City of /, '');
    const w = label.length * 6.3 + 8;
    const h = 15;
    const k = map.scaleAt(f.c[0], f.c[1]);
    if (f.area * k * k < w * h * 0.55) continue;
    const box = [sx - w / 2, sy - h / 2, sx + w / 2, sy + h / 2];
    if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
    placed.push(box);
    const el = document.createElement('span');
    el.className = 'clabel';
    el.textContent = label;
    frag.appendChild(el);
    labelItems.push({ el, f, w });
    if (labelItems.length > 220) break;
  }
  labelsEl.appendChild(frag);
  positionLabels();
}
function positionLabels() {
  if (!labelItems.length) return;
  for (const it of labelItems) {
    const [sx, sy] = map.project(it.f.c[0], it.f.c[1], it.f.t);
    it.el.style.transform = `translate3d(${(sx - it.w / 2).toFixed(1)}px, ${(sy - 8).toFixed(1)}px, 0)`;
    it.el.classList.toggle('hot', S.hoverCounty === it.f);
  }
}
let labelTimer = 0;
function scheduleLabels() {
  clearTimeout(labelTimer);
  labelTimer = setTimeout(renderCountyLabels, 160);
}


if (map) {
  map.onFrame(() => { layoutPins(); positionLabels(); if (cardPos.anchor) anchorCard(cardPos.anchor); });
  map.onCamera(() => { if (S.sel) scheduleLabels(); });
  map.setPointerSheen(finePointer);
}

// ------------------------------------------------------------------------------------------------
// focus: hover and selection drive the map, the pins, the rail and the lists together
// ------------------------------------------------------------------------------------------------
function refreshFocus() {
  const focus = new Set([S.hover, S.sel, S.preview].filter(Boolean));
  if (S.selState) for (const { code } of districtsInState(S.selState)) focus.add(code);
  if (S.legendHi) for (const code of S.legendHi) focus.add(code);
  app.classList.toggle('has-focus', focus.size > 0);
  for (const c of REAL) {
    pins[c].el.classList.toggle('focus', focus.has(c));
    pins[c].el.classList.toggle('hot', c === S.hover || c === S.sel || c === S.preview);
  }
  for (const el of $$('.crew-face')) el.classList.toggle('hot', el.dataset.t === S.hover);
  for (const el of $$('#drawerBody [data-t]')) el.classList.toggle('hot', el.dataset.t === S.hover);
  map?.invalidate();
}
function setHover(code) {
  if (code === S.hover) return;
  S.hover = code;
  map?.setHover(code || S.preview);
  refreshFocus();
}
function onMapHover(code, county, e) {
  canvas.classList.toggle('over', !!code);
  if (county !== S.hoverCounty) {
    S.hoverCounty = county;
    map.showCounty(county);
  }
  setHover(code);
  if (!code) { hideCard(); return; }
  if (e?.pointerType === 'touch') return;
  showCardFor(code, county, null);
  if (e) placeCardAt(e.clientX, e.clientY);
}
function onMapClick(code, county) {
  if (code === S.sel && S.panel === 'district') {
    // already open: point at the county you clicked
    map.pingCounty(county);
    markCounty(county);
    return;
  }
  selectDistrict(code, { county, zoom: true });
}

// ------------------------------------------------------------------------------------------------
// hover card
// ------------------------------------------------------------------------------------------------
const card = $('#hovercard');
const cardPos = { x: 0, y: 0, tx: 0, ty: 0, on: false, anchor: null, moved: false };
let cardKey = '';
function cardHTML(code, county) {
  const tone = toneOf(code);
  const where = county
    ? `<div class="hc-where"><b>${esc(county.properties.n)}</b><span>${esc(county.st.name)}</span></div>`
    : `<div class="hc-where"><b>${esc(regionText(code, 3))}</b><span>${fmt(T[code].counties)} ${T[code].counties === 1 ? 'county' : 'counties'}</span></div>`;
  if (code === 'OPEN') {
    return `<div class="hc-top"><div class="hc-face" style="--c:${tone}"><span class="mono">—</span></div><div><div class="hc-name">Open territory</div><div class="hc-role">No rep is listed here</div></div></div>${where}<div class="hc-foot"><span>Click for Nucor's contact page</span></div>`;
  }
  const rep = repOf(code);
  const mine = NB.rep(rep.id);
  const nB = buildersOf(rep).length;
  const line = firstLine(mine.note, 70);
  const notes = line || nB
    ? `<div class="hc-notes">${line ? `<span class="hc-note">${ICON.note}<span>${esc(line)}</span></span>` : '<span></span>'}${nB ? `<span class="hc-nb">${nB} ${nB === 1 ? 'builder' : 'builders'}</span>` : ''}</div>`
    : '';
  return `<div class="hc-top"><div class="hc-face" style="--c:${tone}">${face(rep, code)}</div><div><div class="hc-name">${esc(rep.name)}${mine.fav ? `<span class="hc-star" title="Favorite">${STAR_SVG}</span>` : ''}</div><div class="hc-role">${esc(titleOf(rep))}</div></div></div>
    ${where}
    <div class="hc-foot"><b>${esc(rep.phone)}</b><span class="tag" style="--c:${tone}">${code}</span></div>${notes}`;
}
function showCardFor(code, county, anchorEl) {
  if (!finePointer) return;
  const key = `${code}|${county?.id ?? ''}|${view()}`;
  if (key !== cardKey) { card.innerHTML = cardHTML(code, county); cardKey = key; }
  const wasOn = cardPos.on;
  cardPos.anchor = anchorEl;
  if (!wasOn) { card.classList.add('on'); cardPos.on = true; cardPos.moved = false; }
  if (anchorEl) anchorCard(anchorEl, !wasOn);
}
// right edge the card may use: the drawer's left edge while it is open beside the map
function cardRightLimit() {
  if (S.panel && !sheetMode()) return drawer.getBoundingClientRect().left - 12;
  return window.innerWidth - 12;
}
function anchorCard(el, snap = false) {
  const r = el.getBoundingClientRect();
  const w = card.offsetWidth || 300;
  const h = card.offsetHeight || 150;
  let x = r.left + r.width / 2 - w / 2;
  let y = r.top - h - 16;
  if (y < 10) y = r.bottom + 16;
  x = Math.max(10, Math.min(cardRightLimit() - w, x));
  cardPos.tx = x;
  cardPos.ty = y;
  if (snap) { cardPos.x = x; cardPos.y = y; cardPos.moved = true; }
  kickCard();
}
function hideCard() {
  if (cardPos.on) { card.classList.remove('on'); cardPos.on = false; }
  cardPos.anchor = null;
  cardKey = '';
}
function placeCardAt(cx, cy) {
  const w = card.offsetWidth || 300;
  const h = card.offsetHeight || 150;
  let x = cx + 24;
  let y = cy + 24;
  if (x + w > cardRightLimit()) x = cx - w - 24;
  if (y + h > window.innerHeight - 12) y = cy - h - 20;
  cardPos.tx = Math.max(10, x);
  cardPos.ty = Math.max(10, y);
  if (!cardPos.moved) { cardPos.x = cardPos.tx; cardPos.y = cardPos.ty; cardPos.moved = true; }
  kickCard();
}
let cardRaf = 0;
function kickCard() { if (!cardRaf) cardRaf = requestAnimationFrame(cardLoop); }
function cardLoop() {
  cardRaf = 0;
  const dx = cardPos.tx - cardPos.x;
  const dy = cardPos.ty - cardPos.y;
  cardPos.x += dx * 0.3;
  cardPos.y += dy * 0.3;
  card.style.transform = `translate3d(${cardPos.x.toFixed(1)}px, ${cardPos.y.toFixed(1)}px, 0)`;
  if (Math.abs(dx) + Math.abs(dy) > 0.4) kickCard();
}

// ------------------------------------------------------------------------------------------------
// drawer
// ------------------------------------------------------------------------------------------------
const drawer = $('#drawer');
const drawerBody = $('#drawerBody');
const backBtn = $('#drawerBack');
const drawerTitle = $('#drawerTitle');
function setDrawerTitle(main, sub = '') {
  drawerTitle.innerHTML = `${esc(main)}${sub ? `<small>${esc(sub)}</small>` : ''}`;
  drawer.classList.remove('scrolled');
}
drawerBody.addEventListener('scroll', () => drawer.classList.toggle('scrolled', drawerBody.scrollTop > 64), { passive: true });
function openPanel(kind) {
  S.panel = kind;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  app.classList.add('drawer-open');
  $('#directoryBtn').setAttribute('aria-pressed', String(kind === 'directory' && S.dirTab === 'all'));
  $('#favBtn').setAttribute('aria-pressed', String(kind === 'directory' && S.dirTab === 'favorites'));
  backBtn.hidden = !(kind !== 'directory' && S.fromDirectory);
  $('span', backBtn).textContent = S.dirTab === 'favorites' ? 'Favorites' : 'All managers';
  applyInsets();
}
function closePanel({ keepCamera = false } = {}) {
  flushEdits();
  S.panel = null;
  S.sel = null;
  S.selState = null;
  S.fromDirectory = false;
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
  app.classList.remove('drawer-open');
  $('#directoryBtn').setAttribute('aria-pressed', 'false');
  $('#favBtn').setAttribute('aria-pressed', 'false');
  map?.setSelected(null);
  map?.setHighlighted([]);
  map?.showState(null);
  clearLabels();
  refreshFocus();
  applyInsets();
  setHash('');
  if (!keepCamera) map?.fitAll();
}
$('#drawerClose').addEventListener('click', () => closePanel());
backBtn.addEventListener('click', () => openDirectory({ keepCamera: false }));

const ICON = {
  phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3h3l1.6 4.4-2.2 1.4a11 11 0 0 0 5.2 5.2l1.4-2.2L20 13.4v3A2.6 2.6 0 0 1 17.4 19 14.4 14.4 0 0 1 4 5.6 2.6 2.6 0 0 1 6.6 3z"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3.8 7l8.2 6 8.2-6"/></svg>',
  copy: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8"/></svg>',
  card: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16c.5-1.6 1.7-2.4 3.2-2.4s2.7.8 3.2 2.4M14.5 10h4M14.5 13.5h3"/></svg>',
  out: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 4.5H19.5V10.5M19.5 4.5l-9 9M17 13.5v5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 4 18.5v-10A1.5 1.5 0 0 1 5.5 7h5"/></svg>',
  sheet: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M4 9h16M4 14.5h16M10 9v11.5"/></svg>',
  star: STAR_SVG,
  note: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3.5h8L19 8v11a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M14 3.5V8h5M8.5 12.5h7M8.5 16h4.5"/></svg>',
  plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5.5v13M5.5 12h13"/></svg>',
  building: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20v-9.2L12 5.5l8 5.3V20"/><path d="M2.5 20h19M9.2 20v-5.6h5.6V20"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/></svg>',
  load: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/></svg>',
};
const starBtn = ({ attr, pressed, label, cls = 'star' }) => `<button class="${cls}" type="button" ${attr} aria-pressed="${pressed}" aria-label="${esc(label)}">${STAR_SVG}</button>`;
const repStar = (rep) => starBtn({ attr: `data-fav-rep="${rep.id}"`, pressed: isFav(rep), label: `Favorite ${rep.name}` });
const builderStar = (b) => starBtn({ attr: `data-fav-b="${b.id}"`, pressed: b.fav, label: `Favorite ${builderName(b)}` });

// edits waiting on a debounce; anything that re-renders the drawer or leaves the page saves them first
const pendingEdits = new Set();
function flushEdits() {
  for (const fn of [...pendingEdits]) fn();
  pendingEdits.clear();
}

function selectDistrict(code, { county = null, zoom = true, via = null, fromHash = false, builder = null, note = false } = {}) {
  S.fromDirectory = S.panel === 'directory' || (S.fromDirectory && S.panel === 'district');
  S.sel = code;
  S.selState = null;
  map?.setHighlighted([]);
  map?.showState(null);
  map?.setSelected(code);
  setHover(null);
  hideCard();
  refreshFocus();
  renderDistrict(code, { via, county });
  openPanel('district');
  if (!fromHash) setHash(code);
  clearLabels();
  if (zoom && map) map.flyToBounds(T[code].bounds, { maxRel: 7, pad: 0.07 });
  if (county && map) setTimeout(() => { if (S.sel === code) map.pingCounty(county); }, reduceMotion ? 0 : 780);
  if (builder) reveal(drawerBody.querySelector(`.bd[data-b="${builder}"]`));
  else if (note) reveal($('.nb-notes', drawerBody));
}
// scroll something in the drawer to the middle and flash it (a builder or the notes picked from a list)
function reveal(el) {
  if (!el) return;
  const box = drawerBody.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const top = drawerBody.scrollTop + (r.top - box.top) - Math.max(56, (box.height - r.height) / 2);
  drawerBody.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1900);
}
function selectState(postal, { fromHash = false } = {}) {
  S.fromDirectory = S.panel === 'directory' || (S.fromDirectory && S.panel !== 'directory');
  S.sel = null;
  S.selState = postal;
  map?.setSelected(null);
  map?.setHighlighted(districtsInState(postal).map((d) => d.code));
  map?.showState(DATA.states[postal].fips);
  refreshFocus();
  renderState(postal);
  openPanel('state');
  if (!fromHash) setHash(`state-${postal}`);
  clearLabels();
  map?.flyToBounds(stateBounds(postal), { maxRel: 6, pad: 0.06 });
}
function openDirectory({ keepCamera = false, fromHash = false, tab = S.dirTab } = {}) {
  S.sel = null;
  S.selState = null;
  S.fromDirectory = false;
  S.dirTab = tab;
  map?.setSelected(null);
  map?.setHighlighted([]);
  map?.showState(null);
  refreshFocus();
  renderDirectory();
  openPanel('directory');
  if (!fromHash) setHash(tab === 'favorites' ? 'favorites' : 'managers');
  clearLabels();
  if (!keepCamera) map?.fitAll();
  if (finePointer && tab === 'all') requestAnimationFrame(() => $('.dir-filter', drawerBody)?.focus({ preventScroll: true }));
}
$('#directoryBtn').addEventListener('click', () => (S.panel === 'directory' && S.dirTab === 'all' ? closePanel() : openDirectory({ tab: 'all', keepCamera: S.panel === 'directory' })));
$('#favBtn').addEventListener('click', () => (S.panel === 'directory' && S.dirTab === 'favorites' ? closePanel() : openDirectory({ tab: 'favorites', keepCamera: S.panel === 'directory' })));

// a list row: the main button opens the district; a call button and a star can sit beside it
function rowHTML({ code, rep, main, sub, side = '', star = true, call = false, marks = '', builder = null }) {
  const phone = builder ? builder.phone : rep?.phone;
  const tel = call && phone ? (builder ? telLink(phone) : telHref(phone)) : '';
  const who = builder ? builderName(builder) : rep?.name;
  return `<div class="row" data-t="${code}"${builder ? ` data-b="${builder.id}"` : ''} style="--c:${toneOf(code)}">`
    + `<button class="row-go" type="button"><span class="nb-face${builder ? ' bd-face' : ''}">${builder ? ICON.building : face(rep, code)}</span><span class="row-main"><b><span class="row-name">${esc(main)}</span>${marks}</b>${Array.isArray(sub) ? `<span class="row-sub">${sub.filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join('')}</span>` : `<span>${esc(sub)}</span>`}</span>${side ? `<span class="row-side">${side}</span>` : ''}</button>`
    + `${tel ? `<a class="row-call" href="${tel}" aria-label="Call ${esc(who)}">${ICON.phone}</a>` : ''}`
    + `${star && builder ? builderStar(builder) : star && rep ? repStar(rep) : ''}</div>`;
}
// a small note mark on managers you have written about or added builders for
function noteMark(rep) {
  if (!rep) return '';
  const n = NB.rep(rep.id).note.trim();
  const nb = buildersOf(rep).length;
  if (!n && !nb) return '';
  const what = [n ? 'notes' : '', nb ? `${nb} ${nb === 1 ? 'builder' : 'builders'}` : ''].filter(Boolean).join(' and ');
  return `<i class="row-mark" title="Has your ${what}">${ICON.note}<span class="vh">, has your ${what}</span></i>`;
}
function stateLinks(code) {
  return T[code].states.map(([p, n]) => `<button class="st-link" type="button" data-st="${p}">${esc(stateName(p))}</button>`).join('');
}

function renderDistrict(code, { via, county, keepScroll = false } = {}) {
  flushEdits();
  const scroll = drawerBody.scrollTop;
  const t = T[code];
  const tone = toneOf(code);
  if (code === 'OPEN') {
    const see = ROSTER.open?.seeAlso;
    const seeRep = see ? repOf(see) : null;
    drawerBody.innerHTML = `<div class="d-hero" style="--c:${tone}">
      <div class="d-person"><div class="d-photo"><span class="mono">—</span></div><div><h2 class="d-name">Open territory</h2><div class="d-role">City of Norfolk, Virginia</div></div></div></div>
      <p class="d-note">${esc(ROSTER.open?.note || 'Nucor lists no rep for this area.')}</p>
      <div class="d-contact"><a class="mail" href="${esc(ROSTER.open?.url || t.url)}" target="_blank" rel="noopener">${ICON.out}<span>Nucor Building Systems contact page</span></a></div>
      ${seeRep ? `<section class="d-section"><h3>Nearest listed rep</h3>${rowHTML({ code: see, rep: seeRep, main: seeRep.name, sub: `District ${see}, ${regionText(see, 3)}`, side: `<span class="ph">${esc(seeRep.phone)}</span>` })}</section>` : ''}`;
    drawerBody.scrollTop = 0;
    setDrawerTitle('Open territory', 'Norfolk, VA');
    wireDrawer();
    return;
  }
  const rep = repOf(code);
  const div = DATA.divisions[t.division];
  const states = t.states;
  const multi = states.length > 1;
  const chips = multi
    ? `<div class="st-chips" role="group" aria-label="Show counties in one state">${states.map(([p, n]) => `<button class="st-chip" type="button" data-st="${p}" aria-pressed="false">${esc(stateName(p))}<span>${n}</span></button>`).join('')}</div>`
    : '';
  const groups = states.map(([p]) => {
    const list = countiesOf[code].filter((f) => f.st.postal === p).sort((a, b) => a.properties.n.localeCompare(b.properties.n));
    return `<div class="county-group" data-st="${p}">${multi ? `<h4>${esc(DATA.states[p].name)}<span>${list.length}</span></h4>` : ''}<ul class="counties">${list.map((f) => `<li><button type="button" data-id="${f.id}">${esc(f.properties.n)}</button></li>`).join('')}</ul></div>`;
  }).join('');
  const nbs = (t.neighbors || []).map((n) => {
    const r = repOf(n);
    return `<button class="nb" type="button" data-t="${n}"><span class="nb-face" style="--c:${toneOf(n)}">${face(r, n)}</span><span class="nb-text"><b>${esc(nameOf(n))}</b><span>${n === 'OPEN' ? 'City of Norfolk' : `${n}, ${esc(regionText(n, 2))}`}</span></span></button>`;
  }).join('');
  const viaHTML = via ? `<p class="d-note d-via">${esc(via)}</p>` : '';
  drawerBody.innerHTML = `
    <div class="d-hero" style="--c:${tone}">
      <div class="d-person">
        <div class="d-photo">${face(rep, code)}</div>
        <div><h2 class="d-name">${esc(rep.name)}</h2><div class="d-role">${esc(titleOf(rep))}</div></div>
      </div>
      <div class="d-meta"><span class="tag" style="--c:${tone}">District ${code}</span><span>${esc(div.name)}</span>
        ${starBtn({ attr: `data-fav-rep="${rep.id}"`, pressed: isFav(rep), label: `Favorite ${rep.name}`, cls: 'fav-toggle' }).replace('</button>', '<span>Favorite</span></button>')}</div>
    </div>
    ${viaHTML}
    <div class="d-contact">
      <a class="call" href="${telHref(rep.phone)}">${ICON.phone}<span class="num">${esc(rep.phone)}</span><span class="lbl">Call</span></a>
      <a class="mail" href="mailto:${esc(rep.email)}">${ICON.mail}<span>${esc(rep.email)}</span></a>
      <div class="d-actions">
        <button class="act" type="button" data-act="copy">${ICON.copy}Copy details</button>
        <button class="act" type="button" data-act="vcard">${ICON.card}Save contact</button>
        <a class="act" href="${esc(rep.page)}" target="_blank" rel="noopener">${ICON.out}Nucor page</a>
      </div>
    </div>
    ${notesHTML(rep)}
    ${buildersHTML(rep)}
    <div class="d-facts">
      <div class="d-fact"><b>${fmt(t.counties)}</b><span>${t.counties === 1 ? 'county' : 'counties'}</span></div>
      <div class="d-fact"><b>${states.length}</b><span>${states.length === 1 ? 'state' : 'states'}</span></div>
      <div class="d-fact"><b>${fmt(t.areaSqMi)}</b><span>square miles</span></div>
    </div>
    <section class="d-section">
      <h3>Territory</h3>
      <p class="d-states">${stateLinks(code)}</p>
      ${chips}
      ${t.counties > 14 ? '<input class="county-filter" type="search" placeholder="Filter counties" aria-label="Filter counties">' : ''}
      <div class="county-groups">${groups}</div>
    </section>
    ${nbs ? `<section class="d-section"><h3>Bordering districts</h3><div class="neighbors">${nbs}</div></section>` : ''}
    <p class="d-source">From Nucor's contact page for district ${code}, retrieved ${esc(prettyDate(ROSTER.retrieved))}. <a href="${esc(rep.page)}" target="_blank" rel="noopener">Open the page</a></p>`;
  setDrawerTitle(rep.name, code);
  drawerBody.scrollTop = keepScroll ? scroll : 0;
  if (keepScroll) drawer.classList.toggle('scrolled', drawerBody.scrollTop > 64);
  wireDrawer(code, rep);
  wireNotes(code, rep);
  wireBuilders(code, rep);
  if (county) markCounty(county, false);
}

// ------------------------------------------------------------------------------------------------
// notebook on the manager card: your notes, then the builders in the district
// ------------------------------------------------------------------------------------------------
function notesHTML(rep) {
  const mine = NB.rep(rep.id);
  const warn = NB.persisted ? '' : '<p class="nb-warn">This browser is not keeping notes after it closes. Before you close it, save a copy with your notes from the Managers list.</p>';
  return `<section class="d-section nb-notes">
      <div class="nb-head"><h3><label for="repNote">Your notes</label></h3><span class="nb-status" aria-live="polite">${esc(editedText(mine.noteAt && mine.note ? mine.noteAt : 0))}</span></div>
      <textarea id="repNote" class="nb-note" rows="2" placeholder="Major territories, key accounts, follow-ups…">${esc(mine.note)}</textarea>
      ${mine.note ? '' : '<p class="nb-hint">Saved in this browser as you type.</p>'}${warn}
    </section>`;
}
function growArea(ta) {
  ta.style.height = 'auto';
  ta.style.height = `${Math.min(ta.scrollHeight + 2, 460)}px`;
}
function wireNotes(code, rep) {
  const ta = $('#repNote', drawerBody);
  if (!ta) return;
  const status = $('.nb-status', drawerBody);
  growArea(ta);
  let timer = 0;
  let fade = 0;
  const save = () => {
    clearTimeout(timer);
    timer = 0;
    pendingEdits.delete(save);
    if (!NB.setNote(rep.id, ta.value, repMeta(rep))) return;
    status.textContent = NB.persisted ? 'Saved' : 'Not saved in this browser';
    clearTimeout(fade);
    fade = setTimeout(() => { if (status.isConnected) status.textContent = editedText(ta.value ? NB.rep(rep.id).noteAt : 0); }, 2400);
  };
  ta.addEventListener('input', () => {
    growArea(ta);
    clearTimeout(timer);
    timer = setTimeout(save, 450);
    pendingEdits.add(save);
  });
  ta.addEventListener('blur', () => { if (pendingEdits.has(save)) save(); });
}

function builderCardHTML(b) {
  const sub = [b.city, b.contact].filter((s) => s.trim()).map((s) => `<span>${esc(s)}</span>`).join('');
  const tel = b.phone.trim() ? telLink(b.phone) : '';
  const links = `${tel ? `<a class="bd-link tel" href="${tel}">${ICON.phone}<span>${esc(b.phone)}</span></a>` : ''}${b.email.trim() ? `<a class="bd-link" href="mailto:${esc(b.email.trim())}">${ICON.mail}<span>${esc(b.email)}</span></a>` : ''}`;
  return `<article class="bd" data-b="${b.id}">
      <button class="bd-open" type="button"><span class="vh">Edit </span><b>${esc(builderName(b))}</b>${sub ? `<span class="bd-sub">${sub}</span>` : ''}${b.note.trim() ? `<span class="bd-note">${esc(b.note.trim())}</span>` : ''}</button>
      ${links ? `<div class="bd-links">${links}</div>` : ''}
      ${builderStar(b)}
    </article>`;
}
function builderFormHTML(b) {
  const v = (f) => esc(b?.[f] ?? '');
  return `<form class="bd-form"${b ? ` data-b="${b.id}"` : ''} novalidate>
      <label class="bd-field wide"><span>Builder</span><input name="name" type="text" value="${v('name')}" placeholder="Company name" autocomplete="off"></label>
      <label class="bd-field"><span>City</span><input name="city" type="text" value="${v('city')}" placeholder="City, state" autocomplete="off"></label>
      <label class="bd-field"><span>Contact</span><input name="contact" type="text" value="${v('contact')}" placeholder="Who you talk to" autocomplete="off"></label>
      <label class="bd-field"><span>Phone</span><input name="phone" type="tel" value="${v('phone')}" placeholder="555.555.0100" autocomplete="off"></label>
      <label class="bd-field"><span>Email</span><input name="email" type="email" value="${v('email')}" placeholder="name@company.com" autocomplete="off" spellcheck="false"></label>
      <label class="bd-field wide"><span>Notes</span><textarea name="note" rows="3" placeholder="Projects, pricing, next steps…">${v('note')}</textarea></label>
      <div class="bd-foot">${b ? `<button class="bd-del" type="button">Delete builder</button>` : '<span></span>'}<button class="bd-done" type="submit">Done</button></div>
    </form>`;
}
function buildersHTML(rep) {
  const list = buildersOf(rep);
  return `<section class="d-section nb-builders">
      <div class="nb-head"><h3>Builders${list.length ? `<small>${list.length}</small>` : ''}</h3><button class="nb-add" type="button">${ICON.plus}Add builder</button></div>
      <div class="bd-list">${list.map(builderCardHTML).join('')}</div>
      ${list.length ? '' : `<p class="nb-empty">Keep the builders ${esc(firstName(rep))} works with here, with their contacts and your notes on each.</p>`}
    </section>`;
}
function wireBuilders(code, rep) {
  const sec = $('.nb-builders', drawerBody);
  if (!sec) return;
  const listEl = $('.bd-list', sec);
  // one editor at a time: { id (null until a new builder has content), form, timer }
  let ed = null;
  const values = (form) => Object.fromEntries(['name', 'city', 'contact', 'phone', 'email', 'note'].map((f) => [f, form.elements[f].value]));
  const empty = (v) => !Object.values(v).some((x) => x.trim());
  function save() {
    if (!ed) return;
    clearTimeout(ed.timer);
    ed.timer = 0;
    pendingEdits.delete(save);
    const v = values(ed.form);
    if (!ed.id) {
      if (empty(v)) return;
      ed.id = NB.addBuilder(code, v, { rep: rep.id, repName: rep.name });
      ed.form.dataset.b = ed.id;
    } else NB.updateBuilder(ed.id, v);
  }
  function relist(focusId = null) {
    if (ed) return;
    const list = buildersOf(rep);
    listEl.innerHTML = list.map(builderCardHTML).join('');
    $('.nb-head h3', sec).innerHTML = `Builders${list.length ? `<small>${list.length}</small>` : ''}`;
    let hint = $('.nb-empty', sec);
    if (list.length) hint?.remove();
    else if (!hint) {
      hint = document.createElement('p');
      hint.className = 'nb-empty';
      hint.textContent = `Keep the builders ${firstName(rep)} works with here, with their contacts and your notes on each.`;
      sec.appendChild(hint);
    }
    if (focusId) $(`.bd[data-b="${focusId}"] .bd-open`, listEl)?.focus({ preventScroll: true });
  }
  function close({ focus = true } = {}) {
    if (!ed) return;
    save();
    const { id, form } = ed;
    ed = null;
    // a builder emptied of everything is removed
    if (id && empty(values(form))) NB.deleteBuilder(id);
    const kept = id && NB.builder(id);
    relist(focus && kept ? id : null);
    if (focus && !kept) $('.nb-add', sec).focus({ preventScroll: true });
  }
  function open(b) {
    if (ed) close({ focus: false });
    const holder = b ? $(`.bd[data-b="${b.id}"]`, listEl) : null;
    const tmp = document.createElement('div');
    tmp.innerHTML = builderFormHTML(b);
    const form = tmp.firstElementChild;
    if (holder) holder.replaceWith(form); else listEl.prepend(form);
    $('.nb-empty', sec)?.remove();
    ed = { id: b?.id || null, form, timer: 0 };
    growArea(form.elements.note);
    form.addEventListener('input', (e) => {
      if (e.target.name === 'note') growArea(e.target);
      clearTimeout(ed.timer);
      ed.timer = setTimeout(save, 400);
      pendingEdits.add(save);
    });
    form.addEventListener('submit', (e) => { e.preventDefault(); close(); });
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } });
    form.addEventListener('focusout', (e) => { if (!form.contains(e.relatedTarget) && pendingEdits.has(save)) save(); });
    $('.bd-del', form)?.addEventListener('click', () => {
      const id = ed.id;
      const name = form.elements.name.value.trim() || 'Builder';
      clearTimeout(ed.timer);
      pendingEdits.delete(save);
      ed = null;
      NB.deleteBuilder(id);
      relist();
      $('.nb-add', sec).focus({ preventScroll: true });
      toast(`${name} deleted`, { action: 'Undo', run: () => { NB.restoreBuilder(id); refreshPanel(); } });
    });
    ensureVisible(form);
    // a new builder starts at its name; an existing one at the end of its notes (on a phone, no
    // keyboard until you tap a field)
    if (!b) form.elements.name.focus({ preventScroll: true });
    else if (finePointer) {
      const ta = form.elements.note;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }
  $('.nb-add', sec).addEventListener('click', () => open(null));
  listEl.addEventListener('click', (e) => {
    const go = e.target.closest('.bd-open');
    if (go) open(NB.builder(go.closest('.bd').dataset.b));
  });
  // favorites and outside changes redraw the list, except while a builder is open for editing
  sec.relist = relist;
  sec.editing = () => !!ed;
}
// scroll the drawer just enough to show an element below its top bar
function ensureVisible(el) {
  const box = drawerBody.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const top = box.top + 58;
  const bottom = box.bottom - 14;
  let dy = 0;
  if (r.top < top) dy = r.top - top;
  else if (r.bottom > bottom) dy = Math.min(r.bottom - bottom, r.top - top);
  if (dy) drawerBody.scrollBy({ top: dy, behavior: reduceMotion ? 'auto' : 'smooth' });
}
function markCounty(f, scroll = true) {
  for (const b of $$('.counties button.on', drawerBody)) b.classList.remove('on');
  const btn = f && drawerBody.querySelector(`.counties button[data-id="${f.id}"]`);
  if (!btn) return;
  btn.classList.add('on');
  if (scroll) btn.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
}

function renderState(postal, { keepScroll = false } = {}) {
  flushEdits();
  const scroll = drawerBody.scrollTop;
  const st = DATA.states[postal];
  const rows = districtsInState(postal);
  const total = rows.reduce((s, r) => s + r.n, 0);
  const unit = postal === 'LA' ? 'parishes' : postal === 'AK' ? 'boroughs and census areas' : postal === 'DC' ? 'district' : 'counties';
  const reps = rows.filter((r) => r.code !== 'OPEN').length;
  const items = rows.map(({ code, n }) => {
    const rep = repOf(code);
    const side = `<span class="n">${n}<small>${n === 1 ? 'county' : 'counties'}</small></span>`;
    if (code === 'OPEN') return `<li>${rowHTML({ code, rep: null, main: 'Open territory', sub: 'City of Norfolk', side })}</li>`;
    const others = T[code].states.filter(([p]) => p !== postal).map(([p]) => stateName(p));
    const also = others.length ? `also ${others.length > 3 ? `${others.slice(0, 2).join(', ')} and ${others.length - 2} more` : listText(others)}` : `${stateName(postal)} only`;
    return `<li>${rowHTML({ code, rep, main: rep.name, sub: `${code}, ${also}`, side, marks: noteMark(rep) })}</li>`;
  }).join('');
  const lead = postal === 'DC'
    ? 'One manager covers Washington, D.C.'
    : `${reps === 1 ? 'One manager covers' : `${reps} managers cover`} ${rows.some((r) => r.code === 'OPEN') ? `its ${fmt(total)} ${unit}, with one open territory` : `all ${fmt(total)} ${unit}`}.`;
  drawerBody.innerHTML = `<div class="dir-head"><h2>${esc(st.name)}</h2><p>${esc(lead)}</p></div>
    <div class="dir-group"><ul class="dir-list">${items}</ul></div>`;
  setDrawerTitle(st.name, `${reps} ${reps === 1 ? 'manager' : 'managers'}`);
  drawerBody.scrollTop = keepScroll ? scroll : 0;
  wireDrawer();
}

function renderDirectory({ keepScroll = false } = {}) {
  flushEdits();
  const scroll = drawerBody.scrollTop;
  const favs = favReps();
  const favB = favBuilders();
  const nFav = favs.length + favB.length;
  const onFav = S.dirTab === 'favorites';
  const tabs = `<div class="dir-tabs" role="tablist" aria-label="Show">
      <button type="button" role="tab" data-tab="all" aria-selected="${!onFav}">All managers<small>${REAL.length}</small></button>
      <button type="button" role="tab" data-tab="favorites" aria-selected="${onFav}">${ICON.star}Favorites${nFav ? `<small>${nFav}</small>` : ''}</button>
    </div>`;
  let body;
  if (onFav) {
    const managerRows = favs.map((rep) => {
      const code = rep.territories[0];
      return `<li>${rowHTML({ code, rep, main: rep.name, sub: [rep.phone, `${code}, ${regionText(code, 2)}`], call: true, marks: noteMark(rep) })}</li>`;
    }).join('');
    const builderRows = favB.map((b) => {
      const rep = repOf(b.code);
      return `<li>${rowHTML({ code: b.code, rep, builder: b, main: builderName(b), sub: [b.phone.trim(), b.city.trim(), `${rep.name}'s district`], call: true })}</li>`;
    }).join('');
    body = nFav
      ? `${favs.length ? `<div class="dir-group"><h3>Managers<small>${favs.length}</small></h3><ul class="dir-list">${managerRows}</ul></div>` : ''}
         ${favB.length ? `<div class="dir-group"><h3>Builders<small>${favB.length}</small></h3><ul class="dir-list">${builderRows}</ul></div>` : ''}`
      : `<div class="fav-empty"><span class="fav-empty-star">${STAR_SVG}</span><p><b>No favorites yet.</b> Tap the star on a manager or a builder to keep them here, one tap from a call.</p></div>`;
  } else {
    body = DIV_ORDER.map((d) => {
      const codes = REAL.filter((c) => T[c].division === d).sort((a, b) => lastName(repOf(a)).localeCompare(lastName(repOf(b))));
      const items = codes.map((code) => {
        const rep = repOf(code);
        // the filter also finds words in your notes and your builders
        const mine = `${NB.rep(rep.id).note} ${buildersOf(rep).map((b) => `${b.name} ${b.city} ${b.contact}`).join(' ')}`;
        const hay = norm(`${rep.name} ${code} ${T[code].states.map(([p]) => `${stateName(p)} ${DATA.states[p].name} ${p}`).join(' ')} ${mine}`);
        return `<li data-hay="${esc(hay)}">${rowHTML({ code, rep, main: rep.name, sub: `${code}, ${regionText(code, 3)}`, side: `<span class="ph">${esc(rep.phone)}</span>`, marks: noteMark(rep) })}</li>`;
      }).join('');
      return `<div class="dir-group" data-d="${d}"><h3 style="--c:${DIV_HEX[d]}"><i></i>${esc(DATA.divisions[d].name)}<small>${codes.length}</small></h3><ul class="dir-list">${items}</ul></div>`;
    }).join('') + '<div class="dir-empty" hidden><p>No manager matches. Try a state name or a district code like S05E.</p><button class="dir-search" type="button">Search everything for <b></b></button></div>';
  }
  const st = NB.stats();
  const have = [
    st.notes ? `${st.notes} ${st.notes === 1 ? 'manager' : 'managers'} with notes` : '',
    st.builders ? `${st.builders} ${st.builders === 1 ? 'builder' : 'builders'}` : '',
    st.favorites ? `${st.favorites} ${st.favorites === 1 ? 'favorite' : 'favorites'}` : '',
  ].filter(Boolean);
  const kept = NB.persisted
    ? `${have.length ? `${listText(have)}, saved` : 'Notes, builders and favorites are saved'} in this browser on this computer.`
    : `This browser is not keeping ${have.length ? listText(have) : 'notes'} after it closes. Save a copy before you close it.`;
  drawerBody.innerHTML = `<div class="dir-head"><h2>${onFav ? 'Favorites' : 'Sales managers'}</h2>
      <p>${onFav ? 'The managers and builders you starred.' : `All ${REAL.length} districts, by division.${map ? ' Point at a name to find it on the map.' : ''}`}</p>
      ${tabs}
      ${onFav ? '' : '<input class="dir-filter" type="search" placeholder="Filter by name, state, district or your notes" aria-label="Filter managers">'}</div>
    ${body}
    <section class="d-section dir-export">
      <h3>Spreadsheets</h3>
      <p>For Excel or Google Sheets, from the same Nucor data as this map, with your notes.</p>
      <div class="d-actions">
        <button class="act" type="button" data-act="csv-managers">${ICON.sheet}All managers</button>
        <button class="act" type="button" data-act="csv-counties">${ICON.sheet}Every county</button>
        <button class="act" type="button" data-act="csv-builders">${ICON.sheet}Your builders</button>
      </div>
    </section>
    <section class="d-section dir-export dir-notes">
      <h3>Your notes</h3>
      <p>${esc(kept)} A copy of this map saved with them inside is your backup, and opens on any computer.</p>
      <div class="d-actions two">
        <button class="act" type="button" data-act="save-copy">${ICON.save}Save a copy with notes</button>
        <button class="act" type="button" data-act="load-notes">${ICON.load}Load notes from a copy</button>
      </div>
      <input class="vh" type="file" accept=".html,.htm,.json,text/html,application/json" data-act="load-file" tabindex="-1" aria-hidden="true">
    </section>`;
  setDrawerTitle(onFav ? 'Favorites' : 'Sales managers', onFav ? (nFav ? `${nFav}` : '') : `${REAL.length} districts`);
  drawerBody.scrollTop = keepScroll ? scroll : 0;
  for (const b of $$('.dir-tabs button', drawerBody)) {
    b.addEventListener('click', () => {
      if (b.dataset.tab === S.dirTab) return;
      S.dirTab = b.dataset.tab;
      renderDirectory();
      openPanel('directory');
      setHash(S.dirTab === 'favorites' ? 'favorites' : 'managers');
      $(`.dir-tabs [data-tab="${S.dirTab}"]`, drawerBody)?.focus({ preventScroll: true });
    });
  }
  $('[data-act="csv-managers"]', drawerBody).addEventListener('click', () => { downloadCSV('nucor-sales-managers.csv', managersTable()); toast('Manager list saved'); });
  $('[data-act="csv-counties"]', drawerBody).addEventListener('click', () => { downloadCSV('nucor-counties-by-manager.csv', countiesTable()); toast('County list saved'); });
  $('[data-act="csv-builders"]', drawerBody).addEventListener('click', () => {
    if (!NB.allBuilders().length) { toast('No builders yet. Add them on a manager’s card.'); return; }
    downloadCSV('your-builders.csv', buildersTable());
    toast('Builder list saved');
  });
  $('[data-act="save-copy"]', drawerBody).addEventListener('click', saveCopyWithNotes);
  const fileIn = $('[data-act="load-file"]', drawerBody);
  $('[data-act="load-notes"]', drawerBody).addEventListener('click', () => fileIn.click());
  fileIn.addEventListener('change', () => { if (fileIn.files[0]) loadNotesFile(fileIn.files[0]); fileIn.value = ''; });
  const filter = $('.dir-filter', drawerBody);
  if (filter) {
    filter.addEventListener('input', () => {
      const q = norm(filter.value);
      const toks = q.split(' ').filter(Boolean);
      let shown = 0;
      for (const g of $$('.dir-group', drawerBody)) {
        let n = 0;
        for (const li of $$('li', g)) {
          const words = li.dataset.hay.split(' ');
          const ok = !toks.length || toks.every((tk) => words.some((w) => w.startsWith(tk)));
          li.hidden = !ok;
          if (ok) n++;
        }
        g.hidden = n === 0;
        shown += n;
      }
      const empty = $('.dir-empty', drawerBody);
      empty.hidden = shown > 0;
      $('.dir-search b', empty).textContent = `“${filter.value.trim()}”`;
    });
    // a city, county or ZIP code is not a manager: hand the text to the full search
    $('.dir-search', drawerBody).addEventListener('click', () => { const q = filter.value.trim(); openPalette(q); });
    filter.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const first = $$('.dir-list li', drawerBody).find((li) => !li.hidden && !li.closest('.dir-group').hidden);
        if (first) first.querySelector('.row-go')?.click();
        else if (filter.value.trim()) openPalette(filter.value.trim());
      }
    });
  }
  wireDrawer();
}

function wireDrawer(code, rep) {
  for (const b of $$('.row[data-t], .nb[data-t]', drawerBody)) {
    const t = b.dataset.t;
    const go = b.classList.contains('row') ? $('.row-go', b) : b;
    b.addEventListener('pointerenter', () => setHover(t));
    b.addEventListener('pointerleave', () => setHover(null));
    go.addEventListener('focus', () => setHover(t));
    go.addEventListener('blur', () => setHover(null));
    go.addEventListener('click', () => selectDistrict(t, { zoom: true, builder: b.dataset.b || null }));
  }
  for (const b of $$('.st-link', drawerBody)) b.addEventListener('click', () => selectState(b.dataset.st));
  if (!rep) return;
  $('[data-act="copy"]', drawerBody)?.addEventListener('click', () => {
    copyText(`${rep.name}, ${titleOf(rep)}\nNucor Building Systems, district ${code}: ${regionText(code, 8)}\n${rep.phone}\n${rep.email}`);
    toast('Contact details copied');
  });
  $('[data-act="vcard"]', drawerBody)?.addEventListener('click', () => { downloadVCard(rep, code); toast('Contact card saved'); });
  const chips = $$('.st-chip', drawerBody);
  const groups = $$('.county-group', drawerBody);
  const filter = $('.county-filter', drawerBody);
  let stFilter = null;
  function applyFilter() {
    const q = filter ? norm(filter.value) : '';
    for (const g of groups) {
      let n = 0;
      const stOk = !stFilter || g.dataset.st === stFilter;
      for (const li of $$('li', g)) {
        const ok = stOk && (!q || norm(li.textContent).split(' ').some((w) => w.startsWith(q)) || norm(li.textContent).startsWith(q));
        li.hidden = !ok;
        if (ok) n++;
      }
      g.hidden = n === 0;
    }
  }
  for (const c of chips) {
    c.addEventListener('click', () => {
      stFilter = stFilter === c.dataset.st ? null : c.dataset.st;
      for (const x of chips) x.setAttribute('aria-pressed', String(x.dataset.st === stFilter));
      applyFilter();
    });
  }
  filter?.addEventListener('input', applyFilter);
  for (const b of $$('.counties button', drawerBody)) {
    const f = countyById.get(b.dataset.id);
    b.addEventListener('pointerenter', () => { S.hoverCounty = f; map?.showCounty(f); positionLabels(); });
    b.addEventListener('pointerleave', () => { S.hoverCounty = null; map?.showCounty(null); positionLabels(); });
    b.addEventListener('focus', () => { S.hoverCounty = f; map?.showCounty(f); });
    b.addEventListener('blur', () => { S.hoverCounty = null; map?.showCounty(null); });
    b.addEventListener('click', () => {
      markCounty(f, false);
      map?.pingCounty(f);
      const [[x0, y0], [x1, y1]] = f.b;
      const pad = Math.max(14, Math.max(x1 - x0, y1 - y0) * 1.8);
      map?.flyToBounds([[f.c[0] - pad, f.c[1] - pad], [f.c[0] + pad, f.c[1] + pad]], { maxRel: 14, pad: 0.02, ms: 800 });
    });
  }
}

// stars: one handler for every star in the drawer --------------------------------------------------
drawerBody.addEventListener('click', (e) => {
  const rs = e.target.closest('[data-fav-rep]');
  if (rs) { toggleRepFav(rs.dataset.favRep, rs); return; }
  const bs = e.target.closest('[data-fav-b]');
  if (bs) toggleBuilderFav(bs.dataset.favB, bs);
});
// keyboard users keep their place when a row leaves the Favorites list
function refocusAfter(btn, sel) {
  if (!(S.panel === 'directory' && S.dirTab === 'favorites')) return;
  const all = $$(sel, drawerBody);
  const i = Math.max(0, all.indexOf(btn));
  renderDirectory({ keepScroll: true });
  const next = $$(sel, drawerBody);
  (next[Math.min(i, next.length - 1)] || $('.dir-tabs [data-tab="favorites"]', drawerBody))?.focus({ preventScroll: true });
}
function toggleRepFav(id, btn = null) {
  const rep = repById[id];
  if (!rep) return;
  const on = !isFav(rep);
  NB.setRepFav(id, on, repMeta(rep));
  for (const b of $$(`[data-fav-rep="${id}"]`, drawerBody)) b.setAttribute('aria-pressed', String(on));
  toast(on ? `${rep.name} added to favorites` : `${rep.name} removed from favorites`, on ? null : { action: 'Undo', run: () => { NB.setRepFav(id, true, repMeta(rep)); refreshPanel(); } });
  if (btn) refocusAfter(btn, '.star');
  else if (S.panel === 'directory') renderDirectory({ keepScroll: true });
}
function toggleBuilderFav(id, btn = null) {
  const b = NB.builder(id);
  if (!b) return;
  const on = !b.fav;
  NB.setBuilderFav(id, on);
  for (const x of $$(`[data-fav-b="${id}"]`, drawerBody)) x.setAttribute('aria-pressed', String(on));
  toast(on ? `${builderName(b)} added to favorites` : `${builderName(b)} removed from favorites`, on ? null : { action: 'Undo', run: () => { NB.setBuilderFav(id, true); refreshPanel(); } });
  const sec = $('.nb-builders', drawerBody);
  if (sec && !sec.editing()) {
    sec.relist();
    $(`[data-fav-b="${id}"]`, sec)?.focus({ preventScroll: true });
  }
  if (btn) refocusAfter(btn, '.star');
}
// redraw whatever the drawer shows after notes changed somewhere else (another tab, an import, undo),
// unless you are typing in it
function refreshPanel() {
  const a = document.activeElement;
  if (a && drawerBody.contains(a) && /^(INPUT|TEXTAREA)$/.test(a.tagName)) return;
  if ($('.nb-builders', drawerBody)?.editing?.()) return;
  if (S.panel === 'district' && S.sel) renderDistrict(S.sel, { keepScroll: true });
  else if (S.panel === 'state' && S.selState) renderState(S.selState, { keepScroll: true });
  else if (S.panel === 'directory') renderDirectory({ keepScroll: true });
}
NB.onChange((kind) => {
  paintFavs();
  if (kind === 'external') refreshPanel();
});
window.addEventListener('storage', (e) => { if (e.key === NB_KEY) NB.syncFromStorage(); });
window.addEventListener('pagehide', flushEdits);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushEdits(); });

function prettyDate(iso) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
}
// spreadsheets ---------------------------------------------------------------------------------
const yes = (v) => (v ? 'Yes' : '');
function managersTable() {
  const rows = [['District', 'Manager', 'Title', 'Phone', 'Email', 'Division', 'States', 'Counties', 'Square miles', 'Nucor page', 'Favorite', 'Builders', 'Your notes']];
  for (const d of DIV_ORDER) {
    for (const code of REAL.filter((c) => T[c].division === d).sort()) {
      const rep = repOf(code);
      const t = T[code];
      const mine = NB.rep(rep.id);
      rows.push([code, rep.name, titleOf(rep), rep.phone, rep.email, DATA.divisions[d].name,
        t.states.map(([p]) => stateName(p)).join('; '), t.counties, t.areaSqMi, rep.page,
        yes(mine.fav), buildersOf(rep).length || '', mine.note.trim()]);
    }
  }
  return rows;
}
function countiesTable() {
  const rows = [['State', 'County', 'District', 'Manager', 'Title', 'Phone', 'Email', 'Division']];
  const list = counties.filter((f) => f.t && f.st).slice()
    .sort((a, b) => a.st.name.localeCompare(b.st.name) || a.properties.n.localeCompare(b.properties.n));
  for (const f of list) {
    if (f.t === 'OPEN') { rows.push([f.st.name, f.properties.n, 'Open', 'Open territory', '', '', '', '']); continue; }
    const rep = repOf(f.t);
    rows.push([f.st.name, f.properties.n, f.t, rep.name, titleOf(rep), rep.phone, rep.email, DATA.divisions[T[f.t].division].name]);
  }
  return rows;
}
function buildersTable() {
  const rows = [['Builder', 'City', 'Contact', 'Phone', 'Email', 'Your notes', 'Favorite', 'District', 'Manager', 'Manager phone']];
  const list = NB.allBuilders().slice().sort((a, b) => a.code.localeCompare(b.code) || builderName(a).localeCompare(builderName(b)));
  for (const b of list) {
    // a district that is no longer on Nucor's list keeps the manager it was saved with
    const rep = repOf(b.code);
    rows.push([builderName(b), b.city.trim(), b.contact.trim(), b.phone.trim(), b.email.trim(), b.note.trim(), yes(b.fav), b.code, rep ? rep.name : b.repName, rep ? rep.phone : '']);
  }
  return rows;
}
function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
function downloadCSV(name, rows) {
  flushEdits();
  const cell = (v) => { const x = String(v ?? ''); return /[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const text = `﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
  downloadBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), name);
}
function downloadVCard(rep, code) {
  const [first, ...rest] = rep.name.split(' ');
  const lines = [
    'BEGIN:VCARD', 'VERSION:3.0',
    `N:${rest.join(' ')};${first};;;`, `FN:${rep.name}`,
    'ORG:Nucor Building Systems', `TITLE:${titleOf(rep)}`,
    `TEL;TYPE=WORK,VOICE:${rep.phone}`, `EMAIL;TYPE=WORK:${rep.email}`,
    `NOTE:District ${code}: ${regionText(code, 8)}`, `URL:${rep.page}`, 'END:VCARD',
  ];
  downloadBlob(new Blob([lines.join('\r\n')], { type: 'text/vcard' }), `${rep.name}.vcf`);
}

// a copy of the whole map with your notes inside ---------------------------------------------------
const OWN_HEAD = new Set(['atlas-fonts', 'atlas-css']);
const OWN_SCRIPTS = new Set(['map-data', 'place-data', 'rep-data', 'notes-data', 'atlas-app']);
function saveCopyWithNotes() {
  flushEdits();
  const root = PRISTINE.cloneNode(true);
  // only what the atlas itself shipped with: browser extensions sometimes add their own tags
  for (const el of [...root.querySelector('head').children]) {
    const keep = el.tagName === 'META' || el.tagName === 'TITLE' || (el.tagName === 'LINK' && el.getAttribute('rel') === 'icon') || (el.tagName === 'STYLE' && OWN_HEAD.has(el.id));
    if (!keep) el.remove();
  }
  const body = root.querySelector('body');
  for (const el of [...body.children]) if (!(el.id === 'app' || (el.tagName === 'SCRIPT' && OWN_SCRIPTS.has(el.id)))) el.remove();
  for (const a of [...root.attributes]) if (a.name !== 'lang') root.removeAttribute(a.name);
  for (const a of [...body.attributes]) body.removeAttribute(a.name);
  // "<" escaped so nothing in a note can close the script tag
  root.querySelector('#notes-data').textContent = JSON.stringify(NB.snapshot()).replace(/</g, '\\u003c');
  const html = `<!DOCTYPE html>\n${root.outerHTML}\n`;
  const d = new Date();
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), `Nucor-Sales-District-Atlas-with-notes-${stamp}.html`);
  toast('Copy saved with your notes');
}
async function loadNotesFile(file) {
  let raw = null;
  try {
    const text = await file.text();
    const m = text.match(/<script[^>]*\bid=["']?notes-data["']?[^>]*>([\s\S]*?)<\/script>/i);
    raw = JSON.parse(m ? m[1] : text);
  } catch { raw = null; }
  if (!raw || typeof raw !== 'object' || (!raw.reps && !raw.builders)) {
    toast('No notes found in that file. Pick a copy saved with notes.');
    return;
  }
  const n = NB.importData(raw);
  if (!n.reps && !n.builders) { toast('Everything in that copy is already here'); return; }
  const parts = [n.reps ? `${n.reps} ${n.reps === 1 ? 'manager' : 'managers'}` : '', n.builders ? `${n.builders} ${n.builders === 1 ? 'builder' : 'builders'}` : ''].filter(Boolean);
  toast(`Loaded notes for ${listText(parts)}`);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* no clipboard here */ }
    ta.remove();
  }
}

// ------------------------------------------------------------------------------------------------
// crew rail: every face, west to east within each division
// ------------------------------------------------------------------------------------------------
function buildCrew() {
  const crew = $('#crew');
  const faceBtn = (c, fav) => {
    const r = repOf(c);
    return `<button class="crew-face${fav ? ' fav' : ''}" type="button" data-t="${c}" aria-label="${esc(`${r.name}, district ${c}${fav ? ', favorite' : ''}`)}">${face(r, c)}</button>`;
  };
  // on a phone the strip starts with your favorites (on wider screens they wear a gold ring instead)
  const favs = favReps().map((r) => r.territories[0]);
  const favGroup = favs.length ? `<div class="crew-group crew-favs"><span class="crew-label">Favorites</span><span class="crew-faces">${favs.map((c) => faceBtn(c, true)).join('')}</span></div>` : '';
  crew.innerHTML = favGroup + DIV_ORDER.map((d) => {
    const codes = REAL.filter((c) => T[c].division === d).sort((a, b) => T[a].anchor[0] - T[b].anchor[0]);
    return `<div class="crew-group" style="--dc:${DIV_HEX[d]}"><span class="crew-label">${DIV_SHORT[d]}</span><span class="crew-faces">${codes.map((c) => faceBtn(c, isFav(repOf(c)))).join('')}</span></div>`;
  }).join('');
  for (const b of $$('.crew-face', crew)) {
    const code = b.dataset.t;
    b.addEventListener('pointerenter', () => { setHover(code); showCardFor(code, null, b); });
    b.addEventListener('pointerleave', () => { setHover(null); hideCard(); });
    b.addEventListener('focus', () => setHover(code));
    b.addEventListener('blur', () => setHover(null));
    b.addEventListener('click', () => selectDistrict(code, { zoom: true }));
  }
}

// ------------------------------------------------------------------------------------------------
// view toggle
// ------------------------------------------------------------------------------------------------
function setView(v) {
  if (v === view()) return;
  app.dataset.view = v;
  for (const b of $$('.seg button')) b.setAttribute('aria-checked', String(b.dataset.view === v));
  map?.setView(v);
  paintTones();
  if (S.panel === 'district' && S.sel) renderDistrict(S.sel);
  else if (S.panel === 'state') renderState(S.selState);
  else if (S.panel === 'directory') renderDirectory();
  const legend = $('#legend');
  if (v === 'divisions') {
    const counts = {};
    for (const c of REAL) counts[T[c].division] = (counts[T[c].division] || 0) + 1;
    legend.innerHTML = DIV_ORDER.map((d) => `<div class="legend-row" data-d="${d}" style="--c:${DIV_HEX[d]}"><i></i><span><b>${esc(DATA.divisions[d].name)}</b><small>${esc(DATA.divisions[d].plant.split(',')[0])} plant, ${counts[d]} districts</small></span></div>`).join('');
    legend.hidden = false;
    for (const row of $$('.legend-row', legend)) {
      const codes = REAL.filter((c) => T[c].division === row.dataset.d);
      row.addEventListener('pointerenter', () => { if (!S.panel) { map?.setHighlighted(codes); S.legendHi = codes; refreshFocus(); } });
      row.addEventListener('pointerleave', () => { if (S.legendHi) { map?.setHighlighted([]); S.legendHi = null; refreshFocus(); } });
    }
  } else legend.hidden = true;
  cardKey = '';
  applyInsets();
  if (map && !S.panel && map.relZoom < 1.25) map.fitAll(800);
}
for (const b of $$('.seg button')) b.addEventListener('click', () => setView(b.dataset.view));

// ------------------------------------------------------------------------------------------------
// search palette: browse managers, districts and states, or search everything incl. cities and ZIPs
// ------------------------------------------------------------------------------------------------
const BASE_INDEX = [];
for (const code of REAL) {
  const r = repOf(code);
  BASE_INDEX.push({ kind: 'rep', rank: 0, words: norm(r.name).split(' '), label: r.name, sub: `${titleOf(r)}, ${code}, ${regionText(code, 3)}`, code, rep: r });
  BASE_INDEX.push({ kind: 'district', rank: 1, words: [code.toLowerCase()], label: `District ${code}`, sub: `${r.name}, ${regionText(code, 4)}`, code, rep: r });
}
for (const [p, s] of Object.entries(DATA.states)) {
  const n = repsInState(p).length;
  BASE_INDEX.push({ kind: 'state', rank: 2, words: [...norm(s.name).split(' '), p.toLowerCase()], label: s.name, sub: `${n} ${n === 1 ? 'manager' : 'managers'}`, postal: p });
}
for (const f of counties) {
  BASE_INDEX.push({ kind: 'county', rank: 4, words: [...norm(f.properties.n).split(' '), f.st.postal.toLowerCase(), ...norm(f.st.name).split(' ')], label: countyLabel(f), sub: f.t === 'OPEN' ? 'Open territory' : `${repOf(f.t).name}, ${f.t}`, code: f.t, county: f });
}
function scoreWords(words, toks) {
  let score = 0;
  for (const tk of toks) {
    let best = 0;
    for (const w of words) {
      if (w === tk) { best = 3; break; }
      if (w.startsWith(tk)) best = Math.max(best, 2);
    }
    if (!best) return 0;
    score += best;
  }
  return score;
}
function zipItems(lo, hi, max) {
  const { zips } = places();
  let a = 0;
  let b = zips.length;
  while (a < b) { const m = (a + b) >> 1; if (zips[m][0] < lo) a = m + 1; else b = m; }
  const out = [];
  for (let i = a; i < zips.length && zips[i][0] <= hi && out.length < max; i++) {
    const f = counties[zips[i][1]];
    out.push({ kind: 'zip', label: String(zips[i][0]).padStart(5, '0'), sub: `${countyLabel(f)}, ${f.t === 'OPEN' ? 'open territory' : `${repOf(f.t).name} (${f.t})`}`, code: f.t, county: f });
  }
  return out;
}
// the stretch of a note around the first word you searched for
function snippet(text, toks, len = 84) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  const re = /\S+/g;
  let at = 0;
  for (let m = re.exec(flat); m; m = re.exec(flat)) {
    if (norm(m[0]).split(' ').some((w) => toks.some((t) => w.startsWith(t)))) { at = m.index; break; }
  }
  // up to about 28 characters of what comes before, starting on a word
  let start = Math.max(0, at - 28);
  if (start > 0) {
    const sp = flat.indexOf(' ', start);
    start = sp !== -1 && sp < at ? sp + 1 : at;
  }
  let out = flat.slice(start, start + len);
  if (start + len < flat.length) out = `${out.replace(/\s+\S*$/, '')}…`;
  return `${start > 0 ? '…' : ''}${out}`;
}
function search(q) {
  const qn = norm(q);
  const toks = qn.split(' ').filter(Boolean);
  if (!toks.length) return [];
  if (/^\d{3,5}$/.test(qn)) {
    const exact = zipItems(+qn.padEnd(5, '0'), +qn.padEnd(5, '9'), 8);
    if (exact.length || qn.length < 5) return exact;
    // unknown ZIP: show ZIP codes from the same area
    return zipItems(+qn.slice(0, 3).padEnd(5, '0'), +qn.slice(0, 3).padEnd(5, '9'), 8).map((it) => ({ ...it, group: `No ZIP ${qn} on file. ZIP codes nearby:` }));
  }
  const res = [];
  for (const it of BASE_INDEX) {
    const s = scoreWords(it.words, toks);
    if (!s) continue;
    res.push({ it, score: s * 10 - it.rank + (norm(it.label).startsWith(qn) ? 4 : 0) });
  }
  // your builders, and the words in your notes
  for (const b of NB.allBuilders()) {
    const rep = repOf(b.code);
    if (!rep) continue;
    const s = scoreWords(norm(`${b.name} ${b.city} ${b.contact}`).split(' '), toks);
    if (s) {
      res.push({
        it: { kind: 'builder', label: builderName(b), sub: `${b.city.trim() ? `${b.city.trim()}, ` : ''}${rep.name}'s district`, code: b.code, rep, builder: b.id, fav: b.fav },
        score: s * 10 - 0.5 + (norm(b.name).startsWith(qn) ? 4 : 0) + (b.fav ? 1 : 0),
      });
    }
    if (b.note.trim()) {
      const n = scoreWords(norm(b.note).split(' '), toks);
      if (n) res.push({ it: { kind: 'note', label: snippet(b.note, toks), sub: `Your note on ${builderName(b)}, ${rep.name}'s district`, code: b.code, rep, builder: b.id }, score: n * 10 - 6 });
    }
  }
  for (const rep of ROSTER.reps) {
    const note = NB.rep(rep.id).note;
    if (!note.trim()) continue;
    const n = scoreWords(norm(note).split(' '), toks);
    if (n) res.push({ it: { kind: 'note', label: snippet(note, toks), sub: `Your note on ${rep.name}, ${rep.territories[0]}`, code: rep.territories[0], rep }, score: n * 10 - 5 });
  }
  // cities, optionally narrowed by a trailing state code ("rock hill sc")
  const { cities } = places();
  const last = toks[toks.length - 1].toUpperCase();
  const stTok = toks.length > 1 && last.length === 2 && DATA.states[last] ? last : null;
  const ctoks = stTok ? toks.slice(0, -1) : toks;
  let found = 0;
  for (const c of cities) {
    if (stTok && c.st !== stTok) continue;
    const s = scoreWords(c.words, ctoks);
    if (!s) continue;
    const f = counties[c.county];
    const others = [...new Set(c.counties.slice(1).map((i) => counties[i].t))].filter((t) => t !== f.t);
    const who = f.t === 'OPEN' ? 'open territory' : `${repOf(f.t).name} (${f.t})`;
    const split = others.length ? `. Parts in ${listText(others.map((t) => (t === 'OPEN' ? 'an open territory' : `${t}`)))}` : '';
    res.push({
      it: { kind: 'city', label: `${c.name}, ${c.st}`, sub: `${f.properties.n}, ${who}${split}`, code: f.t, county: f, others },
      score: s * 10 - 3 + (c.key.startsWith(ctoks.join(' ')) ? 4 : 0) + (stTok ? 3 : 0),
      size: c.zips,
    });
    if (++found > 400) break;
  }
  res.sort((a, b) => b.score - a.score || (b.size || 0) - (a.size || 0) || a.it.label.localeCompare(b.it.label));
  // keep a mix of kinds near the top
  const out = [];
  const per = {};
  for (const r of res) {
    per[r.it.kind] = (per[r.it.kind] || 0) + 1;
    if (per[r.it.kind] > (r.it.kind === 'rep' || r.it.kind === 'city' || r.it.kind === 'builder' ? 6 : r.it.kind === 'note' ? 3 : 4)) continue;
    out.push(r.it);
    if (out.length >= 12) break;
  }
  return out;
}
const palette = $('#palette');
const pInput = $('#paletteInput');
const pList = $('#paletteList');
const pTabs = $('#paletteTabs');
let pItems = [];
let pIdx = 0;
let pTab = 'managers';
function browseItems(tab) {
  if (tab === 'managers') {
    const all = REAL.map((c) => repOf(c)).sort((a, b) => lastName(a).localeCompare(lastName(b)))
      .map((r) => ({ kind: 'rep', label: r.name, sub: `${r.territories[0]}, ${regionText(r.territories[0], 3)}`, code: r.territories[0], rep: r, right: r.phone }));
    // your favorites first, then everyone
    const favs = [
      ...favReps().map((r) => ({ kind: 'rep', label: r.name, sub: `${r.territories[0]}, ${regionText(r.territories[0], 3)}`, code: r.territories[0], rep: r, right: r.phone, fav: true, group: 'Favorites' })),
      ...favBuilders().map((b) => ({ kind: 'builder', label: builderName(b), sub: `${b.city.trim() ? `${b.city.trim()}, ` : ''}${repOf(b.code).name}'s district`, code: b.code, rep: repOf(b.code), builder: b.id, right: b.phone.trim(), fav: true, group: 'Favorites' })),
    ];
    return favs.length ? [...favs, ...all.map((it) => ({ ...it, group: 'All managers' }))] : all;
  }
  if (tab === 'districts') {
    return DIV_ORDER.flatMap((d) => REAL.filter((c) => T[c].division === d).sort().map((c) => ({ kind: 'district', label: `District ${c}`, sub: `${repOf(c).name}, ${regionText(c, 3)}`, code: c, rep: repOf(c), group: DATA.divisions[d].name })));
  }
  return Object.entries(DATA.states).sort((a, b) => a[1].name.localeCompare(b[1].name)).map(([p, s]) => {
    const list = repsInState(p);
    const names = list.slice(0, 3).map((d) => repOf(d.code).name).join(', ');
    return { kind: 'state', label: s.name, sub: list.length > 3 ? `${names} and ${list.length - 3} more` : names, postal: p, right: `${list.length}` };
  });
}
function highlight(label, q) {
  const toks = norm(q).split(' ').filter(Boolean);
  if (!toks.length) return esc(label);
  return label.split(/(\s+)/).map((w) => {
    const n = norm(w);
    const tk = toks.find((t) => n && n.startsWith(t));
    if (!tk) return esc(w);
    const cut = Math.min(w.length, tk.length);
    return `<mark>${esc(w.slice(0, cut))}</mark>${esc(w.slice(cut))}`;
  }).join('');
}
const PIN_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 17.5s-5.2-4.7-5.2-8.7a5.2 5.2 0 0 1 10.4 0c0 4-5.2 8.7-5.2 8.7z"/><circle cx="10" cy="8.7" r="1.9"/></svg>';
const CITY_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 17V8.5l4-2.5v11M7 17V4l6 3v10M13 17V9.5l4 2V17M2 17h16"/></svg>';
function renderPalette() {
  const q = pInput.value;
  const browsing = !q.trim();
  pTabs.hidden = !browsing;
  pItems = browsing ? browseItems(pTab) : search(q);
  pIdx = Math.max(0, Math.min(pIdx, pItems.length - 1));
  if (!pItems.length) {
    pList.innerHTML = `<li class="pl-empty">Nothing matches “${esc(q.trim())}”. Try a city, a ZIP code, a county, a state, a manager’s name, a district code like S05E, or a word from your notes.</li>`;
    pInput.removeAttribute('aria-activedescendant');
    previewItem(null);
    return;
  }
  let lastGroup = null;
  pList.innerHTML = pItems.map((it, i) => {
    let head = '';
    if (it.group && it.group !== lastGroup) { head = `<li class="pl-group" aria-hidden="true">${esc(it.group)}</li>`; lastGroup = it.group; }
    let icon;
    if (it.kind === 'rep' || it.kind === 'district') icon = `<span class="pl-face" style="--c:${toneOf(it.code)}">${face(it.rep, it.code)}</span>`;
    else if (it.kind === 'state') icon = `<span class="pl-icon">${it.postal}</span>`;
    else if (it.kind === 'zip') icon = '<span class="pl-icon">ZIP</span>';
    else if (it.kind === 'city') icon = `<span class="pl-icon">${CITY_ICON}</span>`;
    else if (it.kind === 'builder') icon = `<span class="pl-icon pl-builder" style="--c:${toneOf(it.code)}">${ICON.building}</span>`;
    else if (it.kind === 'note') icon = `<span class="pl-icon">${ICON.note}</span>`;
    else icon = `<span class="pl-icon">${PIN_ICON}</span>`;
    let right = '';
    if (it.kind === 'state') right = `<span class="pl-count">${it.right ?? repsInState(it.postal).length}<small>${(it.right ?? repsInState(it.postal).length) === '1' ? 'manager' : 'managers'}</small></span>`;
    else if ((it.kind === 'rep' || it.kind === 'builder') && it.right) right = `<span class="pl-phone">${esc(it.right)}</span>`;
    else if (it.code) right = `<span class="tag" style="--c:${toneOf(it.code)}">${it.code === 'OPEN' ? 'Open' : it.code}</span>`;
    const star = it.fav ? `<i class="pl-star" title="Favorite">${STAR_SVG}</i>` : '';
    return `${head}<li role="option" id="pl-${i}" aria-selected="${i === pIdx}" data-i="${i}"${it.kind === 'note' ? ' class="pl-note"' : ''}>${icon}<span class="pl-main"><b>${browsing ? esc(it.label) : highlight(it.label, q)}${star}</b><span>${esc(it.sub)}</span></span>${right}</li>`;
  }).join('');
  pInput.setAttribute('aria-activedescendant', `pl-${pIdx}`);
  previewItem(pItems[pIdx]);
}
function moveSel(d) {
  if (!pItems.length) return;
  pIdx = (pIdx + d + pItems.length) % pItems.length;
  for (const li of $$('li[role="option"]', pList)) li.setAttribute('aria-selected', String(+li.dataset.i === pIdx));
  pInput.setAttribute('aria-activedescendant', `pl-${pIdx}`);
  $(`#pl-${pIdx}`)?.scrollIntoView({ block: 'nearest' });
  previewItem(pItems[pIdx]);
}
// moving through results previews them on the map behind the palette
function previewItem(it) {
  if (!map) return;
  if (!it) { S.preview = null; map.setHighlighted([]); map.setHover(S.hover); map.showCounty(null); refreshFocus(); return; }
  if (it.kind === 'state') {
    S.preview = null;
    map.setHover(null);
    map.setHighlighted(districtsInState(it.postal).map((d) => d.code));
    map.showCounty(null);
  } else {
    S.preview = it.code;
    map.setHighlighted([]);
    map.setHover(it.code);
    map.showCounty(it.county || null);
  }
  refreshFocus();
}
function openPalette(initial = '') {
  palette.hidden = false;
  pInput.value = typeof initial === 'string' ? initial : '';
  pIdx = 0;
  renderPalette();
  hideCard();
  pInput.focus({ preventScroll: true });
}
function closePalette({ restoreFocus = true } = {}) {
  palette.hidden = true;
  S.preview = null;
  map?.setHover(S.hover);
  map?.setHighlighted(S.selState ? districtsInState(S.selState).map((d) => d.code) : []);
  map?.showCounty(null);
  refreshFocus();
  if (restoreFocus) $('#searchTrigger').focus({ preventScroll: true });
}
function choose(it) {
  if (!it) return;
  closePalette({ restoreFocus: false });
  if (it.kind === 'state') selectState(it.postal);
  else if (it.kind === 'zip') selectDistrict(it.code, { county: it.county, via: `ZIP code ${it.label} is in ${countyLabel(it.county)}.` });
  else if (it.kind === 'city') {
    const split = it.others?.length ? ` Part of the city is in ${listText(it.others.map((t) => (t === 'OPEN' ? 'an open territory' : `district ${t} (${repOf(t).name})`)))}.` : '';
    selectDistrict(it.code, { county: it.county, via: `${it.label} is in ${it.county.properties.n}.${split}` });
  }
  else if (it.kind === 'county') selectDistrict(it.code, { county: it.county, via: `${countyLabel(it.county)} is in district ${it.code}.` });
  else if (it.kind === 'builder') selectDistrict(it.code, { builder: it.builder });
  else if (it.kind === 'note') selectDistrict(it.code, { builder: it.builder || null, note: !it.builder });
  else selectDistrict(it.code);
}
for (const b of $$('button', pTabs)) {
  b.addEventListener('click', () => {
    pTab = b.dataset.tab;
    for (const x of $$('button', pTabs)) x.setAttribute('aria-selected', String(x === b));
    pIdx = 0;
    renderPalette();
    pInput.focus();
  });
}
pInput.addEventListener('input', () => { pIdx = 0; renderPalette(); });
pInput.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveSel(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveSel(-1); }
  else if (e.key === 'Enter') { e.preventDefault(); choose(pItems[pIdx]); }
  else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  else if (e.key === 'Tab' && !pInput.value.trim()) {
    e.preventDefault();
    const tabs = ['managers', 'districts', 'states'];
    pTab = tabs[(tabs.indexOf(pTab) + (e.shiftKey ? 2 : 1)) % 3];
    for (const x of $$('button', pTabs)) x.setAttribute('aria-selected', String(x.dataset.tab === pTab));
    pIdx = 0;
    renderPalette();
  }
});
pList.addEventListener('click', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li) choose(pItems[+li.dataset.i]);
});
pList.addEventListener('pointermove', (e) => {
  const li = e.target.closest('li[data-i]');
  if (li && +li.dataset.i !== pIdx) { pIdx = +li.dataset.i; moveSel(0); }
});
palette.addEventListener('click', (e) => { if (e.target === palette) closePalette(); });
$('#searchTrigger').addEventListener('click', () => openPalette());

// ------------------------------------------------------------------------------------------------
// keyboard, hash routes, toast, resize
// ------------------------------------------------------------------------------------------------
document.addEventListener('keydown', (e) => {
  // keys a focused control already handled (Escape in the search box, arrows in a list) stop here
  if (e.defaultPrevented) return;
  const ae = document.activeElement;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ae?.tagName) || !!ae?.isContentEditable;
  const emptyFilter = typing && ae !== pInput && ae.type === 'search' && !ae.value;
  if ((e.key === '/' && (!typing || emptyFilter)) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) {
    e.preventDefault();
    if (palette.hidden) openPalette(); else closePalette();
    return;
  }
  if (!palette.hidden) return;
  if (e.key === 'Escape') {
    if (typing) { document.activeElement.blur(); return; }
    if (S.panel && S.panel !== 'directory' && S.fromDirectory) openDirectory();
    else if (S.panel) closePanel();
    else map?.fitAll();
    return;
  }
  if (!typing && map) {
    if (e.key === '+' || e.key === '=') map.zoomBy(1.6);
    if (e.key === '-' || e.key === '_') map.zoomBy(1 / 1.6);
  }
});
$('#zoomIn').addEventListener('click', () => map?.zoomBy(1.6));
$('#zoomOut').addEventListener('click', () => map?.zoomBy(1 / 1.6));
$('#zoomReset').addEventListener('click', () => { if (S.panel) closePanel(); else map?.fitAll(); });

const toastEl = $('#toast');
const toastMsg = $('#toastMsg');
const toastAct = $('#toastAct');
let toastTimer = 0;
function hideToast() { toastEl.classList.remove('on', 'has-act'); toastAct.onclick = null; }
// opt: { action: 'Undo', run } adds a button and keeps the message up longer
function toast(msg, opt = null) {
  toastMsg.textContent = msg;
  toastAct.hidden = !opt?.action;
  toastAct.textContent = opt?.action || '';
  toastAct.onclick = opt?.action ? () => { hideToast(); opt.run(); } : null;
  toastEl.classList.toggle('has-act', !!opt?.action);
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, opt?.action ? 6000 : 2000);
}
function setHash(h) {
  const url = h ? `#${h}` : location.pathname + location.search;
  try { history.replaceState(null, '', url); } catch { /* some browsers refuse on file:// */ }
}
function routeFromHash() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (!h) return false;
  if (h === 'managers') { openDirectory({ fromHash: true, tab: 'all' }); return true; }
  if (h === 'favorites') { openDirectory({ fromHash: true, tab: 'favorites' }); return true; }
  if (T[h.toUpperCase()]) { selectDistrict(h.toUpperCase(), { fromHash: true }); return true; }
  const m = h.match(/^state-([a-z]{2})$/i);
  if (m && DATA.states[m[1].toUpperCase()]) { selectState(m[1].toUpperCase(), { fromHash: true }); return true; }
  return false;
}
window.addEventListener('hashchange', routeFromHash);
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!map) return;
    applyInsets();
    map.resize();
    if (S.sel) map.flyToBounds(T[S.sel].bounds, { maxRel: 7, pad: 0.07, ms: 0 });
    else if (S.selState) map.flyToBounds(stateBounds(S.selState), { maxRel: 6, pad: 0.06, ms: 0 });
    else map.fitAll(0);
  }, 140);
});

// handle for automated checks
window.__atlas = { map, selectDistrict, selectState, openDirectory, setView, T, pins, S, NB, playIntro: () => playIntro() };

// ------------------------------------------------------------------------------------------------
// boot
// ------------------------------------------------------------------------------------------------
$('#lede').textContent = `${REAL.length} sales districts. Find who covers any county, city or ZIP code.`;
buildCrew();
paintTones();
paintFavs();
applyInsets();
if (NB.loaded.reps || NB.loaded.builders) {
  const parts = [NB.loaded.reps ? `${NB.loaded.reps} ${NB.loaded.reps === 1 ? 'manager' : 'managers'}` : '', NB.loaded.builders ? `${NB.loaded.builders} ${NB.loaded.builders === 1 ? 'builder' : 'builders'}` : ''].filter(Boolean);
  setTimeout(() => toast(`Loaded notes for ${listText(parts)} from this copy`), 900);
}
if (map) { map.resize(); map.jumpToFit(); }
// opening sequence: a heat front sweeps west to east, plates rise behind it and the
// manager pins land just after the front passes their district
function playIntro() {
  const MS = 2600;
  // hide the pins instantly (no fade-out), then give each a delay that lands it just after
  // the heat front crosses its district
  for (const code of REAL) { pins[code].el.style.transition = 'none'; pins[code].pop.style.transition = 'none'; }
  app.classList.add('intro');
  void pinsEl.offsetWidth;
  for (const code of REAL) {
    const delay = `${Math.round(map.introPassTime(T[code].anchor[0], MS) + 140)}ms`;
    pins[code].el.style.transition = '';
    pins[code].pop.style.transition = '';
    pins[code].el.style.transitionDelay = delay;
    pins[code].pop.style.transitionDelay = delay;
  }
  void pinsEl.offsetWidth;
  // pins start their transitions when the sweep actually starts moving on screen
  map.intro(MS, () => {
    app.classList.remove('intro');
    setTimeout(() => { for (const code of REAL) { pins[code].el.style.transitionDelay = ''; pins[code].pop.style.transitionDelay = ''; } }, MS + 900);
  });
}
const routed = routeFromHash();
if (map && !routed && !reduceMotion) playIntro();
if (!map && !routed) openDirectory();
