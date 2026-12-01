import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { sendResponse } from '../../helper/utils/sendResponse.js';
import { savingsAccountService } from './savingsAccount.service.js';

export const getAllSavingsAccounts = asyncHandler(async (req, res) => {
  const accounts = await savingsAccountService.getAll(req.user.id);
  sendResponse(res, 200, 'Savings accounts fetched successfully', accounts);
});

export const getSavingsAccountById = asyncHandler(async (req, res) => {
  const account = await savingsAccountService.getById(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings account fetched successfully', account);
});

export const createSavingsAccount = asyncHandler(async (req, res) => {
  const account = await savingsAccountService.create(req.user.id, req.body);
  sendResponse(res, 201, 'Savings account created successfully', account);
});

export const updateSavingsAccount = asyncHandler(async (req, res) => {
  const account = await savingsAccountService.update(req.user.id, req.params.id, req.body);
  sendResponse(res, 200, 'Savings account updated successfully', account);
});

export const deleteSavingsAccount = asyncHandler(async (req, res) => {
  await savingsAccountService.remove(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings account deleted successfully');
});
