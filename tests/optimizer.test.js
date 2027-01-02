'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

let fails = 0;
function ok(cond, msg) {
  if (cond) console.log('ok', msg);
  else { fails++; console.error('FAIL', msg); }
}

function extractFn(src, name) {
  const keys = ['async function ' + name, 'function ' + name];
  let start = -1;
  for (const k of keys) {
    const i = src.indexOf(k);
    if (i >= 0 && (start < 0 || i < start)) start = i;
  }
  if (start < 0) throw new Error('missing ' + name);
  let i = src.indexOf('{', start);
  let depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error('unclosed ' + name);
}

const names = [
  'hav', 'prep', 'evalSeq', 'isTSP', 'tspCost', 'twoOptDelta', 'reverseSeg', 'orOptSeq', 'orOptDelta',
  'improve', 'nn', 'insertCost', 'cheapestInsert', 'insertAtBest', 'pnn', 'cutoffSeed', 'rng', 'kick',
  'planOrder', 'in74', 'isBiz'
];
const modesMatch = script.match(/const MODES=\{[\s\S]*?Color tags are ignored\."\}\};/);
if (!modesMatch) {
  console.error('FAIL MODES declaration missing');
  process.exit(1);
}
const prelude = `
const mins=t=>{const [h,m]=t.split(':');return +h*60+ +m};
const ZONE74={s:33.640,n:33.700,w:-116.430,e:-116.379},Z74P=60;
const isIW=s=>!!s&&/indian wells/i.test(s.city||'')||(!!s&&String(s.zip||'').trim()==='92210');
const BIZRX=/\\b(inc|llc|ltd|corp|co|company|club|bank|hotel|resort|school|academy|medical|health|center|centre|dental|dentist|clinic|hospital|golf|shop|store|boutique|motorcars|motors|apple|ups|hoa|office|management|marriott|hyatt|restaurant|cafe|salon|spa|church|studio|gallery|realty|insurance|law|attorney|design|designs|tile|audio|wearhouse|bedrosians|association|properties|partners|group|services|solutions|market|pharmacy|bar|grill|fitness|gym|plaza|mall|institute|foundation)\\b/i;
`;
const sandbox = { console, setTimeout, Date };
vm.createContext(sandbox);
vm.runInContext(
  prelude + names.map(n => extractFn(script, n)).join('\n') + '\n' + modesMatch[0] +
  '\nthis.api={hav,evalSeq,tspCost,improve,nn,planOrder,MODES,in74,isBiz,mins,twoOptDelta,orOptDelta,reverseSeg,orOptSeq};',
  sandbox
);
const A = sandbox.api;

ok(Object.keys(A.MODES).join(',') === 'fast,cutoff,biz,color', 'four routing modes cycle in Fastest, Closing times, Business first, Priority order');
ok(A.MODES.fast.useCutoff === false && A.MODES.fast.use74 === false && A.MODES.fast.e === 0, 'fast ignores cutoffs, Hwy 74, and business/priority weights');
ok(A.MODES.cutoff.useCutoff === true && A.MODES.cutoff.use74 === false && A.MODES.cutoff.e === 0, 'cutoff respects closing times and ignores business-first and Hwy 74');
ok(A.MODES.biz.useCutoff === true && A.MODES.biz.use74 === true && A.MODES.biz.e === 1, 'biz respects business-first, closing times, and Hwy 74');
ok(A.MODES.color.useCutoff === true && A.MODES.color.use74 === false && A.MODES.color.e === 8, 'color respects Priority A/B/C and closing times');
ok(html.includes('if(c.use74)') && html.includes('if(c.useCutoff&&c.cut[i])'), 'evalSeq gates ZONE74 and cutoff penalties on the active mode');
ok(html.includes('useCutoff:!!m.useCutoff,use74:!!m.use74'), 'optimize passes useCutoff and use74 from the active mode');

function matrix(nodes, v) {
  v = v || 25;
  return nodes.map(a => nodes.map(b => a && b ? A.hav(a, b) * 1.3 / 1.609 / v * 60 : 0));
}
function ctxFor(mode, nodes, extra) {
  const m = A.MODES[mode];
  return Object.assign({
    S: nodes, w: m.w, e: m.e, sv: 2, t0: 8 * 60, end: 0,
    useCutoff: !!m.useCutoff, use74: !!m.use74, ms: 120
  }, extra || {});
}
function namesOf(q, nodes) { return q.map(i => nodes[i].name); }
function lateCount(q, M, c) {
  let t = c.t0, pv = 0, n = 0;
  for (const i of q) {
    t += M[pv][i];
    const s = c.S[i];
    if (s.cutoff && t > A.mins(s.cutoff)) n++;
    t += c.sv; pv = i;
  }
  return n;
}
function firstIndex(q, nodes, pred) {
  return q.findIndex(i => pred(nodes[i]));
}

function parseCSV(text) {
  const rows = [];
  let row = [], cur = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted) {
        if (text[i + 1] === '"') { cur += '"'; i++; }
        else quoted = false;
      } else quoted = true;
    } else if (c === ',' && !quoted) { row.push(cur); cur = ''; }
    else if (c === '\n' && !quoted) { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r' || quoted) cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const header = rows.shift();
  return rows.filter(r => r.some(Boolean)).map(r => Object.fromEntries(header.map((k, i) => [k, r[i] || ''])));
}

function locKey(p) { return (+p.lat).toFixed(5) + ',' + (+p.lng).toFixed(5); }
function crossings(pts) {
  const segs = [];
  for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]);
  const ccw = (a, b, c) => (c.lng - a.lng) * (b.lat - a.lat) > (b.lng - a.lng) * (c.lat - a.lat);
  const hit = (a, b, c, d) => ccw(a, c, d) !== ccw(b, c, d) && ccw(a, b, c) !== ccw(a, b, d);
  let n = 0;
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 2; j < segs.length; j++) {
      const keys = [segs[i][0], segs[i][1], segs[j][0], segs[j][1]].map(locKey);
      if (new Set(keys).size < 4) continue;
      if (hit(segs[i][0], segs[i][1], segs[j][0], segs[j][1])) n++;
    }
  }
  return n;
}

