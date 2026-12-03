import { asyncHandler } from '../../helper/utils/asyncHandler.js';
import { sendResponse } from '../../helper/utils/sendResponse.js';
import { reportsService } from './reports.service.js';

export const getSummary = asyncHandler(async (req, res) => {
  const summary = await reportsService.getSummary(req.user.id, req.query);
  sendResponse(res, 200, 'Report summary fetched successfully', summary);
});

export const getMonthlyBreakdown = asyncHandler(async (req, res) => {
  const breakdown = await reportsService.getMonthlyBreakdown(req.user.id, req.query);
  sendResponse(res, 200, 'Monthly breakdown fetched successfully', breakdown);
});
