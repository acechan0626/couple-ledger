/**
 * 雙人記帳本 — Google Apps Script 後端 API
 *
 * 部署步驟（摘要）：
 * 1. 建立一個新的 Google 試算表
 * 2. 點選上方選單「擴充功能」→「Apps Script」
 * 3. 清空編輯器預設內容，將此檔案完整貼上並儲存
 * 4. 點選右上角「部署」→「新增部署作業」→ 類型選「網頁應用程式」
 * 5. 執行身分選「我」，誰可以存取選「所有人」，點選「部署」並授權
 * 6. 複製產生的「網頁應用程式網址」，貼到記帳 App 的設定頁即可使用！
 */

const SHEET_NAMES = {
  TX: '明細',
  CATEGORIES: '分類',
  TEMPLATES: '常用模板',
  SETTINGS: '設定',
};

const DEFAULT_SETTINGS = {
  memberA: '我',
  memberB: '另一半',
  currency: 'NT$',
  appTitle: '雙人記帳本',
};

const DEFAULT_CATEGORIES = [
  { id: 'cat_food', type: '支出', name: '飲食', icon: '🍜', order: 1 },
  { id: 'cat_drink', type: '支出', name: '飲料咖啡', icon: '☕', order: 2 },
  { id: 'cat_grocery', type: '支出', name: '日用品', icon: '🛒', order: 3 },
  { id: 'cat_transport', type: '支出', name: '交通', icon: '🚇', order: 4 },
  { id: 'cat_home', type: '支出', name: '居家水電', icon: '🏠', order: 5 },
  { id: 'cat_fun', type: '支出', name: '娛樂聚餐', icon: '🎬', order: 6 },
  { id: 'cat_shop', type: '支出', name: '購物服飾', icon: '🛍️', order: 7 },
  { id: 'cat_medical', type: '支出', name: '醫療保健', icon: '💊', order: 8 },
  { id: 'cat_travel', type: '支出', name: '旅遊', icon: '✈️', order: 9 },
  { id: 'cat_other_exp', type: '支出', name: '其他', icon: '📦', order: 10 },
  { id: 'cat_salary', type: '收入', name: '薪資', icon: '💰', order: 11 },
  { id: 'cat_bonus', type: '收入', name: '獎金紅包', icon: '🧧', order: 12 },
  { id: 'cat_invest', type: '收入', name: '投資理財', icon: '📈', order: 13 },
  { id: 'cat_other_inc', type: '收入', name: '其他收入', icon: '✨', order: 14 },
];

const DEFAULT_TEMPLATES = [
  {
    id: 'tpl_breakfast',
    name: '早餐',
    type: '支出',
    category: '飲食',
    amount: 0,
    payer: 'auto',
    splitMode: 'equal',
    ratioA: 50,
    note: '早餐',
    order: 1,
  },
  {
    id: 'tpl_lunch',
    name: '午餐',
    type: '支出',
    category: '飲食',
    amount: 0,
    payer: 'auto',
    splitMode: 'equal',
    ratioA: 50,
    note: '午餐',
    order: 2,
  },
  {
    id: 'tpl_coffee',
    name: '咖啡',
    type: '支出',
    category: '飲料咖啡',
    amount: 85,
    payer: 'auto',
    splitMode: 'self',
    ratioA: 100,
    note: '咖啡',
    order: 3,
  },
  {
    id: 'tpl_supermarket',
    name: '超市採買',
    type: '支出',
    category: '日用品',
    amount: 0,
    payer: 'auto',
    splitMode: 'equal',
    ratioA: 50,
    note: '超市日用品',
    order: 4,
  },
];

