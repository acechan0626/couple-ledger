import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  DEFAULT_CATEGORIES,
  DEFAULT_TEMPLATES,
  formatLocalDate,
} from './config.js';
import {
  appendCalcKey,
  evaluateExpression,
  hasOperator,
  formatMoney,
  formatNumber,
  computeShares,
  computeMonthlySummary,
  roundMoney,
} from './calc.js';
import {
  api,
  getGasUrl,
  setGasUrl,
  validateGasUrl,
  loadCachedCloudData,
  saveCachedCloudData,
  clearCachedCloudData,
  resetDemoData,
} from './api.js';

const $ = (id) => document.getElementById(id);

const WEEKDAYS = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];

const state = {
  activeView: 'view-add',
  syncing: false,
  saving: false,
  spreadsheetName: '',
  spreadsheetUrl: '',
  settings: { ...DEFAULT_SETTINGS },
  categories: [...DEFAULT_CATEGORIES],
  templates: [...DEFAULT_TEMPLATES],
  transactions: [],

  // 本機裝置設定
  deviceIdentity: localStorage.getItem(STORAGE_KEYS.IDENTITY) === 'B' ? 'B' : 'A',
  themePreference: localStorage.getItem(STORAGE_KEYS.THEME) || 'system',

  // 記一筆表單狀態
  add: {
    type: '支出',
    expr: '',
    category: '飲食',
    payer: localStorage.getItem(STORAGE_KEYS.IDENTITY) === 'B' ? 'B' : 'A',
    splitMode: 'equal', // 'equal' | 'onlyA' | 'onlyB' | 'custom'
    customShareA: null,
    date: formatLocalDate(new Date()),
    note: '',
    activeTemplateId: null,
  },

  // 明細頁狀態
  ledger: {
    yearMonth: formatLocalDate(new Date()).slice(0, 7),
    search: '',
    filter: 'all', // 'all' | '支出' | '收入' | 'payerA' | 'payerB'
    category: '',
  },

  // 設定頁分類管理目前頁籤
  catManageType: '支出',

  // 編輯明細 Modal 暫存狀態
  edit: {
    type: '支出',
    payer: 'A',
    splitMode: 'equal',
  },
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'normal', duration = 2600) {
  const container = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast${type === 'error' ? ' error' : ''}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s ease';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

/* ==================== THEME ==================== */
function getEffectiveTheme() {
  if (state.themePreference === 'light' || state.themePreference === 'dark') {
    return state.themePreference;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme() {
  const effective = getEffectiveTheme();
  document.documentElement.setAttribute('data-theme', effective);
  $('meta-theme-color').setAttribute('content', effective === 'dark' ? '#0B0E14' : '#4F46E5');
  $('icon-sun').classList.toggle('hidden', effective !== 'dark');
  $('icon-moon').classList.toggle('hidden', effective === 'dark');

  document.querySelectorAll('#settings-theme-group .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.theme === state.themePreference);
  });
}

function setThemePreference(pref) {
  state.themePreference = pref;
  localStorage.setItem(STORAGE_KEYS.THEME, pref);
  applyTheme();
}

/* ==================== DATA HYDRATION & SYNC ==================== */
function applyBootstrapPayload(payload) {
  if (!payload) return;
  state.spreadsheetName = payload.spreadsheetName || '';
  state.spreadsheetUrl = payload.spreadsheetUrl || '';
  state.settings = { ...DEFAULT_SETTINGS, ...(payload.settings || {}) };
  state.categories = Array.isArray(payload.categories) && payload.categories.length
    ? payload.categories
    : [...DEFAULT_CATEGORIES];
  state.templates = Array.isArray(payload.templates) ? payload.templates : [];
  state.transactions = Array.isArray(payload.transactions) ? payload.transactions : [];

  ensureValidAddCategory();
  renderAll();
}

function persistLocalCacheIfCloud() {
  if (!api.isCloudMode()) return;
  saveCachedCloudData({
    ok: true,
    spreadsheetName: state.spreadsheetName,
    spreadsheetUrl: state.spreadsheetUrl,
    settings: state.settings,
    categories: state.categories,
    templates: state.templates,
    transactions: state.transactions,
  });
}

function setSyncingUI(isSyncing) {
  state.syncing = isSyncing;
  $('btn-sync').classList.toggle('spinning', isSyncing);
  updateConnectionStatusUI();
}

async function syncFromBackend({ silent = false } = {}) {
  setSyncingUI(true);
  try {
    const data = await api.bootstrap();
    applyBootstrapPayload(data);
    if (!silent) {
      showToast(api.isCloudMode() ? '已與 Google 試算表同步 ✓' : '已載入本機預覽資料');
    }
    return true;
  } catch (err) {
    console.error(err);
    showToast(err.message || '同步失敗，請檢查網路或 GAS 網址', 'error', 4000);
    return false;
  } finally {
    setSyncingUI(false);
  }
}

/* ==================== SHARE LINK AUTO-BINDING ==================== */
function checkShareLinkOnBoot() {
  const url = new URL(window.location.href);
  const gasParam = url.searchParams.get('gas');
  if (!gasParam) return false;

  const check = validateGasUrl(gasParam);
  // 立即從網址列清除參數，避免留在歷史紀錄或截圖中
  url.searchParams.delete('gas');
  window.history.replaceState({}, '', url.pathname + url.search + url.hash);

  if (check.ok) {
    setGasUrl(check.url);
    clearCachedCloudData();
    return true;
  }
  showToast('分享連結中的試算表網址無效', 'error');
  return false;
}

function buildShareLink() {
  const gasUrl = getGasUrl();
  if (!gasUrl) return '';
  const base = window.location.origin + window.location.pathname;
  return `${base}?gas=${encodeURIComponent(gasUrl)}`;
}

/* ==================== RENDERING ==================== */
function renderAll() {
  renderHeaderAndLabels();
  renderAddView();
  renderLedgerView();
  renderSettingsView();
}

function updateConnectionStatusUI() {
  const connected = api.isCloudMode();
  const pill = $('connection-pill');
  const label = $('status-label');
  const badge = $('settings-conn-badge');

  pill.classList.toggle('connected', connected && !state.syncing);
  pill.classList.toggle('syncing', state.syncing);

  if (state.syncing) {
    label.textContent = '同步中...';
  } else if (connected) {
    label.textContent = '試算表已連線';
  } else {
    label.textContent = '本機預覽';
  }

  badge.textContent = connected ? '已連線 Google 試算表' : '本機預覽模式';
  badge.classList.toggle('connected', connected);

  $('connected-extras').classList.toggle('hidden', !connected);
  $('btn-disconnect-gas').classList.toggle('hidden', !connected);
  $('demo-tools-wrap').classList.toggle('hidden', connected);

  if (connected) {
    $('connected-sheet-name').textContent = state.spreadsheetName
      ? `試算表：${state.spreadsheetName}`
      : '已連線至 Google 試算表';
    const openLink = $('link-open-sheet');
    if (state.spreadsheetUrl) {
      openLink.href = state.spreadsheetUrl;
      openLink.classList.remove('hidden');
    } else {
      openLink.classList.add('hidden');
    }
  }
}

function renderHeaderAndLabels() {
  const { memberA, memberB, currency, appTitle } = state.settings;
  document.title = appTitle;
  $('header-title').textContent = appTitle;
  $('add-currency').textContent = currency;

  // 記一筆成員名稱
  $('add-payer-a').textContent = memberA;
  $('add-payer-b').textContent = memberB;
  $('add-split-only-a').textContent = `${memberA}全額`;
  $('add-split-only-b').textContent = `${memberB}全額`;
  $('custom-label-a').textContent = `${memberA}負擔`;
  $('custom-label-b').textContent = `${memberB}負擔`;

  // 明細頁成員名稱
  $('stat-name-a').textContent = memberA;
  $('stat-name-b').textContent = memberB;
  $('filter-payer-a').textContent = `${memberA}付`;
  $('filter-payer-b').textContent = `${memberB}付`;

  // 設定頁成員名稱
  $('settings-me-a').textContent = memberA;
  $('settings-me-b').textContent = memberB;

  // Modal 成員名稱
  $('edit-payer-a').textContent = memberA;
  $('edit-payer-b').textContent = memberB;
  $('edit-split-only-a').textContent = `${memberA}全額`;
  $('edit-split-only-b').textContent = `${memberB}全額`;
  $('edit-custom-label-a').textContent = `${memberA}負擔`;
  $('edit-custom-label-b').textContent = `${memberB}負擔`;

  $('tpl-opt-payer-a').textContent = memberA;
  $('tpl-opt-payer-b').textContent = memberB;
  $('tpl-opt-only-a').textContent = `${memberA}全額`;
  $('tpl-opt-only-b').textContent = `${memberB}全額`;
  $('tpl-ratio-label').textContent = `${memberA} 負擔比例 (%)`;

  $('pick-name-a').textContent = memberA;
  $('pick-name-b').textContent = memberB;

  updateConnectionStatusUI();
}

/* ==================== TAB 1: QUICK ADD ==================== */
function getCategoryIcon(name) {
  const found = state.categories.find((c) => c.name === name);
  return found ? found.icon : '🏷️';
}

function ensureValidAddCategory() {
  const list = state.categories.filter((c) => c.type === state.add.type);
  if (list.length && !list.some((c) => c.name === state.add.category)) {
    state.add.category = list[0].name;
  }
}

function formatDatePillLabel(dateStr) {
  const today = formatLocalDate(new Date());
  const yest = new Date();
  yest.setDate(yest.getDate() - 1);
  const yesterday = formatLocalDate(yest);
  const shortMd = dateStr.slice(5).replace('-', '/');
  if (dateStr === today) return `今天 · ${shortMd}`;
  if (dateStr === yesterday) return `昨天 · ${shortMd}`;
  return dateStr.slice(2).replaceAll('-', '/');
}

function renderAddView() {
  // Type segment
  document.querySelectorAll('.type-segment .segment-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.type === state.add.type);
  });

  // Quick templates strip
  const strip = $('quick-templates-strip');
  const tplHtml = state.templates
    .map((t) => {
      const icon = getCategoryIcon(t.category);
      const priceHtml = t.amount > 0 ? `<span class="tpl-price">${formatNumber(t.amount)}</span>` : '';
      const activeClass = state.add.activeTemplateId === t.id ? ' active' : '';
      return `<button type="button" class="tpl-chip${activeClass}" data-tpl-id="${escapeHtml(t.id)}">
        <span>${escapeHtml(icon)} ${escapeHtml(t.name)}</span>
        ${priceHtml}
      </button>`;
    })
    .join('');
  strip.innerHTML = `${tplHtml}<button type="button" class="tpl-chip tpl-chip-manage" id="btn-jump-templates">+ 管理模板</button>`;

  // Amount & calculator expression
  const amount = evaluateExpression(state.add.expr);
  const showExpr = hasOperator(state.add.expr);
  $('calc-expression').textContent = showExpr ? state.add.expr : '\u00A0';
  const displayEl = $('calc-display');
  if (!state.add.expr) {
    displayEl.textContent = '0';
  } else if (showExpr) {
    displayEl.textContent = formatNumber(amount);
  } else {
    // 保留正在輸入的小數點（例如 "12." 或 "12.0"）
    const raw = state.add.expr;
    if (raw.includes('.')) {
      const [intPart, decPart] = raw.split('.');
      displayEl.textContent = `${Number(intPart || 0).toLocaleString('zh-TW')}.${decPart}`;
    } else {
      displayEl.textContent = Number(raw || 0).toLocaleString('zh-TW');
    }
  }
  displayEl.classList.toggle('is-income', state.add.type === '收入');
  $('btn-calc-eq').classList.toggle('hidden', !showExpr);

  // Categories grid
  const cats = state.categories.filter((c) => c.type === state.add.type);
  $('add-category-grid').innerHTML = cats
    .map(
      (c) => `<button type="button" class="cat-item${c.name === state.add.category ? ' active' : ''}" data-cat="${escapeHtml(c.name)}">
        <span class="cat-icon">${escapeHtml(c.icon)}</span>
        <span class="cat-name">${escapeHtml(c.name)}</span>
      </button>`
    )
    .join('');

  // Payer & Split controls
  document.querySelectorAll('#add-payer-group .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.payer === state.add.payer);
  });

  const isExpense = state.add.type === '支出';
  $('add-split-row').classList.toggle('hidden', !isExpense);
  $('add-split-preview').classList.toggle('hidden', !isExpense);
  $('add-custom-split-box').classList.toggle('hidden', !isExpense || state.add.splitMode !== 'custom');

  if (isExpense) {
    document.querySelectorAll('#add-split-group .pill-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.split === state.add.splitMode);
    });

    const shares = computeShares('支出', amount, state.add.splitMode, state.add.customShareA);
    if (state.add.splitMode === 'custom') {
      if (document.activeElement !== $('add-share-a')) {
        $('add-share-a').value = amount > 0 ? shares.shareA : '';
      }
      if (document.activeElement !== $('add-share-b')) {
        $('add-share-b').value = amount > 0 ? shares.shareB : '';
      }
    }

    const { memberA, memberB, currency } = state.settings;
    let previewText = '';
    if (state.add.splitMode === 'equal') {
      previewText = `平分 · 各負擔 ${formatMoney(shares.shareA, currency)}`;
    } else if (state.add.splitMode === 'onlyA') {
      previewText = state.add.payer === 'A'
        ? `${memberA} 個人支出（不計拆帳）`
        : `${memberB} 幫 ${memberA} 全額代墊 ${formatMoney(amount, currency)}`;
    } else if (state.add.splitMode === 'onlyB') {
      previewText = state.add.payer === 'B'
        ? `${memberB} 個人支出（不計拆帳）`
        : `${memberA} 幫 ${memberB} 全額代墊 ${formatMoney(amount, currency)}`;
    } else {
      previewText = `${memberA} ${formatMoney(shares.shareA, currency)} · ${memberB} ${formatMoney(shares.shareB, currency)}`;
    }
    $('add-split-preview').textContent = previewText;
  }

  // Date & Note
  $('add-date').value = state.add.date;
  $('add-date-label').textContent = formatDatePillLabel(state.add.date);
  if (document.activeElement !== $('add-note')) {
    $('add-note').value = state.add.note;
  }

  // Save button label
  const saveBtn = $('btn-save-tx');
  saveBtn.disabled = state.saving;
  if (state.saving) {
    $('save-btn-text').textContent = '儲存同步中...';
  } else if (amount > 0) {
    $('save-btn-text').textContent = `儲存${state.add.type} ${formatMoney(amount, state.settings.currency)}`;
  } else {
    $('save-btn-text').textContent = `儲存${state.add.type}`;
  }
}

