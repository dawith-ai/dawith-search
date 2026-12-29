/**
 * Dawith Search - Renderer Application
 */

// 도움말 예시의 연도는 올해로 보인다
document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });

// State
let searchResults = [];
let searchRequestId = 0;
let selectedIndex = -1;
let selectedIndexes = new Set();
let currentFilter = '';
let currentSortBy = '';
let currentSortOrder = 'asc';
let searchDebounceTimer = null;
let lastInputAt = 0;
let lastSearchAt = 0;
let lastRenderedSignature = '';
let lastSearchWarning = '';
let lastSearchIndexing = false;
// Results come in pages: scrolling to the end of the list asks for more.
const RESULT_PAGE = 200;
const RESULT_MAX = 5000;
let resultLimit = RESULT_PAGE;
let resultKey = '';
let lastTotalMatches = 0;
let lastTotalIsPartial = false; // more files may match than were counted
let loadingMoreResults = false;
let searchInFlight = false;
let searchQueued = false;
let resultsRenderToken = 0;
let historyDebounceTimer = null;
let currentContextItem = null;
let scopeRoot = '';
let configuredRoots = [];
let configuredLocalRoots = [];

// UI Elements
const searchInput = document.getElementById('searchInput');
const clearBtn = document.getElementById('btnClear');
const toolsButton = document.getElementById('btnTools');
const toolsMenu = document.getElementById('toolsMenu');
const btnThemeToggle = document.getElementById('btnThemeToggle');
const tableBody = document.getElementById('tableBody');
const emptyState = document.getElementById('emptyState');
const statMatches = document.getElementById('statMatches');
const statElapsed = document.getElementById('statElapsed');
const statTotalIndexed = document.getElementById('statTotalIndexed');
const titlebarStatus = document.getElementById('titlebarStatusText');
const backendStatus = document.getElementById('backendStatusText');
const statusDot = document.querySelector('.status-dot');
const workspaceSidebar = document.getElementById('workspaceSidebar');
const activeScope = document.getElementById('activeScope');
const activeScopeLabel = document.getElementById('activeScopeLabel');
const bookmarkList = document.getElementById('bookmarkList');
const bookmarkCount = document.getElementById('bookmarkCount');
const historyList = document.getElementById('historyList');
const sidebarRoots = document.getElementById('sidebarRoots');
const selectionBar = document.getElementById('selectionBar');
const selectionSummary = document.getElementById('selectionSummary');
const searchTargetSummary = document.getElementById('searchTargetSummary');
const searchTargetTitle = document.getElementById('searchTargetTitle');
const searchTargetDetail = document.getElementById('searchTargetDetail');
const allRootsScopeDetail = document.getElementById('allRootsScopeDetail');
const updateButton = document.getElementById('btnUpdate');
const updateButtonLabel = document.getElementById('btnUpdateLabel');
const indexingBanner = document.getElementById('indexingBanner');
const indexingBannerTitle = document.getElementById('indexingBannerTitle');
const indexingBannerDetail = document.getElementById('indexingBannerDetail');
const indexingBannerCount = document.getElementById('indexingBannerCount');
const indexingProgressBar = document.getElementById('indexingProgressBar');
const modeChoiceModal = document.getElementById('modeChoiceModal');
const uiModeStatus = document.getElementById('uiModeStatus');
const viewSimpleButton = document.getElementById('btnViewSimple');
const viewAdvancedButton = document.getElementById('btnViewAdvanced');
let currentUiMode = 'advanced';

// Modals
const quickLookModal = document.getElementById('quickLookModal');
const remoteModal = document.getElementById('remoteModal');
const storageModal = document.getElementById('storageModal');
const settingsModal = document.getElementById('settingsModal');
const syntaxModal = document.getElementById('syntaxModal');
const evidenceModal = document.getElementById('evidenceModal');
const contextMenu = document.getElementById('contextMenu');
const conversionModal = document.getElementById('conversionModal');
const conversionOptions = document.getElementById('conversionOptions');
const conversionSummary = document.getElementById('conversionSummary');
const conversionStatus = document.getElementById('conversionStatus');
const conversionLoading = document.getElementById('conversionLoading');
let conversionItems = [];
let conversionDestination = '';

