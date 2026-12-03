import { pickFields } from '../../helper/utils/inputSecurity.js';
import mongoose from 'mongoose';
import { Budget } from './budget.model.js';
import { Expense } from '../expense/expense.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';

const asObjectId = (value) => {
  if (mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }

  return value;
};

const getMonthBounds = (month, year) => {
  const start = new Date(Date.UTC(year, month - 1, 1));
  const end = new Date(Date.UTC(year, month, 1));
  return { start, end };
};

const buildOwnerScope = (userId) => ({
  createdBy: asObjectId(userId),
});

/**
 * Sums expenses for a given month/year, optionally scoped to a category.
 * `category: null` means "all categories" (overall budget).
 */
const getSpentAmount = async (userId, month, year, category) => {
  const { start, end } = getMonthBounds(month, year);
  const match = { date: { $gte: start, $lt: end }, ...buildOwnerScope(userId) };
  if (category) match.category = category;

  const result = await Expense.aggregate([
    { $match: match },
    { $group: { _id: null, total: { $sum: '$amount' } } },
  ]);
  return result[0]?.total || 0;
};

/**
 * Enriches a raw budget document with actual spend, remaining amount,
 * progress percentage (for progress bars), and an exceeded flag (for the
 * spec's "budget exceeded warning").
 */
const budgetWithSpend = (budget, spent) => {
  const remaining = budget.amount - spent;
  const progress = Math.min((spent / budget.amount) * 100, 100);

  return {
    ...budget.toJSON(),
    spent,
    remaining,
    progress,
    isExceeded: spent > budget.amount,
  };
};

const enrichBudget = async (userId, budget) => budgetWithSpend(
  budget, await getSpentAmount(userId, budget.month, budget.year, budget.category),
);

const getAll = async (userId, query) => {
  const filter = buildOwnerScope(userId);
  if (query.month) filter.month = Number(query.month);
  if (query.year) filter.year = Number(query.year);

  const budgets = await Budget.find(filter).sort({ year: -1, month: -1, category: 1 });
  if (!budgets.length) return [];
  const months = new Map(budgets.map(({ month, year }) => [`${year}-${month}`, getMonthBounds(month, year)]));
  // One aggregate for every budget, including overall and category budgets.
  const rows = await Expense.aggregate([
    { $match: { ...buildOwnerScope(userId), $or: [...months.values()].map(({ start, end }) => ({ date: { $gte: start, $lt: end } })) } },
    { $group: { _id: { year: { $year: '$date' }, month: { $month: '$date' }, category: '$category' }, total: { $sum: '$amount' } } },
  ]);
  const totals = new Map();
  for (const row of rows) {
    const { year, month, category } = row._id;
    const key = JSON.stringify([year, month, category]);
    const overall = JSON.stringify([year, month, null]);
    totals.set(key, (totals.get(key) || 0) + row.total);
    if (key !== overall) totals.set(overall, (totals.get(overall) || 0) + row.total);
  }
  return budgets.map((budget) => budgetWithSpend(budget, totals.get(JSON.stringify([budget.year, budget.month, budget.category])) || 0));
};

const getById = async (userId, id) => {
  const budget = await Budget.findOne({ $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] });
  if (!budget) {
    throw new ApiError(404, 'Budget not found');
  }
  return enrichBudget(userId, budget);
};

const create = async (userId, payload) => {
  // Normalize an absent/empty category to null so the unique index
  // (category, month, year) correctly treats it as the "overall" budget.
  const normalized = {
    ...pickFields(payload, ['category', 'amount', 'month', 'year']),
    category: payload.category || null,
    publicId: await buildPublicId('budget', 'BUD'),
    createdBy: userId,
  };

  try {
    return await Budget.create(normalized);
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        409,
        normalized.category
          ? `A budget for "${normalized.category}" already exists for this month`
          : 'An overall budget already exists for this month'
      );
    }
    throw error;
  }
};

const update = async (userId, id, payload) => {
  const normalized = pickFields(payload, ['category', 'amount', 'month', 'year']);
  if ('category' in payload) normalized.category = payload.category || null;
  normalized.createdBy = userId;

  try {
    const budget = await Budget.findOneAndUpdate(
      { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
      normalized,
      {
        returnDocument: 'after',
        runValidators: true,
      }
    );
    if (!budget) {
      throw new ApiError(404, 'Budget not found');
    }
    return budget;
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(409, 'A budget already exists for this category and month');
    }
    throw error;
  }
};

const remove = async (userId, id) => {
  const budget = await Budget.findOneAndDelete({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  });
  if (!budget) {
    throw new ApiError(404, 'Budget not found');
  }
  return budget;
};

export const budgetService = { getAll, getById, create, update, remove };
