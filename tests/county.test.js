'use strict';
const assert = require('assert');
const C = require('../county-geo.js');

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
function ok(cond, msg) {
  if (cond) console.log('ok', msg);
  else { fails++; console.error('FAIL', msg); }
}

eq(C.parseStop({ addr: '71-387 Highway 111', city: 'Rancho Mirage', zip: '92270' }).house, 71387, 'hyphenated house numbers are joined');
eq(C.parseStop({ addr: '75138 Kiowa Drive', city: 'Indian Wells', zip: '92210' }).core, 'KIOWA', 'street core drops the suffix');
eq(C.extractUnit({ addr: '35900 Bob Hope Drive', notes: 'Suite 110' }), '110', 'suite in notes is read as the unit');
ok(C.CNTY.indexOf('services5.arcgis.com/TiBPJbi9Tj52qsV8') >= 0, 'NG911 FeatureServer URL is the working public endpoint');
ok(C.queryUrl(C.parseStop({ addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270' })).indexOf('111') >= 0, 'Highway 111 query looks for the county 111 street name');

async function lookup(stop) {
  const parsed = C.parseStop(stop);
  if (!parsed) return null;
  const r = await fetch(C.queryUrl(parsed));
  if (!r.ok) throw new Error('county http ' + r.status);
  const j = await r.json();
  return C.pickCountyMatch(stop, j.features || []);
}

(async () => {
  const kiowa = await lookup({ addr: '75138 Kiowa Drive', city: 'Indian Wells', zip: '92210' });
  ok(kiowa && isFinite(kiowa.lat) && isFinite(kiowa.lng), '75138 Kiowa Drive, Indian Wells 92210 returns a county point');
  ok(kiowa && Math.abs(kiowa.lat - 33.7171) < 0.01 && Math.abs(kiowa.lng + 116.3551) < 0.01, 'Kiowa pin is the Indian Wells rooftop, not a guessed coordinate');

  const hwy = await lookup({ addr: '71-387 Highway 111', city: 'Rancho Mirage', zip: '92270' });
  ok(hwy && isFinite(hwy.lat) && isFinite(hwy.lng), '71-387 Highway 111, Rancho Mirage 92270 returns a county point');
  ok(hwy && /Highway 111/i.test(hwy.m), 'Highway 111 match is labeled from the county record');

  const suite = await lookup({ addr: '35900 Bob Hope Drive', city: 'Rancho Mirage', zip: '92270', notes: 'Suite 110' });
  ok(suite && isFinite(suite.lat) && isFinite(suite.lng), '35900 Bob Hope Drive Suite 110 returns a county point');
  ok(suite && Math.abs(suite.lat - 33.78974) < 0.001 && Math.abs(suite.lng + 116.40536) < 0.001, 'Suite 110 uses the county unit 110 point');

  const mismatch = await lookup({ addr: '901 N. Palm Canyon Dr', city: 'Rancho Mirage', zip: '92270' });
  eq(mismatch, null, '901 N Palm Canyon Dr in Rancho Mirage is rejected, not pinned to Palm Springs');

  const missing = await lookup({ addr: '75800 Via Livorno', city: 'Indian Wells', zip: '92210' });
  eq(missing, null, 'a house the county does not list stays unpinned');

  if (fails) {
    console.error(fails + ' failed');
    process.exit(1);
  }
  console.log('county tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
