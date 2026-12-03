import { buildIncomeMonthRange } from '../reports/reportFilters.js';
import { Income } from "../income/income.model.js";
import { Expense } from "../expense/expense.model.js";
import { SavingsAccount } from "../savingsAccount/savingsAccount.model.js";
import { SavingsGoal } from "../savingsGoal/savingsGoal.model.js";
import { SavingsEntry } from "./savingsEntry.model.js";
import {
  asObjectId,
  buildOwnerScope,
} from "../savingsAccount/savingsAccount.service.js";
import { savingsGoalService } from "../savingsGoal/savingsGoal.service.js";
import { calculateAvailableMoney } from './savingsCashflow.js';
import { getLoanCashflowRecords, summarizeLoanCashflow } from '../loan/loanCashflow.js';

const getMonthBounds = (date = new Date()) => ({
  start: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)),
  end: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)),
});

const getMonthKey = (date) => `${date.getUTCFullYear()}-${date.getUTCMonth() + 1}`;

const monthLabel = (date) => date.toLocaleString("en-US", { month: "short", timeZone: "UTC" });

export const calculateAdjustedIncome = (income, deposits, withdrawals) =>
  income - deposits + withdrawals;

const getMonthlyStats = async (userId, months = 6) => {
  const now = new Date();
  const oldest = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));

  const end = getMonthBounds(now).end;
  const [incomeRows, expenseRows, savingsRows, loanRows] = await Promise.all([
    Income.aggregate([
      { $match: { ...buildOwnerScope(userId), ...buildIncomeMonthRange({ start: oldest, end }) } },
      {
        $group: {
          _id: { year: "$year", month: "$month" },
          income: { $sum: "$amount" },
        },
      },
    ]),
    Expense.aggregate([
      { $match: { date: { $gte: oldest, $lt: end }, ...buildOwnerScope(userId) } },
      {
        $group: {
          _id: { year: { $year: "$date" }, month: { $month: "$date" } },
          expenses: { $sum: "$amount" },
        },
      },
    ]),
    SavingsEntry.aggregate([
      { $match: { date: { $gte: oldest, $lt: end }, ...buildOwnerScope(userId) } },
      {
        $group: {
          _id: {
            year: { $year: "$date" },
            month: { $month: "$date" },
            type: "$type",
          },
          total: { $sum: "$amount" },
        },
      },
    ]),
    getLoanCashflowRecords(userId),
  ]);

  const incomeMap = new Map(
    incomeRows.map((row) => [`${row._id.year}-${row._id.month}`, row.income]),
  );
  const expenseMap = new Map(
    expenseRows.map((row) => [
      `${row._id.year}-${row._id.month}`,
      row.expenses,
    ]),
  );
  const depositMap = new Map();
  const withdrawalMap = new Map();
  const spendingMap = new Map();

  savingsRows.forEach((row) => {
    const key = `${row._id.year}-${row._id.month}`;
    if (row._id.type === "deposit") depositMap.set(key, row.total);
    if (row._id.type === "withdrawal") withdrawalMap.set(key, row.total);
    if (row._id.type === "spend") spendingMap.set(key, row.total);
  });

  const stats = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = getMonthKey(date);
    const income = incomeMap.get(key) || 0;
    const expenses = expenseMap.get(key) || 0;
    const deposits = depositMap.get(key) || 0;
    const withdrawals = withdrawalMap.get(key) || 0;
    const spending = spendingMap.get(key) || 0;
    const loanCashflow = summarizeLoanCashflow(loanRows, getMonthBounds(date));
    const amountSaved = deposits - withdrawals - spending;
    const incomeAfterSavings = calculateAdjustedIncome(
      income,
      deposits,
      withdrawals,
    );
    stats.push({
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      label: monthLabel(date),
      income: incomeAfterSavings,
      grossIncome: income,
      expenses,
      deposits,
      withdrawals,
      spending,
      loanCashflow,
      availableMoney: calculateAvailableMoney(income, expenses, { deposits, withdrawals, spending }, loanCashflow),
      amountSaved,
      savingsRate: income > 0 ? (amountSaved / income) * 100 : 0,
      netIncomeSavings: income - expenses,
    });
  }

  return stats;
};