// Utilities
function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(timestamp) {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getFileIcon(ext, isDir) {
  if (isDir) return '📁';
  const e = (ext || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'].includes(e)) return '🖼️';
  if (['mp4', 'mkv', 'avi', 'mov', 'wmv'].includes(e)) return '🎬';
  if (['mp3', 'wav', 'flac', 'aac', 'ogg'].includes(e)) return '🎵';
  if (['zip', '7z', 'rar', 'tar', 'gz'].includes(e)) return '📦';
  if (['exe', 'bat', 'cmd', 'ps1', 'msi'].includes(e)) return '⚙️';
  if (['pdf'].includes(e)) return '📕';
  if (['xls', 'xlsx', 'csv'].includes(e)) return '📊';
  if (['doc', 'docx', 'hwp', 'hwpx'].includes(e)) return '📝';
  if (['ppt', 'pptx'].includes(e)) return '📽️';
  if (['js', 'ts', 'jsx', 'tsx', 'py', 'html', 'css', 'json'].includes(e)) return '💻';
  return '📄';
}

// Office and document types get a colored text badge (our own design, not
// the vendors' logos) so Excel, PowerPoint, HWP and PDF stand out at a glance.
const FILE_BADGES = {
  xls: ['XLS', 'xls'], xlsx: ['XLS', 'xls'], xlsm: ['XLS', 'xls'], csv: ['CSV', 'xls'],
  ppt: ['PPT', 'ppt'], pptx: ['PPT', 'ppt'],
  doc: ['DOC', 'doc'], docx: ['DOC', 'doc'],
  hwp: ['HWP', 'hwp'], hwpx: ['HWP', 'hwp'],
  pdf: ['PDF', 'pdf'],
  txt: ['TXT', 'txt'], md: ['TXT', 'txt'],
  zip: ['ZIP', 'zip'], '7z': ['ZIP', 'zip'], rar: ['ZIP', 'zip'],
};

function fileIconHtml(ext, isDir) {
  const badge = !isDir && FILE_BADGES[(ext || '').toLowerCase()];
  if (!badge) return getFileIcon(ext, isDir);
  return `<span class="type-badge type-${badge[1]}" aria-hidden="true">${badge[0]}</span>`;
}

function highlightMatch(text, query) {
  if (!query || !text) return escapeHtml(text);
  const terms = query.replace(/[|*?!():]/g, ' ').split(/\s+/).filter(t => t.length > 0 && !t.includes(':'));
  if (terms.length === 0) return escapeHtml(text);

  let escaped = escapeHtml(text);
  for (const term of terms) {
    const re = new RegExp(`(${escapeRegex(term)})`, 'gi');
    escaped = escaped.replace(re, '<span class="highlight">$1</span>');
  }
  return escaped;
}

function escapeHtml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function applyUiMode(mode) {
  currentUiMode = mode === 'simple' ? 'simple' : 'advanced';
  document.body.classList.toggle('ui-simple', currentUiMode === 'simple');
  document.body.classList.toggle('ui-advanced', currentUiMode === 'advanced');
  if (uiModeStatus) {
    uiModeStatus.textContent = currentUiMode === 'simple'
      ? '현재: 간편 모드 · 검색창과 결과만 크게 보여 줍니다. 검색 위치 추가는 오른쪽 위 설정에 있습니다.'
      : '현재: 다양한 기능 모드 · 분석·저장·변환·필터를 모두 표시합니다.';
  }
  document.querySelectorAll('#btnSetSimpleMode, #btnSetAdvancedMode, #btnViewSimple, #btnViewAdvanced').forEach(button => {
    const selected = (button.id === 'btnSetSimpleMode' && currentUiMode === 'simple')
      || (button.id === 'btnSetAdvancedMode' && currentUiMode === 'advanced')
      || (button.id === 'btnViewSimple' && currentUiMode === 'simple')
      || (button.id === 'btnViewAdvanced' && currentUiMode === 'advanced');
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

async function saveUiMode(mode, closeChoice = false) {
  applyUiMode(mode);
  await window.dawithAPI.saveConfig({ uiMode: currentUiMode });
  if (closeChoice && modeChoiceModal) modeChoiceModal.style.display = 'none';
}

function updateIndexingBanner(data = {}) {
  if (!indexingBanner) return;
  const status = data.status;
  if (status === 'indexing') {
    indexingBanner.hidden = false;
    indexingBanner.classList.remove('is-error', 'is-complete');
    indexingBannerTitle.textContent = '로컬 디스크를 살펴보는 중입니다';
    indexingBannerDetail.textContent = '드라이브와 추가한 공유 위치의 파일 목록을 읽고 있습니다. 발견된 파일부터 바로 검색할 수 있습니다.';
    indexingBannerCount.textContent = '0개 발견';
    indexingProgressBar.style.width = '18%';
    return;
  }
  if (status === 'indexing-progress') {
    const stats = data.stats || data;
    const files = Number(stats.totalFiles || 0);
    const folders = Number(stats.totalFolders || 0);
    const rootIndex = Number(stats.rootIndex || 0);
    const totalRoots = Math.max(1, Number(stats.totalRoots || 1));
    const elapsed = Number(stats.elapsedMs || 0);
    const elapsedText = elapsed > 60000 ? `${Math.floor(elapsed / 60000)}분 ${Math.floor((elapsed % 60000) / 1000)}초` : `${Math.max(1, Math.floor(elapsed / 1000))}초`;
    indexingBanner.hidden = false;
    indexingBannerTitle.textContent = `로컬 디스크 스캔 중 · ${getPathLabel(stats.root || '로컬 위치')} (${rootIndex + 1}/${totalRoots})`;
    indexingBannerDetail.textContent = `${getPathLabel(stats.root || '로컬 위치')}에서 파일 목록을 읽는 중입니다 · 경과 ${elapsedText} · 검색은 계속 사용할 수 있습니다.`;
    indexingBannerCount.textContent = `${(files + folders).toLocaleString()}개 발견`;
    indexingProgressBar.style.width = `${Math.min(96, Math.max(18, ((rootIndex + 1) / totalRoots) * 100))}%`;
    return;
  }
  if (status === 'idle') {
    indexingBanner.hidden = true;
    indexingBanner.classList.remove('is-error');
    return;
  }
  if (status === 'error') {
    indexingBanner.hidden = false;
    indexingBanner.classList.add('is-error');
    indexingBannerTitle.textContent = '색인을 완료하지 못했습니다';
    indexingBannerDetail.textContent = data.error || '접근 권한이 없는 폴더는 제외하고 다시 시도하세요.';
    indexingProgressBar.style.width = '100%';
  }
}

function getPathLabel(filePath) {
  const value = String(filePath || '');
  return value.replace(/[\\/]$/, '').split(/[\\/]/).pop() || value;
}

function updateScopeUI() {
  if (!activeScope || !activeScopeLabel) return;
  activeScope.hidden = !scopeRoot;
  activeScopeLabel.textContent = scopeRoot ? getPathLabel(scopeRoot) : '';
  activeScopeLabel.title = scopeRoot || '';
  updateSearchTargetUI();
  sidebarRoots?.querySelectorAll('[data-root]').forEach(button => {
    const active = button.dataset.root === scopeRoot;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}

function updateSearchTargetUI() {
  if (!searchTargetSummary || !searchTargetTitle || !searchTargetDetail) return;
  const externalRoots = configuredRoots.filter(root => !configuredLocalRoots.includes(root));
  const allRootsButton = document.getElementById('btnAllRootsScope');

  if (scopeRoot) {
    searchTargetSummary.classList.add('is-scoped');
    searchTargetTitle.textContent = '선택한 폴더만 검색';
    searchTargetDetail.textContent = `${getPathLabel(scopeRoot)} · 다른 위치는 제외됩니다.`;
    if (allRootsButton) {
      allRootsButton.classList.remove('active');
      allRootsButton.setAttribute('aria-pressed', 'false');
    }
    if (allRootsScopeDetail) allRootsScopeDetail.textContent = '클릭하면 모든 위치를 검색합니다';
    return;
  }

  searchTargetSummary.classList.remove('is-scoped');
  if (!configuredRoots.length) {
    searchTargetTitle.textContent = '검색 위치가 없습니다';
    searchTargetDetail.textContent = '로컬 자동 검색 범위를 불러오는 중입니다.';
  } else if (externalRoots.length > 0) {
    searchTargetTitle.textContent = '내 PC + 추가한 위치 전체';
    searchTargetDetail.textContent = `로컬 전체 + 추가 경로 ${externalRoots.length}곳을 합쳐 검색합니다.`;
  } else {
    searchTargetTitle.textContent = '내 PC 로컬 파일 전체';
    searchTargetDetail.textContent = '폴더를 따로 지정하지 않아도 로컬 전체를 자동 검색합니다.';
  }
  if (allRootsScopeDetail) {
    allRootsScopeDetail.textContent = configuredRoots.length
      ? (externalRoots.length > 0 ? `로컬 전체 + 추가 경로 ${externalRoots.length}곳` : '로컬 전체 자동 검색')
      : '로컬 자동 검색 준비 중';
  }
  if (allRootsButton) {
    allRootsButton.classList.add('active');
    allRootsButton.setAttribute('aria-pressed', 'true');
  }
}

let availableUpdate = null;

function renderUpdateButton(update) {
  availableUpdate = update && update.available ? update : null;
  for (const id of ['toolsUpdateDot', 'menuUpdateDot', 'settingsUpdateDot']) {
    const dot = document.getElementById(id);
    if (dot) dot.hidden = !availableUpdate;
  }
  const hint = document.getElementById('checkUpdatesHint');
  if (hint) hint.textContent = availableUpdate ? `v${availableUpdate.latestVersion} 새 버전이 있습니다` : '새 패치가 있으면 바로 적용';
  const settingsStatus = document.getElementById('settingsVersionStatus');
  if (settingsStatus) {
    settingsStatus.textContent = availableUpdate
      ? `v${availableUpdate.latestVersion} 새 버전이 있습니다. 업데이트 확인을 눌러 설치하세요.`
      : (update ? '최신 버전입니다.' : '새 버전이 나오면 오른쪽 위 업데이트 버튼에 빨간 점이 표시됩니다.');
  }
  document.getElementById('appVersionTag')?.classList.toggle('has-update', Boolean(availableUpdate));
  if (!updateButton || !updateButtonLabel) return;
  if (!availableUpdate) {
    updateButton.hidden = true;
    return;
  }
  updateButton.hidden = false;
  updateButtonLabel.textContent = `v${availableUpdate.latestVersion} 업데이트`;
  updateButton.title = `${availableUpdate.latestVersion} 패치를 내려받아 적용합니다.`;
}

// Update window: shows each step (checking, downloading with a percentage,
// verifying, installing) so the user knows something is happening before the
// app closes for the installer.
const updateModal = document.getElementById('updateModal');
const updateDialog = document.getElementById('updateDialog');
const updateLaterButton = document.getElementById('btnUpdateLater');
const updateConfirmButton = document.getElementById('btnUpdateConfirm');
let updateConfirmAction = null;
let updateBusy = false;

// Release notes come as "제목 — 설명" lines (plain text, so older app
// versions show them cleanly too). Show the title in bold on its own line
// with the description under it; **bold** and `code` marks are honored.
function appendInlineMarkup(parent, text) {
  for (const part of String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/)) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**')) parent.appendChild(Object.assign(document.createElement('strong'), { textContent: part.slice(2, -2) }));
    else if (part.startsWith('`') && part.endsWith('`')) parent.appendChild(Object.assign(document.createElement('code'), { textContent: part.slice(1, -1) }));
    else parent.appendChild(document.createTextNode(part));
  }
}

function renderUpdateNote(line) {
  const item = document.createElement('li');
  const split = line.indexOf(' — ');
  if (split > 0 && split <= 30) {
    const title = document.createElement('span');
    title.className = 'update-note-title';
    appendInlineMarkup(title, line.slice(0, split).replace(/\*\*/g, ''));
    const detail = document.createElement('span');
    detail.className = 'update-note-detail';
    appendInlineMarkup(detail, line.slice(split + 3));
    item.append(title, detail);
  } else {
    appendInlineMarkup(item, line);
  }
  return item;
}

function showUpdateWindow({ title, body = '', notes = '', percent = null, working = false, count = '', where = '', confirm = '', later = '', error = false, onConfirm = null }) {
  if (!updateModal) return;
  const noteLines = String(notes || '').split('\n').map(line => line.trim()).filter(Boolean);
  const list = document.getElementById('updateNotesList');
  list.replaceChildren(...noteLines.map(renderUpdateNote));
  document.getElementById('updateNotes').hidden = noteLines.length === 0;
  document.getElementById('updateTitle').textContent = title;
  document.getElementById('updateBody').textContent = body;
  document.getElementById('updateProgress').hidden = percent === null && !working;
  document.getElementById('updateBar').style.width = `${percent === null ? 100 : Math.max(3, Math.min(100, percent))}%`;
  document.getElementById('updateCount').textContent = count;
  document.getElementById('updateWhere').textContent = where;
  updateDialog.classList.toggle('is-working', working);
  updateDialog.classList.toggle('is-error', error);
  updateConfirmButton.hidden = !confirm;
  updateConfirmButton.textContent = confirm;
  updateLaterButton.hidden = !later;
  updateLaterButton.textContent = later;
  updateConfirmAction = onConfirm;
  updateModal.style.display = 'flex';
  if (confirm) updateConfirmButton.focus();
}

function hideUpdateWindow() {
  if (updateModal) updateModal.style.display = 'none';
}

updateConfirmButton?.addEventListener('click', () => {
  const action = updateConfirmAction;
  if (action) action(); else hideUpdateWindow();
});
updateLaterButton?.addEventListener('click', hideUpdateWindow);

function formatMB(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function updatingTitle() {
  return `v${availableUpdate ? availableUpdate.latestVersion : ''}으로 업데이트하는 중`;
}

window.dawithAPI.onUpdateProgress?.((data = {}) => {
  if (!updateBusy) return;
  if (data.stage === 'checking') {
    showUpdateWindow({ title: updatingTitle(), body: '최신 버전 정보를 확인하고 있습니다.', working: true, where: '1/3 확인' });
  } else if (data.stage === 'downloading') {
    const percent = data.total ? Math.floor((data.received / data.total) * 100) : null;
    showUpdateWindow({
      title: updatingTitle(),
      body: '설치 파일을 내려받고 있습니다. 잠시만 기다려 주세요.',
      percent, working: percent === null,
      count: percent === null ? formatMB(data.received || 0) : `${percent}%`,
      where: data.total ? `2/3 다운로드 · ${formatMB(data.received || 0)} / ${formatMB(data.total)}` : '2/3 다운로드'
    });
  } else if (data.stage === 'verifying') {
    showUpdateWindow({ title: updatingTitle(), body: '내려받은 파일이 정상인지 확인하고 있습니다.', percent: 100, working: true, count: '100%', where: '3/3 파일 확인' });
  } else if (data.stage === 'installing') {
    showUpdateWindow({
      title: '설치를 시작합니다',
      body: '곧 이 창이 닫히고 설치 진행 창이 나타납니다. 설치가 끝나면 Dawith Search가 자동으로 다시 열립니다.',
      percent: 100, count: '설치 중', where: '잠시 뒤 자동으로 다시 열림'
    });
  }
});

let lastAutoUpdateCheck = 0;

// Version chip in the title bar and the settings window.
window.dawithAPI.getAppVersion?.().then(version => {
  const label = `v${version}`;
  const tag = document.getElementById('appVersionTag');
  if (tag) tag.textContent = label;
  const current = document.getElementById('settingsVersion');
  if (current) current.textContent = `Dawith Search ${label}`;
}).catch(() => {});
document.getElementById('appVersionTag')?.addEventListener('click', () => checkForUpdates(true));
document.getElementById('btnSettingsCheckUpdates')?.addEventListener('click', () => checkForUpdates(true));

async function checkForUpdates(showMessage = false) {
  if (!window.dawithAPI.checkForUpdates || updateBusy) return;
  // Background checks are spaced out so focusing the window often does not
  // use up GitHub's hourly request allowance.
  if (!showMessage) {
    if (Date.now() - lastAutoUpdateCheck < 5 * 60 * 1000) return;
    lastAutoUpdateCheck = Date.now();
  }
  if (showMessage) showUpdateWindow({ title: '새 버전을 확인하고 있습니다', body: '잠시만 기다려 주세요.', working: true });
  try {
    const update = await window.dawithAPI.checkForUpdates();
    renderUpdateButton(update);
    if (!showMessage) return;
    if (update && update.available) {
      askToUpdate();
    } else if (update && update.supported === false) {
      showUpdateWindow({ title: '자동 업데이트를 쓸 수 없습니다', body: '이 운영체제용 설치 파일은 다운로드 페이지에서 받아 주세요.', confirm: '확인' });
    } else {
      showUpdateWindow({ title: '최신 버전입니다', body: `지금 쓰는 v${update?.currentVersion || ''}이 가장 새 버전입니다.`, confirm: '확인' });
    }
  } catch (error) {
    if (showMessage) showUpdateWindow({ title: '업데이트를 확인하지 못했습니다', body: `인터넷 연결을 확인한 뒤 다시 시도해 주세요.\n${error.message || error}`, confirm: '닫기', error: true });
  }
}

function askToUpdate() {
  // No known update (or it was just released): check now and say so, rather
  // than ignoring the click.
  if (!availableUpdate) return checkForUpdates(true);
  showUpdateWindow({
    title: `v${availableUpdate.latestVersion}으로 업데이트할까요?`,
    body: `지금 쓰는 버전은 v${availableUpdate.currentVersion}입니다. 설치 파일을 내려받아 확인한 뒤 설치하고, 앱을 다시 엽니다. 보통 1분이 안 걸립니다.`,
    notes: availableUpdate.notes,
    confirm: '지금 업데이트', later: '나중에', onConfirm: downloadAvailableUpdate
  });
}

async function downloadAvailableUpdate() {
  if (!availableUpdate || updateBusy) return;
  updateBusy = true;
  if (updateButton) updateButton.disabled = true;
  if (updateButtonLabel) updateButtonLabel.textContent = '업데이트 중…';
  showUpdateWindow({ title: updatingTitle(), body: '최신 버전 정보를 확인하고 있습니다.', working: true, where: '1/3 확인' });
  const fail = message => {
    updateBusy = false;
    if (updateButton) updateButton.disabled = false;
    if (updateButtonLabel) updateButtonLabel.textContent = `v${availableUpdate.latestVersion} 업데이트`;
    showUpdateWindow({ title: '업데이트를 마치지 못했습니다', body: message, confirm: '닫기', error: true });
  };
  try {
    const result = await window.dawithAPI.downloadUpdate();
    if (!result.success) return fail(result.error || '알 수 없는 오류');
    if (updateButtonLabel) updateButtonLabel.textContent = '재실행 중…';
  } catch (error) {
    fail(String(error.message || error));
  }
}

function setActivePreset(query) {
  document.querySelectorAll('#workPresets .sidebar-nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.query === query && !scopeRoot);
  });
}

function applyWorkspaceQuery(query, options = {}) {
  currentFilter = '';
  document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.toggle('active', btn.dataset.filter === ''));
  scopeRoot = options.scopeRoot || '';
  searchInput.value = query || '';
  setActivePreset(query || '');
  updateScopeUI();
  if (options.bookmarkId) window.dawithAPI.touchBookmark(options.bookmarkId);
  searchInput.focus();
  executeSearch();
}

function renderSidebarRoots(roots = [], localRoots = configuredLocalRoots) {
  if (!sidebarRoots) return;
  configuredRoots = Array.isArray(roots) ? roots.slice() : [];
  if (Array.isArray(localRoots)) configuredLocalRoots = localRoots.slice();
  sidebarRoots.innerHTML = '';
  updateSearchTargetUI();
  if (!roots.length) {
    sidebarRoots.innerHTML = '<div class="sidebar-empty">설정에서 검색 폴더를 추가하세요.</div>';
    return;
  }
  roots.forEach(root => {
    const button = document.createElement('button');
    button.type = 'button';
    const isAutoLocal = isLocalAutoRoot(root);
    button.className = `sidebar-list-item${scopeRoot === root ? ' active' : ''}${isAutoLocal ? ' is-auto-local' : ''}`;
    button.dataset.root = root;
    button.setAttribute('aria-pressed', scopeRoot === root ? 'true' : 'false');
    button.title = root;
    const label = isAutoLocal ? '내 PC 로컬 전체' : `외부 · ${getPathLabel(root)}`;
    const detail = isAutoLocal ? '폴더 지정 없이 자동 검색' : root;
    button.innerHTML = `<span class="nav-mark">${isAutoLocal ? '⌂' : '⌁'}</span><span class="sidebar-item-label">${escapeHtml(label)}<small>${escapeHtml(detail)}</small></span>`;
    sidebarRoots.appendChild(button);
  });
}

function getRootKindLabel(root) {
  if (isLocalAutoRoot(root)) return '로컬 자동 전체';
  if (/^\\\\[^\\/]+[\\/][^\\/]+/.test(root)) return 'Windows 공유폴더';
  if (/^[A-Za-z]:[\\/]/.test(root)) return 'Windows 드라이브·공유 경로';
  if (/^\/Volumes(?:\/|$)/.test(root)) return 'macOS 연결된 공유폴더';
  return '로컬 폴더';
}

function isSharedRootPath(root) {
  return /^\\\\[^\\/]+[\\/][^\\/]+/.test(String(root || '')) || /^\/Volumes(?:\/|$)/.test(String(root || ''));
}

function isLocalAutoRoot(root) {
  return configuredLocalRoots.includes(root);
}

let configuredExcludedLocalRoots = [];

// Drives the user took out of the automatic local scope; shown with "다시 포함".
function renderExcludedLocalRoots() {
  const box = document.getElementById('excludedRootsList');
  if (!box) return;
  box.hidden = configuredExcludedLocalRoots.length === 0;
  box.innerHTML = configuredExcludedLocalRoots.length
    ? '<div class="excluded-roots-title">검색에서 뺀 드라이브</div>' + configuredExcludedLocalRoots.map(root => `
    <div class="root-item is-excluded">
      <span class="root-item-icon">⌂</span>
      <span class="root-item-copy"><strong>제외됨 · 자동 검색 안 함</strong><code>${escapeHtml(root)}</code></span>
      <span class="root-item-actions">
        <button class="root-open" type="button" data-include-root="${escapeHtml(root)}" title="이 드라이브를 다시 검색합니다" aria-label="다시 포함: ${escapeHtml(root)}">다시 포함</button>
      </span>
    </div>`).join('')
    : '';
}

function renderSettingsRoots(roots = [], localRoots = configuredLocalRoots) {
  const rootsList = document.getElementById('rootsList');
  const rootCount = document.getElementById('rootCount');
  if (!rootsList) return;
  configuredRoots = Array.isArray(roots) ? roots.slice() : [];
  if (Array.isArray(localRoots)) configuredLocalRoots = localRoots.slice();
  updateSearchTargetUI();
  const externalCount = roots.filter(root => !isLocalAutoRoot(root)).length;
  if (rootCount) rootCount.textContent = `${configuredLocalRoots.length ? '로컬 자동' : '로컬'} + 외부 ${externalCount}곳`;
  if (!roots.length) {
    rootsList.innerHTML = '<div class="roots-empty">등록된 검색 위치가 없습니다.</div>';
    return;
  }
  rootsList.innerHTML = roots.map(root => {
    const isAutoLocal = isLocalAutoRoot(root);
    return `
    <div class="root-item${isAutoLocal ? ' is-auto-local' : ''}" data-root-item="${escapeHtml(root)}">
      <span class="root-item-icon">${isAutoLocal ? '⌂' : '⌁'}</span>
      <span class="root-item-copy"><strong>${escapeHtml(getRootKindLabel(root))}</strong><code>${escapeHtml(root)}</code></span>
      <span class="root-item-actions">
        <button class="root-open" type="button" data-open-root="${escapeHtml(root)}" title="이 위치를 파일 탐색기에서 엽니다" aria-label="검색 위치 열기: ${escapeHtml(root)}">열기</button>
        ${isAutoLocal ? '<span class="root-auto-badge">자동</span>' : ''}
        <button class="root-remove" type="button" data-remove-root="${escapeHtml(root)}" title="${isAutoLocal ? '이 드라이브를 검색에서 뺍니다' : '이 검색 위치를 제거합니다'}" aria-label="검색 위치 제거: ${escapeHtml(root)}">제거</button>
      </span>
    </div>
  `; }).join('');
}

async function refreshBookmarks() {
  if (!bookmarkList || !window.dawithAPI.listBookmarks) return;
  const bookmarks = await window.dawithAPI.listBookmarks();
  bookmarkCount.textContent = String(bookmarks.length);
  bookmarkList.innerHTML = '';
  if (!bookmarks.length) {
    bookmarkList.innerHTML = '<div class="sidebar-empty">자주 쓰는 검색을 저장하세요.</div>';
    return;
  }
  bookmarks.forEach(bookmark => {
    const entry = document.createElement('div');
    entry.className = 'sidebar-entry';
    entry.innerHTML = `
      <button class="sidebar-list-item" data-bookmark-id="${escapeHtml(bookmark.id)}" title="${escapeHtml(bookmark.query)}">
        <span class="nav-mark">☆</span><span class="sidebar-item-label">${escapeHtml(bookmark.name)}<small>${escapeHtml(bookmark.query)}</small></span>
      </button>
      <button class="sidebar-item-remove" data-remove-bookmark="${escapeHtml(bookmark.id)}" title="저장된 검색 삭제">×</button>
    `;
    bookmarkList.appendChild(entry);
  });
}

async function refreshHistory() {
  if (!historyList || !window.dawithAPI.listSearchHistory) return;
  const history = await window.dawithAPI.listSearchHistory();
  historyList.innerHTML = '';
  if (!history.length) {
    historyList.innerHTML = '<div class="sidebar-empty">검색하면 최근 기록이 여기에 남습니다.</div>';
    return;
  }
  history.slice(0, 8).forEach(item => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sidebar-list-item';
    button.dataset.historyQuery = item.query;
    button.title = item.query;
    button.innerHTML = `<span class="nav-mark">↗</span><span class="sidebar-item-label">${escapeHtml(item.query)}</span>`;
    historyList.appendChild(button);
  });
}

// Dialogs inside the window. The Mac webview has no alert/confirm/prompt: the
// first shows nothing and the other two always answer "cancel".
let askChain = Promise.resolve();

function openAsk(message, options = {}) {
  const run = () => new Promise(resolve => {
    const modal = document.getElementById('askModal');
    const title = document.getElementById('askTitle');
    const body = document.getElementById('askBody');
    const input = document.getElementById('askInput');
    const ok = document.getElementById('askOk');
    const cancel = document.getElementById('askCancel');
    const [first, ...rest] = String(message).split('\n');
    const detail = rest.join('\n').trim();
    const wantsText = options.value !== undefined;
    const previousFocus = document.activeElement;
    title.textContent = first;
    body.textContent = detail;
    body.hidden = !detail;
    input.hidden = !wantsText;
    input.value = wantsText ? options.value : '';
    ok.textContent = options.ok || '확인';
    ok.className = `btn ${options.danger ? 'btn-danger' : 'btn-primary'}`;
    cancel.hidden = Boolean(options.noticeOnly);

    const close = value => {
      modal.style.display = 'none';
      document.removeEventListener('keydown', onKey, true);
      ok.onclick = cancel.onclick = modal.onmousedown = null;
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
      resolve(value);
    };
    const accept = () => close(wantsText ? input.value : true);
    const dismiss = () => close(wantsText ? null : false);
    // Keys belong to the dialog, not to the file list behind it.
    const onKey = event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss();
      } else if (event.key === 'Enter' && document.activeElement !== cancel) {
        event.preventDefault();
        // After a click on the empty part of the dialog nothing has focus: a delete must not run then.
        if (!options.danger || document.activeElement === ok) accept();
      } else if (event.key === 'Tab') {
        const stops = [input, cancel, ok].filter(element => !element.hidden);
        const next = stops.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1);
        event.preventDefault();
        stops[(next + stops.length) % stops.length].focus();
      }
    };
    ok.onclick = accept;
    cancel.onclick = dismiss;
    document.addEventListener('keydown', onKey, true);
    modal.style.display = 'flex';
    if (wantsText) {
      input.focus();
      input.setSelectionRange(0, options.selectTo || input.value.length);
    } else {
      (options.danger ? cancel : ok).focus();
    }
  });
  const answer = askChain.then(run);
  askChain = answer.catch(() => {});
  return answer;
}

