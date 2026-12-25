// 안내 사이트 '검색 연습'이 앱의 검색 규칙과 같게 동작하는지 확인합니다.
const assert = require('node:assert');
const { search } = require('../site/practice.js');
const files = ['직인 날인 대장.hwp', '주민 명단.xlsx', '저장소.txt', '직원 교육.pdf', 'report.pdf']
  .map((name) => ({ name, folder: '', date: '2026-01-01' }));
const names = (q, composing = false) => search(q, composing, files).map((r) => r.file.name).sort();

assert.deepStrictEqual(names('ㅈㅇ'), ['직원 교육.pdf', '직인 날인 대장.hwp']);
assert.strictEqual(names('ㅈ').length, 4);
assert.deepStrictEqual(names('직ㅇ', true), ['직원 교육.pdf', '직인 날인 대장.hwp']);
assert.deepStrictEqual(names('직이', true), ['직인 날인 대장.hwp']);
assert.deepStrictEqual(names('직이'), []);
assert.deepStrictEqual(names('REPORT'), ['report.pdf']);
assert.deepStrictEqual(names('ext:hwp,xlsx'), ['주민 명단.xlsx', '직인 날인 대장.hwp']);
assert.deepStrictEqual(names('직 !교육'), ['직인 날인 대장.hwp']);
assert.deepStrictEqual(names('주민|report'), ['report.pdf', '주민 명단.xlsx']);
// 1.3.32 부터 앱은 초성을 제외·또는과 섞어 쓸 수 있다 (name_query.rs)
assert.deepStrictEqual(names('ㅈㅇ !교육'), ['직인 날인 대장.hwp']);
assert.deepStrictEqual(names('ㅈㅇ !ㄱㅇ'), ['직인 날인 대장.hwp']);
assert.deepStrictEqual(names('ㅈㅁ|report'), ['report.pdf', '주민 명단.xlsx']);
assert.deepStrictEqual(names('ㅈㅇ ext:.pdf'), ['직원 교육.pdf']);
assert.strictEqual(names('!').length, 5);
assert.strictEqual(names('').length, 5);
console.log('site practice search ok');