function applyTemplate(tplId) {
  const tpl = state.templates.find((t) => t.id === tplId);
  if (!tpl) return;

  state.add.activeTemplateId = tpl.id;
  state.add.type = tpl.type === '收入' ? '收入' : '支出';
  ensureValidAddCategory();
  if (state.categories.some((c) => c.type === state.add.type && c.name === tpl.category)) {
    state.add.category = tpl.category;
  }

  state.add.payer = tpl.payer === 'A' || tpl.payer === 'B' ? tpl.payer : state.deviceIdentity;

  if (state.add.type === '支出') {
    if (tpl.splitMode === 'self') {
      state.add.splitMode = state.add.payer === 'B' ? 'onlyB' : 'onlyA';
      state.add.customShareA = null;
    } else if (['equal', 'onlyA', 'onlyB', 'custom'].includes(tpl.splitMode)) {
      state.add.splitMode = tpl.splitMode;
      if (tpl.splitMode === 'custom' && tpl.amount > 0) {
        state.add.customShareA = roundMoney((tpl.amount * (Number(tpl.ratioA) || 50)) / 100);
      } else {
        state.add.customShareA = null;
      }
    }
  }

  if (tpl.amount > 0) {
    state.add.expr = String(tpl.amount);
  }
  state.add.note = tpl.note || '';
  renderAddView();
  showToast(`已套用「${tpl.name}」`, 'normal', 1400);
}

