'use strict';
const assert = require('assert');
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

eq(P.geminiRequestBody('abc', 'image/jpeg').generationConfig, { responseMimeType: 'application/json', temperature: 0 }, 'Gemini requests ask for JSON at temperature 0');
eq(P.GEMINI_MODELS[0], 'gemini-2.5-flash', 'primary Gemini model is gemini-2.5-flash');
eq(P.GEMINI_MODELS[1], 'gemini-2.0-flash', '404 fallback model is gemini-2.0-flash');
eq(P.isGeminiModelMissing(404, 'not found'), true, '404 is treated as model-not-found');
eq(P.geminiErrorMessage(403, '{"error":{"message":"denied"}}').indexOf('rejected') >= 0, true, 'invalid key error is plain language');
eq(P.geminiErrorMessage(429, '').indexOf('rate limit') >= 0, true, 'rate-limit error is plain language');
eq(P.geminiErrorMessage(0, '').indexOf('connection') >= 0, true, 'offline error is plain language');

if (fails) {
  console.error(fails + ' failed');
  process.exit(1);
}
console.log('gemini tests passed');
