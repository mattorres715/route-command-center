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

function fields(stops) {
  return stops.map(s => ({ name: s.name, addr: s.addr, city: s.city, zip: s.zip, notes: s.notes, flags: s.flags }));
}

const sample = [
  'ANDREW MINNELLI',
  '5 Pinewood Cir',
  'Rancho Mirage, CA 92270',
  '',
  'MARIA ARIAS',
  'Olancha Road, 68890 Apt A',
  'Cathedral City, CA 92234',
  '',
  'JONATHAN KINDRON',
  '5300 E Waverly Dr, Apt N5101',
  'Palm Springs, CA 92264',
  '',
  'MCLAREN RANCHO MIRAGE',
  '71387 Highway 111',
  'Rancho Mirage, CA 92270',
  '',
  'RESICK LAWRENCE',
  '242 Via Padua',
  'Rancho Mirage, CA 92270-5636'
].join('\n');

eq(fields(P.parsePhotoStops(sample)), [
  { name: 'ANDREW MINNELLI', addr: '5 Pinewood Cir', city: 'Rancho Mirage', zip: '92270', notes: '', flags: [] },
  { name: 'MARIA ARIAS', addr: '68890 Olancha Rd', city: 'Cathedral City', zip: '92234', notes: 'Apt A', flags: [] },
  { name: 'JONATHAN KINDRON', addr: '5300 E Waverly Dr', city: 'Palm Springs', zip: '92264', notes: 'Apt N5101', flags: [] },
  { name: 'MCLAREN RANCHO MIRAGE', addr: '71387 Highway 111', city: 'Rancho Mirage', zip: '92270', notes: '', flags: [] },
  { name: 'RESICK LAWRENCE', addr: '242 Via Padua', city: 'Rancho Mirage', zip: '92270', notes: '', flags: [] }
], 'five real scanner blocks');

const quirks = [
  'MARIA ARIAS',
  'Olancha Road, 6889O Apt A',
  'Cathedral City, CA 92234',
  'JONATHAN KINDRON',
  '5O30 East Waverly Drive, Apt N5101',
  'Palm Spr1ngs, CA 92264',
  'RESICK LAWRENCE',
  '242 Via Padua',
  'Ranch0 Mirage, CA 9227O-5636'
].join('\n');

eq(fields(P.parsePhotoStops(quirks)), [
  { name: 'MARIA ARIAS', addr: '68890 Olancha Rd', city: 'Cathedral City', zip: '92234', notes: 'Apt A', flags: [] },
  { name: 'JONATHAN KINDRON', addr: '5030 E Waverly Dr', city: 'Palm Springs', zip: '92264', notes: 'Apt N5101', flags: [] },
  { name: 'RESICK LAWRENCE', addr: '242 Via Padua', city: 'Rancho Mirage', zip: '92270', notes: '', flags: [] }
], 'O/0, flipped street, ZIP+4, city OCR');

const dups = [
  'JEFFREY BRADLEY',
  '68 Dartmouth Drive',
  'Rancho Mirage, CA 92270',
  'STEVEN LAKE',
  '68 Dartmouth Drive',
  'Rancho Mirage, CA 92270'
].join('\n');
const dupStops = P.parsePhotoStops(dups);
eq(dupStops.length, 2, 'duplicate addresses stay separate rows');
eq(dupStops[0].addr, '68 Dartmouth Dr', 'drive abbreviated');
eq(dupStops[0].name, 'JEFFREY BRADLEY', 'first recipient kept');
eq(dupStops[1].name, 'STEVEN LAKE', 'second recipient kept');
eq(dupStops[0].flags.indexOf('Duplicate address') >= 0, true, 'first row flagged duplicate');
eq(dupStops[1].flags.indexOf('Duplicate address') >= 0, true, 'second row flagged duplicate');