async function handleSaveNewTransaction() {
  if (state.saving) return;
  const amount = evaluateExpression(state.add.expr);
  if (amount <= 0) {
    showToast('請先輸入大於 0 的金額', 'error');
    return;
  }

  const shares = computeShares(state.add.type, amount, state.add.splitMode, state.add.customShareA);
  const payload = {
    date: state.add.date || formatLocalDate(new Date()),
    type: state.add.type,
    category: state.add.category,
    amount,
    payer: state.add.payer,
    splitMode: state.add.type === '收入' ? 'income' : state.add.splitMode,
    shareA: shares.shareA,
    shareB: shares.shareB,
    note: state.add.note.trim(),
  };

  state.saving = true;
  renderAddView();

  try {
    const res = await api.addTransaction(payload);
    state.transactions.push(res.transaction);
    persistLocalCacheIfCloud();

    // 重置金額與備註，方便立刻記下一筆
    state.add.expr = '';
    state.add.note = '';
    state.add.customShareA = null;
    state.add.activeTemplateId = null;

    // 若記的月份是目前明細頁月份以外，也可保持預設；直接重繪明細頁資料
    renderAll();
    showToast(
      api.isCloudMode()
        ? `已記帳 ${formatMoney(amount, state.settings.currency)} 並同步試算表 ✓`
        : `已儲存 ${formatMoney(amount, state.settings.currency)}（本機預覽）`
    );
  } catch (err) {
    console.error(err);
    showToast(err.message || '儲存失敗，請重試', 'error', 3600);
  } finally {
    state.saving = false;
    renderAddView();
  }
}

/* ==================== TAB 2: LEDGER & SETTLEMENT ==================== */
function formatMonthHeading(ym) {
  const [y, m] = ym.split('-');
  return `${y}年 ${Number(m)}月`;
}

function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatDayGroupHeader(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  const weekday = WEEKDAYS[dt.getDay()];
  const today = formatLocalDate(new Date());
  const prefix = dateStr === today ? '今天 · ' : '';
  return `${prefix}${m}/${d} ${weekday}`;
}

function getSplitBadgeText(tx) {
  const { memberA, memberB } = state.settings;
  if (tx.type === '收入') return '收入';
  if (tx.splitMode === 'equal') return '平分';
  if (tx.splitMode === 'onlyA') return `${memberA}全額`;
  if (tx.splitMode === 'onlyB') return `${memberB}全額`;
  return `自訂 ${formatNumber(tx.shareA)} / ${formatNumber(tx.shareB)}`;
}

