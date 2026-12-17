'use strict';

function summarizeCashTransactions(incomeRows = [], expenseRows = []) {
  const total = (rows) => rows.reduce((sum, row) => sum + (row.converted_amount == null ? 0 : Number(row.converted_amount)), 0);
  const expensesByCategory = Object.values(expenseRows.reduce((acc, row) => {
    const category = row.category || 'Other';
    acc[category] ||= { category, total: 0 };
    if (row.converted_amount != null) acc[category].total += Number(row.converted_amount);
    return acc;
  }, {}));
  const monthly = Object.values([...incomeRows.map((row) => ({ ...row, kind: 'income' })), ...expenseRows.map((row) => ({ ...row, kind: 'expense' }))]
    .reduce((acc, row) => {
      const month = String(row.date).slice(0, 7);
      acc[month] ||= { month, income: 0, expenses: 0 };
      if (row.converted_amount != null) acc[month][row.kind === 'income' ? 'income' : 'expenses'] += Number(row.converted_amount);
      return acc;
    }, {})).sort((a, b) => a.month.localeCompare(b.month));
  return { income: total(incomeRows), expenses: total(expenseRows), net: total(incomeRows) - total(expenseRows), expensesByCategory, monthly };
}

module.exports = { summarizeCashTransactions };
