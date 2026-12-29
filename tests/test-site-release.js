// 안내 사이트가 Windows 와 Mac 의 새 버전을 따로 고르는지 확인합니다.
const assert = require('node:assert');
const { pickLatest } = require('../site/latest-release.js');
const url = (tag, name) => ({ name, browser_download_url: `https://github.com/dawith-ai/dawith-search/releases/download/${tag}/${name}`, size: 1 });
const both = (v) => ({ tag_name: `v${v}`, published_at: '2026-12-25T00:00:00Z', assets: [url(`v${v}`, `Dawith-Search_${v}_x64-setup.exe`), url(`v${v}`, `Dawith.Search_${v}_universal.dmg`)] });
const win = (v) => ({ tag_name: `v${v}`, published_at: '2027-01-05T00:00:00Z', assets: [url(`v${v}`, `Dawith-Search_${v}_x64-setup.exe`)] });
const mac = (v, more) => ({ tag_name: `mac-v${v}`, published_at: '2027-01-09T00:00:00Z', assets: [url(`mac-v${v}`, `Dawith.Search_${v}_universal.dmg`)], ...more });
const got = (list) => { const r = pickLatest(list); return r && [r.version, r.macVersion, r.mac && r.mac.url.split('/').pop()]; };

assert.deepStrictEqual(got([both('1.3.34'), both('1.3.33')]), ['1.3.34', '1.3.34', 'Dawith.Search_1.3.34_universal.dmg']);
// 한쪽만 새로 나와도 다른 쪽은 그대로다
assert.deepStrictEqual(got([mac('1.3.36'), both('1.3.34')]), ['1.3.34', '1.3.36', 'Dawith.Search_1.3.36_universal.dmg']);
assert.deepStrictEqual(got([win('1.4.0'), mac('1.3.36'), both('1.3.34')]), ['1.4.0', '1.3.36', 'Dawith.Search_1.3.36_universal.dmg']);
assert.deepStrictEqual(got([win('1.3.35'), both('1.3.34')]), ['1.3.35', '1.3.34', 'Dawith.Search_1.3.34_universal.dmg']);
// 1.3.9 보다 1.3.10 이 새 버전이고, 초안·시험판은 보이지 않는다
assert.deepStrictEqual(got([both('1.3.9'), both('1.3.10')])[0], '1.3.10');
assert.deepStrictEqual(got([mac('1.3.40', { draft: true }), mac('1.3.41', { prerelease: true }), both('1.3.34')])[1], '1.3.34');
// 파일이 아직 안 붙은 릴리스는 건너뛴다
assert.deepStrictEqual(got([{ tag_name: 'v1.3.35', assets: [] }, both('1.3.34')])[0], '1.3.34');
assert.strictEqual(pickLatest([]), null);
assert.strictEqual(pickLatest({ message: 'rate limit' }), null);
console.log('site release picker ok');