function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : 'bootstrap';
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureSheets_(ss);

    if (action === 'ping') {
      return jsonResponse_({
        ok: true,
        version: '1.0.0',
        spreadsheetName: ss.getName(),
        spreadsheetUrl: ss.getUrl(),
        serverTime: new Date().toISOString(),
      });
    }

    if (action === 'bootstrap' || action === 'list') {
      return jsonResponse_(buildBootstrapPayload_(ss));
    }

    return jsonResponse_({ ok: false, error: '不支援的 GET 指令: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const payload = JSON.parse(raw);
    const action = payload.action;
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    ensureSheets_(ss);

    let result;
    switch (action) {
      case 'addTransaction':
        result = handleAddTransaction_(ss, payload.data || {});
        break;
      case 'updateTransaction':
        result = handleUpdateTransaction_(ss, payload.data || {});
        break;
      case 'deleteTransaction':
        result = handleDeleteTransaction_(ss, payload.id);
        break;
      case 'saveCategories':
        result = handleSaveCategories_(ss, payload.categories || []);
        break;
      case 'saveTemplates':
        result = handleSaveTemplates_(ss, payload.templates || []);
        break;
      case 'saveSettings':
        result = handleSaveSettings_(ss, payload.settings || {});
        break;
      default:
        result = { ok: false, error: '不支援的 POST 指令: ' + action };
    }

    return jsonResponse_(result);
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (_) {}
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function ensureSheets_(ss) {
  let settingsSheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  if (!settingsSheet) {
    settingsSheet = ss.insertSheet(SHEET_NAMES.SETTINGS);
    settingsSheet.appendRow(['鍵', '值', '說明']);
    settingsSheet.appendRow(['memberA', DEFAULT_SETTINGS.memberA, '成員 A 名稱']);
    settingsSheet.appendRow(['memberB', DEFAULT_SETTINGS.memberB, '成員 B 名稱']);
    settingsSheet.appendRow(['currency', DEFAULT_SETTINGS.currency, '幣別符號']);
    settingsSheet.appendRow(['appTitle', DEFAULT_SETTINGS.appTitle, '帳本標題']);
    styleHeader_(settingsSheet, 3);
  }

  const settings = readSettings_(ss);

  let txSheet = ss.getSheetByName(SHEET_NAMES.TX);
  if (!txSheet) {
    txSheet = ss.insertSheet(SHEET_NAMES.TX);
    txSheet.appendRow([
      'ID',
      '日期',
      '類型',
      '分類',
      '金額',
      '付款人',
      '分攤方式',
      settings.memberA + '負擔',
      settings.memberB + '負擔',
      '備註',
      '建立時間',
      '更新時間',
    ]);
    styleHeader_(txSheet, 12);
    txSheet.setColumnWidth(1, 130);
    txSheet.setColumnWidth(2, 105);
    txSheet.setColumnWidth(4, 110);
    txSheet.setColumnWidth(10, 220);
  }

  let catSheet = ss.getSheetByName(SHEET_NAMES.CATEGORIES);
  if (!catSheet) {
    catSheet = ss.insertSheet(SHEET_NAMES.CATEGORIES);
    catSheet.appendRow(['ID', '類型', '名稱', '圖示', '排序']);
    const rows = DEFAULT_CATEGORIES.map(function (c) {
      return [c.id, c.type, c.name, c.icon, c.order];
    });
    if (rows.length) {
      catSheet.getRange(2, 1, rows.length, 5).setValues(rows);
    }
    styleHeader_(catSheet, 5);
  }

  let tplSheet = ss.getSheetByName(SHEET_NAMES.TEMPLATES);
  if (!tplSheet) {
    tplSheet = ss.insertSheet(SHEET_NAMES.TEMPLATES);
    tplSheet.appendRow(['ID', '名稱', '類型', '分類', '金額', '付款人', '分攤方式', 'A比例', '備註', '排序']);
    const rows = DEFAULT_TEMPLATES.map(function (t) {
      return [t.id, t.name, t.type, t.category, t.amount, t.payer, t.splitMode, t.ratioA, t.note, t.order];
    });
    if (rows.length) {
      tplSheet.getRange(2, 1, rows.length, 10).setValues(rows);
    }
    styleHeader_(tplSheet, 10);
  }

  // 如果原本有預設的空白「工作表1」/「Sheet1」且已經建好我們的分頁，將它移除保持整潔
  const defaultSheetNames = ['工作表1', 'Sheet1'];
  defaultSheetNames.forEach(function (name) {
    const s = ss.getSheetByName(name);
    if (s && ss.getSheets().length > 1 && s.getLastRow() === 0) {
      ss.deleteSheet(s);
    }
  });
}

function styleHeader_(sheet, colCount) {
  const headerRange = sheet.getRange(1, 1, 1, colCount);
  headerRange.setFontWeight('bold');
  headerRange.setBackground('#EEF2FF');
  headerRange.setFontColor('#1E293B');
  sheet.setFrozenRows(1);
}

function buildBootstrapPayload_(ss) {
  const settings = readSettings_(ss);
  return {
    ok: true,
    version: '1.0.0',
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    settings: settings,
    categories: readCategories_(ss),
    templates: readTemplates_(ss),
    transactions: readTransactions_(ss, settings),
    serverTime: new Date().toISOString(),
  };
}

function readSettings_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  const result = Object.assign({}, DEFAULT_SETTINGS);
  if (!sheet || sheet.getLastRow() < 2) return result;
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  values.forEach(function (row) {
    const key = String(row[0] || '').trim();
    const val = String(row[1] || '').trim();
    if (key && val) {
      result[key] = val;
    }
  });
  return result;
}

function readCategories_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CATEGORIES);
  if (!sheet || sheet.getLastRow() < 2) return DEFAULT_CATEGORIES.slice();
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  return values
    .filter(function (row) { return String(row[2] || '').trim() !== ''; })
    .map(function (row, idx) {
      return {
        id: String(row[0] || ('cat_' + (idx + 1))),
        type: String(row[1] || '支出') === '收入' ? '收入' : '支出',
        name: String(row[2]).trim(),
        icon: String(row[3] || '🏷️').trim(),
        order: Number(row[4]) || (idx + 1),
      };
    })
    .sort(function (a, b) { return a.order - b.order; });
}

