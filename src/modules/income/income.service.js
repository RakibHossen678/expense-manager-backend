import mongoose from 'mongoose';
import { pickFields, literalSearch } from '../../helper/utils/inputSecurity.js';
import { Income } from './income.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';
import { buildPagination, buildPaginationMeta } from '../../helper/utils/queryBuilder.js';
import { Expense } from '../expense/expense.model.js';
import { asObjectId } from '../savingsAccount/savingsAccount.service.js';
import { getSavingsCashflow, calculateAvailableMoney } from '../savingsEntry/savingsCashflow.js';
import { getLoanCashflow } from '../loan/loanCashflow.js';

const buildOwnerScope = (userId) => ({
  createdBy: userId,
});

const parseDateInput = (value) => {
  const parsed = new Date(`${value}T00:00:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const normalizeIncomePayload = (payload) => {
  const normalized = pickFields(payload, ['title', 'amount', 'category', 'month', 'year', 'date', 'description', 'notes']);

  if (normalized.month !== undefined && normalized.month !== null && normalized.month !== '') {
    normalized.month = Number(normalized.month);
  }

  if (normalized.year !== undefined && normalized.year !== null && normalized.year !== '') {
    normalized.year = Number(normalized.year);
  }

  if (normalized.date) {
    const date = new Date(normalized.date);
    if (!Number.isNaN(date.getTime())) {
      normalized.month = date.getMonth() + 1;
      normalized.year = date.getFullYear();
    }
  }

  delete normalized.date;

  return normalized;
};

const buildIncomeListFilter = (query) => {
  const { search, category, startDate, endDate, month, year, minAmount, maxAmount } = query;
  const andConditions = [];

  if (search) {
    const regex = literalSearch(search);
    andConditions.push({ $or: [{ title: regex }, { category: regex }, { notes: regex }] });
  }

  if (category) {
    andConditions.push({ category });
  }

  if (startDate || endDate) {
    const parsedDate = parseDateInput(startDate || endDate);
    if (parsedDate) {
      andConditions.push({
        month: parsedDate.getMonth() + 1,
        year: parsedDate.getFullYear(),
      });
    }
  }

  const hasMonth = month !== undefined && month !== null && month !== '';
  const hasYear = year !== undefined && year !== null && year !== '';
  if (hasMonth && hasYear) {
    const monthNumber = Number(month);
    const yearNumber = Number(year);
    if (Number.isInteger(monthNumber) && Number.isInteger(yearNumber)) {
      andConditions.push({
        $or: [
          { month: monthNumber, year: yearNumber },
          {
            date: mongoose.trusted({
              $gte: new Date(yearNumber, monthNumber - 1, 1),
              $lt: new Date(yearNumber, monthNumber, 1),
            }),
          },
        ],
      });
    }
  }

  if (minAmount || maxAmount) {
    const amountFilter = {};
    if (minAmount) amountFilter.$gte = Number(minAmount);
    if (maxAmount) amountFilter.$lte = Number(maxAmount);
    andConditions.push({ amount: mongoose.trusted(amountFilter) });
  }

  return andConditions.length ? { $and: andConditions } : {};
};

const buildUserFilter = (userId, query) => ({
  $and: [buildIncomeListFilter(query), buildOwnerScope(userId)],
});

const getMonthlyIncomeSummary = async (userId, query) => {
  const month = Number(query.month);
  const year = Number(query.year);
  if (month >= 1 && month <= 12 && Number.isInteger(year)) {
    const range = { start: new Date(year, month - 1, 1), end: new Date(year, month, 1) };
    const owner = { createdBy: asObjectId(userId) };
    const [incomeRows, expenseRows, cashflow, loanCashflow] = await Promise.all([
      Income.aggregate([{ $match: { ...owner, month, year } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
      Expense.aggregate([{ $match: { ...owner, date: { $gte: range.start, $lt: range.end } } }, { $group: { _id: null, total: { $sum: '$amount' } } }]),
      getSavingsCashflow(userId, range),
      getLoanCashflow(userId, range),
    ]);
    const income = incomeRows[0]?.total || 0;
    return {
      grossIncome: income,
      incomeAfterSavings: income - cashflow.deposits + cashflow.withdrawals,
      loanCashflow,
      availableMoney: calculateAvailableMoney(income, expenseRows[0]?.total || 0, cashflow, loanCashflow),
    };
  }
  return null;
};

const getAll = async (userId, query) => {
  const filter = buildUserFilter(userId, query);
  const { page, limit, skip } = buildPagination(query);

  const [items, totalCount, monthlySummary] = await Promise.all([
    Income.find(filter).sort({ year: -1, month: -1, createdAt: -1 }).skip(skip).limit(limit),
    Income.countDocuments(filter),
    getMonthlyIncomeSummary(userId, query),
  ]);

  const meta = buildPaginationMeta(totalCount, page, limit);
  if (monthlySummary) meta.monthlySummary = monthlySummary;
  return { items, meta };
};

const getById = async (userId, id) => {
  const income = await Income.findOne({ $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] });
  if (!income) {
    throw new ApiError(404, 'Income entry not found');
  }
  return income;
};

const create = async (userId, payload) => {
  return Income.create({
    ...normalizeIncomePayload(payload),
    publicId: await buildPublicId('income', 'INC'),
    createdBy: userId,
  });
};

const update = async (userId, id, payload) => {
  const safePayload = normalizeIncomePayload(payload);
  safePayload.createdBy = userId;
  delete safePayload.publicId;

  const income = await Income.findOneAndUpdate(
    { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
    safePayload,
    {
      returnDocument: 'after',
      runValidators: true,
    }
  );
  if (!income) {
    throw new ApiError(404, 'Income entry not found');
  }
  return income;
};

const remove = async (userId, id) => {
  const income = await Income.findOneAndDelete({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  });
  if (!income) {
    throw new ApiError(404, 'Income entry not found');
  }
  return income;
};

export const incomeService = { getAll, getById, create, update, remove };