function renderLedgerView() {
  const ym = state.ledger.yearMonth;
  const currentYm = formatLocalDate(new Date()).slice(0, 7);
  const { memberA, memberB, currency } = state.settings;

  $('ledger-month-label').textContent = formatMonthHeading(ym);
  $('btn-current-month').classList.toggle('hidden', ym === currentYm);

  // 月份結算（永遠基於該月完整明細，不受搜尋文字影響，才不會誤判欠款）
  const summary = computeMonthlySummary(state.transactions, ym);
  if (summary.settlementDirection === 'B_to_A') {
    $('settlement-headline').textContent = `${memberB} 應給 ${memberA}`;
    $('settlement-amount').textContent = formatMoney(summary.settlementAmount, currency);
  } else if (summary.settlementDirection === 'A_to_B') {
    $('settlement-headline').textContent = `${memberA} 應給 ${memberB}`;
    $('settlement-amount').textContent = formatMoney(summary.settlementAmount, currency);
  } else {
    $('settlement-headline').textContent = '本月帳目已平衡 🎉';
    $('settlement-amount').textContent = formatMoney(0, currency);
  }

  $('stat-paid-a').textContent = formatMoney(summary.paidA, currency);
  $('stat-share-a').textContent = formatMoney(summary.shareA, currency);
  $('stat-paid-b').textContent = formatMoney(summary.paidB, currency);
  $('stat-share-b').textContent = formatMoney(summary.shareB, currency);
  $('stat-total-expense').textContent = formatMoney(summary.totalExpense, currency);
  $('stat-total-income').textContent = formatMoney(summary.totalIncome, currency);
  $('stat-total-net').textContent = formatMoney(summary.netBalance, currency);

  // 分類篩選下拉選單
  const catSelect = $('ledger-cat-filter');
  const prevCat = state.ledger.category;
  const uniqueCats = [...new Set(state.categories.map((c) => c.name))];
  catSelect.innerHTML = `<option value="">全部分類</option>${uniqueCats
    .map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`)
    .join('')}`;
  catSelect.value = uniqueCats.includes(prevCat) ? prevCat : '';

  // Filter chips active state
  document.querySelectorAll('#ledger-filter-chips .filter-chip').forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.filter === state.ledger.filter);
  });
  $('btn-clear-search').classList.toggle('hidden', !state.ledger.search);

  // 篩選當月明細
  const q = state.ledger.search.trim().toLowerCase();
  const filtered = state.transactions
    .filter((tx) => String(tx.date || '').startsWith(ym))
    .filter((tx) => {
      if (state.ledger.filter === '支出' && tx.type !== '支出') return false;
      if (state.ledger.filter === '收入' && tx.type !== '收入') return false;
      if (state.ledger.filter === 'payerA' && tx.payer !== 'A') return false;
      if (state.ledger.filter === 'payerB' && tx.payer !== 'B') return false;
      if (state.ledger.category && tx.category !== state.ledger.category) return false;
      if (q) {
        const payerName = tx.payer === 'B' ? memberB : memberA;
        const haystack = `${tx.category} ${tx.note} ${tx.amount} ${payerName} ${getSplitBadgeText(tx)}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    });

  const container = $('tx-list-container');
  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">
      <div class="empty-state-icon">🧾</div>
      <strong>${q || state.ledger.filter !== 'all' || state.ledger.category ? '沒有符合條件的明細' : '這個月還沒有記帳紀錄'}</strong>
      <p>${q ? '試試清除搜尋關鍵字或篩選條件' : '點下方「記一筆」開始記錄吧！'}</p>
    </div>`;
    return;
  }

  // 依日期分組
  const groups = new Map();
  for (const tx of filtered) {
    if (!groups.has(tx.date)) groups.set(tx.date, []);
    groups.get(tx.date).push(tx);
  }

  const html = [];
  for (const [dateStr, items] of groups.entries()) {
    const dayExpense = items
      .filter((t) => t.type === '支出')
      .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    const dayIncome = items
      .filter((t) => t.type === '收入')
      .reduce((acc, t) => acc + (Number(t.amount) || 0), 0);
    const subtotalParts = [];
    if (dayExpense > 0) subtotalParts.push(`支 ${formatNumber(dayExpense)}`);
    if (dayIncome > 0) subtotalParts.push(`收 ${formatNumber(dayIncome)}`);

    const rowsHtml = items
      .map((tx) => {
        const icon = getCategoryIcon(tx.category);
        const payerName = tx.payer === 'B' ? memberB : memberA;
        const payerClass = tx.payer === 'B' ? 'payer-b' : 'payer-a';
        const amountClass = tx.type === '收入' ? 'income' : 'expense';
        const amountPrefix = tx.type === '收入' ? '+' : '-';
        const noteHtml = tx.note ? `<span class="tx-note">· ${escapeHtml(tx.note)}</span>` : '';

        return `<button type="button" class="tx-item" data-tx-id="${escapeHtml(tx.id)}">
          <div class="tx-icon-circle">${escapeHtml(icon)}</div>
          <div class="tx-info">
            <div class="tx-title-row">
              <span class="tx-category">${escapeHtml(tx.category)}</span>
              ${noteHtml}
            </div>
            <div class="tx-sub-row">
              <span class="tx-tag ${payerClass}">${escapeHtml(payerName)}付</span>
              <span class="tx-tag">${escapeHtml(getSplitBadgeText(tx))}</span>
            </div>
          </div>
          <div class="tx-amount ${amountClass}">${amountPrefix}${formatMoney(tx.amount, currency)}</div>
        </button>`;
      })
      .join('');

    html.push(`<div class="tx-day-group">
      <div class="tx-day-header">
        <span>${escapeHtml(formatDayGroupHeader(dateStr))}</span>
        <span>${escapeHtml(subtotalParts.join(' · '))}</span>
      </div>
      <div class="tx-day-card">${rowsHtml}</div>
    </div>`);
  }

  container.innerHTML = html.join('');
}

/* ==================== EDIT TRANSACTION MODAL ==================== */
function openEditTxModal(txId) {
  const tx = state.transactions.find((t) => t.id === txId);
  if (!tx) return;

  state.edit.type = tx.type;
  state.edit.payer = tx.payer === 'B' ? 'B' : 'A';
  state.edit.splitMode = tx.type === '收入' ? 'equal' : (tx.splitMode || 'equal');

  $('edit-tx-id').value = tx.id;
  $('edit-tx-amount').value = tx.amount;
  $('edit-tx-date').value = tx.date;
  $('edit-tx-note').value = tx.note || '';
  $('edit-share-a').value = tx.shareA;
  $('edit-share-b').value = tx.shareB;

  refreshEditTxModalUI(tx.category);
  $('modal-edit-tx').classList.remove('hidden');
}

function refreshEditTxModalUI(selectedCategory = null) {
  document.querySelectorAll('#edit-type-segment .segment-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.type === state.edit.type);
  });

  const catSelect = $('edit-tx-category');
  const cats = state.categories.filter((c) => c.type === state.edit.type);
  const currentVal = selectedCategory || catSelect.value;
  catSelect.innerHTML = cats
    .map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
    .join('');
  if (cats.some((c) => c.name === currentVal)) {
    catSelect.value = currentVal;
  } else if (cats.length) {
    catSelect.value = cats[0].name;
  }

  document.querySelectorAll('#edit-payer-group .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.payer === state.edit.payer);
  });

  const isExpense = state.edit.type === '支出';
  $('edit-split-section').classList.toggle('hidden', !isExpense);
  if (isExpense) {
    document.querySelectorAll('#edit-split-group .pill-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.split === state.edit.splitMode);
    });
    $('edit-custom-split-box').classList.toggle('hidden', state.edit.splitMode !== 'custom');
  }
}

async function handleSaveEditedTransaction(e) {
  e.preventDefault();
  const id = $('edit-tx-id').value;
  const amount = roundMoney(Number($('edit-tx-amount').value) || 0);
  if (amount <= 0) {
    showToast('金額必須大於 0', 'error');
    return;
  }

  const customA = $('edit-share-a').value === '' ? null : Number($('edit-share-a').value);
  const shares = computeShares(state.edit.type, amount, state.edit.splitMode, customA);
  const payload = {
    id,
    date: $('edit-tx-date').value || formatLocalDate(new Date()),
    type: state.edit.type,
    category: $('edit-tx-category').value,
    amount,
    payer: state.edit.payer,
    splitMode: state.edit.type === '收入' ? 'income' : state.edit.splitMode,
    shareA: shares.shareA,
    shareB: shares.shareB,
    note: $('edit-tx-note').value.trim(),
  };

  try {
    const res = await api.updateTransaction(payload);
    const idx = state.transactions.findIndex((t) => t.id === id);
    if (idx !== -1) state.transactions[idx] = res.transaction;
    persistLocalCacheIfCloud();
    $('modal-edit-tx').classList.add('hidden');
    renderAll();
    showToast('明細已更新 ✓');
  } catch (err) {
    showToast(err.message || '更新失敗', 'error');
  }
}

async function handleDeleteTransaction() {
  const id = $('edit-tx-id').value;
  if (!id) return;
  if (!window.confirm('確定要刪除這筆明細嗎？刪除後無法復原。')) return;

  try {
    await api.deleteTransaction(id);
    state.transactions = state.transactions.filter((t) => t.id !== id);
    persistLocalCacheIfCloud();
    $('modal-edit-tx').classList.add('hidden');
    renderAll();
    showToast('已刪除該筆明細');
  } catch (err) {
    showToast(err.message || '刪除失敗', 'error');
  }
}

/* ==================== TAB 3: SETTINGS ==================== */
function renderSettingsView() {
  if (document.activeElement !== $('input-gas-url')) {
    $('input-gas-url').value = getGasUrl();
  }
  if (document.activeElement !== $('input-member-a')) {
    $('input-member-a').value = state.settings.memberA;
  }
  if (document.activeElement !== $('input-member-b')) {
    $('input-member-b').value = state.settings.memberB;
  }
  if (document.activeElement !== $('input-app-title')) {
    $('input-app-title').value = state.settings.appTitle;
  }

  document.querySelectorAll('#settings-identity-group .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.me === state.deviceIdentity);
  });

  // Templates manage list
  const tplListEl = $('settings-templates-list');
  if (state.templates.length === 0) {
    tplListEl.innerHTML = '<p class="helper-text small">尚未建立常用模板，點右上角「+ 新增模板」開始建立。</p>';
  } else {
    const { memberA, memberB, currency } = state.settings;
    tplListEl.innerHTML = state.templates
      .map((t) => {
        const icon = getCategoryIcon(t.category);
        const amtText = t.amount > 0 ? formatMoney(t.amount, currency) : '自行輸入金額';
        const splitText = t.type === '收入'
          ? '收入'
          : t.splitMode === 'equal'
            ? '平分'
            : t.splitMode === 'self'
              ? '個人全額'
              : t.splitMode === 'onlyA'
                ? `${memberA}全額`
                : t.splitMode === 'onlyB'
                  ? `${memberB}全額`
                  : `自訂 ${t.ratioA}%`;

        return `<div class="manage-item">
          <div class="manage-item-left">
            <span>${escapeHtml(icon)}</span>
            <div>
              <div class="manage-item-title">${escapeHtml(t.name)}</div>
              <div class="manage-item-sub">${escapeHtml(t.category)} · ${escapeHtml(amtText)} · ${escapeHtml(splitText)}</div>
            </div>
          </div>
          <div class="manage-item-actions">
            <button type="button" class="mini-action-btn" data-edit-tpl="${escapeHtml(t.id)}">編輯</button>
            <button type="button" class="mini-action-btn danger" data-del-tpl="${escapeHtml(t.id)}">刪除</button>
          </div>
        </div>`;
      })
      .join('');
  }

  // Categories manage list
  document.querySelectorAll('#cat-manage-type button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.type === state.catManageType);
  });

  const cats = state.categories.filter((c) => c.type === state.catManageType);
  $('settings-categories-list').innerHTML = cats
    .map(
      (c, idx) => `<div class="manage-item">
        <div class="manage-item-left">
          <span>${escapeHtml(c.icon)}</span>
          <span class="manage-item-title">${escapeHtml(c.name)}</span>
        </div>
        <div class="manage-item-actions">
          ${idx > 0 ? `<button type="button" class="mini-action-btn" data-move-cat="${escapeHtml(c.id)}" data-dir="-1" aria-label="上移">↑</button>` : ''}
          ${idx < cats.length - 1 ? `<button type="button" class="mini-action-btn" data-move-cat="${escapeHtml(c.id)}" data-dir="1" aria-label="下移">↓</button>` : ''}
          <button type="button" class="mini-action-btn danger" data-del-cat="${escapeHtml(c.id)}">刪除</button>
        </div>
      </div>`
    )
    .join('');

  applyTheme();
  updateConnectionStatusUI();
}

/* ==================== TEMPLATE MODAL ==================== */
function populateTemplateCategoryOptions(type, selectedName = '') {
  const cats = state.categories.filter((c) => c.type === type);
  const sel = $('tpl-category');
  sel.innerHTML = cats
    .map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>`)
    .join('');
  if (cats.some((c) => c.name === selectedName)) sel.value = selectedName;
}

