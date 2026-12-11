export function roundMoney(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

export function formatNumber(n) {
  const rounded = roundMoney(n || 0);
  const isInt = Math.abs(rounded - Math.round(rounded)) < 0.001;
  return rounded.toLocaleString('zh-TW', {
    minimumFractionDigits: 0,
    maximumFractionDigits: isInt ? 0 : 2,
  });
}

export function formatMoney(n, currency = 'NT$') {
  const num = Number(n) || 0;
  const sign = num < 0 ? '-' : '';
  return `${sign}${currency} ${formatNumber(Math.abs(num))}`;
}

const OPERATORS = new Set(['+', '-', '×', '÷', '*', '/']);

export function hasOperator(expr) {
  if (!expr) return false;
  // 忽略開頭負號，檢查中間是否有運算符號
  return /[+\-×÷*/]/.test(expr.slice(1));
}

/**
 * 安全的四則運算解析器（不使用 eval / Function）
 */
export function evaluateExpression(rawExpr) {
  if (!rawExpr) return 0;
  let expr = String(rawExpr).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/');

  // 若末尾是運算符號，暫時去除以便即時預覽
  while (expr.length > 0 && OPERATORS.has(expr[expr.length - 1])) {
    expr = expr.slice(0, -1);
  }
  if (!expr) return 0;

  // Tokenize
  const tokens = [];
  let numBuf = '';
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    const isUnaryMinus = ch === '-' && (i === 0 || OPERATORS.has(expr[i - 1]));
    if ((ch >= '0' && ch <= '9') || ch === '.' || isUnaryMinus) {
      numBuf += ch;
    } else if (OPERATORS.has(ch)) {
      if (numBuf !== '') {
        const val = parseFloat(numBuf);
        if (Number.isNaN(val)) return 0;
        tokens.push(val);
        numBuf = '';
      }
      tokens.push(ch);
    }
  }
  if (numBuf !== '') {
    const val = parseFloat(numBuf);
    if (Number.isNaN(val)) return 0;
    tokens.push(val);
  }
  if (tokens.length === 0) return 0;

  // First pass: * and /
  const pass1 = [tokens[0]];
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const right = tokens[i + 1];
    if (typeof right !== 'number') break;
    if (op === '*' || op === '/') {
      const left = pass1.pop();
      if (op === '*') {
        pass1.push(left * right);
      } else {
        pass1.push(right === 0 ? 0 : left / right);
      }
    } else {
      pass1.push(op, right);
    }
  }

  // Second pass: + and -
  let result = typeof pass1[0] === 'number' ? pass1[0] : 0;
  for (let i = 1; i < pass1.length; i += 2) {
    const op = pass1[i];
    const right = pass1[i + 1];
    if (typeof right !== 'number') break;
    if (op === '+') result += right;
    else if (op === '-') result -= right;
  }

  if (!Number.isFinite(result)) return 0;
  return roundMoney(Math.max(0, result));
}

export function appendCalcKey(currentExpr, key) {
  let expr = String(currentExpr || '');

  if (key === 'AC') return '';
  if (key === 'BACK') return expr.slice(0, -1);

  if (key === '=') {
    const val = evaluateExpression(expr);
    return val > 0 ? String(val) : '';
  }

  const isOp = OPERATORS.has(key);
  const lastChar = expr[expr.length - 1];

  if (isOp) {
    if (!expr) return '';
    if (OPERATORS.has(lastChar)) {
      return expr.slice(0, -1) + key;
    }
    if (lastChar === '.') {
      return expr.slice(0, -1) + key;
    }
    return expr + key;
  }

  // 取得目前正在輸入的最後一段數字
  const parts = expr.split(/[+\-×÷*/]/);
  const currentNum = parts[parts.length - 1] || '';

  if (key === '.') {
    if (currentNum.includes('.')) return expr;
    if (currentNum === '') return expr + '0.';
    return expr + '.';
  }

  // 數字鍵 0-9
  if (currentNum === '0') {
    return expr.slice(0, -1) + key;
  }

  // 限制單一數字長度避免溢位
  if (currentNum.length >= 10) return expr;

  return expr + key;
}

export function computeShares(type, amount, splitMode, customShareA = null) {
  const amt = roundMoney(Math.max(0, Number(amount) || 0));
  if (type === '收入' || amt <= 0) {
    return { shareA: 0, shareB: 0 };
  }

  if (splitMode === 'onlyA') {
    return { shareA: amt, shareB: 0 };
  }
  if (splitMode === 'onlyB') {
    return { shareA: 0, shareB: amt };
  }
  if (splitMode === 'custom') {
    const a = customShareA === null || customShareA === ''
      ? roundMoney(amt / 2)
      : roundMoney(Math.max(0, Math.min(amt, Number(customShareA) || 0)));
    return { shareA: a, shareB: roundMoney(amt - a) };
  }

  // equal
  const a = roundMoney(amt / 2);
  return { shareA: a, shareB: roundMoney(amt - a) };
}

export function computeMonthlySummary(transactions, yearMonth) {
  const monthTxs = (transactions || []).filter((tx) => String(tx.date || '').startsWith(yearMonth));

  let totalExpense = 0;
  let totalIncome = 0;
  let paidA = 0;
  let paidB = 0;
  let shareA = 0;
  let shareB = 0;

  for (const tx of monthTxs) {
    const amt = roundMoney(Number(tx.amount) || 0);
    if (tx.type === '收入') {
      totalIncome += amt;
    } else {
      totalExpense += amt;
      if (tx.payer === 'B') paidB += amt;
      else paidA += amt;
      shareA += roundMoney(Number(tx.shareA) || 0);
      shareB += roundMoney(Number(tx.shareB) || 0);
    }
  }

  totalExpense = roundMoney(totalExpense);
  totalIncome = roundMoney(totalIncome);
  paidA = roundMoney(paidA);
  paidB = roundMoney(paidB);
  shareA = roundMoney(shareA);
  shareB = roundMoney(shareB);

  // netForA > 0 代表 B 應給 A；netForA < 0 代表 A 應給 B
  const netForA = roundMoney(paidA - shareA);
  let settlementDirection = 'balanced'; // 'B_to_A' | 'A_to_B' | 'balanced'
  let settlementAmount = 0;

  if (netForA > 0.005) {
    settlementDirection = 'B_to_A';
    settlementAmount = netForA;
  } else if (netForA < -0.005) {
    settlementDirection = 'A_to_B';
    settlementAmount = roundMoney(Math.abs(netForA));
  }

  return {
    count: monthTxs.length,
    totalExpense,
    totalIncome,
    netBalance: roundMoney(totalIncome - totalExpense),
    paidA,
    paidB,
    shareA,
    shareB,
    settlementDirection,
    settlementAmount,
  };
}
