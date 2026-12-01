import mongoose from 'mongoose';
import { Income } from '../income/income.model.js';
import { Expense } from '../expense/expense.model.js';
import { Budget } from '../budget/budget.model.js';
import { SavingsAccount } from '../savingsAccount/savingsAccount.model.js';
import { SavingsGoal } from '../savingsGoal/savingsGoal.model.js';
import { SavingsEntry } from '../savingsEntry/savingsEntry.model.js';
import { getSavingsCashflow, calculateAvailableMoney } from '../savingsEntry/savingsCashflow.js';
import { getLoanCashflow } from '../loan/loanCashflow.js';

const RECENT_LIMIT = 3;

const asObjectId = (value) => {
  if (mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }

  return value;
};

const buildOwnerScope = (userId) => ({
  $or: [{ createdBy: asObjectId(userId) }, { createdBy: null }],
});

const getMonthBounds = (date = new Date()) => {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  const end = new Date(date.getFullYear(), date.getMonth() + 1, 1);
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

const sumIncomeForMonth = async (userId, month, year) => {
  const result = await Income.aggregate([
    { $match: { month, year, ...buildOwnerScope(userId) } },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return result[0]?.total || 0;
};

/**
 * Returns the category with the highest total amount, or null if there are
 * no expense entries at all.
 */
const getHighestExpenseCategory = async (userId) => {
  const result = await Expense.aggregate([
    { $match: buildOwnerScope(userId) },
    { $group: { _id: '$category', total: { $sum: '$amount' } } },
    { $sort: { total: -1 } },
    { $limit: 1 },
  ]);
  if (result.length === 0) return null;
  return { category: result[0]._id, total: result[0].total };
};

/**
 * Returns income/expense totals grouped by month for the last `months`
 * months (including the current month), oldest first — shaped for a
 * Recharts-friendly array. Months with no entries still appear, with 0.
 */
const getMonthlySummary = async (userId, months = 6) => {
  const now = new Date();
  const rangeStart = new Date(now.getFullYear(), now.getMonth() - (months - 1), 1);

  const [incomeByMonth, expenseByMonth] = await Promise.all([
    Income.aggregate([
      { $match: buildOwnerScope(userId) },
      {
        $group: {
          _id: { year: '$year', month: '$month' },
          total: { $sum: '$amount' },
        },
      },
    ]),
    Expense.aggregate([
      { $match: { date: { $gte: rangeStart }, ...buildOwnerScope(userId) } },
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
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${d.getMonth() + 1}`;
    const income = incomeMap.get(key) || 0;
    const expense = expenseMap.get(key) || 0;
    summary.push({
      year: d.getFullYear(),
      month: d.getMonth() + 1,
      label: d.toLocaleString('en-US', { month: 'short' }),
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
  const overallBudget = await Budget.findOne({
    category: null,
    month: now.getMonth() + 1,
    year: now.getFullYear(),
    ...buildOwnerScope(userId),
  });

  if (!overallBudget) return null;

  return {
    budgetAmount: overallBudget.amount,
    spent: currentMonthExpense,
    remaining: overallBudget.amount - currentMonthExpense,
    isExceeded: currentMonthExpense > overallBudget.amount,
  };
};

const getSavingsSnapshot = async (userId) => {
  const { start, end } = getMonthBounds();
  const [totalSavingsRows, allGoals, monthlySavingsRows, recentSavingsActivity] =
    await Promise.all([
      SavingsAccount.aggregate([
        { $match: { createdBy: asObjectId(userId) } },
        { $group: { _id: null, total: { $sum: '$balance' } } },
      ]),
      SavingsGoal.find({ createdBy: asObjectId(userId) }).sort({ createdAt: -1 }).limit(20),
      SavingsEntry.aggregate([
        { $match: { date: { $gte: start, $lt: end }, ...buildOwnerScope(userId) } },
        { $group: { _id: '$type', total: { $sum: '$amount' } } },
      ]),
      SavingsEntry.find(buildOwnerScope(userId))
        .populate('account')
        .populate('goal')
        .sort({ date: -1, createdAt: -1 })
        .limit(3),
    ]);

  const deposits = monthlySavingsRows.find((row) => row._id === 'deposit')?.total || 0;
  const withdrawals = monthlySavingsRows.find((row) => row._id === 'withdrawal')?.total || 0;
  const spending = monthlySavingsRows.find((row) => row._id === 'spend')?.total || 0;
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

  const [
    totalIncome,
    totalExpense,
    currentMonthIncome,
    currentMonthExpense,
    highestExpenseCategory,
    recentExpenses,
    recentIncome,
    monthlySummary,
    savingsSnapshot,
    cashflow,
    monthlyCashflow,
    loanCashflow,
    monthlyLoanCashflow,
  ] = await Promise.all([
    sumAmount(Income, userId),
    sumAmount(Expense, userId),
    sumIncomeForMonth(userId, monthStart.getMonth() + 1, monthStart.getFullYear()),
    sumAmount(Expense, userId, { start: monthStart, end: monthEnd }),
    getHighestExpenseCategory(userId),
    Expense.find(buildOwnerScope(userId)).sort({ date: -1 }).limit(RECENT_LIMIT),
    Income.find(buildOwnerScope(userId)).sort({ createdAt: -1 }).limit(RECENT_LIMIT),
    getMonthlySummary(userId, 6),
    getSavingsSnapshot(userId),
    getSavingsCashflow(userId),
    getSavingsCashflow(userId, { start: monthStart, end: monthEnd }),
    getLoanCashflow(userId),
    getLoanCashflow(userId, { start: monthStart, end: monthEnd }),
  ]);

  // Depends on currentMonthExpense above, so it can't join the batch.
  const budgetRemaining = await getBudgetRemaining(userId, currentMonthExpense);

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
