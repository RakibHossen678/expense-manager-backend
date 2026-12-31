import { buildIncomeMonthRange } from '../reports/reportFilters.js';
import mongoose from 'mongoose';
import { Income } from '../income/income.model.js';
import { Expense } from '../expense/expense.model.js';
import { Budget } from '../budget/budget.model.js';
import { SavingsAccount } from '../savingsAccount/savingsAccount.model.js';
import { SavingsGoal } from '../savingsGoal/savingsGoal.model.js';
import { SavingsEntry } from '../savingsEntry/savingsEntry.model.js';
import { getSavingsCashflow, calculateAvailableMoney } from '../savingsEntry/savingsCashflow.js';
import { getLoanCashflowRecords, summarizeLoanCashflow } from '../loan/loanCashflow.js';

const RECENT_LIMIT = 3;

const asObjectId = (value) => {
  if (mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }

  return value;
};

const buildOwnerScope = (userId) => ({
  createdBy: asObjectId(userId),
});

const getMonthBounds = (date = new Date()) => {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
  return { start, end };
};

const getYearMonthIndex = (year, month) => year * 12 + month;

/**
 * Sums the `amount` field across all documents in a collection, optionally
 * scoped to a date range. Returns 0 if there are no matching documents
 * (rather than null/undefined, which would propagate awkwardly into math
 * elsewhere).
 */
const sumAmount = async (Model, userId, dateRange = null) => {
  const match = {
    ...(dateRange ? { date: { $gte: dateRange.start, $lt: dateRange.end } } : {}),
    ...buildOwnerScope(userId),
  };
  const result = await Model.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return result[0]?.total || 0;
};

/**
 * Returns the category with the highest total amount, or null if there are
 * no expense entries at all.
 */
const getExpenseTotals = async (userId) => {
  const rows = await Expense.aggregate([
    { $match: buildOwnerScope(userId) },
    { $group: { _id: '$category', total: { $sum: '$amount' } } },
    { $sort: { total: -1 } },
  ]);
  return {
    totalExpense: rows.reduce((sum, row) => sum + row.total, 0),
    highestExpenseCategory: rows.length ? { category: rows[0]._id, total: rows[0].total } : null,
  };
};

/**
 * Returns income/expense totals grouped by month for the last `months`
 * months (including the current month), oldest first — shaped for a
 * Recharts-friendly array. Months with no entries still appear, with 0.
 */
