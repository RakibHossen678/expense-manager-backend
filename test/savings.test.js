import { afterEach, beforeEach, test, mock } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { SavingsAccount } from '../src/modules/savingsAccount/savingsAccount.model.js';
import { SavingsGoal } from '../src/modules/savingsGoal/savingsGoal.model.js';
import { SavingsEntry } from '../src/modules/savingsEntry/savingsEntry.model.js';
import { Expense } from '../src/modules/expense/expense.model.js';
import { Sequence } from '../src/modules/sequence/sequence.model.js';
import { savingsEntryService } from '../src/modules/savingsEntry/savingsEntry.service.js';
import { expenseService } from '../src/modules/expense/expense.service.js';
import { summarizeSavings, calculateAvailableMoney } from '../src/modules/savingsEntry/savingsCashflow.js';
import { getSavingsSummary } from '../src/modules/savingsEntry/savingsSummary.service.js';
import { Income } from '../src/modules/income/income.model.js';
import { Category } from '../src/modules/category/category.model.js';
import { Budget } from '../src/modules/budget/budget.model.js';
import { incomeService } from '../src/modules/income/income.service.js';
import { dashboardService } from '../src/modules/dashboard/dashboard.service.js';
import { reportsService } from '../src/modules/reports/reports.service.js';
import { budgetService } from '../src/modules/budget/budget.service.js';
import { Loan } from '../src/modules/loan/loan.model.js';

const userId = new mongoose.Types.ObjectId();
const otherUserId = new mongoose.Types.ObjectId();
let tables;
let sequence;
let failExpenseSave;

// In-memory model adapter: exercise real service code and schema validation,
// without connecting to or modifying a user's database.
const equal = (a, b) => String(a) === String(b);
const evaluate = (expr, doc) => {
  if (typeof expr === 'string' && expr.startsWith('$')) return doc[expr.slice(1)];
  if (!expr || typeof expr !== 'object') return expr;
  const [operator, values] = Object.entries(expr)[0];
  const args = values.map((value) => evaluate(value, doc));
  if (operator === '$and') return args.every(Boolean);
  if (operator === '$add') return args.reduce((a, b) => a + b, 0);
  if (operator === '$multiply') return args.reduce((a, b) => a * b, 1);
  if (operator === '$gte') return args[0] >= args[1];
  if (operator === '$lte') return args[0] <= args[1];
  throw new Error(`Unsupported test expression: ${operator}`);
};
const matches = (doc, filter) => Object.entries(filter).every(([key, value]) => {
  if (key === '$and') return value.every((item) => matches(doc, item));
  if (key === '$or') return value.some((item) => matches(doc, item));
  if (key === '$expr') return evaluate(value, doc);
  if (value && typeof value === 'object' && ('$gte' in value || '$gt' in value || '$lt' in value)) {
    return (!('$gte' in value) || doc[key] >= value.$gte) && (!('$gt' in value) || doc[key] > value.$gt) && (!('$lt' in value) || doc[key] < value.$lt);
  }
  return equal(doc[key], value);
});
const query = (read) => ({
  session() { return this; },
  populate() { return this; },
  select() { return this; },
  sort() { return this; },
  skip() { return this; },
  limit() { return this; },
  lean() { const value = read(); return Promise.resolve(Array.isArray(value) ? value.map((doc) => doc.toObject()) : value?.toObject() || null); },
  then(resolve, reject) { return Promise.resolve().then(read).then(resolve, reject); },
});
const saved = (Model) => [...tables.get(Model).values()];
const seed = (Model, values) => {
  const doc = new Model({ createdBy: userId, ...values });
  tables.get(Model).set(String(doc._id), doc.toObject());
  return doc;
};
const accountBalance = (account) => tables.get(SavingsAccount).get(String(account._id)).balance;
const payload = (account, overrides = {}) => ({
  account: account.publicId,
  type: 'deposit',
  amount: 10000,
  date: '2026-12-01',
  ...overrides,
});

