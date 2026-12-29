// 휴대폰 원격 검색 화면이 파일 이름을 태그로 실행하지 않고 글자로 보여 주는지 확인합니다.
const assert = require('assert');
const vm = require('vm');
const RemoteServer = require('../src/engine/remote-server');

(async () => {
  const script = new RemoteServer(null).renderMobileHtml().match(/<script>([\s\S]*)<\/script>/)[1];
  const nodes = {};
  const node = () => ({ value: '', textContent: '', innerHTML: '', addEventListener() {} });
  const evil = '<img src=x onerror="alert(1)">';
  const context = vm.createContext({
    document: { getElementById: id => (nodes[id] ||= node()), querySelectorAll: () => [] },
    fetch: async () => ({ json: async () => ({ elapsedMs: 1, results: [{ name: `${evil}.txt`, path: `/tmp/${evil}`, ext: 'txt', size: 1, isDir: false }] }) })
  });
  vm.runInContext(script, context);
  await context.doSearch();
  assert(!nodes.results.innerHTML.includes('<img'), '파일 이름이 태그로 들어갔습니다');
  assert(nodes.results.innerHTML.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;.txt'));
  console.log('PASS remote mobile page escapes file names');
})().catch(error => { console.error(error); process.exit(1); });
