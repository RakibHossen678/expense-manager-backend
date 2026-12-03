import mongoose from 'mongoose';
import { Income } from '../income/income.model.js';
import { Expense } from '../expense/expense.model.js';
import { getSavingsCashflow, calculateAvailableMoney } from '../savingsEntry/savingsCashflow.js';
import { getLoanCashflow } from '../loan/loanCashflow.js';
import { ApiError } from '../../errors/ApiError.js';
import { getReportBounds, buildReportMatches } from './reportFilters.js';

const buildOwnerScope = (userId) => ({
  createdBy: mongoose.Types.ObjectId.isValid(userId) ? new mongoose.Types.ObjectId(userId) : userId,
});
const categoryTotals = (Model, match) => Model.aggregate([
  { $match: match },
  { $group: { _id: '$category', total: { $sum: '$amount' }, count: { $sum: 1 } } },
  { $sort: { total: -1 } },
]);
const total = (rows) => rows.reduce((sum, row) => sum + row.total, 0);
const categories = (rows) => rows.map((row) => ({ category: row._id, total: row.total })).sort((a, b) => b.total - a.total);

const getSummary = async (userId, options = {}) => {
  const range = getReportBounds(options);
  const match = buildReportMatches(buildOwnerScope(userId), options, range);
  const [incomeRows, expenseRows, cashflow, loanCashflow] = await Promise.all([
    categoryTotals(Income, match.income),
    categoryTotals(Expense, match.expense),
    getSavingsCashflow(userId, range),
    getLoanCashflow(userId, range),
  ]);
  const incomeCount = incomeRows.reduce((sum, row) => sum + row.count, 0);
  const expenseCount = expenseRows.reduce((sum, row) => sum + row.count, 0);
  const totalIncome = total(incomeRows);
  const totalExpense = total(expenseRows);
  const expenseByCategory = categories(expenseRows);
  const incomeByCategory = categories(incomeRows);
  return {
    period: { ...range, preset: options.preset || 'month' },
    totalIncome,
    totalExpense,
    savings: totalIncome - totalExpense,
    incomeAfterSavings: totalIncome - cashflow.deposits + cashflow.withdrawals,
    loanCashflow,
    availableMoney: calculateAvailableMoney(totalIncome, totalExpense, cashflow, loanCashflow),
    highestExpenseCategory: expenseByCategory[0] || null,
    highestIncomeSource: incomeByCategory[0] || null,
    expenseByCategory,
    incomeByCategory,
    incomeCount,
    expenseCount,
    transactionCount: incomeCount + expenseCount,
    averageExpense: expenseCount ? totalExpense / expenseCount : 0,
    averageMonthlyExpense: totalExpense / match.monthCount,
    // This is unspent earned income; savings transfers and loans are separate.
    retainedIncomeRate: totalIncome > 0 ? ((totalIncome - totalExpense) / totalIncome) * 100 : null,
  };
};

const getMonthlyBreakdown = async (userId, options = {}) => {
  const range = getReportBounds(options.preset || options.startDate ? options : { ...options, months: options.months || 12 });
  const match = buildReportMatches(buildOwnerScope(userId), options, range);
  if (match.monthCount > 24) throw new ApiError(400, 'Choose a range of 24 months or fewer for monthly statistics.');
  const [incomeMonthly, expenseMonthly] = await Promise.all([
    Income.aggregate([
      { $match: match.income },
      { $group: { _id: { year: '$year', month: '$month' }, total: { $sum: '$amount' } } },
    ]),
    Expense.aggregate([
      { $match: match.expense },
      { $group: { _id: { year: { $year: '$date' }, month: { $month: '$date' } }, total: { $sum: '$amount' } } },
    ]),
  ]);
  const toMap = (rows) => new Map(rows.map((row) => [`${row._id.year}-${row._id.month}`, row.total]));
  const incomeMap = toMap(incomeMonthly);
  const expenseMap = toMap(expenseMonthly);
  return Array.from({ length: match.monthCount }, (_, index) => {
    const date = new Date(Date.UTC(range.start.getUTCFullYear(), range.start.getUTCMonth() + index, 1));
    const key = `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}`;
    const income = incomeMap.get(key) || 0;
    const expense = expenseMap.get(key) || 0;
    return {
      label: date.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
      month: date.getUTCMonth() + 1,
      year: date.getUTCFullYear(),
      income, expense, savings: income - expense,
    };
  });
};

export const reportsService = { getSummary, getMonthlyBreakdown };
