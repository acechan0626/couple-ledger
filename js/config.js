export const STORAGE_KEYS = {
  GAS_URL: 'couple_ledger_gas_url_v1',
  CACHE: 'couple_ledger_cloud_cache_v1',
  DEMO_DATA: 'couple_ledger_demo_data_v1',
  IDENTITY: 'couple_ledger_device_identity_v1',
  THEME: 'couple_ledger_theme_v1',
};

export const DEFAULT_SETTINGS = {
  memberA: '我',
  memberB: '另一半',
  currency: 'NT$',
  appTitle: '雙人記帳本',
};

export const DEFAULT_CATEGORIES = [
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

export const DEFAULT_TEMPLATES = [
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

export function formatLocalDate(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createDemoBootstrap() {
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const d1 = formatLocalDate(today);
  const d2 = formatLocalDate(new Date(y, m, Math.max(1, today.getDate() - 1)));
  const d3 = formatLocalDate(new Date(y, m, Math.max(1, today.getDate() - 2)));
  const now = new Date().toISOString();

  return {
    ok: true,
    spreadsheetName: '本機預覽帳本',
    spreadsheetUrl: '',
    settings: { ...DEFAULT_SETTINGS },
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    templates: DEFAULT_TEMPLATES.map((t) => ({ ...t })),
    transactions: [
      {
        id: 'demo_tx_1',
        date: d1,
        type: '支出',
        category: '飲食',
        amount: 640,
        payer: 'A',
        splitMode: 'equal',
        shareA: 320,
        shareB: 320,
        note: '週末早午餐',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'demo_tx_2',
        date: d2,
        type: '支出',
        category: '日用品',
        amount: 420,
        payer: 'B',
        splitMode: 'equal',
        shareA: 210,
        shareB: 210,
        note: '全聯採買',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'demo_tx_3',
        date: d3,
        type: '支出',
        category: '飲料咖啡',
        amount: 120,
        payer: 'A',
        splitMode: 'onlyB',
        shareA: 0,
        shareB: 120,
        note: '幫買拿鐵',
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}