const showNotice = message => openAsk(message, { noticeOnly: true });
const askConfirm = (message, options) => openAsk(message, options);
const askText = (message, value, options) => openAsk(message, { ...options, value });
const errorText = error => String((error && error.message) || error);

async function saveCurrentBookmark() {
  const query = getActiveQuery();
  if (!query && !scopeRoot) {
    showNotice('먼저 저장할 검색어나 폴더 범위를 선택하세요.');
    searchInput.focus();
    return;
  }
  const defaultName = query || getPathLabel(scopeRoot);
  const name = await askText('저장할 검색 이름', defaultName, { ok: '저장' });
  if (!name) return;
  const result = await window.dawithAPI.addBookmark({
    name,
    query,
    scopeRoot,
    sortBy: currentSortBy,
    sortOrder: currentSortOrder
  });
  if (!result.success) showNotice(`저장 실패: ${result.error}`);
  await refreshBookmarks();
}

async function refreshSettingsRoots() {
  const config = await window.dawithAPI.getConfig();
  configuredExcludedLocalRoots = Array.isArray(config.excludedLocalRoots) ? config.excludedLocalRoots.slice() : [];
  renderSettingsRoots(config.roots || [], config.localRoots || []);
  renderExcludedLocalRoots();
  return config;
}

function setButtonBusy(button, busy, busyLabel, idleLabel) {
  if (!button) return;
  if (busy) {
    button.dataset.idleLabel = idleLabel || button.textContent.trim();
    button.disabled = true;
    button.textContent = busyLabel;
  } else {
    button.disabled = false;
    button.textContent = idleLabel || button.dataset.idleLabel || button.textContent;
  }
}

function setRootStatus(message, state = 'ready') {
  titlebarStatus.textContent = message;
  statusDot.className = state === 'error' ? 'status-dot error' : 'status-dot';
}

async function reindexFromSettings({ close = false } = {}) {
  const button = document.getElementById('btnReindexNow');
  const idleLabel = button?.dataset.idleLabel || button?.textContent.trim() || '↻ 추가한 위치 다시 읽기';
  setButtonBusy(button, true, '읽는 중…', idleLabel);
  setRootStatus('추가한 폴더와 공유 위치를 다시 읽는 중…');
  try {
    const result = await window.dawithAPI.reindex();
    if (result && result.success === false) throw new Error(result.error || '다시 읽기에 실패했습니다.');
    setRootStatus('검색 위치를 다시 읽기 시작했습니다. 검색은 계속 사용할 수 있습니다.');
    if (close) settingsModal.style.display = 'none';
    return result;
  } catch (error) {
    setRootStatus(error.message || '검색 위치를 다시 읽지 못했습니다.', 'error');
    throw error;
  } finally {
    setButtonBusy(button, false, '', idleLabel);
  }
}

async function addSearchRoot() {
  const result = await window.dawithAPI.chooseRoot();
  if (!result || result.canceled || !result.path) return;
  const button = document.getElementById('btnAddRoot');
  setButtonBusy(button, true, '확인 중…', '＋ 폴더·드라이브 선택');
  try {
    const inspected = await window.dawithAPI.inspectRoot(result.path);
    if (inspected && inspected.success === false) throw new Error(inspected.error || '선택한 위치에 연결할 수 없습니다.');
    const config = await window.dawithAPI.getConfig();
    if ((config.localRoots || []).some(root => isPathWithinRoot(result.path, root))) {
      setRootStatus('내 PC 로컬 파일은 이미 자동 검색 중입니다. 공유폴더나 외부 위치를 추가해 주세요.');
      return;
    }
    const roots = Array.from(new Set([...(config.roots || []), result.path]));
    await window.dawithAPI.saveConfig({ roots });
    renderSidebarRoots(roots, config.localRoots || []);
    renderSettingsRoots(roots, config.localRoots || []);
    setRootStatus(`${inspected?.label || '검색 위치'}가 추가되었습니다. 다시 읽는 중…`);
    reindexFromSettings().catch(error => {
      console.error('Failed to reindex after adding root:', error);
    });
  } catch (error) {
    console.error('Failed to add search root:', error);
    setRootStatus('검색 위치를 추가하지 못했습니다.', 'error');
    showNotice(`검색 위치를 추가하지 못했습니다.\n${error.message || error}`);
  } finally {
    setButtonBusy(button, false, '', '＋ 폴더·드라이브 선택');
  }
}

async function openRootSettings({ focusNetwork = false, fromTop = false } = {}) {
  settingsModal.style.display = 'flex';
  refreshContentIndex();
  const body = settingsModal.querySelector('.modal-body');
  if (body) body.scrollTop = 0;
  const config = await refreshSettingsRoots();
  if (focusNetwork) {
    networkRootForm.hidden = false;
    networkRootInput.focus();
  } else if (fromTop) {
    // General settings open at the top (version and update first).
    document.getElementById('btnSettingsCheckUpdates')?.focus({ preventScroll: true });
    if (body) body.scrollTop = 0;
  } else {
    document.getElementById('btnAddRoot')?.focus();
  }
  return config;
}

async function initWorkspace() {
  const config = await window.dawithAPI.getConfig();
  applyUiMode(config.uiMode || 'advanced');
  if (!config.uiMode && modeChoiceModal) modeChoiceModal.style.display = 'flex';
  renderSidebarRoots(config.roots || [], config.localRoots || []);
  await Promise.all([refreshBookmarks(), refreshHistory()]);
  updateScopeUI();
}

function isPathWithinRoot(candidatePath, rootPath) {
  const candidate = String(candidatePath || '').replace(/[\\/]$/, '');
  const root = String(rootPath || '').replace(/[\\/]$/, '');
  if (!candidate || !root) return false;
  const normalizedCandidate = /^[A-Za-z]:|^\\\\/.test(candidate) ? candidate.toLowerCase() : candidate;
  const normalizedRoot = /^[A-Za-z]:|^\\\\/.test(root) ? root.toLowerCase() : root;
  return normalizedCandidate === normalizedRoot || normalizedCandidate.startsWith(`${normalizedRoot}${normalizedRoot.includes('\\') ? '\\' : '/'}`);
}

// Perform Search
function getActiveQuery() {
  return `${currentFilter ? `${currentFilter} ` : ''}${searchInput.value.trim()}`.trim();
}

// Everything answers one query at a time, so firing a search per keystroke
// queues them and the table lags behind the typing. Keep a single search in
// flight and, when it finishes, run only the latest input.
async function executeSearch() {
  if (searchInFlight) {
    searchQueued = true;
    return;
  }
  searchInFlight = true;
  try {
    await runSearch();
  } finally {
    searchInFlight = false;
    if (searchQueued) {
      searchQueued = false;
      executeSearch();
    }
  }
}

async function runSearch() {
  const requestId = ++searchRequestId;
  lastSearchAt = Date.now();
  const rawInput = searchInput.value.trim();
  const query = (currentFilter ? currentFilter + ' ' : '') + rawInput;

  clearBtn.style.display = rawInput ? 'block' : 'none';

  // A new query starts again from the first page.
  const key = [query, currentSortBy, currentSortOrder, scopeRoot || ''].join('\u0000');
  if (key !== resultKey) {
    resultKey = key;
    resultLimit = RESULT_PAGE;
  }
  const loadingMore = loadingMoreResults;

  try {
    const res = await window.dawithAPI.search(query, {
      sortBy: currentSortBy,
      sortOrder: currentSortOrder,
      // The first page renders fast; scrolling to the end loads more
      // (see the table's scroll handler). The backend reports the total.
      limit: resultLimit,
      scopeRoot: scopeRoot || undefined,
      // Lets the index treat an unfinished last syllable as a prefix (직이 → 직인).
      composing: inputComposing
    });

    // Index-status events and debounced input can overlap. Never let an older
    // response overwrite the result for the latest user query.
    if (requestId !== searchRequestId) return;

    const nextResults = res.results || [];
    // While a syllable is half typed, an empty result is usually just a
    // transient state; keep the current rows instead of flashing "no results".
    if (!nextResults.length && inputComposing && searchResults.length && rawInput) {
      return;
    }
    // Rebuilding identical rows resets scroll and selection and makes the
    // table flicker; keep the current rows when nothing changed.
    lastSearchWarning = res.warning || '';
    lastSearchIndexing = Boolean(res.indexing);
    const signature = currentFilter + '\u0000' + lastSearchWarning + '\u0000' + rawInput + '\u0000' + nextResults.map(item => item.fullPath + '|' + item.size + '|' + item.mtime + '|' + item.starred).join('\u0001');
    lastTotalMatches = Number(res.totalMatches) || nextResults.length;
    lastTotalIsPartial = Boolean(res.totalIsPartial);
    if (signature !== lastRenderedSignature) {
      lastRenderedSignature = signature;
      searchResults = nextResults;
      if (loadingMore) {
        // More rows for the same search: keep the selection and the scroll spot.
        const scrollTop = tableBody.scrollTop;
        renderResults(searchResults, rawInput, { renderAll: true });
        tableBody.scrollTop = scrollTop;
      } else {
        selectedIndex = searchResults.length > 0 ? 0 : -1;
        selectedIndexes = searchResults.length > 0 ? new Set([0]) : new Set();
        updateSelectionUI();
        renderResults(searchResults, rawInput);
      }
    } else {
      updateResultsFooter();
    }

    if (backendStatus) {
      backendStatus.textContent = res.backend === 'everything-ipc'
        ? 'Everything 연동'
        : res.backend === 'goz'
        ? 'goz NTFS'
        : res.backend === 'everything'
        ? 'Everything'
        : res.backend === 'spotlight' ? 'Spotlight'
        : res.backend === 'dawith-index' ? 'Dawith 색인'
        : res.backend === 'local-indexing' ? 'Dawith 색인'
        : '내장 로컬 색인';
    }
    statusDot.className = 'status-dot';
    titlebarStatus.textContent = res.backend === 'spotlight'
      ? 'Spotlight 사용 중'
      : '검색 준비 완료';

    statMatches.textContent = `${res.totalMatches.toLocaleString()}개${lastTotalIsPartial ? ' 이상' : ''} 항목 발견`;
    statElapsed.textContent = `${res.elapsedMs} ms`;
    if (Number.isFinite(res.totalIndexed)) {
      statTotalIndexed.textContent = `색인 항목: ${res.totalIndexed.toLocaleString()}개`;
    } else {
      const engineNames = {
        spotlight: 'Spotlight',
        everything: 'Everything',
        'everything-ipc': 'Everything',
        goz: 'goz'
      };
      statTotalIndexed.textContent = `검색 방식: ${engineNames[res.backend] || '빠른 검색 엔진'}`;
    }
    if (res.indexing) {
      // Indexing can already be running when this window opens; show the
      // first-run guide from the search response too, not only from events.
      showIndexIntro();
    }

    if (query.trim()) {
      clearTimeout(historyDebounceTimer);
      historyDebounceTimer = setTimeout(async () => {
        await window.dawithAPI.addSearchHistory(query);
        refreshHistory();
      }, 700);
    }
  } catch (err) {
    console.error('Search error:', err);
    if (requestId !== searchRequestId) return;
    renderSearchError(err, rawInput);
  }
}

function renderSearchError(error, rawInput = searchInput.value.trim()) {
  searchResults = [];
  selectedIndex = -1;
  selectedIndexes = new Set();
  lastSearchWarning = error?.message || '검색 요청을 처리하지 못했습니다.';
  lastSearchIndexing = false;
  lastRenderedSignature = '';
  renderResults([], rawInput);
  document.getElementById('emptyTitle').textContent = '검색을 실행하지 못했습니다';
  statMatches.textContent = '검색 오류';
  statElapsed.textContent = '—';
  statusDot.className = 'status-dot error';
  titlebarStatus.textContent = '검색 오류';
}

// True while the Korean IME is still building the last syllable (ㅈ → 지 → 직).
let inputComposing = false;

function triggerSearch(event) {
  lastInputAt = Date.now();
  inputComposing = Boolean(event && event.isComposing);
  if (searchInput.value.trim()) {
    statMatches.textContent = '검색 중…';
    statElapsed.textContent = '…';
    if (searchResults.length === 0) {
      emptyState.style.display = 'block';
      document.getElementById('emptyTitle').textContent = '파일을 찾고 있습니다';
      document.getElementById('emptySub').textContent = '검색이 끝나면 결과가 여기에 나타납니다.';
    }
  }
  clearTimeout(searchDebounceTimer);
  // Wait for a short typing pause so each keystroke (and each Hangul
  // composition step) does not start its own native search.
  searchDebounceTimer = setTimeout(executeSearch, 70);
}

// Background indexing reports progress every few thousand entries. Refresh
// the visible results at most every few seconds, and never while typing.
function refreshResultsForIndexing() {
  if (!(searchInput.value.trim() || currentFilter || scopeRoot)) return;
  const now = Date.now();
  if (now - lastInputAt < 1500 || now - lastSearchAt < 5000) return;
  executeSearch();
}

// The last line of the list says how many of the matches are shown.
function updateResultsFooter() {
  tableBody.querySelector('.results-more')?.remove();
  const shown = searchResults.length;
  if (!shown || lastTotalMatches <= shown) return;
  const total = `${lastTotalMatches.toLocaleString()}개${lastTotalIsPartial ? ' 이상' : ''}`;
  const footer = document.createElement('div');
  footer.className = 'results-more';
  footer.textContent = resultLimit >= RESULT_MAX
    ? `전체 ${total} 중 ${shown.toLocaleString()}개까지 보여 줍니다. 검색어를 더 넣어 범위를 좁혀 보세요.`
    : `전체 ${total} 중 ${shown.toLocaleString()}개 표시 · 아래로 내리면 더 불러옵니다`;
  tableBody.appendChild(footer);
}

function loadMoreResultsIfNeeded() {
  if (loadingMoreResults || resultLimit >= RESULT_MAX || searchResults.length >= lastTotalMatches) return;
  if (tableBody.scrollTop + tableBody.clientHeight < tableBody.scrollHeight - 240) return;
  loadingMoreResults = true;
  resultLimit = Math.min(RESULT_MAX, resultLimit + 500);
  executeSearch().finally(() => { loadingMoreResults = false; });
}

tableBody.addEventListener('scroll', loadMoreResultsIfNeeded, { passive: true });
// The list scrolls sideways itself; keep the column header in step with it.
const resultsHeader = document.querySelector('.table-header');
tableBody.addEventListener('scroll', () => { resultsHeader.scrollLeft = tableBody.scrollLeft; }, { passive: true });

