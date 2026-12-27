'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/async function fetchTodayStopsText\(\)\{[\s\S]*?\nasync function loadToday/);
if (!m) {
  console.error('FAIL fetchTodayStopsText is missing');
  process.exit(1);
}

let fails = 0;
function ok(cond, msg) {
  if (cond) console.log('ok', msg);
  else { fails++; console.error('FAIL', msg); }
}

ok(html.includes("https://raw.githubusercontent.com/mattorres715/route-command-center/main/stops/today.csv"), 'primary today.csv URL is unchanged');
ok(html.includes("./stops/today.csv"), 'same-origin fallback URL is present');
ok(/cache:\s*'no-store'/.test(html), 'today.csv fetches stay uncached');

(async () => {
  const calls = [];
  const sandbox = {
    TODAY_CSV: 'https://raw.githubusercontent.com/mattorres715/route-command-center/main/stops/today.csv',
    fetch: async (url, opt) => {
      calls.push({ url: String(url), cache: opt && opt.cache });
      if (String(url).indexOf('raw.githubusercontent.com') >= 0) throw new Error('blocked');
      return { ok: true, text: async () => 'name,address,city,zip\nA,1 Main,Indio,92201\n' };
    }
  };
  vm.createContext(sandbox);
  vm.runInContext(m[0].replace(/\nasync function loadToday$/, '') + '\nthis.fetchTodayStopsText = fetchTodayStopsText;', sandbox);
  const text = await sandbox.fetchTodayStopsText();
  ok(calls.length === 2, 'blocked GitHub raw fetch falls through to the same-origin file');
  ok(calls[0].url.indexOf('raw.githubusercontent.com') >= 0, 'first attempt is the published GitHub raw URL');
  ok(calls[1].url.indexOf('./stops/today.csv?t=') === 0, 'fallback is same-origin stops/today.csv with a timestamp');
  ok(calls[0].cache === 'no-store' && calls[1].cache === 'no-store', 'both attempts use cache no-store');
  ok(/name,address/.test(text), 'fallback text is returned to Load today\'s stops');

  const calls2 = [];
  sandbox.fetch = async (url, opt) => {
    calls2.push(String(url));
    return { ok: true, text: async () => 'from-github' };
  };
  const text2 = await sandbox.fetchTodayStopsText();
  ok(calls2.length === 1 && text2 === 'from-github', 'working GitHub raw fetch does not need the fallback');

  if (fails) {
    console.error(fails + ' failed');
    process.exit(1);
  }
  console.log('loadToday tests passed');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
