import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { sendResponse } from '../../helper/utils/sendResponse.js';
import { savingsGoalService } from './savingsGoal.service.js';

export const getAllSavingsGoals = asyncHandler(async (req, res) => {
  const goals = await savingsGoalService.getAll(req.user.id, req.query);
  sendResponse(res, 200, 'Savings goals fetched successfully', goals);
});

export const getSavingsGoalById = asyncHandler(async (req, res) => {
  const goal = await savingsGoalService.getById(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings goal fetched successfully', goal);
});

export const createSavingsGoal = asyncHandler(async (req, res) => {
  const goal = await savingsGoalService.create(req.user.id, req.body);
  sendResponse(res, 201, 'Savings goal created successfully', goal);
});

export const updateSavingsGoal = asyncHandler(async (req, res) => {
  const goal = await savingsGoalService.update(req.user.id, req.params.id, req.body);
  sendResponse(res, 200, 'Savings goal updated successfully', goal);
});

export const markSavingsGoalCompleted = asyncHandler(async (req, res) => {
  const goal = await savingsGoalService.markCompleted(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings goal marked completed', goal);
});

export const archiveSavingsGoal = asyncHandler(async (req, res) => {
  const goal = await savingsGoalService.archive(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings goal archived', goal);
});

export const deleteSavingsGoal = asyncHandler(async (req, res) => {
  await savingsGoalService.remove(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings goal deleted successfully');
});
