/*
 * 첫 화면의 '검색 연습'. 아래 예시 파일 이름만 거르며, 방문자의 컴퓨터는 읽지 않고
 * 입력한 글자를 저장하거나 보내지 않습니다.
 * 초성·조합 중 글자 규칙은 앱의 src-tauri/src/fastindex.rs(compile_term)를 따릅니다.
 * 앱처럼 제외(!)나 또는(|)을 쓰면 초성 검색은 적용하지 않습니다.
 */
(function (root) {
  'use strict';
  var INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

  var FILES = [
    ['2026년 사업계획서.hwp', '문서\\운영', '2026-11-20'],
    ['2026년 상반기 사업보고서.hwpx', '문서\\운영', '2026-07-08'],
    ['2026 보조금 정산 보고서.xlsx', '문서\\회계', '2026-12-02'],
    ['마을잔치 결과보고.hwp', '지역사업\\마을잔치', '2026-10-14'],
    ['마을잔치 참여 명단.xlsx', '지역사업\\마을잔치', '2026-10-02'],
    ['마을잔치 현수막 시안.png', '지역사업\\마을잔치', '2026-09-18'],
    ['운영위원회 회의록 3차.hwp', '문서\\회의', '2026-09-25'],
    ['운영위원회 회의록 4차 초안.hwp', '문서\\회의', '2026-12-18'],
    ['직원 교육 계획.docx', '인사\\교육', '2026-03-11'],
    ['직인 날인 대장.hwp', '총무', '2026-12-10'],
    ['후원금 수입 지출 내역.xlsx', '문서\\회계', '2026-11-30'],
    ['자원봉사자 활동 확인서 양식.hwpx', '양식', '2026-05-07'],
    ['프로그램 만족도 설문지.docx', '지역사업\\평가', '2026-08-21'],
    ['시설 안전점검표.pdf', '총무\\안전', '2026-12-01']
  ].map(function (f) { return { name: f[0], folder: f[1], date: f[2] }; });

  function parts(c) {
    var o = c.charCodeAt(0) - 0xAC00;
    if (o < 0 || o > 11171) return null;
    return { i: Math.floor(o / 588), m: Math.floor((o % 588) / 28), f: o % 28 };
  }

  function charMatches(q, c, composingLast) {
    var want = INITIALS.indexOf(q);
    if (want >= 0) { var p = parts(c); return c === q || (!!p && p.i === want); }
    if (composingLast) {
      var a = parts(q), b = parts(c);
      if (a && a.f === 0) return !!b && a.i === b.i && a.m === b.m;
    }
    return q === c;
  }

  // 이름 안에서 검색어가 처음 나오는 위치. 없으면 -1.
  function find(name, term, chosung, composing) {
    if (!chosung) return name.indexOf(term);
    for (var s = 0; s + term.length <= name.length; s++) {
      var k = 0;
      while (k < term.length && charMatches(term[k], name[s + k], composing && k === term.length - 1)) k++;
      if (k === term.length) return s;
    }
    return -1;
  }

  function search(query, composing, files) {
    var tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var chosung = !tokens.some(function (t) { return t.indexOf('|') >= 0 || /^[!-]/.test(t); });
    var out = [];
    (files || FILES).forEach(function (file) {
      var name = file.name.toLowerCase();
      var hits = [];
      var rank = 3;
      var ok = tokens.every(function (token, ti) {
        if (token.indexOf('ext:') === 0) {
          var exts = token.slice(4).split(/[,;]/).filter(Boolean);
          return !exts.length || exts.indexOf(name.slice(name.lastIndexOf('.') + 1)) >= 0;
        }
        if (/^[!-]/.test(token)) return token.length === 1 || name.indexOf(token.slice(1)) < 0;
        return token.split('|').filter(Boolean).some(function (term) {
          var at = find(name, term, chosung, composing && ti === tokens.length - 1);
          if (at < 0) return false;
          hits.push([at, at + term.length]);
          rank = Math.min(rank, at === 0 ? 1 : name[at - 1] === ' ' ? 2 : 3);
          return true;
        }) || token === '|';
      });
      if (ok) out.push({ file: file, hits: hits, rank: rank });
    });
    return out.sort(function (a, b) {
      return a.rank - b.rank || (a.file.date < b.file.date ? 1 : a.file.date > b.file.date ? -1 : 0);
    });
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { search: search, FILES: FILES }; return; }

  var input = root.document.getElementById('practice-input');
  if (!input) return;
  var list = document.getElementById('practice-list');
  var count = document.getElementById('practice-count');
  var composing = false;

  function highlight(el, name, hits) {
    var on = [];
    hits.forEach(function (h) { for (var i = h[0]; i < h[1]; i++) on[i] = true; });
    var i = 0;
    while (i < name.length) {
      var marked = !!on[i], j = i;
      while (j < name.length && !!on[j] === marked) j++;
      var node = document.createTextNode(name.slice(i, j));
      if (marked) { var m = document.createElement('mark'); m.appendChild(node); node = m; }
      el.appendChild(node);
      i = j;
    }
  }

  function render() {
    var results = search(input.value, composing);
    list.textContent = '';
    results.forEach(function (r) {
      var li = document.createElement('li');
      var text = document.createElement('span');
      var name = document.createElement('b');
      var folder = document.createElement('small');
      var time = document.createElement('time');
      highlight(name, r.file.name, r.hits);
      folder.textContent = r.file.folder;
      time.dateTime = r.file.date;
      time.textContent = r.file.date.replace(/-/g, '.');
      text.appendChild(name); text.appendChild(folder);
      li.appendChild(text); li.appendChild(time);
      list.appendChild(li);
    });
    count.textContent = results.length
      ? '예시 파일 ' + FILES.length + '개 중 ' + results.length + '개'
      : '맞는 파일이 없습니다. 검색어를 줄여 보세요.';
  }

  input.addEventListener('input', render);
  input.addEventListener('compositionstart', function () { composing = true; });
  input.addEventListener('compositionend', function () { composing = false; render(); });
  Array.prototype.forEach.call(document.querySelectorAll('[data-try]'), function (button) {
    button.addEventListener('click', function () { input.value = button.getAttribute('data-try'); composing = false; render(); });
  });
  render();
})(typeof window !== 'undefined' ? window : this);