(async () => {
  // Asymmetric 2-opt / Or-opt deltas must match exact tour cost.
  {
    const nodes = [{ lat: 33.74, lng: -116.41 }];
    for (let i = 0; i < 10; i++) nodes.push({ lat: 33.70 + 0.012 * i, lng: -116.40 - 0.01 * (i % 4) });
    nodes.push({ lat: 33.72, lng: -116.23 });
    const M = matrix(nodes);
    for (let i = 0; i < M.length; i++) for (let j = 0; j < M.length; j++) if (i !== j) M[i][j] *= 1 + 0.12 * ((i + 2 * j) % 4);
    const q = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    let bad = 0;
    for (const end of [0, 11]) {
      for (let i = 0; i < q.length - 1; i++) for (let j = i + 1; j < q.length; j++) {
        const d = A.twoOptDelta(q, M, end, i, j);
        const exact = A.tspCost(A.reverseSeg(q, i, j), M, end) - A.tspCost(q, M, end);
        if (Math.abs(d - exact) > 1e-8) bad++;
      }
      for (let L = 1; L <= 3; L++) for (let i = 0; i <= q.length - L; i++) for (let t = 0; t <= q.length - L; t++) {
        for (const rev of (L === 1 ? [false] : [false, true])) {
          if (!rev && t === i) continue;
          const d = A.orOptDelta(q, M, end, i, L, t, rev);
          const exact = A.tspCost(A.orOptSeq(q, i, L, t, rev), M, end) - A.tspCost(q, M, end);
          if (Math.abs(d - exact) > 1e-8) bad++;
        }
      }
    }
    ok(bad === 0, '2-opt and Or-opt deltas match exact cost on asymmetric matrices');
  }

  // 1. Fastest ignores closing times and the Hwy 74 / Indian Wells rule.
  {
    const stops = [
      { name: 'NEAR HOME', city: 'Palm Desert', zip: '92260', lat: 33.741, lng: -116.411, pr: 'C' },
      { name: 'FAR EARLY', city: 'Indio', zip: '92201', lat: 33.72, lng: -116.23, pr: 'C', cutoff: '08:35' },
      { name: 'NEAR2', city: 'Palm Desert', zip: '92260', lat: 33.742, lng: -116.413, pr: 'C' }
    ];
    const nodes = [{ lat: 33.7397, lng: -116.4128 }, ...stops];
    const M = matrix(nodes);
    const ids = [1, 2, 3];
    const cFast = ctxFor('fast', nodes);
    const cCut = ctxFor('cutoff', nodes);
    const fast = await A.planOrder(M, ids, cFast);
    const cut = await A.planOrder(M, ids, cCut);
    ok(namesOf(fast, nodes)[0] !== 'FAR EARLY', 'fast mode does not detour first to a far early-closing stop');
    ok(lateCount(fast, M, cFast) >= 1, 'fast mode can miss a closing time when the shorter drive does');
    ok(A.evalSeq(fast, M, cFast) < A.evalSeq(fast, M, Object.assign({}, cFast, { useCutoff: true })) - 1, 'fast evalSeq ignores cutoff penalties');
    ok(namesOf(cut, nodes)[0] === 'FAR EARLY', 'cutoff mode visits the early-closing stop first');
    ok(lateCount(cut, M, cCut) < lateCount(fast, M, cFast), 'cutoff mode beats the saved closing time that fast mode misses');

    const zoneStops = [
      { name: 'IW NEAR', city: 'Indian Wells', zip: '92210', lat: 33.739, lng: -116.345, pr: 'C' },
      { name: 'BIGHORN', city: 'Palm Desert', zip: '92260', lat: 33.670, lng: -116.400, pr: 'C' },
      { name: 'IW2', city: 'Indian Wells', zip: '92210', lat: 33.715, lng: -116.350, pr: 'C' }
    ];
    const zNodes = [{ lat: 33.735, lng: -116.340 }, ...zoneStops];
    const zM = matrix(zNodes);
    const zIds = [1, 2, 3];
    const zFast = await A.planOrder(zM, zIds, ctxFor('fast', zNodes));
    const zCut = await A.planOrder(zM, zIds, ctxFor('cutoff', zNodes));
    const zBiz = await A.planOrder(zM, zIds, ctxFor('biz', zNodes));
    ok(namesOf(zFast, zNodes)[0].startsWith('IW'), 'fast mode ignores the Bighorn/74-before-Indian Wells rule');
    ok(namesOf(zCut, zNodes)[0].startsWith('IW'), 'cutoff mode ignores the Bighorn/74-before-Indian Wells rule');
    ok(firstIndex(zBiz, zNodes, s => s.name === 'BIGHORN') < firstIndex(zBiz, zNodes, s => /IW/.test(s.name)), 'biz mode finishes Bighorn/74 before Indian Wells');
    const forcedIwFirst = [1, 3, 2];
    ok(A.evalSeq(forcedIwFirst, zM, ctxFor('fast', zNodes)) === A.evalSeq(forcedIwFirst, zM, ctxFor('cutoff', zNodes)), 'ZONE74 penalty is off unless use74 is true');
    ok(A.evalSeq(forcedIwFirst, zM, ctxFor('biz', zNodes)) > A.evalSeq(forcedIwFirst, zM, ctxFor('fast', zNodes)) + 50, 'ZONE74 penalty applies in biz mode');
  }

  // 2. Closing times respects cutoffs while ignoring business-first weight.
  {
    const stops = [
      { name: 'HOME A', city: 'Palm Desert', zip: '92260', lat: 33.741, lng: -116.411, pr: 'C', biz: false },
      { name: 'ACME LLC', city: 'Palm Desert', zip: '92260', lat: 33.750, lng: -116.400, pr: 'C', biz: true },
      { name: 'HOME B', city: 'Palm Desert', zip: '92260', lat: 33.742, lng: -116.413, pr: 'C', biz: false }
    ];
    const nodes = [{ lat: 33.7397, lng: -116.4128 }, ...stops];
    const M = matrix(nodes);
    const ids = [1, 2, 3];
    const cut = await A.planOrder(M, ids, ctxFor('cutoff', nodes));
    const biz = await A.planOrder(M, ids, ctxFor('biz', nodes));
    ok(namesOf(cut, nodes)[0] !== 'ACME LLC', 'cutoff mode ignores business-first bias');
    ok(namesOf(biz, nodes)[0] === 'ACME LLC', 'biz mode puts the business first');
  }

  // 3. Business first also respects closing times.
  {
    const stops = [
      { name: 'HOME CLOSE', city: 'Palm Desert', zip: '92260', lat: 33.741, lng: -116.411, pr: 'C', biz: false },
      { name: 'SHOP LLC', city: 'Indio', zip: '92201', lat: 33.72, lng: -116.23, pr: 'C', biz: true, cutoff: '08:35' },
      { name: 'HOME TWO', city: 'Palm Desert', zip: '92260', lat: 33.742, lng: -116.413, pr: 'C', biz: false }
    ];
    const nodes = [{ lat: 33.7397, lng: -116.4128 }, ...stops];
    const M = matrix(nodes);
    const biz = await A.planOrder(M, [1, 2, 3], ctxFor('biz', nodes));
    ok(namesOf(biz, nodes)[0] === 'SHOP LLC', 'biz mode still beats a tight business closing time');
    ok(lateCount(biz, M, ctxFor('biz', nodes)) === 0, 'biz mode has no missed cutoff in the tight-close case');
  }

  // 4. Priority A/B/C, plus closing times.
  {
    const stops = [
      { name: 'C NEAR', city: 'Palm Desert', zip: '92260', lat: 33.741, lng: -116.411, pr: 'C' },
      { name: 'A BIT', city: 'Palm Desert', zip: '92260', lat: 33.746, lng: -116.405, pr: 'A' },
      { name: 'B MID', city: 'Palm Desert', zip: '92260', lat: 33.744, lng: -116.408, pr: 'B' }
    ];
    const nodes = [{ lat: 33.7397, lng: -116.4128 }, ...stops];
    const M = matrix(nodes);
    const ids = [1, 2, 3];
    const fast = await A.planOrder(M, ids, ctxFor('fast', nodes));
    const color = await A.planOrder(M, ids, ctxFor('color', nodes));
    ok(namesOf(fast, nodes)[0] === 'C NEAR', 'fast mode ignores Priority A/B/C');
    ok(namesOf(color, nodes).join(',') === 'A BIT,B MID,C NEAR', 'color mode orders Priority A, then B, then C');

    const timed = [
      { name: 'A KEEP', city: 'Palm Desert', zip: '92260', lat: 33.746, lng: -116.405, pr: 'A' },
      { name: 'C CLOSE', city: 'Palm Desert', zip: '92260', lat: 33.741, lng: -116.411, pr: 'C', cutoff: '08:03' },
      { name: 'B KEEP', city: 'Palm Desert', zip: '92260', lat: 33.744, lng: -116.408, pr: 'B' }
    ];
    const tNodes = [{ lat: 33.7397, lng: -116.4128 }, ...timed];
    const tM = matrix(tNodes);
    const colorLate = await A.planOrder(tM, [1, 2, 3], ctxFor('color', tNodes));
    ok(namesOf(colorLate, tNodes)[0] === 'C CLOSE', 'color mode pulls a tight-closing Priority C stop ahead of A/B');
    ok(lateCount(colorLate, tM, ctxFor('color', tNodes)) === 0, 'color mode respects a tight closing time');
  }

  // 5. Actual located stops from today.csv.
  {
    const csv = parseCSV(fs.readFileSync(path.join(root, 'stops/today.csv'), 'utf8'));
    ok(csv.length === 56, 'today.csv still has 56 stops');
    const pool = csv.filter(s => s.lat && s.lng).map(s => ({
      name: s.name, city: s.city, zip: s.zip, lat: +s.lat, lng: +s.lng, pr: 'C', cutoff: s.cutoff || ''
    }));
    ok(pool.length >= 50, 'today.csv has 50+ located stops for the loop check');
    const start = { lat: 33.7397, lng: -116.4128, name: 'START Rancho Mirage' };
    const end = { lat: 33.7225, lng: -116.2340, name: 'END Washington/I-10' };
    const nodes = [start, ...pool, end];
    const M = matrix(nodes);
    const ids = pool.map((_, i) => i + 1);
    const c = ctxFor('fast', nodes, { end: pool.length + 1, ms: 1800 });
    const nn = A.nn(M, ids, 0);
    const nnCost = A.tspCost(nn, M, c.end);
    const best = await A.planOrder(M, ids, c);
    const bestCost = A.tspCost(best, M, c.end);
    const nnCross = crossings([start, ...nn.map(i => nodes[i]), end]);
    const bestCross = crossings([start, ...best.map(i => nodes[i]), end]);
    ok(best.length === pool.length && new Set(best).size === pool.length, 'fast plan is a permutation of every located stop');
    ok(bestCost < nnCost * 0.85, 'fast mode is significantly shorter than nearest-neighbor on today.csv (' + bestCost.toFixed(1) + ' vs ' + nnCost.toFixed(1) + ')');
    ok(bestCross <= 2 && bestCross < nnCross, 'fast mode has no obvious large criss-cross loops (' + bestCross + ' crossings vs nearest-neighbor ' + nnCross + ')');

    const again = await A.planOrder(M, ids, Object.assign({}, c, { ms: 0 }));
    const again2 = await A.planOrder(M, ids, Object.assign({}, c, { ms: 0 }));
    ok(again.join(',') === again2.join(','), 'seeded optimizer is deterministic when the ILS clock is held at 0');
  }

  if (fails) {
    console.error(fails + ' failed');
    process.exit(1);
  }
  console.log('optimizer checks passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