const incomplete = [
  'ANDREW MINNELLI',
  'Pinewood Cir',
  'Rancho Mirage, CA 92270',
  'SOMEONE',
  '12 Mystery Rd',
  'Bermuda Dunes, CA 92203',
  'HOLD FOR PICKUP'
].join('\n');
const inc = P.parsePhotoStops(incomplete);
eq(inc[0].addr, 'Pinewood Cir', 'street kept without a house number');
eq(inc[0].flags.indexOf('Missing house number') >= 0, true, 'missing house number flagged');
eq(inc[1].city, 'Bermuda Dunes', 'unknown city text kept, not replaced');
eq(inc[1].flags.indexOf('Unknown city') >= 0, true, 'unknown city flagged');
eq(inc[1].zip, '92203', 'zip kept even when city is unknown');
eq(inc[2].unparsed, true, 'leftover line kept for review');
eq(inc[2].flags.indexOf('Unparsed line') >= 0, true, 'unparsed line flagged');

const notes = [
  'ANDREW MINNELLI',
  '5 Pinewood Cir',
  'side gate',
  'Rancho Mirage, CA 92270'
].join('\n');
eq(P.parsePhotoStops(notes)[0].notes, 'side gate', 'line under the address becomes notes');

const mismatch = P.parsePhotoStops('ANN EXAMPLE\n10 Main St\nRancho Mirage, CA 92234');
eq(mismatch[0].flags.indexOf("City and ZIP don't match") >= 0, true, 'known city with another city ZIP is flagged');
eq(mismatch[0].city, 'Rancho Mirage', 'mismatch does not rewrite the city');
eq(mismatch[0].zip, '92234', 'mismatch does not rewrite the zip');

const marked = [
  '--- photo: screen.jpg ---',
  'ANDREW MINNELLI',
  '5 Pinewood Cir',
  'Rancho Mirage, CA 92270',
  '--- photo: two.jpg ---',
  'JEFFREY BRADLEY',
  '68 Dartmouth Drive',
  'Rancho Mirage, CA 92270'
].join('\n');
const markedStops = P.parsePhotoStops(marked);
eq(markedStops.map(s => s.name), ['ANDREW MINNELLI', 'JEFFREY BRADLEY'], 'photo markers are not part of a name');

const spaced = P.parsePhotoStops('RESICK LAWRENCE\n242 Via Padua\nRancho Mirage, CA 9 2 2 7 0');
eq(spaced[0].zip, '92270', 'spaced ZIP after CA is joined');

const splitZip = P.parsePhotoStops('ANDREW MINNELLI\n5 Pinewood Cir\nRancho Mirage, CA\n92270');
eq(splitZip[0].zip, '92270', 'ZIP on the next line is joined to the city');
eq(splitZip[0].addr, '5 Pinewood Cir', 'street stays the address when the ZIP was split');

const csv = P.stopsToCsv([
  { name: 'MARIA ARIAS', addr: '68890 Olancha Rd', city: 'Cathedral City', zip: '92234-0000', notes: 'Apt A, gate', cutoff: '17:00', lat: '33.1', lng: '-116.2' }
]);
eq(csv.split('\n')[0], 'name,address,city,zip,notes,cutoff,lat,lng', 'CSV header matches the route format');
eq(csv.split('\n')[1], '"MARIA ARIAS","68890 Olancha Rd","Cathedral City","92234","Apt A, gate","","",""', 'CSV drops cutoff and coordinates and keeps a 5-digit ZIP');

const norm = P.normalizeAddress('71387 Hwy 111');
eq(norm.addr, '71387 Highway 111', 'Hwy becomes Highway so the existing geocoder can read it');

const suite = P.parsePhotoStops('ACME DENTAL\n120 Main St, Suite 4\nPalm Desert, CA 92260');
eq(suite[0].addr, '120 Main St', 'suite stripped from the street');
eq(suite[0].notes, 'Suite 4', 'suite kept in notes');
eq(suite[0].flags.length, 0, 'clean palm desert stop is not flagged');

// Editing a row recomputes flags and still does not invent a city.
const edited = [{ name: 'ANN', addr: '10 Main St', city: '', zip: '92270', notes: '', cutoff: '', unparsed: true }];
P.applyFlags(edited);
eq(edited[0].flags.indexOf('Missing city') >= 0, true, 'blank city stays blank');
eq(edited[0].city, '', 'applyFlags does not fill a city from the ZIP');

if (fails) {
  console.error(fails + ' failed');
  process.exit(1);
}
console.log('parser tests passed');
