'use strict';
/**
 * Compare Tesseract.js 5.1.1 LSTM preprocess modes and page-segmentation modes
 * on synthesized small, low-contrast Coachella Valley scanner screens.
 *
 *   node tests/bench-ocr.js                 # full grid
 *   node tests/bench-ocr.js typical flat3 6 # one image, one mode, one PSM
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { PNG } = require('pngjs');
const { createWorker } = require('tesseract.js');
const P = require('../photo-stops.js');

const MODES = (process.env.OCR_MODES || 'raw,gs,clean,cleanFlat,flat3,otsu,sauvola').split(',');
const PSMS = (process.env.OCR_PSMS || '6,4').split(',');
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-screens-'));
const py = spawnSync('python3', [path.join(__dirname, 'make_screens.py'), outDir], { encoding: 'utf8' });
if (py.status !== 0) {
  console.error(py.stderr || py.stdout);
  process.exit(1);
}
let manifest = JSON.parse(py.stdout);
const onlyImg = process.argv[2];
const onlyMode = process.argv[3];
const onlyPsm = process.argv[4];
if (onlyImg) manifest = manifest.filter(m => m.name === onlyImg);
const modes = onlyMode ? [onlyMode] : MODES;
const psms = onlyPsm ? [onlyPsm] : PSMS;

function norm(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}
function score(parsed, expect) {
  const used = new Set();
  let hit = 0;
  expect.forEach(e => {
    const i = parsed.findIndex((p, idx) => !used.has(idx)
      && norm(p.name) === norm(e.name)
      && norm(p.addr) === norm(e.addr)
      && norm(p.city) === norm(e.city)
      && String(p.zip) === String(e.zip)
      && (!e.notes || norm(p.notes).includes(norm(e.notes))));
    if (i >= 0) { used.add(i); hit++; }
  });
  return { hit, n: expect.length, extra: Math.max(0, parsed.length - hit) };
}

function preprocessToFile(src, mode, dest) {
  const png = PNG.sync.read(fs.readFileSync(src));
  const prep = P.preprocessRGBA(png.data, png.width, png.height, { mode });
  const out = new PNG({ width: prep.w, height: prep.h });
  out.data = Buffer.from(prep.data);
  fs.writeFileSync(dest, PNG.sync.write(out));
  return dest;
}

async function makeWorker() {
  return createWorker('eng', 1, {
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int',
    cachePath: path.join(os.tmpdir(), 'rcc-tess'),
    gzip: true
  });
}

async function main() {
  const jobs = [];
  manifest.forEach(screen => {
    modes.forEach(mode => {
      psms.forEach(psm => jobs.push({ screen, mode, psm }));
    });
  });
  console.error('screens in ' + outDir);
  console.error(jobs.length + ' jobs');
  const t0 = Date.now();
  const worker = await makeWorker();
  console.error('worker ready in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  const rows = [];
  for (const job of jobs) {
    const dest = path.join(outDir, job.screen.name + '-' + job.mode + '.png');
    if (!fs.existsSync(dest)) preprocessToFile(job.screen.file, job.mode, dest);
    await worker.setParameters({
      tessedit_pageseg_mode: job.psm,
      user_defined_dpi: '300',
      preserve_interword_spaces: '1'
    });
    const started = Date.now();
    const res = await worker.recognize(dest, {}, { text: true });
    const text = (res && res.data && res.data.text) || '';
    const parsed = P.parsePhotoStops(text);
    const sc = score(parsed, job.screen.expect);
    const row = {
      image: job.screen.name,
      mode: job.mode,
      psm: job.psm,
      hit: sc.hit,
      n: sc.n,
      extra: sc.extra,
      ms: Date.now() - started,
      confidence: res && res.data ? Math.round(res.data.confidence || 0) : 0
    };
    rows.push(row);
    console.error(job.screen.name + ' ' + job.mode + ' psm' + job.psm + ' ' + sc.hit + '/' + sc.n + ' extra ' + sc.extra + ' ' + row.ms + 'ms');
    if (onlyImg) console.error(text);
  }
  await worker.terminate();
  const totals = {};
  rows.forEach(r => {
    const k = r.mode + '/psm' + r.psm;
    const t = totals[k] || (totals[k] = { hit: 0, n: 0, extra: 0, ms: 0 });
    t.hit += r.hit; t.n += r.n; t.extra += r.extra; t.ms += r.ms;
  });
  const ranked = Object.entries(totals).map(([k, t]) => ({ k, ...t, recall: t.hit / t.n })).sort((a, b) => b.recall - a.recall || a.extra - b.extra || a.ms - b.ms);
  console.log(JSON.stringify({ ranked, rows }, null, 2));
}

main().catch(err => { console.error(err); process.exit(1); });
