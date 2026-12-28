'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const P = require('../photo-stops.js');

let fails = 0;
function eq(actual, expected, msg) {
  try {
    assert.deepStrictEqual(actual, expected);
    console.log('ok', msg);
  } catch (e) {
    fails++;
    console.error('FAIL', msg);
    console.error('  actual  ', JSON.stringify(actual));
    console.error('  expected', JSON.stringify(expected));
  }
}

const payload = {
  candidates: [{
    content: {
      parts: [{
        text: JSON.stringify({
          stops: [
            { name: 'KIM DELSING', address: '75145Kavenishway', city: 'Indianwells', zip: '92210-1234', notes: '' },
            { name: 'INDIGO EUROPEAN MOTORCARS LLC', address: '71-387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '' },
            { name: 'LEE & BYEOUN, DDS, INC.', address: '35900 Bob Hope Drive, Suite 110', city: 'Rancho Mirage', zip: '92270', notes: '' },
            { name: 'SOMEONE', address: 'Woburn Court 72-230', city: 'Thousand Palms', zip: '92276', notes: 'Gate Code 4379+ENTER' }
          ]
        })
      }]
    }
  }]
};

const parsed = P.parseGeminiPayload(payload);
eq(parsed.map(s => ({ name: s.name, addr: s.addr, city: s.city, zip: s.zip, notes: s.notes })), [
  { name: 'KIM DELSING', addr: '75145 Kavenish Way', city: 'Indian Wells', zip: '92210', notes: '' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '' },
  { name: 'LEE & BYEOUN, DDS, INC.', addr: '35900 Bob Hope Dr', city: 'Rancho Mirage', zip: '92270', notes: 'Suite 110' },
  { name: 'SOMEONE', addr: '72230 Woburn Ct', city: 'Thousand Palms', zip: '92276', notes: 'Gate Code 4379+ENTER' }
], 'Gemini JSON is parsed and valley OCR quirks are normalized');

eq(P.parseGeminiPayload('```json\n{"stops":[{"name":"ANN","address":"10 Main St","city":"","zip":"","notes":""}]}\n```')[0].city, '', 'missing city stays empty');
eq(P.normalizeGeminiStop({ name: 'X', address: '', city: '', zip: '92260-4332', notes: '' }).zip, '92260', 'ZIP+4 becomes 5 digits');
eq(P.normalizeGeminiStop({ name: 'X', address: '', city: '', zip: '', notes: '' }).addr, '', 'blank address is not invented');

const overlap = P.dedupePhotoStops([
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '' },
  { name: 'ASTON MARTIN RANCHO MIRAGE', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '' },
  { name: 'Attn: Pichit', addr: '42980 Wisconsin Ave', city: 'Palm Desert', zip: '92211', notes: '' },
  { name: 'Attn: Niliya', addr: '42980 Wisconsin Ave', city: 'Palm Desert', zip: '92211', notes: '' }
]);
eq(overlap.merged, 1, 'exact name+address+zip overlaps across photos are merged');
eq(overlap.stops.map(s => s.name), [
  'INDIGO EUROPEAN MOTORCARS LLC',
  'ASTON MARTIN RANCHO MIRAGE',
  'Attn: Pichit',
  'Attn: Niliya'
], 'distinct recipients at the same address stay separate');
eq(overlap.stops[0].flags.indexOf('Duplicate address') >= 0, true, 'same-address different names stay flagged for review');
eq(overlap.multiPkg, 0, 'untracked overlaps are not counted as multi-package stops');
eq(overlap.stops[0].notes.indexOf('pkgs'), -1, 'untracked overlap does not add a package-count note');

eq(P.GEMINI_PROMPT.indexOf('{"stops":[{"name":"","address":"","city":"","zip":"","notes":"","tracking":""}]}') >= 0, true, 'Gemini prompt asks for tracking on each stop');
eq(P.GEMINI_PROMPT.indexOf('5309982705') >= 0, true, 'Gemini prompt names a sample DHL tracking number');
eq(P.normalizeGeminiStop({ name: 'X', address: '1 Main St', city: '', zip: '', notes: '', tracking: '5309-982 705' }).tracking, '5309982705', 'tracking keeps digits only');
eq(P.normalizeGeminiStop({ name: 'X', address: '1 Main St', city: '', zip: '', notes: '' }).tracking, '', 'missing tracking stays empty');
eq(P.parseGeminiPayload({ stops: [{ name: 'ANN', address: '10 Main St', city: 'Indio', zip: '92201', notes: '', tracking: '2582014256' }] })[0].tracking, '2582014256', 'parsed Gemini stops keep the tracking number');

const csvOut = P.stopsToCsv([{ name: 'ANN', addr: '10 Main St', city: 'Indio', zip: '92201', notes: '2 pkgs', tracking: '2582014256' }]);
eq(csvOut.split('\n')[0], 'name,address,city,zip,notes,cutoff,lat,lng', 'CSV export stays 8 columns');
eq(csvOut.indexOf('tracking') < 0 && csvOut.indexOf('2582014256') < 0, true, 'CSV export does not include tracking numbers');

