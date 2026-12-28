const assert = require('node:assert');
const { readFileSync } = require('node:fs');

// 허브(welfare-hub.site)에서 이미 고른 쿠키 선택을 따르는 코드. 화면에 들어가는 글자 그대로 돌려 본다.
const { readdirSync } = require('node:fs');
const pages = readdirSync('site').filter((f) => f.endsWith('.html')).map((f) => readFileSync('site/' + f, 'utf8').match(/<script id="privacy-consent-from-hub">([\s\S]*?)<\/script>/)?.[1]);
assert.ok(pages.length > 1 && pages.every((c) => c && c === pages[0]), '모든 쪽에 같은 코드가 있어야 한다');
const code = pages[0];
const run = (search, ref, store = {}) => {
  const url = new URL('https://app.example/p' + search);
  let left = url.search + url.hash;
  const localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
  const history = { state: null, replaceState: (_s, _t, u) => { left = u.replace('/p', ''); } };
  new Function('location', 'document', 'localStorage', 'history', code)(url, { referrer: ref }, localStorage, history);
  return [store['privacy-consent'] ?? null, left];
};

assert.deepStrictEqual(run('?a=1%20b&consent=granted&z=+2#/tool/merge', 'https://welfare-hub.site/'), ['accepted', '?a=1%20b&z=+2#/tool/merge']);
assert.deepStrictEqual(run('?consent=denied', 'https://www.welfare-hub.site/'), ['rejected', '']);
assert.deepStrictEqual(run('?consent=granted', 'https://welfare-hub.site.evil.example/'), [null, '']);
assert.deepStrictEqual(run('?consent=granted', ''), [null, '']);
assert.deepStrictEqual(run('?consent=granted', 'https://welfare-hub.site/', { 'privacy-consent': 'rejected' }), ['rejected', '']);
assert.deepStrictEqual(run('?a=1#x', 'https://welfare-hub.site/'), [null, '?a=1#x']);
console.log('PASS 허브 쿠키 선택 따르기');
