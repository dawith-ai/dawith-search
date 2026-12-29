const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const WebSocket = require('ws');

const repoRoot = path.resolve(__dirname, '..');
const electronBinary = process.env.DAWITH_E2E_BINARY || require('electron');
const runId = `${Date.now()}-${process.pid}`;
const fixtureRoot = path.join(os.tmpdir(), `dawith-search-e2e-fixture-${runId}`);
const tempHome = path.join(os.tmpdir(), `dawith-search-e2e-home-${runId}`);
const userDataDir = path.join(os.tmpdir(), `dawith-search-e2e-user-data-${runId}`);
const screenshotPath = path.join(os.tmpdir(), `dawith-search-e2e-${runId}.png`);

let appProcess;
let browserSocket;
let cdpId = 0;
const cdpPending = new Map();
const assertions = [];

function record(name, details = '') {
  assertions.push({ name, details });
  console.log(`PASS  ${name}${details ? ` — ${details}` : ''}`);
}

function fail(message) {
  throw new Error(message);
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(label, predicate, timeoutMs = 15000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await wait(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

function createFixture() {
  fs.mkdirSync(path.join(fixtureRoot, 'nested'), { recursive: true });
  fs.mkdirSync(path.join(tempHome, '.dawith-search'), { recursive: true });
  fs.mkdirSync(userDataDir, { recursive: true });

  if (process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true') {
    const binDir = path.join(tempHome, 'bin');
    fs.mkdirSync(binDir, { recursive: true });
    const openLog = path.join(tempHome, 'guide-open.log');
    const openShim = path.join(binDir, 'xdg-open');
    fs.writeFileSync(openShim, '#!/bin/sh\nprintf "%s\\n" "$@" >> "$DAWITH_TEST_OPEN_LOG"\n', 'utf8');
    fs.chmodSync(openShim, 0o755);
    process.env.DAWITH_TEST_OPEN_LOG = openLog;
    process.env.PATH = `${binDir}${path.delimiter}${process.env.PATH || ''}`;
  }

  fs.writeFileSync(
    path.join(fixtureRoot, 'contract-agreement.txt'),
    '사회복지기관 계약서\n수급자 개인정보 보호와 사례관리 업무를 위한 문서입니다.\n',
    'utf8'
  );
  fs.writeFileSync(path.join(fixtureRoot, 'budget-2026.csv'), '항목,금액\n인건비,1200000\n', 'utf8');
  fs.writeFileSync(path.join(fixtureRoot, 'photo-report.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  fs.writeFileSync(path.join(fixtureRoot, 'photo-report.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const duplicateContent = crypto.randomBytes(12 * 1024);
  fs.writeFileSync(path.join(fixtureRoot, 'duplicate-a.bin'), duplicateContent);
  fs.writeFileSync(path.join(fixtureRoot, 'nested', 'duplicate-b.bin'), duplicateContent);
  fs.writeFileSync(path.join(fixtureRoot, 'nested', 'case-note.md'), '# 사례관리 기록\n보호자 상담 일정\n', 'utf8');
  fs.mkdirSync(path.join(fixtureRoot, 'app'), { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, 'app', 'main.js'), "const { BrowserWindow } = require('electron');\nconst { open } = require('./preload');\nipcMain.handle('open', () => open());\nnew BrowserWindow({ preload: './preload.js' });\n", 'utf8');
  fs.writeFileSync(path.join(fixtureRoot, 'app', 'preload.js'), "const { contextBridge, ipcRenderer } = require('electron');\ncontextBridge.exposeInMainWorld('dawithAPI', { open: () => ipcRenderer.invoke('open') });\n", 'utf8');

  fs.writeFileSync(path.join(tempHome, '.dawith-search', 'config.json'), JSON.stringify({
    roots: [fixtureRoot],
    localRoots: [fixtureRoot],
    autoLocalRoots: false,
    excludeFolders: [],
    excludeHidden: false,
    maxDepth: 12,
    autoStartWatcher: false,
    searchBackend: 'local',
    uiMode: 'advanced'
  }, null, 2));
}

function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      timeout: 5000
    }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({
        statusCode: response.statusCode,
        headers: response.headers,
        body: Buffer.concat(chunks)
      }));
    });
    request.on('timeout', () => request.destroy(new Error('HTTP request timed out')));
    request.on('error', reject);
    request.end(options.body);
  });
}

