/* Riverside County NG911 address points for Route Command Center.
   Pure parse/match helpers. The page fetches; tests require this file.
   Coordinates are returned only for a verified house + street + city/ZIP match. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RCCCounty = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var CNTY = 'https://services5.arcgis.com/TiBPJbi9Tj52qsV8/arcgis/rest/services/Sheriff_Address_Points_view/FeatureServer/2/query';
  var OUT_FIELDS = 'Add_Number,St_PreDir,St_Name,St_PosTyp,Unit,Post_Comm,Post_Code,Premise_Type,Full_Address';

  var SUFX = {
    road: 'RD', rd: 'RD', circle: 'CIR', cir: 'CIR', drive: 'DR', dr: 'DR', court: 'CT', ct: 'CT',
    avenue: 'AVE', ave: 'AVE', av: 'AVE', lane: 'LN', ln: 'LN', street: 'ST', st: 'ST',
    boulevard: 'BLVD', blvd: 'BLVD', place: 'PL', pl: 'PL', terrace: 'TER', ter: 'TER', terr: 'TER',
    trail: 'TRL', trl: 'TRL', parkway: 'PKWY', pkwy: 'PKWY', way: 'WAY', highway: 'HWY', hwy: 'HWY',
    creek: 'CRK', crk: 'CRK'
  };
  var DIR = {
    east: 'E', west: 'W', north: 'N', south: 'S', e: 'E', w: 'W', n: 'N', s: 'S',
    northeast: 'NE', northwest: 'NW', southeast: 'SE', southwest: 'SW'
  };
  var PRE = { via: 1, calle: 1, avenida: 1, camino: 1, piazza: 1, corte: 1 };

  function zip5(s) {
    var m = String(s || '').match(/\d{5}/);
    return m ? m[0] : '';
  }

  function norm(s) {
    return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  function sqlQuote(s) {
    return String(s || '').replace(/'/g, "''");
  }

  function cleanAddr(raw) {
    return String(raw || '').replace(/\s+/g, ' ').trim()
      .replace(/\b(?:(?:us|u\.s\.|ca|sr|state)[\s-]*(?:route|rte|hwy|highway)?|hwy|highway)[\s-]*0*(\d{2,3})\b/ig, 'Highway $1')
      .replace(/\s+(ste|suite|unit|apt|bldg|building|pmb|c\/o|attn)\b.*$/i, '')
      .replace(/\s+#.*$/, '')
      .trim();
  }

  function extractUnit(stop) {
    var text = [stop && stop.notes, stop && stop.addr, stop && stop.address].filter(Boolean).join(' ');
    var m = String(text).match(/(?:#|\b(?:ste|suite|unit|apt|apartment|bldg|building)\b\.?\s*#?\s*)([A-Za-z0-9][A-Za-z0-9-]*)/i);
    return m ? String(m[1]).toUpperCase() : '';
  }

  function highwayNum(street) {
    var s = String(street || '');
    var m = s.match(/\b(?:(?:us|u\.s\.|ca|sr|state)[\s-]*(?:route|rte|hwy|highway)?|hwy|highway|state\s+highway)[\s-]*0*(\d{2,3})\b/i)
      || s.match(/^\s*0*(\d{2,3})\s*$/);
    return m ? String(+m[1]) : '';
  }

  function parseStreet(rawStreet) {
    var street = cleanAddr(rawStreet).replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
    var hw = highwayNum(street);
    var words = street.split(' ').filter(Boolean);
    var dir = '';
    if (words.length > 1 && DIR[words[0].toLowerCase()]) {
      dir = DIR[words[0].toLowerCase()];
      words = words.slice(1);
    }
    var suffix = '';
    if (!hw && words.length > 1 && SUFX[words[words.length - 1].toLowerCase()]) {
      suffix = SUFX[words[words.length - 1].toLowerCase()];
      words = words.slice(0, -1);
    }
    var prefix = '';
    if (!hw && words.length > 1 && PRE[words[0].toLowerCase()]) {
      prefix = words[0].toUpperCase();
      words = words.slice(1);
    }
    var core = hw ? hw : words.join(' ').toUpperCase();
    return { dir: dir, suffix: suffix, prefix: prefix, core: core, highway: hw, street: street };
  }

  function parseStop(stop) {
    var raw = String((stop && (stop.addr || stop.address)) || '').replace(/\s+/g, ' ').trim();
    var cleaned = cleanAddr(raw).replace(/^(\d+)-(\d+)\b/, '$1$2');
    var m = cleaned.match(/^(\d{1,6})\s+(.+)$/);
    if (!m) return null;
    var parsed = parseStreet(m[2]);
    if (!parsed.core || !/[A-Z0-9]/.test(parsed.core)) return null;
    parsed.house = +m[1];
    parsed.unit = extractUnit(stop || {});
    parsed.city = String((stop && stop.city) || '').trim();
    parsed.zip = zip5(stop && stop.zip);
    parsed.raw = raw;
    return parsed;
  }

  function countyWhere(parsed) {
    if (!parsed || !parsed.house) return '';
    var token = parsed.highway || parsed.core.split(' ')[0];
    token = sqlQuote(token);
    if (parsed.highway) {
      var n = sqlQuote(parsed.highway);
      return 'Add_Number=' + parsed.house + ' AND (UPPER(St_Name) LIKE \'%' + n + '%\' OR UPPER(Full_Address) LIKE \'%HIGHWAY ' + n + '%\' OR UPPER(Full_Address) LIKE \'%HWY ' + n + '%\' OR UPPER(St_Name)=\'' + n + '\')';
    }
    return 'Add_Number=' + parsed.house + ' AND (UPPER(St_Name) LIKE \'%' + token + '%\' OR UPPER(Full_Address) LIKE \'%' + token + '%\')';
  }

  function queryUrl(parsed) {
    return CNTY + '?' + new URLSearchParams({
      where: countyWhere(parsed),
      outFields: OUT_FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      f: 'json',
      resultRecordCount: '100'
    }).toString();
  }

  function recordStreet(attr) {
    return [attr.St_PreDir, attr.St_Name, attr.St_PosTyp].filter(function (x) {
      return x && String(x).trim();
    }).join(' ');
  }

  function fullStreet(attr) {
    var full = String(attr.Full_Address || '').replace(/\s+/g, ' ').trim();
    var house = String(attr.Add_Number || '');
    if (house && full.indexOf(house) === 0) full = full.slice(house.length).trim();
    var unit = String(attr.Unit || '').trim();
    if (unit) {
      var re = new RegExp('\\s+' + unit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
      full = full.replace(re, '').trim();
    }
    return full;
  }

  function streetMatch(parsed, attr) {
    var rec = parseStreet(recordStreet(attr));
    var full = parseStreet(fullStreet(attr));
    if (parsed.highway) {
      return rec.highway === parsed.highway || full.highway === parsed.highway || String(attr.St_Name || '') === parsed.highway;
    }
    var cores = [rec.core, full.core].filter(Boolean);
    if (cores.indexOf(parsed.core) < 0) return false;
    if (parsed.dir) {
      var dirs = [rec.dir, full.dir].filter(Boolean);
      if (dirs.length && dirs.indexOf(parsed.dir) < 0) return false;
    }
    if (parsed.suffix) {
      var sufs = [rec.suffix, full.suffix].filter(Boolean);
      if (sufs.length && sufs.indexOf(parsed.suffix) < 0) return false;
    }
    return true;
  }

  function cityOrZipMatch(parsed, attr) {
    var zip = zip5(attr.Post_Code);
    var city = String(attr.Post_Comm || '');
    if (parsed.zip && zip && parsed.zip === zip) return true;
    if (parsed.city && city && norm(parsed.city) === norm(city)) return true;
    if (!parsed.zip && !parsed.city) return true;
    return false;
  }

  function unitNorm(u) {
    return String(u || '').toUpperCase().replace(/^(SUITE|STE|UNIT|APT|BLDG)\s*/, '').replace(/[^A-Z0-9]/g, '');
  }

  function finitePoint(f) {
    return f && f.geometry && isFinite(f.geometry.x) && isFinite(f.geometry.y);
  }

  function median(a) {
    var s = a.slice().sort(function (x, y) { return x - y; });
    return s[s.length >> 1];
  }

  function hav(a, b) {
    var r = Math.PI / 180, dl = (b.lat - a.lat) * r, dg = (b.lng - a.lng) * r;
    var x = Math.sin(dl / 2) * Math.sin(dl / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dg / 2) * Math.sin(dg / 2);
    return 12742 * Math.asin(Math.sqrt(x));
  }

  function pickCountyMatch(stop, features) {
    var parsed = parseStop(stop);
    if (!parsed) return null;
    var hits = (features || []).filter(function (f) {
      if (!finitePoint(f) || !f.attributes) return false;
      if (+f.attributes.Add_Number !== parsed.house) return false;
      if (!streetMatch(parsed, f.attributes)) return false;
      if (!cityOrZipMatch(parsed, f.attributes)) return false;
      return true;
    });
    if (!hits.length) return null;

    if (parsed.unit) {
      var unitHits = hits.filter(function (f) { return unitNorm(f.attributes.Unit) === unitNorm(parsed.unit); });
      if (unitHits.length) hits = unitHits;
      else {
        var building = hits.filter(function (f) { return !unitNorm(f.attributes.Unit); });
        if (building.length) hits = building;
      }
    } else {
      var noUnit = hits.filter(function (f) { return !unitNorm(f.attributes.Unit); });
      if (noUnit.length) hits = noUnit;
    }

    var streets = {};
    hits.forEach(function (f) {
      streets[norm(fullStreet(f.attributes) || recordStreet(f.attributes))] = 1;
    });
    if (Object.keys(streets).length > 1) return null;

    var c = { lat: median(hits.map(function (f) { return f.geometry.y; })), lng: median(hits.map(function (f) { return f.geometry.x; })) };
    var spread = Math.max.apply(null, hits.map(function (f) { return hav(c, { lat: f.geometry.y, lng: f.geometry.x }) * 1000; }));
    if (hits.length > 1 && spread > 120) return null;
    var a = hits[0].attributes;
    var label = [a.Full_Address, a.Post_Comm, a.Post_Code].filter(Boolean).join(', ');
    return {
      lat: c.lat,
      lng: c.lng,
      n: hits.length,
      spread: spread,
      zip: zip5(a.Post_Code),
      m: 'County: ' + label
    };
  }

  return {
    CNTY: CNTY,
    OUT_FIELDS: OUT_FIELDS,
    parseStop: parseStop,
    countyWhere: countyWhere,
    queryUrl: queryUrl,
    pickCountyMatch: pickCountyMatch,
    extractUnit: extractUnit
  };
});
