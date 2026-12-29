// 예시 속 연도를 올해로 바꾼다. HTML 에 적힌 값은 스크립트가 없을 때 보인다.
(function () {
  'use strict';
  var year = String(new Date().getFullYear());
  document.querySelectorAll('[data-year]').forEach(function (el) { el.textContent = year; });
  document.querySelectorAll('[data-year-attr]').forEach(function (el) {
    var name = el.getAttribute('data-year-attr');
    el.setAttribute(name, el.getAttribute(name).replace(/\b20\d\d\b/, year));
  });
})();