beforeEach(() => {
  tables = new Map([SavingsAccount, SavingsGoal, SavingsEntry, Expense, Income, Budget, Loan].map((Model) => [Model, new Map()]));
  sequence = 0;
  failExpenseSave = false;
  mock.method(Sequence, 'findOneAndUpdate', async () => ({ value: ++sequence }));
  mock.method(Category, 'exists', async () => false);
  mock.method(mongoose.connection, 'transaction', async (callback) => {
    const snapshot = new Map([...tables].map(([Model, rows]) => [Model, new Map(rows)]));
    try { return await callback({ testSession: true }); }
    catch (error) { tables = snapshot; throw error; }
  });
  for (const Model of tables.keys()) {
    mock.method(Model, 'countDocuments', async (filter) => saved(Model).filter((doc) => matches(doc, filter)).length);
    mock.method(Model, 'find', (filter) => query(() => saved(Model).filter((doc) => matches(doc, filter)).map((doc) => Model.hydrate(doc))));
    mock.method(Model, 'aggregate', async (pipeline) => {
      const rows = saved(Model).filter((doc) => matches(doc, pipeline[0].$match));
      const group = pipeline.find((stage) => stage.$group).$group;
      const resolve = (expr, doc) => {
        if (expr === null || typeof expr === 'number') return expr;
        if (typeof expr === 'string') return doc[expr.slice(1)];
        if ('$year' in expr) return new Date(resolve(expr.$year, doc)).getUTCFullYear();
        if ('$month' in expr) return new Date(resolve(expr.$month, doc)).getUTCMonth() + 1;
        return Object.fromEntries(Object.entries(expr).map(([key, value]) => [key, resolve(value, doc)]));
      };
      const groups = new Map();
      for (const doc of rows) {
        const id = resolve(group._id, doc);
        const key = JSON.stringify(id);
        if (!groups.has(key)) groups.set(key, { _id: id });
        const result = groups.get(key);
        for (const [field, expr] of Object.entries(group)) {
          if (field !== '_id') result[field] = (result[field] || 0) + resolve(expr.$sum, doc);
        }
      }
      return [...groups.values()];
    });
    mock.method(Model, 'findOne', (filter) => query(() => {
      const row = saved(Model).find((doc) => matches(doc, filter));
      return row ? Model.hydrate(row) : null;
    }));
    mock.method(Model.prototype, 'save', async function (options) {
      assert.equal(options?.session?.testSession, true, 'every financial write uses the transaction');
      if (Model === Expense && failExpenseSave) throw new Error('Expense write failed');
      await this.validate();
      tables.get(Model).set(String(this._id), this.toObject());
      return this;
    });
    mock.method(Model, 'deleteOne', async (filter, options) => {
      assert.equal(options?.session?.testSession, true);
      const row = saved(Model).find((doc) => matches(doc, filter));
      if (row) tables.get(Model).delete(String(row._id));
      return { deletedCount: row ? 1 : 0 };
    });
    mock.method(Model.prototype, 'deleteOne', async function (options) {
      assert.equal(options?.session?.testSession, true);
      tables.get(Model).delete(String(this._id));
    });
  }
});
afterEach(() => mock.restoreAll());

test('saving, spending, and returning money keep available balance consistent', () => {
  const cashflow = summarizeSavings([{ _id: 'deposit', total: 10000 }]);
  assert.equal(calculateAvailableMoney(50000, 0, cashflow), 40000);
  const spent = summarizeSavings([{ _id: 'deposit', total: 10000 }, { _id: 'spend', total: 3000 }]);
  assert.equal(spent.netSavings, 7000);
  assert.equal(calculateAvailableMoney(50000, 3000, spent), 40000);
  const returned = summarizeSavings([{ _id: 'deposit', total: 10000 }, { _id: 'spend', total: 3000 }, { _id: 'withdrawal', total: 2000 }]);
  assert.equal(returned.netSavings, 5000);
  assert.equal(calculateAvailableMoney(50000, 3000, returned), 42000);
  assert.equal(calculateAvailableMoney(50000, 23000, returned), 22000);
});

