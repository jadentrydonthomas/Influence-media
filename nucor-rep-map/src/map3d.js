// WebGL map engine: every sales district is a lit, extruded plate on a dark stage. A focused district
// rises out of the slab with a glowing edge; the camera pans, zooms and pitches like a tabletop model.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import earcut from 'earcut';
import { merge, mesh } from 'topojson-client';
import { geoAlbersUsa } from 'd3-geo';

export const MAP_W = 975;
export const MAP_H = 610;
const CX = MAP_W / 2;
const CY = MAP_H / 2;
const H = 5;          // slab thickness, in map units (the map is 975 wide)
const LIFT = 11;      // how far a focused district rises
const SEL_LIFT = 7;   // the selected district stays a little lower than one under the pointer
const DEG = Math.PI / 180;
const albersUsa = geoAlbersUsa().scale(1300).translate([487.5, 305]);

const ease = {
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  out: (t) => 1 - (1 - t) ** 3,
  // the intro sweep: a gentle start and finish without the long dead time of a cubic
  sine: (t) => (1 - Math.cos(Math.PI * t)) / 2,
};
const SWEEP_PAD = 60; // map units the heat front starts west of the map and ends east of it

// ------------------------------------------------------------------------------------------------
// geometry helpers
// ------------------------------------------------------------------------------------------------
function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i++) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

// top face + side walls for a MultiPolygon in map coordinates; walls run from y=0 to y=H
function buildSlab(polys) {
  const P = [];
  const N = [];
  const C = [];
  const I = [];
  for (const rings of polys) {
    const flat = [];
    const holes = [];
    rings.forEach((ring, r) => {
      if (r) holes.push(flat.length / 2);
      for (let i = 0; i < ring.length - 1; i++) flat.push(ring[i][0], ring[i][1]);
    });
    const base = P.length / 3;
    for (let i = 0; i < flat.length; i += 2) {
      P.push(flat[i] - CX, H, flat[i + 1] - CY);
      N.push(0, 1, 0);
      C.push(1, 1, 1);
    }
    const tri = earcut(flat, holes, 2);
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i];
      const b = tri[i + 1];
      const c = tri[i + 2];
      const cy = (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2]) - (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]);
      if (cy >= 0) I.push(base + a, base + b, base + c);
      else I.push(base + a, base + c, base + b);
    }
  }
  const topCount = I.length;
  for (const rings of polys) {
    rings.forEach((ring, r) => {
      const solidLeft = (r === 0) === (ringArea(ring) > 0);
      for (let i = 0; i < ring.length - 1; i++) {
        const [x0, y0] = ring[i];
        const [x1, y1] = ring[i + 1];
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        const nx = solidLeft ? dy / len : -dy / len;
        const nz = solidLeft ? -dx / len : dx / len;
        const b = P.length / 3;
        P.push(x0 - CX, 0, y0 - CY, x1 - CX, 0, y1 - CY, x1 - CX, H, y1 - CY, x0 - CX, H, y0 - CY);
        for (let k = 0; k < 4; k++) N.push(nx, 0, nz);
        C.push(0.38, 0.38, 0.38, 0.38, 0.38, 0.38, 1, 1, 1, 1, 1, 1);
        // winding so the face points along the outward normal
        const ex = dx;
        const ez = dy;
        // (p1-p0) x (q1-p0) = (ex,0,ez) x (ex,H,ez) = (-ez*H, 0, ex*H)
        const dot = -ez * H * nx + ex * H * nz;
        if (dot >= 0) I.push(b, b + 1, b + 2, b, b + 2, b + 3);
        else I.push(b, b + 2, b + 1, b, b + 3, b + 2);
      }
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  g.addGroup(0, topCount, 0);
  g.addGroup(topCount, I.length - topCount, 1);
  g.computeBoundingSphere();
  return g;
}

function flatPolygonGeometry(polys, y) {
  const P = [];
  const I = [];
  for (const rings of polys) {
    const flat = [];
    const holes = [];
    rings.forEach((ring, r) => {
      if (r) holes.push(flat.length / 2);
      for (let i = 0; i < ring.length - 1; i++) flat.push(ring[i][0], ring[i][1]);
    });
    const base = P.length / 3;
    for (let i = 0; i < flat.length; i += 2) P.push(flat[i] - CX, y, flat[i + 1] - CY);
    const tri = earcut(flat, holes, 2);
    for (let i = 0; i < tri.length; i++) I.push(base + tri[i]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setIndex(I);
  return g;
}

function segmentsFromLines(lines, y) {
  const out = [];
  for (const line of lines) {
    for (let i = 0; i < line.length - 1; i++) out.push(line[i][0] - CX, y, line[i][1] - CY, line[i + 1][0] - CX, y, line[i + 1][1] - CY);
  }
  return out;
}

function thinLines(lines, y, material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(segmentsFromLines(lines, y), 3));
  const l = new THREE.LineSegments(g, material);
  l.renderOrder = 2;
  return l;
}

// fat outline whose dash distances are normalized per ring (0..1), so a dash reveal draws every ring at once
function fatOutline(rings, y, material) {
  const pos = [];
  const dist = [];
  for (const ring of rings) {
    let total = 0;
    for (let i = 0; i < ring.length - 1; i++) total += Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
    if (!total) continue;
    let acc = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const d = Math.hypot(ring[i + 1][0] - ring[i][0], ring[i + 1][1] - ring[i][1]);
      pos.push(ring[i][0] - CX, y, ring[i][1] - CY, ring[i + 1][0] - CX, y, ring[i + 1][1] - CY);
      dist.push(acc / total, (acc + d) / total);
      acc += d;
    }
  }
  const g = new LineSegmentsGeometry();
  g.setPositions(pos);
  const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(dist), 2, 1);
  g.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(buf, 1, 0));
  g.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(buf, 1, 1));
  const l = new LineSegments2(g, material);
  l.renderOrder = 4;
  return l;
}