const sameTrack = P.dedupePhotoStops([
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '2582014256' },
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '2582014256' }
]);
eq(sameTrack.stops.length, 1, 'scrolled overlap with the same tracking number stays 1 stop');
eq(sameTrack.merged, 1, 'same-tracking overlap increments merged');
eq(sameTrack.multiPkg, 0, 'same-tracking overlap is not a multi-package stop');
eq(sameTrack.stops[0].notes, 'Suite A', 'same-tracking overlap does not add a 2 pkgs note');

const missingTrack = P.dedupePhotoStops([
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '2582014256' },
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '' }
]);
eq(missingTrack.stops.length, 1, 'scrolled overlap with missing tracking stays 1 stop');
eq(missingTrack.merged, 1, 'missing-tracking overlap increments merged');
eq(missingTrack.multiPkg, 0, 'missing-tracking overlap is not a multi-package stop');
eq(missingTrack.stops[0].notes, 'Suite A', 'missing-tracking overlap does not add a 2 pkgs note');

const lens = P.dedupePhotoStops([
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '2582014256' },
  { name: 'LENSCRAFTERS', addr: '71800 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: 'Suite A', tracking: '2582003966' }
]);
eq(lens.stops.length, 1, 'two LensCrafters packages at the same stop stay 1 stop');
eq(lens.merged, 0, 'distinct tracking numbers are combined as packages, not counted as scrolled overlaps');
eq(lens.multiPkg, 1, 'two distinct LensCrafters tracking numbers count as one multi-package stop');
eq(lens.stops[0].notes, 'Suite A · 2 pkgs', 'LensCrafters notes keep Suite A and add 2 pkgs');

const indigoPkgs = P.dedupePhotoStops([
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982705' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982706' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982707' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982706' }
]);
eq(indigoPkgs.stops.length, 1, 'three Indigo packages plus a scrolled duplicate stay 1 stop');
eq(indigoPkgs.merged, 1, 'only the repeated Indigo tracking number counts as a scrolled overlap');
eq(indigoPkgs.multiPkg, 1, 'Indigo with 3 distinct tracking numbers is one multi-package stop');
eq(indigoPkgs.stops[0].notes, '3 pkgs', 'Indigo notes show 3 pkgs, not 4 pkgs');

const alreadyNoted = P.dedupePhotoStops([
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '3 pkgs', tracking: '5309982705' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982706' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982707' }
]);
eq(alreadyNoted.stops[0].notes, '3 pkgs', 'an existing N pkgs note is not appended again');

const sharedAddr = P.dedupePhotoStops([
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982705' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982706' },
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '5309982707' },
  { name: 'ASTON MARTIN RANCHO MIRAGE', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '4411002201' },
  { name: 'ASTON MARTIN RANCHO MIRAGE', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', tracking: '4411002202' }
]);
eq(sharedAddr.stops.map(s => ({ name: s.name, notes: s.notes })), [
  { name: 'INDIGO EUROPEAN MOTORCARS LLC', notes: '3 pkgs' },
  { name: 'ASTON MARTIN RANCHO MIRAGE', notes: '2 pkgs' }
], 'Indigo and Aston Martin at the same address stay separate stops with their own pkg counts');
eq(sharedAddr.multiPkg, 2, 'both shared-address recipients count as multi-package stops');
eq(sharedAddr.stops[0].flags.indexOf('Duplicate address') >= 0, true, 'shared-address multi-package stops stay flagged for review');

eq(P.geminiRequestBody('abc', 'image/jpeg').generationConfig, { responseMimeType: 'application/json', temperature: 0 }, 'Gemini requests ask for JSON at temperature 0');
eq(P.GEMINI_MODELS[0], 'gemini-2.5-flash', 'primary Gemini model is gemini-2.5-flash');
eq(P.GEMINI_MODELS[1], 'gemini-2.0-flash', '404 fallback model is gemini-2.0-flash');
eq(P.GEMINI_MODELS[2], 'gemini-3.5-flash-lite', 'last fallback model is gemini-3.5-flash-lite');
eq(P.isGeminiModelMissing(404, 'not found'), true, '404 is treated as model-not-found');
eq(P.geminiErrorMessage(403, '{"error":{"message":"denied"}}').indexOf('rejected') >= 0, true, 'invalid key error is plain language');
eq(P.geminiErrorMessage(429, '').indexOf('rate limit') >= 0, true, 'rate-limit error is plain language');
eq(P.geminiErrorMessage(0, '').indexOf('connection') >= 0, true, 'offline error is plain language');

