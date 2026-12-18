'use strict';
/**
 * OCR accuracy on synthesized small, low-contrast Coachella Valley scanner screens.
 * Uses the same preprocess + Tesseract.js settings the phone app ships.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { PNG } = require('pngjs');
const { createWorker } = require('tesseract.js');
const P = require('../photo-stops.js');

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
  return hit;
}

(async () => {
  if (P.OCR_SETUP.mode !== 'auto' || P.OCR_SETUP.psm !== '6' || P.OCR_SETUP.engine.indexOf('tesseract.js@5.1.1') !== 0) {
    console.error('FAIL shipped OCR setup changed without updating this test', P.OCR_SETUP);
    process.exit(1);
  }
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-acc-'));
  const py = spawnSync('python3', [path.join(__dirname, 'make_screens.py'), outDir], { encoding: 'utf8' });
  if (py.status !== 0) {
    console.error(py.stderr || py.stdout);
    process.exit(1);
  }
  const manifest = JSON.parse(py.stdout);
  const worker = await createWorker('eng', 1, {
    langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int',
    cachePath: path.join(os.tmpdir(), 'rcc-tess'),
    gzip: true
  });
  await worker.setParameters({
    tessedit_pageseg_mode: P.OCR_SETUP.psm,
    user_defined_dpi: P.OCR_SETUP.dpi,
    preserve_interword_spaces: P.OCR_SETUP.preserveSpaces
  });
  let hit = 0, total = 0;
  const byName = {};
  for (const screen of manifest) {
    const png = PNG.sync.read(fs.readFileSync(screen.file));
    const prep = P.preprocessRGBA(png.data, png.width, png.height);
    const out = new PNG({ width: prep.w, height: prep.h });
    out.data = Buffer.from(prep.data);
    const dest = path.join(outDir, screen.name + '-ship.png');
    fs.writeFileSync(dest, PNG.sync.write(out));
    const res = await worker.recognize(dest, {}, { text: true });
    const parsed = P.parsePhotoStops(res.data.text || '');
    parsed.forEach(s => {
      if ('lat' in s || 'lng' in s) throw new Error('parser invented coordinates');
    });
    const h = score(parsed, screen.expect);
    byName[screen.name] = h + '/' + screen.expect.length;
    console.log(screen.name, byName[screen.name], 'conf', Math.round(res.data.confidence || 0));
    hit += h;
    total += screen.expect.length;
    if (screen.name === 'dups' && parsed.length < 2) {
      console.error('FAIL duplicate recipients were merged');
      process.exit(1);
    }
  }
  await worker.terminate();
  const expect = { typical: '5/5', glare: '2/2', dark: '3/3', quirks: '3/3', dups: '2/2' };
  let fails = 0;
  Object.keys(expect).forEach(k => {
    if (byName[k] !== expect[k]) { fails++; console.error('FAIL', k, 'got', byName[k], 'expected', expect[k]); }
    else console.log('ok', k);
  });
  const smallHit = +byName.small.split('/')[0];
  if (smallHit < 2) { fails++; console.error('FAIL small font below 2/3:', byName.small); }
  else console.log('ok small', byName.small);
  if (hit < 17) { fails++; console.error('FAIL total', hit + '/' + total); }
  else console.log('ok total', hit + '/' + total);
  if (fails) process.exit(1);
  console.log('ocr accuracy passed', hit + '/' + total, P.OCR_SETUP.engine, P.OCR_SETUP.mode, 'psm', P.OCR_SETUP.psm);
})().catch(err => { console.error(err); process.exit(1); });