test('deposit and transfer back change savings without creating expenses', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 0 });
  await savingsEntryService.create(userId, payload(account));
  assert.equal(accountBalance(account), 10000);
  await savingsEntryService.create(userId, payload(account, { type: 'withdrawal', amount: 2000 }));
  assert.equal(accountBalance(account), 8000);
  assert.equal(saved(Expense).length, 0);
});

test('spending creates one linked categorized expense; edits and deletion stay synchronized', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  const goal = seed(SavingsGoal, { name: 'Travel', publicId: 'SGO0001', account: account._id, targetAmount: 20000, currentAmount: 10000 });
  const entry = await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000, goal: goal.publicId, category: 'Travel', reason: 'Train ticket' }));
  assert.equal(accountBalance(account), 7000);
  assert.equal(saved(SavingsGoal)[0].currentAmount, 7000);
  assert.equal(saved(Expense).length, 1);
  assert.equal(saved(Expense)[0].category, 'Travel');
  assert.equal(saved(Expense)[0].title, 'Train ticket');
  assert.equal(String(saved(Expense)[0].savingsEntry), String(entry._id));
  await savingsEntryService.update(userId, entry.publicId, { amount: 2000, date: '2026-11-20', category: 'Food', reason: 'Dinner' });
  assert.equal(accountBalance(account), 8000);
  assert.equal(saved(Expense).length, 1);
  assert.equal(saved(Expense)[0].amount, 2000);
  assert.equal(saved(Expense)[0].month, 11);
  assert.equal(saved(Expense)[0].title, 'Dinner');
  assert.equal(saved(Expense)[0].category, 'Food');
  await savingsEntryService.remove(userId, entry.publicId);
  assert.equal(accountBalance(account), 10000);
  assert.equal(saved(SavingsGoal)[0].currentAmount, 10000);
  assert.equal(saved(Expense).length, 0);
  assert.equal(saved(SavingsEntry).length, 0);
});

test('changing spending into a transfer removes the expense, and changing back recreates it', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  const entry = await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000 }));
  await savingsEntryService.update(userId, entry.publicId, { type: 'withdrawal' });
  assert.equal(accountBalance(account), 7000);
  assert.equal(saved(Expense).length, 0);
  await savingsEntryService.update(userId, entry.publicId, { type: 'spend' });
  assert.equal(accountBalance(account), 7000);
  assert.equal(saved(Expense).length, 1);
});

test('editing a deposit after some savings were spent applies only the net difference', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 0 });
  const deposit = await savingsEntryService.create(userId, payload(account));
  await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000 }));
  await savingsEntryService.update(userId, deposit.publicId, { note: 'Updated note' });
  assert.equal(accountBalance(account), 7000);
  await savingsEntryService.update(userId, deposit.publicId, { amount: 9000 });
  assert.equal(accountBalance(account), 6000);
  await assert.rejects(savingsEntryService.remove(userId, deposit.publicId), /available account balance/);
  assert.equal(accountBalance(account), 6000);
});

test('insufficient goal funds leave the account and expense history untouched', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  const goal = seed(SavingsGoal, { name: 'Travel', publicId: 'SGO0001', account: account._id, targetAmount: 20000, currentAmount: 1000 });
  await assert.rejects(savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000, goal: goal.publicId })), /saved for this goal/);
  assert.equal(accountBalance(account), 10000);
  assert.equal(saved(Expense).length, 0);
  assert.equal(saved(SavingsEntry).length, 0);
});

test('expense write failure rolls back the savings balance and entry', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  failExpenseSave = true;
  await assert.rejects(savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000 })), /Expense write failed/);
  assert.equal(accountBalance(account), 10000);
  assert.equal(saved(SavingsEntry).length, 0);
  assert.equal(saved(Expense).length, 0);
});

