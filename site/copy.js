// 다운로드 페이지의 복사·인쇄 버튼과 휴대폰 안내. 아무것도 저장하거나 보내지 않습니다.
(function () {
  var ua = navigator.userAgent || '';
  // 아이패드는 자기를 Macintosh 라고 알리므로 여러 손가락 터치로 가려낸다.
  if (/Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    var note = document.getElementById('phone-note');
    if (note) note.hidden = false;
  }

  function fallback(text) {
    var area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) {}
    area.remove();
    return ok;
  }

  Array.prototype.forEach.call(document.querySelectorAll('[data-copy],[data-copy-from]'), function (button) {
    button.addEventListener('click', function () {
      var from = document.getElementById(button.getAttribute('data-copy-from'));
      var text = from ? from.textContent : button.getAttribute('data-copy');
      var state = button.parentNode.querySelector('.copy-state');
      function done(ok) { state.textContent = ok ? '복사했습니다.' : '복사하지 못했습니다. 글을 길게 누르거나 끌어서 복사해 주세요.'; }
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(fallback(text)); });
      else done(fallback(text));
    });
  });

  var print = document.getElementById('print-guide');
  if (print) print.addEventListener('click', function () { window.print(); });
})();