// ------------------------------------------------------------------------------------------------
// the engine
// ------------------------------------------------------------------------------------------------
export function createMap(opts) {
  const { canvas, data, counties, countyAt, colors, reduceMotion } = opts;
  const T = data.territories;
  const CODES = Object.keys(T);
  const topo = data.topo;
  const obj = topo.objects.counties;

  // every lighting and color constant of the plates, in one place
  // rest: muted satin tones; focus: lighter, not more saturated; dim: pushed back toward slate
  const look = {
    exposure: 0.95, env: 0.42, hemi: 0.74, key: 2.25, rim: 0.5,
    rough: 0.38, metal: 0.32, coat: 0.6, coatRough: 0.26,
    restS: 0.42, restL: 0.6, focusS: 0.1, focusL: 0.42, dimS: 0.6, dimL: 0.5, glow: 0.14,
    ...(opts.look || {}),
  };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = look.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = look.env;

  const camera = new THREE.PerspectiveCamera(24, 1, 20, 9000);

  const hemi = new THREE.HemisphereLight(0xc4d4f2, 0x10131c, look.hemi);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xfff6ec, look.key);
  key.position.set(-360, 700, -300);
  key.castShadow = true;
  key.shadow.mapSize.set(4096, 4096);
  Object.assign(key.shadow.camera, { left: -560, right: 560, top: 420, bottom: -420, near: 300, far: 1700 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.35;
  key.shadow.radius = 2.5;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0x8fb4ff, look.rim);
  rim.position.set(420, 260, 520);
  scene.add(rim);
  // a soft warm light that follows the pointer across the plates
  const SHEEN = 520;
  const sheen = new THREE.PointLight(0xffefdc, 0, 0, 1.35);
  sheen.position.set(0, 140, 0);
  scene.add(sheen);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), new THREE.ShadowMaterial({ opacity: 0.34, color: 0x02040a }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -0.05;
  floor.receiveShadow = true;
  scene.add(floor);

  // shared uniforms for the tempering sweep
  const U = {
    uFront: { value: 1e5 },
    uFrontW: { value: 120 },
    uHeat: { value: 0 },
    uRaw: { value: new THREE.Color('#4a5466') },
    uHeatColor: { value: new THREE.Color('#ff8f45') },
  };
  function patch(mat) {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying float vWX;')
        .replace('#include <project_vertex>', '#include <project_vertex>\n  vWX = (modelMatrix * vec4(transformed, 1.0)).x;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vWX;\nuniform float uFront;\nuniform float uFrontW;\nuniform float uHeat;\nuniform vec3 uRaw;\nuniform vec3 uHeatColor;')
        .replace('#include <color_fragment>', '#include <color_fragment>\n  float hd = vWX - uFront;\n  float passed = 1.0 - smoothstep(-6.0, 6.0, hd);\n  diffuseColor.rgb = mix(uRaw, diffuseColor.rgb, passed);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n  float trail = hd < 0.0 ? exp(hd / 34.0) : exp(-hd * hd / 50.0);\n  float core = exp(-hd * hd / 26.0);\n  totalEmissiveRadiance += (uHeatColor * trail * 0.85 + vec3(1.0, 0.85, 0.62) * core * 0.9) * uHeat;');
    };
    mat.customProgramCacheKey = () => `slab-${mat.type}`;
    return mat;
  }

  // ---------------------------------------------------------------- districts
  const world = new THREE.Group();
  scene.add(world);
  const geomsOf = {};
  for (const g of obj.geometries) (geomsOf[g.properties.t] ||= []).push(g);

  const seamMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false });
  const countyMat = () => new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.075, depthWrite: false });
  const stateMat = () => new THREE.LineDashedMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, dashSize: 1.6, gapSize: 1.2, depthWrite: false });

  const D = {};
  const tmpColor = new THREE.Color();
  for (const code of CODES) {
    const mp = merge(topo, geomsOf[code]);
    const polys = mp.type === 'Polygon' ? [mp.coordinates] : mp.coordinates;
    const topMat = patch(new THREE.MeshPhysicalMaterial({
      color: 0x888888, roughness: look.rough, metalness: look.metal, clearcoat: look.coat, clearcoatRoughness: look.coatRough, vertexColors: true,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
    }));
    const wallMat = patch(new THREE.MeshStandardMaterial({ color: 0x666666, roughness: 0.55, metalness: 0.2, vertexColors: true }));
    const m = new THREE.Mesh(buildSlab(polys), [topMat, wallMat]);
    m.castShadow = true;
    m.receiveShadow = true;
    const inside = (a, b) => a !== b && a.properties.t === code && b.properties.t === code;
    const sameSt = (a, b) => a.id.slice(0, 2) === b.id.slice(0, 2);
    const cl = thinLines(mesh(topo, obj, (a, b) => inside(a, b) && sameSt(a, b)).coordinates, H + 0.05, countyMat());
    const sl = thinLines(mesh(topo, obj, (a, b) => inside(a, b) && !sameSt(a, b)).coordinates, H + 0.06, stateMat());
    sl.computeLineDistances();
    m.add(cl, sl);
    world.add(m);
    const rings = polys.flat();
    D[code] = {
      code, mesh: m, topMat, wallMat, countyLines: cl, stateLines: sl, rings,
      lift: 0, liftV: 0, liftTarget: 0, rise: 1, // rise scales the slab height during the intro
      focus: 0, focusTarget: 0, dim: 0, dimTarget: 0,
      color: new THREE.Color(), colorTarget: new THREE.Color(),
      outline: null, reveal: 1,
    };
  }
  const seams = thinLines(mesh(topo, obj, (a, b) => a === b || a.properties.t !== b.properties.t).coordinates, H + 0.04, seamMat);
  world.add(seams);

  // palette ----------------------------------------------------------------------------------------
  let view = 'districts';
  const slotColor = colors.slots.map((c) => new THREE.Color(c));
  const divColor = Object.fromEntries(Object.entries(colors.divisions).map(([k, c]) => [k, new THREE.Color(c)]));
  const openColor = new THREE.Color(colors.open);
  const SLOT_SHADE = [0, 0.05, -0.045, 0.085, -0.07];
  const hsl = { h: 0, s: 0, l: 0 };
  function baseColorOf(code, out) {
    if (code === 'OPEN') return out.copy(openColor);
    const t = T[code];
    if (view === 'divisions') {
      out.copy(divColor[t.division]).getHSL(hsl);
      return out.setHSL(hsl.h, hsl.s, Math.max(0, Math.min(1, hsl.l + SLOT_SHADE[t.slot])));
    }
    return out.copy(slotColor[t.slot]);
  }
  function colorFor(code, out) {
    const d = D[code];
    baseColorOf(code, out).getHSL(hsl);
    // rest: quiet, satin; focus: full strength; dimmed: pushed back toward the stage
    const s = hsl.s * (look.restS + look.focusS * d.focus) * (1 - look.dimS * d.dim);
    const l = hsl.l * (look.restL + look.focusL * d.focus) * (1 - look.dimL * d.dim);
    return out.setHSL(hsl.h, Math.min(1, s), Math.min(1, l));
  }
  for (const code of CODES) colorFor(code, D[code].color);

  // fat outlines ------------------------------------------------------------------------------------
  const outlineMats = [];
  // each fat line covers a pixel at most once: segment joints would otherwise stack their alpha into
  // bright beads along wiggly coasts and rivers. Every material gets its own stencil value, so different
  // outlines still draw over each other.
  let stencilRef = 0;
  function lineMat(params) {
    stencilRef = (stencilRef % 254) + 1;
    const m = new LineMaterial({
      transparent: true, depthWrite: false, dashed: true, dashScale: 1, dashSize: 1, gapSize: 2,
      stencilWrite: true, stencilRef, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.ReplaceStencilOp,
      ...params,
    });
    outlineMats.push(m);
    return m;
  }
  function ensureOutline(code) {
    const d = D[code];
    if (d.outline) return d.outline;
    const tone = baseColorOf(code, new THREE.Color());
    const core = fatOutline(d.rings, H + 0.12, lineMat({ color: tone.clone().lerp(new THREE.Color(0xffffff), 0.72), linewidth: 2.1, opacity: 0 }));
    const halo = fatOutline(d.rings, H + 0.1, lineMat({ color: tone.clone().lerp(new THREE.Color(0xffd9a8), 0.25), linewidth: 9, opacity: 0, blending: THREE.AdditiveBlending }));
    halo.renderOrder = 3;
    d.mesh.add(halo, core);
    d.outline = { core, halo };
    return d.outline;
  }
  function recolorOutline(code) {
    const d = D[code];
    if (!d.outline) return;
    const tone = baseColorOf(code, new THREE.Color());
    d.outline.core.material.color.copy(tone).lerp(new THREE.Color(0xffffff), 0.72);
    d.outline.halo.material.color.copy(tone).lerp(new THREE.Color(0xffd9a8), 0.25);
  }

  // hovered county ------------------------------------------------------------------------------
  const countyFill = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.2, depthWrite: false }));
  countyFill.renderOrder = 5;
  const countyEdgeMat = lineMat({ color: 0xffffff, linewidth: 1.6, opacity: 0.95, dashSize: 1 });
  let countyEdge = null;
  const countyCache = new Map();
  let hotCounty = null;
  function countyParts(f) {
    if (!countyCache.has(f.id)) {
      const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
      countyCache.set(f.id, { fill: flatPolygonGeometry(polys, H + 0.14), rings: polys.flat() });
    }
    return countyCache.get(f.id);
  }
  function showCounty(f) {
    if (f === hotCounty) return;
    hotCounty = f;
    if (countyEdge) { countyEdge.parent?.remove(countyEdge); countyEdge.geometry.dispose(); countyEdge = null; }
    countyFill.parent?.remove(countyFill);
    if (f) {
      const parts = countyParts(f);
      countyFill.geometry = parts.fill;
      countyEdge = fatOutline(parts.rings, H + 0.16, countyEdgeMat);
      countyEdge.renderOrder = 6;
      D[f.properties.t].mesh.add(countyFill, countyEdge);
    }
    dirty = true;
  }
  // ping: an expanding ring on a county you jumped to from search or a list
  const pingMat = lineMat({ color: 0xffe2b8, linewidth: 2.4, opacity: 0, dashSize: 1 });
  let ping = null;
  let pingT = 1;
  function pingCounty(f) {
    if (ping) { ping.parent?.remove(ping); ping.geometry.dispose(); }
    const parts = countyParts(f);
    ping = fatOutline(parts.rings, H + 0.18, pingMat);
    ping.renderOrder = 7;
    D[f.properties.t].mesh.add(ping);
    pingT = 0;
    dirty = true;
  }

  // state outline: a crisp line around a state opened in the panel ------------------------------------
  const stateCore = lineMat({ color: 0xffffff, linewidth: 1.8, opacity: 0, dashed: false });
  const stateGlow = lineMat({ color: 0xffd9a8, linewidth: 8, opacity: 0, dashed: false, blending: THREE.AdditiveBlending });
  let stateLine = null;
  let stateFade = 0;
  function showState(fips) {
    if (stateLine) { scene.remove(stateLine.core, stateLine.glow); stateLine.core.geometry.dispose(); stateLine = null; }
    if (fips) {
      const ml = mesh(topo, obj, (a, b) => (a === b ? a.id.slice(0, 2) === fips : (a.id.slice(0, 2) === fips) !== (b.id.slice(0, 2) === fips)));
      const g = new LineSegmentsGeometry();
      g.setPositions(segmentsFromLines(ml.coordinates, H + 2.5 + 0.35));
      const core = new LineSegments2(g, stateCore);
      const glow = new LineSegments2(g, stateGlow);
      core.renderOrder = 10;
      glow.renderOrder = 9;
      scene.add(glow, core);
      stateLine = { core, glow };
      stateFade = 0;
    }
    dirty = true;
  }

  // divisions overlay: plants and supply lines -------------------------------------------------------
  const overlay = new THREE.Group();
  overlay.visible = false;
  scene.add(overlay);
  const beaconTex = (() => {
    const c = document.createElement('canvas');
    c.width = 8;
    c.height = 128;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 128);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(0.7, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,1)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 8, 128);
    return new THREE.CanvasTexture(c);
  })();
  const plants = {};
  const arcs = [];
  function plantXY(div) { return albersUsa(data.divisions[div].lonlat); }
  for (const div of Object.keys(data.divisions)) {
    const [x, y] = plantXY(div);
    const g = new THREE.Group();
    g.position.set(x - CX, H, y - CY);
    const col = divColor[div].clone().lerp(new THREE.Color(0xffffff), 0.35);
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 70, 16, 1, true), new THREE.MeshBasicMaterial({ map: beaconTex, color: col, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    beam.position.y = 35;
    const ringM = new THREE.Mesh(new THREE.RingGeometry(2.2, 3.4, 48), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    ringM.rotation.x = -Math.PI / 2;
    ringM.position.y = 0.3;
    const core = new THREE.Mesh(new THREE.SphereGeometry(1.5, 20, 12), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    core.position.y = 1.2;
    g.add(beam, ringM, core);
    overlay.add(g);
    plants[div] = { group: g, ring: ringM, x, y };
  }
  for (const code of CODES) {
    if (code === 'OPEN') continue;
    const div = T[code].division;
    const [px, py] = plantXY(div);
    const [ax, ay] = T[code].anchor;
    const len = Math.hypot(ax - px, ay - py);
    if (len < 6) continue;
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(px - CX, H + 1.2, py - CY),
      new THREE.Vector3((px + ax) / 2 - CX, H + 8 + len * 0.32, (py + ay) / 2 - CY),
      new THREE.Vector3(ax - CX, H + 0.8, ay - CY),
    );
    const pts = curve.getPoints(48);
    const pos = [];
    const dist = [];
    for (let i = 0; i < pts.length - 1; i++) {
      pos.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      dist.push(i / (pts.length - 1), (i + 1) / (pts.length - 1));
    }
    const g = new LineSegmentsGeometry();
    g.setPositions(pos);
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(dist), 2, 1);
    g.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(buf, 1, 0));
    g.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(buf, 1, 1));
    const mat = lineMat({ color: divColor[div].clone().lerp(new THREE.Color(0xffffff), 0.45), linewidth: 1.5, opacity: 0.85, dashSize: 0, gapSize: 2 });
    const line = new LineSegments2(g, mat);
    line.renderOrder = 8;
    overlay.add(line);
    arcs.push({ code, line, mat, delay: len * 1.1, t: 0 });
  }

  // ---------------------------------------------------------------- camera
  const cam = { tx: 0, tz: 0, dist: 1600, azim: 0, tilt: 0 };
  const par = { x: 0, y: 0, tx: 0, ty: 0 };
  let fitDist = 1600;
  const baseInsets = { top: 96, right: 28, bottom: 92, left: 28 };
  const insets = { ...baseInsets };
  let W = 1;
  let Hh = 1;
  function pitchFor(dist) {
    const t = Math.max(0, Math.min(1, Math.log(fitDist / dist) / Math.log(9)));
    return (31 + 19 * t) * DEG + cam.tilt; // polar angle from straight down
  }
  function applyCamera(c = cam) {
    const polar = pitchFor(c.dist) + par.y * 1.4 * DEG;
    const az = c.azim + par.x * 2.2 * DEG;
    const s = Math.sin(polar);
    camera.position.set(c.tx + c.dist * s * Math.sin(az), c.dist * Math.cos(polar), c.tz + c.dist * s * Math.cos(az));
    camera.lookAt(c.tx, 0, c.tz);
    // clip planes follow the distance, so a narrow (portrait) window that needs a far camera still fits
    const near = Math.max(2, c.dist * 0.04);
    const far = c.dist * 3 + 1500;
    if (camera.near !== near || camera.far !== far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }
  const v3 = new THREE.Vector3();
  function toScreen(x, y, z) {
    v3.set(x, y, z).project(camera);
    return [(v3.x + 1) * 0.5 * W, (1 - v3.y) * 0.5 * Hh, v3.z];
  }
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hit = new THREE.Vector3();
  function groundAt(sx, sy, height = H) {
    ndc.set((sx / W) * 2 - 1, -(sy / Hh) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    plane.constant = -height;
    return ray.ray.intersectPlane(plane, hit) ? hit.clone() : null;
  }
  // camera that frames a box of map coordinates inside the safe area (screen minus panels)
  function frame(bounds, { maxRel = 7, pad = 0.06, azim = 0 } = {}) {
    const [[x0, y0], [x1, y1]] = bounds;
    const safe = { x: insets.left, y: insets.top, w: Math.max(80, W - insets.left - insets.right), h: Math.max(80, Hh - insets.top - insets.bottom) };
    const c = { tx: (x0 + x1) / 2 - CX, tz: (y0 + y1) / 2 - CY, dist: fitDist, azim, tilt: cam.tilt };
    const saved = { ...cam };
    const savedPar = { x: par.x, y: par.y };
    par.x = 0; par.y = 0;
    const corners = [];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const h of [0, H + LIFT]) corners.push([x - CX, h, y - CY]);
    const vc = new THREE.Vector3();
    const measure = () => {
      applyCamera(c);
      let a = Infinity; let b = Infinity; let e = -Infinity; let f = -Infinity;
      for (const p of corners) {
        // a corner at or behind the near plane means the camera is too close
        vc.set(...p).applyMatrix4(camera.matrixWorldInverse);
        if (vc.z > -camera.near) return { x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 };
        const [sx, sy] = toScreen(...p);
        a = Math.min(a, sx); b = Math.min(b, sy); e = Math.max(e, sx); f = Math.max(f, sy);
      }
      return { x0: a, y0: b, x1: e, y1: f };
    };
    for (let iter = 0; iter < 4; iter++) {
      let lo = 30;
      let hi = 20000;
      for (let k = 0; k < 26; k++) {
        c.dist = Math.sqrt(lo * hi);
        const m = measure();
        const fits = m.x1 - m.x0 <= safe.w * (1 - 2 * pad) && m.y1 - m.y0 <= safe.h * (1 - 2 * pad);
        if (fits) hi = c.dist; else lo = c.dist;
      }
      c.dist = hi;
      const m = measure();
      const want = groundAt(safe.x + safe.w / 2, safe.y + safe.h / 2, 0);
      const have = groundAt((m.x0 + m.x1) / 2, (m.y0 + m.y1) / 2, 0);
      if (want && have) { c.tx += have.x - want.x; c.tz += have.z - want.z; }
    }
    if (fitDist && maxRel) c.dist = Math.max(c.dist, fitDist / maxRel);
    Object.assign(cam, saved);
    par.x = savedPar.x; par.y = savedPar.y;
    applyCamera();
    return c;
  }
  let flight = null;
  function flyTo(c, ms = 950) {
    if (reduceMotion || ms <= 0) { Object.assign(cam, c); flight = null; dirty = true; emitCamera(); return; }
    flight = { from: { ...cam }, to: { ...cam, ...c }, t: 0, ms };
    dirty = true;
  }
  function computeFit() {
    // whole map with only the permanent chrome (header, rail) around it, never an open panel
    const save = { ...insets };
    Object.assign(insets, baseInsets);
    const c = frame([[0, 0], [MAP_W, MAP_H]], { maxRel: 0, pad: 0.01 });
    Object.assign(insets, save);
    return c;
  }
  let cameraListeners = [];
  function emitCamera() { for (const fn of cameraListeners) fn(); }

  // ---------------------------------------------------------------- input
  const pointers = new Map();
  let drag = null;
  let hoverCode = null;
  let downAt = null;
  let lastMove = null;
  function localXY(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  function pickAt(sx, sy) {
    const lifted = CODES.filter((c) => D[c].lift > 0.3).sort((a, b) => D[b].lift - D[a].lift);
    for (const c of lifted) {
      const p = groundAt(sx, sy, H * D[c].rise + D[c].lift);
      if (p) {
        const f = countyAt(p.x + CX, p.z + CY);
        if (f && f.properties.t === c) return f;
      }
    }
    const p = groundAt(sx, sy, H);
    return p ? countyAt(p.x + CX, p.z + CY) : null;
  }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const [sx, sy] = localXY(e);
    pointers.set(e.pointerId, { sx, sy });
    flight = null;
    downAt = { sx, sy, t: performance.now(), type: e.pointerType, moved: false, button: e.button };
    if (pointers.size === 1) {
      const orbit = e.button === 2 || e.shiftKey;
      drag = { mode: orbit ? 'orbit' : 'pan', anchor: groundAt(sx, sy), sx, sy, azim: cam.azim, tilt: cam.tilt };
      if (e.pointerType === 'touch') {
        const f = pickAt(sx, sy);
        opts.onHover?.(f ? f.properties.t : null, f, e);
      }
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      drag = { mode: 'pinch', d0: Math.hypot(a.sx - b.sx, a.sy - b.sy), dist0: cam.dist, anchor: groundAt((a.sx + b.sx) / 2, (a.sy + b.sy) / 2) };
      downAt.moved = true;
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const [sx, sy] = localXY(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { sx, sy });
    if (e.pointerType === 'mouse') pointerOver = true;
    if (!reduceMotion && e.pointerType === 'mouse') { par.tx = sx / W - 0.5; par.ty = sy / Hh - 0.5; }
    sheenTarget.copy(groundAt(sx, sy, H) || sheenTarget);
    dirty = true;
    if (drag && downAt) {
      if (!downAt.moved && Math.hypot(sx - downAt.sx, sy - downAt.sy) > 5) {
        downAt.moved = true;
        canvas.classList.add('grabbing');
        opts.onDragStart?.();
      }
      if (!downAt.moved) return;
      if (drag.mode === 'pan' && drag.anchor) {
        const p = groundAt(sx, sy);
        if (p) { cam.tx += drag.anchor.x - p.x; cam.tz += drag.anchor.z - p.z; clampTarget(); applyCamera(); }
      } else if (drag.mode === 'orbit') {
        cam.azim = Math.max(-50 * DEG, Math.min(50 * DEG, drag.azim - ((sx - drag.sx) / W) * 2.2));
        cam.tilt = Math.max(-18 * DEG, Math.min(16 * DEG, drag.tilt + ((sy - drag.sy) / Hh) * 1.2));
        applyCamera();
      } else if (drag.mode === 'pinch' && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.sx - b.sx, a.sy - b.sy);
        cam.dist = clampDist(drag.dist0 * (drag.d0 / Math.max(1, d)));
        applyCamera();
        const p = groundAt((a.sx + b.sx) / 2, (a.sy + b.sy) / 2);
        if (p && drag.anchor) { cam.tx += drag.anchor.x - p.x; cam.tz += drag.anchor.z - p.z; clampTarget(); applyCamera(); }
      }
      emitCamera();
      return;
    }
    if (e.pointerType === 'mouse' || e.pointerType === 'pen') lastMove = { sx, sy, e };
  });
  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      const wasDrag = downAt?.moved;
      canvas.classList.remove('grabbing');
      if (downAt && !wasDrag && e.type === 'pointerup' && downAt.button !== 2) {
        const [sx, sy] = localXY(e);
        const f = pickAt(sx, sy);
        if (f) opts.onSelect?.(f.properties.t, f, e);
        else opts.onBackground?.();
      }
      if (wasDrag) opts.onDragEnd?.();
      drag = null;
      downAt = null;
    } else if (pointers.size === 1) {
      const [p] = [...pointers.values()];
      drag = { mode: 'pan', anchor: groundAt(p.sx, p.sy) };
    }
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return;
    lastMove = null;
    pointerOver = false;
    par.tx = 0; par.ty = 0;
    opts.onHover?.(null, null, e);
    dirty = true;
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    flight = null;
    const [sx, sy] = localXY(e);
    const before = groundAt(sx, sy);
    const k = Math.exp((e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0016);
    cam.dist = clampDist(cam.dist * k);
    applyCamera();
    const after = groundAt(sx, sy);
    if (before && after) { cam.tx += before.x - after.x; cam.tz += before.z - after.z; clampTarget(); applyCamera(); }
    dirty = true;
    emitCamera();
    opts.onWheel?.();
  }, { passive: false });
  canvas.addEventListener('dblclick', (e) => {
    const [sx, sy] = localXY(e);
    const p = groundAt(sx, sy);
    if (!p) return;
    flyTo({ tx: p.x, tz: p.z, dist: clampDist(cam.dist / 2) }, 600);
  });
  function clampDist(d) { return Math.max(fitDist / 16, Math.min(fitDist * 1.6, d)); }
  function clampTarget() {
    cam.tx = Math.max(-CX - 60, Math.min(CX + 60, cam.tx));
    cam.tz = Math.max(-CY - 60, Math.min(CY + 60, cam.tz));
  }

  // ---------------------------------------------------------------- focus model
  let hovered = null;
  let selected = null;
  let highlighted = new Set();
  function refreshTargets() {
    const any = hovered || selected || highlighted.size;
    for (const code of CODES) {
      const d = D[code];
      const on = code === hovered || code === selected || highlighted.has(code);
      d.focusTarget = on ? 1 : 0;
      d.dimTarget = any && !on ? 1 : 0;
      d.liftTarget = code === hovered ? LIFT : code === selected ? SEL_LIFT : highlighted.has(code) ? 2.5 : 0;
      if (on && code !== 'OPEN') {
        const o = ensureOutline(code);
        if (o.core.material.opacity < 0.05) d.reveal = 0;
      }
      d.countyLines.material.opacity = code === selected ? 0.2 : code === hovered ? 0.15 : 0.075;
    }
    dirty = true;
  }

  // ---------------------------------------------------------------- loop
  let dirty = true;
  let last = performance.now();
  const sheenTarget = new THREE.Vector3(0, H, 0);
  let introState = null;
  let viewFade = 0;
  let viewFadeTarget = 0;
  let frameListeners = [];
  function step(now) {
    // rt: real elapsed time (capped), so fixed-length tweens keep their duration on slow GPUs
    const rt = Math.min(0.25, Math.max(0, (now - last) / 1000));
    const dt = rt;
    last = now;
    let active = false;
    // hover pick on the latest mouse position (once per frame)
    if (lastMove && !drag) {
      const f = pickAt(lastMove.sx, lastMove.sy);
      const code = f ? f.properties.t : null;
      opts.onHover?.(code, f, lastMove.e);
      lastMove = null;
    }
    // camera flight
    if (flight) {
      flight.t = Math.min(1, flight.t + (rt * 1000) / flight.ms);
      const k = ease.inOut(flight.t);
      for (const key of ['tx', 'tz', 'azim', 'tilt']) cam[key] = flight.from[key] + (flight.to[key] - flight.from[key]) * k;
      cam.dist = Math.exp(Math.log(flight.from.dist) + (Math.log(flight.to.dist) - Math.log(flight.from.dist)) * k);
      if (flight.t >= 1) { flight = null; emitCamera(); opts.onSettle?.(); }
      active = true;
    }
    // parallax
    const pf = 1 - Math.exp(-dt * 4);
    const pdx = par.tx - par.x;
    const pdy = par.ty - par.y;
    if (Math.abs(pdx) > 1e-4 || Math.abs(pdy) > 1e-4) { par.x += pdx * pf; par.y += pdy * pf; active = true; }
    // sheen light follows the pointer
    const sf = 1 - Math.exp(-dt * 7);
    const sp = sheen.position;
    const sdx = sheenTarget.x - sp.x;
    const sdz = sheenTarget.z - sp.z;
    if (Math.abs(sdx) + Math.abs(sdz) > 0.05) { sp.x += sdx * sf; sp.z += sdz * sf; active = true; }
    sp.y = 140;
    const sheenOn = finePointerHover && pointerOver ? 1 : 0;
    const si = sheen.intensity + (sheenOn * SHEEN - sheen.intensity) * (1 - Math.exp(-dt * 3));
    if (Math.abs(si - sheen.intensity) > 0.5) active = true;
    sheen.intensity = si;
    // districts
    const cf = 1 - Math.exp(-dt * 9);
    for (const code of CODES) {
      const d = D[code];
      // lift: a slightly underdamped spring so plates pop up and settle (sub-stepped for stability)
      if (d.lift !== d.liftTarget || d.liftV !== 0) {
        const n = Math.max(1, Math.ceil(dt / 0.016));
        const h = dt / n;
        for (let k = 0; k < n; k++) {
          const acc = (d.liftTarget - d.lift) * 190 - d.liftV * 19;
          d.liftV += acc * h;
          d.lift += d.liftV * h;
        }
        if (Math.abs(d.liftTarget - d.lift) < 0.01 && Math.abs(d.liftV) < 0.01) { d.lift = d.liftTarget; d.liftV = 0; } else active = true;
      }
      if (reduceMotion) { d.lift = d.liftTarget; d.liftV = 0; }
      d.mesh.scale.y = (H * d.rise + d.lift) / H;
      const ff = d.focusTarget - d.focus;
      const df = d.dimTarget - d.dim;
      if (Math.abs(ff) > 0.002 || Math.abs(df) > 0.002) {
        d.focus += ff * cf; d.dim += df * cf; active = true;
      } else { d.focus = d.focusTarget; d.dim = d.dimTarget; }
      colorFor(code, d.colorTarget);
      if (viewFade < 1 || d.color.r !== d.colorTarget.r || d.color.g !== d.colorTarget.g || d.color.b !== d.colorTarget.b) {
        d.color.lerp(d.colorTarget, reduceMotion ? 1 : cf);
        if (Math.abs(d.color.r - d.colorTarget.r) + Math.abs(d.color.g - d.colorTarget.g) + Math.abs(d.color.b - d.colorTarget.b) < 0.001) d.color.copy(d.colorTarget);
        else active = true;
      }
      d.topMat.color.copy(d.color);
      d.wallMat.color.copy(d.color).multiplyScalar(0.62);
      d.topMat.emissive.copy(d.color).multiplyScalar(look.glow * d.focus);
      d.wallMat.emissive.copy(d.color).multiplyScalar(0.3 * Math.min(1, d.lift / 6));
      if (d.outline) {
        const target = d.focus;
        d.outline.core.material.opacity = 0.95 * target;
        d.outline.halo.material.opacity = 0.32 * target * (code === hovered ? 1 : 0.7);
        if (d.reveal < 1) { d.reveal = Math.min(1, d.reveal + rt / 0.5); active = true; }
        const rv = reduceMotion ? 1 : ease.out(d.reveal);
        d.outline.core.material.dashSize = rv;
        d.outline.halo.material.dashSize = rv;
        const vis = target > 0.01;
        d.outline.core.visible = vis;
        d.outline.halo.visible = vis;
      }
    }
    // state outline fades in
    if (stateLine && stateFade < 1) {
      stateFade = Math.min(1, stateFade + rt / 0.45);
      stateCore.opacity = 0.95 * ease.out(stateFade);
      stateGlow.opacity = 0.3 * ease.out(stateFade);
      active = true;
    }
    // county ping
    if (ping && pingT < 1) {
      pingT = Math.min(1, pingT + rt / 1.6);
      pingMat.opacity = 1 - ease.out(pingT);
      pingMat.linewidth = 2 + 10 * ease.out(pingT);
      active = true;
    }
    // divisions overlay
    if (overlay.visible) {
      viewFade = Math.min(1, viewFade + rt / 1.4);
      for (const a of arcs) {
        const local = Math.max(0, Math.min(1, (viewFade * 1400 - a.delay * 0.6) / 700));
        a.mat.dashSize = ease.out(local);
        a.mat.gapSize = 2;
      }
      const pulse = (now / 1000) % 2.2 / 2.2;
      for (const p of Object.values(plants)) {
        const s = 1 + pulse * 2.4;
        p.ring.scale.set(s, s, s);
        p.ring.material.opacity = 0.9 * (1 - pulse);
      }
      active = true;
    }
    // intro: heat front sweeps west to east, plates rise behind it
    if (introState) {
      // the first frames compile shaders and can take far longer than a normal frame:
      // hold the sweep until they are on screen so a slow load doesn't eat the animation
      if (introState.warm > 0) {
        introState.warm -= 1;
        if (introState.warm === 0) introState.onStart?.();
      } else introState.t += rt * 1000;
      const k = Math.min(1, introState.t / introState.ms);
      const p = ease.sine(k);
      U.uFront.value = -CX - SWEEP_PAD + (MAP_W + 2 * SWEEP_PAD) * p;
      U.uHeat.value = k < 0.9 ? 1 : (1 - k) / 0.1;
      for (const code of CODES) {
        const d = D[code];
        const passedAt = (T[code].anchor[0] + SWEEP_PAD) / (MAP_W + 2 * SWEEP_PAD);
        const local = Math.max(0, Math.min(1, (p - passedAt + 0.05) / 0.17));
        d.rise = 0.12 + 0.88 * ease.out(local);
      }
      if (k >= 1) {
        introState = null;
        U.uFront.value = 1e5;
        U.uHeat.value = 0;
        for (const code of CODES) D[code].rise = 1;
        opts.onIntroEnd?.();
      }
      active = true;
    }
    if (active || dirty) {
      applyCamera();
      renderer.render(scene, camera);
      dirty = false;
      for (const fn of frameListeners) fn();
    }
    requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- sizing
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    W = Math.max(1, r.width);
    Hh = Math.max(1, r.height);
    renderer.setSize(W, Hh, false);
    camera.aspect = W / Hh;
    camera.updateProjectionMatrix();
    const before = fitDist;
    // pitch depends on zoom relative to the fit, so settle the fit in two passes
    fitDist = computeFit().dist;
    const fit = computeFit();
    fitDist = fit.dist;
    return { fit, before };
  }
  let finePointerHover = false;
  let pointerOver = false;

  // ---------------------------------------------------------------- public api
  const api = {
    MAP_W, MAP_H,
    slabHeight: H,
    camera,
    get state() { return { ...cam }; },
    get relZoom() { return fitDist / cam.dist; },
    get W() { return W; },
    get H() { return Hh; },
    // base: permanent chrome; extra: an open panel (added on top of base)
    setInsets(base, extra = {}) {
      Object.assign(baseInsets, base);
      for (const k of ['top', 'right', 'bottom', 'left']) insets[k] = baseInsets[k] + (extra[k] || 0);
    },
    setPointerSheen(on) { finePointerHover = on; dirty = true; },
    onFrame(fn) { frameListeners.push(fn); },
    onCamera(fn) { cameraListeners.push(fn); },
    resize() {
      const { fit } = resize();
      dirty = true;
      return fit;
    },
    fitAll(ms = 900) { flyTo({ ...computeWithInsets([[0, 0], [MAP_W, MAP_H]], { maxRel: 0, pad: 0.01 }), azim: 0, tilt: 0 }, ms); },
    jumpToFit() { Object.assign(cam, computeFit(), { azim: 0, tilt: 0 }); dirty = true; emitCamera(); },
    flyToBounds(bounds, o = {}) { flyTo({ ...computeWithInsets(bounds, o), azim: cam.azim * 0.5 }, o.ms ?? 950); },
    flyToPoint(x, y, rel = 6, ms = 800) {
      const c = computeWithInsets([[x - 6, y - 6], [x + 6, y + 6]], { maxRel: rel, pad: 0.02 });
      c.dist = Math.max(c.dist, fitDist / rel);
      flyTo(c, ms);
    },
    zoomBy(f) { flyTo({ dist: clampDist(cam.dist / f) }, 380); },
    setHover(code) { if (hovered !== code) { hovered = code; refreshTargets(); } },
    setSelected(code) { if (selected !== code) { selected = code; refreshTargets(); } },
    setHighlighted(codes) { highlighted = new Set(codes || []); refreshTargets(); },
    showCounty,
    pingCounty,
    showState,
    look,
    // re-apply look values changed at runtime
    applyLook() {
      renderer.toneMappingExposure = look.exposure;
      scene.environmentIntensity = look.env;
      hemi.intensity = look.hemi;
      key.intensity = look.key;
      rim.intensity = look.rim;
      for (const code of CODES) Object.assign(D[code].topMat, { roughness: look.rough, metalness: look.metal, clearcoat: look.coat, clearcoatRoughness: look.coatRough });
      dirty = true;
    },
    setView(v) {
      view = v;
      overlay.visible = v === 'divisions';
      viewFade = 0;
      for (const a of arcs) a.mat.dashSize = 0;
      for (const code of CODES) recolorOutline(code);
      dirty = true;
    },
    plantScreen(div) {
      const p = plants[div];
      return toScreen(p.x - CX, H + 6, p.y - CY);
    },
    // screen position of a point on a district's top surface (follows its lift)
    project(x, y, code) {
      const d = code ? D[code] : null;
      const h = d ? H * d.rise + d.lift : H;
      const [sx, sy, z] = toScreen(x - CX, h + 0.2, y - CY);
      return [sx, sy, z];
    },
    // pixels per map unit near a point, for sizing labels
    scaleAt(x, y) {
      const a = toScreen(x - CX, H, y - CY);
      const b = toScreen(x - CX + 10, H, y - CY);
      return Math.hypot(b[0] - a[0], b[1] - a[1]) / 10;
    },
    intro(ms = 2600, onStart) {
      if (reduceMotion) { onStart?.(); return; }
      introState = { t: 0, ms, warm: 3, onStart };
      U.uFront.value = -CX - SWEEP_PAD;
      U.uHeat.value = 1;
      for (const code of CODES) D[code].rise = 0.12;
      dirty = true;
    },
    get introRunning() { return !!introState; },
    // ms after the sweep starts at which the heat front crosses map x
    introPassTime(x, ms = 2600) {
      const p = Math.max(0, Math.min(1, (x + SWEEP_PAD) / (MAP_W + 2 * SWEEP_PAD)));
      return (Math.acos(1 - 2 * p) / Math.PI) * ms;
    },
    invalidate() { dirty = true; },
  };
  function computeWithInsets(bounds, o) { return frame(bounds, o); }

  resize();
  Object.assign(cam, computeFit());
  applyCamera();
  requestAnimationFrame(step);
  return api;
}