test('linked expenses cannot be edited or deleted independently', async () => {
  const expense = seed(Expense, { publicId: 'EXP0001', title: 'Train', amount: 100, category: 'Travel', savingsEntry: new mongoose.Types.ObjectId() });
  await assert.rejects(expenseService.update(userId, expense.publicId, { amount: 200 }), /Savings page/);
  await assert.rejects(expenseService.remove(userId, expense.publicId), /Savings page/);
  assert.equal(saved(Expense)[0].amount, 100);
});

test('another user cannot spend from an account they do not own', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  await assert.rejects(savingsEntryService.create(otherUserId, payload(account, { type: 'spend', amount: 3000 })), /account not found/);
  assert.equal(accountBalance(account), 10000);
});

test('invalid categories roll back all financial changes', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  await assert.rejects(savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000, category: 'Unknown category' })), /not a valid expense category/);
  assert.equal(accountBalance(account), 10000);
  assert.equal(saved(SavingsEntry).length, 0);
  assert.equal(saved(Expense).length, 0);
});

test('failed spending edit preserves the original account balance, entry, and expense', async () => {
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 10000 });
  const entry = await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000 }));
  failExpenseSave = true;
  await assert.rejects(savingsEntryService.update(userId, entry.publicId, { amount: 2000 }), /Expense write failed/);
  assert.equal(accountBalance(account), 7000);
  assert.equal(saved(SavingsEntry)[0].amount, 3000);
  assert.equal(saved(Expense)[0].amount, 3000);
});

test('summary counts savings spending as an expense without returning it to available income', async () => {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth(), 1, 12).toISOString();
  seed(Income, { title: 'Salary', amount: 50000, category: 'Salary', month: now.getMonth() + 1, year: now.getFullYear() });
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 0 });
  await savingsEntryService.create(userId, payload(account, { date }));
  await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000, date }));
  let summary = await getSavingsSummary(userId);
  assert.equal(summary.totalSavings, 7000);
  assert.equal(summary.thisMonthSavings, 7000);
  assert.equal(summary.monthlyAnalysis.income, 40000);
  assert.equal(summary.monthlyAnalysis.expenses, 3000);
  assert.equal(summary.monthlyAnalysis.availableMoney, 40000);
  assert.equal(summary.monthlyTrend.at(-1).amountSaved, 7000);
  assert.equal(summary.monthlyTrend.at(-1).income, 40000);
  await savingsEntryService.create(userId, payload(account, { type: 'withdrawal', amount: 2000, date }));
  summary = await getSavingsSummary(userId);
  assert.equal(summary.totalSavings, 5000);
  assert.equal(summary.monthlyAnalysis.income, 42000);
  assert.equal(summary.monthlyAnalysis.availableMoney, 42000);
  assert.equal(summary.monthlyAnalysis.expenses, 3000);
});

test('income, dashboard, and reports agree on money available after saving and spending', async () => {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const date = new Date(year, month - 1, 1, 12).toISOString();
  seed(Income, { title: 'Salary', amount: 50000, category: 'Salary', month, year });
  const account = seed(SavingsAccount, { name: 'Bank', publicId: 'SAC0001', balance: 0 });
  await savingsEntryService.create(userId, payload(account, { date }));
  await savingsEntryService.create(userId, payload(account, { type: 'spend', amount: 3000, date }));
  seed(Expense, { title: 'Rent', amount: 20000, category: 'Rent', date: new Date(date), month, year });
  seed(Loan, { person: 'Alex', type: 'loan', amount: 5000, date, repayments: [{ amount: 2000, date }] });
  seed(Loan, { person: 'Sara', type: 'borrow', amount: 3000, date, repayments: [{ amount: 500, date }] });
  seed(Loan, { createdBy: otherUserId, person: 'Other owner', type: 'borrow', amount: 99999, date });
  const income = await incomeService.getAll(userId, { month, year });
  assert.equal(income.meta.monthlySummary.grossIncome, 50000);
  assert.equal(income.meta.monthlySummary.incomeAfterSavings, 40000);
  assert.equal(income.meta.monthlySummary.availableMoney, 19500);
  const dashboard = await dashboardService.getDashboardSummary(userId);
  assert.equal(dashboard.totalIncome, 50000);
  assert.equal(dashboard.incomeAfterSavings, 40000);
  assert.equal(dashboard.totalBalance, 19500);
  assert.equal(dashboard.loanCashflow, -500);
  assert.equal(dashboard.totalExpense, 23000);
  assert.equal(dashboard.totalSavings, 7000);
  assert.equal(dashboard.currentMonthAvailableMoney, 19500);
  const reports = await reportsService.getSummary(userId, { preset: 'month' });
  assert.equal(reports.totalIncome, 50000);
  assert.equal(reports.incomeAfterSavings, 40000);
  assert.equal(reports.availableMoney, 19500);
  assert.equal(reports.totalExpense, 23000);
  const savings = await getSavingsSummary(userId);
  assert.equal(savings.monthlyAnalysis.availableMoney, 19500);
  assert.equal(savings.monthlyTrend.at(-1).availableMoney, 19500);
  assert.equal(savings.totalSavings, 7000);
});

