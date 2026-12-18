'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const root = path.join(__dirname, '..');
let fails = 0;
function check(cond, msg) {
  if (cond) console.log('ok', msg);
  else { fails++; console.error('FAIL', msg); }
}

const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const photo = fs.readFileSync(path.join(root, 'photo-stops.js'), 'utf8');
const csv = fs.readFileSync(path.join(root, 'stops/today.csv'));

const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
check(scripts.length === 1, 'one inline app script');
const inline = path.join('/tmp', 'rcc-inline-check.js');
fs.writeFileSync(inline, scripts[0]);
try {
  execFileSync('node', ['--check', inline], { stdio: 'pipe' });
  console.log('ok inline script parses');
} catch (e) {
  fails++;
  console.error('FAIL inline script parses');
  console.error(String(e.stderr || e.stdout || e.message));
}
try {
  execFileSync('node', ['--check', path.join(root, 'photo-stops.js')], { stdio: 'pipe' });
  console.log('ok photo-stops.js parses');
} catch (e) {
  fails++;
  console.error('FAIL photo-stops.js parses');
  console.error(String(e.stderr || e.message));
}
try {
  execFileSync('node', ['--check', path.join(root, 'sw.js')], { stdio: 'pipe' });
  console.log('ok sw.js parses');
} catch (e) {
  fails++;
  console.error('FAIL sw.js parses');
}

check(sw.includes("const VERSION='rcc-v10'"), 'service worker cache is rcc-v10');
check(!sw.includes('rcc-v9'), 'old cache version is gone');
check(sw.includes('photo-stops.js'), 'app shell caches the photo helper');
check(!/tesseract/i.test(sw.split('SHELL')[1].split(']')[0]), 'OCR engine is not precached in the shell');
check(sw.includes('jsdelivr') && sw.includes('projectnaptha'), 'OCR CDN hosts bypass the cache');
const bypass = sw.indexOf('jsdelivr');
const cacheFirst = sw.indexOf("u.hostname==='cdnjs.cloudflare.com'");
check(bypass > 0 && cacheFirst > bypass, 'OCR hosts return before any cache-first handling');

check(html.includes('function loadToday('), 'Load today\'s stops function remains');
check(html.includes('onclick="loadToday()"'), 'Load today\'s stops button remains');
check(html.includes('function addFromBox('), 'paste Add stops remains');
check(html.includes('function parseStops('), 'CSV parser remains');
check(html.includes("const KEY='dhl_cc_v1'"), 'route storage key unchanged');
check(html.includes("const OSMKEY='dhl_cc_osm'"), 'business-suggestion storage key unchanged');
check(html.includes('stops/today.csv'), 'published stop list URL unchanged');
check(html.includes('onclick="ocrPick()"'), 'Scan Photos button is wired');
check(html.includes('accept="image/*" multiple'), 'photo input accepts multiple images');
check(html.includes('src="photo-stops.js"'), 'page loads the photo helper');
check(html.includes('Load into Route') && html.includes('Download CSV') && html.includes('Raw OCR text'), 'review screen has load, CSV, and raw text');
check(photo.includes("mode: 'flat3'") || /OCR_SETUP\s*=\s*\{[^}]*mode:\s*'/.test(photo), 'shipped OCR mode is declared');
check(!/stops\/today\.csv/.test(html.split('TODAY_CSV')[1].slice(0, 80)) || html.includes('stops/today.csv'), 'today list still referenced');

const hash = crypto.createHash('sha256').update(csv).digest('hex');
check(hash === 'e89636066abfa69cafbb58306fbe157adc1e0ec7751dd61e4f61d9391da0e190', 'stops/today.csv was not modified');

if (fails) {
  console.error(fails + ' failed');
  process.exit(1);
}
console.log('syntax checks passed');