const getMonthlySummary = async (userId, months = 6) => {
  const now = new Date();
  const rangeStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));

  const rangeEnd = getMonthBounds(now).end;
  const [incomeByMonth, expenseByMonth] = await Promise.all([
    Income.aggregate([
      { $match: { ...buildOwnerScope(userId), ...buildIncomeMonthRange({ start: rangeStart, end: rangeEnd }) } },
      {
        $group: {
          _id: { year: '$year', month: '$month' },
          total: { $sum: '$amount' },
        },
      },
    ]),
    Expense.aggregate([
      { $match: { date: { $gte: rangeStart, $lt: rangeEnd }, ...buildOwnerScope(userId) } },
      {
        $group: {
          _id: { year: { $year: '$date' }, month: { $month: '$date' } },
          total: { $sum: '$amount' },
        },
      },
    ]),
  ]);

  const incomeMap = new Map(incomeByMonth.map((m) => [`${m._id.year}-${m._id.month}`, m.total]));
  const expenseMap = new Map(expenseByMonth.map((m) => [`${m._id.year}-${m._id.month}`, m.total]));

  const summary = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`;
    const income = incomeMap.get(key) || 0;
    const expense = expenseMap.get(key) || 0;
    summary.push({
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      label: d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }),
      income,
      expense,
      savings: income - expense,
    });
  }

  return summary;
};

/**
 * Finds the current month's "overall" budget (category: null) and computes
 * how much remains against actual spending this month. Returns null if no
 * overall budget has been set — the frontend renders this distinctly from
 * a real $0 remaining (e.g. "No budget set" vs "$0.00 left").
 */
const getBudgetRemaining = async (userId, currentMonthExpense) => {
  const now = new Date();
  const [overallBudget, spent] = await Promise.all([Budget.findOne({
    category: null,
    month: now.getUTCMonth() + 1,
    year: now.getUTCFullYear(),
    ...buildOwnerScope(userId),
  }), currentMonthExpense]);

  if (!overallBudget) return null;

  return {
    budgetAmount: overallBudget.amount,
    spent,
    remaining: overallBudget.amount - spent,
    isExceeded: spent > overallBudget.amount,
  };
};

const getSavingsSnapshot = async (userId, cashflowPromise) => {
  const [totalSavingsRows, allGoals, monthlySavingsRows, recentSavingsActivity] =
    await Promise.all([
      SavingsAccount.aggregate([
        { $match: { createdBy: asObjectId(userId) } },
        { $group: { _id: null, total: { $sum: '$balance' } } },
      ]),
      SavingsGoal.find({ createdBy: asObjectId(userId) }).sort({ createdAt: -1 }).limit(20),
      cashflowPromise,
      SavingsEntry.find(buildOwnerScope(userId))
        .populate('account')
        .populate('goal')
        .sort({ date: -1, createdAt: -1 })
        .limit(3),
    ]);

  const { deposits, withdrawals, spending } = monthlySavingsRows;
  const visibleGoals = allGoals.filter((goal) => ['active', 'completed'].includes(goal.status)).slice(0, 3);

  return {
    totalSavings: totalSavingsRows[0]?.total || 0,
    activeSavingsGoals: allGoals.filter((goal) => goal.status === 'active').length,
    monthlySavings: deposits - withdrawals - spending,
    savingsProgress: visibleGoals.map((goal) => ({
      id: goal.id,
      name: goal.name,
      currentAmount: goal.currentAmount,
      targetAmount: goal.targetAmount,
      progress: Math.min((goal.currentAmount / goal.targetAmount) * 100, 100),
      status: goal.status,
    })),
    recentSavingsActivity,
  };
};

const getDashboardSummary = async (userId) => {
  const { start: monthStart, end: monthEnd } = getMonthBounds();

  const monthlyCashflowPromise = getSavingsCashflow(userId, { start: monthStart, end: monthEnd });
  const monthlySummaryPromise = getMonthlySummary(userId, 6);
  const [
    totalIncome,
    { totalExpense, highestExpenseCategory },
    recentExpenses,
    recentIncome,
    monthlySummary,
    savingsSnapshot,
    cashflow,
    monthlyCashflow,
    loanRows,
    budgetRemaining,
  ] = await Promise.all([
    sumAmount(Income, userId),
    getExpenseTotals(userId),
    Expense.find(buildOwnerScope(userId)).sort({ date: -1, createdAt: -1, _id: -1 }).limit(RECENT_LIMIT),
    Income.find(buildOwnerScope(userId)).sort({ createdAt: -1 }).limit(RECENT_LIMIT),
    monthlySummaryPromise,
    getSavingsSnapshot(userId, monthlyCashflowPromise),
    getSavingsCashflow(userId),
    monthlyCashflowPromise,
    getLoanCashflowRecords(userId),
    getBudgetRemaining(userId, monthlySummaryPromise.then((rows) => rows.at(-1).expense)),
  ]);

  const currentMonthIncome = monthlySummary.at(-1).income;
  const currentMonthExpense = monthlySummary.at(-1).expense;
  const loanCashflow = summarizeLoanCashflow(loanRows);
  const monthlyLoanCashflow = summarizeLoanCashflow(loanRows, { start: monthStart, end: monthEnd });

  const totalBalance = calculateAvailableMoney(totalIncome, totalExpense, cashflow, loanCashflow);
  const totalSavings = savingsSnapshot.totalSavings;

  return {
    totalBalance,
    loanCashflow,
    currentMonthLoanCashflow: monthlyLoanCashflow,
    totalIncome,
    totalExpense,
    totalSavings,
    currentMonthIncome,
    currentMonthExpense,
    incomeAfterSavings: totalIncome - cashflow.deposits + cashflow.withdrawals,
    currentMonthIncomeAfterSavings: currentMonthIncome - monthlyCashflow.deposits + monthlyCashflow.withdrawals,
    currentMonthAvailableMoney: calculateAvailableMoney(currentMonthIncome, currentMonthExpense, monthlyCashflow, monthlyLoanCashflow),
    budgetRemaining,
    activeSavingsGoals: savingsSnapshot.activeSavingsGoals,
    monthlySavings: savingsSnapshot.monthlySavings,
    savingsProgress: savingsSnapshot.savingsProgress,
    recentSavingsActivity: savingsSnapshot.recentSavingsActivity,
    highestExpenseCategory,
    recentExpenses,
    recentIncome,
    monthlySummary,
  };
};

export const dashboardService = { getDashboardSummary };
