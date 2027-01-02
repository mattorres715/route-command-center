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
  execFileSync('node', ['--check', path.join(root, 'county-geo.js')], { stdio: 'pipe' });
  console.log('ok county-geo.js parses');
} catch (e) {
  fails++;
  console.error('FAIL county-geo.js parses');
  console.error(String(e.stderr || e.message));
}
try {
  execFileSync('node', ['--check', path.join(root, 'sw.js')], { stdio: 'pipe' });
  console.log('ok sw.js parses');
} catch (e) {
  fails++;
  console.error('FAIL sw.js parses');
}

check(sw.includes("const VERSION='rcc-v14'"), 'service worker cache is rcc-v14');
check(!sw.includes('rcc-v13'), 'old cache version is gone');
check(sw.includes("'photo-stops.js?v=14'"), 'app shell caches the versioned photo helper');
check(sw.includes("'county-geo.js?v=14'"), 'app shell caches the versioned county helper');
check(sw.includes('generativelanguage.googleapis.com') && sw.includes('services5.arcgis.com'), 'Gemini and NG911 hosts bypass the cache');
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
check(html.includes('src="photo-stops.js?v=14"'), 'page loads photo-stops.js?v=14');
check(html.includes('src="county-geo.js?v=14"'), 'page loads county-geo.js?v=14');
check(html.includes('data-m="cutoff"') && html.includes('Closing times'), 'Closing times mode button is present');
check(html.includes('cutoff:{n:"Closing times"'), 'Closing times mode is declared');
check(html.includes('useCutoff:false,use74:false'), 'Fastest mode ignores closing times and the Hwy 74 rule');
check(html.includes('function modeKey(){return MODES[S.mode]?S.mode:"fast"}'), 'unknown stored mode falls back to Fastest');
check(html.includes('deduped.multiPkg') && html.includes('Multi-package stops combined with pkg counts in Notes'), 'review lead notes multi-package stops');
check(html.includes('id="ocrRetry"') && html.includes('Retry failed') && html.includes('ocrRetryFailed'), 'Photo to Stops modal has a Retry failed button');
check(html.includes('#ocrRetry[hidden]{display:none}'), 'Retry failed stays hidden when the hidden attribute is set');
check(html.includes('isGeminiTransientError'), 'Gemini calls retry transient errors');
check(html.includes('Refresh the app once'), 'key test tells the user to refresh once when photo tools are stale');
check(!html.includes('Could not reach Google to test the key.'), 'key test no longer masks unexpected errors as a reachability failure');
check(photo.includes('function isGeminiTransientError'), 'photo helper classifies transient Gemini errors');
check(html.includes('Load into Route') && html.includes('Download CSV') && html.includes('Raw OCR text'), 'review screen has load, CSV, and raw text');
check(html.includes('dhl_cc_gemini_key'), 'Gemini key uses its own storage slot');
check(html.includes('AI Photo Scanner (Gemini)'), 'Tools has the Gemini key card');
check(html.includes('https://aistudio.google.com/apikey'), 'Tools links to Google AI Studio');
check(html.includes('Use offline OCR anyway'), 'offline OCR remains available without a key');
check(html.includes('.ocrbanner[hidden]{display:none}'), 'hidden Gemini banner stays hidden');
check(html.includes("./stops/today.csv"), 'Load today\'s stops can fall back to the same-origin file');
const county = fs.readFileSync(path.join(root, 'county-geo.js'), 'utf8');
check(county.includes('services5.arcgis.com/TiBPJbi9Tj52qsV8'), 'county lookup uses the NG911 FeatureServer');
check(html.includes('RCCCounty.queryUrl'), 'page queries the county helper');
check(!html.includes('gis.countyofriverside.us'), 'broken county GIS host is gone');
check(!/AIza[0-9A-Za-z_-]{20,}/.test(html + photo + sw), 'no API key is committed');
check(photo.includes('gemini-2.5-flash') && photo.includes('gemini-2.0-flash'), 'Gemini models and fallback are declared');
check(photo.includes("mode: 'flat3'") || /OCR_SETUP\s*=\s*\{[^}]*mode:\s*'/.test(photo), 'shipped OCR mode is declared');
check(!/stops\/today\.csv/.test(html.split('TODAY_CSV')[1].slice(0, 80)) || html.includes('stops/today.csv'), 'today list still referenced');

const hash = crypto.createHash('sha256').update(csv).digest('hex');
check(hash === '69aa715a2be68af6b16b0fed08e6f2543dc1c56999799c16e6457c0bcc60072d', 'stops/today.csv was not modified');

if (fails) {
  console.error(fails + ' failed');
  process.exit(1);
}
console.log('syntax checks passed');