function openTemplateModal(tplId = null) {
  const existing = tplId ? state.templates.find((t) => t.id === tplId) : null;
  $('tpl-modal-title').textContent = existing ? '編輯常用模板' : '新增常用模板';
  $('tpl-id').value = existing ? existing.id : '';
  $('tpl-name').value = existing ? existing.name : '';
  $('tpl-type').value = existing ? existing.type : '支出';
  populateTemplateCategoryOptions($('tpl-type').value, existing ? existing.category : '');
  $('tpl-amount').value = existing && existing.amount > 0 ? existing.amount : '';
  $('tpl-payer').value = existing ? existing.payer : 'auto';
  $('tpl-split').value = existing ? existing.splitMode : 'equal';
  $('tpl-ratio-a').value = existing ? existing.ratioA : 50;
  $('tpl-note').value = existing ? existing.note : '';

  syncTemplateModalVisibility();
  $('modal-template').classList.remove('hidden');
}

function syncTemplateModalVisibility() {
  const isExp = $('tpl-type').value === '支出';
  $('tpl-split-fields').classList.toggle('hidden', !isExp);
  $('tpl-ratio-group').classList.toggle('hidden', !isExp || $('tpl-split').value !== 'custom');
}

async function handleSaveTemplate(e) {
  e.preventDefault();
  const id = $('tpl-id').value || `tpl_${Date.now()}`;
  const item = {
    id,
    name: $('tpl-name').value.trim(),
    type: $('tpl-type').value === '收入' ? '收入' : '支出',
    category: $('tpl-category').value,
    amount: roundMoney(Number($('tpl-amount').value) || 0),
    payer: $('tpl-payer').value || 'auto',
    splitMode: $('tpl-type').value === '收入' ? 'income' : $('tpl-split').value,
    ratioA: Math.max(0, Math.min(100, Number($('tpl-ratio-a').value) || 50)),
    note: $('tpl-note').value.trim(),
  };
  if (!item.name) return;

  const next = state.templates.slice();
  const idx = next.findIndex((t) => t.id === id);
  if (idx !== -1) next[idx] = { ...next[idx], ...item };
  else next.push({ ...item, order: next.length + 1 });

  try {
    const res = await api.saveTemplates(next);
    state.templates = res.templates;
    persistLocalCacheIfCloud();
    $('modal-template').classList.add('hidden');
    renderAll();
    showToast('常用模板已同步 ✓');
  } catch (err) {
    showToast(err.message || '儲存模板失敗', 'error');
  }
}

