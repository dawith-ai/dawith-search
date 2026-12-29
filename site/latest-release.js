/*
 * Fills elements marked with data-latest="..." from the GitHub releases,
 * so a new release shows up here without editing the site.
 * The static HTML holds fallback values; on any failure nothing changes.
 *
 * Windows and Mac are released separately, each with its own version:
 *   v1.3.35      Windows and Linux
 *   mac-v1.3.35  Mac (up to v1.3.34 the DMG was attached to the v release)
 *
 * Keys: version, tag, date, release-url (href)               Windows
 *       win-url (href), win-name, win-size-kb, win-sha256
 *       mac-version, mac-date, mac-release-url (href), mac-url (href), mac-name,
 *       mac-size-kb, mac-size-mb, mac-sha256, mac-status, mac-pending (hidden once a DMG is out)
 *       linux-version, linux-deb-url, linux-rpm-url, linux-appimage-url (href),
 *       Linux names, sizes and sha256
 */
(function () {
  'use strict';

  var API = 'https://api.github.com/repos/dawith-ai/dawith-search/releases?per_page=40';
  var DOWNLOAD_PREFIX = 'https://github.com/dawith-ai/dawith-search/releases/';
  var CACHE_KEY = 'dawith-latest-release:v3';
  var CACHE_MS = 10 * 60 * 1000;
  // Electron publishes the lightweight NSIS web installer. Keep the legacy
  // Tauri filename for older releases so the guide works across both formats.
  var WIN_SETUP = /^(?:Dawith[ .-]Search_[\d.]+_x64-setup\.exe|DawithSearch-[\d.]+-web-setup\.exe)$/;
  // Prefer the lightweight Tauri Universal package over the Electron fallback.
  var MAC_DMG = /^Dawith[ .-]Search_[\d.]+_universal\.dmg$/i;
  // Linux packages are attached by CI a few minutes after the release.
  var LINUX_DEB = /^Dawith\.Search_[\d.]+_amd64\.deb$/;
  var LINUX_RPM = /^Dawith\.Search-[\d.]+-\d+\.x86_64\.rpm$/;
  var LINUX_APPIMAGE = /^Dawith\.Search_[\d.]+_amd64\.AppImage$/;

  function readCache() {
    try {
      var raw = sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      var cached = JSON.parse(raw);
      if (!cached || Date.now() - cached.savedAt > CACHE_MS) return null;
      return cached.release;
    } catch (e) {
      return null;
    }
  }

  function writeCache(release) {
    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), release: release }));
    } catch (e) {}
  }

  // Keep only the fields we use, and only values we trust.
  function pickRelease(data) {
    if (!data || typeof data.tag_name !== 'string') return null;
    var tag = data.tag_name;
    if (data.draft || data.prerelease || !/^(?:mac-)?v?\d+(\.\d+)+$/.test(tag)) return null;
    function pickAsset(test) {
      var assets = Array.isArray(data.assets) ? data.assets : [];
      for (var i = 0; i < assets.length; i++) {
        var a = assets[i];
        if (!a || typeof a.name !== 'string' || !test.test(a.name)) continue;
        if (typeof a.browser_download_url !== 'string' || a.browser_download_url.indexOf(DOWNLOAD_PREFIX) !== 0) continue;
        var sha = typeof a.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(a.digest) ? a.digest.slice(7).toLowerCase() : '';
        return { name: a.name, url: a.browser_download_url, size: typeof a.size === 'number' ? a.size : 0, sha256: sha };
      }
      return null;
    }
    var htmlUrl = typeof data.html_url === 'string' && data.html_url.indexOf(DOWNLOAD_PREFIX) === 0 ? data.html_url : '';
    return {
      tag: tag,
      version: tag.replace(/^(?:mac-)?v/, ''),
      macOnly: /^mac-/.test(tag),
      publishedAt: typeof data.published_at === 'string' ? data.published_at : '',
      htmlUrl: htmlUrl,
      win: pickAsset(WIN_SETUP),
      mac: pickAsset(MAC_DMG),
      deb: pickAsset(LINUX_DEB),
      rpm: pickAsset(LINUX_RPM),
      appimage: pickAsset(LINUX_APPIMAGE)
    };
  }

  function newer(a, b) {
    var x = a.version.split('.').map(Number);
    var y = b.version.split('.').map(Number);
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    }
    return false;
  }

  // The newest Windows release and the newest Mac release, each with its own version.
  function pickLatest(list) {
    var win = null;
    var mac = null;
    (Array.isArray(list) ? list : []).forEach(function (data) {
      var release = pickRelease(data);
      if (!release) return;
      if (release.win && !release.macOnly && (!win || newer(release, win))) win = release;
      if (release.mac && (!mac || newer(release, mac) || (release.macOnly && !mac.macOnly && !newer(mac, release)))) mac = release;
    });
    if (!win) return null;
    win.mac = mac && mac.mac;
    win.macVersion = mac ? mac.version : '';
    win.macPublishedAt = mac ? mac.publishedAt : '';
    win.macHtmlUrl = mac ? mac.htmlUrl : '';
    return win;
  }

  function formatDate(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    try {
      var parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
      var p = {};
      for (var i = 0; i < parts.length; i++) p[parts[i].type] = parts[i].value;
      if (p.year && p.month && p.day) return p.year + '년 ' + p.month + '월 ' + p.day + '일';
    } catch (e) {}
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
  }

  function kb(size) {
    return Math.round(size / 1024).toLocaleString('ko-KR') + ' KB';
  }

  function mb(size) {
    return (size / 1024 / 1024).toFixed(1) + ' MB';
  }

  function apply(release) {
    var win = release.win;
    var mac = release.mac;
    var dmgVersion = release.macVersion;
    var values = {
      version: release.version,
      tag: release.tag,
      date: formatDate(release.publishedAt),
      'win-name': win && win.name,
      'win-size-kb': win && win.size ? kb(win.size) : '',
      'win-sha256': win && win.sha256,
      'mac-name': mac && mac.name,
      'mac-version': dmgVersion,
      'mac-date': formatDate(release.macPublishedAt),
      'mac-size-kb': mac && mac.size ? kb(mac.size) : '',
      'mac-size-mb': mac && mac.size ? mb(mac.size) : '',
      'mac-sha256': mac && mac.sha256,
      'linux-version': release.deb ? release.version : '',
      'linux-deb-name': release.deb && release.deb.name,
      'linux-rpm-name': release.rpm && release.rpm.name,
      'linux-appimage-name': release.appimage && release.appimage.name,
      'linux-deb-sha256': release.deb && release.deb.sha256,
      'linux-rpm-sha256': release.rpm && release.rpm.sha256,
      'linux-appimage-sha256': release.appimage && release.appimage.sha256,
      'linux-deb-size': release.deb && release.deb.size ? mb(release.deb.size) : '',
      'linux-rpm-size': release.rpm && release.rpm.size ? mb(release.rpm.size) : '',
      'linux-appimage-size': release.appimage && release.appimage.size ? mb(release.appimage.size) : ''
    };
    var links = {
      'win-url': win && win.url,
      'mac-url': mac && mac.url,
      'linux-deb-url': release.deb && release.deb.url,
      'linux-rpm-url': release.rpm && release.rpm.url,
      'linux-appimage-url': release.appimage && release.appimage.url,
      'release-url': release.htmlUrl,
      'mac-release-url': release.macHtmlUrl
    };

    function updateLink(el, url) {
      if (!url) return;
      el.setAttribute('href', url);
      el.removeAttribute('aria-disabled');
      el.classList.remove('mac-unavailable');
    }

    // The quick-start button on the home page copies the Windows card's href
    // when the OS is detected; follow it to the new installer.
    var quick = document.getElementById('os-download');
    var nodes = document.querySelectorAll('[data-latest]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var key = el.getAttribute('data-latest');
      if (key === 'mac-pending') {
        el.hidden = !!mac;
      } else if (Object.prototype.hasOwnProperty.call(links, key)) {
        updateLink(el, links[key]);
      } else if (values[key]) {
        el.textContent = values[key];
      } else if (key === 'mac-status' && mac) {
        el.textContent = 'v' + dmgVersion + ' · Universal';
      }
    }

    var detectedOs = document.documentElement.getAttribute('data-detected-os');
    if (quick && detectedOs === 'windows' && win) quick.setAttribute('href', win.url);
    if (quick && detectedOs === 'mac') {
      quick.setAttribute('href', mac ? mac.url : './download.html#macos-open');
      quick.textContent = mac ? 'macOS용 설치 파일 받기' : 'macOS 설치 안내 보기';
    }
    document.documentElement.setAttribute('data-latest-loaded', release.tag);
  }

  function run() {
    var cached = readCache();
    if (cached) {
      apply(cached);
      return;
    }
    if (!window.fetch) return;
    var controller = window.AbortController ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 8000) : null;
    fetch(API, { headers: { Accept: 'application/vnd.github+json' }, signal: controller ? controller.signal : undefined })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var release = pickLatest(data);
        if (!release) return;
        writeCache(release);
        apply(release);
      })
      .catch(function () {})
      .then(function () {
        if (timer) clearTimeout(timer);
      });
  }

  if (typeof module !== 'undefined') {
    module.exports = { pickLatest: pickLatest };
    return;
  }
  try {
    run();
  } catch (e) {}
})();