eq(P.isGeminiTransientError(429, ''), true, '429 is a transient Gemini error');
eq(P.isGeminiTransientError(500, ''), true, '500 is a transient Gemini error');
eq(P.isGeminiTransientError(502, ''), true, '502 is a transient Gemini error');
eq(P.isGeminiTransientError(503, ''), true, '503 is a transient Gemini error');
eq(P.isGeminiTransientError(504, ''), true, '504 is a transient Gemini error');
eq(P.isGeminiTransientError(400, 'The model is under high demand'), true, 'high demand body is transient');
eq(P.isGeminiTransientError(400, 'model overloaded'), true, 'overloaded body is transient');
eq(P.isGeminiTransientError(400, 'UNAVAILABLE'), true, 'unavailable body is transient');
eq(P.isGeminiTransientError(400, 'RESOURCE_EXHAUSTED'), true, 'resource_exhausted body is transient');
eq(P.isGeminiTransientError(400, 'try again temporarily'), true, 'temporarily body is transient');
eq(P.isGeminiTransientError(400, 'API key not valid'), false, 'a rejected key is not transient');
eq(P.isGeminiTransientError(404, 'not found'), false, 'a missing model is not a transient error');
eq(P.isGeminiTransientError(403, ''), false, '403 is not transient');
eq(P.isGeminiTransientError(0, ''), false, 'a network failure is not classified as a transient HTTP error');

function modelFromUrl(url) {
  const m = String(url).match(/models\/([^:?]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

function loadGeminiGenerate(fetchImpl, sleeps) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const start = html.indexOf('async function geminiGenerate(key,body){');
  const end = html.indexOf('async function geminiReadPhoto(file){');
  if (start < 0 || end < 0 || end <= start) throw new Error('geminiGenerate is missing');
  const m = [html.slice(start, end)];
  if (!m[0].includes('isGeminiTransientError')) throw new Error('geminiGenerate does not check transient errors');
  const sandbox = {
    window: { RCCPhoto: P },
    RCCPhoto: P,
    sleep: async (ms) => { sleeps.push(ms); },
    fetch: fetchImpl
  };
  vm.createContext(sandbox);
  vm.runInContext(m[0] + '\nthis.geminiGenerate = geminiGenerate;', sandbox);
  return sandbox.geminiGenerate;
}

(async () => {
  const sleeps = [];
  const calls = [];
  const geminiGenerate = loadGeminiGenerate(async (url) => {
    const model = modelFromUrl(url);
    calls.push(model);
    if (calls.length > 8) throw new Error('too many Gemini attempts');
    if (model === 'gemini-2.5-flash') {
      return { ok: false, status: 503, text: async () => '{"error":{"message":"The model is overloaded due to high demand. Please try again later."}}' };
    }
    return { ok: true, status: 200, text: async () => '{"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}' };
  }, sleeps);

  const out = await geminiGenerate('test-key', { contents: [] });
  eq(out.ok, true, '503 high demand on the primary model falls through to the backup model');
  eq(out.model, 'gemini-2.0-flash', 'backup model used after primary 503 high demand is gemini-2.0-flash');
  eq(calls.filter(m => m === 'gemini-2.5-flash').length, 3, 'primary model is tried once and retried twice before fallback');
  eq(calls.filter(m => m === 'gemini-2.0-flash').length, 1, 'backup model is called after the primary model stays busy');
  eq(calls.indexOf('gemini-3.5-flash-lite'), -1, 'later models are not called once a backup succeeds');
  eq(sleeps, [2000, 4000], 'transient retries wait 2000ms and then 4000ms');

  const sleeps404 = [];
  const calls404 = [];
  const gen404 = loadGeminiGenerate(async (url) => {
    const model = modelFromUrl(url);
    calls404.push(model);
    if (model === 'gemini-2.5-flash') return { ok: false, status: 404, text: async () => '{"error":{"message":"model not found"}}' };
    return { ok: true, status: 200, text: async () => '{"candidates":[]}' };
  }, sleeps404);
  const out404 = await gen404('test-key', { contents: [] });
  eq(out404.ok, true, 'a missing primary model falls through to the backup model');
  eq(out404.model, 'gemini-2.0-flash', '404 fallback still uses gemini-2.0-flash');
  eq(calls404, ['gemini-2.5-flash', 'gemini-2.0-flash'], 'a missing model is not retried before fallback');
  eq(sleeps404, [], 'a missing model does not wait before fallback');

  const calls400 = [];
  const gen400 = loadGeminiGenerate(async (url) => {
    calls400.push(modelFromUrl(url));
    return { ok: false, status: 400, text: async () => '{"error":{"message":"API key not valid"}}' };
  }, []);
  const out400 = await gen400('test-key', { contents: [] });
  eq(out400.ok, false, 'a rejected key is returned as an error');
  eq(calls400, ['gemini-2.5-flash'], 'a non-transient error does not fall through to another model');

  if (fails) {
    console.error(fails + ' failed');
    process.exit(1);
  }
  console.log('gemini tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