function readTemplates_(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TEMPLATES);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).getValues();
  return values
    .filter(function (row) { return String(row[1] || '').trim() !== ''; })
    .map(function (row, idx) {
      return {
        id: String(row[0] || ('tpl_' + (idx + 1))),
        name: String(row[1]).trim(),
        type: String(row[2] || '支出') === '收入' ? '收入' : '支出',
        category: String(row[3] || '').trim(),
        amount: Number(row[4]) || 0,
        payer: String(row[5] || 'auto').trim(),
        splitMode: String(row[6] || 'equal').trim(),
        ratioA: row[7] === '' || row[7] === null ? 50 : Number(row[7]),
        note: String(row[8] || '').trim(),
        order: Number(row[9]) || (idx + 1),
      };
    })
    .sort(function (a, b) { return a.order - b.order; });
}

function readTransactions_(ss, settings) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TX);
  if (!sheet || sheet.getLastRow() < 2) return [];
  const tz = ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || 'Asia/Taipei';
  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 12).getValues();
  const list = [];

  for (var i = 0; i < values.length; i++) {
    const row = values[i];
    if (!row[0] && !row[1] && !row[4]) continue;

    const dateStr = formatDateCell_(row[1], tz);
    const type = String(row[2] || '支出') === '收入' ? '收入' : '支出';
    const amount = roundMoney_(Number(row[4]) || 0);
    const payerRaw = String(row[5] || '').trim();
    const payerKey = payerRaw === settings.memberB || payerRaw === 'B' ? 'B' : 'A';
    const splitLabel = String(row[6] || '').trim();
    const shareA = roundMoney_(Number(row[7]) || 0);
    const shareB = roundMoney_(Number(row[8]) || 0);
    const splitMode = parseSplitMode_(type, splitLabel, shareA, shareB, amount, settings);

    list.push({
      id: String(row[0] || ('tx_row_' + (i + 2))),
      date: dateStr,
      type: type,
      category: String(row[3] || '其他').trim(),
      amount: amount,
      payer: payerKey,
      splitMode: splitMode,
      shareA: type === '收入' ? 0 : shareA,
      shareB: type === '收入' ? 0 : shareB,
      note: String(row[9] || '').trim(),
      createdAt: formatIsoCell_(row[10]),
      updatedAt: formatIsoCell_(row[11]),
    });
  }

  return list;
}

function handleAddTransaction_(ss, data) {
  const settings = readSettings_(ss);
  const sheet = ss.getSheetByName(SHEET_NAMES.TX);
  const now = new Date().toISOString();
  const tx = normalizeTransaction_(data, settings, null, now);

  const rowValues = transactionToRow_(tx, settings);
  sheet.appendRow(rowValues);
  const lastRow = sheet.getLastRow();
  formatTransactionRow_(sheet, lastRow);

  return { ok: true, transaction: tx };
}

function handleUpdateTransaction_(ss, data) {
  const id = String(data.id || '').trim();
  if (!id) return { ok: false, error: '缺少明細 ID' };

  const settings = readSettings_(ss);
  const sheet = ss.getSheetByName(SHEET_NAMES.TX);
  const rowIndex = findRowIndexById_(sheet, id);
  if (rowIndex === -1) {
    return { ok: false, error: '找不到該筆明細，可能已被刪除' };
  }

  const existingCreatedAt = formatIsoCell_(sheet.getRange(rowIndex, 11).getValue()) || new Date().toISOString();
  const tx = normalizeTransaction_(data, settings, existingCreatedAt, new Date().toISOString());
  tx.id = id;

  const rowValues = transactionToRow_(tx, settings);
  sheet.getRange(rowIndex, 1, 1, 12).setValues([rowValues]);
  formatTransactionRow_(sheet, rowIndex);

  return { ok: true, transaction: tx };
}