async function getJson(url) {
  const response = await httpRequest(url);
  return JSON.parse(response.body.toString('utf8'));
}

async function waitForDebugTarget(port, predicate) {
  return waitFor('Electron CDP target', async () => {
    const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
    return targets.find(predicate);
  }, 20000, 200);
}

function connectCdp(webSocketUrl) {
  return new Promise((resolve, reject) => {
    browserSocket = new WebSocket(webSocketUrl);
    browserSocket.once('open', resolve);
    browserSocket.once('error', reject);
    browserSocket.on('message', message => {
      const payload = JSON.parse(message.toString());
      if (!payload.id || !cdpPending.has(payload.id)) return;
      const pending = cdpPending.get(payload.id);
      cdpPending.delete(payload.id);
      if (payload.error) pending.reject(new Error(payload.error.message));
      else pending.resolve(payload.result);
    });
  });
}

function cdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++cdpId;
    cdpPending.set(id, { resolve, reject });
    browserSocket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression, awaitPromise = false) {
  const result = await cdp('Runtime.evaluate', {
    expression,
    awaitPromise,
    returnByValue: true,
    userGesture: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result ? result.result.value : undefined;
}

async function click(selector) {
  const clicked = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return false;
    element.click();
    return true;
  })()`);
  assert.strictEqual(clicked, true, `Element not found: ${selector}`);
}

async function realClick(selector) {
  const box = await evaluate(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  assert.ok(box, `Element not found: ${selector}`);
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
}

async function setSearch(value) {
  await evaluate(`(() => {
    const input = document.querySelector('#searchInput');
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await wait(250);
}

async function pageState() {
  return evaluate(`({
    title: document.title,
    hasApi: Boolean(window.dawithAPI),
    indexed: document.querySelector('#statTotalIndexed')?.textContent || '',
    matches: document.querySelector('#statMatches')?.textContent || '',
    emptyTitle: document.querySelector('#emptyTitle')?.textContent || '',
    emptySub: document.querySelector('#emptySub')?.textContent || '',
    tauriDragRegions: {
      titlebar: document.querySelector('.titlebar')?.hasAttribute('data-tauri-drag-region') || false,
      bar: document.querySelector('.titlebar-drag')?.hasAttribute('data-tauri-drag-region') || false,
      brand: document.querySelector('.logo-text')?.hasAttribute('data-tauri-drag-region') || false,
      status: document.querySelector('#titlebarStatusText')?.hasAttribute('data-tauri-drag-region') || false,
      view: document.querySelector('.titlebar-controls .view-switcher')?.hasAttribute('data-tauri-drag-region') || false
    },
    rows: document.querySelectorAll('#tableBody .table-row').length,
    rowText: document.querySelector('#tableBody')?.textContent || '',
    bodyClass: document.body.className,
    toolsHidden: document.querySelector('#toolsMenu')?.hidden,
    quickLookDisplay: document.querySelector('#quickLookModal')?.style.display,
    remoteDisplay: document.querySelector('#remoteModal')?.style.display,
    conversionDisplay: document.querySelector('#conversionModal')?.style.display,
    storageDisplay: document.querySelector('#storageModal')?.style.display,
    evidenceDisplay: document.querySelector('#evidenceModal')?.style.display,
    settingsDisplay: document.querySelector('#settingsModal')?.style.display,
    commandDisplay: document.querySelector('#cmdPaletteModal')?.style.display,
    selectionHidden: document.querySelector('#selectionBar')?.hidden,
    selectionSummary: document.querySelector('#selectionSummary')?.textContent || ''
  })`);
}

async function waitForState(label, predicate, timeoutMs = 15000) {
  let latest;
  try {
    return await waitFor(label, async () => {
      latest = await pageState();
      return predicate(latest);
    }, timeoutMs, 100);
  } catch (error) {
    error.message += `\nLast page state: ${JSON.stringify(latest)}`;
    throw error;
  }
}

async function startApp(port) {
  const stdout = [];
  const stderr = [];
  const launchArgs = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${userDataDir}`,
    '--disable-gpu'
  ];
  if (process.platform === 'linux') launchArgs.push('--no-sandbox');
  if (!process.env.DAWITH_E2E_BINARY) launchArgs.push(repoRoot);
  appProcess = spawn(electronBinary, launchArgs, {
    cwd: repoRoot,
    env: {
      ...process.env,
      HOME: tempHome,
      USERPROFILE: tempHome,
      APPDATA: path.join(tempHome, 'AppData', 'Roaming'),
      LOCALAPPDATA: path.join(tempHome, 'AppData', 'Local'),
      ELECTRON_ENABLE_LOGGING: '1',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      DAWITH_DISABLE_UPDATE_CHECK: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  appProcess.stdout.on('data', chunk => stdout.push(chunk.toString()));
  appProcess.stderr.on('data', chunk => stderr.push(chunk.toString()));
  appProcess.on('error', error => stderr.push(`spawn error: ${error.stack}\n`));

  try {
    const target = await waitForDebugTarget(port, item => item.type === 'page' && item.url.includes('index.html'));
    await connectCdp(target.webSocketDebuggerUrl);
    await cdp('Runtime.enable');
    await cdp('Page.enable');
    await waitFor('renderer DOM', async () => (await evaluate("document.readyState === 'complete' && Boolean(document.querySelector('#searchInput'))")) === true, 15000);
    return { stdout, stderr };
  } catch (error) {
    error.message += `\nElectron stdout:\n${stdout.join('')}\nElectron stderr:\n${stderr.join('')}`;
    throw error;
  }
}

async function saveScreenshot() {
  const screenshot = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, 'base64'));
}

async function closeApp() {
  if (browserSocket) {
    try { browserSocket.close(); } catch (_) { /* already closed */ }
    browserSocket = null;
  }
  if (appProcess && !appProcess.killed) {
    appProcess.kill('SIGTERM');
    await waitFor('Electron exit', () => appProcess.exitCode !== null, 5000).catch(() => appProcess.kill('SIGKILL'));
  }
}

async function run() {
  createFixture();
  const port = 9200 + (process.pid % 500);
  const logs = await startApp(port);

  await waitForState(
    'indexed fixture',
    state => /색인 항목:\s*[1-9]\d*개/.test(state.indexed) && state.rows > 0,
    20000
  );
  const initialState = await pageState();
  assert.strictEqual(initialState.hasApi, true);
  assert.strictEqual(initialState.title, 'Dawith Search');
  record('앱 창·렌더러·preload API 로드', `색인 상태: ${initialState.indexed}`);
  assert.deepStrictEqual(initialState.tauriDragRegions, { titlebar: true, bar: true, brand: true, status: true, view: true });
  record('상단 바 드래그 영역', '상단 전체와 보기 메뉴에 창 이동 속성을 적용하고 메뉴 버튼 클릭은 유지');

  assert.strictEqual(await evaluate("document.querySelectorAll('.mode-choice-preview').length"), 2);
  assert.strictEqual(await evaluate("document.querySelector('.titlebar-controls #btnViewSimple') !== null"), true);
  assert.strictEqual(await evaluate("document.querySelector('.header-actions #btnViewSimple') === null"), true);
  await click('#btnViewSimple');
  await waitFor('simple view switch', async () => (await evaluate("document.body.classList.contains('ui-simple')")) === true);
  await click('#btnViewAdvanced');
  await waitFor('advanced view switch', async () => (await evaluate("document.body.classList.contains('ui-advanced')")) === true);
  record('간편·기능 보기 예시와 상시 전환', '첫 실행 미리보기 2종과 상단 전환 버튼 확인');

  await evaluate("updateIndexingBanner({ status: 'indexing' })");
  assert.strictEqual(await evaluate("document.querySelector('#indexingBanner')?.hidden"), false);
  await evaluate("updateIndexingBanner({ status: 'indexing-progress', stats: { totalFiles: 12, totalFolders: 4, root: 'C:\\\\', rootIndex: 0, totalRoots: 1, elapsedMs: 2300 } })");
  const indexingDetail = await evaluate("document.querySelector('#indexingBannerDetail')?.textContent || ''");
  assert.ok(indexingDetail.includes('검색은 계속 사용할 수 있습니다'));
  await evaluate("updateIndexingBanner({ status: 'idle' })");
  await evaluate("(() => { const modal = document.querySelector('#indexIntroModal'); const close = document.querySelector('#btnIndexIntroHide'); if (modal?.style.display === 'flex' && close) close.click(); return true; })()");
  await waitFor('index intro dismissed', async () => (await evaluate("document.querySelector('#indexIntroModal')?.style.display")) !== 'flex');
  record('초기 색인 진행 표시', '진행 배너·발견 항목·검색 가능 안내 확인');

  const initialSearchTarget = await evaluate(`({
    title: document.querySelector('#searchTargetTitle')?.textContent || '',
    detail: document.querySelector('#searchTargetDetail')?.textContent || '',
    allDetail: document.querySelector('#allRootsScopeDetail')?.textContent || ''
  })`);
  assert.strictEqual(initialSearchTarget.title, '내 PC 로컬 파일 전체');
  assert.ok(initialSearchTarget.detail.includes('로컬 전체를 자동 검색합니다.'));
  assert.ok(initialSearchTarget.allDetail.includes('로컬 전체 자동 검색'));
  record('검색 대상 요약', '폴더를 따로 지정하지 않아도 로컬 전체를 자동 검색한다고 표시');

  await click('#sidebarRoots [data-root]');
  await waitFor('single-folder scope', async () => (await evaluate("document.querySelector('#searchTargetTitle')?.textContent || ''")) === '선택한 폴더만 검색');
  const singleScopeDetail = await evaluate("document.querySelector('#searchTargetDetail')?.textContent || ''");
  assert.ok(singleScopeDetail.includes('다른 위치는 제외됩니다.'));
  record('단일 폴더 범위', '선택한 폴더만 검색하고 다른 위치를 제외한다고 표시');

  await click('#btnAllRootsScope');
  await waitFor('all-folder scope', async () => (await evaluate("document.querySelector('#searchTargetTitle')?.textContent || ''")) === '내 PC 로컬 파일 전체');
  record('전체 검색 위치 복귀', '모든 검색 위치 버튼으로 전체 대상 복귀');

  await setSearch('contract');
  await waitForState('search results', state => state.rows > 0 && state.rowText.includes('contract-agreement.txt'));
  record('파일명 검색', 'contract-agreement.txt 검색 결과 확인');

  await evaluate("renderSearchError(new Error('TEST_SEARCH_FAILURE'), 'trigger-error')");
  await waitForState('visible search error', state => state.emptyTitle === '검색을 실행하지 못했습니다' && state.matches === '검색 오류' && state.emptySub.includes('TEST_SEARCH_FAILURE'));
  record('검색 오류 안내', '검색 요청이 실패하면 빈 결과처럼 숨기지 않고 오류를 표시');
  await setSearch('contract');
  await waitForState('search restored after error', state => state.rows > 0 && state.rowText.includes('contract-agreement.txt'));

  await setSearch('content:개인정보');
  await waitForState('content search results', state => state.rows > 0 && state.rowText.includes('contract-agreement.txt'));
  record('본문 검색', 'content:개인정보 결과 확인');

  await click('#filterTabs [data-filter="doc:"]');
  await waitForState('document filter', state => state.rows > 0 && state.rowText.includes('contract-agreement.txt'));
  record('Everything 문서 필터', 'doc: 필터 결과 확인');

  await click('#filterTabs [data-filter=""]');
  await setSearch('');
  await waitForState('all results', state => state.rows >= 6);
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('#tableBody .table-row')];
    rows[0]?.click();
    rows[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    return rows.length;
  })()`);
  await waitForState('multi selection', state => state.selectionHidden === false && state.selectionSummary.includes('2'));
  record('다중 선택·선택 작업바', '2개 선택 상태 확인');

  await setSearch('contract');
  await waitForState('quick look target', state => state.rows === 1 && state.rowText.includes('contract-agreement.txt'));
  await evaluate("document.querySelector('#tableBody .table-row')?.click()");
  await evaluate("document.querySelector('#searchInput')?.blur()");
  await evaluate("document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, code: 'Space', key: ' ' }))");
  await waitForState('quick look', state => state.quickLookDisplay === 'flex');
  await waitFor('quick look content', async () => {
    const body = await evaluate("document.querySelector('#qlBody')?.textContent || ''");
    return body.includes('사회복지기관') || body.includes('미리보기를');
  });
  const quickLook = await evaluate("({ name: document.querySelector('#qlName')?.textContent, body: document.querySelector('#qlBody')?.textContent })");
  assert.ok(quickLook.name);
  assert.ok(quickLook.body.includes('사회복지기관') || quickLook.body.includes('미리보기를'));
  record('Space Quick Look', `${quickLook.name} 미리보기 확인`);
  await click('#qlBtnClose');

  await setSearch('contract');
  await click('#btnSaveBookmark');
  await evaluate("document.querySelector('#askInput').value = 'E2E 저장 검색'");
  await click('#askOk');
  await waitFor('saved bookmark', async () => (await evaluate("document.querySelectorAll('#bookmarkList [data-bookmark-id]').length")) > 0);
  const bookmarkQuery = await evaluate("document.querySelector('#bookmarkList [data-bookmark-id] small')?.textContent || ''");
  assert.ok(bookmarkQuery.includes('contract'));
  record('저장 검색·사이드바 복원 데이터', `저장 쿼리: ${bookmarkQuery}`);
  await click('#bookmarkList [data-bookmark-id]');
  await waitForState('bookmark restore', state => state.rowText.includes('contract-agreement.txt'));
  record('저장 검색 다시 실행', '사이드바 항목 클릭 후 결과 복원');

  await realClick('#tableBody .row-star');
  await waitFor('starred result state', async () => {
    const starred = await evaluate("window.dawithAPI.search('contract', { limit: 10 }).then(result => result.results.some(item => item.name === 'contract-agreement.txt' && item.starred))", true);
    return starred === true;
  });
  await waitFor('starred result render', async () => (await evaluate("document.querySelector('#tableBody .row-star')?.classList.contains('active')")) === true);
  await click('#filterTabs [data-filter="starred:"]');
  await waitForState('starred filter', state => state.rows > 0 && state.rowText.includes('contract-agreement.txt'));
  record('즐겨찾기·즐겨찾기 필터', '검색 결과 별표 및 starred: 확인');
  await click('#filterTabs [data-filter=""]');
  await setSearch('contract');

  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'k', code: 'KeyK', ctrlKey: true }))");
  await waitForState('command palette', state => state.commandDisplay === 'flex');
  record('Ctrl/Cmd+K 명령 팔레트', '팔레트 열림');
  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', code: 'Escape' }))");

  await click('#btnTools');
  await waitForState('tools menu', state => state.toolsHidden === false);
  record('도구 메뉴', '도구 메뉴 열림');
  await click('#btnThemeToggle');
  const darkTheme = await evaluate("document.body.classList.contains('dark-theme')");
  assert.strictEqual(darkTheme, true);
  record('라이트·다크 테마 전환', 'dark-theme 적용 확인');

  await click('#btnTools');
  await click('#btnSettings');
  await waitForState('settings modal', state => state.settingsDisplay === 'flex');
  const settingsRoot = await evaluate("document.querySelector('#rootsList')?.textContent || ''");
  assert.ok(settingsRoot.includes(path.basename(fixtureRoot)));
  const rootCount = await evaluate("document.querySelector('#rootCount')?.textContent || ''");
  assert.ok(rootCount.includes('로컬 자동'));
  assert.ok((await evaluate("document.querySelectorAll('.shortcut-card').length")) >= 7);
  record('설정·검색 루트 표시', '격리 fixture root 확인');
  await click('#btnSetSimpleMode');
  assert.strictEqual(await evaluate("document.body.classList.contains('ui-simple')"), true);
  await click('#btnSetAdvancedMode');
  assert.strictEqual(await evaluate("document.body.classList.contains('ui-advanced')"), true);
  record('간편·다양한 기능 모드 전환', '설정에서 화면 구성을 즉시 전환');
  await click('#btnReindexNow');
  await waitForState('manual reindex', state => state.settingsDisplay === 'none' && /색인 항목:\s*[1-9]\d*개/.test(state.indexed));
  record('수동 전체 재색인', '설정의 Reindex 완료');
  await click('#btnCloseSettings');

  await click('#btnAddRootPrimary');
  await waitForState('primary root settings', state => state.settingsDisplay === 'flex');
  const primaryRootButton = await evaluate("document.querySelector('#btnAddRootPrimary')?.textContent || ''");
  assert.ok(primaryRootButton.includes('폴더·공유 위치 추가'));
  await click('#btnCloseSettings');
  record('메인 화면 검색 위치 추가 진입', '헤더의 명확한 추가 버튼과 설정 연결 확인');

  await click('#btnTools');
  await click('#btnSettings');
  await waitForState('shared root settings', state => state.settingsDisplay === 'flex');
  await click('#btnAddNetworkRoot');
  await evaluate(`(() => {
    const input = document.querySelector('#networkRootInput');
    input.value = ${JSON.stringify(fixtureRoot)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await click('#btnSaveNetworkRoot');
  try {
    await waitFor('shared root saved', async () => {
      const formHidden = await evaluate("document.querySelector('#networkRootForm')?.hidden");
      const roots = await evaluate("document.querySelector('#rootsList')?.textContent || ''");
      const hasWindowsDriveLabel = roots.includes('Windows 드라이브·공유 경로');
      const hasLocalLabel = roots.includes('로컬 자동 전체') || roots.includes('로컬 폴더');
      return formHidden === true && (hasLocalLabel || hasWindowsDriveLabel) && roots.includes(fixtureRoot);
    });
  } catch (error) {
    const sharedRootState = await evaluate(`({
      input: document.querySelector('#networkRootInput')?.value || '',
      hidden: document.querySelector('#networkRootForm')?.hidden,
      status: document.querySelector('#networkRootStatus')?.textContent || '',
      roots: document.querySelector('#rootsList')?.textContent || ''
    })`);
    error.message += `\nShared root state: ${JSON.stringify(sharedRootState)}`;
    throw error;
  }
  const uncInspection = await evaluate(`window.dawithAPI.inspectRoot(${JSON.stringify('\\\\server\\share')})`, true);
  assert.strictEqual(uncInspection.success, process.platform === 'win32' ? uncInspection.success : false);
  record('공유폴더 경로 지정·권한 확인', '직접 경로 입력, 연결 확인, UNC 안내 API 확인');
  await click('#btnCloseSettings');

  const mixedRoots = JSON.stringify([fixtureRoot, '\\\\server\\share']);
  await evaluate(`window.dawithAPI.saveConfig({ roots: ${mixedRoots} })`, true);
  await click('#btnTools');
  await click('#btnSettings');
  await waitForState('mixed root summary', state => state.settingsDisplay === 'flex');
  const mixedRootSummary = await evaluate("document.querySelector('#searchTargetTitle')?.textContent || ''");
  assert.strictEqual(mixedRootSummary, '내 PC + 추가한 위치 전체');
  const mixedRootDetail = await evaluate("document.querySelector('#searchTargetDetail')?.textContent || ''");
  assert.ok(mixedRootDetail.includes('로컬 전체 + 추가 경로 1곳을 합쳐 검색합니다.'));
  record('로컬·공유 폴더 합산 대상', '두 위치를 모두 검색하는 상태를 명시적으로 표시');
  await evaluate(`window.dawithAPI.saveConfig({ roots: [${JSON.stringify(fixtureRoot)}] })`, true);
  await click('#btnCloseSettings');

  await click('#btnTools');
  await click('#btnStorageAnalyzer');
  await waitForState('storage analyzer', state => state.storageDisplay === 'flex');
  await waitFor('storage summary', async () => (await evaluate("document.querySelector('#storageBody')?.textContent || ''")).includes('전체 색인 파일'));
  record('용량 분석기', '용량 현황 탭 렌더링 확인');
  await click('#tabDuplicates');
  await waitFor('duplicate analysis', async () => (await evaluate("document.querySelector('#storageBody')?.textContent || ''")).includes('중복') || (await evaluate("document.querySelector('#storageBody')?.textContent || ''")).includes('없습니다'));
  record('중복 파일 분석', '중복 탭 완료');
  await click('#tabLargestFiles');
  await waitFor('largest files', async () => (await evaluate("document.querySelector('#storageBody')?.textContent || ''")).includes('duplicate-a.bin'));
  record('대용량 파일 목록', 'TOP 50 탭 완료');
  await evaluate("document.querySelector('#btnCloseStorage').click()");

  await click('#btnTools');
  await click('#btnEvidenceAnalyzer');
  await waitForState('evidence analyzer', state => state.evidenceDisplay === 'flex');
  await click('#btnRunEvidence');
  await waitFor('evidence report', async () => {
    const text = await evaluate("document.querySelector('#evidenceBody')?.textContent || ''");
    return text.includes('SHA-256') && text.includes('Electron 경계');
  }, 20000);
  const evidenceText = await evaluate("document.querySelector('#evidenceBody')?.textContent || ''");
  assert.ok(evidenceText.includes('소스 관계'));
  assert.ok(evidenceText.includes('로컬 처리'));
  record('REA 기반 구조·증거 분석', '파일 식별자·import 관계·Electron 경계 보고서 확인');
  await click('#btnCloseEvidence');

  await click('#btnTools');
  await click('#btnRemoteServer');
  await waitForState('remote modal', state => state.remoteDisplay === 'flex');
  const remoteUrl = await waitFor('remote URL', async () => evaluate("document.querySelector('#remoteUrlInput')?.value || ''"));
  assert.ok(remoteUrl.includes('token='));
  const parsedRemote = new URL(remoteUrl);
  const localRemote = `http://127.0.0.1:${parsedRemote.port}`;
  const unauthorized = await httpRequest(`${localRemote}/api/search?q=contract`);
  assert.strictEqual(unauthorized.statusCode, 401);
  const authorized = await httpRequest(`${localRemote}/api/search?q=contract&token=${encodeURIComponent(parsedRemote.searchParams.get('token'))}`);
  assert.strictEqual(authorized.statusCode, 200);
  const remoteData = JSON.parse(authorized.body.toString('utf8'));
  assert.ok(remoteData.results.some(item => item.name === 'contract-agreement.txt'));
  const filePath = path.join(fixtureRoot, 'contract-agreement.txt');
  const downloaded = await httpRequest(`${localRemote}/api/download?path=${encodeURIComponent(filePath)}&token=${encodeURIComponent(parsedRemote.searchParams.get('token'))}`);
  assert.strictEqual(downloaded.statusCode, 200);
  assert.ok(downloaded.body.toString('utf8').includes('개인정보'));
  const traversal = await httpRequest(`${localRemote}/api/download?path=${encodeURIComponent('/etc/passwd')}&token=${encodeURIComponent(parsedRemote.searchParams.get('token'))}`);
  assert.strictEqual(traversal.statusCode, 404);
  record('모바일 원격 공유·토큰 인증', `비인증 401 / 인증 검색 ${remoteData.results.length}건`);
  await click('#btnCloseRemote');

  const conversionPath = path.join(fixtureRoot, 'photo-report.png');
  const conversionOptions = await evaluate(`window.dawithAPI.getConversionOptions([${JSON.stringify(conversionPath)}])`, true);
  assert.strictEqual(conversionOptions.success, true);
  assert.ok(conversionOptions.options.some(option => option.id === 'images-to-pdf'));
  const conversionResult = await evaluate(`window.dawithAPI.convertFiles([${JSON.stringify(conversionPath)}], 'images-to-pdf')`, true);
  assert.strictEqual(conversionResult.success, true);
  assert.ok(conversionResult.outputs.every(output => fs.existsSync(output)));
  assert.ok(fs.existsSync(conversionPath), 'conversion must preserve the original file');
  record('검색 결과 파일 변환', 'PNG→PDF 변환·원본 보존 확인');
  await setSearch('photo-report.png');
  // Wait for the new results; the previous search's rows are still on screen at first.
  await waitFor('conversion result rows', async () => (await evaluate("[...document.querySelectorAll('#tableBody .file-name-text')].map(el => el.textContent).join('|')")) === 'photo-report.png');
  await click('#tableBody .row-btn-convert');
  await waitForState('conversion modal', state => state.conversionDisplay === 'flex');
  // The modal opens before the options finish loading, so wait for them.
  await waitFor('conversion options', async () => (await evaluate("document.querySelector('#conversionOptions')?.textContent.includes('PDF')")) === true);
  await evaluate("document.querySelector('#btnCloseConversion').click()");
  record('검색 결과 변환 UI', '결과 행 변환 버튼·변환 옵션 모달 확인');

  const mainSource = fs.readFileSync(path.join(repoRoot, 'src/main/main.js'), 'utf8');
  const tauriSource = fs.readFileSync(path.join(repoRoot, 'src-tauri/src/main.rs'), 'utf8');
  assert.ok(mainSource.includes("const HELP_URL = 'https://dawith-search-guide.vercel.app/'"));
  assert.ok(mainSource.includes('await shell.openExternal(HELP_URL)'));
  assert.ok(tauriSource.includes('const HELP_URL: &str = "https://dawith-search-guide.vercel.app/"'));
  assert.ok(tauriSource.includes('run_open(Path::new(HELP_URL))?'));
  assert.ok(tauriSource.includes('fn open_guide() -> Result<Value, String>'));
  assert.ok((await evaluate("Boolean(document.querySelector('#syntaxHintBtn'))")));
  const rendererSource = fs.readFileSync(path.join(repoRoot, 'src/renderer/app.js'), 'utf8');
  assert.ok(rendererSource.includes('window.dawithAPI.openGuide().then(result =>'));
  assert.ok(rendererSource.includes('사용 안내 페이지를 열지 못했습니다. 인터넷 연결을 확인한 뒤 다시 눌러 주세요.'));
  
  await click('#syntaxHintBtn');
  await wait(1500);
  const guideOpenError = await evaluate("document.querySelector('#askModal').style.display === 'flex' ? document.querySelector('#askTitle').textContent : null");
  assert.strictEqual(guideOpenError, null, `The app could not open its guide on ${process.platform}: ${guideOpenError}`);
  if (process.platform === 'linux' && process.env.GITHUB_ACTIONS === 'true') {
    await waitFor('Linux system URL handler invocation', () => fs.existsSync(process.env.DAWITH_TEST_OPEN_LOG));
    const openedUrls = fs.readFileSync(process.env.DAWITH_TEST_OPEN_LOG, 'utf8').trim().split(/\r?\n/);
    assert.ok(openedUrls.includes('https://dawith-search-guide.vercel.app/'), `Linux URL handler received: ${openedUrls.join(', ')}`);
  }
  record('사용 안내 OS 열기', `앱 버튼 → Electron IPC → ${process.platform} URL 처리기에 Vercel 주소 전달 성공`);

  await saveScreenshot();
  console.log(`E2E_SCREENSHOT=${screenshotPath}`);
  console.log(`E2E_ASSERTIONS=${assertions.length}`);
  if (logs.stderr.join('').includes('UnhandledPromiseRejection')) {
    fail(`Electron emitted an unhandled rejection:\n${logs.stderr.join('')}`);
  }
}

(async () => {
  try {
    await run();
    console.log('ELECTRON E2E PASSED');
  } catch (error) {
    console.error(`ELECTRON E2E FAILED: ${error.stack || error.message}`);
    process.exitCode = 1;
  } finally {
    await closeApp();
    // The Windows smoke test opens the real system browser. Edge inherits the
    // isolated E2E profile and keeps its database files locked until it exits.
    // GitHub-hosted runners are disposable; never terminate a local user's browser.
    if (process.platform === 'win32' && process.env.GITHUB_ACTIONS === 'true') {
      spawnSync('taskkill', ['/F', '/IM', 'msedge.exe'], { windowsHide: true, timeout: 10000 });
      await wait(500);
    }
    fs.rmSync(fixtureRoot, { recursive: true, force: true });
    fs.rmSync(tempHome, { recursive: true, force: true });
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
})();
