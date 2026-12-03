import { pickFields } from '../../helper/utils/inputSecurity.js';
import mongoose from 'mongoose';
import { SavingsAccount } from './savingsAccount.model.js';
import { SavingsGoal } from '../savingsGoal/savingsGoal.model.js';
import { SavingsEntry } from '../savingsEntry/savingsEntry.model.js';
import { ApiError } from '../../errors/ApiError.js';
import { buildDocumentIdentityFilter, buildPublicId } from '../../helper/utils/publicId.js';

export const asObjectId = (value) => {
  if (mongoose.Types.ObjectId.isValid(value)) {
    return new mongoose.Types.ObjectId(value);
  }

  return value;
};

export const buildOwnerScope = (userId) => ({ createdBy: asObjectId(userId) });

export const findSavingsAccount = async (userId, id, session = null) => {
  const query = SavingsAccount.findOne({
    $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)],
  });
  if (session) query.session(session);
  const account = await query;
  if (!account) throw new ApiError(404, 'Savings account not found');
  return account;
};

const getAll = async (userId) => {
  return SavingsAccount.find(buildOwnerScope(userId)).sort({ createdAt: -1 });
};

const getById = async (userId, id) => findSavingsAccount(userId, id);

const create = async (userId, payload) => {
  try {
    return await SavingsAccount.create({
      ...pickFields(payload, ['name', 'balance', 'color', 'icon', 'description']),
      publicId: await buildPublicId('savingsAccount', 'SAC'),
      createdBy: userId,
    });
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(409, 'A savings account with this name already exists');
    }
    throw error;
  }
};

const update = async (userId, id, payload) => {
  try {
    const account = await SavingsAccount.findOneAndUpdate(
      { $and: [buildOwnerScope(userId), buildDocumentIdentityFilter(id)] },
      pickFields(payload, ['name', 'balance', 'color', 'icon', 'description']),
      { returnDocument: 'after', runValidators: true }
    );
    if (!account) throw new ApiError(404, 'Savings account not found');
    return account;
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(409, 'A savings account with this name already exists');
    }
    throw error;
  }
};

const remove = async (userId, id) => {
  const account = await findSavingsAccount(userId, id);
  const linkedGoals = await SavingsGoal.countDocuments({
    account: account._id,
    createdBy: asObjectId(userId),
    status: { $ne: 'archived' },
  });
  const entries = await SavingsEntry.countDocuments({ account: account._id, createdBy: asObjectId(userId) });

  if (linkedGoals > 0 || entries > 0) {
    throw new ApiError(409, 'This account has linked goals or activity and cannot be deleted');
  }

  await account.deleteOne();
  return account;
};

export const savingsAccountService = { getAll, getById, create, update, remove };