// Render Results Table
function renderResults(items, currentQuery, { renderAll = false } = {}) {
  const renderToken = ++resultsRenderToken;
  tableBody.innerHTML = '';

  if (items.length === 0) {
    emptyState.style.display = 'block';
    const hasQuery = Boolean(currentQuery || currentFilter);
    document.getElementById('emptyTitle').textContent = hasQuery
      ? '검색 결과가 없습니다'
      : '검색을 시작하세요';
    document.getElementById('emptySub').textContent = lastSearchWarning && hasQuery
      ? lastSearchWarning
      : hasQuery
      ? lastSearchIndexing
        ? '처음 파일 목록을 만드는 중입니다. 잠시 뒤 결과가 더 나올 수 있습니다.'
        : '검색어를 짧게 바꾸거나, 파일 종류를 ‘모두’로 바꿔 다시 찾아보세요.'
      : '파일명이나 폴더명을 입력하면 이 PC의 파일을 바로 찾습니다.';
    document.getElementById('emptyExamples').style.display = hasQuery ? 'none' : 'flex';
    return;
  }
  emptyState.style.display = 'none';

  const buildRow = (item, idx) => {
    const row = document.createElement('div');
    row.className = `table-row ${selectedIndexes.has(idx) ? 'selected' : ''}`;
    row.dataset.index = idx;

    const icon = fileIconHtml(item.ext, item.isDir);
    const starActive = item.starred ? 'active' : '';

    row.innerHTML = `
      <div class="td col-name" title="${escapeHtml(item.name)}">
        <span class="row-star ${starActive}" data-idx="${idx}" title="${item.starred ? '즐겨찾기 해제' : '즐겨찾기'}">${item.starred ? '★' : '☆'}</span>
        <span class="file-icon">${icon}</span>
        <span class="file-name-text">${highlightMatch(item.name, currentQuery)}</span>
        ${item.snippet ? `<span class="content-snippet" title="${escapeHtml(item.snippet)}">${highlightMatch(item.snippet, currentQuery)}</span>` : ''}
      </div>
      <div class="td col-path" title="클릭하면 이 폴더를 엽니다&#10;${escapeHtml(item.path)}"><span class="path-link">${escapeHtml(item.path)}</span></div>
      <div class="td col-size">${item.isDir ? '&lt;DIR&gt;' : item.metaUnknown ? '—' : formatBytes(item.size)}</div>
      <div class="td col-mtime">${item.metaUnknown ? '—' : formatDate(item.mtime)}</div>
      <div class="td col-ext">${item.isDir ? '폴더' : (item.ext ? item.ext.toUpperCase() : '파일')}</div>
      <div class="td col-actions">
        <button class="btn btn-sm btn-ghost row-btn-convert" data-idx="${idx}" title="파일 변환">변환</button>
        <button class="btn btn-sm btn-ghost row-btn-open" data-idx="${idx}" title="열기">열기</button>
      </div>
    `;

    const starButton = row.querySelector('.row-star');
    starButton.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleItemStar(item);
    });

    // Row selection and click events
    row.addEventListener('click', (e) => {
      if (e.target.closest('.row-star')) {
        return;
      }
      if (e.target.classList.contains('row-btn-open')) {
        openItem(item);
        return;
      }
      if (e.target.classList.contains('row-btn-convert')) {
        openConversionDialog([item]);
        return;
      }
      // Clicking the file name opens it right away, like a link; the rest of
      // the row still just selects (Ctrl/Shift for multi-select).
      if (e.target.closest('.file-name-text') && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        selectRow(idx);
        row.classList.add('is-opening');
        setTimeout(() => row.classList.remove('is-opening'), 600);
        openItem(item);
        return;
      }
      // Clicking the path opens its folder with the file selected.
      if (e.target.closest('.path-link') && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        selectRow(idx);
        openItemFolder(item);
        return;
      }
      if (e.metaKey || e.ctrlKey) {
        toggleRowSelection(idx);
      } else if (e.shiftKey && selectedIndex >= 0) {
        selectRange(selectedIndex, idx);
      } else {
        selectRow(idx);
      }
    });

    row.addEventListener('dblclick', () => {
      openItem(item);
    });

    row.draggable = !item.isDir;
    row.addEventListener('dragstart', event => {
      if (item.isDir) return;
      const items = selectedIndexes.has(idx) ? getSelectedItems() : [item];
      const paths = items.map(getFullPath);
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData('text/uri-list', paths.map(filePath => `file://${encodeURI(filePath)}`).join('\n'));
      event.dataTransfer.setData('application/x-dawith-search-files', JSON.stringify(paths));
      row.classList.toggle('convert-dragging', event.shiftKey);
      if (event.shiftKey) setRootStatus('변환 모드입니다. 검색 결과의 폴더에 놓거나 변환 메뉴를 선택하세요.');
    });
    row.addEventListener('dragend', () => row.classList.remove('convert-dragging'));
    row.addEventListener('dragover', event => {
      if (!item.isDir || !event.shiftKey || !event.dataTransfer.types.includes('application/x-dawith-search-files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      row.classList.add('convert-drop-target');
    });
    row.addEventListener('dragleave', () => row.classList.remove('convert-drop-target'));
    row.addEventListener('drop', event => {
      row.classList.remove('convert-drop-target');
      if (!item.isDir || !event.shiftKey) return;
      event.preventDefault();
      try {
        const paths = JSON.parse(event.dataTransfer.getData('application/x-dawith-search-files') || '[]');
        const droppedItems = searchResults.filter(result => paths.includes(getFullPath(result)));
        openConversionDialog(droppedItems, getFullPath(item));
      } catch (error) {
        setRootStatus('변환할 파일을 읽지 못했습니다.', 'error');
      }
    });

    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      selectRow(idx);
      showContextMenu(e.clientX, e.clientY, item);
    });

    return row;
  };

  const appendRows = (start, end) => {
    const fragment = document.createDocumentFragment();
    for (let idx = start; idx < end; idx++) fragment.appendChild(buildRow(items[idx], idx));
    tableBody.appendChild(fragment);
  };

  // Building all rows at once blocked the UI for 100-150 ms per search.
  // Show the first screen immediately and add the rest one frame at a time;
  // a newer render cancels the remaining batches.
  // Loading more for the same search adds everything at once so the scroll
  // position can be restored right away.
  if (renderAll) {
    appendRows(0, items.length);
    updateResultsFooter();
    return;
  }
  const batchSize = 40;
  let next = Math.min(items.length, batchSize);
  appendRows(0, next);
  scrollToSelected();
  // setTimeout rather than requestAnimationFrame: animation frames pause
  // while the window is covered, which left the list stuck at 40 rows.
  const appendNextBatch = () => {
    if (renderToken !== resultsRenderToken) return;
    if (next >= items.length) {
      updateResultsFooter();
      return;
    }
    const end = Math.min(items.length, next + batchSize);
    appendRows(next, end);
    next = end;
    setTimeout(appendNextBatch, 0);
  };
  setTimeout(appendNextBatch, 0);
}

function selectRow(index) {
  if (index < 0 || index >= searchResults.length) return;
  selectedIndex = index;
  selectedIndexes = new Set([index]);
  updateSelectionUI();
  const rows = tableBody.children;
  for (let i = 0; i < rows.length; i++) {
    rows[i].classList.toggle('selected', i === selectedIndex);
  }
  scrollToSelected();
}

function toggleRowSelection(index) {
  selectedIndex = index;
  if (selectedIndexes.has(index) && selectedIndexes.size > 1) selectedIndexes.delete(index);
  else selectedIndexes.add(index);
  updateSelectionUI();
  const rows = tableBody.children;
  for (let i = 0; i < rows.length; i++) rows[i].classList.toggle('selected', selectedIndexes.has(i));
}

function selectRange(from, to) {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  selectedIndexes = new Set();
  for (let index = start; index <= end; index++) selectedIndexes.add(index);
  selectedIndex = to;
  updateSelectionUI();
  const rows = tableBody.children;
  for (let i = 0; i < rows.length; i++) rows[i].classList.toggle('selected', selectedIndexes.has(i));
}

function updateSelectionUI() {
  if (!selectionBar || !selectionSummary) return;
  const count = selectedIndexes.size;
  selectionBar.hidden = count < 2;
  selectionSummary.textContent = `${count.toLocaleString()}개 선택`;
}

function getSelectedItems() {
  return [...selectedIndexes].sort((a, b) => a - b).map(index => searchResults[index]).filter(Boolean);
}

function scrollToSelected() {
  const selectedEl = tableBody.querySelector('.table-row.selected');
  if (selectedEl) {
    selectedEl.scrollIntoView({ block: 'nearest' });
  }
}

// File Actions
function getFullPath(item) {
  if (item.fullPath) return item.fullPath;
  if (!item.path) return item.name || '';
  const separator = item.path.endsWith('\\') || item.path.endsWith('/')
    ? ''
    : (item.path.includes('\\') ? '\\' : '/');
  return item.path + separator + item.name;
}

async function openItem(item) {
  if (!item) return;
  try {
    await window.dawithAPI.openFile(getFullPath(item));
  } catch (error) {
    showNotice(`파일을 열지 못했습니다.\n${errorText(error)}`);
  }
}

async function openItemFolder(item) {
  if (!item) return;
  await openFolderPath(getFullPath(item));
}

async function openFolderPath(path) {
  try {
    await window.dawithAPI.openFolder(path);
  } catch (error) {
    showNotice(`폴더를 열지 못했습니다.\n${errorText(error)}`);
  }
}

async function copyPathText(text) {
  try {
    const result = await window.dawithAPI.copyPath(text);
    if (result && result.success === false) await navigator.clipboard.writeText(text);
  } catch (error) {
    showNotice('경로를 복사하지 못했습니다.\n잠시 뒤 다시 시도해 주세요.');
  }
}

async function openConversionDialog(items, destinationDir = '') {
  const validItems = (items || []).filter(item => item && !item.isDir);
  if (!validItems.length) {
    showNotice('변환할 파일을 선택하세요.');
    return;
  }
  const paths = validItems.map(getFullPath);
  conversionItems = validItems;
  conversionDestination = destinationDir;
  conversionSummary.textContent = `${validItems.length}개 파일 · 원본은 유지하고 ${destinationDir ? '놓은 폴더' : '원본 폴더'}에 결과를 저장합니다.`;
  conversionStatus.textContent = '';
  conversionStatus.classList.remove('error');
  conversionOptions.innerHTML = '';
  conversionLoading.hidden = false;
  conversionModal.style.display = 'flex';

  const result = await fileAction(() => window.dawithAPI.getConversionOptions(paths));
  conversionLoading.hidden = true;
  if (!result.success) {
    conversionStatus.textContent = result.error || '변환 메뉴를 준비하지 못했습니다.';
    conversionStatus.classList.add('error');
    return;
  }
  if (!result.options.length) {
    conversionStatus.textContent = result.notice || '이 파일 형식은 현재 변환을 지원하지 않습니다.';
    conversionStatus.classList.add('error');
    return;
  }
  conversionOptions.innerHTML = result.options.map(option => `
    <button class="conversion-option" type="button" data-conversion-operation="${escapeHtml(option.id)}">
      <strong>${escapeHtml(option.label)}</strong><small>${escapeHtml(option.detail)}</small>
    </button>
  `).join('');
  conversionModal.style.display = 'flex';
}

async function runConversion(operation) {
  const paths = conversionItems.map(getFullPath);
  conversionStatus.textContent = '변환 중… 원본 파일은 그대로 보존됩니다.';
  conversionStatus.classList.remove('error');
  conversionOptions.querySelectorAll('button').forEach(button => { button.disabled = true; });
  const result = await fileAction(() => window.dawithAPI.convertFiles(paths, operation, conversionDestination || undefined));
  if (!result.success) {
    conversionStatus.textContent = result.error || '변환에 실패했습니다.';
    conversionStatus.classList.add('error');
    conversionOptions.querySelectorAll('button').forEach(button => { button.disabled = false; });
    return;
  }
  conversionModal.style.display = 'none';
  conversionStatus.textContent = '';
  await executeSearch();
  showNotice(`변환 완료\n${result.outputs.join('\n')}`);
}

async function toggleItemStar(item) {
  const full = getFullPath(item);
  const isStarred = await window.dawithAPI.toggleStar(full);
  item.starred = isStarred;
  executeSearch();
}

// Quick Look Preview (Spacebar)
async function showQuickLook(item) {
  if (!item) return;
  const full = getFullPath(item);

  document.getElementById('qlIcon').innerHTML = fileIconHtml(item.ext, item.isDir);
  document.getElementById('qlName').textContent = item.name;
  document.getElementById('qlSize').textContent = item.isDir ? '폴더' : formatBytes(item.size);
  document.getElementById('qlPath').textContent = full;
  document.getElementById('qlDate').textContent = '수정일: ' + formatDate(item.mtime);

  const bodyEl = document.getElementById('qlBody');
  bodyEl.innerHTML = '<div style="color: #64748b;">로딩 중...</div>';
  quickLookModal.style.display = 'flex';

  const ext = (item.ext || '').toLowerCase();

  // Handle Images
  const fileUrlResult = await fileAction(() => window.dawithAPI.getFileUrl(full));
  const fileUrl = fileUrlResult.success ? fileUrlResult.url : '';

  if (fileUrl && ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) {
    bodyEl.innerHTML = `<img src="${fileUrl}" alt="Preview" />`;
    return;
  }

  // Handle Audio / Video
  if (fileUrl && ['mp4', 'webm', 'ogg'].includes(ext)) {
    bodyEl.innerHTML = `<video controls autoplay style="max-width:100%; max-height:100%;"><source src="${fileUrl}" type="video/${ext}"></video>`;
    return;
  }
  if (fileUrl && ['mp3', 'wav'].includes(ext)) {
    bodyEl.innerHTML = `<audio controls autoplay><source src="${fileUrl}" type="audio/${ext}"></audio>`;
    return;
  }

  // Handle Text / Code / Documents
  const res = await fileAction(() => window.dawithAPI.getFileContent(full));
  if (res.success) {
    bodyEl.innerHTML = `<pre>${escapeHtml(res.content)}</pre>`;
  } else {
    const message = res.error || '미리보기를 지원하지 않는 바이너리 파일입니다.';
    bodyEl.innerHTML = `<div style="text-align:center; color:#64748b; line-height:1.7;">${escapeHtml(message)}<br><button class="btn btn-primary mt-2 ql-open-default" type="button">기본 프로그램으로 열기</button></div>`;
    bodyEl.querySelector('.ql-open-default').addEventListener('click', () => openItem(item));
  }
}

// Command Palette Implementation (Ctrl+K)
const cmdPaletteModal = document.getElementById('cmdPaletteModal');
const cmdPaletteInput = document.getElementById('cmdPaletteInput');
const cmdPaletteList = document.getElementById('cmdPaletteList');

function openCommandPalette() {
  closeToolsMenu();
  cmdPaletteModal.style.display = 'flex';
  cmdPaletteInput.value = '';
  filterCmdItems('');
  cmdPaletteInput.focus();
}

function closeCommandPalette() {
  cmdPaletteModal.style.display = 'none';
}

function filterCmdItems(query) {
  const items = cmdPaletteList.querySelectorAll('.cmd-item');
  const q = query.toLowerCase().trim();
  items.forEach(item => {
    const text = item.textContent.toLowerCase();
    item.style.display = text.includes(q) ? 'flex' : 'none';
  });
}

cmdPaletteInput.addEventListener('input', (e) => {
  filterCmdItems(e.target.value);
});

cmdPaletteList.addEventListener('click', (e) => {
  const item = e.target.closest('.cmd-item');
  if (!item) return;
  const action = item.dataset.action;
  closeCommandPalette();
  handleCmdAction(action);
});

function handleCmdAction(action) {
  if (action === 'save-bookmark') {
    saveCurrentBookmark();
  } else if (action === 'open-remote') {
    document.getElementById('btnRemoteServer').click();
  } else if (action === 'open-storage') {
    document.getElementById('btnStorageAnalyzer').click();
  } else if (action === 'open-evidence') {
    document.getElementById('btnEvidenceAnalyzer').click();
  } else if (action === 'reindex') {
    window.dawithAPI.reindex();
  } else if (action === 'export-csv') {
    if (searchResults.length > 0) window.dawithAPI.exportResults('csv', searchResults);
  } else if (action === 'export-efu') {
    if (searchResults.length > 0) window.dawithAPI.exportResults('efu', searchResults);
  } else if (action === 'open-settings') {
    document.getElementById('btnSettings').click();
  } else if (action === 'open-syntax') {
    document.getElementById('syntaxHintBtn').click();
  }
}

function closeToolsMenu() {
  if (!toolsMenu || !toolsButton) return;
  toolsMenu.hidden = true;
  toolsButton.setAttribute('aria-expanded', 'false');
}

if (toolsButton && toolsMenu) {
  toolsButton.addEventListener('click', (event) => {
    event.stopPropagation();
    toolsMenu.hidden = !toolsMenu.hidden;
    toolsButton.setAttribute('aria-expanded', String(!toolsMenu.hidden));
  });

  toolsMenu.addEventListener('click', closeToolsMenu);
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.tools-menu-wrap')) closeToolsMenu();
  });
}