function handleDeleteTransaction_(ss, id) {
  const targetId = String(id || '').trim();
  if (!targetId) return { ok: false, error: '缺少明細 ID' };

  const sheet = ss.getSheetByName(SHEET_NAMES.TX);
  const rowIndex = findRowIndexById_(sheet, targetId);
  if (rowIndex === -1) {
    return { ok: false, error: '找不到該筆明細' };
  }
  sheet.deleteRow(rowIndex);
  return { ok: true, id: targetId };
}

function handleSaveCategories_(ss, categories) {
  const sheet = ss.getSheetByName(SHEET_NAMES.CATEGORIES);
  const cleaned = (categories || [])
    .filter(function (c) { return c && String(c.name || '').trim() !== ''; })
    .map(function (c, idx) {
      return {
        id: String(c.id || ('cat_' + Date.now() + '_' + idx)),
        type: c.type === '收入' ? '收入' : '支出',
        name: String(c.name).trim(),
        icon: String(c.icon || '🏷️').trim(),
        order: idx + 1,
      };
    });

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).clearContent();
  }
  if (cleaned.length > 0) {
    const rows = cleaned.map(function (c) {
      return [c.id, c.type, c.name, c.icon, c.order];
    });
    sheet.getRange(2, 1, rows.length, 5).setValues(rows);
  }
  return { ok: true, categories: cleaned };
}

function handleSaveTemplates_(ss, templates) {
  const sheet = ss.getSheetByName(SHEET_NAMES.TEMPLATES);
  const cleaned = (templates || [])
    .filter(function (t) { return t && String(t.name || '').trim() !== ''; })
    .map(function (t, idx) {
      return {
        id: String(t.id || ('tpl_' + Date.now() + '_' + idx)),
        name: String(t.name).trim(),
        type: t.type === '收入' ? '收入' : '支出',
        category: String(t.category || '其他').trim(),
        amount: roundMoney_(Number(t.amount) || 0),
        payer: String(t.payer || 'auto').trim(),
        splitMode: String(t.splitMode || 'equal').trim(),
        ratioA: t.ratioA === '' || t.ratioA === undefined || t.ratioA === null ? 50 : Number(t.ratioA),
        note: String(t.note || '').trim(),
        order: idx + 1,
      };
    });

  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).clearContent();
  }
  if (cleaned.length > 0) {
    const rows = cleaned.map(function (t) {
      return [t.id, t.name, t.type, t.category, t.amount, t.payer, t.splitMode, t.ratioA, t.note, t.order];
    });
    sheet.getRange(2, 1, rows.length, 10).setValues(rows);
  }
  return { ok: true, templates: cleaned };
}

function handleSaveSettings_(ss, incoming) {
  const prev = readSettings_(ss);
  const next = {
    memberA: String(incoming.memberA || prev.memberA || DEFAULT_SETTINGS.memberA).trim() || '我',
    memberB: String(incoming.memberB || prev.memberB || DEFAULT_SETTINGS.memberB).trim() || '另一半',
    currency: String(incoming.currency || prev.currency || DEFAULT_SETTINGS.currency).trim() || 'NT$',
    appTitle: String(incoming.appTitle || prev.appTitle || DEFAULT_SETTINGS.appTitle).trim() || '雙人記帳本',
  };

  if (next.memberA === next.memberB) {
    return { ok: false, error: '兩位成員名稱不能完全相同' };
  }

  const settingsSheet = ss.getSheetByName(SHEET_NAMES.SETTINGS);
  const rows = [
    ['memberA', next.memberA, '成員 A 名稱'],
    ['memberB', next.memberB, '成員 B 名稱'],
    ['currency', next.currency, '幣別符號'],
    ['appTitle', next.appTitle, '帳本標題'],
  ];
  if (settingsSheet.getLastRow() > 1) {
    settingsSheet.getRange(2, 1, settingsSheet.getLastRow() - 1, 3).clearContent();
  }
  settingsSheet.getRange(2, 1, rows.length, 3).setValues(rows);

  // 若成員名稱改變，同步更新「明細」分頁的表頭、付款人與分攤方式文字，讓試算表維持易讀
  const txSheet = ss.getSheetByName(SHEET_NAMES.TX);
  if (txSheet) {
    txSheet.getRange(1, 8).setValue(next.memberA + '負擔');
    txSheet.getRange(1, 9).setValue(next.memberB + '負擔');

    if ((prev.memberA !== next.memberA || prev.memberB !== next.memberB) && txSheet.getLastRow() >= 2) {
      const range = txSheet.getRange(2, 6, txSheet.getLastRow() - 1, 2);
      const vals = range.getValues();
      for (var i = 0; i < vals.length; i++) {
        var payerStr = String(vals[i][0] || '').trim();
        var splitStr = String(vals[i][1] || '').trim();

        if (payerStr === prev.memberA) vals[i][0] = next.memberA;
        else if (payerStr === prev.memberB) vals[i][0] = next.memberB;

        if (splitStr === prev.memberA + '全額') vals[i][1] = next.memberA + '全額';
        else if (splitStr === prev.memberB + '全額') vals[i][1] = next.memberB + '全額';
      }
      range.setValues(vals);
    }
  }

  return { ok: true, settings: next };
}