test('repaying a prior-month loan or borrowing changes this month without repeating the principal', async () => {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const prior = new Date(year, month - 2, 1, 12);
  const date = new Date(year, month - 1, 1, 12);
  seed(Income, { title: 'Salary', amount: 10000, category: 'Salary', month, year });
  seed(Loan, { person: 'Alex', type: 'loan', amount: 2000, date: prior, repayments: [{ amount: 2000, date }] });
  seed(Loan, { person: 'Sara', type: 'borrow', amount: 500, date: prior, repayments: [{ amount: 500, date }] });
  const dashboard = await dashboardService.getDashboardSummary(userId);
  assert.equal(dashboard.totalBalance, 10000);
  assert.equal(dashboard.currentMonthAvailableMoney, 11500);
  const income = await incomeService.getAll(userId, { month, year });
  assert.equal(income.meta.monthlySummary.availableMoney, 11500);
  const reports = await reportsService.getSummary(userId, { preset: 'month' });
  assert.equal(reports.availableMoney, 11500);
  const savings = await getSavingsSummary(userId);
  assert.equal(savings.monthlyAnalysis.availableMoney, 11500);
  assert.equal(savings.monthlyTrend.at(-1).availableMoney, 11500);
  assert.equal(savings.monthlyTrend.at(-2).availableMoney, -1500);
});


test('report filters exclude the following month and keep summary and trend totals in agreement', async () => {
  seed(Income, { title: 'November pay', amount: 1000, category: 'Salary', month: 11, year: 2026 });
  seed(Income, { title: 'November side work', amount: 200, category: 'Freelancing', month: 11, year: 2026 });
  seed(Income, { title: 'December pay', amount: 9000, category: 'Salary', month: 12, year: 2026 });
  seed(Income, { createdBy: otherUserId, title: 'Private income', amount: 8000, category: 'Salary', month: 11, year: 2026 });
  seed(Expense, { title: 'Dinner', amount: 150, category: 'Food', date: new Date('2026-11-30T23:59:59.999Z') });
  seed(Expense, { title: 'Bus', amount: 50, category: 'Transport', date: new Date('2026-11-15T00:00:00Z') });
  seed(Expense, { title: 'December dinner', amount: 400, category: 'Food', date: new Date('2026-12-01T00:00:00Z') });
  seed(Expense, { createdBy: otherUserId, title: 'Private expense', amount: 500, category: 'Food', date: new Date('2026-11-15T00:00:00Z') });
  const options = { preset: 'custom', startDate: '2026-11-01', endDate: '2026-11-30', incomeCategory: 'Salary', expenseCategory: 'Food' };
  const summary = await reportsService.getSummary(userId, options);
  const monthly = await reportsService.getMonthlyBreakdown(userId, options);
  assert.equal(summary.totalIncome, 1000);
  assert.equal(summary.totalExpense, 150);
  assert.equal(summary.transactionCount, 2);
  assert.equal(summary.averageExpense, 150);
  assert.equal(summary.retainedIncomeRate, 85);
  assert.equal(monthly.length, 1);
  assert.equal(monthly[0].month, 11);
  assert.equal(monthly[0].income, summary.totalIncome);
  assert.equal(monthly[0].expense, summary.totalExpense);
  assert.equal(monthly[0].savings, summary.savings);
});

