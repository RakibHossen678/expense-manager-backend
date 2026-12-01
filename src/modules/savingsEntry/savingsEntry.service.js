import { SavingsEntry } from './savingsEntry.model.js';
import mongoose from 'mongoose';
import { Expense } from '../expense/expense.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';
import { buildOwnerScope, findSavingsAccount } from '../savingsAccount/savingsAccount.service.js';
import { findSavingsGoal } from '../savingsGoal/savingsGoal.service.js';

const signedAmount = (entry) => (entry.type === 'deposit' ? entry.amount : -entry.amount);

const applyEntryChanges = async (userId, changes, session) => {
  const accounts = new Map();
  const goals = new Map();
  for (const { payload, multiplier } of changes) {
    const accountId = String(payload.account);
    if (!accounts.has(accountId)) {
      accounts.set(accountId, { doc: await findSavingsAccount(userId, payload.account, session), delta: 0 });
    }
    const delta = signedAmount(payload) * multiplier;
    const account = accounts.get(accountId).doc;
    accounts.get(accountId).delta += delta;
    if (payload.goal) {
      const goalId = String(payload.goal);
      if (!goals.has(goalId)) {
        goals.set(goalId, { doc: await findSavingsGoal(userId, payload.goal, session), delta: 0 });
      }
      const goal = goals.get(goalId).doc;
      if (goal.account && String(goal.account._id || goal.account) !== String(account._id)) {
        throw new ApiError(400, 'Selected goal is linked to a different savings account');
      }
      goals.get(goalId).delta += delta;
    }
  }
  for (const { doc: account, delta } of accounts.values()) {
    if (account.balance + delta < 0) {
      throw new ApiError(400, 'Cannot withdraw more than the available account balance');
    }
  }
  for (const { doc: goal, delta } of goals.values()) {
    if (goal.currentAmount + delta < 0) {
      throw new ApiError(400, 'Cannot withdraw more than the amount saved for this goal');
    }
  }
  for (const { doc: account, delta } of accounts.values()) {
    account.balance += delta;
    await account.save({ session });
  }
  for (const { doc: goal, delta } of goals.values()) {
    goal.currentAmount += delta;
    if (goal.currentAmount >= goal.targetAmount && goal.status === 'active') {
      goal.status = 'completed';
      goal.completedAt = new Date();
    }
    if (goal.currentAmount < goal.targetAmount && goal.status === 'completed') {
      goal.status = 'active';
      goal.completedAt = null;
    }
    await goal.save({ session });
  }

};

const normalizePayload = async (userId, payload, session) => {
  const account = await findSavingsAccount(userId, payload.account, session);
  const normalized = {
    amount: Number(payload.amount),
    type: payload.type,
    category: payload.category || 'Others',
    reason: payload.reason || '',
    note: payload.note || '',
    account: account._id,
    goal: null,
    date: new Date(payload.date),
  };

  if (payload.goal) {
    const goal = await findSavingsGoal(userId, payload.goal, session);
    if (goal.account && String(goal.account._id || goal.account) !== String(account._id)) {
      throw new ApiError(400, 'Selected goal is linked to a different savings account');
    }
    normalized.goal = goal._id;
  }

  return normalized;
};

const syncExpense = async (userId, entry, session, expensePublicId) => {
  const filter = { savingsEntry: entry._id, createdBy: userId };
  if (entry.type !== 'spend') {
    await Expense.deleteOne(filter, { session });
    return;
  }
  const existing = await Expense.findOne(filter).session(session);
  const expense = existing || new Expense({
    savingsEntry: entry._id,
    publicId: expensePublicId,
    createdBy: userId,
  });
  Object.assign(expense, {
    title: (entry.reason || 'Spent from savings').slice(0, 100),
    amount: entry.amount,
    category: entry.category || 'Others',
    savingsAccount: entry.account,
    date: entry.date,
    month: entry.date.getMonth() + 1,
    year: entry.date.getFullYear(),
    notes: entry.note,
  });
  await expense.save({ session });
};

const getAll = async (userId, query = {}) => {
  const filter = buildOwnerScope(userId);
  if (query.type) filter.type = query.type;
  const limit = Number(query.limit) || 50;
  return SavingsEntry.find(filter)
    .populate('account')
    .populate('goal')
    .sort({ date: -1, createdAt: -1 })
    .limit(limit);
};

const getById = async (userId, id) => {
  const entry = await SavingsEntry.findOne({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  }).populate('account').populate('goal');
  if (!entry) throw new ApiError(404, 'Savings entry not found');
  return entry;
};

const create = async (userId, payload) => {
  const publicId = await buildPublicId('savingsEntry', 'SEN');
  const expensePublicId = payload.type === 'spend' ? await buildPublicId('expense', 'EXP') : null;
  await mongoose.connection.transaction(async (session) => {
    const normalized = await normalizePayload(userId, payload, session);
    const entry = new SavingsEntry({ ...normalized, publicId, createdBy: userId });
    await entry.validate();
    await applyEntryChanges(userId, [{ payload: normalized, multiplier: 1 }], session);
    await entry.save({ session });
    await syncExpense(userId, entry, session, expensePublicId);
  });
  return getById(userId, publicId);
};

const update = async (userId, id, payload) => {
  const expensePublicId = await buildPublicId('expense', 'EXP');
  await mongoose.connection.transaction(async (session) => {
    const current = await SavingsEntry.findOne({
      $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
    }).session(session);
    if (!current) throw new ApiError(404, 'Savings entry not found');
    const normalized = await normalizePayload(userId, { ...current.toObject(), ...payload }, session);
    await applyEntryChanges(userId, [
      { payload: current, multiplier: -1 },
      { payload: normalized, multiplier: 1 },
    ], session);
    Object.assign(current, normalized);
    await current.save({ session });
    await syncExpense(userId, current, session, expensePublicId);
  });
  return getById(userId, id);
};

const remove = async (userId, id) => {
  return mongoose.connection.transaction(async (session) => {
    const entry = await SavingsEntry.findOne({
      $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
    }).session(session);
    if (!entry) throw new ApiError(404, 'Savings entry not found');
    await applyEntryChanges(userId, [{ payload: entry, multiplier: -1 }], session);
    await Expense.deleteOne({ savingsEntry: entry._id, createdBy: userId }, { session });
    await entry.deleteOne({ session });
    return entry;
  });
};

export const savingsEntryService = { getAll, getById, create, update, remove };
