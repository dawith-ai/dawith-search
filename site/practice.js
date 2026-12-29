/*
 * 첫 화면의 '검색 연습'. 아래 예시 파일 이름만 거르며, 방문자의 컴퓨터는 읽지 않고
 * 입력한 글자를 저장하거나 보내지 않습니다.
 * 초성·조합 중 글자·제외(!)·또는(|) 규칙은 앱의 src-tauri/src/fastindex.rs(compile_term)와
 * name_query.rs(Clause)를 따릅니다. 초성은 다른 조건과 섞어 쓸 수 있습니다(1.3.32부터).
 */
(function (root) {
  'use strict';
  var INITIALS = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

  var DAY = 24 * 60 * 60 * 1000;
  var today = new Date();
  var YEAR = today.getFullYear();

  // 지어낸 파일. 셋째 값은 며칠 전에 고쳤는지이다. 연도와 날짜는 늘 오늘을 기준으로 만든다.
  var FILES = [
    [YEAR + '년 사업계획서.hwp', '문서\\운영', 40],
    [YEAR + '년 사업보고서.hwpx', '문서\\운영', 9],
    [YEAR + ' 보조금 정산 보고서.xlsx', '문서\\회계', 28],
    ['마을잔치 결과보고.hwp', '지역사업\\마을잔치', 77],
    ['마을잔치 참여 명단.xlsx', '지역사업\\마을잔치', 89],
    ['마을잔치 현수막 시안.png', '지역사업\\마을잔치', 103],
    ['운영위원회 회의록 3차.hwp', '문서\\회의', 96],
    ['운영위원회 회의록 4차 초안.hwp', '문서\\회의', 12],
    ['직원 교육 계획.docx', '인사\\교육', 294],
    ['직인 날인 대장.hwp', '총무', 20],
    ['후원금 수입 지출 내역.xlsx', '문서\\회계', 30],
    ['자원봉사자 활동 확인서 양식.hwpx', '양식', 237],
    ['프로그램 만족도 설문지.docx', '지역사업\\평가', 131],
    ['시설 안전점검표.pdf', '총무\\안전', 29]
  ].map(function (f) {
    var d = new Date(today.getTime() - f[2] * DAY);
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    return { name: f[0], folder: f[1], date: d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) };
  });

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
  function find(name, term, composing) {
    for (var s = 0; s + term.length <= name.length; s++) {
      var k = 0;
      while (k < term.length && charMatches(term[k], name[s + k], composing && k === term.length - 1)) k++;
      if (k === term.length) return s;
    }
    return -1;
  }

  function search(query, composing, files) {
    var tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    var out = [];
    (files || FILES).forEach(function (file) {
      var name = file.name.toLowerCase();
      var hits = [];
      var rank = 3;
      var ok = tokens.every(function (token, ti) {
        if (token.indexOf('ext:') === 0) {
          var exts = token.slice(4).split(/[,;]/).filter(Boolean).map(function (e) { return e.replace(/^\.+/, ''); });
          return !exts.length || exts.indexOf(name.slice(name.lastIndexOf('.') + 1)) >= 0;
        }
        var terms = token.split('|').filter(function (t) { return t && !/^[!-]$/.test(t); });
        return !terms.length || terms.some(function (term) {
          if (/^[!-]/.test(term)) return find(name, term.slice(1), false) < 0;
          var at = find(name, term, composing && ti === tokens.length - 1);
          if (at < 0) return false;
          hits.push([at, at + term.length]);
          rank = Math.min(rank, at === 0 ? 1 : name[at - 1] === ' ' ? 2 : 3);
          return true;
        });
      });
      if (ok) out.push({ file: file, hits: hits, rank: rank });
    });
    return out.sort(function (a, b) {
      return a.rank - b.rank || (a.file.date < b.file.date ? 1 : a.file.date > b.file.date ? -1 : 0);
    });
  }

  // 붙여 쓴 말은 앱도 찾지 못한다. 띄어 쓰면 나오는 이름이 있을 때만 어떻게 띄어 쓰는지 알려 준다.
  function spaced(query, files) {
    var tokens = query.trim().toLowerCase().split(/\s+/).filter(function (t) { return t && !/[:|!*?]|^-/.test(t); });
    var list = files || FILES;
    for (var t = 0; t < tokens.length; t++) {
      for (var f = 0; f < list.length; f++) {
        var name = list[f].name, at = [], joined = '';
        for (var i = 0; i < name.length; i++) if (name[i] !== ' ') { at.push(i); joined += name[i].toLowerCase(); }
        var p = joined.indexOf(tokens[t]);
        if (p < 0) continue;
        var part = name.slice(at[p], at[p + tokens[t].length - 1] + 1);
        if (part.indexOf(' ') >= 0) return part;
      }
    }
    return '';
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { search: search, spaced: spaced, FILES: FILES }; return; }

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
    var hint = results.length ? '' : spaced(input.value);
    count.textContent = results.length
      ? '예시 파일 ' + FILES.length + '개 중 ' + results.length + '개'
      : hint
        ? '맞는 파일이 없습니다. 붙여 쓴 말은 앱에서도 못 찾습니다. ‘' + hint + '’처럼 띄어 써 보세요.'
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