const buildInsights = ({
  monthlyStats,
  goals,
  thisMonthSavings,
  lastMonthSavings,
  savingsRate,
}) => {
  const insights = [];
  const diff = thisMonthSavings - lastMonthSavings;
  if (lastMonthSavings > 0) {
    const percent = Math.round((diff / lastMonthSavings) * 100);
    insights.push(
      diff >= 0
        ? `You saved ${percent}% more than last month.`
        : `You saved ${Math.abs(percent)}% less than last month.`,
    );
  }

  const best = monthlyStats.reduce(
    (top, item) => (item.amountSaved > top.amountSaved ? item : top),
    monthlyStats[0],
  );
  if (best && best.amountSaved === thisMonthSavings && thisMonthSavings > 0) {
    insights.push("This is your highest saving month so far.");
  }

  const nearestGoal = goals
    .filter((goal) => goal.status === "active" && goal.estimatedMonths)
    .sort((a, b) => a.estimatedMonths - b.estimatedMonths)[0];
  if (nearestGoal) {
    insights.push(
      `You'll reach your ${nearestGoal.name} goal in approximately ${nearestGoal.estimatedMonths} months.`,
    );
  }

  if (savingsRate >= 20)
    insights.push("You exceeded a 20% savings rate this month.");
  if (insights.length === 0)
    insights.push("Add savings regularly to unlock sharper monthly insights.");
  return insights;
};

export const getSavingsSummary = async (userId) => {
  const [accounts, rawGoals, recentActivity, monthlyStats] = await Promise.all([
    SavingsAccount.find(buildOwnerScope(userId)).sort({ createdAt: -1 }),
    SavingsGoal.find(buildOwnerScope(userId)).populate("account").sort({ createdAt: -1 }),
    SavingsEntry.find(buildOwnerScope(userId)).populate("account").populate("goal")
      .sort({ date: -1, createdAt: -1 }).limit(8),
    getMonthlyStats(userId, 6),
  ]);
  // The trend already contains these totals. Reuse it instead of scanning each
  // collection again for every card and savings-entry type.
  const current = monthlyStats.at(-1);
  const previous = monthlyStats.at(-2);
  const thisMonthDeposits = current.deposits;
  const thisMonthWithdrawals = current.withdrawals;
  const thisMonthSpending = current.spending;
  const thisMonthIncome = current.grossIncome;
  const thisMonthExpenses = current.expenses;
  const thisMonthLoanCashflow = current.loanCashflow;
  const lastMonthDeposits = previous.deposits;
  const lastMonthWithdrawals = previous.withdrawals;
  const lastMonthSpending = previous.spending;

  const thisMonthSavings = thisMonthDeposits - thisMonthWithdrawals - thisMonthSpending;
  const thisMonthIncomeAfterSavings = calculateAdjustedIncome(
    thisMonthIncome,
    thisMonthDeposits,
    thisMonthWithdrawals,
  );
  const lastMonthSavings = lastMonthDeposits - lastMonthWithdrawals - lastMonthSpending;
  const averageMonthlySavings = monthlyStats.length
    ? monthlyStats.reduce((sum, item) => sum + item.amountSaved, 0) /
      monthlyStats.length
    : 0;
  const goals = rawGoals.map((goal) =>
    savingsGoalService.enrichGoal(goal, averageMonthlySavings),
  );
  const activeGoals = goals.filter((goal) => goal.status === "active");
  const completedGoals = goals.filter((goal) => goal.status === "completed");
  const savingsRate =
    thisMonthIncome > 0 ? (thisMonthSavings / thisMonthIncome) * 100 : 0;
  const rankedMonths = [...monthlyStats].sort(
    (a, b) => b.amountSaved - a.amountSaved,
  );

  return {
    totalSavings: accounts.reduce((sum, account) => sum + account.balance, 0),
    thisMonthSavings,
    lastMonthSavings,
    savingsRate,
    totalGoals: goals.length,
    completedGoals: completedGoals.length,
    activeGoals: activeGoals.length,
    accounts,
    goals,
    recentActivity,
    monthlyTrend: monthlyStats,
    savingsByAccount: accounts.map((account) => ({
      id: account.id,
      name: account.name,
      balance: account.balance,
      color: account.color,
    })),
    goalProgress: goals.map((goal) => ({
      id: goal.id,
      name: goal.name,
      currentAmount: goal.currentAmount,
      targetAmount: goal.targetAmount,
      progress: goal.progress,
      status: goal.status,
    })),
    monthlyAnalysis: {
      income: thisMonthIncomeAfterSavings,
      grossIncome: thisMonthIncome,
      loanCashflow: thisMonthLoanCashflow,
      availableMoney: calculateAvailableMoney(thisMonthIncome, thisMonthExpenses, {
        deposits: thisMonthDeposits, withdrawals: thisMonthWithdrawals, spending: thisMonthSpending,
      }, thisMonthLoanCashflow),
      expenses: thisMonthExpenses,
      amountSaved: thisMonthSavings,
      savingsPercentage: savingsRate,
      bestSavingMonth: rankedMonths[0] || null,
      worstSavingMonth: rankedMonths[rankedMonths.length - 1] || null,
      averageMonthlySavings,
    },
    insights: buildInsights({
      monthlyStats,
      goals,
      thisMonthSavings,
      lastMonthSavings,
      savingsRate,
    }),
  };
};