test('reports include empty months and return zero-safe statistics', async () => {
  seed(Expense, { title: 'Food', amount: 90, category: 'Food', date: new Date('2026-10-10T00:00:00Z') });
  const options = { preset: 'custom', startDate: '2026-10-01', endDate: '2026-12-31' };
  const monthly = await reportsService.getMonthlyBreakdown(userId, options);
  const summary = await reportsService.getSummary(userId, options);
  assert.deepEqual(monthly.map((row) => row.expense), [90, 0, 0]);
  assert.equal(summary.averageMonthlyExpense, 30);
  assert.equal(summary.retainedIncomeRate, null);
  assert.equal(summary.incomeCount, 0);
  assert.equal(summary.expenseCount, 1);
  const empty = await reportsService.getSummary(userId, { ...options, expenseCategory: 'Transport' });
  assert.equal(empty.averageExpense, 0);
  assert.equal(empty.transactionCount, 0);
  assert.equal(empty.highestExpenseCategory, null);
});

test('invalid and oversized analytics ranges are rejected before querying', async () => {
  await assert.rejects(reportsService.getSummary(userId, { preset: 'custom', startDate: '2026-12-01', endDate: '2026-11-01' }), { statusCode: 400 });
  await assert.rejects(reportsService.getSummary(userId, { preset: 'custom', startDate: 'invalid', endDate: '2026-11-01' }), { statusCode: 400 });
  await assert.rejects(reportsService.getMonthlyBreakdown(userId, { preset: 'custom', startDate: '2020-01-01', endDate: '2026-12-31' }), { statusCode: 400 });
});


test('dashboard and report aggregates exclude ownerless and other-user records', async () => {
  const now = new Date();
  const month = now.getMonth() + 1;
  const year = now.getFullYear();
  const date = new Date(year, month - 1, 15, 12);
  for (const [createdBy, income, expense] of [[userId, 1000, 100], [null, 9000, 4000], [otherUserId, 8000, 3000]]) {
    seed(Income, { createdBy, title: 'Pay', amount: income, category: 'Salary', month, year });
    seed(Expense, { createdBy, title: 'Food', amount: expense, category: 'Food', date });
  }
  const dashboard = await dashboardService.getDashboardSummary(userId);
  const reports = await reportsService.getSummary(userId, { preset: 'month' });
  assert.equal(dashboard.totalIncome, 1000);
  assert.equal(dashboard.totalExpense, 100);
  assert.equal(dashboard.currentMonthIncome, 1000);
  assert.equal(reports.totalIncome, 1000);
  assert.equal(reports.totalExpense, 100);
  assert.equal(reports.transactionCount, 2);
});


test('budget spending uses one aggregate across months, categories and overall budgets', async () => {
  seed(Budget, { category: null, amount: 1000, month: 12, year: 2026 });
  seed(Budget, { category: 'Food', amount: 150, month: 12, year: 2026 });
  seed(Budget, { category: 'Transport', amount: 100, month: 12, year: 2026 });
  seed(Budget, { category: null, amount: 500, month: 11, year: 2026 });
  seed(Expense, { title: 'December food', category: 'Food', amount: 200, date: '2026-12-01' });
  seed(Expense, { title: 'December transport', category: 'Transport', amount: 50, date: '2026-12-31T23:59:59.999Z' });
  seed(Expense, { title: 'November food', category: 'Food', amount: 75, date: '2026-11-01' });
  seed(Expense, { title: 'Next month', category: 'Food', amount: 999, date: '2027-01-01' });
  seed(Expense, { title: 'Private', category: 'Food', amount: 999, date: '2026-12-01', createdBy: otherUserId });
  const budgets = await budgetService.getAll(userId, {});
  assert.equal(Expense.aggregate.mock.callCount(), 1);
  assert.equal(Budget.find.mock.callCount(), 1);
  const overall = budgets.find((b) => b.month === 12 && b.category === null);
  assert.equal(overall.spent, 250);
  assert.equal(overall.remaining, 750);
  assert.equal(budgets.find((b) => b.month === 11).spent, 75);
  const food = budgets.find((b) => b.category === 'Food');
  assert.equal(food.spent, 200);
  assert.equal(food.progress, 100);
  assert.equal(food.isExceeded, true);
});

