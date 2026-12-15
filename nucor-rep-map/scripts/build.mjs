// Bundles the atlas into one self-contained HTML file: app code, styles, the font, map and place
// data, the badge and every rep photo are inlined, so index.html opens straight from disk with no
// network. Map and place data are deflated and base64-encoded; the page inflates them on load.
import { build, transform } from 'esbuild';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { deflateRawSync, constants } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p, enc = 'utf8') => readFileSync(join(ROOT, p), enc);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

const fontCSS = `@font-face{font-family:'Archivo';src:url(data:font/woff2;base64,${readFileSync(join(ROOT, 'fonts/Archivo.woff2')).toString('base64')}) format('woff2');font-weight:300 800;font-stretch:62% 125%;font-style:normal;font-display:block}`;

const css = (await transform(read('src/styles.css'), { loader: 'css', minify: true, target: ['chrome105', 'safari16', 'firefox110'] })).code;

const js = (await build({
  entryPoints: [join(ROOT, 'src/app.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  write: false,
  target: ['es2020'],
  legalComments: 'none',
})).outputFiles[0].text;

const pack = (file) => deflateRawSync(read(file, null), { level: 9, strategy: constants.Z_DEFAULT_STRATEGY }).toString('base64');
const mapData = pack('.build/map-data.json');
const placeData = pack('.build/places.json');

const roster = JSON.parse(read('data/reps.json'));
for (const r of roster.reps) {
  if (!r.photo) continue;
  const p = join(ROOT, 'data/photos', r.photo);
  if (!existsSync(p)) throw new Error(`missing photo ${r.photo}`);
  r.photo = `data:image/webp;base64,${readFileSync(p).toString('base64')}`;
}
delete roster.about;
const badge = `data:image/webp;base64,${readFileSync(join(ROOT, 'data/brand/nbs-badge.webp')).toString('base64')}`;

// JSON inside <script> must not contain "</" (it would close the tag early)
const safeJSON = (s) => s.replace(/<\//g, '<\\/');
const values = {
  '/*__FONTS__*/': fontCSS,
  '/*__CSS__*/': css,
  __BADGE__: badge,
  __MAP_DATA__: mapData,
  __PLACE_DATA__: placeData,
  __REP_DATA__: safeJSON(JSON.stringify(roster)),
  '/*__APP__*/': js.replace(/<\/script/gi, '<\\/script'),
};
const template = read('src/template.html');
const seen = new Set();
// one pass over the template only, so inserted content is never scanned for tokens
const html = template.replace(/\/\*__FONTS__\*\/|\/\*__CSS__\*\/|__BADGE__|__MAP_DATA__|__PLACE_DATA__|__REP_DATA__|\/\*__APP__\*\//g, (m) => { seen.add(m); return values[m]; });
for (const k of Object.keys(values)) if (!seen.has(k)) throw new Error(`template token ${k} not found`);
writeFileSync(join(ROOT, 'index.html'), html);

const photos = roster.reps.reduce((s, r) => s + (r.photo ? r.photo.length : 0), 0);
console.log(`index.html ${kb(Buffer.byteLength(html))} (js ${kb(js.length)}, css ${kb(css.length)}, font ${kb(fontCSS.length)}, map ${kb(mapData.length)}, places ${kb(placeData.length)}, photos ${kb(photos)})`);
