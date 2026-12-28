/* Photo to Stops — on-phone OCR helpers for Route Command Center.
   Pure functions (no DOM). The page loads this file; tests require it.
   Coordinates are never produced here. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RCCPhoto = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Shipped setup from tests/bench-ocr.js (Tesseract.js 5.1.1 LSTM, English best_int).
  // Even screens: grayscale, 2x–4x upscale, contrast stretch, sharpen, PSM 6, 300 DPI.
  // Uneven brightness (glare): the same upscale, then Sauvola binarization.
  // That read 17/18 stops exactly on the synthetic valley screens
  // (typical 5/5, glare 2/2, dark 3/3, ZIP/street quirks 3/3, duplicate address 2/2, small type 2/3).
  var OCR_SETUP = { mode: 'auto', psm: '6', dpi: '300', preserveSpaces: '1', engine: 'tesseract.js@5.1.1-lstm' };

  var CITIES = [
    ['desert hot springs', 'Desert Hot Springs'],
    ['thousand palms', 'Thousand Palms'],
    ['cathedral city', 'Cathedral City'],
    ['rancho mirage', 'Rancho Mirage'],
    ['palm springs', 'Palm Springs'],
    ['palm desert', 'Palm Desert'],
    ['indian wells', 'Indian Wells'],
    ['la quinta', 'La Quinta'],
    ['coachella', 'Coachella'],
    ['indio', 'Indio']
  ];

  // Real postal codes for the valley cities above (standard + PO Box). Used only
  // to flag a review row, never to fill in a city or invent an address.
  var CITY_ZIPS = {
    'Rancho Mirage': ['92270'],
    'Cathedral City': ['92234', '92235'],
    'Palm Desert': ['92211', '92255', '92260', '92261'],
    'Palm Springs': ['92262', '92263', '92264', '92292'],
    'Indian Wells': ['92210'],
    'La Quinta': ['92247', '92248', '92253'],
    'Indio': ['92201', '92202', '92203'],
    'Coachella': ['92236'],
    'Thousand Palms': ['92276'],
    'Desert Hot Springs': ['92240', '92241']
  };
  var ZIP_KNOWN = {};
  Object.keys(CITY_ZIPS).forEach(function (c) {
    CITY_ZIPS[c].forEach(function (z) { ZIP_KNOWN[z] = ZIP_KNOWN[z] || []; ZIP_KNOWN[z].push(c); });
  });

  var DIG = { O: '0', o: '0', Q: '0', I: '1', l: '1', '|': '1', S: '5', s: '5' };
  var SUF = {
    road: 'Rd', rd: 'Rd', circle: 'Cir', cir: 'Cir', drive: 'Dr', dr: 'Dr', court: 'Ct', ct: 'Ct',
    avenue: 'Ave', ave: 'Ave', av: 'Ave', lane: 'Ln', ln: 'Ln', street: 'St', st: 'St',
    boulevard: 'Blvd', blvd: 'Blvd', place: 'Pl', pl: 'Pl', terrace: 'Ter', ter: 'Ter', terr: 'Ter',
    trail: 'Trl', trl: 'Trl', parkway: 'Pkwy', pkwy: 'Pkwy', way: 'Way', highway: 'Highway', hwy: 'Highway'
  };
  var DIR = { east: 'E', west: 'W', north: 'N', south: 'S' };

  function photoNorm(s) {
    return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function fixDigits(tok) {
    var out = '', digits = 0, bad = 0, i, c;
    for (i = 0; i < tok.length; i++) {
      c = tok.charAt(i);
      if (c >= '0' && c <= '9') { out += c; digits++; }
      else if (DIG[c]) out += DIG[c];
      else bad++;
    }
    if (bad || !digits) return tok;
    return out;
  }

  function fixHouseToken(tok) {
    if (!/^[0-9OoQIl|Ss]{1,6}$/.test(tok)) return tok;
    if (!/[0-9]/.test(tok) || !/[OoQIl|Ss]/.test(tok)) return tok;
    var n = fixDigits(tok);
    return /^\d{1,6}$/.test(n) ? n : tok;
  }

  function deOCRCity(s) {
    return photoNorm(s).replace(/0/g, 'o').replace(/1/g, 'i').replace(/\|/g, 'i');
  }

  function lev(a, b) {
    var i, j, prev, cur, c;
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    prev = new Array(b.length + 1);
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      for (j = 1; j <= b.length; j++) {
        c = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + c);
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function cityAllow(key, d) {
    if (d === 0) return true;
    if (key.length <= 8) return d <= 1;
    return d <= 2;
  }

  function tighten(line) {
    var s = String(line || '').replace(/\u00A0/g, ' ');
    // Scanner photos pick up specks. Drop symbol noise, then a stray 1-letter token
    // that is not a direction after the house number or the id after Apt/Suite/Unit.
    s = s.replace(/[|:;=<>\[\]{}~^`]+/g, ' ');
    s = s.replace(/\b(CA|California)(?=\d)/gi, '$1 ');
    s = s.replace(/\.(\s+)(?=[A-Za-z])/g, ',$1');
    // "CA 9 2 2 7 0" or "CA 9227 O" -> join a zip-shaped tail.
    s = s.replace(/\b(CA|California)\b([^A-Za-z\n]{0,24})$/i, function (m, st, tail) {
      var compact = tail.replace(/[,\s]/g, '');
      var zm = compact.match(/^([0-9OoQIl|Ss]{5})(?:-?([0-9OoQIl|Ss]{4}))?$/);
      if (!zm) return m;
      return st + ' ' + zm[1] + (zm[2] ? '-' + zm[2] : '');
    });
    s = s.replace(/[ \t]+/g, ' ').trim();
    s = s.replace(/^[^A-Za-z0-9#]+/, '').replace(/[^A-Za-z0-9]+$/, '');
    var parts = s.split(/\s+/), kept = [], i, tok, prev;
    for (i = 0; i < parts.length; i++) {
      tok = parts[i].replace(/,$/, '');
      if (/^[A-Za-z]$/.test(tok)) {
        prev = (kept[kept.length - 1] || '').replace(/,$/, '');
        if (/^(apt|suite|ste|unit|#)$/i.test(prev) || (/^[ewns]$/i.test(tok) && /^\d+$/.test(prev))) kept.push(parts[i]);
        continue;
      }
      kept.push(parts[i]);
    }
    s = kept.join(' ');
    parts = s.split(/\s+/);
    if (parts.length >= 3 && /^[A-Za-z]{1,2}$/.test(parts[parts.length - 1]) && !SUF[parts[parts.length - 1].toLowerCase()] && (/^\d+$/.test(parts[parts.length - 2]) || SUF[(parts[parts.length - 2] || '').toLowerCase()])) {
      parts.pop();
      s = parts.join(' ');
    }
    var alnum = s.replace(/[^A-Za-z0-9]/g, '');
    if (alnum.length < 2) return '';
    return s;
  }

  function findZip(line) {
    var re = /(?<![A-Za-z0-9])([0-9OoQIl|Ss]{5})(?:\s*-\s*([0-9OoQIl|Ss]{4}))?(?![A-Za-z0-9])/g;
    var m, best = null;
    while ((m = re.exec(line))) {
      var z = fixDigits(m[1]);
      if (!/^\d{5}$/.test(z)) continue;
      var before = line.slice(0, m.index);
      var after = line.slice(m.index + m[0].length);
      var afterCA = /(?:\bCA\b|\bCalifornia\b|\bC\s+A\b)[,\s]*$/i.test(before);
      var atEnd = /^\s*$/.test(after);
      var atStart = /^\s*$/.test(before);
      if (atStart && !atEnd && !afterCA) continue;
      var pri = 0;
      if (afterCA) pri += 6;
      if (ZIP_KNOWN[z]) pri += 3;
      if (atEnd) pri += 2;
      if (m[2]) pri += 2;
      if (pri < 2 && !afterCA) continue;
      if (!best || pri > best.pri) best = { zip: z, index: m.index, len: m[0].length, pri: pri };
    }
    return best;
  }

  function findCityInLine(line) {
    var zip = findZip(line);
    var rest = line;
    if (zip) rest = rest.slice(0, zip.index) + ' ' + rest.slice(zip.index + zip.len);
    rest = rest.replace(/\b(california|calif)\b/ig, ' ').replace(/\bC\s*A\b/gi, ' ').replace(/[,]/g, ' ');
    var words = rest.split(/\s+/).filter(Boolean);
    var best = null;
    var n, i, phrase, normp, ci, key, label, d, before, after, score, kw;
    for (n = Math.min(3, words.length); n >= 1; n--) {
      for (i = 0; i + n <= words.length; i++) {
        phrase = words.slice(i, i + n).join(' ');
        normp = deOCRCity(phrase);
        for (ci = 0; ci < CITIES.length; ci++) {
          key = CITIES[ci][0];
          label = CITIES[ci][1];
          kw = key.split(' ').length;
          if (kw !== n) continue;
          d = lev(normp, key);
          if (!cityAllow(key, d)) continue;
          before = words.slice(0, i).join(' ');
          after = words.slice(i + n).join(' ');
          if (d > 0 && before.split(/\s+/).filter(Boolean).length > 8) continue;
          score = d * 10 + (after ? 3 : 0);
          if (!best || score < best.score) best = { city: label, before: before, after: after, d: d, score: score };
        }
      }
    }
    return best;
  }

  function prettyPlace(s) {
    var t = s.replace(/\s+/g, ' ').trim();
    if (/[a-z]/.test(t)) return t;
    return t.toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); });
  }

  function genericCityLine(line) {
    var zip = findZip(line);
    var hasCA = /\b(CA|California|C\s+A)\b/i.test(line);
    if (!zip && !hasCA) return null;
    var rest = line;
    if (zip) rest = rest.slice(0, zip.index) + ' ' + rest.slice(zip.index + zip.len);
    rest = rest.replace(/\b(california|calif)\b/ig, ' ').replace(/\bC\s*A\b/gi, ' ').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!rest || /\d/.test(rest) || rest.split(/\s+/).length > 4) return null;
    if (!/^[A-Za-z][A-Za-z .'-]+$/.test(rest)) return null;
    return { city: prettyPlace(rest), zip: zip ? zip.zip : '', before: '' };
  }

  function classifyLine(line) {
    var known = findCityInLine(line);
    var zipInfo = findZip(line);
    var hasCA = /\b(CA|California|C\s+A)\b/i.test(line);
    if (known && (zipInfo || hasCA || (!known.before && !known.after && known.d <= 1))) {
      var before = known.before;
      if (known.after && !/^(ca|california)$/i.test(known.after)) before = (before + ' ' + known.after).trim();
      return { city: known.city, zip: zipInfo ? zipInfo.zip : '', before: before };
    }
    return genericCityLine(line);
  }

  function streetish(s) {
    return /\b(road|rd|street|st|drive|dr|avenue|ave|lane|ln|circle|cir|court|ct|way|trail|trl|boulevard|blvd|place|pl|highway|hwy|via|camino|avenida)\b/i.test(s);
  }

  function looksLikeAddr(ln) {
    if (/^\s*\d/.test(ln)) return true;
    if (/,\s*[0-9OoQIl|Ss]{1,6}\b/.test(ln) && streetish(ln)) return true;
    if (/\d/.test(ln) && streetish(ln)) return true;
    return false;
  }

  function looksLikeStreet(ln) {
    return streetish(ln) && !/^\s*\d/.test(ln) && ln.split(/\s+/).length <= 6 && !/\d{5}/.test(ln);
  }

  function canonUnit(k, id) {
    var x = String(k || '').toLowerCase();
    if (x === '#') return '#' + id;
    if (/suite|^ste/.test(x)) return 'Suite ' + id;
    if (/unit/.test(x)) return 'Unit ' + id;
    if (/bldg|building/.test(x)) return 'Bldg ' + id;
    return 'Apt ' + id;
  }

  function pullUnits(s) {
    var notes = [];
    var t = String(s || '').replace(/(?:^|[,])?\s*\b(apt|apartment|suite|ste|unit|bldg|building)\.?\s*#?\s*([A-Za-z0-9][A-Za-z0-9-]*)\b|#\s*([A-Za-z0-9-]+)/gi, function (m, k, id, hashId) {
      if (hashId) notes.push('#' + hashId);
      else notes.push(canonUnit(k, id));
      return ' ';
    });
    t = t.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').replace(/,\s*$/g, '').replace(/^\s*,\s*/, '').trim();
    return { text: t, notes: notes.join('; ') };
  }

  function unflip(s) {
    var m = s.match(/^(.*?)\s*,\s*([0-9OoQIl|Ss]{1,6})\s*$/);
    var left, num;
    if (m) {
      left = m[1].trim();
      num = fixHouseToken(m[2]);
      if (left && !/^\d/.test(left) && /^\d{1,6}$/.test(num) && /[A-Za-z]/.test(left)) return num + ' ' + left;
    }
    var m2 = s.match(/^([A-Za-z].+)\s+([0-9OoQIl|Ss]{1,6})$/);
    if (m2 && !/\d/.test(m2[1]) && streetish(m2[1])) {
      num = fixHouseToken(m2[2]);
      if (/^\d{1,6}$/.test(num)) return num + ' ' + m2[1].trim();
    }
    return s;
  }

  function abbrevStreet(s) {
    var t = s.replace(/\b(?:hwy|highway)\b\.?/ig, 'Highway');
    var p = t.split(/\s+/).filter(Boolean);
    if (!p.length) return t;
    if (/^\d/.test(p[0]) && p[1] && DIR[p[1].toLowerCase()]) p[1] = DIR[p[1].toLowerCase()];
    var last = p[p.length - 1].replace(/\.$/, '');
    var ab = SUF[last.toLowerCase()];
    if (ab) p[p.length - 1] = ab;
    return p.join(' ');
  }

  function normalizeAddress(raw) {
    var s = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!s) return { addr: '', notes: '' };
    var u = pullUnits(s);
    s = unflip(u.text);
    s = s.replace(/^([0-9OoQIl|Ss]{1,6})\b/, function (m) { return fixHouseToken(m); });
    s = abbrevStreet(s).replace(/\s+/g, ' ').replace(/,\s*$/, '').trim();
    return { addr: s, notes: u.notes };
  }

  function splitNameAddress(text) {
    var s = String(text || '').replace(/\s+/g, ' ').trim();
    if (!s) return { name: '', addr: '' };
    var flip = s.match(/^(.*?)([A-Za-z][\w.'-]*(?:\s+[A-Za-z][\w.'-]*){0,5})\s*,\s*([0-9OoQIl|Ss]{1,6})\b(.*)$/);
    if (flip && streetish(flip[2]) && !/^\d/.test(flip[2])) {
      return {
        name: flip[1].trim().replace(/[,\s]+$/, ''),
        addr: (flip[2] + ', ' + flip[3] + (flip[4] || '')).replace(/\s+/g, ' ').trim()
      };
    }
    var m = s.match(/^(.*[A-Za-z].*?)\s+(\d{1,6})\s+(\S.*)$/);
    if (m && !/\d/.test(m[1])) return { name: m[1].trim(), addr: (m[2] + ' ' + m[3]).trim() };
    return { name: '', addr: s };
  }

  function cleanName(s) {
    return String(s || '').replace(/\s+/g, ' ').replace(/^\d{1,2}[.)]\s+/, '').replace(/^[-*•]+\s*/, '').trim();
  }

  function buildFromParts(lines, city, zip) {
    var notes = [], kept = [], i, t, u;
    for (i = 0; i < lines.length; i++) {
      t = String(lines[i] || '').trim();
      if (!t) continue;
      if (/^(?:#|(?:apt|apartment|suite|ste|unit|bldg|building)\.?)\b/i.test(t)) {
        u = pullUnits(t);
        if (u.notes) notes.push(u.notes);
        if (u.text && (looksLikeAddr(u.text) || looksLikeStreet(u.text))) kept.push(u.text);
        continue;
      }
      kept.push(t);
    }
    var addrIdx = -1, streetIdx = -1;
    for (i = kept.length - 1; i >= 0; i--) {
      if (addrIdx < 0 && looksLikeAddr(kept[i])) addrIdx = i;
      if (streetIdx < 0 && looksLikeStreet(kept[i])) streetIdx = i;
    }
    if (addrIdx < 0) addrIdx = streetIdx;
    var name = '', addr = '';
    if (addrIdx >= 0) {
      name = kept.slice(0, addrIdx).join(' ');
      var sp = splitNameAddress(kept[addrIdx]);
      if (sp.name) name = (name + ' ' + sp.name).trim();
      addr = sp.addr || kept[addrIdx];
      var tail = kept.slice(addrIdx + 1).join(' ');
      if (tail) notes.push(tail);
    } else name = kept.join(' ');
    var normed = normalizeAddress(addr);
    if (normed.notes) notes.push(normed.notes);
    return {
      name: cleanName(name),
      addr: normed.addr,
      city: city || '',
      zip: zip || '',
      notes: notes.filter(Boolean).join('; '),
      cutoff: '',
      unparsed: false
    };
  }

  function blankStop(name, unparsed) {
    return { name: cleanName(name), addr: '', city: '', zip: '', notes: '', cutoff: '', unparsed: !!unparsed };
  }

  function flushPending(pending, stops) {
    if (!pending.length) return;
    var guess = buildFromParts(pending, '', '');
    if (guess.addr || guess.city || guess.zip) stops.push(guess);
    else pending.forEach(function (ln) { stops.push(blankStop(ln, true)); });
    pending.length = 0;
  }

  function normKey(s) {
    if (!s.addr) return '';
    return photoNorm(s.addr) + '|' + (s.zip || photoNorm(s.city));
  }

  function applyFlags(stops) {
    var keys = stops.map(normKey);
    stops.forEach(function (s, i) {
      var flags = [];
      if (s.unparsed) flags.push('Unparsed line');
      if (!String(s.name || '').trim()) flags.push('Missing name');
      if (!String(s.addr || '').trim()) flags.push('Missing address');
      else if (!/^\d/.test(String(s.addr).trim())) flags.push('Missing house number');
      if (!String(s.city || '').trim()) flags.push('Missing city');
      else if (!CITY_ZIPS[s.city]) flags.push('Unknown city');
      var z = String(s.zip || '').trim();
      var z5 = (z.match(/\d{5}/) || [''])[0];
      if (!/^\d{5}$/.test(z5)) flags.push('Missing ZIP');
      else if (!ZIP_KNOWN[z5]) flags.push('Unknown ZIP');
      else if (s.city && CITY_ZIPS[s.city] && CITY_ZIPS[s.city].indexOf(z5) < 0) flags.push("City and ZIP don't match");
      var k = keys[i];
      if (s.addr && k && keys.filter(function (x) { return x && x === k; }).length > 1) flags.push('Duplicate address');
      s.flags = flags;
    });
    return stops;
  }

  function bareZip(line) {
    var m = String(line || '').trim().match(/^([0-9OoQIl|Ss]{5})(?:-([0-9OoQIl|Ss]{4}))?$/);
    if (!m) return '';
    var z = fixDigits(m[1]);
    return /^\d{5}$/.test(z) ? z : '';
  }

  function mergeBareZips(lines) {
    var out = [], i, z, prev, c;
    for (i = 0; i < lines.length; i++) {
      z = bareZip(lines[i]);
      if (z && out.length) {
        prev = out[out.length - 1];
        c = classifyLine(prev);
        if (c && !findZip(prev)) { out[out.length - 1] = prev + ' ' + z; continue; }
      }
      out.push(lines[i]);
    }
    return out;
  }

  function parsePhotoStops(text) {
    var rawLines = String(text || '').replace(/\f/g, '\n').split(/\n/);
    var lines = [], i, ln;
    for (i = 0; i < rawLines.length; i++) {
      if (/^---\s*photo\b/i.test(String(rawLines[i]).trim())) { lines.push('--- photo ---'); continue; }
      ln = tighten(rawLines[i]);
      if (!ln) continue;
      if (ln.length === 1 && !/\d/.test(ln)) continue;
      if (/^[\W_]+$/.test(ln)) continue;
      lines.push(ln);
    }
    lines = mergeBareZips(lines);
    var stops = [], pending = [];
    for (i = 0; i < lines.length; i++) {
      ln = lines[i];
      if (/^---\s*photo\b/i.test(ln)) { flushPending(pending, stops); continue; }
      var c = classifyLine(ln);
      if (c) {
        var parts = pending.slice();
        if (c.before) parts.push(c.before);
        pending.length = 0;
        var stop = buildFromParts(parts, c.city, c.zip);
        if (stop.name || stop.addr || stop.city || stop.zip) stops.push(stop);
      } else pending.push(ln);
    }
    flushPending(pending, stops);
    return applyFlags(stops);
  }

  function csvZip(z) {
    var m = String(z || '').match(/\d{5}/);
    return m ? m[0] : String(z || '').trim();
  }

  function csvCell(v) {
    return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  }

  function stopsToCsv(rows) {
    var cols = ['name', 'address', 'city', 'zip', 'notes', 'cutoff', 'lat', 'lng'];
    var lines = [cols.join(',')];
    (rows || []).forEach(function (r) {
      var o = {
        name: r.name || '',
        address: r.address || r.addr || '',
        city: r.city || '',
        zip: csvZip(r.zip),
        notes: r.notes || '',
        cutoff: '',
        lat: '',
        lng: ''
      };
      lines.push(cols.map(function (k) { return csvCell(o[k]); }).join(','));
    });
    return lines.join('\n');
  }

  // ----- image preprocess (grayscale pipeline, tuned for a small scanner LCD) -----

  function toGray(rgba, n) {
    var g = new Uint8Array(n);
    var p = 0, i;
    for (i = 0; i < n; i++, p += 4) g[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    return g;
  }

  function mean(g) {
    var s = 0, i;
    for (i = 0; i < g.length; i++) s += g[i];
    return g.length ? s / g.length : 255;
  }

  function invert(g) {
    var d = new Uint8Array(g.length), i;
    for (i = 0; i < g.length; i++) d[i] = 255 - g[i];
    return d;
  }

  function stretch(src) {
    var hist = new Uint32Array(256), i, acc = 0, lo = 0, hi = 255, total = src.length;
    for (i = 0; i < src.length; i++) hist[src[i]]++;
    var lowN = total * 0.02, highN = total * 0.02;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= lowN) { lo = i; break; } }
    acc = 0;
    for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= highN) { hi = i; break; } }
    if (hi <= lo + 8) return src;
    var dst = new Uint8Array(src.length), scale = 255 / (hi - lo), v;
    for (i = 0; i < src.length; i++) {
      v = (src[i] - lo) * scale;
      dst[i] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
    return dst;
  }

  function sample(src, w, h, nw, nh) {
    var dst = new Uint8Array(nw * nh);
    var sx = w / nw, sy = h / nh, y, x, fy, fx, y0, y1, x0, x1, wy, wx, v;
    for (y = 0; y < nh; y++) {
      fy = (y + 0.5) * sy - 0.5;
      y0 = Math.floor(fy);
      wy = fy - y0;
      if (y0 < 0) { y0 = 0; wy = 0; }
      y1 = y0 + 1;
      if (y1 >= h) y1 = h - 1;
      for (x = 0; x < nw; x++) {
        fx = (x + 0.5) * sx - 0.5;
        x0 = Math.floor(fx);
        wx = fx - x0;
        if (x0 < 0) { x0 = 0; wx = 0; }
        x1 = x0 + 1;
        if (x1 >= w) x1 = w - 1;
        v = (1 - wy) * ((1 - wx) * src[y0 * w + x0] + wx * src[y0 * w + x1]) + wy * ((1 - wx) * src[y1 * w + x0] + wx * src[y1 * w + x1]);
        dst[y * nw + x] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return dst;
  }

  function scaleTo(g, w, h, factor) {
    if (!factor || Math.abs(factor - 1) < 0.01) return { g: g, w: w, h: h };
    var nw = Math.max(1, Math.round(w * factor)), nh = Math.max(1, Math.round(h * factor));
    return { g: sample(g, w, h, nw, nh), w: nw, h: nh };
  }

  function targetFactor(w, h) {
    var m = Math.max(w, h);
    if (m > 3200) return 2400 / m;
    if (m >= 2000) return 1;
    if (m < 700) return Math.min(4, 2400 / m);
    return Math.min(3, 2200 / m);
  }

  function exposureSpread(g, w, h) {
    var cols = 4, rows = 4, means = [], gy, gx, y, x, y0, y1, x0, x1, s, n;
    for (gy = 0; gy < rows; gy++) {
      for (gx = 0; gx < cols; gx++) {
        x0 = Math.floor(gx * w / cols); x1 = Math.max(x0 + 1, Math.floor((gx + 1) * w / cols));
        y0 = Math.floor(gy * h / rows); y1 = Math.max(y0 + 1, Math.floor((gy + 1) * h / rows));
        s = 0; n = 0;
        for (y = y0; y < y1; y += 2) for (x = x0; x < x1; x += 2) { s += g[y * w + x]; n++; }
        if (n) means.push(s / n);
      }
    }
    if (means.length < 2) return 0;
    means.sort(function (a, b) { return a - b; });
    return means[means.length - 1] - means[0];
  }

  function boxBlur(src, w, h, r) {
    var rad = r || 1, box = integral(src, w, h), dst = new Uint8Array(src.length);
    var y, x, y0, y1, x0, x1, area;
    for (y = 0; y < h; y++) {
      y0 = Math.max(0, y - rad); y1 = Math.min(h, y + rad + 1);
      for (x = 0; x < w; x++) {
        x0 = Math.max(0, x - rad); x1 = Math.min(w, x + rad + 1);
        area = (y1 - y0) * (x1 - x0);
        dst[y * w + x] = rect(box.I, box.W, x0, y0, x1, y1) / area;
      }
    }
    return dst;
  }

  function sharpen(src, w, h, amount) {
    var a = amount == null ? 0.7 : amount;
    var dst = new Uint8Array(src.length), y, x, i, c, l, r, u, d, v;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = y * w + x;
        c = src[i];
        l = src[y * w + (x > 0 ? x - 1 : x)];
        r = src[y * w + (x + 1 < w ? x + 1 : x)];
        u = src[(y > 0 ? y - 1 : y) * w + x];
        d = src[(y + 1 < h ? y + 1 : y) * w + x];
        v = c * (1 + 4 * a) - a * (l + r + u + d);
        dst[i] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return dst;
  }

  function integral(src, w, h) {
    var W = w + 1, I = new Float64Array(W * (h + 1)), S = new Float64Array(W * (h + 1));
    var y, x, rs, rss, v;
    for (y = 1; y <= h; y++) {
      rs = 0; rss = 0;
      for (x = 1; x <= w; x++) {
        v = src[(y - 1) * w + (x - 1)];
        rs += v; rss += v * v;
        I[y * W + x] = I[(y - 1) * W + x] + rs;
        S[y * W + x] = S[(y - 1) * W + x] + rss;
      }
    }
    return { I: I, S: S, W: W };
  }

  function rect(A, W, x0, y0, x1, y1) {
    return A[y1 * W + x1] - A[y0 * W + x1] - A[y1 * W + x0] + A[y0 * W + x0];
  }

  function flatten(src, w, h, win, gain) {
    var r = (win || 31) >> 1, k = gain == null ? 2.4 : gain;
    var box = integral(src, w, h), dst = new Uint8Array(src.length);
    var y, x, y0, y1, x0, x1, area, m, v;
    for (y = 0; y < h; y++) {
      y0 = Math.max(0, y - r); y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        x0 = Math.max(0, x - r); x1 = Math.min(w, x + r + 1);
        area = (y1 - y0) * (x1 - x0);
        m = rect(box.I, box.W, x0, y0, x1, y1) / area;
        v = 128 + (src[y * w + x] - m) * k;
        dst[y * w + x] = v < 0 ? 0 : v > 255 ? 255 : v;
      }
    }
    return dst;
  }

  function otsu(src) {
    var hist = new Uint32Array(256), i, sum = 0, sumB = 0, wB = 0, max = 0, thr = 127, total = src.length;
    for (i = 0; i < src.length; i++) hist[src[i]]++;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    for (var t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > max) { max = between; thr = t; }
    }
    var dst = new Uint8Array(src.length);
    for (i = 0; i < src.length; i++) dst[i] = src[i] > thr ? 255 : 0;
    return dst;
  }

  function sauvola(src, w, h, win, k) {
    var r = (win || 31) >> 1, kk = k == null ? 0.34 : k;
    var box = integral(src, w, h), dst = new Uint8Array(src.length);
    var y, x, y0, y1, x0, x1, area, sum, sq, m, v, sd, t;
    for (y = 0; y < h; y++) {
      y0 = Math.max(0, y - r); y1 = Math.min(h, y + r + 1);
      for (x = 0; x < w; x++) {
        x0 = Math.max(0, x - r); x1 = Math.min(w, x + r + 1);
        area = (y1 - y0) * (x1 - x0);
        sum = rect(box.I, box.W, x0, y0, x1, y1);
        sq = rect(box.S, box.W, x0, y0, x1, y1);
        m = sum / area;
        v = sq / area - m * m;
        if (v < 0) v = 0;
        sd = Math.sqrt(v);
        t = m * (1 + kk * (sd / 128 - 1));
        dst[y * w + x] = src[y * w + x] > t ? 255 : 0;
      }
    }
    return dst;
  }

  function cropInk(g, w, h) {
    var minX = w, minY = h, maxX = 0, maxY = 0, y, x, found = false;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        if (g[y * w + x] < 200) {
          found = true;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (!found) return { g: g, w: w, h: h };
    minX = Math.max(0, minX - 6); minY = Math.max(0, minY - 6);
    maxX = Math.min(w - 1, maxX + 6); maxY = Math.min(h - 1, maxY + 6);
    var nw = maxX - minX + 1, nh = maxY - minY + 1;
    if (nw > w * 0.98 && nh > h * 0.98) return { g: g, w: w, h: h };
    var dst = new Uint8Array(nw * nh);
    for (y = 0; y < nh; y++) dst.set(g.subarray((y + minY) * w + minX, (y + minY) * w + minX + nw), y * nw);
    return { g: dst, w: nw, h: nh };
  }

  function pad(g, w, h, p) {
    var W = w + p * 2, H = h + p * 2, dst = new Uint8Array(W * H);
    dst.fill(255);
    var y;
    for (y = 0; y < h; y++) dst.set(g.subarray(y * w, (y + 1) * w), (y + p) * W + p);
    return { g: dst, w: W, h: H };
  }

  function toRGBA(g) {
    var d = new Uint8ClampedArray(g.length * 4), i, p = 0;
    for (i = 0; i < g.length; i++, p += 4) { d[p] = d[p + 1] = d[p + 2] = g[i]; d[p + 3] = 255; }
    return d;
  }

  function prepareGray(rgba, w, h) {
    var factor = targetFactor(w, h);
    var g = toGray(rgba, w * h);
    var dw = w, dh = h;
    if (factor < 1) {
      var sc = scaleTo(g, w, h, factor);
      g = sc.g; dw = sc.w; dh = sc.h; factor = 1;
    }
    if (mean(g) < 118) g = invert(g);
    return { g: g, w: dw, h: dh, up: factor };
  }

  // Modes compared by tests/bench-ocr.js. preprocessRGBA() uses OCR_SETUP.mode.
  function runMode(rgba, w, h, mode) {
    if (mode === 'raw') {
      var pr = pad(toGray(rgba, w * h), w, h, 16);
      if (mean(toGray(rgba, w * h)) < 118) pr = { g: invert(pr.g), w: pr.w, h: pr.h };
      return { data: toRGBA(pr.g), w: pr.w, h: pr.h };
    }
    var base = prepareGray(rgba, w, h);
    var g = base.g, dw = base.w, dh = base.h;
    // Even scanner screens stay grayscale (binarizing them flips a digit).
    // A bright glare patch shows up as a big difference in brightness across
    // the photo; those use Sauvola so the washed-out lines survive.
    if (mode === 'auto') mode = exposureSpread(g, dw, dh) >= 42 ? 'sauvola' : 'gs';
    if (mode === 'clean' || mode === 'cleanFlat') {
      g = boxBlur(g, dw, dh, 1);
      if (mode === 'cleanFlat') {
        var win = Math.max(41, (Math.round(Math.min(dw, dh) / 5) | 1));
        g = flatten(g, dw, dh, win, 3.1);
      }
      var upC = scaleTo(g, dw, dh, base.up);
      g = stretch(upC.g);
      g = sharpen(g, upC.w, upC.h, 0.5);
      var cropC = cropInk(g, upC.w, upC.h);
      var pdC = pad(cropC.g, cropC.w, cropC.h, 18);
      return { data: toRGBA(pdC.g), w: pdC.w, h: pdC.h };
    }
    if (mode === 'flat3' || mode === 'flatOtsu' || mode === 'sauvola') g = flatten(g, dw, dh, dw < 500 ? 21 : 31, 2.6);
    g = stretch(g);
    var cropped = cropInk(g, dw, dh);
    g = cropped.g; dw = cropped.w; dh = cropped.h;
    var up = scaleTo(g, dw, dh, base.up);
    g = up.g; dw = up.w; dh = up.h;
    if (mode === 'gs' || mode === 'flat3' || mode === 'otsu' || mode === 'flatOtsu') g = sharpen(g, dw, dh, mode === 'gs' ? 0.85 : 0.65);
    if (mode === 'otsu' || mode === 'flatOtsu') g = otsu(g);
    if (mode === 'sauvola') g = sauvola(g, dw, dh, 25, 0.28);
    var pd = pad(g, dw, dh, 18);
    return { data: toRGBA(pd.g), w: pd.w, h: pd.h };
  }

  function preprocessRGBA(rgba, w, h, opt) {
    var mode = (opt && opt.mode) || OCR_SETUP.mode;
    return runMode(rgba, w, h, mode);
  }

  var GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-3.5-flash-lite'];
  var GEMINI_PROMPT = [
    'You are reading a photo of a DHL delivery scanner screen, or a shipping label, from a route in California\'s Coachella Valley.',
    'Valley cities: Palm Springs, Cathedral City, Rancho Mirage, Palm Desert, Indian Wells, La Quinta, Indio, Thousand Palms, Desert Hot Springs, Coachella.',
    'Extract EVERY visible delivery stop. Ignore scanner UI chrome and headers: MY ROUTE, ONLX-A, Postal Code, Deliveries, Bookings, Payments, status bar, battery/time icons, and tracking-only "Shipment Details not available" rows that have no street address.',
    'Return JSON only: {"stops":[{"name":"","address":"","city":"","zip":"","notes":"","tracking":""}]}',
    'Normalize each stop:',
    '- Fix spacing and OCR glitches: "75145Kavenishway" -> address "75145 Kavenish Way"; "Indianwells" -> city "Indian Wells"; "Woburn Court 72-230" -> address "72230 Woburn Court"; "71-387 Highway 111" -> address "71387 Highway 111".',
    '- Move suites, units, apartments, building letters, and gate codes into notes (Suite 101, Apt 249, Unit D31, Gate Code 4379+ENTER). Keep a clean street address in address.',
    '- ZIP must be 5 digits: "92260-4332" -> "92260".',
    '- Extract the DHL tracking/waybill number printed at the bottom of each scanner stop card (e.g. "5309982705"). Use digits only. If the tracking number is not visible or is cut off, use "".',
    '- Never invent a missing name, address, city, ZIP, or tracking number. If a field is cut off or illegible, use an empty string "".',
    '- Keep distinct recipients at the same street address as separate stops.'
  ].join('\n');

  function geminiEndpoint(model, key) {
    return 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
  }

  function geminiRequestBody(imageB64, mime) {
    return {
      contents: [{
        role: 'user',
        parts: [
          { text: GEMINI_PROMPT },
          { inlineData: { mimeType: mime || 'image/jpeg', data: imageB64 } }
        ]
      }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0 }
    };
  }

  function extractJsonText(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fence) s = fence[1].trim();
    var obj = s.indexOf('{'), arr = s.indexOf('[');
    var start = -1;
    if (obj >= 0 && (arr < 0 || obj < arr)) start = obj;
    else if (arr >= 0) start = arr;
    if (start > 0) s = s.slice(start);
    return s;
  }

  function parseGeminiPayload(raw) {
    var text = extractJsonText(raw);
    if (!text) return [];
    var data;
    if (typeof raw === 'object' && raw && !Array.isArray(raw) && (raw.stops || raw.candidates)) data = raw;
    else {
      try { data = JSON.parse(text); } catch (e) { return []; }
    }
    if (data && data.candidates) {
      var parts = (((data.candidates[0] || {}).content || {}).parts) || [];
      var joined = parts.map(function (p) { return p && p.text ? p.text : ''; }).join('\n');
      return parseGeminiPayload(joined);
    }
    var rows = Array.isArray(data) ? data : (data && Array.isArray(data.stops) ? data.stops : []);
    return rows.map(normalizeGeminiStop).filter(function (s) {
      return s.name || s.addr || s.city || s.zip || s.notes;
    });
  }

  function canonCity(s) {
    var key = deOCRCity(s).replace(/\s+/g, '');
    var i, label, ck;
    if (!key) return '';
    for (i = 0; i < CITIES.length; i++) {
      ck = CITIES[i][0].replace(/\s+/g, '');
      label = CITIES[i][1];
      if (key === ck) return label;
    }
    var spaced = prettyPlace(String(s || '').replace(/\s+/g, ' ').trim());
    var found = findCityInLine(spaced);
    if (found && found.d === 0 && !found.before && !found.after) return found.city;
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function splitHouseStreet(addr) {
    var s = String(addr || '').replace(/\s+/g, ' ').trim();
    s = s.replace(/^(\d+)-(\d+)\b/, '$1$2');
    var flipped = s.match(/^([A-Za-z].+?)\s+(\d{2})-(\d{3})$/);
    if (flipped && streetish(flipped[1])) return flipped[2] + flipped[3] + ' ' + flipped[1];
    var glued = s.match(/^(\d{1,6})([A-Za-z].+)$/);
    if (glued) s = glued[1] + ' ' + glued[2];
    s = s.replace(/([a-z])([A-Z])/g, '$1 $2');
    s = s.replace(/\b(kavenish)(way)\b/ig, '$1 $2');
    return s.replace(/\s+/g, ' ').trim();
  }

  function pullGate(notes, addr) {
    var extra = [];
    var t = String(addr || '');
    t = t.replace(/\b(?:gate\s*code|gate|code)\s*[:#]?\s*([A-Za-z0-9+*#]+)\b/ig, function (m, code) {
      extra.push('Gate Code ' + code);
      return ' ';
    });
    var n = String(notes || '');
    n = n.replace(/\b(?:gate\s*code|gate)\s*[:#]?\s*([A-Za-z0-9+*#]+)\b/ig, function (m, code) {
      extra.push('Gate Code ' + code);
      return ' ';
    });
    return { addr: t.replace(/\s+/g, ' ').trim(), notes: [n.replace(/\s+/g, ' ').trim()].concat(extra).filter(Boolean).join('; ') };
  }

  function cleanTracking(raw) {
    var digits = String(raw == null ? '' : raw).replace(/[\s-]+/g, '').replace(/\D/g, '');
    return digits;
  }

  function pkgCount(set) {
    return Object.keys(set || {}).length;
  }

  function withPkgNote(notes, n) {
    var t = String(notes || '').replace(/\s+/g, ' ').trim();
    if (n < 2) return t;
    if (/\b\d+\s*pkgs\b/i.test(t)) return t;
    return t ? t + ' · ' + n + ' pkgs' : n + ' pkgs';
  }

  function normalizeGeminiStop(row) {
    row = row || {};
    var name = cleanName(row.name || row.recipient || '');
    var addr = String(row.address || row.addr || '').replace(/\s+/g, ' ').trim();
    var city = String(row.city || '').replace(/\s+/g, ' ').trim();
    var zip = csvZip(row.zip || row.postal || '');
    var notes = String(row.notes || row.note || '').replace(/\s+/g, ' ').trim();
    var tracking = cleanTracking(row.tracking || row.waybill || '');
    var gated = pullGate(notes, addr);
    addr = splitHouseStreet(gated.addr);
    notes = gated.notes;
    var normed = normalizeAddress(addr);
    addr = normed.addr;
    if (normed.notes) notes = [notes, normed.notes].filter(Boolean).join('; ');
    city = canonCity(city);
    if (zip && !/^\d{5}$/.test(zip)) zip = csvZip(zip);
    return {
      name: name,
      addr: addr,
      city: city,
      zip: /^\d{5}$/.test(zip) ? zip : '',
      notes: notes,
      tracking: tracking,
      cutoff: '',
      unparsed: false
    };
  }

  function dedupeKey(s) {
    return photoNorm(s.name) + '|' + photoNorm(s.addr || s.address) + '|' + csvZip(s.zip);
  }

  function dedupePhotoStops(stops) {
    var seen = {}, out = [], pkgSets = [], merged = 0, multiPkg = 0, i, s, k, prev, tr, set, n;
    for (i = 0; i < (stops || []).length; i++) {
      s = stops[i];
      k = dedupeKey(s);
      tr = cleanTracking(s.tracking);
      if (k !== '||' && seen[k] != null) {
        prev = out[seen[k]];
        set = pkgSets[seen[k]];
        if (s.notes && prev.notes && photoNorm(s.notes) !== photoNorm(prev.notes) && photoNorm(prev.notes).indexOf(photoNorm(s.notes)) < 0) {
          prev.notes = [prev.notes, s.notes].filter(Boolean).join('; ');
        } else if (s.notes && !prev.notes) prev.notes = s.notes;
        if (!prev.city && s.city) prev.city = s.city;
        if (!prev.zip && s.zip) prev.zip = s.zip;
        // Same tracking, or a missing tracking number, is a scrolled-photo overlap.
        // A new distinct tracking number is another package for this same stop.
        if (!tr || set[tr]) merged++;
        if (tr) {
          set[tr] = true;
          if (!prev.tracking) prev.tracking = tr;
        }
        continue;
      }
      seen[k] = out.length;
      set = {};
      if (tr) set[tr] = true;
      pkgSets.push(set);
      out.push({
        name: s.name || '',
        addr: s.addr || s.address || '',
        city: s.city || '',
        zip: s.zip || '',
        notes: s.notes || '',
        tracking: tr,
        cutoff: '',
        unparsed: !!s.unparsed
      });
    }
    for (i = 0; i < out.length; i++) {
      n = pkgCount(pkgSets[i]);
      if (n >= 2) {
        out[i].notes = withPkgNote(out[i].notes, n);
        multiPkg++;
      }
    }
    return { stops: applyFlags(out), merged: merged, multiPkg: multiPkg };
  }

  function geminiErrorMessage(status, body) {
    var msg = '';
    try {
      var j = typeof body === 'string' ? JSON.parse(body) : body;
      msg = (j && j.error && (j.error.message || j.error.status)) || '';
    } catch (e) { msg = String(body || ''); }
    if (status === 400 || status === 403) return 'That Gemini key was rejected. Check the key in Tools and try again.';
    if (status === 429) return 'Google asked us to slow down (rate limit). Wait a minute, then scan again.';
    if (status === 404) return 'The Gemini model was not found for this key.';
    if (!status) return 'Could not reach Google. Check your connection, or use offline OCR.';
    return 'Gemini could not read this photo' + (msg ? ': ' + msg : '.');
  }

  function isGeminiModelMissing(status, body) {
    if (status === 404) return true;
    var t = String(body || '').toLowerCase();
    return /not found|not_found|is not found|unknown model|model.*not.*available/.test(t);
  }

  function isGeminiTransientError(status, body) {
    if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return true;
    var t = String(body || '').toLowerCase();
    return t.indexOf('high demand') >= 0 || t.indexOf('overloaded') >= 0 || t.indexOf('unavailable') >= 0 || t.indexOf('resource_exhausted') >= 0 || t.indexOf('temporarily') >= 0;
  }

  return {
    OCR_SETUP: OCR_SETUP,
    CITIES: CITIES,
    CITY_ZIPS: CITY_ZIPS,
    parsePhotoStops: parsePhotoStops,
    applyFlags: applyFlags,
    stopsToCsv: stopsToCsv,
    normalizeAddress: normalizeAddress,
    preprocessRGBA: preprocessRGBA,
    photoNorm: photoNorm,
    GEMINI_MODELS: GEMINI_MODELS,
    GEMINI_PROMPT: GEMINI_PROMPT,
    geminiEndpoint: geminiEndpoint,
    geminiRequestBody: geminiRequestBody,
    parseGeminiPayload: parseGeminiPayload,
    normalizeGeminiStop: normalizeGeminiStop,
    dedupePhotoStops: dedupePhotoStops,
    geminiErrorMessage: geminiErrorMessage,
    isGeminiModelMissing: isGeminiModelMissing,
    isGeminiTransientError: isGeminiTransientError
  };
});
