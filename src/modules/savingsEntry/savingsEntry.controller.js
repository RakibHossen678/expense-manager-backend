import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { sendResponse } from '../../helper/utils/sendResponse.js';
import { savingsEntryService } from './savingsEntry.service.js';
import { getSavingsSummary } from './savingsSummary.service.js';

export const getSavingsDashboard = asyncHandler(async (req, res) => {
  const summary = await getSavingsSummary(req.user.id);
  sendResponse(res, 200, 'Savings dashboard fetched successfully', summary);
});

export const getAllSavingsEntries = asyncHandler(async (req, res) => {
  const entries = await savingsEntryService.getAll(req.user.id, req.query);
  sendResponse(res, 200, 'Savings activity fetched successfully', entries);
});

export const getSavingsEntryById = asyncHandler(async (req, res) => {
  const entry = await savingsEntryService.getById(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings entry fetched successfully', entry);
});

export const createSavingsEntry = asyncHandler(async (req, res) => {
  const entry = await savingsEntryService.create(req.user.id, req.body);
  sendResponse(res, 201, 'Savings entry created successfully', entry);
});

export const updateSavingsEntry = asyncHandler(async (req, res) => {
  const entry = await savingsEntryService.update(req.user.id, req.params.id, req.body);
  sendResponse(res, 200, 'Savings entry updated successfully', entry);
});

export const deleteSavingsEntry = asyncHandler(async (req, res) => {
  await savingsEntryService.remove(req.user.id, req.params.id);
  sendResponse(res, 200, 'Savings entry deleted successfully');
});