// The lightweight Tauri build ships without mobile sharing, the evidence
// analyzer and export, so don't offer them there.
if (window.__TAURI__) {
  ['#btnRemoteServer', '#btnEvidenceAnalyzer', '#btnExport',
    '[data-action="open-remote"]', '[data-action="open-evidence"]',
    '[data-action="export-csv"]', '[data-action="export-efu"]', '#shortcutGlobal'
  ].forEach(selector => {
    const element = document.querySelector(selector);
    // Opening the command palette shows its items again, so take those out.
    if (element?.matches('.cmd-item')) element.remove();
    else if (element) element.style.display = 'none';
  });
} else {
  document.querySelectorAll('.tauri-only').forEach(element => { element.style.display = 'none'; });
}

// Body (document text) search: opt-in, and only in the Tauri build.
const contentIndexStatusEl = document.getElementById('contentIndexStatus');
const contentRootsList = document.getElementById('contentRootsList');
const btnContentIndexToggle = document.getElementById('btnContentIndexToggle');
const btnBodySearchOn = document.getElementById('btnBodySearchOn');
const btnBodySearchOff = document.getElementById('btnBodySearchOff');
const contentIndexModal = document.getElementById('contentIndexModal');
const contentIndexAgree = document.getElementById('contentIndexAgree');
const btnConfirmContentIndex = document.getElementById('btnConfirmContentIndex');
let contentIndexState = null;
let pendingContentRoots = [];

function formatContentStatus(status) {
  if (!status || !status.enabled) return '꺼짐 · 문서 내용은 읽지 않습니다.';
  const parts = [`문서 ${formatNumber(status.documents)}개`];
  if (status.protected) parts.push(`암호·DRM ${formatNumber(status.protected)}개 제외`);
  if (status.failed) parts.push(`읽지 못함 ${formatNumber(status.failed)}개`);
  parts.push(`저장 ${formatBytes(status.storedBytes)}`);
  if (status.running) {
    parts.unshift(status.total
      ? `읽는 중 ${formatNumber(status.processed)}/${formatNumber(status.total)}`
      : `문서 찾는 중 ${formatNumber(status.seen)}개`);
  }
  return parts.join(' · ');
}

function renderContentIndex(status) {
  contentIndexState = status;
  if (!contentIndexStatusEl) return;
  const on = Boolean(status && status.enabled);
  contentIndexStatusEl.textContent = formatContentStatus(status);
  for (const [button, active] of [[btnBodySearchOn, on], [btnBodySearchOff, !on]]) {
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  btnBodySearchOn.title = on ? formatContentStatus(status) : '고른 폴더의 문서 내용으로도 찾습니다 (켤 때 안내를 확인합니다)';
  btnContentIndexToggle.textContent = on ? '본문 검색 끄기' : '본문 검색 켜기';
  btnContentIndexToggle.classList.toggle('btn-primary', !on);
  btnContentIndexToggle.classList.toggle('btn-ghost', on);
  contentRootsList.hidden = !on;
  document.getElementById('contentIndexActions').hidden = !on;
  const roots = on ? (status.roots || []) : [];
  contentRootsList.innerHTML = roots.length ? roots.map(root => `
    <div class="root-item">
      <span class="root-item-icon">▤</span>
      <span class="root-item-copy"><strong>본문을 읽는 폴더</strong><code>${escapeHtml(root)}</code></span>
      <span class="root-item-actions"><button class="root-remove" type="button" data-remove-content-root="${escapeHtml(root)}" aria-label="본문 검색 폴더 제거: ${escapeHtml(root)}">제거</button></span>
    </div>`).join('') : '<div class="roots-empty">본문을 읽을 폴더가 없습니다.</div>';
}

async function refreshContentIndex() {
  if (!window.__TAURI__ || !window.dawithAPI.getContentIndexStatus) return;
  try {
    renderContentIndex(await window.dawithAPI.getContentIndexStatus());
  } catch (error) {
    console.error('Failed to read body search status:', error);
  }
}

async function applyContentIndex(enabled, roots) {
  try {
    renderContentIndex(await window.dawithAPI.setContentIndex(enabled, roots));
  } catch (error) {
    showNotice(`본문 검색 설정을 바꾸지 못했습니다.\n${error.message || error}`);
  }
}

if (btnContentIndexToggle) {
  const turnContentIndexOff = async () => {
    if (!await askConfirm('본문 검색을 끌까요?\n\n이 PC에 저장해 둔 문서 내용이 바로 모두 지워집니다. 파일 이름 검색은 그대로입니다.', { ok: '끄기' })) return;
    await applyContentIndex(false, null);
  };

  // Nothing is read until the user ticks the consent box in this dialog.
  const askContentIndexOn = async () => {
    const status = contentIndexState || await window.dawithAPI.getContentIndexStatus();
    const roots = (status.roots && status.roots.length) ? status.roots : (status.defaultRoots || []);
    pendingContentRoots = roots;
    document.getElementById('contentIndexModalRoots').textContent = roots.length ? roots.join('\n') : '바탕화면 · 문서 · 다운로드';
    contentIndexAgree.checked = false;
    btnConfirmContentIndex.disabled = true;
    contentIndexModal.style.display = 'flex';
    contentIndexModal.querySelector('.modal-body').scrollTop = 0;
    contentIndexAgree.focus({ preventScroll: true });
  };

  btnContentIndexToggle.addEventListener('click', async () => {
    const status = contentIndexState || await window.dawithAPI.getContentIndexStatus();
    if (status.enabled) await turnContentIndexOff();
    else await askContentIndexOn();
  });
  // Title-bar switch, next to the view switch.
  btnBodySearchOn.addEventListener('click', async () => {
    const status = contentIndexState || await window.dawithAPI.getContentIndexStatus();
    if (!status.enabled) await askContentIndexOn();
  });
  btnBodySearchOff.addEventListener('click', async () => {
    const status = contentIndexState || await window.dawithAPI.getContentIndexStatus();
    if (status.enabled) await turnContentIndexOff();
  });

  const closeContentIndexModal = () => { contentIndexModal.style.display = 'none'; };
  contentIndexAgree.addEventListener('change', () => { btnConfirmContentIndex.disabled = !contentIndexAgree.checked; });
  document.getElementById('btnCloseContentIndexModal').addEventListener('click', closeContentIndexModal);
  document.getElementById('btnCancelContentIndex').addEventListener('click', closeContentIndexModal);
  btnConfirmContentIndex.addEventListener('click', async () => {
    if (!contentIndexAgree.checked) return;
    closeContentIndexModal();
    await applyContentIndex(true, pendingContentRoots);
  });

  document.getElementById('btnAddContentRoot').addEventListener('click', async () => {
    const result = await window.dawithAPI.chooseRoot();
    if (!result || result.canceled || !result.path) return;
    const roots = (contentIndexState?.roots || []).slice();
    if (roots.some(root => root.toLowerCase() === String(result.path).toLowerCase())) return;
    roots.push(result.path);
    await applyContentIndex(true, roots);
  });

  document.getElementById('btnContentReindex').addEventListener('click', async () => {
    renderContentIndex(await window.dawithAPI.reindexContent());
  });

  contentRootsList.addEventListener('click', async event => {
    const button = event.target.closest('[data-remove-content-root]');
    if (!button) return;
    const roots = (contentIndexState?.roots || []).filter(root => root !== button.dataset.removeContentRoot);
    if (!roots.length) {
      showNotice('본문을 읽을 폴더가 하나는 있어야 합니다. 모두 빼려면 "본문 검색 끄기"를 누르세요.');
      return;
    }
    if (!await askConfirm(`이 폴더의 문서 내용을 본문 검색에서 뺄까요?\n${button.dataset.removeContentRoot}\n\n파일은 삭제되지 않고, 저장해 둔 내용만 지워집니다.`, { ok: '빼기' })) return;
    await applyContentIndex(true, roots);
  });
}

if (window.dawithAPI.onContentIndexStatus) {
  let lastBodyRefresh = 0;
  window.dawithAPI.onContentIndexStatus(status => {
    renderContentIndex(status);
    // Show newly read documents in an open body search, at most every 3 s.
    if (currentFilter === 'body:' && searchInput.value.trim() && Date.now() - lastBodyRefresh > 3000) {
      lastBodyRefresh = Date.now();
      executeSearch();
    }
  });
}
// The title-bar switch shows the current state from the start.
refreshContentIndex();

// Keyboard Navigation
document.addEventListener('keydown', (e) => {
  // If Quick Look open, Escape closes it
  if (quickLookModal.style.display === 'flex') {
    if (e.key === 'Escape' || e.code === 'Space') {
      quickLookModal.style.display = 'none';
      e.preventDefault();
      return;
    }
  }

  // Close modals on Escape
  if (e.key === 'Escape') {
    conversionModal.style.display = 'none';
    contentIndexModal.style.display = 'none';
    cmdPaletteModal.style.display = 'none';
    remoteModal.style.display = 'none';
    storageModal.style.display = 'none';
    settingsModal.style.display = 'none';
    syntaxModal.style.display = 'none';
    evidenceModal.style.display = 'none';
    contextMenu.style.display = 'none';
    closeToolsMenu();
    return;
  }

  const primaryModifier = e.metaKey || e.ctrlKey;

  // Focus search input on Cmd/Ctrl+F
  if (primaryModifier && e.key === 'f') {
    searchInput.focus();
    searchInput.select();
    e.preventDefault();
    return;
  }

  // Command Palette on Cmd/Ctrl+K
  if (primaryModifier && e.key === 'k') {
    openCommandPalette();
    e.preventDefault();
    return;
  }

  if (cmdPaletteModal.style.display === 'flex') {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      [...cmdPaletteList.querySelectorAll('.cmd-item')].find(item => item.offsetParent)?.click();
    }
    return;
  }

  // Keys below act on the file list. Leave them alone while a dialog is open,
  // while typing in another field, and on a button reached with Tab.
  const active = document.activeElement;
  if ([...document.querySelectorAll('.modal-overlay')].some(modal => modal.style.display === 'flex')) return;
  if (active !== searchInput && active?.matches('input, textarea, select')) return;
  if ((e.key === 'Enter' || e.code === 'Space') && active?.matches('button:focus-visible, a:focus-visible')) return;

  // If focus in searchInput, let Up/Down navigate table without losing focus
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (active?.matches('button')) active.blur();
    selectRow(Math.min(selectedIndex + 1, searchResults.length - 1));
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (active?.matches('button')) active.blur();
    selectRow(Math.max(selectedIndex - 1, 0));
  } else if (e.key === 'Enter') {
    if (selectedIndex >= 0 && searchResults[selectedIndex]) {
      if (primaryModifier) {
        openItemFolder(searchResults[selectedIndex]);
      } else {
        openItem(searchResults[selectedIndex]);
      }
    }
  } else if (e.code === 'Space' && document.activeElement !== searchInput) {
    if (selectedIndex >= 0 && searchResults[selectedIndex]) {
      e.preventDefault();
      showQuickLook(searchResults[selectedIndex]);
    }
  } else if (e.key === 'F2' && selectedIndex >= 0) {
    renameItemPrompt(searchResults[selectedIndex]);
  } else if (e.key === 'Delete' && selectedIndex >= 0) {
    // In the search box Delete still edits the text; at its end it means the file.
    if (active === searchInput && (searchInput.selectionStart !== searchInput.selectionEnd || searchInput.selectionEnd < searchInput.value.length)) return;
    deleteItemPrompt(searchResults[selectedIndex]);
  } else if (primaryModifier && e.key === 'c' && document.activeElement !== searchInput && selectedIndex >= 0) {
    copySelectedPaths();
  }
});

// Rename / Delete
function siblingPath(item, name) {
  const separator = item.path.endsWith('\\') || item.path.endsWith('/')
    ? ''
    : (item.path.includes('\\') ? '\\' : '/');
  return item.path + separator + name;
}

// The backend answers { success, error }; anything thrown becomes the same shape.
async function fileAction(action) {
  try {
    return await action();
  } catch (error) {
    return { success: false, error: errorText(error) };
  }
}

const NAME_NOT_ALLOWED = /[\\/:*?"<>|]/;

async function renameItemPrompt(item) {
  if (!item) return;
  let suggested = item.name;
  for (;;) {
    // Select the name without its extension, as Explorer and Finder do.
    const dot = item.isDir ? -1 : suggested.lastIndexOf('.');
    const answer = await askText('새 이름', suggested, { ok: '이름 변경', selectTo: dot > 0 ? dot : undefined });
    if (answer === null) return;
    const newName = answer.trim();
    if (!newName || newName === item.name) return;
    const result = NAME_NOT_ALLOWED.test(newName)
      ? { success: false, error: '이름에는 \\ / : * ? " < > | 를 쓸 수 없습니다.' }
      : await fileAction(() => window.dawithAPI.renameFile(getFullPath(item), siblingPath(item, newName)));
    if (result.success) break;
    await showNotice(`이름을 바꾸지 못했습니다.\n${result.error}`);
    suggested = newName;
  }
  executeSearch();
}

// Shared and external folders often have no trash of their own.
function trashNote(items) {
  return items.some(item => /^(\\\\|\/Volumes\/)/.test(getFullPath(item)))
    ? '\n\n공유폴더·외장 디스크의 파일은 휴지통에 남지 않고 바로 지워질 수 있습니다.'
    : '';
}

async function deleteItemPrompt(item) {
  if (!item) return;
  if (!await askConfirm(`휴지통으로 옮길까요?\n${item.name}${trashNote([item])}`, { ok: '휴지통으로 이동', danger: true })) return;
  const result = await fileAction(() => window.dawithAPI.deleteFile(getFullPath(item)));
  if (result.success) executeSearch();
  else showNotice(`지우지 못했습니다.\n${result.error}`);
}

async function copySelectedPaths() {
  const items = getSelectedItems();
  if (!items.length) return;
  await copyPathText(items.map(getFullPath).join('\n'));
}

async function batchRenameSelected() {
  const items = getSelectedItems().filter(item => item && !item.isDir);
  if (!items.length) {
    showNotice('파일을 두 개 이상 선택하세요. 폴더는 일괄 이름 변경에서 제외됩니다.');
    return;
  }
  const template = await askText('이름 일괄 변경\n{name} 원래 이름 · {n} 순번 · {ext} 확장자', '{name}_{n}.{ext}', { ok: '다음' });
  if (!template) return;
  const plans = items.map((item, index) => {
    const extension = item.ext || '';
    const stem = extension ? item.name.slice(0, -(extension.length + 1)) : item.name;
    const name = template
      .replace(/\{name\}/gi, () => stem)
      .replace(/\{n\}/gi, String(index + 1).padStart(2, '0'))
      .replace(/\{ext\}/gi, () => extension)
      .trim()
      .replace(/\.+$/, '');
    return { item, name };
  });
  if (!await askConfirm(`${items.length}개 파일의 이름을 바꿀까요?\n${plans[0].item.name} → ${plans[0].name}`, { ok: '이름 변경' })) return;

  let success = 0;
  const failures = [];
  for (const { item, name } of plans) {
    if (name === item.name) continue;
    const result = !name || NAME_NOT_ALLOWED.test(name)
      ? { success: false, error: '이름에 쓸 수 없는 글자가 있습니다.' }
      : await fileAction(() => window.dawithAPI.renameFile(getFullPath(item), siblingPath(item, name)));
    if (result.success) success++;
    else failures.push(`${item.name}: ${result.error}`);
  }
  selectedIndexes = new Set();
  updateSelectionUI();
  await executeSearch();
  showBatchResult(`${success}개 파일의 이름을 바꿨습니다.`, failures);
}

function showBatchResult(done, failures) {
  if (!failures.length) return showNotice(done);
  const more = failures.length > 5 ? `\n외 ${failures.length - 5}개` : '';
  return showNotice(`${done} ${failures.length}개는 그대로 두었습니다.\n${failures.slice(0, 5).join('\n')}${more}`);
}

async function deleteSelectedItems() {
  const items = getSelectedItems();
  if (!items.length) return;
  const names = items.slice(0, 5).map(item => item.name).join('\n') + (items.length > 5 ? `\n외 ${items.length - 5}개` : '');
  if (!await askConfirm(`${items.length}개 항목을 휴지통으로 옮길까요?\n${names}${trashNote(items)}`, { ok: '휴지통으로 이동', danger: true })) return;
  let success = 0;
  const failures = [];
  for (const item of items) {
    const result = await fileAction(() => window.dawithAPI.deleteFile(getFullPath(item)));
    if (result.success) success++;
    else failures.push(`${item.name}: ${result.error}`);
  }
  selectedIndexes = new Set();
  updateSelectionUI();
  await executeSearch();
  showBatchResult(`${success}개 항목을 휴지통으로 옮겼습니다.`, failures);
}

// Context Menu Setup
function showContextMenu(x, y, item) {
  currentContextItem = item;
  contextMenu.style.display = 'block';
  // Measure the menu so the last items (rename, delete) stay on screen.
  contextMenu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - contextMenu.offsetWidth - 8))}px`;
  contextMenu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - contextMenu.offsetHeight - 8))}px`;
}