/* ==================== NAVIGATION ==================== */
function switchView(viewId) {
  state.activeView = viewId;
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === viewId));
  document.querySelectorAll('.bottom-nav .nav-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.view === viewId);
  });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

/* ==================== EVENT LISTENERS ==================== */
function bindEvents() {
  // Bottom Nav
  document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Header actions
  $('connection-pill').addEventListener('click', () => switchView('view-settings'));
  $('btn-sync').addEventListener('click', () => syncFromBackend({ silent: false }));
  $('btn-theme').addEventListener('click', () => {
    const next = getEffectiveTheme() === 'dark' ? 'light' : 'dark';
    setThemePreference(next);
  });

  // Tab 1: Type Switch
  document.querySelectorAll('.type-segment .segment-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.add.type = btn.dataset.type;
      state.add.activeTemplateId = null;
      ensureValidAddCategory();
      renderAddView();
    });
  });

  // Tab 1: Quick Templates Strip (Event delegation)
  $('quick-templates-strip').addEventListener('click', (e) => {
    const manageBtn = e.target.closest('#btn-jump-templates');
    if (manageBtn) {
      switchView('view-settings');
      return;
    }
    const chip = e.target.closest('.tpl-chip[data-tpl-id]');
    if (chip) applyTemplate(chip.dataset.tplId);
  });

  // Tab 1: Category Grid
  $('add-category-grid').addEventListener('click', (e) => {
    const item = e.target.closest('.cat-item[data-cat]');
    if (!item) return;
    state.add.category = item.dataset.cat;
    renderAddView();
  });

  // Tab 1: Payer & Split Controls
  $('add-payer-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-payer]');
    if (!btn) return;
    state.add.payer = btn.dataset.payer;
    renderAddView();
  });

  $('add-split-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-split]');
    if (!btn) return;
    state.add.splitMode = btn.dataset.split;
    if (state.add.splitMode === 'custom') {
      const amt = evaluateExpression(state.add.expr);
      state.add.customShareA = roundMoney(amt / 2);
    }
    renderAddView();
  });

  $('add-share-a').addEventListener('input', (e) => {
    const amt = evaluateExpression(state.add.expr);
    const valA = Math.max(0, Math.min(amt, Number(e.target.value) || 0));
    state.add.customShareA = roundMoney(valA);
    $('add-share-b').value = roundMoney(Math.max(0, amt - valA));
    renderAddView();
  });

  $('add-share-b').addEventListener('input', (e) => {
    const amt = evaluateExpression(state.add.expr);
    const valB = Math.max(0, Math.min(amt, Number(e.target.value) || 0));
    const valA = roundMoney(Math.max(0, amt - valB));
    state.add.customShareA = valA;
    $('add-share-a').value = valA;
    renderAddView();
  });

  $('add-ratio-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.ratio-chip[data-ratio]');
    if (!chip) return;
    const amt = evaluateExpression(state.add.expr);
    const ratio = Number(chip.dataset.ratio) || 50;
    state.add.customShareA = roundMoney((amt * ratio) / 100);
    renderAddView();
  });

  // Tab 1: Date & Note
  $('add-date').addEventListener('change', (e) => {
    state.add.date = e.target.value || formatLocalDate(new Date());
    renderAddView();
  });

  $('add-note').addEventListener('input', (e) => {
    state.add.note = e.target.value;
  });

  // Tab 1: Calculator Keypad
  $('calc-keypad').addEventListener('click', (e) => {
    const keyBtn = e.target.closest('.key-btn[data-key]');
    if (!keyBtn) return;
    state.add.expr = appendCalcKey(state.add.expr, keyBtn.dataset.key);
    if (state.add.splitMode === 'custom') {
      const amt = evaluateExpression(state.add.expr);
      state.add.customShareA = roundMoney(amt / 2);
    }
    renderAddView();
  });

  $('btn-calc-clear').addEventListener('click', () => {
    state.add.expr = '';
    state.add.customShareA = null;
    renderAddView();
  });

  $('btn-calc-eq').addEventListener('click', () => {
    state.add.expr = appendCalcKey(state.add.expr, '=');
    renderAddView();
  });

  $('btn-save-tx').addEventListener('click', handleSaveNewTransaction);

  // Desktop keyboard support on Quick Add tab
  document.addEventListener('keydown', (e) => {
    if (state.activeView !== 'view-add') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!$('modal-edit-tx').classList.contains('hidden')) return;

    const map = { '*': '×', '/': '÷', Backspace: 'BACK', Escape: 'AC', '=': '=' };
    if ((e.key >= '0' && e.key <= '9') || ['.', '+', '-'].includes(e.key)) {
      e.preventDefault();
      state.add.expr = appendCalcKey(state.add.expr, e.key);
      renderAddView();
    } else if (map[e.key]) {
      e.preventDefault();
      state.add.expr = appendCalcKey(state.add.expr, map[e.key]);
      renderAddView();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (hasOperator(state.add.expr)) {
        state.add.expr = appendCalcKey(state.add.expr, '=');
        renderAddView();
      } else {
        handleSaveNewTransaction();
      }
    }
  });

  // Tab 2: Ledger Month & Filters
  $('btn-prev-month').addEventListener('click', () => {
    state.ledger.yearMonth = shiftMonth(state.ledger.yearMonth, -1);
    renderLedgerView();
  });

  $('btn-next-month').addEventListener('click', () => {
    state.ledger.yearMonth = shiftMonth(state.ledger.yearMonth, 1);
    renderLedgerView();
  });

  $('btn-current-month').addEventListener('click', () => {
    state.ledger.yearMonth = formatLocalDate(new Date()).slice(0, 7);
    renderLedgerView();
  });

  $('ledger-search').addEventListener('input', (e) => {
    state.ledger.search = e.target.value;
    renderLedgerView();
  });

  $('btn-clear-search').addEventListener('click', () => {
    state.ledger.search = '';
    $('ledger-search').value = '';
    renderLedgerView();
  });

  $('ledger-filter-chips').addEventListener('click', (e) => {
    const chip = e.target.closest('.filter-chip[data-filter]');
    if (!chip) return;
    state.ledger.filter = chip.dataset.filter;
    renderLedgerView();
  });

  $('ledger-cat-filter').addEventListener('change', (e) => {
    state.ledger.category = e.target.value;
    renderLedgerView();
  });

  $('tx-list-container').addEventListener('click', (e) => {
    const row = e.target.closest('.tx-item[data-tx-id]');
    if (row) openEditTxModal(row.dataset.txId);
  });

  // Edit Transaction Modal events
  $('edit-type-segment').addEventListener('click', (e) => {
    const btn = e.target.closest('.segment-btn[data-type]');
    if (!btn) return;
    state.edit.type = btn.dataset.type;
    refreshEditTxModalUI();
  });

  $('edit-payer-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-payer]');
    if (!btn) return;
    state.edit.payer = btn.dataset.payer;
    refreshEditTxModalUI();
  });

  $('edit-split-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-split]');
    if (!btn) return;
    state.edit.splitMode = btn.dataset.split;
    if (state.edit.splitMode === 'custom') {
      const amt = roundMoney(Number($('edit-tx-amount').value) || 0);
      $('edit-share-a').value = roundMoney(amt / 2);
      $('edit-share-b').value = roundMoney(amt - roundMoney(amt / 2));
    }
    refreshEditTxModalUI();
  });

  $('edit-share-a').addEventListener('input', (e) => {
    const amt = roundMoney(Number($('edit-tx-amount').value) || 0);
    const valA = Math.max(0, Math.min(amt, Number(e.target.value) || 0));
    $('edit-share-b').value = roundMoney(Math.max(0, amt - valA));
  });

  $('edit-share-b').addEventListener('input', (e) => {
    const amt = roundMoney(Number($('edit-tx-amount').value) || 0);
    const valB = Math.max(0, Math.min(amt, Number(e.target.value) || 0));
    $('edit-share-a').value = roundMoney(Math.max(0, amt - valB));
  });

  $('form-edit-tx').addEventListener('submit', handleSaveEditedTransaction);
  $('btn-delete-tx').addEventListener('click', handleDeleteTransaction);

  // Tab 3: GAS Connection
  $('btn-connect-gas').addEventListener('click', async () => {
    const rawUrl = $('input-gas-url').value.trim();
    const check = validateGasUrl(rawUrl);
    if (!check.ok) {
      showToast(check.error, 'error', 4200);
      return;
    }

    setSyncingUI(true);
    try {
      const data = await api.bootstrap(check.url);
      setGasUrl(check.url);
      applyBootstrapPayload(data);
      showToast(`連線成功！已同步「${data.spreadsheetName || 'Google 試算表'}」✓`, 'normal', 3200);
    } catch (err) {
      showToast(err.message || '連線失敗，請檢查部署權限', 'error', 4200);
    } finally {
      setSyncingUI(false);
    }
  });

  $('btn-disconnect-gas').addEventListener('click', async () => {
    if (!window.confirm('確定要中斷與 Google 試算表的連線，切換回本機預覽模式嗎？（雲端試算表資料不會被刪除）')) return;
    setGasUrl('');
    clearCachedCloudData();
    await syncFromBackend({ silent: true });
    showToast('已切換回本機預覽模式');
  });

  $('btn-copy-share-link').addEventListener('click', async () => {
    const shareUrl = buildShareLink();
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('已複製免設定分享連結！直接傳給另一半即可 🔗', 'normal', 3200);
    } catch {
      window.prompt('請複製以下連結傳給另一半：', shareUrl);
    }
  });

  // Tab 3: Device Identity & Member Names
  $('settings-identity-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-me]');
    if (!btn) return;
    state.deviceIdentity = btn.dataset.me === 'B' ? 'B' : 'A';
    localStorage.setItem(STORAGE_KEYS.IDENTITY, state.deviceIdentity);
    state.add.payer = state.deviceIdentity;
    renderAll();
    const myName = state.deviceIdentity === 'B' ? state.settings.memberB : state.settings.memberA;
    showToast(`已設定此手機預設為「${myName}」`);
  });

  $('btn-save-members').addEventListener('click', async () => {
    const memberA = $('input-member-a').value.trim();
    const memberB = $('input-member-b').value.trim();
    const appTitle = $('input-app-title').value.trim() || '雙人記帳本';

    if (!memberA || !memberB) {
      showToast('成員名稱不可空白', 'error');
      return;
    }
    if (memberA === memberB) {
      showToast('兩位成員名稱不能完全相同', 'error');
      return;
    }

    try {
      const res = await api.saveSettings({ memberA, memberB, appTitle });
      state.settings = { ...state.settings, ...res.settings };
      persistLocalCacheIfCloud();
      renderAll();
      showToast('成員與帳本設定已同步 ✓');
    } catch (err) {
      showToast(err.message || '儲存設定失敗', 'error');
    }
  });

  // Tab 3: Templates CRUD
  $('btn-add-template').addEventListener('click', () => openTemplateModal(null));
  $('settings-templates-list').addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-edit-tpl]');
    if (editBtn) {
      openTemplateModal(editBtn.dataset.editTpl);
      return;
    }
    const delBtn = e.target.closest('[data-del-tpl]');
    if (delBtn) {
      if (!window.confirm('確定刪除此常用模板？')) return;
      const next = state.templates.filter((t) => t.id !== delBtn.dataset.delTpl);
      try {
        const res = await api.saveTemplates(next);
        state.templates = res.templates;
        persistLocalCacheIfCloud();
        renderAll();
        showToast('模板已刪除');
      } catch (err) {
        showToast(err.message || '刪除失敗', 'error');
      }
    }
  });

  $('tpl-type').addEventListener('change', () => {
    populateTemplateCategoryOptions($('tpl-type').value);
    syncTemplateModalVisibility();
  });
  $('tpl-split').addEventListener('change', syncTemplateModalVisibility);
  $('form-template').addEventListener('submit', handleSaveTemplate);

  // Tab 3: Categories CRUD
  $('cat-manage-type').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-type]');
    if (!btn) return;
    state.catManageType = btn.dataset.type;
    renderSettingsView();
  });

  $('emoji-presets').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-emoji]');
    if (btn) $('input-cat-icon').value = btn.dataset.emoji;
  });

  $('form-add-category').addEventListener('submit', async (e) => {
    e.preventDefault();
    const icon = $('input-cat-icon').value.trim() || '🏷️';
    const name = $('input-cat-name').value.trim();
    if (!name) return;

    if (state.categories.some((c) => c.type === state.catManageType && c.name === name)) {
      showToast('已經有相同名稱的分類了', 'error');
      return;
    }

    const next = [
      ...state.categories,
      {
        id: `cat_${Date.now()}`,
        type: state.catManageType,
        name,
        icon,
        order: state.categories.length + 1,
      },
    ];

    try {
      const res = await api.saveCategories(next);
      state.categories = res.categories;
      $('input-cat-name').value = '';
      persistLocalCacheIfCloud();
      renderAll();
      showToast(`已新增分類「${icon} ${name}」✓`);
    } catch (err) {
      showToast(err.message || '新增分類失敗', 'error');
    }
  });

  $('settings-categories-list').addEventListener('click', async (e) => {
    const moveBtn = e.target.closest('[data-move-cat]');
    if (moveBtn) {
      const id = moveBtn.dataset.moveCat;
      const dir = Number(moveBtn.dataset.dir);
      const sameType = state.categories.filter((c) => c.type === state.catManageType);
      const otherType = state.categories.filter((c) => c.type !== state.catManageType);
      const idx = sameType.findIndex((c) => c.id === id);
      const targetIdx = idx + dir;
      if (idx === -1 || targetIdx < 0 || targetIdx >= sameType.length) return;
      [sameType[idx], sameType[targetIdx]] = [sameType[targetIdx], sameType[idx]];

      const merged = state.catManageType === '支出' ? [...sameType, ...otherType] : [...otherType, ...sameType];
      try {
        const res = await api.saveCategories(merged);
        state.categories = res.categories;
        persistLocalCacheIfCloud();
        renderAll();
      } catch (err) {
        showToast(err.message || '調整排序失敗', 'error');
      }
      return;
    }

    const delBtn = e.target.closest('[data-del-cat]');
    if (delBtn) {
      const sameType = state.categories.filter((c) => c.type === state.catManageType);
      if (sameType.length <= 1) {
        showToast('至少需保留一個分類', 'error');
        return;
      }
      if (!window.confirm('確定刪除此分類？（過去已記帳的舊明細不會受影響）')) return;
      const next = state.categories.filter((c) => c.id !== delBtn.dataset.delCat);
      try {
        const res = await api.saveCategories(next);
        state.categories = res.categories;
        ensureValidAddCategory();
        persistLocalCacheIfCloud();
        renderAll();
        showToast('分類已刪除');
      } catch (err) {
        showToast(err.message || '刪除分類失敗', 'error');
      }
    }
  });

  // Tab 3: Theme & Demo Reset
  $('settings-theme-group').addEventListener('click', (e) => {
    const btn = e.target.closest('.pill-btn[data-theme]');
    if (btn) setThemePreference(btn.dataset.theme);
  });

  $('btn-reset-demo').addEventListener('click', () => {
    const fresh = resetDemoData();
    applyBootstrapPayload(fresh);
    showToast('已重置本機示範資料');
  });

  // Identity picker modal (triggered when opening via share link)
  const chooseIdentity = (who) => {
    state.deviceIdentity = who;
    localStorage.setItem(STORAGE_KEYS.IDENTITY, who);
    state.add.payer = who;
    $('modal-identity').classList.add('hidden');
    renderAll();
    const myName = who === 'B' ? state.settings.memberB : state.settings.memberA;
    showToast(`歡迎 ${myName}！之後記帳會自動預設你是付款人 ✓`);
  };
  $('pick-identity-a').addEventListener('click', () => chooseIdentity('A'));
  $('pick-identity-b').addEventListener('click', () => chooseIdentity('B'));

  // Generic modal closing
  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $(btn.dataset.closeModal).classList.add('hidden');
    });
  });

  document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && backdrop.id !== 'modal-identity') {
        backdrop.classList.add('hidden');
      }
    });
  });

  // Watch system theme change
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (state.themePreference === 'system') applyTheme();
  });
}

/* ==================== BOOT ==================== */
async function init() {
  applyTheme();
  bindEvents();

  const openedFromShare = checkShareLinkOnBoot();

  // 先用本機快取或示範資料秒速渲染畫面，零等待
  if (api.isCloudMode()) {
    const cached = loadCachedCloudData();
    if (cached) applyBootstrapPayload(cached);
    else renderAll();
  }

  const ok = await syncFromBackend({ silent: !openedFromShare });
  if (openedFromShare && ok) {
    $('modal-identity').classList.remove('hidden');
  }

  // 註冊 PWA Service Worker
  if ('serviceWorker' in navigator && window.location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

init();