function normalizeTransaction_(data, settings, existingCreatedAt, nowIso) {
  const type = data.type === '收入' ? '收入' : '支出';
  const amount = roundMoney_(Math.abs(Number(data.amount) || 0));
  if (amount <= 0) {
    throw new Error('金額必須大於 0');
  }

  const payer = data.payer === 'B' ? 'B' : 'A';
  let splitMode = String(data.splitMode || 'equal');
  let shareA = 0;
  let shareB = 0;

  if (type === '收入') {
    splitMode = 'income';
    shareA = 0;
    shareB = 0;
  } else {
    if (splitMode === 'onlyA') {
      shareA = amount;
      shareB = 0;
    } else if (splitMode === 'onlyB') {
      shareA = 0;
      shareB = amount;
    } else if (splitMode === 'custom') {
      shareA = roundMoney_(Math.max(0, Math.min(amount, Number(data.shareA) || 0)));
      shareB = roundMoney_(amount - shareA);
    } else {
      splitMode = 'equal';
      shareA = roundMoney_(amount / 2);
      shareB = roundMoney_(amount - shareA);
    }
  }

  const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(String(data.date || ''))
    ? String(data.date)
    : Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Taipei', 'yyyy-MM-dd');

  return {
    id: String(data.id || ('tx_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7))),
    date: dateStr,
    type: type,
    category: String(data.category || '其他').trim() || '其他',
    amount: amount,
    payer: payer,
    splitMode: splitMode,
    shareA: shareA,
    shareB: shareB,
    note: String(data.note || '').trim(),
    createdAt: existingCreatedAt || nowIso,
    updatedAt: nowIso,
  };
}

function transactionToRow_(tx, settings) {
  const payerName = tx.payer === 'B' ? settings.memberB : settings.memberA;
  const splitLabel = formatSplitLabel_(tx.type, tx.splitMode, settings);
  return [
    tx.id,
    tx.date,
    tx.type,
    tx.category,
    tx.amount,
    payerName,
    splitLabel,
    tx.shareA,
    tx.shareB,
    tx.note,
    tx.createdAt,
    tx.updatedAt,
  ];
}

function formatTransactionRow_(sheet, rowIndex) {
  sheet.getRange(rowIndex, 2).setNumberFormat('yyyy-mm-dd');
  sheet.getRange(rowIndex, 5).setNumberFormat('#,##0.##');
  sheet.getRange(rowIndex, 8, 1, 2).setNumberFormat('#,##0.##');
}

function formatSplitLabel_(type, splitMode, settings) {
  if (type === '收入') return '收入';
  if (splitMode === 'onlyA') return settings.memberA + '全額';
  if (splitMode === 'onlyB') return settings.memberB + '全額';
  if (splitMode === 'custom') return '自訂';
  return '平分';
}

function parseSplitMode_(type, splitLabel, shareA, shareB, amount, settings) {
  if (type === '收入') return 'income';
  if (splitLabel === '平分') return 'equal';
  if (splitLabel === settings.memberA + '全額' || splitLabel === 'onlyA') return 'onlyA';
  if (splitLabel === settings.memberB + '全額' || splitLabel === 'onlyB') return 'onlyB';
  if (splitLabel === '自訂' || splitLabel === 'custom') return 'custom';
  if (amount > 0) {
    if (Math.abs(shareA - amount) < 0.01 && Math.abs(shareB) < 0.01) return 'onlyA';
    if (Math.abs(shareB - amount) < 0.01 && Math.abs(shareA) < 0.01) return 'onlyB';
    if (Math.abs(shareA - shareB) < 0.02) return 'equal';
  }
  return 'custom';
}

function findRowIndexById_(sheet, id) {
  if (!sheet || sheet.getLastRow() < 2) return -1;
  const ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]).trim() === id) {
      return i + 2;
    }
  }
  return -1;
}

function formatDateCell_(val, tz) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, tz, 'yyyy-MM-dd');
  }
  const str = String(val || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    return str.slice(0, 10);
  }
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) {
    return Utilities.formatDate(parsed, tz, 'yyyy-MM-dd');
  }
  return Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
}

function formatIsoCell_(val) {
  if (!val) return '';
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function roundMoney_(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}