document.addEventListener('click', (e) => {
  if (!contextMenu.contains(e.target)) {
    contextMenu.style.display = 'none';
  }
});

document.getElementById('ctxOpen').addEventListener('click', () => {
  if (currentContextItem) openItem(currentContextItem);
});
document.getElementById('ctxOpenFolder').addEventListener('click', () => {
  if (currentContextItem) openItemFolder(currentContextItem);
});
document.getElementById('ctxQuickLook').addEventListener('click', () => {
  if (currentContextItem) showQuickLook(currentContextItem);
});
document.getElementById('ctxConvert').addEventListener('click', () => {
  if (currentContextItem) openConversionDialog([currentContextItem]);
});
document.getElementById('ctxCopyPath').addEventListener('click', () => {
  if (currentContextItem) copyPathText(getFullPath(currentContextItem));
});
document.getElementById('ctxStar').addEventListener('click', () => {
  if (currentContextItem) toggleItemStar(currentContextItem);
});
document.getElementById('ctxTag').addEventListener('click', async () => {
  if (!currentContextItem) return;
  const full = getFullPath(currentContextItem);
  const before = currentContextItem.tags || [];
  const answer = await askText('태그\n쉼표로 나누어 여러 개를 달 수 있습니다. 띄어쓰기는 _로 바뀝니다.', before.join(', '), { ok: '저장' });
  if (answer === null) return;
  const after = [...new Set(answer.split(',').map(tag => tag.trim().replace(/^#+/, '').replace(/\s+/g, '_').slice(0, 40)).filter(Boolean))];
  const result = await fileAction(async () => {
    for (const tag of before.filter(tag => !after.includes(tag))) await window.dawithAPI.removeTag(full, tag);
    for (const tag of after.filter(tag => !before.includes(tag))) {
      const added = await window.dawithAPI.addTag(full, tag);
      if (added && added.success === false) return added;
    }
    return { success: true };
  });
  if (!result.success) showNotice(`태그를 저장하지 못했습니다.\n${result.error}`);
  executeSearch();
});
document.getElementById('ctxRename').addEventListener('click', () => {
  if (currentContextItem) renameItemPrompt(currentContextItem);
});
document.getElementById('ctxDelete').addEventListener('click', () => {
  if (currentContextItem) deleteItemPrompt(currentContextItem);
});

// UI Event Listeners
searchInput.addEventListener('input', triggerSearch);
// Some browsers send no input event after the syllable is finished; search
// again with the final text so it is matched exactly.
searchInput.addEventListener('compositionend', () => triggerSearch({ isComposing: false }));

clearBtn.addEventListener('click', () => {
  searchInput.value = '';
  clearBtn.style.display = 'none';
  searchInput.focus();
  executeSearch();
});

// Theme Toggle Logic
function initTheme() {
  const savedTheme = localStorage.getItem('theme') || 'light-theme';
  document.body.classList.remove('light-theme', 'dark-theme');
  document.body.classList.add(savedTheme);
  updateThemeIcon(savedTheme);
}

function updateThemeIcon(theme) {
  if (!btnThemeToggle) return;
  const icon = btnThemeToggle.querySelector('.tool-menu-icon');
  if (icon) {
    icon.textContent = theme === 'light-theme' ? '◐' : '☼';
  } else {
    btnThemeToggle.textContent = theme === 'light-theme' ? '🌙' : '☀️';
  }
}

if (btnThemeToggle) {
  btnThemeToggle.addEventListener('click', () => {
    const isLight = document.body.classList.contains('light-theme');
    const newTheme = isLight ? 'dark-theme' : 'light-theme';
    document.body.classList.remove('light-theme', 'dark-theme');
    document.body.classList.add(newTheme);
    updateThemeIcon(newTheme);
    localStorage.setItem('theme', newTheme);
  });
}

initTheme();

// AI Mode Toggle
// Category Filter Tabs
document.getElementById('filterTabs').addEventListener('click', (e) => {
  if (e.target.classList.contains('tab-btn')) {
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    e.target.classList.add('active');
    currentFilter = e.target.dataset.filter || '';
    resultsContainer.classList.toggle('is-body', currentFilter === 'body:');
    updateTableMinWidth();
    scopeRoot = '';
    updateScopeUI();
    setActivePreset('');
    executeSearch();
  }
});

document.getElementById('workPresets').addEventListener('click', (e) => {
  const button = e.target.closest('.sidebar-nav-item');
  if (!button) return;
  applyWorkspaceQuery(button.dataset.query || '');
});

sidebarRoots.addEventListener('click', (e) => {
  const button = e.target.closest('[data-root]');
  if (!button) return;
  applyWorkspaceQuery('', { scopeRoot: button.dataset.root });
});

bookmarkList.addEventListener('click', async (e) => {
  const removeButton = e.target.closest('[data-remove-bookmark]');
  if (removeButton) {
    await window.dawithAPI.removeBookmark(removeButton.dataset.removeBookmark);
    await refreshBookmarks();
    return;
  }
  const button = e.target.closest('[data-bookmark-id]');
  if (!button) return;
  const bookmarks = await window.dawithAPI.listBookmarks();
  const bookmark = bookmarks.find(item => item.id === button.dataset.bookmarkId);
  if (bookmark) applyWorkspaceQuery(bookmark.query, { scopeRoot: bookmark.scopeRoot, bookmarkId: bookmark.id });
});

historyList.addEventListener('click', (e) => {
  const button = e.target.closest('[data-history-query]');
  if (button) applyWorkspaceQuery(button.dataset.historyQuery);
});

document.getElementById('btnSaveBookmark').addEventListener('click', saveCurrentBookmark);
updateButton?.addEventListener('click', askToUpdate);
document.getElementById('btnCheckUpdates')?.addEventListener('click', () => checkForUpdates(true));
document.getElementById('btnClearHistory').addEventListener('click', async () => {
  await window.dawithAPI.clearSearchHistory();
  await refreshHistory();
});
document.getElementById('btnSidebarAddRoot').addEventListener('click', addSearchRoot);
document.getElementById('btnAllRootsScope').addEventListener('click', () => {
  scopeRoot = '';
  renderSidebarRoots(configuredRoots);
  updateScopeUI();
  setActivePreset(searchInput.value.trim());
  executeSearch();
});
document.getElementById('btnAddRootPrimary').addEventListener('click', async () => {
  await openRootSettings();
  document.getElementById('rootsList')?.scrollIntoView({ block: 'nearest' });
});
document.getElementById('btnAddRoot').addEventListener('click', addSearchRoot);
document.getElementById('btnClearScope').addEventListener('click', () => {
  scopeRoot = '';
  renderSidebarRoots(configuredRoots);
  updateScopeUI();
  setActivePreset(searchInput.value.trim());
  executeSearch();
});
document.getElementById('btnSidebarCollapse').addEventListener('click', () => {
  workspaceSidebar.classList.toggle('is-collapsed');
});

// Drag the sidebar's right edge to change its width; double-click resets it.
const SIDEBAR_WIDTH_KEY = 'dawith-sidebar-width';
const sidebarResizer = document.getElementById('sidebarResizer');
function setSidebarWidth(width, persist = true) {
  if (width === null) {
    workspaceSidebar.style.removeProperty('--sidebar-w');
    if (persist) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
    return;
  }
  const next = Math.round(Math.max(170, Math.min(480, width)));
  workspaceSidebar.style.setProperty('--sidebar-w', `${next}px`);
  if (persist) localStorage.setItem(SIDEBAR_WIDTH_KEY, String(next));
}
const savedSidebarWidth = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
if (savedSidebarWidth) setSidebarWidth(savedSidebarWidth, false);
if (sidebarResizer) {
  sidebarResizer.addEventListener('mousedown', event => {
    if (event.button !== 0 || workspaceSidebar.classList.contains('is-collapsed')) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = workspaceSidebar.getBoundingClientRect().width;
    document.body.classList.add('col-resizing');
    workspaceSidebar.classList.add('is-resizing');
    const onMove = ev => setSidebarWidth(startWidth + ev.clientX - startX, false);
    const onUp = ev => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('col-resizing');
      workspaceSidebar.classList.remove('is-resizing');
      setSidebarWidth(startWidth + ev.clientX - startX);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
  sidebarResizer.addEventListener('dblclick', () => setSidebarWidth(null));
}
document.getElementById('btnCopySelectedPaths').addEventListener('click', copySelectedPaths);
document.getElementById('btnConvertSelected').addEventListener('click', () => openConversionDialog(getSelectedItems()));
document.getElementById('btnBatchRename').addEventListener('click', batchRenameSelected);
document.getElementById('btnDeleteSelected').addEventListener('click', deleteSelectedItems);
document.getElementById('btnClearSelection').addEventListener('click', () => {
  selectedIndex = -1;
  selectedIndexes = new Set();
  updateSelectionUI();
  renderResults(searchResults, searchInput.value.trim());
});
document.getElementById('btnCloseConversion').addEventListener('click', () => {
  conversionModal.style.display = 'none';
});
conversionOptions.addEventListener('click', event => {
  const button = event.target.closest('[data-conversion-operation]');
  if (button) runConversion(button.dataset.conversionOperation);
});

document.getElementById('emptyExamples').addEventListener('click', (e) => {
  const button = e.target.closest('button[data-query]');
  if (!button) return;
  searchInput.value = button.dataset.query;
  searchInput.focus();
  executeSearch();
});

// Column resizing (drag the header borders, double-click to fit the contents)
const COLUMN_WIDTHS_KEY = 'dawith-column-widths';
const COLUMN_LIMITS = { name: [120, 1600], path: [160, 3000], size: [60, 240], mtime: [90, 260], ext: [50, 200] };
const resultsContainer = document.querySelector('.results-container');
let suppressSortClick = false;

// Like Explorer: columns keep their widths and the table scrolls sideways
// when they don't fit. The path column also takes any spare space.
function updateTableMinWidth() {
  const style = getComputedStyle(resultsContainer);
  const width = col => parseFloat(style.getPropertyValue(`--col-${col}-w`)) || 0;
  const total = ['name', 'path', 'size', 'mtime', 'ext'].reduce((sum, col) => sum + width(col), 0) + 128 + 14;
  resultsContainer.style.setProperty('--table-min-w', `${Math.round(total)}px`);
}

function setColumnWidth(col, width, { persist = true } = {}) {
  const [min, max] = COLUMN_LIMITS[col];
  const next = Math.round(Math.max(min, Math.min(width, max)));
  resultsContainer.style.setProperty(`--col-${col}-w`, `${next}px`);
  updateTableMinWidth();
  if (persist) {
    const saved = JSON.parse(localStorage.getItem(COLUMN_WIDTHS_KEY) || '{}');
    saved[col] = next;
    localStorage.setItem(COLUMN_WIDTHS_KEY, JSON.stringify(saved));
  }
}

try {
  const saved = JSON.parse(localStorage.getItem(COLUMN_WIDTHS_KEY) || '{}');
  Object.entries(saved).forEach(([col, width]) => {
    if (COLUMN_LIMITS[col] && Number.isFinite(width)) {
      resultsContainer.style.setProperty(`--col-${col}-w`, `${Math.max(COLUMN_LIMITS[col][0], width)}px`);
    }
  });
} catch (_) {
  localStorage.removeItem(COLUMN_WIDTHS_KEY);
}
updateTableMinWidth();

document.querySelectorAll('.table-header .col-resizer').forEach(handle => {
  const col = handle.dataset.resize;
  handle.addEventListener('click', e => e.stopPropagation());
  handle.addEventListener('mousedown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const th = handle.parentElement;
    const startX = e.clientX;
    const startWidth = th.getBoundingClientRect().width;
    let moved = false;
    handle.classList.add('dragging');
    document.body.classList.add('col-resizing');
    const onMove = ev => {
      if (Math.abs(ev.clientX - startX) > 2) moved = true;
      setColumnWidth(col, startWidth + ev.clientX - startX, { persist: false });
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      handle.classList.remove('dragging');
      document.body.classList.remove('col-resizing');
      if (moved) {
        setColumnWidth(col, th.getBoundingClientRect().width);
        // The mouseup can land on a header cell and fire a sort click; swallow it.
        suppressSortClick = true;
        setTimeout(() => { suppressSortClick = false; }, 0);
      }
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
  handle.addEventListener('dblclick', e => {
    e.preventDefault();
    e.stopPropagation();
    const cells = document.querySelectorAll(`#tableBody .td.col-${col}`);
    const header = handle.parentElement;
    let widest = header.scrollWidth;
    cells.forEach(cell => { widest = Math.max(widest, cell.scrollWidth); });
    setColumnWidth(col, widest + 4);
  });
});

// Table Column Sorting
document.querySelectorAll('.table-header .th').forEach(th => {
  th.addEventListener('click', () => {
    if (suppressSortClick) return;
    const col = th.dataset.col;
    if (!col) return;
    // Clicking a column cycles ascending → descending → default (relevance).
    if (currentSortBy !== col) {
      currentSortBy = col;
      currentSortOrder = 'asc';
    } else if (currentSortOrder === 'asc') {
      currentSortOrder = 'desc';
    } else {
      currentSortBy = '';
      currentSortOrder = 'asc';
    }
    document.querySelectorAll('.sort-indicator').forEach(el => el.remove());
    if (currentSortBy) {
      const indicator = document.createElement('span');
      indicator.className = 'sort-indicator';
      indicator.textContent = currentSortOrder === 'asc' ? '▲' : '▼';
      th.appendChild(indicator);
    }

    executeSearch();
  });
});

// Quick Look Dialog buttons
document.getElementById('qlBtnClose').addEventListener('click', () => {
  quickLookModal.style.display = 'none';
});
document.getElementById('qlBtnOpen').addEventListener('click', () => {
  if (selectedIndex >= 0) openItem(searchResults[selectedIndex]);
});
document.getElementById('qlBtnOpenFolder').addEventListener('click', () => {
  if (selectedIndex >= 0) openItemFolder(searchResults[selectedIndex]);
});

// Mobile Remote Modal
document.getElementById('btnRemoteServer').addEventListener('click', async () => {
  remoteModal.style.display = 'flex';
  const res = await window.dawithAPI.startRemoteServer(8888);
  if (res.success) {
    document.getElementById('qrImage').src = res.qrDataUrl;
    document.getElementById('remoteUrlInput').value = res.url;
    document.getElementById('remoteStatusText').textContent = `서버 실행 중: ${res.url}`;
  }
});
document.getElementById('btnCloseRemote').addEventListener('click', () => {
  remoteModal.style.display = 'none';
});
document.getElementById('btnCopyRemoteUrl').addEventListener('click', () => {
  const url = document.getElementById('remoteUrlInput').value;
  window.dawithAPI.copyPath(url);
  showNotice('원격 접속 URL이 클립보드에 복사되었습니다: ' + url);
});

// Storage Analyzer Modal
document.getElementById('btnStorageAnalyzer').addEventListener('click', async () => {
  storageModal.style.display = 'flex';
  setStorageTabActive(document.getElementById('tabStorageOverview'));
  loadStorageOverview(true);
});
document.getElementById('btnCloseStorage').addEventListener('click', () => {
  storageModal.style.display = 'none';
});

const evidenceRootSelect = document.getElementById('evidenceRootSelect');
const evidenceBody = document.getElementById('evidenceBody');
const btnSaveEvidence = document.getElementById('btnSaveEvidence');
let lastEvidenceReport = null;

function formatNumber(value) {
  return Number(value || 0).toLocaleString();
}

function renderEvidenceReport(report) {
  lastEvidenceReport = report;
  btnSaveEvidence.disabled = false;
  const summary = report.summary || {};
  const coverage = report.coverage || {};
  const statusLabel = coverage.status === 'complete' ? '범위 내 분석 완료' : '부분 분석 · 제한 있음';
  const relationships = (report.relationships || []).slice(0, 80);
  const observations = (report.observations || []).filter(item => item.kind && item.kind.startsWith('electron.')).slice(0, 60);
  const unknowns = (report.unknowns || []).slice(0, 60);
  const relationItems = relationships.length
    ? relationships.map(item => `<li><span class="evidence-code">${escapeHtml(item.source)}</span> → ${escapeHtml(item.target || item.specifier)} <small>(${escapeHtml(item.resolution)})</small></li>`).join('')
    : '<li>정적 import 관계가 없습니다.</li>';
  const boundaryItems = observations.length
    ? observations.map(item => `<li><span class="evidence-code">${escapeHtml(item.location && item.location.path)}</span><br>${escapeHtml(item.description)}</li>`).join('')
    : '<li>Electron 경계 후보가 발견되지 않았습니다.</li>';
  const unknownItems = unknowns.length
    ? unknowns.map(item => `<li><span class="evidence-code">${escapeHtml(item.path || item.kind)}</span> · ${escapeHtml(item.reason || 'unknown')}</li>`).join('')
    : '<li>현재 범위에서 미확인 항목이 없습니다.</li>';

  evidenceBody.innerHTML = `
    <div class="evidence-summary-grid">
      <div class="evidence-stat"><span class="evidence-stat-label">범위</span><strong class="evidence-stat-value"><span class="evidence-status ${coverage.status === 'complete' ? '' : 'partial'}">${statusLabel}</span></strong></div>
      <div class="evidence-stat"><span class="evidence-stat-label">파일</span><strong class="evidence-stat-value">${formatNumber(summary.files)}</strong></div>
      <div class="evidence-stat"><span class="evidence-stat-label">소스</span><strong class="evidence-stat-value">${formatNumber(summary.sourceFiles)}</strong></div>
      <div class="evidence-stat"><span class="evidence-stat-label">import</span><strong class="evidence-stat-value">${formatNumber(summary.resolvedImports)} / ${formatNumber(summary.imports)}</strong></div>
      <div class="evidence-stat"><span class="evidence-stat-label">Electron 경계</span><strong class="evidence-stat-value">${formatNumber(summary.electronBoundaries)}</strong></div>
    </div>
    <div class="evidence-columns">
      <section class="evidence-panel"><h4>소스 관계 · ${formatNumber(summary.imports)}건</h4><ul class="evidence-list">${relationItems}</ul></section>
      <section class="evidence-panel"><h4>Electron 경계 · ${formatNumber(summary.electronBoundaries)}건</h4><ul class="evidence-list">${boundaryItems}</ul></section>
      <section class="evidence-panel"><h4>미확인 · ${formatNumber(coverage.unknowns)}</h4><ul class="evidence-list">${unknownItems}</ul></section>
      <section class="evidence-panel"><h4>식별 정보</h4><ul class="evidence-list"><li>대상: <span class="evidence-code">${escapeHtml(report.subject && report.subject.path)}</span></li><li>SHA-256: <span class="evidence-code">${escapeHtml(report.subject && report.subject.sha256)}</span></li><li>소요 시간: ${formatNumber(report.durationMs)} ms</li><li>로컬 처리 · 외부 전송 없음 · AI 미사용</li></ul></section>
    </div>
    <p class="evidence-footnote">정적 후보는 실행을 증명하지 않습니다. 동적 import, 생성 코드, 제외 디렉터리와 예산 초과 항목은 미확인/제외로 표시됩니다.</p>
  `;
}

function populateEvidenceRoots(roots) {
  evidenceRootSelect.innerHTML = '';
  (roots || []).forEach(root => {
    const option = document.createElement('option');
    option.value = root;
    option.textContent = root;
    option.title = root;
    evidenceRootSelect.appendChild(option);
  });
  if (scopeRoot && (roots || []).includes(scopeRoot)) evidenceRootSelect.value = scopeRoot;
}

document.getElementById('btnEvidenceAnalyzer').addEventListener('click', async () => {
  const config = await window.dawithAPI.getConfig();
  populateEvidenceRoots(config.roots || []);
  evidenceBody.innerHTML = '<div class="evidence-empty">검색 폴더를 선택하고 분석을 시작하세요.</div>';
  btnSaveEvidence.disabled = true;
  evidenceModal.style.display = 'flex';
});
document.getElementById('btnCloseEvidence').addEventListener('click', () => {
  evidenceModal.style.display = 'none';
});
document.getElementById('btnRunEvidence').addEventListener('click', async () => {
  const root = evidenceRootSelect.value;
  if (!root) {
    evidenceBody.innerHTML = '<div class="evidence-empty">먼저 설정에서 검색 폴더를 추가하세요.</div>';
    return;
  }
  evidenceBody.innerHTML = '<div class="evidence-empty">파일 목록과 증거를 수집하는 중입니다…</div>';
  const result = await window.dawithAPI.analyzePath(root);
  if (!result.success) {
    evidenceBody.innerHTML = `<div class="evidence-empty">분석 실패: ${escapeHtml(result.error)}</div>`;
    return;
  }
  renderEvidenceReport(result.report);
});
btnSaveEvidence.addEventListener('click', async () => {
  if (!lastEvidenceReport) return;
  const result = await window.dawithAPI.saveAnalysisReport();
  if (result.success) showNotice(`증거 보고서를 저장했습니다.\n${result.filePath}`);
  else if (!result.canceled) showNotice(`저장 실패: ${result.error}`);
});

function storageError(data, fallback) {
  if (!data) return fallback;
  if (data.success === false) return data.error || fallback;
  return '';
}

// The overview and TOP 50 tabs share one snapshot while the modal is open.
let storageSnapshot = null;
async function getStorageSnapshot(refresh = false) {
  if (refresh || !storageSnapshot) storageSnapshot = await window.dawithAPI.getStorageAnalysis();
  return storageSnapshot;
}

async function loadStorageOverview(refresh = false) {
  const storageBody = document.getElementById('storageBody');
  storageBody.innerHTML = '<div class="storage-empty">색인을 집계하고 있습니다…</div>';
  let data;
  try {
    data = await getStorageSnapshot(refresh);
  } catch (error) {
    data = { success: false, error: String((error && error.message) || error) };
  }
  const error = storageError(data, '색인이 아직 준비되지 않았습니다.');
  if (error || !data.categories) {
    storageSnapshot = null;
    storageBody.innerHTML = `<div class="storage-empty">${escapeHtml(error || '용량 정보를 가져오지 못했습니다.')}</div>`;
    return;
  }
  const cats = data.categories;
  const share = bytes => (data.totalBytes ? bytes / data.totalBytes * 100 : 0);

  storageBody.innerHTML = `
    <div class="storage-summary">
      <h4>전체 색인 파일: ${data.totalFiles.toLocaleString()}개 (${formatBytes(data.totalBytes)})</h4>
      <p>카테고리별 디스크 사용량 현황입니다.${data.indexing ? ' 색인 중이라 숫자가 계속 늘어날 수 있습니다.' : ''}${data.notice ? ` ${escapeHtml(data.notice)}` : ''}</p>
    </div>
    <div class="storage-category-bar">
      <div class="storage-seg seg-doc" style="width: ${share(cats.documents.bytes)}%" title="문서"></div>
      <div class="storage-seg seg-pic" style="width: ${share(cats.pictures.bytes)}%" title="이미지"></div>
      <div class="storage-seg seg-video" style="width: ${share(cats.videos.bytes)}%" title="동영상"></div>
      <div class="storage-seg seg-audio" style="width: ${share(cats.audio.bytes)}%" title="오디오"></div>
      <div class="storage-seg seg-zip" style="width: ${share(cats.compressed.bytes)}%" title="압축"></div>
      <div class="storage-seg seg-exe" style="width: ${share(cats.executables.bytes)}%" title="실행"></div>
      <div class="storage-seg seg-other" style="width: ${share(cats.others.bytes)}%" title="기타"></div>
    </div>
    <div class="storage-category-grid">
      ${['documents', 'pictures', 'videos', 'audio', 'compressed', 'executables', 'others'].map(key => cats[key]).map(c => `
        <div class="storage-category-card">
          <div class="storage-category-label">${escapeHtml(c.label)}</div>
          <div class="storage-category-size">${formatBytes(c.bytes)}</div>
          <div class="storage-category-count">${c.count.toLocaleString()}개 파일</div>
        </div>
      `).join('')}
    </div>
  `;
}

document.getElementById('tabStorageOverview').addEventListener('click', (e) => {
  setStorageTabActive(e.target);
  loadStorageOverview();
});

document.getElementById('tabDuplicates').addEventListener('click', async (e) => {
  setStorageTabActive(e.target);
  const storageBody = document.getElementById('storageBody');
  storageBody.innerHTML = '<div class="storage-empty">크기가 같은 파일의 내용을 비교하고 있습니다… (최대 20초)</div>';

  let res;
  try {
    // 1 MB and up: small files barely matter for space and would mean many more reads.
    res = await window.dawithAPI.findDuplicates({ minSize: 1024 * 1024 });
  } catch (error) {
    res = { success: false, error: String((error && error.message) || error) };
  }
  if (!document.getElementById('tabDuplicates').classList.contains('active')) return;
  const error = storageError(res, '중복 파일을 확인하지 못했습니다.');
  if (error || !Array.isArray(res.groups)) {
    storageBody.innerHTML = `<div class="storage-empty">${escapeHtml(error || '중복 파일을 확인하지 못했습니다.')}</div>`;
    return;
  }
  const partialNote = res.partial
    ? `<p class="duplicate-note">시간 제한으로 절약 효과가 큰 후보 ${res.checkedGroups.toLocaleString()}/${res.candidateGroups.toLocaleString()}개 묶음까지만 확인했습니다.</p>`
    : '';
  const scopeNote = res.notice ? `<p class="duplicate-note">${escapeHtml(res.notice)}</p>` : '';
  if (res.groups.length === 0) {
    storageBody.innerHTML = `<div class="storage-empty storage-empty-success">1MB 이상 중복 파일이 없습니다.</div>${scopeNote}${partialNote}`;
    return;
  }
  const totalGroups = res.totalGroups || res.groups.length;
  const shownNote = totalGroups > res.groups.length ? ` 절약 효과가 큰 ${res.groups.length}개 묶음만 표시합니다.` : '';

  storageBody.innerHTML = `
    <div class="duplicate-summary">
      발견된 중복 그룹: <strong>${totalGroups.toLocaleString()}개</strong> · 절약 가능한 공간: <strong>${formatBytes(res.totalWastedBytes)}</strong>
    </div>
    <p class="duplicate-note">1MB 이상 파일 중 크기와 내용이 같은 파일입니다. 16MB가 넘는 파일은 처음·중간·끝 부분을 비교합니다.${shownNote}</p>
    ${scopeNote}${partialNote}
    <div class="duplicate-list">
      ${res.groups.map(grp => `
        <div class="duplicate-group">
          <div class="duplicate-group-heading">
            <span>${escapeHtml(grp.items[0].name)} (${formatBytes(grp.size)})</span>
            <span class="duplicate-count">${grp.items.length}개 중복</span>
          </div>
          ${grp.items.map(it => `
            <div class="duplicate-path-row">
              <span class="duplicate-path" title="${escapeHtml(getFullPath(it))}">${escapeHtml(getFullPath(it))}</span>
              <button class="btn btn-sm btn-ghost" type="button" data-open-duplicate-folder="${escapeHtml(getFullPath(it))}">위치</button>
            </div>
          `).join('')}
        </div>
      `).join('')}
    </div>
  `;
  storageBody.querySelectorAll('[data-open-duplicate-folder]').forEach(button => {
    button.addEventListener('click', () => openFolderPath(button.dataset.openDuplicateFolder));
  });
});

document.getElementById('tabLargestFiles').addEventListener('click', async (e) => {
  setStorageTabActive(e.target);
  const storageBody = document.getElementById('storageBody');
  let data;
  try {
    data = await getStorageSnapshot();
  } catch (error) {
    data = { success: false, error: String((error && error.message) || error) };
  }
  const error = storageError(data, '색인이 아직 준비되지 않았습니다.');
  if (error || !Array.isArray(data.topLargest)) {
    storageSnapshot = null;
    storageBody.innerHTML = `<div class="storage-empty">${escapeHtml(error || '파일 목록을 가져오지 못했습니다.')}</div>`;
    return;
  }
  storageBody.innerHTML = `
    <div style="max-height:400px; overflow-y:auto;">
      <table class="syntax-table">
        <thead><tr><th>순위</th><th>파일명</th><th>크기</th><th>경로</th><th></th></tr></thead>
        <tbody>
          ${data.topLargest.map((f, i) => `
            <tr>
              <td>#${i + 1}</td>
              <td style="font-weight:600;">${escapeHtml(f.name)}</td>
              <td style="color:var(--accent); font-weight:bold;">${formatBytes(f.size)}</td>
              <td style="color:var(--text-muted); font-size:11px;">${escapeHtml(f.path)}</td>
              <td><button class="btn btn-sm btn-ghost" type="button" data-open-largest-folder="${escapeHtml(getFullPath(f))}">위치</button></td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
  storageBody.querySelectorAll('[data-open-largest-folder]').forEach(button => {
    button.addEventListener('click', () => openFolderPath(button.dataset.openLargestFolder));
  });
});

function setStorageTabActive(btn) {
  document.querySelectorAll('.storage-tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}

// Export Dialog
document.getElementById('btnExport').addEventListener('click', async () => {
  if (searchResults.length === 0) {
    showNotice('내보낼 검색 결과가 없습니다.');
    return;
  }
  const res = await window.dawithAPI.exportResults('csv', searchResults);
  if (res.success) {
    showNotice(`성공적으로 저장되었습니다:\n${res.filePath} (${res.count}개 항목)`);
  }
});

// Settings Dialog
document.getElementById('btnChooseSimpleMode')?.addEventListener('click', () => saveUiMode('simple', true));
document.getElementById('btnChooseAdvancedMode')?.addEventListener('click', () => saveUiMode('advanced', true));
document.getElementById('btnSetSimpleMode')?.addEventListener('click', () => saveUiMode('simple'));
document.getElementById('btnSetAdvancedMode')?.addEventListener('click', () => saveUiMode('advanced'));
viewSimpleButton?.addEventListener('click', () => saveUiMode('simple'));
viewAdvancedButton?.addEventListener('click', () => saveUiMode('advanced'));

async function openGeneralSettings() {
  document.getElementById('toolsMenu')?.setAttribute('hidden', '');
  document.getElementById('btnTools')?.setAttribute('aria-expanded', 'false');
  const cfg = await openRootSettings({ fromTop: true });
  applyUiMode(cfg.uiMode || 'advanced');
}
document.getElementById('btnSettings').addEventListener('click', openGeneralSettings);
document.getElementById('btnTitleSettings')?.addEventListener('click', openGeneralSettings);
document.getElementById('btnCloseSettings').addEventListener('click', () => {
  settingsModal.style.display = 'none';
});

const networkRootForm = document.getElementById('networkRootForm');
const networkRootInput = document.getElementById('networkRootInput');
const networkRootStatus = document.getElementById('networkRootStatus');

function closeNetworkRootForm() {
  networkRootForm.hidden = true;
  networkRootInput.value = '';
  networkRootStatus.textContent = 'Windows 공유폴더는 현재 Windows 계정의 접근 권한으로 확인합니다. macOS는 Finder에서 연결한 뒤 /Volumes 경로를 사용하세요.';
  networkRootStatus.classList.remove('error', 'success');
}

document.getElementById('btnAddNetworkRoot').addEventListener('click', () => {
  networkRootForm.hidden = false;
  networkRootStatus.textContent = '예: \\\\server\\share 또는 Z:\\문서. 현재 Windows 계정으로 접근 가능한 위치만 추가됩니다.';
  networkRootStatus.classList.remove('error', 'success');
  networkRootInput.focus();
});
document.getElementById('btnCancelNetworkRoot').addEventListener('click', closeNetworkRootForm);
document.getElementById('btnSaveNetworkRoot').addEventListener('click', async () => {
  const input = networkRootInput.value.trim();
  const button = document.getElementById('btnSaveNetworkRoot');
  if (!input) {
    networkRootStatus.textContent = '공유 폴더 경로를 입력하세요.';
    networkRootStatus.classList.add('error');
    networkRootInput.focus();
    return;
  }
  setButtonBusy(button, true, '연결 확인 중…', '연결 확인 및 추가');
  networkRootStatus.textContent = '공유 폴더 연결과 권한을 확인하는 중입니다…';
  networkRootStatus.classList.remove('error', 'success');
  try {
    const inspected = await window.dawithAPI.inspectRoot(input);
    if (!inspected.success) {
      networkRootStatus.textContent = inspected.error;
      networkRootStatus.classList.add('error');
      return;
    }
    const config = await window.dawithAPI.getConfig();
    const roots = Array.from(new Set([...(config.roots || []), inspected.path]));
    await window.dawithAPI.saveConfig({ roots });
    renderSidebarRoots(roots, config.localRoots || []);
    renderSettingsRoots(roots, config.localRoots || []);
    closeNetworkRootForm();
    setRootStatus(`${inspected.label}가 추가되었습니다. 다시 읽는 중…`);
    // Keep the settings window open so the user can see the new location and
    // the progress banner while a large or remote share is indexed.
    reindexFromSettings().catch(error => {
      console.error('Failed to reindex after adding root:', error);
    });
  } catch (error) {
    networkRootStatus.textContent = error.message || '공유폴더를 추가하지 못했습니다.';
    networkRootStatus.classList.add('error');
  } finally {
    setButtonBusy(button, false, '', '연결 확인 및 추가');
  }
});
networkRootInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') document.getElementById('btnSaveNetworkRoot').click();
  if (event.key === 'Escape') closeNetworkRootForm();
});

document.getElementById('rootsList').addEventListener('click', async event => {
  const openButton = event.target.closest('[data-open-root]');
  if (openButton) {
    try {
      const result = await window.dawithAPI.openFolder(openButton.dataset.openRoot);
      if (result && result.success === false) throw new Error(result.error || '폴더를 열 수 없습니다.');
    } catch (error) {
      setRootStatus(error.message || '폴더를 열 수 없습니다.', 'error');
    }
    return;
  }
  const button = event.target.closest('[data-remove-root]');
  if (!button) return;
  const root = button.dataset.removeRoot;
  const config = await window.dawithAPI.getConfig();
  const isLocal = (config.localRoots || []).includes(root);
  const question = isLocal
    ? `이 드라이브를 검색에서 뺄까요?\n${root}\n\n파일은 삭제되지 않습니다. 아래 '검색에서 뺀 드라이브'에서 언제든 다시 포함할 수 있습니다.`
    : `이 검색 위치를 제거할까요?\n${root}\n\n파일은 삭제되지 않습니다.`;
  if (!await askConfirm(question, { ok: isLocal ? '빼기' : '제거' })) return;
  const roots = (config.roots || []).filter(item => item !== root);
  if (!roots.length) {
    showNotice('검색 위치는 한 곳 이상 필요합니다. 다른 위치를 먼저 추가하세요.');
    return;
  }
  const localRoots = (config.localRoots || []).filter(item => item !== root);
  const excludedLocalRoots = isLocal
    ? Array.from(new Set([...(config.excludedLocalRoots || []), root]))
    : (config.excludedLocalRoots || []);
  setButtonBusy(button, true, '제거 중…', '제거');
  try {
    await window.dawithAPI.saveConfig({ roots, localRoots, excludedLocalRoots });
    configuredExcludedLocalRoots = excludedLocalRoots.slice();
    renderSidebarRoots(roots, localRoots);
    renderSettingsRoots(roots, localRoots);
    renderExcludedLocalRoots();
    setRootStatus(isLocal ? `${root} 드라이브를 검색에서 뺐습니다. 다시 읽는 중…` : '검색 위치를 제거했습니다. 다시 읽는 중…');
    await reindexFromSettings();
  } catch (error) {
    setRootStatus(error.message || '검색 위치를 제거하지 못했습니다.', 'error');
  }
});
document.getElementById('excludedRootsList')?.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-include-root]');
  if (!button) return;
  const root = button.dataset.includeRoot;
  const config = await window.dawithAPI.getConfig();
  const excludedLocalRoots = (config.excludedLocalRoots || []).filter(item => item !== root);
  const localRoots = Array.from(new Set([...(config.localRoots || []), root]));
  const roots = Array.from(new Set([...(config.roots || []), root]));
  setButtonBusy(button, true, '포함 중…', '다시 포함');
  try {
    await window.dawithAPI.saveConfig({ roots, localRoots, excludedLocalRoots });
    configuredExcludedLocalRoots = excludedLocalRoots.slice();
    renderSidebarRoots(roots, localRoots);
    renderSettingsRoots(roots, localRoots);
    renderExcludedLocalRoots();
    setRootStatus(`${root} 드라이브를 다시 검색합니다. 다시 읽는 중…`);
    await reindexFromSettings();
  } catch (error) {
    setRootStatus(error.message || '드라이브를 다시 포함하지 못했습니다.', 'error');
  }
});
document.getElementById('btnReindexNow').addEventListener('click', async () => {
  try {
    await reindexFromSettings({ close: true });
  } catch (error) {
    console.error('Failed to reindex search roots:', error);
  }
});
document.getElementById('btnInstallGoz')?.addEventListener('click', async () => {
  const status = document.getElementById('nativeEngineStatus');
  const button = document.getElementById('btnInstallGoz');
  if (status) status.textContent = '관리자 권한 요청 중…';
  if (button) button.disabled = true;
  try {
    const result = await window.dawithAPI.installGozBackend();
    if (status) status.textContent = result.message || (result.success ? '설치 완료' : '설치하지 못했습니다.');
    if (result.success) {
      setTimeout(initBackendStatus, 800);
    }
  } catch (error) {
    if (status) status.textContent = error.message || '설치하지 못했습니다.';
  } finally {
    if (button) button.disabled = false;
  }
});

// Syntax Guide
document.getElementById('syntaxHintBtn').addEventListener('click', () => {
  window.dawithAPI.openGuide().then(result => {
    if (!result?.success) throw new Error(result?.error || '사용 안내를 열지 못했습니다.');
  }).catch(() => {
    showNotice('사용 안내 페이지를 열지 못했습니다. 인터넷 연결을 확인한 뒤 다시 눌러 주세요.');
  });
});
document.getElementById('btnCloseSyntax').addEventListener('click', () => {
  syntaxModal.style.display = 'none';
});

// Titlebar Controls
document.getElementById('btnMinimize').addEventListener('click', () => window.dawithAPI.minimizeWindow());
document.getElementById('btnMaximize').addEventListener('click', () => window.dawithAPI.maximizeWindow());
document.getElementById('btnClose').addEventListener('click', async () => {
  // The window goes to the tray and indexing keeps running; say so once.
  if (localStorage.getItem('dawith-tray-hint') !== '1') {
    localStorage.setItem('dawith-tray-hint', '1');
    const mac = /Mac/.test(navigator.platform);
    await showNotice(mac
      ? '창을 닫아도 계속 켜져 있습니다.\nDawith Search는 화면 위 메뉴 막대에서 파일 목록을 계속 최신으로 유지합니다.\n\n다시 열려면 메뉴 막대의 아이콘을 누르고, 완전히 끄려면 아이콘을 오른쪽 클릭해 [종료]를 누르세요.'
      : '창을 닫아도 계속 켜져 있습니다.\nDawith Search는 화면 오른쪽 아래 알림 영역(트레이)에서 파일 목록을 계속 준비하고 최신으로 유지합니다.\n\n다시 열려면 트레이 아이콘을 누르고, 완전히 끄려면 트레이 아이콘을 오른쪽 클릭해 [종료]를 누르세요.');
  }
  window.dawithAPI.closeWindow();
});

// Realtime Index Status
// First-run guide: while the first file list is being built, explain what is
// happening so new users are not left wondering why results are still coming
// in. Shown once (until the first indexing run finishes), after the screen
// mode choice is closed so two dialogs never stack.
const INDEX_INTRO_DONE = 'dawith-index-intro-done';
const indexIntroModal = document.getElementById('indexIntroModal');
let indexIntroPending = false;
let indexIntroDismissed = false;

function indexIntroWanted() {
  return indexIntroModal && !indexIntroDismissed && localStorage.getItem(INDEX_INTRO_DONE) !== '1';
}

function showIndexIntro() {
  if (!indexIntroWanted() || indexIntroModal.style.display === 'flex') return;
  if (modeChoiceModal && modeChoiceModal.style.display === 'flex') { indexIntroPending = true; return; }
  indexIntroPending = false;
  indexIntroModal.querySelector('.index-intro-dialog').classList.add('is-working');
  indexIntroModal.style.display = 'flex';
}

function updateIndexIntro(data = {}) {
  if (!indexIntroModal) return;
  const stats = data.stats || data;
  const found = Number(stats.totalFiles || 0) + Number(stats.totalFolders || 0);
  if (data.status === 'indexing-progress') {
    const rootIndex = Number(stats.rootIndex || 0);
    const totalRoots = Math.max(1, Number(stats.totalRoots || 1));
    document.getElementById('indexIntroCount').textContent = `${found.toLocaleString()}개 확인`;
    document.getElementById('indexIntroWhere').textContent = `${getPathLabel(stats.root || '')} 읽는 중 (${rootIndex + 1}/${totalRoots})`;
    document.getElementById('indexIntroBar').style.width = `${Math.min(95, Math.max(12, ((rootIndex + 0.5) / totalRoots) * 100))}%`;
  }
  if (data.status === 'idle') {
    localStorage.setItem(INDEX_INTRO_DONE, '1');
    indexIntroModal.querySelector('.index-intro-dialog').classList.remove('is-working');
    document.getElementById('indexIntroKicker').textContent = '준비 완료';
    document.getElementById('indexIntroTitle').textContent = '파일 목록 준비가 끝났습니다';
    document.getElementById('indexIntroCount').textContent = `${found.toLocaleString()}개 확인`;
    document.getElementById('indexIntroWhere').textContent = '이제 모든 위치를 검색할 수 있습니다.';
    document.getElementById('indexIntroBar').style.width = '100%';
    const startButton = document.getElementById('btnIndexIntroClose');
    startButton.disabled = false;
    startButton.textContent = '검색 시작하기';
    document.getElementById('btnIndexIntroHide').hidden = true;
  }
}

document.getElementById('btnIndexIntroHide')?.addEventListener('click', () => {
  indexIntroDismissed = true;
  indexIntroModal.style.display = 'none';
});

document.getElementById('btnIndexIntroClose')?.addEventListener('click', () => {
  indexIntroDismissed = true;
  indexIntroModal.style.display = 'none';
  searchInput.focus();
});

if (modeChoiceModal) {
  new MutationObserver(() => {
    if (indexIntroPending && modeChoiceModal.style.display !== 'flex') showIndexIntro();
  }).observe(modeChoiceModal, { attributes: true, attributeFilter: ['style'] });
}

// Title-bar progress bar. The total is unknown while walking the disk, so
// the bar measures against the file count of the last finished run; on the
// very first run it estimates from which location is being read.
const LAST_INDEX_TOTAL = 'dawith-last-index-total';
const titleProgress = document.getElementById('titleProgress');
const titleProgressFill = document.getElementById('titleProgressFill');
const titleProgressPct = document.getElementById('titleProgressPct');
let titleProgressHideTimer = null;

function setTitleProgress(percent) {
  if (!titleProgress) return;
  clearTimeout(titleProgressHideTimer);
  titleProgress.hidden = false;
  titleProgressPct.hidden = false;
  const value = Math.max(2, Math.min(100, Math.round(percent)));
  titleProgressFill.style.width = `${value}%`;
  titleProgressPct.textContent = `${value}%`;
}

function updateTitleProgress(data = {}) {
  const stats = data.stats || data;
  const found = Number(stats.totalFiles || 0) + Number(stats.totalFolders || 0);
  if (data.status === 'indexing') setTitleProgress(2);
  if (data.status === 'indexing-progress') {
    const lastTotal = Number(localStorage.getItem(LAST_INDEX_TOTAL) || 0);
    if (lastTotal > 0) {
      setTitleProgress(Math.min(97, (found / lastTotal) * 100));
    } else {
      const rootIndex = Number(stats.rootIndex || 0);
      const totalRoots = Math.max(1, Number(stats.totalRoots || 1));
      const withinRoot = found / (found + 60000);
      setTitleProgress(Math.min(95, ((rootIndex + withinRoot) / totalRoots) * 100));
    }
  }
  if (data.status === 'idle') {
    if (found > 0) localStorage.setItem(LAST_INDEX_TOTAL, String(found));
    setTitleProgress(100);
    titleProgressHideTimer = setTimeout(() => {
      titleProgress.hidden = true;
      titleProgressPct.hidden = true;
    }, 2500);
  }
}

window.dawithAPI.onIndexStatus((data) => {
  updateIndexingBanner(data);
  updateTitleProgress(data);
  if (data.status === 'indexing' || data.status === 'indexing-progress') showIndexIntro();
  updateIndexIntro(data);
  if (data.status === 'indexing') {
    statusDot.className = 'status-dot indexing';
    titlebarStatus.textContent = '색인 작업 진행 중...';
  } else if (data.status === 'idle') {
    statusDot.className = 'status-dot';
    titlebarStatus.textContent = backendStatus?.textContent?.includes('Spotlight')
      ? 'Spotlight 사용 중'
      : '색인 완료';
    executeSearch();
  } else if (data.status === 'updated') {
    executeSearch();
  } else if (data.status === 'indexing-progress') {
    titlebarStatus.textContent = `색인 중 · ${Number((data.stats?.totalFiles || 0) + (data.stats?.totalFolders || 0)).toLocaleString()}개`;
    statTotalIndexed.textContent = `색인 항목: ${Number((data.stats?.totalFiles || 0) + (data.stats?.totalFolders || 0)).toLocaleString()}개`;
    refreshResultsForIndexing();
  } else if (data.status === 'error') {
    statusDot.className = 'status-dot error';
    titlebarStatus.textContent = '색인 오류';
  }
});

async function initBackendStatus() {
  try {
    const status = await window.dawithAPI.getBackendStatus();
    if (backendStatus) backendStatus.textContent = status.label || '로컬 색인';
    // The setting is about a Windows service only.
    if (/Mac|Linux/.test(navigator.platform)) document.getElementById('nativeEngineSetting').style.display = 'none';
    if (status.backend === 'spotlight') titlebarStatus.textContent = 'Spotlight 사용 중';
    const nativeEngineStatus = document.getElementById('nativeEngineStatus');
    const installGozButton = document.getElementById('btnInstallGoz');
    if (nativeEngineStatus) nativeEngineStatus.textContent = status.detail || status.label || '로컬 색인 모드';
    if (installGozButton && status.backend !== 'goz') installGozButton.textContent = 'Windows 엔진 설치·시작';
    if (installGozButton && status.backend === 'goz') {
      installGozButton.textContent = 'goz 연결됨';
      installGozButton.disabled = true;
    }
  } catch (error) {
    if (backendStatus) backendStatus.textContent = '로컬 색인';
    const nativeEngineStatus = document.getElementById('nativeEngineStatus');
    if (nativeEngineStatus) nativeEngineStatus.textContent = '로컬 색인 모드';
  }
}

// Initial Search on App Launch
initBackendStatus();
initWorkspace();
executeSearch();
setTimeout(() => checkForUpdates(false), 1200);
// A release can be published while the app remains open. Re-check when the
// window becomes active and periodically in the background so the update
// button reflects the latest GitHub release without requiring a restart.
window.addEventListener('focus', () => checkForUpdates(false));
setInterval(() => checkForUpdates(false), 10 * 60 * 1000);