test('indexed report ranges include boundary months and intermediate years', async () => {
  for (const [year, month, amount] of [[2025, 11, 999], [2025, 12, 100], [2026, 2, 200], [2027, 1, 300], [2027, 2, 999]]) {
    seed(Income, { title: 'Monthly salary', category: 'Salary', amount, year, month });
  }
  seed(Income, { title: 'Private', category: 'Salary', amount: 999, year: 2026, month: 2, createdBy: otherUserId });
  const report = await reportsService.getSummary(userId, { preset: 'custom', startDate: '2025-12-15', endDate: '2027-01-15' });
  assert.equal(report.totalIncome, 600);
  assert.equal(report.incomeCount, 3);
  assert.equal(report.expenseCount, 0);
  assert.equal(Income.aggregate.mock.callCount(), 1);
  assert.equal(Income.countDocuments.mock.callCount(), 0);
  assert.equal(Expense.countDocuments.mock.callCount(), 0);
});

test('savings cards reuse the trend without extra totals queries', async () => {
  const date = new Date();
  seed(SavingsAccount, { name: 'Reserve', balance: 125 });
  seed(Income, { title: 'Salary', category: 'Salary', amount: 1000, month: date.getUTCMonth() + 1, year: date.getUTCFullYear() });
  seed(SavingsEntry, { account: new mongoose.Types.ObjectId(), type: 'deposit', amount: 150, date });
  seed(SavingsEntry, { account: new mongoose.Types.ObjectId(), type: 'withdrawal', amount: 25, date });
  const result = await getSavingsSummary(userId);
  assert.equal(result.totalSavings, 125);
  assert.equal(result.thisMonthSavings, 125);
  assert.equal(result.monthlyAnalysis.grossIncome, 1000);
  assert.equal(result.monthlyAnalysis.income, 875);
  assert.equal(result.monthlyTrend.at(-1).amountSaved, result.thisMonthSavings);
  assert.equal(SavingsAccount.aggregate.mock.callCount(), 0);
  assert.equal(SavingsEntry.aggregate.mock.callCount(), 1);
  assert.equal(Income.aggregate.mock.callCount(), 1);
  assert.equal(Expense.aggregate.mock.callCount(), 1);
  assert.equal(Loan.find.mock.callCount(), 1);
});


test('home reuses current-month trend, savings totals and loan records', async () => {
  const date = new Date();
  seed(Income, { title: 'Salary', category: 'Salary', amount: 1000, month: date.getUTCMonth() + 1, year: date.getUTCFullYear() });
  seed(Expense, { title: 'Lunch', category: 'Food', amount: 100, date });
  seed(Budget, { category: null, amount: 500, month: date.getUTCMonth() + 1, year: date.getUTCFullYear() });
  const home = await dashboardService.getDashboardSummary(userId);
  assert.equal(home.currentMonthIncome, 1000);
  assert.equal(home.currentMonthExpense, 100);
  assert.equal(home.currentMonthAvailableMoney, 900);
  assert.equal(home.budgetRemaining.spent, 100);
  assert.equal(home.budgetRemaining.remaining, 400);
  assert.equal(Income.aggregate.mock.callCount(), 2, 'all-time and trend only');
  assert.equal(SavingsEntry.aggregate.mock.callCount(), 2, 'all-time and monthly only');
  assert.equal(Loan.find.mock.callCount(), 1, 'one read for all-time and monthly cash flow');
});
