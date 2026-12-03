import { pickFields } from '../../helper/utils/inputSecurity.js';
import { SavingsGoal } from './savingsGoal.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';
import { buildOwnerScope, findSavingsAccount } from '../savingsAccount/savingsAccount.service.js';

export const findSavingsGoal = async (userId, id, session = null) => {
  const query = SavingsGoal.findOne({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  }).populate('account');
  if (session) query.session(session);
  const goal = await query;
  if (!goal) throw new ApiError(404, 'Savings goal not found');
  return goal;
};

const enrichGoal = (goal, averageMonthlySavings = 0) => {
  const raw = typeof goal.toJSON === 'function' ? goal.toJSON() : goal;
  const progress = Math.min((raw.currentAmount / raw.targetAmount) * 100, 100);
  const remainingAmount = Math.max(raw.targetAmount - raw.currentAmount, 0);
  const estimatedMonths = averageMonthlySavings > 0 && remainingAmount > 0
    ? Math.ceil(remainingAmount / averageMonthlySavings)
    : null;
  const estimatedCompletionDate = estimatedMonths
    ? new Date(new Date().getFullYear(), new Date().getMonth() + estimatedMonths, 1).toISOString()
    : null;

  return {
    ...raw,
    progress,
    remainingAmount,
    estimatedMonths,
    estimatedCompletionDate,
  };
};

const getAll = async (userId, query = {}, averageMonthlySavings = 0) => {
  const filter = buildOwnerScope(userId);
  if (query.status && query.status !== 'all') filter.status = query.status;
  const goals = await SavingsGoal.find(filter).populate('account').sort({ status: 1, priority: -1, createdAt: -1 });
  return goals.map((goal) => enrichGoal(goal, averageMonthlySavings));
};

const getById = async (userId, id) => enrichGoal(await findSavingsGoal(userId, id));

const normalizePayload = async (userId, payload) => {
  const normalized = pickFields(payload, ['name', 'targetAmount', 'currentAmount', 'targetDate', 'priority', 'account', 'status', 'description']);
  if ('account' in normalized) {
    normalized.account = normalized.account ? (await findSavingsAccount(userId, normalized.account))._id : null;
  }
  if (normalized.targetDate === '') normalized.targetDate = null;
  if (normalized.currentAmount >= normalized.targetAmount && normalized.status !== 'archived') {
    normalized.status = 'completed';
    normalized.completedAt = new Date();
  }
  return normalized;
};

const create = async (userId, payload) => {
  const normalized = await normalizePayload(userId, payload);
  return SavingsGoal.create({
    ...normalized,
    publicId: await buildPublicId('savingsGoal', 'SGO'),
    createdBy: userId,
  });
};

const update = async (userId, id, payload) => {
  const current = await findSavingsGoal(userId, id);
  const normalized = await normalizePayload(userId, {
    ...pickFields(payload, ['name', 'targetAmount', 'currentAmount', 'targetDate', 'priority', 'account', 'status', 'description']),
    targetAmount: payload.targetAmount ?? current.targetAmount,
    currentAmount: payload.currentAmount ?? current.currentAmount,
  });

  const goal = await SavingsGoal.findOneAndUpdate(
    { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
    normalized,
    { returnDocument: 'after', runValidators: true }
  ).populate('account');
  if (!goal) throw new ApiError(404, 'Savings goal not found');
  return enrichGoal(goal);
};

const markCompleted = async (userId, id) => {
  const goal = await SavingsGoal.findOneAndUpdate(
    { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
    { status: 'completed', completedAt: new Date() },
    { returnDocument: 'after', runValidators: true }
  ).populate('account');
  if (!goal) throw new ApiError(404, 'Savings goal not found');
  return enrichGoal(goal);
};

const archive = async (userId, id) => {
  const goal = await SavingsGoal.findOneAndUpdate(
    { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
    { status: 'archived' },
    { returnDocument: 'after', runValidators: true }
  ).populate('account');
  if (!goal) throw new ApiError(404, 'Savings goal not found');
  return enrichGoal(goal);
};

const remove = async (userId, id) => {
  const goal = await SavingsGoal.findOneAndDelete({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  });
  if (!goal) throw new ApiError(404, 'Savings goal not found');
  return goal;
};

export const savingsGoalService = { getAll, getById, create, update, markCompleted, archive, remove, enrichGoal };
