import { STORAGE_KEYS, createDemoBootstrap } from './config.js';
import { computeShares, roundMoney } from './calc.js';

export function getGasUrl() {
  return (localStorage.getItem(STORAGE_KEYS.GAS_URL) || '').trim();
}

export function setGasUrl(url) {
  const trimmed = (url || '').trim();
  if (trimmed) {
    localStorage.setItem(STORAGE_KEYS.GAS_URL, trimmed);
  } else {
    localStorage.removeItem(STORAGE_KEYS.GAS_URL);
  }
}

export function validateGasUrl(url) {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    return { ok: false, error: '請先貼上 Google Apps Script 網頁應用程式網址' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') {
      return { ok: false, error: '網址必須為 https:// 開頭' };
    }
    if (parsed.hostname !== 'script.google.com') {
      return { ok: false, error: '請貼上 script.google.com 部署後的網頁應用程式網址' };
    }
    if (parsed.pathname.includes('/edit')) {
      return { ok: false, error: '你貼到編輯器網址了！請點「部署 → 新增部署作業」複製結尾為 /exec 的網址' };
    }
    if (!parsed.pathname.endsWith('/exec')) {
      return { ok: false, error: '部署網址結尾通常應為 /exec，請確認是否複製完整' };
    }
    return { ok: true, url: trimmed };
  } catch {
    return { ok: false, error: '網址格式不正確，請重新確認' };
  }
}

export function loadCachedCloudData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.CACHE);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCachedCloudData(data) {
  try {
    localStorage.setItem(STORAGE_KEYS.CACHE, JSON.stringify(data));
  } catch {}
}

export function clearCachedCloudData() {
  localStorage.removeItem(STORAGE_KEYS.CACHE);
}

function loadDemoData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.DEMO_DATA);
    if (raw) return JSON.parse(raw);
  } catch {}
  const fresh = createDemoBootstrap();
  saveDemoData(fresh);
  return fresh;
}

function saveDemoData(data) {
  localStorage.setItem(STORAGE_KEYS.DEMO_DATA, JSON.stringify(data));
}

export function resetDemoData() {
  const fresh = createDemoBootstrap();
  saveDemoData(fresh);
  return fresh;
}

async function gasGet(url, params = {}) {
  const u = new URL(url);
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  u.searchParams.set('_t', String(Date.now()));

  const res = await fetch(u.toString(), {
    method: 'GET',
    redirect: 'follow',
  });
  if (!res.ok) {
    throw new Error(`試算表連線失敗 (HTTP ${res.status})`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('試算表回傳格式異常，請確認 GAS 部署權限「誰可以存取」已設為「所有人」');
  }
  if (!json.ok) {
    throw new Error(json.error || '試算表操作失敗');
  }
  return json;
}

async function gasPost(url, payload) {
  // 使用 text/plain;charset=utf-8 避免觸發瀏覽器 CORS OPTIONS preflight（GAS 不支援 OPTIONS）
  const res = await fetch(url, {
    method: 'POST',
    redirect: 'follow',
    headers: {
      'Content-Type': 'text/plain;charset=utf-8',
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`寫入試算表失敗 (HTTP ${res.status})`);
  }
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('試算表回傳異常，請確認 GAS 已正確部署為「網頁應用程式」');
  }
  if (!json.ok) {
    throw new Error(json.error || '寫入試算表時發生錯誤');
  }
  return json;
}

export const api = {
  isCloudMode() {
    return Boolean(getGasUrl());
  },

  async bootstrap(overrideUrl = null) {
    const url = overrideUrl || getGasUrl();
    if (!url) {
      return loadDemoData();
    }
    const data = await gasGet(url, { action: 'bootstrap' });
    saveCachedCloudData(data);
    return data;
  },

  async addTransaction(txInput) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      const now = new Date().toISOString();
      const shares = computeShares(txInput.type, txInput.amount, txInput.splitMode, txInput.shareA);
      const tx = {
        id: `demo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        date: txInput.date,
        type: txInput.type === '收入' ? '收入' : '支出',
        category: txInput.category || '其他',
        amount: roundMoney(txInput.amount),
        payer: txInput.payer === 'B' ? 'B' : 'A',
        splitMode: txInput.type === '收入' ? 'income' : txInput.splitMode,
        shareA: shares.shareA,
        shareB: shares.shareB,
        note: (txInput.note || '').trim(),
        createdAt: now,
        updatedAt: now,
      };
      demo.transactions.push(tx);
      saveDemoData(demo);
      return { ok: true, transaction: tx };
    }
    return gasPost(url, { action: 'addTransaction', data: txInput });
  },

  async updateTransaction(txInput) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      const idx = demo.transactions.findIndex((t) => t.id === txInput.id);
      if (idx === -1) throw new Error('找不到該筆明細');
      const shares = computeShares(txInput.type, txInput.amount, txInput.splitMode, txInput.shareA);
      const updated = {
        ...demo.transactions[idx],
        date: txInput.date,
        type: txInput.type === '收入' ? '收入' : '支出',
        category: txInput.category || '其他',
        amount: roundMoney(txInput.amount),
        payer: txInput.payer === 'B' ? 'B' : 'A',
        splitMode: txInput.type === '收入' ? 'income' : txInput.splitMode,
        shareA: shares.shareA,
        shareB: shares.shareB,
        note: (txInput.note || '').trim(),
        updatedAt: new Date().toISOString(),
      };
      demo.transactions[idx] = updated;
      saveDemoData(demo);
      return { ok: true, transaction: updated };
    }
    return gasPost(url, { action: 'updateTransaction', data: txInput });
  },

  async deleteTransaction(id) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      demo.transactions = demo.transactions.filter((t) => t.id !== id);
      saveDemoData(demo);
      return { ok: true, id };
    }
    return gasPost(url, { action: 'deleteTransaction', id });
  },

  async saveSettings(settings) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      if (settings.memberA === settings.memberB) {
        throw new Error('兩位成員名稱不能完全相同');
      }
      demo.settings = { ...demo.settings, ...settings };
      saveDemoData(demo);
      return { ok: true, settings: demo.settings };
    }
    return gasPost(url, { action: 'saveSettings', settings });
  },

  async saveCategories(categories) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      demo.categories = categories.map((c, idx) => ({ ...c, order: idx + 1 }));
      saveDemoData(demo);
      return { ok: true, categories: demo.categories };
    }
    return gasPost(url, { action: 'saveCategories', categories });
  },

  async saveTemplates(templates) {
    const url = getGasUrl();
    if (!url) {
      const demo = loadDemoData();
      demo.templates = templates.map((t, idx) => ({ ...t, order: idx + 1 }));
      saveDemoData(demo);
      return { ok: true, templates: demo.templates };
    }
    return gasPost(url, { action: 'saveTemplates', templates });
  },
};
